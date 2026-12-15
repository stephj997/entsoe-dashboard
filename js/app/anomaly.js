// Anomaly finder: hours where a measure crosses a threshold (a value or a percentile of the period),
// filtered by hour of day and type of day, grouped into events of consecutive hours.
import { esc } from './format.js';
import { PSR, GROUPS as PSR_GROUPS } from '../core/psr.js';
import { detectDunkelflaute } from '../core/analysis.js';
import { tzOffset } from '../core/time.js';

const DAY = 86400000;
/** The measures one can search, built from the period's resampled table R. */
const BASE = [
  { id: 'load', label: 'Demand (load)', get: R => R.cols.load },
  { id: 'gen', label: 'Generation (total)', get: R => R.cols['gen:total'] },
  { id: 'gap', label: 'Shortfall: demand − generation', get: R => diff(R.cols.load, R.cols['gen:total'], 'Shortfall (demand − generation)') },
  { id: 'residual', label: 'Residual load (demand − wind − solar)', get: R => R.cols.residual },
  { id: 'vres', label: 'Wind + solar', get: R => R.cols['gen:vres'] },
  { id: 'price', label: 'Day-ahead price', get: R => R.cols.price },
  { id: 'imp', label: 'Net import (all borders)', get: R => R.cols['netflow:total'] },
];
// Generation by type: the same items as the Balance (generation mix) chart.
// One measure per group of the Balance chart, built from the same table (js/core/psr.js) so the two always match.
const MAIN_TYPES = Object.entries(PSR_GROUPS).sort((x, y) => x[1].order - y[1].order).map(([g]) => {
  const codes = Object.entries(PSR).filter(([, p]) => p.group === g).sort((x, y) => x[1].order - y[1].order).map(([c]) => c);
  const parts = codes.map(c => PSR[c].name);
  return { id: `g:grp:${g}`, label: parts.length > 1 ? `${g} (${parts.join(' + ')})` : g, psr: codes };
});
// Every single production type, for a closer look
const MORE_TYPES = Object.entries(PSR).sort((a, b) => a[1].order - b[1].order)
  .map(([code, p]) => ({ id: `g:${code}`, label: p.name, psr: [code] }));
const typeMeasure = m => ({ ...m, get: R => sumOf(R, m.psr.map(c => `gen:${c}`), m.label) });
export const MEASURES = [...BASE, ...MAIN_TYPES.map(typeMeasure), ...MORE_TYPES.map(typeMeasure)];
// Events that last hours or days, found with their own rules (not a simple threshold on one hour)
const EVENTS = [{ id: 'dunkel', label: 'Dunkelflaute: little wind and sun for hours or days' }];
const GROUPS = [['Balance', BASE], ['Events lasting hours or days', EVENTS], ['Generation groups (as in the Balance chart)', MAIN_TYPES], ['Single production types', MORE_TYPES]];

/** Starting points from the literature (there is no official definition). */
const DF_PRESETS = {
  dash: { label: 'Dashboard default: 24-h mean below 10 % of capacity', dfTech: 'vres', dfBasis: 'cap', dfThr: 10, dfWin: 24, dfMin: 24 },
  mockert: { label: 'Strict: 48-h mean below 6 % of capacity (Mockert et al. 2023, Germany)', dfTech: 'vres', dfBasis: 'cap', dfThr: 6, dfWin: 48, dfMin: 24 },
  rel: { label: 'Relative: 24-h mean below 50 % of the period average (Kittel & Schill)', dfTech: 'vres', dfBasis: 'mean', dfThr: 50, dfWin: 24, dfMin: 24 },
  hourly: { label: 'Every hour below 10 % of capacity, at least 24 h in a row', dfTech: 'vres', dfBasis: 'cap', dfThr: 10, dfWin: 1, dfMin: 24 },
};
const DF_KEYS = ['dfTech', 'dfBasis', 'dfThr', 'dfWin', 'dfMin'];

function sumOf(R, ids, label) {
  const cols = ids.map(id => R.cols[id]).filter(Boolean);
  if (!cols.length) return null;
  if (cols.length === 1) return { ...cols[0], label };
  const values = cols[0].values.map((_, i) => {
    let s = 0; let any = false;
    for (const c of cols) { const x = c.values[i]; if (Number.isFinite(x)) { s += x; any = true; } }
    return any ? s : NaN;
  });
  return { label, unit: cols[0].unit, values };
}
function diff(a, b, label) {
  if (!a || !b) return null;
  return { label, unit: a.unit, values: a.values.map((x, i) => (Number.isFinite(x) && Number.isFinite(b.values[i]) ? x - b.values[i] : NaN)) };
}

