// Statistics and event detection on a loaded Frame.
import { STEP, HOUR, tzOffset } from './time.js';
import { PSR } from './psr.js';

const QH = STEP / HOUR; // 0.25 h

function localParts(ms, tz) {
  const d = new Date(ms + tzOffset(tz, ms));
  return { dow: (d.getUTCDay() + 6) % 7, hour: d.getUTCHours(), dayKey: Math.floor((ms + tzOffset(tz, ms)) / 86_400_000) };
}

/** Energy, shares, capture prices and price/load statistics over the whole frame. */
export function computeStats(frame, tz) {
  const price = frame.col('price')?.data;
  const n = frame.n;
  const genRows = [];
  const genIds = frame.ids('gen:').filter(id => /^gen:B\d\d(:cons)?$/.test(id));
  let totalGen = 0;
  for (const id of genIds) {
    const d = frame.col(id).data;
    let e = 0; let k = 0; let max = -Infinity; let pe = 0; let pw = 0;
    for (let i = 0; i < n; i++) {
      const v = d[i];
      if (Number.isNaN(v)) continue;
      e += v * QH; k++;
      if (v > max) max = v;
      if (price && !Number.isNaN(price[i])) { pe += v * price[i]; pw += v; }
    }
    if (!k) continue;
    const psr = id.slice(4, 7);
    const cons = id.endsWith(':cons');
    if (!cons) totalGen += e;
    const capCol = frame.col(`cap:${psr}`)?.data;
    let capMean = NaN;
    if (capCol) { let s = 0; let c = 0; for (let i = 0; i < n; i++) if (!Number.isNaN(capCol[i])) { s += capCol[i]; c++; } capMean = c ? s / c : NaN; }
    const meanMW = e / (k * QH);
    genRows.push({
      id, psr, name: (PSR[psr]?.name ?? psr) + (cons ? ' (consumption)' : ''), cons,
      energyMWh: e, meanMW, maxMW: max, coverage: k / n,
      capacityMW: capMean, cf: capMean > 0 && !cons ? (100 * meanMW) / capMean : NaN,
      capturePrice: pw > 0 ? pe / pw : NaN,
    });
  }
  genRows.sort((a, b) => (PSR[a.psr]?.order ?? 99) - (PSR[b.psr]?.order ?? 99));
  for (const r of genRows) r.share = r.cons ? NaN : (100 * r.energyMWh) / totalGen;

  let priceStats = null;
  if (price) {
    let s = 0; let k = 0; let ps = 0; let pk = 0; let ops = 0; let opk = 0; let min = Infinity; let max = -Infinity; let neg = 0; let zero = 0;
    let lw = 0; let lws = 0;
    const load = frame.col('load')?.data;
    for (let i = 0; i < n; i++) {
      const v = price[i];
      if (Number.isNaN(v)) continue;
      s += v; k++;
      if (v < min) min = v;
      if (v > max) max = v;
      if (v < 0) neg += QH;
      if (v <= 0) zero += QH;
      const { dow, hour } = localParts(frame.time(i), tz);
      if (dow < 5 && hour >= 8 && hour < 20) { ps += v; pk++; } else { ops += v; opk++; }
      if (load && !Number.isNaN(load[i])) { lw += load[i]; lws += load[i] * v; }
    }
    const capRatio = (genId) => {
      const g = frame.col(genId)?.data; if (!g || !k) return NaN;
      let a = 0; let b = 0; for (let i = 0; i < n; i++) if (!Number.isNaN(g[i]) && !Number.isNaN(price[i])) { a += g[i] * price[i]; b += g[i]; }
      return b > 0 ? a / b : NaN;
    };
    priceStats = {
      unit: frame.col('price').unit, base: k ? s / k : NaN, peak: pk ? ps / pk : NaN, offPeak: opk ? ops / opk : NaN,
      min, max, negHours: neg, zeroOrNegHours: zero, coverage: k / n,
      loadWeighted: lw > 0 ? lws / lw : NaN,
      captureWind: capRatio('gen:wind'), captureSolar: capRatio('gen:solar'),
    };
    priceStats.captureRateWind = priceStats.captureWind / priceStats.base * 100;
    priceStats.captureRateSolar = priceStats.captureSolar / priceStats.base * 100;
  }

  const series = id => {
    const d = frame.col(id)?.data; if (!d) return null;
    let e = 0; let k = 0; let max = -Infinity; let min = Infinity; let tMax = 0; let tMin = 0;
    for (let i = 0; i < n; i++) { const v = d[i]; if (Number.isNaN(v)) continue; e += v * QH; k++; if (v > max) { max = v; tMax = frame.time(i); } if (v < min) { min = v; tMin = frame.time(i); } }
    return k ? { energyMWh: e, meanMW: e / (k * QH), maxMW: max, minMW: min, tMax, tMin, coverage: k / n } : null;
  };
  return {
    gen: genRows, totalGenMWh: totalGen, price: priceStats,
    load: series('load'), residual: series('residual'), netImport: series('netflow:total'), netSched: series('netsched:total'),
    vres: series('gen:vres'), resShare: series('share:res'),
  };
}

