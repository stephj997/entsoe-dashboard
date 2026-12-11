// Passphrase-based encryption for the private snapshot (Web Crypto: works in browsers and Node 20+).
// Key: PBKDF2-SHA256 (600,000 iterations) from the passphrase and a random salt kept in the manifest.
// File format: 12-byte random IV followed by the AES-256-GCM ciphertext (which includes the auth tag).

const subtle = globalThis.crypto.subtle;
const te = new TextEncoder();
const td = new TextDecoder();
export const ITERATIONS = 600_000;
export const CHECK_TEXT = 'entsoe-explorer private snapshot v1';

export function b64encode(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function b64decode(str) {
  const s = atob(str);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export function randomBytes(n) {
  return globalThis.crypto.getRandomValues(new Uint8Array(n));
}

export async function deriveKey(passphrase, saltB64, iterations = ITERATIONS) {
  const base = await subtle.importKey('raw', te.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', salt: b64decode(saltB64), iterations, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

export async function encryptBytes(key, bytes) {
  const iv = randomBytes(12);
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv, 0);
  out.set(ct, 12);
  return out;
}

/** Throws if the key is wrong or the data was altered. */
export async function decryptBytes(key, buf) {
  const iv = buf.subarray(0, 12);
  return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv }, key, buf.subarray(12)));
}

/** Create the public crypto header stored in the manifest. */
export async function newHeader(passphrase) {
  const salt = b64encode(randomBytes(16));
  const key = await deriveKey(passphrase, salt);
  const check = b64encode(await encryptBytes(key, te.encode(CHECK_TEXT)));
  return { header: { alg: 'AES-256-GCM', kdf: 'PBKDF2-SHA256', iterations: ITERATIONS, salt, check }, key };
}

/** Returns the key if the passphrase matches the header, otherwise null. */
export async function unlock(passphrase, header) {
  if (!header || !passphrase) return null;
  try {
    const key = await deriveKey(passphrase, header.salt, header.iterations);
    const plain = await decryptBytes(key, b64decode(header.check));
    return td.decode(plain) === CHECK_TEXT ? key : null;
  } catch {
    return null;
  }
}