function percentile(values, p) {
  const v = values.filter(Number.isFinite).sort((x, y) => x - y);
  if (!v.length) return NaN;
  const k = (v.length - 1) * p / 100; const lo = Math.floor(k);
  return v[lo] + (v[Math.min(lo + 1, v.length - 1)] - v[lo]) * (k - lo);
}

/**
 * Search R with the settings q: {measure, dir: 'above'|'below', kind: 'value'|'pct', thr, h0, h1, days: 'all'|'wd'|'we', minLen}.
 * Returns {events: [{i0, i1, peak, n}], col, limit, hours} or {error}.
 */
export function findAnomalies(R, q) {
  const M = MEASURES.find(m => m.id === q.measure);
  const col = M?.get(R);
  if (!col) {
    return { error: String(q.measure).startsWith('g:')
      ? `No "${M?.label}" production in this zone and period (no such plants, or ENTSO-E published none).`
      : `No data for "${M?.label ?? q.measure}" in this view: turn on the chart that shows it, or pick another period or zone.` };
  }
  const v = col.values; const sign = q.dir === 'below' ? -1 : 1;
  const limit = q.kind === 'pct' ? percentile(v, q.dir === 'below' ? 100 - q.thr : q.thr) : q.thr;
  if (!Number.isFinite(limit)) return { error: 'Enter a threshold.' };
  const hourly = R.t.length > 1 && R.t[1] - R.t[0] < DAY;
  const ok = i => {
    const x = v[i]; if (!Number.isFinite(x) || sign * (x - limit) < 0) return false;
    const d = new Date(R.t[i]); // local wall time, stored as UTC
    if (hourly) { const h = d.getUTCHours(); if (q.h0 <= q.h1 ? h < q.h0 || h > q.h1 : h < q.h0 && h > q.h1) return false; }
    const wd = d.getUTCDay(); if (q.days === 'wd' && (wd === 0 || wd === 6)) return false; if (q.days === 'we' && wd > 0 && wd < 6) return false;
    return true;
  };
  const events = []; let cur = null;
  for (let i = 0; i < v.length; i++) {
    if (ok(i)) {
      if (cur && i === cur.i1 + 1) { cur.i1 = i; if (sign * v[i] > sign * v[cur.peak]) cur.peak = i; } else { cur = { i0: i, i1: i, peak: i }; events.push(cur); }
    }
  }
  const ev = events.map(e => ({ ...e, n: e.i1 - e.i0 + 1 })).filter(e => e.n >= (q.minLen || 1));
  ev.sort((a, b) => sign * v[b.peak] - sign * v[a.peak]); // most extreme first
  return { events: ev, col, limit, hours: ev.reduce((s, e) => s + e.n, 0), hourly };
}

const fmtN = x => (Number.isFinite(x) ? Math.round(x).toLocaleString('en-US') : '–');
const fmtT = t => new Date(t).toISOString().slice(0, 16).replace('T', ' ');

