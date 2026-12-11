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
      const data = compact(await fetchChunk(client, j.ds, j.area, j.ch));
      const path = `data/chunks/${j.key}.json.gz`;
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, gzipSync(strToU8(JSON.stringify(data)), { level: 9 }));
      manifest.chunks[j.key] = data.fetched;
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

// drop manifest entries whose file is gone
for (const k of Object.keys(manifest.chunks)) if (!(await exists(`data/chunks/${k}.json.gz`))) delete manifest.chunks[k];
manifest.generated = Date.now();
manifest.areas = cfg.areas;
manifest.datasets = cfg.datasets;
manifest.from = cfg.from;
await mkdir('data', { recursive: true });
await writeFile(manifestPath, JSON.stringify(manifest));
console.log(`done: ${ok} fetched, ${failed} failed, ${client.requestCount} requests${stopped ? ', stopped at time budget (continues next run)' : ''}`);

// sanity: make sure gz files round-trip
if (ok) {
  const k = Object.keys(manifest.chunks)[0];
  JSON.parse(strFromU8(gunzipSync(new Uint8Array(await readFile(`data/chunks/${k}.json.gz`)))));
}
