// Run with: node tests/run.mjs
import assert from 'node:assert/strict';
import { EntsoeClient } from '../js/core/client.js';
import { fetchChunk } from '../js/core/datasets.js';
import { Loader } from '../js/core/loader.js';
import { resample } from '../js/core/frame.js';
import { findYoyPeriods, periodSummary, findWeekDrops } from '../js/core/yoy.js';
import { genDoc, priceDoc, capDoc, noDataDoc, imbZip } from './fixtures.mjs';

let failures = 0;
async function test(name, fn) {
  try { await fn(); console.log('ok  ', name); } catch (e) { failures++; console.log('FAIL', name, '\n   ', e.stack); }
}

function fakeTransport(routes) {
  return async params => {
    const key = params.documentType + (params.processType ? '/' + params.processType : '');
    const body = routes[key];
    if (body === undefined) return new Response(noDataDoc(), { status: 200, headers: { 'content-type': 'text/xml' } });
    if (typeof body === 'function') return body(params);
    const isBin = body instanceof Uint8Array;
    return new Response(body, { status: 200, headers: { 'content-type': isBin ? 'application/zip' : 'text/xml' } });
  };
}

const chunk = { id: '2024-01', start: Date.UTC(2024, 0, 1), end: Date.UTC(2024, 1, 1) };

await test('generation: A01, A03 gap fill, consumption sign', async () => {
  const c = new EntsoeClient(fakeTransport({ 'A75/A16': genDoc() }));
  const r = await fetchChunk(c, 'gen', 'DE_LU', chunk);
  const byId = Object.fromEntries(r.series.map(s => [s.id, s]));
  assert.deepEqual(Object.keys(byId).sort(), ['gen:B04', 'gen:B10:cons', 'gen:B19']);
  // clipped to chunk start (2024-01-01T00:00Z): first point at 23:00Z on Dec 31 is dropped
  assert.equal(byId['gen:B04'].segs[0].s, Date.UTC(2024, 0, 1, 23));
  assert.deepEqual(byId['gen:B19'].segs[0].v, [500, 500, 500, 500, 800, 800, 800, 800]);
  assert.deepEqual(byId['gen:B10:cons'].segs[0].v, [-200, -300]);
});

await test('prices: 15-min SDAC preferred over hourly after Oct 2025, A03 fill, negatives', async () => {
  const ch = { id: '2025-10', start: Date.UTC(2025, 9, 1), end: Date.UTC(2025, 10, 1) };
  const c = new EntsoeClient(fakeTransport({ A44: priceDoc() }));
  const r = await fetchChunk(c, 'price', 'FR', ch);
  assert.equal(r.series.length, 1);
  const loader = new Loader({ client: null });
  const { Frame } = await import('../js/core/frame.js');
  const f = new Frame('FR', Date.UTC(2025, 9, 14, 22), Date.UTC(2025, 9, 15, 0));
  f.addChunk(r);
  const d = Array.from(f.col('price').data);
  assert.deepEqual(d, [40, -5.5, -5.5, 45, 70, 70, 70, 70]); // A03: last value repeats to period end; 15-min series wins
  void loader;
});

await test('price request uses sequence=1 for DE_LU and DE-AT-LU before Oct 2018', async () => {
  const seen = [];
  const c = new EntsoeClient(fakeTransport({ A44: p => { seen.push(p); return new Response(noDataDoc(), { headers: { 'content-type': 'text/xml' } }); } }));
  await fetchChunk(c, 'price', 'DE_LU', chunk);
  await fetchChunk(c, 'price', 'DE_LU', { id: '2017-05', start: Date.UTC(2017, 4, 1), end: Date.UTC(2017, 5, 1) });
  assert.equal(seen[0]['classificationSequence_AttributeInstanceComponent.position'], '1');
  assert.equal(seen[0].in_Domain, '10Y1001A1001A82H');
  assert.equal(seen[1].in_Domain, '10Y1001A1001A63L');
  assert.equal(seen[1]['classificationSequence_AttributeInstanceComponent.position'], undefined);
  assert.equal(seen[0].periodStart, '202401010000');
  assert.equal(seen[0].periodEnd, '202402010000');
});