/** The panel: settings, a results table (click a row to jump there) and an export of the list. */
export function initAnomalyPanel({ btn, panel, getR, getFrame, need, jump, jumpSpan, csv }) {
  const saved = JSON.parse(localStorage.getItem('entsoe-anomaly') || 'null') ?? {};
  const q = { measure: 'gap', dir: 'above', kind: 'pct', thr: 95, h0: 0, h1: 23, days: 'all', minLen: 1,
    dfPreset: 'dash', ...DF_PRESETS.dash, dfDemand: 'all', ...saved };
  delete q.label;
  const NUM = ['thr', 'h0', 'h1', 'minLen', 'dfThr', 'dfWin', 'dfMin'];
  panel.innerHTML = `
    <div class="an-head"><b>Find anomalies</b><span class="an-sub">hours where a measure crosses a threshold · click a result to see it in every chart</span><button type="button" class="an-x" aria-label="Close">✕</button></div>
    <div class="an-form">
      <label>Measure<select data-k="measure">${GROUPS.map(([g, list]) => `<optgroup label="${esc(g)}">${list.map(m => `<option value="${m.id}">${esc(m.label)}</option>`).join('')}</optgroup>`).join('')}</select></label>
      <label class="an-std">Condition<select data-k="dir"><option value="above">is above</option><option value="below">is below</option></select></label>
      <label class="an-std">Threshold<span class="an-thr"><input data-k="thr" type="number" step="any"><select data-k="kind"><option value="pct">percentile of the period</option><option value="value">value (in the chart's unit)</option></select></span></label>
      <label class="an-std an-hours">Hours of the day<span><input data-k="h0" type="number" min="0" max="23"> to <input data-k="h1" type="number" min="0" max="23"></span></label>
      <label class="an-std">Days<select data-k="days"><option value="all">every day</option><option value="wd">weekdays only</option><option value="we">weekends only</option></select></label>
      <label class="an-std">Lasting at least<span class="an-thr"><input data-k="minLen" type="number" min="1" step="1"> <i>steps in a row</i></span></label>
      <label class="an-df an-wide">Definition<select data-k="dfPreset">${Object.entries(DF_PRESETS).map(([k, p]) => `<option value="${k}">${esc(p.label)}</option>`).join('')}<option value="custom">Custom (the settings below)</option></select></label>
      <label class="an-df">Sources<select data-k="dfTech"><option value="vres">wind + solar together</option><option value="wind">wind only</option></select></label>
      <label class="an-df">Threshold<span class="an-thr"><input data-k="dfThr" type="number" min="0" step="any"><select data-k="dfBasis"><option value="cap">% of installed capacity</option><option value="mean">% of the period's average</option></select></span></label>
      <label class="an-df">Averaged over<span class="an-thr"><input data-k="dfWin" type="number" min="1" step="1"> <i>hours (moving mean)</i></span></label>
      <label class="an-df">Lasting at least<span class="an-thr"><input data-k="dfMin" type="number" min="1" step="1"> <i>hours</i></span></label>
      <label class="an-df">Demand<select data-k="dfDemand"><option value="all">any</option><option value="high">above the period's average (cold spell, "kalte Dunkelflaute")</option></select></label>
      <p class="an-df an-note">Hours are flagged when the average capacity factor over the window stays under the threshold; the capacity factor is total wind + solar output ÷ total wind + solar capacity, so one source can make up for the other. There is no official definition: compare a few thresholds. Works best on a long period, like a winter or a year ("period's average" is the average of the period on screen). Results are sorted by energy deficit: the energy wind and solar did not produce compared with their average output.</p>
    </div>
    <div class="an-bar"><span class="an-sum" role="status"></span><button type="button" class="an-csv">Export list (CSV)</button><button type="button" class="primary an-go">Search</button></div>
    <div class="an-res"></div>`;
  const f = k => panel.querySelector(`[data-k="${k}"]`);
  for (const k of Object.keys(q)) if (f(k)) f(k).value = q[k];
  const read = () => {
    for (const k of Object.keys(q)) if (f(k)) q[k] = NUM.includes(k) ? Number(f(k).value) : f(k).value;
    q.h0 = Math.max(0, Math.min(23, q.h0 | 0)); q.h1 = Math.max(0, Math.min(23, q.h1 | 0)); q.minLen = Math.max(1, q.minLen | 0);
    q.dfWin = Math.max(1, q.dfWin | 0); q.dfMin = Math.max(1, q.dfMin | 0); q.dfThr = Number.isFinite(q.dfThr) ? Math.max(0, q.dfThr) : 10;
    localStorage.setItem('entsoe-anomaly', JSON.stringify(q));
  };
  // the Dunkelflaute search has its own settings
  const mode = () => {
    const df = f('measure').value === 'dunkel';
    panel.querySelectorAll('.an-std').forEach(x => { x.hidden = df; });
    panel.querySelectorAll('.an-df').forEach(x => { x.hidden = !df; });
  };
  mode();
  panel.querySelector('.an-form').addEventListener('change', e => {
    const k = e.target.dataset?.k;
    if (k === 'measure') { mode(); last = null; panel.querySelector('.an-res').innerHTML = ''; panel.querySelector('.an-sum').textContent = ''; }
    if (k === 'dfPreset' && DF_PRESETS[e.target.value]) for (const key of DF_KEYS) f(key).value = DF_PRESETS[e.target.value][key];
    else if (DF_KEYS.includes(k)) f('dfPreset').value = 'custom';
  });
  let last = null;
  const run = () => {
    read();
    if (q.measure === 'dunkel') return runDunkel();
    const R = getR(); const out = panel.querySelector('.an-res'); const sum = panel.querySelector('.an-sum');
    if (!R) { sum.textContent = 'Load a period first.'; out.innerHTML = ''; return; }
    const r = findAnomalies(R, q); last = r.error ? null : { r, R };
    if (r.error) { sum.textContent = r.error; out.innerHTML = ''; return; }
    panel.querySelector('.an-hours').hidden = !r.hourly;
    const ctx = [['price', 'Price', 'price'], ['netflow:total', 'Net import', 'imp']].filter(([id, , m]) => R.cols[id] && m !== q.measure);
    sum.innerHTML = r.events.length
      ? `<b>${r.events.length}</b> event${r.events.length === 1 ? '' : 's'} · ${r.hours} step${r.hours === 1 ? '' : 's'} · threshold ${fmtN(r.limit)} ${esc(r.col.unit)}`
      : `Nothing ${q.dir} ${fmtN(r.limit)} ${esc(r.col.unit)} with these filters.`;
    out.innerHTML = r.events.length ? `<table><thead><tr><th>Peak</th><th>Value</th><th>From → to</th><th>Steps</th>${ctx.map(([, l]) => `<th>${l}</th>`).join('')}</tr></thead><tbody>${
      r.events.slice(0, 200).map((e, k) => `<tr data-k="${k}" tabindex="0"><td>${fmtT(R.t[e.peak])}</td><td><b>${fmtN(r.col.values[e.peak])}</b> <small>${esc(r.col.unit)}</small></td><td>${fmtT(R.t[e.i0])} → ${fmtT(R.t[e.i1]).slice(11)}</td><td>${e.n}</td>${
        ctx.map(([id]) => `<td>${fmtN(R.cols[id].values[e.peak])} <small>${esc(R.cols[id].unit)}</small></td>`).join('')}</tr>`).join('')}</tbody></table>` : '';
  };
  const runDunkel = () => {
    const out = panel.querySelector('.an-res'); const sum = panel.querySelector('.an-sum');
    const frame = getFrame?.(); const R = getR();
    if (!frame || !R) { sum.textContent = 'Load a period first.'; out.innerHTML = ''; last = null; return; }
    const cfId = q.dfTech === 'wind' ? 'cf:wind' : 'cf:vres';
    if (q.dfBasis === 'cap' && !frame.has(cfId) && need?.(['cap'])) {
      sum.textContent = 'Loading installed capacity (needed for capacity factors)…'; out.innerHTML = ''; last = null; return;
    }
    const r = detectDunkelflaute(frame, { tech: q.dfTech, basis: q.dfBasis, thr: q.dfThr, win: q.dfWin, minH: q.dfMin, demand: q.dfDemand });
    if (r.error) {
      last = null; out.innerHTML = '';
      sum.textContent = {
        nogen: `No ${q.dfTech === 'wind' ? 'wind' : 'wind or solar'} generation in this zone and period.`,
        nocap: 'ENTSO-E publishes no installed capacity for these plants here, so there is no capacity factor. Choose "% of the period\'s average" as threshold.',
        nodata: 'Too little wind and solar data in this period.',
        short: `The period is shorter than the ${q.dfWin}-hour window: choose a longer period or a shorter window.`,
      }[r.error];
      return;
    }
    last = { df: true, r, R };
    const tz = R.tz ?? 'UTC'; const loc = t => t + tzOffset(tz, t);
    const pct = x => (Number.isFinite(x) ? `${x.toFixed(x < 10 ? 1 : 0)} %` : '–');
    const gw = x => (Number.isFinite(x) ? (x / 1000).toLocaleString('en-US', { maximumFractionDigits: 1, minimumFractionDigits: 1 }) : '–');
    const dur = h => (h >= 48 ? `${h} h <small>(${(h / 24).toFixed(1)} d)</small>` : `${h} h`);
    const pu = frame.col('price')?.unit ?? '€/MWh';
    const thrTxt = q.dfBasis === 'cap'
      ? `${q.dfThr} % of capacity${r.usedCap ? ` (${Math.round((100 * q.dfThr) / r.avgCf)} % of the period's average of ${pct(r.avgCf)})` : ''}`
      : `${q.dfThr} % of the period's average${r.usedCap ? ` (= ${pct(r.limit)} of capacity)` : ' (from generation: no capacity data)'}`;
    sum.innerHTML = r.events.length
      ? `<b>${r.events.length}</b> event${r.events.length === 1 ? '' : 's'} · ${r.hours.toLocaleString('en-US')} h in total · threshold ${esc(thrTxt)}, ${q.dfWin}-h mean`
      : `No Dunkelflaute with these settings (threshold ${esc(thrTxt)}, ${q.dfWin}-h mean${q.dfDemand === 'high' ? ', high demand only' : ''}).${r.noLoad ? ' No load data for the demand filter.' : ''}`;
    out.innerHTML = r.events.length ? `<table><thead><tr><th>From → to</th><th>Duration</th><th title="Average capacity factor during the event">Avg CF</th><th title="Average output during the event, as a share of the period's average">vs avg</th><th title="Energy wind and solar did not produce, compared with their average output">Energy deficit</th><th title="Load − wind − solar: what other plants and imports had to cover">Residual load</th><th title="Average load during the event vs the period's average">Demand</th><th>Price</th><th>Net import</th></tr></thead><tbody>${
      r.events.slice(0, 200).map((e, k) => `<tr data-k="${k}" tabindex="0" title="Lowest hour: ${fmtT(loc(e.trough))}"><td>${fmtT(loc(e.start))} → ${fmtT(loc(e.end))}</td><td>${dur(e.hours)}</td><td><b>${pct(e.meanCf)}</b></td><td>${pct(e.relMean)}</td><td><b>${gw(e.deficitMWh)}</b> <small>GWh</small></td><td>${gw(e.meanResidual)} <small>GW avg</small></td><td>${e.highDemand ? '❄ ' : ''}${pct(e.loadRel)}</td><td>${fmtN(e.meanPrice)} <small>${esc(pu)}</small></td><td>${gw(e.meanNetImport)} <small>GW</small></td></tr>`).join('')}</tbody></table>` : '';
  };
  panel.querySelector('.an-go').onclick = run;
  panel.querySelector('.an-form').addEventListener('keydown', e => { if (e.key === 'Enter') run(); });
  panel.querySelector('.an-res').onclick = e => {
    const tr = e.target.closest('tr[data-k]'); if (!tr || !last) return;
    panel.querySelectorAll('tr.on').forEach(x => x.classList.remove('on')); tr.classList.add('on');
    open(false); // the charts come into view; the list stays for the next look
    const ev = last.r.events[+tr.dataset.k];
    if (last.df) { const tz = last.R.tz ?? 'UTC'; const loc = t => t + tzOffset(tz, t); jumpSpan(loc(ev.trough), loc(ev.start), loc(ev.end)); } else jump(ev.peak);
  };
  panel.querySelector('.an-res').onkeydown = e => { if (e.key === 'Enter') e.target.closest('tr[data-k]')?.click(); };
  panel.querySelector('.an-csv').onclick = () => {
    if (!last) run();
    if (!last) return;
    const { r, R } = last;
    if (last.df) {
      const tz = R.tz ?? 'UTC'; const loc = t => t + tzOffset(tz, t);
      csv([['From (local time)', 'To (local time)', 'Hours', 'Lowest hour', 'Average capacity factor [%]', 'Lowest capacity factor [%]', "Average output vs period's average [%]",
        'Energy deficit vs average wind+solar output [MWh]', 'Average wind+solar output [MW]', 'Average residual load [MW]', 'Highest residual load [MW]', 'Average load [MW]',
        "Average load vs period's average [%]", 'High demand', 'Average price', 'Highest price', 'Average net import [MW]'],
      ...r.events.map(e => [fmtT(loc(e.start)), fmtT(loc(e.end)), e.hours, fmtT(loc(e.trough)), e.meanCf, e.minCf, e.relMean, e.deficitMWh, e.meanGen, e.meanResidual,
        e.maxResidual, e.meanLoad, e.loadRel, e.highDemand ? 'yes' : 'no', e.meanPrice, e.maxPrice, e.meanNetImport])],
      `dunkelflaute_${q.dfTech}_${q.dfThr}${q.dfBasis === 'cap' ? 'pctcap' : 'pctavg'}_${q.dfWin}h`);
      return;
    }
    const ctx = ['price', 'netflow:total', 'load', 'gen:total'].filter(id => R.cols[id]);
    csv([['Peak (local time)', `Value [${r.col.unit}]`, 'From', 'To', 'Steps', ...ctx.map(id => `${R.cols[id].label} at peak [${R.cols[id].unit}]`)],
      ...r.events.map(e => [fmtT(R.t[e.peak]), r.col.values[e.peak], fmtT(R.t[e.i0]), fmtT(R.t[e.i1]), e.n, ...ctx.map(id => R.cols[id].values[e.peak])])], `anomalies_${q.measure}_${q.dir}`);
  };
  function open(on) { panel.hidden = !on; btn.setAttribute('aria-expanded', String(on)); if (on && !last) run(); }
  btn.onclick = () => open(panel.hidden);
  panel.querySelector('.an-x').onclick = () => open(false);
  return { refresh: () => { last = null; if (!panel.hidden) run(); } };
}
