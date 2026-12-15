// A Frame holds all series of one area on a common 15-minute UTC grid.
// Values are average MW (power), prices, or levels, held constant over each source interval.
import { STEP, HOUR, parseResolution, pointTime, tzOffset, bucketStart } from './time.js';

export class Frame {
  constructor(area, start, end) {
    this.area = area;
    this.start = start;
    this.end = end;
    this.n = Math.round((end - start) / STEP);
    this.cols = new Map(); // id → {id, kind, unit, label, data: Float32Array}
    this.warnings = [];
  }

  col(id) {
    return this.cols.get(id);
  }

  has(id) {
    return this.cols.has(id);
  }

  ids(prefix = '') {
    return [...this.cols.keys()].filter(k => k.startsWith(prefix));
  }

  ensure(id, info) {
    let c = this.cols.get(id);
    if (!c) {
      c = { id, kind: info.kind, unit: info.unit, label: info.label, data: new Float32Array(this.n).fill(NaN) };
      this.cols.set(id, c);
    }
    return c;
  }

  /** Write compact segments ({s, r, v}) into the grid. */
  writeSeries(series) {
    const c = this.ensure(series.id, series);
    const { data } = c;
    for (const seg of series.segs) {
      const res = parseResolution(seg.r);
      if (res.ms && res.ms < STEP) {
        // finer than the grid: average into slots
        const sum = new Map();
        seg.v.forEach((v, i) => {
          if (v === null) return;
          const slot = Math.floor((seg.s + i * res.ms - this.start) / STEP);
          if (slot < 0 || slot >= this.n) return;
          const a = sum.get(slot) ?? [0, 0];
          a[0] += v; a[1]++;
          sum.set(slot, a);
        });
        for (const [slot, [s, k]] of sum) data[slot] = s / k;
        continue;
      }
      for (let i = 0; i < seg.v.length; i++) {
        const v = seg.v[i];
        if (v === null) continue;
        const t0 = pointTime(seg.s, res, i);
        const t1 = pointTime(seg.s, res, i + 1);
        let a = Math.ceil((t0 - this.start) / STEP);
        let b = Math.ceil((t1 - this.start) / STEP);
        if (b <= 0 || a >= this.n) continue;
        a = Math.max(0, a);
        b = Math.min(this.n, b);
        data.fill(v, a, b);
      }
    }
  }

  addChunk(chunkData) {
    for (const s of chunkData.series) this.writeSeries(s);
    if (chunkData.warnings?.length) this.warnings.push(...chunkData.warnings);
  }

  /** Create a derived column from a function of slot index. */
  derive(id, info, fn) {
    const c = this.ensure(id, info);
    for (let i = 0; i < this.n; i++) c.data[i] = fn(i);
    return c;
  }

  sumOf(ids) {
    const cols = ids.map(id => this.cols.get(id)).filter(Boolean);
    return i => {
      let s = 0; let any = false;
      for (const c of cols) { const v = c.data[i]; if (!Number.isNaN(v)) { s += v; any = true; } }
      return any ? s : NaN;
    };
  }

  time(i) {
    return this.start + i * STEP;
  }

  /** Restrict to [start, end) (returns a new frame sharing nothing). */
  slice(start, end) {
    const f = new Frame(this.area, start, end);
    const off = Math.round((start - this.start) / STEP);
    for (const [id, c] of this.cols) {
      const d = new Float32Array(f.n).fill(NaN);
      for (let i = 0; i < f.n; i++) { const j = i + off; if (j >= 0 && j < this.n) d[i] = c.data[j]; }
      f.cols.set(id, { ...c, data: d });
    }
    f.warnings = [...this.warnings];
    return f;
  }
}

// ---- units ----
export const POWER_UNITS = { MW: 1, GW: 1e3, TW: 1e6 };
export const ENERGY_UNITS = { MWh: 1, GWh: 1e3, TWh: 1e6 };

export function isEnergyUnit(u) {
  return u in ENERGY_UNITS;
}

/**
 * Resample frame columns to a display resolution in a display time zone.
 * Power columns become mean MW (power units) or energy per bucket (energy units).
 * @param {Frame} frame
 * @param {string[]} ids
 * @param {{res: string, tz: string, unit: string, levelUnit?: string}} opt
 * @returns {{t: number[], tUtc: number[], hours: number[], cols: Object<string, {values: Float64Array, unit: string, kind: string, label: string}>}}
 */
export function resample(frame, ids, { res = 'hour', tz = 'UTC', unit = 'MWh', levelUnit = 'GWh' } = {}) {
  const n = frame.n;
  const bucketIdx = new Int32Array(n);
  const keys = [];
  const firstUtc = [];
  let last = null;
  for (let i = 0; i < n; i++) {
    const utc = frame.time(i);
    const local = utc + tzOffset(tz, utc);
    const k = bucketStart(local, res);
    if (k !== last) {
      // a DST fall-back hour maps back to an earlier key: merge into it
      const existing = keys.length && keys[keys.length - 1] === k ? keys.length - 1 : -1;
      if (existing < 0) { keys.push(k); firstUtc.push(utc); }
      last = k;
    }
    bucketIdx[i] = keys.length - 1;
  }
  // fall-back: identical consecutive local hours are merged above; non-consecutive (rare) stay separate
  const m = keys.length;
  const slots = new Float64Array(m);
  for (let i = 0; i < n; i++) slots[bucketIdx[i]]++;
  const hours = Array.from(slots, s => (s * STEP) / HOUR);

  const out = {};
  for (const id of ids) {
    const c = frame.col(id);
    if (!c) continue;
    const sum = new Float64Array(m);
    const cnt = new Float64Array(m);
    for (let i = 0; i < n; i++) {
      const v = c.data[i];
      if (Number.isNaN(v)) continue;
      sum[bucketIdx[i]] += v;
      cnt[bucketIdx[i]]++;
    }
    const values = new Float64Array(m);
    let u = c.unit;
    let scale = 1;
    let energy = false;
    if (c.kind === 'power') {
      if (isEnergyUnit(unit)) { energy = true; scale = ENERGY_UNITS[unit]; u = unit; } else { scale = POWER_UNITS[unit] ?? 1; u = unit; }
    } else if (c.kind === 'capacity') {
      if (isEnergyUnit(unit)) { scale = unit === 'MWh' ? 1 : 1e3; u = scale === 1 ? 'MW' : 'GW'; } // capacity is always power
      else { scale = POWER_UNITS[unit] ?? 1; u = unit in POWER_UNITS ? unit : 'MW'; }
    } else if (c.kind === 'level') {
      scale = ENERGY_UNITS[levelUnit] ?? 1; u = levelUnit;
    }
    for (let b = 0; b < m; b++) {
      if (cnt[b] === 0) { values[b] = NaN; continue; }
      const mean = sum[b] / cnt[b];
      values[b] = energy ? (mean * hours[b]) / scale : mean / scale;
    }
    out[id] = { values, unit: u, kind: c.kind, label: c.label, coverage: Array.from(cnt, (k, b) => k / slots[b]) };
  }
  return { t: keys, tUtc: firstUtc, hours, cols: out };
}
