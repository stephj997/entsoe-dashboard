// HTTP layer for the ENTSO-E Transparency Platform REST API.
// A "transport" turns a parameter object into a fetch Response:
//   - relayTransport: browser → Cloudflare Worker relay → ENTSO-E (token in a header)
//   - directTransport: Node/GitHub Actions → ENTSO-E (token as securityToken)
import { unzipSync, strFromU8 } from '../../vendor/fflate.js';
import { parseDocument, isNoData } from './xml.js';

export const ENTSOE_URL = 'https://web-api.tp.entsoe.eu/api';

export class EntsoeError extends Error {
  constructor(message, { status, retryable = false } = {}) {
    super(message);
    this.status = status;
    this.retryable = retryable;
  }
}

export function relayTransport(relayUrl, token) {
  const base = relayUrl.replace(/\/+$/, '');
  return params => fetch(`${base}/api?${new URLSearchParams(params)}`, {
    headers: { 'X-Entsoe-Token': token },
  });
}

export function directTransport(token, url = ENTSOE_URL) {
  // a request that hangs would hold up the whole download: give up after 2 minutes (it is retried)
  return params => fetch(`${url}?${new URLSearchParams({ ...params, securityToken: token })}`, { signal: AbortSignal.timeout(120_000) });
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Simple semaphore + rate limiter (ENTSO-E allows ~400 requests/minute per token).
class Limiter {
  constructor(concurrency, perMinute) {
    this.concurrency = concurrency;
    this.perMinute = perMinute;
    this.active = 0;
    this.queue = [];
    this.stamps = [];
  }
  async run(fn) {
    while (this.active >= this.concurrency) await new Promise(r => this.queue.push(r));
    this.active++;
    try {
      for (;;) { // check again after waiting: several requests may have been waiting for the same slot
        const now = Date.now();
        this.stamps = this.stamps.filter(t => now - t < 60_000);
        if (this.stamps.length < this.perMinute) break;
        await sleep(60_000 - (now - this.stamps[0]) + 50);
      }
      this.stamps.push(Date.now());
      return await fn();
    } finally {
      this.active--;
      const next = this.queue.shift();
      if (next) next();
    }
  }
}

export class EntsoeClient {
  constructor(transport, { concurrency = 4, perMinute = 350, retries = 4 } = {}) {
    this.transport = transport;
    this.limiter = new Limiter(concurrency, perMinute);
    this.retries = retries;
    this.requestCount = 0;
  }

  /**
   * Run one API request. Resolves to an array of parsed documents
   * (one per XML file; zipped responses can contain many) or [] when there is no data.
   */
  async query(params) {
    let attempt = 0;
    for (;;) {
      try {
        return await this.limiter.run(() => this._once(params));
      } catch (e) {
        attempt++;
        if (!(e instanceof EntsoeError) || !e.retryable || attempt > this.retries) throw e;
        await sleep(Math.min(60_000, 3000 * 2 ** (attempt - 1)));
      }
    }
  }

  async _once(params) {
    let res;
    try {
      res = await this.transport(params);
    } catch (e) {
      throw new EntsoeError('No answer (connection dropped or timed out): ' + e.message, { retryable: true });
    }
    this.requestCount++;
    const ctype = res.headers.get('content-type') || '';
    let buf;
    try { buf = new Uint8Array(await res.arrayBuffer()); } catch (e) {
      throw new EntsoeError('The answer was cut off: ' + e.message, { retryable: true });
    }
    const isZip = buf.length > 3 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03;
    if (isZip) {
      const files = unzipSync(buf);
      return Object.keys(files).filter(n => n.toLowerCase().endsWith('.xml'))
        .map(n => parseDocument(strFromU8(files[n])))
        .filter(d => !isNoData(d));
    }
    const text = strFromU8(buf);
    if (res.status === 401 || res.status === 403) {
      throw new EntsoeError('Unauthorized: the API token was rejected (HTTP ' + res.status + ').', { status: res.status });
    }
    if (res.status === 429 || res.status >= 500) {
      const why = res.status === 504 ? 'ENTSO-E did not answer in time' : res.status === 429 ? 'too many requests' : 'ENTSO-E servers busy or timing out';
      throw new EntsoeError(`${why} (HTTP ${res.status})`, { status: res.status, retryable: true });
    }
    if (!/xml/.test(ctype) && !text.trimStart().startsWith('<')) {
      throw new EntsoeError(`Unexpected response (HTTP ${res.status}): ${text.slice(0, 200)}`, { status: res.status });
    }
    const doc = parseDocument(text);
    if (doc.ack) {
      if (isNoData(doc)) return [];
      // ENTSO-E's back end sometimes times out internally; those replies are worth retrying.
      const transient = /unexpected error|timeout|time-out|temporarily|try again|I\/O error/i.test(doc.ack.text || '');
      throw new EntsoeError(`ENTSO-E: ${doc.ack.text || 'error ' + doc.ack.code}`, { status: res.status, retryable: transient });
    }
    if (!res.ok) throw new EntsoeError(`HTTP ${res.status}: ${text.slice(0, 200)}`, { status: res.status });
    return [doc];
  }
}