/** Hourly (UTC-aligned) means of a column, used by the event detectors. */
export function hourly(frame, id) {
  const d = frame.col(id)?.data;
  if (!d) return null;
  const per = HOUR / STEP;
  const m = Math.floor(frame.n / per);
  const out = new Float64Array(m);
  for (let h = 0; h < m; h++) {
    let s = 0; let k = 0;
    for (let j = 0; j < per; j++) { const v = d[h * per + j]; if (!Number.isNaN(v)) { s += v; k++; } }
    out[h] = k ? s / k : NaN;
  }
  return out;
}

function meanOf(arr, a, b) {
  if (!arr) return NaN;
  let s = 0; let k = 0;
  for (let i = a; i < b; i++) if (!Number.isNaN(arr[i])) { s += arr[i]; k++; }
  return k ? s / k : NaN;
}
function maxOf(arr, a, b) {
  if (!arr) return NaN;
  let m = -Infinity; for (let i = a; i < b; i++) if (arr[i] > m) m = arr[i];
  return m === -Infinity ? NaN : m;
}
function minOf(arr, a, b) {
  if (!arr) return NaN;
  let m = Infinity; for (let i = a; i < b; i++) if (arr[i] < m) m = arr[i];
  return m === Infinity ? NaN : m;
}

function context(frame, h) {
  const ids = ['price', 'load', 'residual', 'gen:vres', 'cf:vres', 'netflow:total', 'share:res'];
  const o = {};
  for (const id of ids) o[id] = h[id] ?? (h[id] = hourly(frame, id));
  return o;
}

/**
 * Dunkelflaute: periods where the rolling mean of the wind (+solar) capacity factor
 * stays below a threshold. Defaults follow common definitions (e.g. < 10 % over 24 h).
 */
export function findDunkelflaute(frame, { metric = 'cf:vres', threshold = 10, window = 24, minHours = 24 } = {}) {
  const h = {};
  const cf = hourly(frame, metric);
  if (!cf) return { events: [], missing: metric };
  const ctx = context(frame, h);
  const m = cf.length;
  const half = Math.floor(window / 2);
  const flag = new Uint8Array(m);
  // centred rolling mean
  let s = 0; let k = 0;
  const pre = new Float64Array(m + 1); const cnt = new Float64Array(m + 1);
  for (let i = 0; i < m; i++) { pre[i + 1] = pre[i] + (Number.isNaN(cf[i]) ? 0 : cf[i]); cnt[i + 1] = cnt[i] + (Number.isNaN(cf[i]) ? 0 : 1); }
  for (let i = 0; i < m; i++) {
    const a = Math.max(0, i - half); const b = Math.min(m, a + window);
    s = pre[b] - pre[a]; k = cnt[b] - cnt[a];
    if (k >= window * 0.75 && s / k < threshold) for (let j = a; j < b; j++) flag[j] = 1;
  }
  const events = [];
  for (let i = 0; i < m;) {
    if (!flag[i]) { i++; continue; }
    let j = i; while (j < m && flag[j]) j++;
    const runEnd = j;
    // trim edges to hours that are themselves below the threshold
    while (i < j && !(cf[i] < threshold)) i++;
    while (j > i && !(cf[j - 1] < threshold)) j--;
    if (j - i >= minHours) {
      events.push({
        start: frame.start + i * HOUR, end: frame.start + j * HOUR, hours: j - i,
        meanCf: meanOf(cf, i, j), minCf: minOf(cf, i, j),
        meanResidual: meanOf(ctx.residual, i, j), maxResidual: maxOf(ctx.residual, i, j),
        meanPrice: meanOf(ctx.price, i, j), maxPrice: maxOf(ctx.price, i, j),
        meanNetImport: meanOf(ctx['netflow:total'], i, j), meanLoad: meanOf(ctx.load, i, j),
      });
    }
    i = runEnd;
  }
  return { events };
}