await test('capacity P1Y fills the whole year on the grid', async () => {
  const c = new EntsoeClient(fakeTransport({ 'A68/A33': capDoc() }));
  const loader = new Loader({ client: c });
  const f = await loader.load('DE_LU', ['cap'], Date.UTC(2024, 5, 1), Date.UTC(2024, 5, 2));
  const d = f.col('cap:B19').data;
  assert.equal(d[0], 4000);
  assert.equal(d[d.length - 1], 4000);
});

await test('zipped imbalance prices split by category', async () => {
  const c = new EntsoeClient(fakeTransport({ A85: imbZip() }));
  const r = await fetchChunk(c, 'imb', 'BE', chunk);
  const byId = Object.fromEntries(r.series.map(s => [s.id, s]));
  assert.deepEqual(byId['imb:long'].segs[0].v.slice(0, 2), [100, 90]);
  assert.deepEqual(byId['imb:short'].segs[0].v.slice(0, 2), [120, 95]);
});

await test('flows: per-border requests, net import derived, failures become warnings', async () => {
  const flowDoc = v => `<?xml version="1.0"?><Publication_MarketDocument><TimeSeries><curveType>A01</curveType><quantity_Measure_Unit.name>MAW</quantity_Measure_Unit.name>
    <Period><timeInterval><start>2024-01-01T00:00Z</start><end>2024-01-01T01:00Z</end></timeInterval><resolution>PT60M</resolution><Point><position>1</position><quantity>${v}</quantity></Point></Period></TimeSeries></Publication_MarketDocument>`;
  const transport = async p => {
    if (p.documentType !== 'A11') return new Response(noDataDoc(), { headers: { 'content-type': 'text/xml' } });
    if (p.out_Domain === '10YFR-RTE------C') return new Response(flowDoc(700), { headers: { 'content-type': 'text/xml' } });
    if (p.in_Domain === '10YFR-RTE------C') return new Response(flowDoc(100), { headers: { 'content-type': 'text/xml' } });
    if (p.out_Domain === '10YPT-REN------W') return new Response('<Acknowledgement_MarketDocument><Reason><code>999</code><text>Invalid domain combination</text></Reason></Acknowledgement_MarketDocument>', { status: 400, headers: { 'content-type': 'text/xml' } });
    return new Response(noDataDoc(), { headers: { 'content-type': 'text/xml' } });
  };
  const loader = new Loader({ client: new EntsoeClient(transport) });
  const f = await loader.load('ES', ['flows'], Date.UTC(2024, 0, 1), Date.UTC(2024, 0, 1, 1));
  assert.equal(f.col('netflow:FR').data[0], 600);
  assert.equal(f.col('netflow:total').data[0], 600);
  assert.ok(f.warnings.some(w => /Invalid domain/.test(w)));
});

await test('unauthorized is fatal', async () => {
  const c = new EntsoeClient(async () => new Response('Unauthorized', { status: 401 }));
  await assert.rejects(() => fetchChunk(c, 'load', 'FR', chunk), /Unauthorized/);
});

await test('resample: hourly energy, daily local buckets, units', async () => {
  const c = new EntsoeClient(fakeTransport({ 'A75/A16': genDoc() }));
  const loader = new Loader({ client: c });
  const f = await loader.load('DE_LU', ['gen'], Date.UTC(2024, 0, 1, 23), Date.UTC(2024, 0, 2, 1));
  const r = resample(f, ['gen:B04', 'gen:total'], { res: 'hour', tz: 'Europe/Berlin', unit: 'MWh' });
  assert.equal(r.t.length, 2);
  assert.equal(r.t[0], Date.UTC(2024, 0, 2, 0)); // local midnight
  assert.equal(r.cols['gen:B04'].values[0], 1015); // mean of 4 quarter-hours × 1 h
  const g = resample(f, ['gen:B04'], { res: 'day', tz: 'Europe/Berlin', unit: 'GWh' });
  assert.equal(g.t.length, 1);
  assert.ok(Math.abs(g.cols['gen:B04'].values[0] - (8 * 1035 * 0.25) / 1000) < 1e-9);
  const p = resample(f, ['gen:B04'], { res: 'hour', tz: 'UTC', unit: 'GW' });
  assert.ok(Math.abs(p.cols['gen:B04'].values[0] - 1.015) < 1e-9);
});

