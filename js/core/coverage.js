// How complete a set of series is, looking at each one separately. Used by the nightly download (to ask again
// for what is missing) and by Generation by year (to warn that a total is too low).
//
// Many holes are normal: pumped storage and batteries only report when they run, solar stays silent at night,
// small oil plants run now and then. So a series counts as incomplete only if it misses GAP_HOURS in a row,
// is clearly less complete than the best series of its group, and weighs at least MIN_WEIGHT of the total.
const GAP_HOURS = 20;      // longer than the longest winter night
const MIN_WEIGHT = 0.01;   // 1 % of the group's average power
const MARGIN = 0.02;       // less complete than the best series by more than this
const INTERMITTENT = /:cons$|^gen:B(10|25)$/; // pumping, pumped storage, batteries

/**
 * @param list [{ id, has: Uint8Array (1 = this hour has data), energy: sum of absolute values }]
 * @returns { best: share of hours of the most complete series, short: [{ id, share, gap, weight }] }
 *   A series with no data at all has weight null (its size is unknown).
 */
export function incomplete(list, hours) {
  const rows = list.map(({ id, has, energy }) => {
    let n = 0; let run = 0; let gap = 0;
    for (let i = 0; i < hours; i++) { if (has[i]) { n++; run = 0; } else if (++run > gap) gap = run; }
    return { id, share: hours ? n / hours : 1, gap, mean: n ? energy / n : null };
  });
  const best = rows.reduce((a, r) => Math.max(a, r.share), 0);
  const total = rows.reduce((a, r) => a + (r.mean ?? 0), 0);
  const short = rows.filter(r => !INTERMITTENT.test(r.id) && r.gap >= Math.min(GAP_HOURS, hours) && r.share < best - MARGIN
    && (r.mean === null || r.mean >= MIN_WEIGHT * total))
    .map(r => ({ id: r.id, share: r.share, gap: r.gap, weight: r.mean === null || !total ? null : r.mean / total }));
  return { best, short };
}

/** Saved series ({ id, segs: [{ s, r, v }] }) → the list `incomplete` reads; resMs turns 'PT15M' into milliseconds. */
export function hourly(series, start, hours, resMs) {
  const H = 3600_000; const byId = new Map();
  for (const s of series) {
    if (!byId.has(s.id)) byId.set(s.id, { id: s.id, has: new Uint8Array(hours), energy: 0 });
    const o = byId.get(s.id);
    for (const g of s.segs) {
      const r = resMs[g.r]; if (!r) return null; // a resolution without a fixed length (monthly…)
      g.v.forEach((v, i) => {
        if (v === null) return;
        const t = g.s + i * r - start;
        for (let h = Math.max(0, Math.floor(t / H)); h < hours && h * H < t + r; h++) o.has[h] = 1;
        o.energy += Math.abs(v) * r / H;
      });
    }
  }
  return [...byId.values()];
}