/**
 * Dunkelflaute detector used by the Anomalies panel.
 * An event is a stretch of hours where the moving mean of the wind (+ solar) capacity factor stays below a threshold.
 * The capacity factor is capacity-weighted (total wind + solar output / total wind + solar capacity), so wind and solar
 * can make up for each other, as the literature recommends (Kittel & Schill 2024).
 *
 * @param {{tech?: 'vres'|'wind', basis?: 'cap'|'mean', thr?: number, win?: number, minH?: number, demand?: 'all'|'high'}} o
 *   basis 'cap':  thr is a % of installed capacity (e.g. 6 % over 48 h as in Mockert et al. 2023). Needs capacity data.
 *   basis 'mean': thr is a % of the period's average output (e.g. 50 %). Works without capacity data, from generation alone.
 *   win: moving-mean window in hours (1 = every single hour below the threshold). minH: shortest event kept, in hours.
 *   demand 'high': keep only events whose average load is above the period's average ("kalte Dunkelflaute").
 * @returns {{events: object[], limit: number, avgSeries: number, avgCf: number, usedCap: boolean, hours: number} | {error: string}}
 *   Events are sorted by energy deficit (most severe first). Times are UTC ms; MW/MWh values are hourly means/sums.
 */
export function detectDunkelflaute(frame, { tech = 'vres', basis = 'cap', thr = 10, win = 24, minH = 24, demand = 'all' } = {}) {
  const gen = hourly(frame, tech === 'wind' ? 'gen:wind' : 'gen:vres');
  if (!gen) return { error: 'nogen' };
  const cf = hourly(frame, tech === 'wind' ? 'cf:wind' : 'cf:vres');
  if (!cf && basis === 'cap') return { error: 'nocap' };
  const s = cf ?? gen; // relative to the mean, a generation series has the same shape while capacity is constant
  const m = s.length;
  const avgS = meanOf(s, 0, m);
  if (!Number.isFinite(avgS) || avgS <= 0) return { error: 'nodata' };
  const limit = basis === 'cap' ? thr : (avgS * thr) / 100;
  const W = Math.max(1, Math.round(win));
  if (m < W) return { error: 'short' };

  // flag every hour inside a window whose mean is below the limit (at least 75 % of the window's hours with data)
  const pre = new Float64Array(m + 1); const cnt = new Float64Array(m + 1);
  for (let i = 0; i < m; i++) { const ok = !Number.isNaN(s[i]); pre[i + 1] = pre[i] + (ok ? s[i] : 0); cnt[i + 1] = cnt[i] + (ok ? 1 : 0); }
  const flag = new Uint8Array(m);
  for (let a = 0; a + W <= m; a++) {
    const k = cnt[a + W] - cnt[a];
    if (k >= Math.max(1, W * 0.75) && (pre[a + W] - pre[a]) / k < limit) flag.fill(1, a, a + W);
  }

  const load = hourly(frame, 'load'); const residual = hourly(frame, 'residual');
  const price = hourly(frame, 'price'); const imp = hourly(frame, 'netflow:total');
  const avgGen = meanOf(gen, 0, m); const avgLoad = meanOf(load, 0, m);
  const events = [];
  for (let i = 0; i < m;) {
    if (!flag[i]) { i++; continue; }
    let j = i; while (j < m && flag[j]) j++;
    const runEnd = j;
    // the event starts and ends on hours that are themselves below the limit
    while (i < j && !(s[i] < limit)) i++;
    while (j > i && !(s[j - 1] < limit)) j--;
    if (j - i >= minH) {
      let trough = i; let deficit = 0;
      for (let h = i; h < j; h++) {
        if (s[h] < s[trough] || Number.isNaN(s[trough])) trough = h;
        if (!Number.isNaN(gen[h])) deficit += avgGen - gen[h]; // MWh: hourly MW over one hour
      }
      const meanLoad = meanOf(load, i, j);
      events.push({
        i0: i, i1: j, hours: j - i, start: frame.start + i * HOUR, end: frame.start + j * HOUR, trough: frame.start + trough * HOUR,
        meanCf: meanOf(cf, i, j), minCf: minOf(cf, i, j), relMean: (100 * meanOf(s, i, j)) / avgS,
        deficitMWh: deficit, meanGen: meanOf(gen, i, j),
        meanLoad, loadRel: (100 * meanLoad) / avgLoad, highDemand: meanLoad > avgLoad,
        meanResidual: meanOf(residual, i, j), maxResidual: maxOf(residual, i, j),
        meanPrice: meanOf(price, i, j), maxPrice: maxOf(price, i, j), meanNetImport: meanOf(imp, i, j),
      });
    }
    i = runEnd;
  }
  const kept = demand === 'high' ? events.filter(e => e.highDemand) : events;
  kept.sort((a, b) => b.deficitMWh - a.deficitMWh);
  return {
    events: kept, limit, avgSeries: avgS, avgCf: cf ? avgS : NaN, usedCap: !!cf, avgGen, avgLoad,
    hours: kept.reduce((t, e) => t + e.hours, 0), noLoad: demand === 'high' && !load,
  };
}