await test('resample: DST fall-back day has 25 hours of energy', async () => {
  const { Frame } = await import('../js/core/frame.js');
  const start = Date.UTC(2024, 9, 26, 22); // 27 Oct 2024 00:00 CEST
  const end = Date.UTC(2024, 9, 27, 23); // 28 Oct 00:00 CET
  const f = new Frame('DE_LU', start, end);
  f.derive('x', { kind: 'power', unit: 'MW', label: 'x' }, () => 100);
  const d = resample(f, ['x'], { res: 'day', tz: 'Europe/Berlin', unit: 'MWh' });
  assert.equal(d.t.length, 1);
  assert.equal(d.cols.x.values[0], 2500);
  const h = resample(f, ['x'], { res: 'hour', tz: 'Europe/Berlin', unit: 'MWh' });
  assert.equal(h.t.length, 24); // the repeated 02:00 hour is merged into one 2-hour bucket
});

await test('dunkelflaute + extremes + negative price runs', async () => {
  const { Frame } = await import('../js/core/frame.js');
  const { deriveAll } = await import('../js/core/derive.js');
  const { findDunkelflaute, findExtremes, findPriceRuns, computeStats } = await import('../js/core/analysis.js');
  const start = Date.UTC(2024, 10, 1); const days = 10;
  const f = new Frame('DE_LU', start, start + days * 86400000);
  // wind collapses to 5 % CF between day 3 and day 5 (48 h)
  f.derive('gen:B19', { kind: 'power', unit: 'MW', label: 'w' }, i => { const h = i / 4; return h >= 72 && h < 120 ? 3000 : 25000; });
  f.derive('cap:B19', { kind: 'capacity', unit: 'MW', label: 'c' }, () => 60000);
  f.derive('load', { kind: 'power', unit: 'MW', label: 'l' }, () => 60000);
  f.derive('price', { kind: 'price', unit: 'EUR/MWh', label: 'p' }, i => { const h = i / 4; return h >= 72 && h < 120 ? 300 : (h >= 200 && h < 203 ? -10 : 80); });
  deriveAll(f);
  const { events } = findDunkelflaute(f, { metric: 'cf:wind', threshold: 10, window: 24, minHours: 24 });
  assert.equal(events.length, 1);
  assert.equal(events[0].start, start + 72 * 3600000);
  assert.equal(events[0].hours, 48);
  assert.equal(Math.round(events[0].meanPrice), 300);
  const top = findExtremes(f, 'Europe/Berlin', 'price', { n: 3 });
  assert.equal(top[0].value, 300);
  assert.equal(top.length, 3);
  const runs = findPriceRuns(f);
  assert.equal(runs.length, 1); assert.equal(runs[0].hours, 3);
  const st = computeStats(f, 'Europe/Berlin');
  assert.equal(Math.round(st.price.negHours), 3);
  assert.ok(st.gen[0].capturePrice > 0);
});

