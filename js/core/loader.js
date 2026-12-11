// Loads datasets for one area and period into a Frame, chunk by chunk, from
// (1) memory, (2) the browser cache, (3) the published snapshot files, (4) the live API.
import { DATASETS, chunksFor, chunkKey, fetchChunk } from './datasets.js';
import { Frame } from './frame.js';
import { deriveAll } from './derive.js';
import { DAY } from './time.js';

const SETTLED_AFTER = 5 * DAY; // data this long after a chunk ends is treated as final

export class Loader {
  /**
   * @param {object} o
   * @param {import('./client.js').EntsoeClient|null} o.client live API client (null = offline)
   * @param {{get(k):Promise<any>, put(k,v):Promise<void>}|null} o.store persistent cache
   * @param {{has(k):boolean, get(k):Promise<any>, fetchedAt(k):number}|null} o.snapshot static snapshot
   * @param {'auto'|'snapshot'|'live'} o.mode
   */
  constructor({ client = null, store = null, snapshot = null, mode = 'auto' } = {}) {
    this.client = client;
    this.store = store;
    this.snapshot = snapshot;
    this.mode = mode;
    this.mem = new Map();
    this.stats = { mem: 0, cache: 0, snapshot: 0, live: 0, failed: 0 };
  }

  fresh(entry, chunk, now = Date.now()) {
    if (!entry) return false;
    const settled = entry.fetched >= chunk.end + SETTLED_AFTER;
    if (settled) return true;
    const age = now - entry.fetched;
    return age < (chunk.end > now ? 60 * 60_000 : 12 * 60 * 60_000);
  }

  async getChunk(dsId, area, chunk) {
    const key = chunkKey(dsId, area, chunk.id);
    const live = this.mode !== 'snapshot' && this.client;
    const m = this.mem.get(key);
    if (m && (this.fresh(m, chunk) || !live)) { this.stats.mem++; return m; }

    if (this.store && this.mode !== 'live') {
      const c = await this.store.get(key).catch(() => null);
      if (c && (this.fresh(c, chunk) || !live)) { this.mem.set(key, c); this.stats.cache++; return c; }
    }
    if (this.snapshot && this.mode !== 'live' && this.snapshot.has(key)) {
      const fetchedAt = this.snapshot.fetchedAt(key);
      const partial = this.snapshot.isPartial?.(key);
      if (!live || (fetchedAt >= chunk.end + SETTLED_AFTER && !partial)) {
        const s = await this.snapshot.get(key).catch(() => null);
        if (s) { this.mem.set(key, s); this.stats.snapshot++; return s; }
      }
    }
    if (!live) {
      // fall back to a stale snapshot if any
      if (this.snapshot?.has(key)) {
        const s = await this.snapshot.get(key).catch(() => null);
        if (s) { this.stats.snapshot++; return s; }
      }
      return null;
    }
    let data;
    try {
      data = await fetchChunk(this.client, dsId, area, chunk);
    } catch (e) {
      // Live failed (ENTSO-E or relay trouble): fall back to an older copy if there is one.
      if (e.status === 401 || e.status === 403) throw e;
      const stale = m
        ?? (this.store ? await this.store.get(key).catch(() => null) : null)
        ?? (this.snapshot?.has(key) ? await this.snapshot.get(key).catch(() => null) : null);
      if (stale) {
        this.stats.stale = (this.stats.stale || 0) + 1;
        return { ...stale, warnings: [...(stale.warnings || []), `${dsId} ${chunk.id}: live update failed (${e.message}); showing data fetched ${new Date(stale.fetched).toISOString().slice(0, 16).replace('T', ' ')} UTC`] };
      }
      throw e;
    }
    this.stats.live++;
    this.mem.set(key, data);
    if (this.store) await this.store.put(key, data).catch(() => {});
    return data;
  }

  /**
   * Load datasets for an area into a Frame.
   * @param {string} area
   * @param {string[]} dsIds
   * @param {number} start UTC ms
   * @param {number} end UTC ms
   * @param {(done:number,total:number,label:string)=>void} [onProgress]
   */
  async load(area, dsIds, start, end, onProgress) {
    const frame = new Frame(area, start, end);
    const jobs = [];
    for (const ds of dsIds) {
      if (!DATASETS[ds]) continue;
      for (const ch of chunksFor(ds, start, end)) jobs.push({ ds, ch });
    }
    let done = 0;
    const missing = [];
    const errors = [];
    onProgress?.(0, jobs.length, '');
    // chunks in parallel; the client limits concurrent HTTP requests
    await Promise.all(jobs.map(async ({ ds, ch }) => {
      try {
        const data = await this.getChunk(ds, area, ch);
        if (data) frame.addChunk(data);
        else missing.push(`${ds} ${ch.id}`);
      } catch (e) {
        this.stats.failed++;
        errors.push(`${DATASETS[ds].label} ${ch.id}: ${e.message}`);
        if (e.status === 401 || e.status === 403) throw e;
      } finally {
        done++;
        onProgress?.(done, jobs.length, `${ds} ${ch.id}`);
      }
    }));
    frame.loaded = [...dsIds];
    frame.missing = missing;
    frame.errors = errors;
    deriveAll(frame);
    return frame;
  }
}
