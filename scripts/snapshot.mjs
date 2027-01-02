// Downloads ENTSO-E data into chunk files under data/, published with the site.
//  - "datasets" (open): only items on ENTSO-E's free re-use list (CC BY 4.0), stored as gzipped JSON.
//  - "privateDatasets": everything else, stored ONLY encrypted (AES-256-GCM) with the
//    SNAPSHOT_PASSPHRASE secret; skipped entirely when no passphrase is set.
// Run by .github/workflows/deploy.yml; locally:
//   ENTSOE_API_KEY=... SNAPSHOT_PASSPHRASE=... node scripts/snapshot.mjs
import { readFile, writeFile, mkdir, access, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { gzipSync, gunzipSync, strToU8, strFromU8 } from '../vendor/fflate.js';
import { EntsoeClient, directTransport } from '../js/core/client.js';
import { chunksFor, chunkKey, fetchChunk, DATASETS } from '../js/core/datasets.js';
import { DAY } from '../js/core/time.js';
import { incomplete, hourly } from '../js/core/coverage.js';
import { newHeader, unlock, encryptBytes, decryptBytes } from '../js/core/crypto.js';

const SETTLED_AFTER = 5 * DAY;
// Chunks with holes (a TSO published late, or the platform was down) are fetched again once a week
// until RECHECK_UNTIL after the chunk ends: late corrections and backfills then reach the copy too.
const RECHECK_UNTIL = 90 * DAY;
const RECHECK_EVERY = 7 * DAY;
const RES_MS = { PT15M: 15 * 60_000, PT30M: 30 * 60_000, PT60M: 3600_000, PT1H: 3600_000, P1D: DAY, P7D: 7 * DAY };
const FRESH_FOR = 100 * 60_000; // recent months are refreshed by every run, unless fetched less than this ago (e.g. two runs by hand)
const cfg = JSON.parse(await readFile('snapshot.config.json', 'utf8'));
const token = process.env.ENTSOE_API_KEY;
const passphrase = process.env.SNAPSHOT_PASSPHRASE || '';
const budgetMs = (Number(process.env.SNAPSHOT_MINUTES) || cfg.maxMinutesPerRun || 45) * 60_000;
const t0 = Date.now();

// Only datasets on ENTSO-E's free re-use list (CC BY 4.0) may be published in the clear.
const FREE_REUSE = new Set(['flows', 'imb', 'imbvol']);
const openDs = cfg.datasets || [];
const privateDs = cfg.privateDatasets || [];
const blocked = openDs.filter(d => !FREE_REUSE.has(d));
if (blocked.length) {
  console.error(`Refusing to publish in the clear datasets not on ENTSO-E's free re-use list: ${blocked.join(', ')}. Move them to "privateDatasets".`);
  process.exit(1);
}
if (privateDs.some(d => openDs.includes(d))) {
  console.error('A dataset cannot be both in "datasets" and "privateDatasets".');
  process.exit(1);
}
if (privateDs.length && passphrase.length < 12) {
  console.log(passphrase ? 'SNAPSHOT_PASSPHRASE is shorter than 12 characters: private datasets skipped.' : 'SNAPSHOT_PASSPHRASE is not set: private datasets skipped.');
}
const usePrivate = privateDs.length > 0 && passphrase.length >= 12;
const excluded = new Set(cfg.excludeNeighbours || []);

if (!token) {
  console.log('ENTSOE_API_KEY is not set: skipping data download.');
  process.exit(0);
}

const manifestPath = 'data/manifest.json';
let manifest = { chunks: {} };
try { manifest = JSON.parse(await readFile(manifestPath, 'utf8')); } catch { /* first run */ }
manifest.chunks ??= {};
manifest.enc ??= {};
manifest.partial ??= {};
manifest.retry ??= {}; // chunks saved while some of their requests got no answer: asked again by the next run
manifest.cov ??= {}; // share of the chunk's time span covered by its least complete series (monthly chunks)

const exists = p => access(p).then(() => true, () => false);
const fileOf = k => `data/chunks/${k}.json.gz${manifest.enc[k] ? '.enc' : ''}`;
const round = (v, d) => (v === null ? null : Math.round(v * 10 ** d) / 10 ** d);

// ---- encryption key (salt + check value live in the public manifest) ----
let key = null;
if (usePrivate) {
  key = await unlock(passphrase, manifest.crypto);
  if (!key) {
    if (manifest.crypto) {
      console.log('SNAPSHOT_PASSPHRASE changed: discarding old encrypted chunks, they will be downloaded again.');
      for (const k of Object.keys(manifest.enc)) { await rm(fileOf(k), { force: true }); delete manifest.chunks[k]; delete manifest.enc[k]; }
    }
    const made = await newHeader(passphrase);
    manifest.crypto = made.header;
    key = made.key;
  }
}

// Drop series for borders excluded from the free re-use list (e.g. GB interconnectors) in open data.
function filterExcluded(data) {
  const keep = data.series.filter(s => !/^(flow|sched):/.test(s.id) || !s.id.slice(s.id.indexOf(':') + 1).split('>').some(z => excluded.has(z)));
  return { ...data, series: keep, partial: keep.length < data.series.length || data.warnings.some(w => [...excluded].some(z => w.includes(z))) };
}

/** Share of the chunk's span covered by its least complete series (1 = no holes; normal silences, such as
 *  pumping or solar at night, don't count: see js/core/coverage.js). Yearly chunks: 1. */
function coverage(data) {
  const span = data.chunk.end - data.chunk.start;
  if (!(span > 0) || span > 40 * DAY) return 1;
  let best = 0;
  for (const s of data.series) {
    let ms = 0;
    for (const g of s.segs) { const r = RES_MS[g.r]; if (!r) return 1; ms += g.v.filter(v => v !== null).length * r; }
    best = Math.max(best, Math.min(1, ms / span));
  }
  const hours = Math.ceil(span / 3600_000);
  const list = hourly(data.series, data.chunk.start, hours, RES_MS);
  if (list) for (const s of incomplete(list, hours).short) best = Math.min(best, s.share); // e.g. wind stops while the rest goes on
  return data.series.length ? best : 1; // nothing published for this zone at all: not a hole to chase
}
const setCov = (k, data) => {
  const end = Math.min(data.chunk.end, data.fetched);
  const c = coverage({ ...data, chunk: { ...data.chunk, end } }); // the current month only counts up to now
  if (c < 0.999) manifest.cov[k] = Math.round(c * 10000) / 10000; else delete manifest.cov[k];
};

function compact(data) {
  return {
    ...data,
    series: data.series.map(s => ({ ...s, segs: s.segs.map(g => ({ ...g, v: g.v.map(v => round(v, s.kind === 'price' ? 2 : 1)) })) })),
  };
}

const client = new EntsoeClient(directTransport(token), { concurrency: 16, perMinute: 350 }) // ENTSO-E allows 400/min; answers are slow, so more in flight;
const now = Date.now();
const [fy, fm] = cfg.from.split('-').map(Number);
const from = Date.UTC(fy, fm - 1, 1);

const jobs = [];
for (const area of cfg.areas) {
  for (const ds of [...openDs, ...(usePrivate ? privateDs : [])]) {
    if (!DATASETS[ds]) { console.warn('unknown dataset', ds); continue; }
    if (cfg.areaDatasets?.[area] && !cfg.areaDatasets[area].includes(ds)) continue; // e.g. Germany alone: the rest is the DE-LU zone's
    for (const ch of chunksFor(ds, from, now)) {
      const k = chunkKey(ds, area, ch.id);
      const fetched = manifest.chunks[k];
      const holes = manifest.cov[k] !== undefined && now < ch.end + RECHECK_UNTIL && now - fetched > RECHECK_EVERY;
      const settled = fetched && fetched >= ch.end + SETTLED_AFTER && !holes && !manifest.retry[k];
      const fresh = fetched && now - fetched < FRESH_FOR;
      if (settled || fresh) continue;
      jobs.push({ area, ds, ch, key: k, priv: privateDs.includes(ds), prio: ch.end > now - 40 * DAY ? 0 : 1 });
    }
  }
}
// recent chunks first, then backfill newest → oldest
jobs.sort((a, b) => a.prio - b.prio || b.ch.start - a.ch.start);
console.log(`${jobs.length} chunks to fetch (${jobs.filter(j => j.priv).length} private, encrypted)`);

// A chunk scanned here is read from its saved file; null when there is none or it can't be read.
async function readSaved(k) {
  try {
    let bytes = new Uint8Array(await readFile(fileOf(k)));
    if (manifest.enc[k]) bytes = await decryptBytes(key, bytes);
    return JSON.parse(strFromU8(gunzipSync(bytes)));
  } catch { return null; }
}

let ok = 0; let failed = 0; let kept = 0; let stopped = false;
const queue = [...jobs];
async function worker() {
  while (queue.length) {
    if (Date.now() - t0 > budgetMs) { stopped = true; return; }
    const j = queue.shift();
    try {
      const raw = await fetchChunk(client, j.ds, j.area, j.ch);
      const data = compact(j.priv ? raw : filterExcluded(raw));
      // Never replace good data with a worse answer: some requests unanswered, or suddenly "no data" for a month
      // that had some. The saved file stays as it is, and the next run asks again.
      if (raw.incomplete || !data.series.length) {
        const old = manifest.chunks[j.key] ? await readSaved(j.key) : null;
        if (old && (raw.incomplete ? old.series.length >= data.series.length : old.series.length > 0)) {
          if (raw.incomplete) manifest.retry[j.key] = true;
          kept++;
          console.log(`  ${j.key}: ${raw.incomplete ? 'incomplete answer' : 'empty answer'}, saved data kept`);
          continue;
        }
      }
      if (raw.incomplete) manifest.retry[j.key] = true; else delete manifest.retry[j.key];
      const gz = gzipSync(strToU8(JSON.stringify(data)), { level: 9 });
      const path = `data/chunks/${j.key}.json.gz${j.priv ? '.enc' : ''}`;
      await mkdir(dirname(path), { recursive: true });
      if (j.priv) {
        await writeFile(path, await encryptBytes(key, gz));
        manifest.enc[j.key] = true;
        await rm(`data/chunks/${j.key}.json.gz`, { force: true }); // never keep a clear copy
      } else {
        await writeFile(path, gz);
        delete manifest.enc[j.key];
      }
      manifest.chunks[j.key] = data.fetched;
      if (data.partial) manifest.partial[j.key] = true; else delete manifest.partial[j.key];
      setCov(j.key, data);
      ok++;
      if (ok % 25 === 0) console.log(`  ${ok}/${jobs.length} (${client.requestCount} requests)`);
      if (data.warnings.length) console.log(`  ${j.key}: ${data.warnings.length} warning(s): ${data.warnings[0]}`);
    } catch (e) {
      failed++;
      console.log(`  FAILED ${j.key}: ${e.message}`);
      if (e.status === 401 || e.status === 403) { queue.length = 0; process.exitCode = 1; }
    }
  }
}
await Promise.all(Array.from({ length: 12 }, worker));

// Housekeeping: remove chunks of datasets no longer configured, and entries whose file is gone.
const allowed = new Set([...openDs, ...privateDs]);
for (const k of Object.keys(manifest.chunks)) {
  const ds = k.split('/')[0];
  if (!allowed.has(ds) || (privateDs.includes(ds) && !manifest.enc[k])) {
    await rm(fileOf(k), { force: true });
    await rm(`data/chunks/${k}.json.gz`, { force: true });
    delete manifest.chunks[k]; delete manifest.enc[k]; delete manifest.partial[k];
  } else if (!(await exists(fileOf(k)))) {
    delete manifest.chunks[k]; delete manifest.enc[k]; delete manifest.partial[k];
  }
}
for (const k of Object.keys(manifest.enc)) if (!manifest.chunks[k]) delete manifest.enc[k];
for (const o of [manifest.cov, manifest.retry]) for (const k of Object.keys(o)) if (!manifest.chunks[k]) delete o[k];

// One-off: measure the holes of chunks fetched before coverage was recorded (readable ones only), and
// mark those saved with a request that got no answer (scan 2), so the next run completes them. Scan 3: each series on its own.
const SCAN = 3;
if (manifest.covScanned !== SCAN) {
  let scanned = 0;
  for (const k of Object.keys(manifest.chunks)) {
    if (manifest.enc[k] && !key) continue;
    const d = await readSaved(k);
    if (!d) { console.log(`  could not measure ${k}`); continue; }
    setCov(k, d);
    if (d.warnings?.some(w => /unexpected error|I\/O error|time-?out|timed out|did not answer|No answer|HTTP (5\d\d|429)/i.test(w))) manifest.retry[k] = true;
    scanned++;
  }
  if (!privateDs.length || key) manifest.covScanned = SCAN;
  console.log(`measured holes in ${scanned} existing chunks`);
}
const holey = Object.entries(manifest.cov).filter(([k]) => manifest.chunks[k]);
if (holey.length) console.log(`${holey.length} chunk(s) with holes, e.g. ${holey.slice(0, 5).map(([k, c]) => `${k} ${(c * 100).toFixed(1)}%`).join(', ')}`);

manifest.generated = Date.now();
manifest.areas = cfg.areas;
manifest.datasets = openDs;
manifest.privateDatasets = privateDs;
manifest.from = cfg.from;
manifest.licence = 'Open chunks: ENTSO-E Transparency Platform data on the List of Data Available for Free Re-use, CC BY 4.0. Source: ENTSO-E Transparency Platform (transparency.entsoe.eu). Values aggregated to chunks; border series for excluded interconnectors removed. Encrypted chunks (.enc) are for the repository owner\'s own use only.';
await mkdir('data', { recursive: true });
await writeFile(manifestPath, JSON.stringify(manifest));
console.log(`done: ${ok} fetched, ${failed} failed, ${kept} kept as saved, ${Object.keys(manifest.retry).length} to complete, ${client.requestCount} requests${stopped ? ', stopped at time budget (continues next run)' : ''}`);
// For the workflow: catch-up runs only publish when something new arrived.
if (process.env.GITHUB_OUTPUT) {
  const { appendFile } = await import('node:fs/promises');
  await appendFile(process.env.GITHUB_OUTPUT, `fetched=${ok}\nbacklog=${stopped || queue.length ? 'yes' : 'no'}\n`);
}

// Everything failed (ENTSO-E down, or the token expired): fail the run, so GitHub sends an email
// instead of the copy silently getting old.
if (failed && !ok && !kept) { console.log('::error::No data could be downloaded from ENTSO-E in this run.'); process.exitCode = 1; }

// sanity: files round-trip
if (ok) {
  const open = Object.keys(manifest.chunks).find(k => !manifest.enc[k]);
  if (open) JSON.parse(strFromU8(gunzipSync(new Uint8Array(await readFile(fileOf(open))))));
  const enc = Object.keys(manifest.enc)[0];
  if (enc) JSON.parse(strFromU8(gunzipSync(await decryptBytes(key, new Uint8Array(await readFile(fileOf(enc)))))));
}