await test('dunkelflaute detector (Anomalies): capacity and relative thresholds, shortfall, demand filter', async () => {
  const { Frame } = await import('../js/core/frame.js');
  const { deriveAll } = await import('../js/core/derive.js');
  const { detectDunkelflaute } = await import('../js/core/analysis.js');
  const start = Date.UTC(2024, 10, 1); const H = 3600000;
  const make = (withCap, coldLoad) => {
    const f = new Frame('DE_LU', start, start + 10 * 86400000);
    const low = i => { const h = i / 4; return h >= 72 && h < 120; }; // 48 h at 5 % CF
    f.derive('gen:B19', { kind: 'power', unit: 'MW', label: 'w' }, i => (low(i) ? 3000 : 25000));
    if (withCap) f.derive('cap:B19', { kind: 'capacity', unit: 'MW', label: 'c' }, () => 60000);
    f.derive('load', { kind: 'power', unit: 'MW', label: 'l' }, i => (coldLoad && low(i) ? 70000 : 60000));
    f.derive('price', { kind: 'price', unit: 'EUR/MWh', label: 'p' }, i => (low(i) ? 300 : 80));
    return deriveAll(f);
  };
  const f = make(true, false);
  let r = detectDunkelflaute(f, { basis: 'cap', thr: 10, win: 24, minH: 24 });
  assert.equal(r.events.length, 1);
  const e = r.events[0];
  assert.equal(e.start, start + 72 * H); assert.equal(e.hours, 48); assert.equal(e.trough >= e.start && e.trough < e.end, true);
  assert.equal(Math.round(e.meanCf), 5);
  assert.equal(Math.round(e.deficitMWh), (20600 - 3000) * 48); // average output 20 600 MW over the period
  assert.equal(Math.round(e.meanPrice), 300);
  assert.equal(Math.round(e.meanResidual), 57000);
  // 48-h mean below 6 % of capacity: the event is exactly 48 h, so it is found
  assert.equal(detectDunkelflaute(f, { basis: 'cap', thr: 6, win: 48, minH: 24 }).events.length, 1);
  // 4 % of capacity: nothing
  assert.equal(detectDunkelflaute(f, { basis: 'cap', thr: 4, win: 24, minH: 24 }).events.length, 0);
  // relative: 50 % of the average CF (34.3 %) = 17.2 % of capacity
  r = detectDunkelflaute(f, { basis: 'mean', thr: 50, win: 24, minH: 24 });
  assert.equal(r.events.length, 1); assert.equal(Math.round(r.limit * 10), 172);
  // longer than the event: nothing
  assert.equal(detectDunkelflaute(f, { basis: 'cap', thr: 10, win: 24, minH: 49 }).events.length, 0);
  // no capacity data: an error for the capacity basis, the relative basis works from generation
  const g = make(false, false);
  assert.equal(detectDunkelflaute(g, { basis: 'cap' }).error, 'nocap');
  r = detectDunkelflaute(g, { basis: 'mean', thr: 50 });
  assert.equal(r.usedCap, false); assert.equal(r.events.length, 1); assert.equal(r.events[0].hours, 48);
  // demand filter: flat load is not "high", a cold spell is
  assert.equal(detectDunkelflaute(f, { demand: 'high' }).events.length, 0);
  const c = detectDunkelflaute(make(true, true), { demand: 'high' });
  assert.equal(c.events.length, 1); assert.equal(c.events[0].highDemand, true);
});

await test('crypto: round trip, wrong passphrase rejected, tamper detected', async () => {
  const { newHeader, unlock, encryptBytes, decryptBytes } = await import('../js/core/crypto.js');
  const { header, key } = await newHeader('correct horse battery staple');
  assert.equal(header.iterations, 600000);
  const data = new TextEncoder().encode('{"price":[1,2,3]}');
  const enc = await encryptBytes(key, data);
  assert.notDeepEqual(enc.subarray(12, 12 + data.length), data);
  const k2 = await unlock('correct horse battery staple', header);
  assert.ok(k2);
  assert.deepEqual(await decryptBytes(k2, enc), data);
  assert.equal(await unlock('wrong passphrase!!', header), null);
  enc[20] ^= 1;
  await assert.rejects(() => decryptBytes(k2, enc));
});