/** Top-N hours of a metric, at most one per local day, with context. */
export function findExtremes(frame, tz, id, { n = 15, mode = 'high' } = {}) {
  const h = {};
  const x = hourly(frame, id);
  if (!x) return [];
  const ctx = context(frame, h);
  const idx = [];
  for (let i = 0; i < x.length; i++) if (!Number.isNaN(x[i])) idx.push(i);
  idx.sort((a, b) => (mode === 'high' ? x[b] - x[a] : x[a] - x[b]));
  const days = new Set();
  const out = [];
  for (const i of idx) {
    const t = frame.start + i * HOUR;
    const day = localParts(t, tz).dayKey;
    if (days.has(day)) continue;
    days.add(day);
    out.push({
      t, value: x[i], price: ctx.price?.[i], load: ctx.load?.[i], residual: ctx.residual?.[i],
      vres: ctx['gen:vres']?.[i], cf: ctx['cf:vres']?.[i], netImport: ctx['netflow:total']?.[i], resShare: ctx['share:res']?.[i],
    });
    if (out.length >= n) break;
  }
  return out;
}

/** Contiguous runs of negative (or ≤ threshold) prices. */
export function findPriceRuns(frame, { threshold = 0, minHours = 1 } = {}) {
  const p = frame.col('price')?.data;
  if (!p) return [];
  const h = {};
  const ctx = context(frame, h);
  const runs = [];
  for (let i = 0; i < frame.n;) {
    if (!(p[i] < threshold)) { i++; continue; }
    let j = i; while (j < frame.n && p[j] < threshold) j++;
    const hours = (j - i) * QH;
    if (hours >= minHours) {
      let mn = Infinity; let s = 0; for (let k = i; k < j; k++) { s += p[k]; if (p[k] < mn) mn = p[k]; }
      const hi = Math.floor(i * QH); const hj = Math.ceil(j * QH);
      runs.push({ start: frame.time(i), end: frame.time(j), hours, minPrice: mn, meanPrice: s / (j - i),
        meanVres: meanOf(ctx['gen:vres'], hi, hj), meanLoad: meanOf(ctx.load, hi, hj), meanNetImport: meanOf(ctx['netflow:total'], hi, hj),
        meanResShare: meanOf(ctx['share:res'], hi, hj) });
    }
    i = j;
  }
  return runs;
}
