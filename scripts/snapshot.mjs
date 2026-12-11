// Downloads ENTSO-E data into gzipped chunk files under data/ (used by the dashboard
// without any API key). Run by .github/workflows/deploy.yml; locally:
//   ENTSOE_API_KEY=... node scripts/snapshot.mjs
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import { dirname } from 'node:path';
import { gzipSync, gunzipSync, strToU8, strFromU8 } from '../vendor/fflate.js';
import { EntsoeClient, directTransport } from '../js/core/client.js';
import { chunksFor, chunkKey, fetchChunk, DATASETS } from '../js/core/datasets.js';
import { DAY } from '../js/core/time.js';

const SETTLED_AFTER = 5 * DAY;
const cfg = JSON.parse(await readFile('snapshot.config.json', 'utf8'));
const token = process.env.ENTSOE_API_KEY;
const budgetMs = (Number(process.env.SNAPSHOT_MINUTES) || cfg.maxMinutesPerRun || 45) * 60_000;
const t0 = Date.now();

// Only datasets on ENTSO-E's free re-use list (CC BY 4.0) may be republished.
const FREE_REUSE = new Set(['flows', 'imb', 'imbvol']);
const blocked = cfg.datasets.filter(d => !FREE_REUSE.has(d));
if (blocked.length) {
  console.error(`Refusing to publish datasets not on ENTSO-E's free re-use list: ${blocked.join(', ')}`);
  process.exit(1);
}
const excluded = new Set(cfg.excludeNeighbours || []);

if (!token) {
  console.log('ENTSOE_API_KEY is not set: skipping data download.');
  process.exit(0);
}

const manifestPath = 'data/manifest.json';
let manifest = { chunks: {} };
try { manifest = JSON.parse(await readFile(manifestPath, 'utf8')); } catch { /* first run */ }
manifest.chunks ??= {};

const exists = p => access(p).then(() => true, () => false);
const round = (v, d) => (v === null ? null : Math.round(v * 10 ** d) / 10 ** d);

// Drop series for borders excluded from the free re-use list (e.g. GB interconnectors).
function filterExcluded(data) {
  const keep = data.series.filter(s => !/^(flow|sched):/.test(s.id) || !s.id.slice(s.id.indexOf(':') + 1).split('>').some(z => excluded.has(z)));
  return { ...data, series: keep, partial: keep.length < data.series.length || data.warnings.some(w => [...excluded].some(z => w.includes(z))) };
}

function compact(data) {
  return {
    ...data,
    series: data.series.map(s => ({ ...s, segs: s.segs.map(g => ({ ...g, v: g.v.map(v => round(v, s.kind === 'price' ? 2 : 1)) })) })),
  };
}

const client = new EntsoeClient(directTransport(token), { concurrency: 6, perMinute: 350 });
const now = Date.now();
const [fy, fm] = cfg.from.split('-').map(Number);
const from = Date.UTC(fy, fm - 1, 1);

const jobs = [];
for (const area of cfg.areas) {
  for (const ds of cfg.datasets) {
    if (!DATASETS[ds]) { console.warn('unknown dataset', ds); continue; }
    for (const ch of chunksFor(ds, from, now)) {
      const key = chunkKey(ds, area, ch.id);
      const fetched = manifest.chunks[key];
      const settled = fetched && fetched >= ch.end + SETTLED_AFTER;
      const fresh = fetched && now - fetched < 20 * 3600_000;
      if (settled || fresh) continue;
      jobs.push({ area, ds, ch, key, prio: ch.end > now - 40 * DAY ? 0 : 1 });
    }
  }
}
// recent chunks first, then backfill newest → oldest
jobs.sort((a, b) => a.prio - b.prio || b.ch.start - a.ch.start);
console.log(`${jobs.length} chunks to fetch`);

let ok = 0; let failed = 0; let stopped = false;
const queue = [...jobs];
async function worker() {
  while (queue.length) {
    if (Date.now() - t0 > budgetMs) { stopped = true; return; }
    const j = queue.shift();
    try {
      const data = compact(filterExcluded(await fetchChunk(client, j.ds, j.area, j.ch)));
      const path = `data/chunks/${j.key}.json.gz`;
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, gzipSync(strToU8(JSON.stringify(data)), { level: 9 }));
      manifest.chunks[j.key] = data.fetched;
      manifest.partial ??= {};
      if (data.partial) manifest.partial[j.key] = true; else delete manifest.partial[j.key];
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
await Promise.all(Array.from({ length: 4 }, worker));

// drop entries for datasets that are no longer published
for (const k of Object.keys(manifest.chunks)) if (!cfg.datasets.includes(k.split('/')[0])) delete manifest.chunks[k];
// drop manifest entries whose file is gone
for (const k of Object.keys(manifest.chunks)) if (!(await exists(`data/chunks/${k}.json.gz`))) delete manifest.chunks[k];
manifest.generated = Date.now();
manifest.areas = cfg.areas;
manifest.datasets = cfg.datasets;
manifest.from = cfg.from;
manifest.licence = 'ENTSO-E Transparency Platform data on the List of Data Available for Free Re-use, CC BY 4.0. Source: ENTSO-E Transparency Platform (transparency.entsoe.eu). Values aggregated to chunks; border series for excluded interconnectors removed.';
await mkdir('data', { recursive: true });
await writeFile(manifestPath, JSON.stringify(manifest));
console.log(`done: ${ok} fetched, ${failed} failed, ${client.requestCount} requests${stopped ? ', stopped at time budget (continues next run)' : ''}`);

// sanity: make sure gz files round-trip
if (ok) {
  const k = Object.keys(manifest.chunks)[0];
  JSON.parse(strFromU8(gunzipSync(new Uint8Array(await readFile(`data/chunks/${k}.json.gz`)))));
}