await test('ENTSO-E internal timeout is retried; live failure falls back to snapshot copy', async () => {
  let calls = 0;
  const ack = '<Acknowledgement_MarketDocument><Reason><code>999</code><text>An unexpected error occurred: I/O error ... Timeout deadline: 5000 MILLISECONDS</text></Reason></Acknowledgement_MarketDocument>';
  const flaky = async () => (++calls < 2 ? new Response(ack, { status: 400, headers: { 'content-type': 'text/xml' } }) : new Response(noDataDoc(), { headers: { 'content-type': 'text/xml' } }));
  const c = new EntsoeClient(flaky, { retries: 2 });
  const t0 = Date.now();
  const docs = await c.query({ documentType: 'A65' });
  assert.equal(calls, 2); assert.deepEqual(docs, []);
  assert.ok(Date.now() - t0 < 10000);
  // fallback
  const dead = new EntsoeClient(async () => new Response(ack.replace('unexpected error occurred: I/O error ... Timeout deadline: 5000 MILLISECONDS', 'Some permanent failure'), { status: 400, headers: { 'content-type': 'text/xml' } }), { retries: 0 });
  const snapChunk = { v: 1, ds: 'price', area: 'FR', chunk, fetched: Date.UTC(2024, 1, 1), series: [{ id: 'price', kind: 'price', unit: 'EUR/MWh', label: 'p', segs: [{ s: Date.UTC(2024, 0, 1), r: 'PT60M', v: [50] }] }], warnings: [] };
  const snapshot = { has: () => true, get: async () => snapChunk, fetchedAt: () => 0, isPartial: () => false };
  const loader = new Loader({ client: dead, snapshot });
  // without Update, a saved copy is used as it is: no API call at all
  const f0 = await loader.load('FR', ['price'], Date.UTC(2024, 0, 1), Date.UTC(2024, 0, 1, 1));
  assert.equal(f0.col('price').data[0], 50); assert.equal(loader.stats.live, 0);
  assert.ok(!f0.warnings.some(w => /live update failed/.test(w)));
  // Update pressed: the API is asked, and its failure falls back to the saved copy
  loader.refresh = true; loader.mem.clear();
  const f = await loader.load('FR', ['price'], Date.UTC(2024, 0, 1), Date.UTC(2024, 0, 1, 1));
  assert.equal(f.col('price').data[0], 50);
  assert.ok(f.warnings.some(w => /live update failed/.test(w)));
  assert.equal(f.errors.length, 0);
});

await test('countries: DK sums its zones, drops internal border, shows each zone price', async () => {
  const xml = (v, key = 'quantity') => `<?xml version="1.0"?><X_MarketDocument><TimeSeries><curveType>A01</curveType><MktPSRType><psrType>B19</psrType></MktPSRType><Period><timeInterval><start>2024-01-01T00:00Z</start><end>2024-01-01T01:00Z</end></timeInterval><resolution>PT60M</resolution><Point><position>1</position><${key}>${v}</${key}></Point></Period></TimeSeries></X_MarketDocument>`;
  const DK1 = '10YDK-1--------W', DK2 = '10YDK-2--------M', DE = '10Y1001A1001A82H';
  const seen = [];
  const t = async p => {
    seen.push(p);
    const r = b => new Response(b, { headers: { 'content-type': 'text/xml' } });
    if (p.documentType === 'A75') return r(xml(p.in_Domain === DK1 ? 1000 : 400));
    if (p.documentType === 'A44') return r(xml(p.in_Domain === DK1 ? 50 : 70, 'price.amount'));
    if (p.documentType === 'A11') {
      if (p.out_Domain === DK1 && p.in_Domain === DK2) return r(xml(999)); // internal: must be ignored
      if (p.out_Domain === DE && p.in_Domain === DK1) return r(xml(300));
      if (p.out_Domain === DK2 && p.in_Domain === DE) return r(xml(100));
    }
    return r(noDataDoc());
  };
  const loader = new Loader({ client: new EntsoeClient(t) });
  const f = await loader.load('DK', ['gen', 'price', 'flows'], Date.UTC(2024, 0, 1), Date.UTC(2024, 0, 1, 1));
  assert.equal(f.col('gen:B19').data[0], 1400);
  assert.equal(f.col('price:DK_1').data[0], 50);
  assert.equal(f.col('price:DK_2').data[0], 70);
  assert.equal(f.col('price').data[0], 50); // reference zone DK1
  assert.equal(f.col('netflow:DE_LU').data[0], 200); // 300 in via DK1, 100 out via DK2
  assert.ok(!f.ids('flow:').some(id => id.includes('DK_1>DK_2') || id.includes('DK_2>DK_1') || id.includes('DK>DK')));
  assert.equal(f.col('netflow:total').data[0], 200);
});

