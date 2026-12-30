// Compare years: find stretches of days when a set of conditions on year-over-year changes all hold.
// Pure functions on daily values, so they run the same in the browser and in tests.
//
// data: { [zone]: { base: { [item]: Float64Array(days) }, comp: { [item]: Float64Array(days) } } }
//   base = the period searched (e.g. summer 2026), comp = the same days a year (or more) earlier.
//   A missing item is undefined; a missing day is NaN.
// conditions: [{ item, scope: 'each' | 'all' | <zone>, dir: 'lower' | 'higher', pct: 0, agg: 'sum' | 'mean' }]
//   'each' = must hold in every zone that has the item; 'all' = on the zones added together.
//   pct = minimum size of the change in % (0 = any change in that direction).

/**
 * The day of another year each day is compared with, as an index into that year's days (which start at `cfrom`):
 * the same calendar date, so 29 February never shifts the days after it (29 Feb is paired with 28 Feb).
 */
export function pairDays(from, cfrom, n) {
  const DAY = 864e5; const a0 = Date.parse(from + 'T00:00:00Z'); const c0 = Date.parse(cfrom + 'T00:00:00Z');
  const dy = new Date(c0).getUTCFullYear() - new Date(a0).getUTCFullYear();
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(a0 + i * DAY); const y = d.getUTCFullYear() + dy; const m = d.getUTCMonth();
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return Math.round((Date.UTC(y, m, Math.min(d.getUTCDate(), last)) - c0) / DAY);
  });
}

/** Total (or mean) of one item over days [a, b] in one zone and year; NaN if a day is missing. */
function windowValue(arr, a, b, agg) {
  if (!arr) return NaN;
  let s = 0;
  for (let i = a; i <= b; i++) { const v = arr[i]; if (!Number.isFinite(v)) return NaN; s += v; }
  return agg === 'mean' ? s / (b - a + 1) : s;
}

/** Zones where an item exists: some non-zero value in either year (so DE nuclear after 2023 doesn't count). */
export function zonesWithItem(data, item, zones = Object.keys(data)) {
  return zones.filter(z => {
    const d = data[z];
    if (!d) return false;
    for (const arr of [d.base[item], d.comp[item]]) if (arr && arr.some(v => Number.isFinite(v) && Math.abs(v) > 1e-9)) return true;
    return false;
  });
}

/** Change in a window for one condition: per zone and, for 'all', combined. */
export function conditionChanges(data, cond, a, b, zones = Object.keys(data)) {
  const agg = cond.agg ?? 'sum';
  const has = zonesWithItem(data, cond.item, zones);
  const per = {};
  for (const z of has) {
    const x = windowValue(data[z].base[cond.item], a, b, agg);
    const y = windowValue(data[z].comp[cond.item], a, b, agg);
    // relative to the size of last year's value, so a shrinking negative (e.g. less pumping) reads as a rise
    per[z] =Number.isFinite(x) && Number.isFinite(y) && y !== 0 ? (x - y) / Math.abs(y) : NaN;
  }
  let all = NaN;
  if (has.length) {
    let x = 0; let y = 0; let ok = true;
    for (const z of has) {
      const xv = windowValue(data[z].base[cond.item], a, b, agg);
      const yv = windowValue(data[z].comp[cond.item], a, b, agg);
      if (!Number.isFinite(xv) || !Number.isFinite(yv)) { ok = false; break; }
      x += xv; y += yv;
    }
    if (ok && y !== 0) all = (x - y) / Math.abs(y);
  }
  return { per, all, zones: has };
}

const passes = (ch, cond) => Number.isFinite(ch) && (cond.dir === 'lower' ? ch < 0 && ch <= -cond.pct / 100 : ch > 0 && ch >= cond.pct / 100);

/** Does one condition hold in a window? Returns null if it can't be judged (no zone has the item). */
export function conditionHolds(data, cond, a, b, zones = Object.keys(data)) {
  const c = conditionChanges(data, cond, a, b, zones);
  if (!c.zones.length) return null;
  if (cond.scope === 'all') return passes(c.all, cond);
  if (cond.scope === 'each') return c.zones.every(z => passes(c.per[z], cond));
  if (!(cond.scope in c.per)) return null; // that zone doesn't have the item
  return passes(c.per[cond.scope], cond);
}

/**
 * Find periods of at least `minDays` days: every window of `minDays` days inside them meets all conditions.
 * Returns { periods: [{ a, b, windows }], ignored: [condition index] } with day indexes into the arrays.
 */
export function findYoyPeriods(data, conditions, { days, minDays = 7, zones = Object.keys(data) } = {}) {
  const ignored = new Set();
  const ok = [];
  for (let a = 0; a + minDays - 1 < days; a++) {
    const b = a + minDays - 1;
    let all = true;
    conditions.forEach((cond, k) => {
      if (!all) return;
      const h = conditionHolds(data, cond, a, b, zones);
      if (h === null) { ignored.add(k); return; }
      if (!h) all = false;
    });
    ok.push(all);
  }
  const periods = [];
  for (let i = 0; i < ok.length; i++) {
    if (!ok[i]) continue;
    let j = i;
    while (j + 1 < ok.length && ok[j + 1]) j++;
    periods.push({ a: i, b: j + minDays - 1, windows: j - i + 1 });
    i = j;
  }
  return { periods, ignored: [...ignored] };
}

/** % changes over a whole period, for the result table: per condition, per zone and combined. */
export function periodSummary(data, conditions, a, b, zones = Object.keys(data)) {
  return conditions.map(cond => {
    const c = conditionChanges(data, cond, a, b, zones);
    const holds = conditionHolds(data, cond, a, b, zones);
    return { ...c, holds };
  });
}

/**
 * Week drops: each calendar week compared with the week before.
 * daily: { [zone]: { [item]: Float64Array } } covering the week before the first week too.
 * starts: indexes of the Mondays to judge (each must be ≥ 7). mode: 'all' or 'any' condition.
 * Returns [{ a, b, sum, hit: [bool per condition] }] for the weeks that match.
 */
export function findWeekDrops(daily, conditions, { starts, mode = 'all', zones = Object.keys(daily) } = {}) {
  // the week before, as the "comparison" series: comp[d] = value 7 days earlier
  const data = {};
  for (const z of zones) {
    const base = {}; const comp = {};
    for (const [item, arr] of Object.entries(daily[z] ?? {})) {
      base[item] = arr;
      comp[item] = Float64Array.from(arr, (_, i) => (i >= 7 ? arr[i - 7] : NaN));
    }
    data[z] = { base, comp };
  }
  const out = [];
  const ignored = new Set();
  for (const a of starts) {
    const b = a + 6;
    const hit = conditions.map((c, k) => { const h = conditionHolds(data, c, a, b, zones); if (h === null) ignored.add(k); return h; });
    const judged = hit.filter(h => h !== null);
    const ok = judged.length && (mode === 'any' ? judged.some(Boolean) : judged.every(Boolean));
    if (ok) out.push({ a, b, hit, sum: periodSummary(data, conditions, a, b, zones) });
  }
  return { weeks: out, ignored: [...ignored] };
}