await test('countries: DE uses its own generation, DE-LU price and DE-LU borders', async () => {
  const seen = [];
  const t = async p => { seen.push(p); return new Response(noDataDoc(), { headers: { 'content-type': 'text/xml' } }); };
  const loader = new Loader({ client: new EntsoeClient(t) });
  await loader.load('DE', ['gen', 'price', 'flows'], Date.UTC(2024, 0, 1), Date.UTC(2024, 0, 1, 1));
  assert.ok(seen.some(p => p.documentType === 'A75' && p.in_Domain === '10Y1001A1001A83F'));
  assert.ok(seen.some(p => p.documentType === 'A44' && p.in_Domain === '10Y1001A1001A82H'));
  const flows = seen.filter(p => p.documentType === 'A11');
  assert.equal(flows.length, 22); // 11 DE-LU borders x 2 directions
  assert.ok(flows.every(p => p.in_Domain === '10Y1001A1001A82H' || p.out_Domain === '10Y1001A1001A82H'));
});

await test('compare years: windows where every condition holds, merged into periods', async () => {
  const N = 40;
  const arr = f => Float64Array.from({ length: N }, (_, i) => f(i));
  const low = (i, a, b) => (i >= a && i <= b ? 80 : 100);
  // wind lower in both zones on days 10-24, nuclear only in FR (lower days 5-30), load higher together, gas higher in IT
  const data = {
    IT: { base: { wind: arr(i => low(i, 10, 24)), nuc: arr(() => 0), load: arr(() => 105), gas: arr(() => 120) },
          comp: { wind: arr(() => 100), nuc: arr(() => 0), load: arr(() => 100), gas: arr(() => 100) } },
    FR: { base: { wind: arr(i => low(i, 8, 30)), nuc: arr(i => low(i, 5, 30)), load: arr(() => 98), gas: arr(() => 10) },
          comp: { wind: arr(() => 100), nuc: arr(() => 100), load: arr(() => 100), gas: arr(() => 10) } },
  };
  const conds = [
    { item: 'wind', scope: 'each', dir: 'lower', pct: 0 },
    { item: 'nuc', scope: 'each', dir: 'lower', pct: 0 },   // IT has no nuclear: only FR counts
    { item: 'load', scope: 'all', dir: 'higher', pct: 0 },  // +5 % and -2 % together: +1.5 %
    { item: 'gas', scope: 'IT', dir: 'higher', pct: 10 },
  ];
  const r = findYoyPeriods(data, conds, { days: N, minDays: 7 });
  assert.deepEqual(r.periods.map(p => [p.a, p.b]), [[4, 30]]); // windows starting 4..24 overlap IT's low days 10-24
  const s = periodSummary(data, conds, 10, 24);
  assert.ok(Math.abs(s[0].per.IT + 0.2) < 1e-9 && Math.abs(s[2].all - 0.015) < 1e-9);
  assert.deepEqual(s[1].zones, ['FR']);
  // a missing day breaks every window that contains it
  data.FR.base.wind[15] = NaN;
  assert.deepEqual(findYoyPeriods(data, conds, { days: N, minDays: 7 }).periods.map(p => [p.a, p.b]), [[4, 14], [16, 30]]);
  // stricter minimum change: the wind drop is 20 %, so 25 % finds nothing
  assert.equal(findYoyPeriods(data, [{ ...conds[0], pct: 25 }], { days: N, minDays: 7 }).periods.length, 0);
});

await test('week drops: each week against the one before, all or any condition', async () => {
  const N = 35; // 5 weeks
  const wind = Float64Array.from({ length: N }, (_, i) => (i >= 14 && i < 21 ? 50 : 100));  // week 3 halves
  const hydro = Float64Array.from({ length: N }, (_, i) => (i >= 21 && i < 28 ? 85 : 100)); // week 4 -15 %
  const daily = { IT: { wind, hydro }, FR: { wind: Float64Array.from(wind), hydro: Float64Array.from({ length: N }, () => 100) } };
  const conds = [{ item: 'wind', scope: 'each', dir: 'lower', pct: 20 }, { item: 'hydro', scope: 'IT', dir: 'lower', pct: 10 }];
  const starts = [7, 14, 21, 28];
  assert.deepEqual(findWeekDrops(daily, conds, { starts, mode: 'any' }).weeks.map(w => w.a), [14, 21]);
  assert.deepEqual(findWeekDrops(daily, conds, { starts, mode: 'all' }).weeks.map(w => w.a), []);
  const w = findWeekDrops(daily, [conds[0]], { starts }).weeks;
  assert.deepEqual(w.map(x => x.a), [14]);
  assert.ok(Math.abs(w[0].sum[0].per.FR + 0.5) < 1e-9);
});

await test('loader: a newer daily copy replaces what the browser kept', async () => {
  const { Loader } = await import('../js/core/loader.js');
  const ch = { id: '2026-12', start: Date.UTC(2026, 11, 1), end: Date.UTC(2027, 0, 1) };
  const mk = (fetched, id) => ({ fetched, series: [{ id }], warnings: [] });
  const T = d => Date.UTC(2026, 11, d);
  const make = (kept, copy, partial = false) => new Loader({
    store: { get: async () => kept, put: async () => {} },
    snapshot: { has: () => true, get: async () => copy, fetchedAt: () => copy.fetched, isPartial: () => partial },
  });
  const pick = async l => (await l.getChunk('load', 'IT', ch)).series[0].id;
  assert.equal(await pick(make(mk(T(5), 'old'), mk(T(30), 'copy'))), 'copy');
  assert.equal(await pick(make(mk(T(31), 'live'), mk(T(30), 'copy'))), 'live'); // fetched live after the copy
  const final = mk(Date.UTC(2027, 0, 20), 'final');
  assert.equal(await pick(make(final, mk(Date.UTC(2027, 1, 1), 'copy'))), 'copy');         // late corrections
  assert.equal(await pick(make(final, mk(Date.UTC(2027, 1, 1), 'copy'), true)), 'final'); // the copy lacks GB borders
  // the copy was refreshed while the page stayed open
  const copy = mk(T(10), 'a'); const l = make(null, copy);
  assert.equal(await pick(l), 'a');
  l.snapshot.get = async () => mk(T(12), 'b'); l.snapshot.fetchedAt = () => T(12);
  assert.equal(await pick(l), 'b');
});

await test('compare years: days are paired by calendar date across 29 February', async () => {
  const { pairDays } = await import('../js/core/yoy.js');
  assert.deepEqual(pairDays('2024-02-28', '2023-02-28', 3), [0, 0, 1]); // 28 Feb, 29 Feb → 28 Feb, 1 Mar
  assert.deepEqual(pairDays('2025-02-28', '2024-02-28', 2), [0, 2]);    // 1 March skips 29 Feb
  assert.equal(pairDays('2024-01-01', '2023-01-01', 366).at(-1), 364);  // 31 December with 31 December
  assert.equal(pairDays('2026-12-30', '2025-12-30', 4).at(-1), 3);      // across New Year
});

await test('coverage: a source that stops is found; pumping, nights and small plants are not', async () => {
  const { incomplete, hourly } = await import('../js/core/coverage.js');
  const H = 240;
  const mk = (id, mw, on) => { const has = Uint8Array.from({ length: H }, (_, h) => +on(h)); return { id, has, energy: has.reduce((a, b) => a + b, 0) * mw }; };
  const list = [
    mk('gen:B04', 5000, () => true),
    mk('gen:B19', 9000, h => h < 60),                         // wind stops after 60 hours
    mk('gen:B16', 2000, h => h % 24 > 7 && h % 24 < 16),      // solar: nothing at night
    mk('gen:B10:cons', 3000, h => h > 200), mk('gen:B10', 3000, h => h < 50),
    mk('gen:B06', 20, h => h < 10),                           // tiny oil plant
  ];
  const r = incomplete(list, H);
  assert.equal(r.best, 1);
  assert.deepEqual(r.short.map(s => [s.id, s.share]), [['gen:B19', 0.25]]);
  const s = hourly([{ id: 'x', segs: [{ s: 0, r: 'PT15M', v: [4, 4, null, null, null, null, null, null, 8] }] }], 0, 3, { PT15M: 9e5 });
  assert.deepEqual([...s[0].has], [1, 0, 1]); assert.equal(s[0].energy, 4);
});

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
