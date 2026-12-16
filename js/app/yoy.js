// Events → Compare years: search the period on the left for stretches when several year-over-year
// conditions hold together (e.g. wind, hydro and nuclear lower than last year in IT, FR and DE, demand
// higher, Italian gas higher). The numbers are daily totals per item; the search itself is in core/yoy.js.
import { resample } from '../core/frame.js';
import { localToUtc } from '../core/time.js';
import { PSR, GROUPS } from '../core/psr.js';
import { areaLabel } from '../core/areas.js';
import { findYoyPeriods, periodSummary } from '../core/yoy.js';
import { state, app, displayTz, message, goState } from './main.js';
import { openPeriods } from './periods.js';
import { fmtNum, esc, download } from './format.js';

const $ = id => document.getElementById(id);
const MAX_ZONES = 6;

const groupCodes = g => Object.entries(PSR).filter(([, p]) => p.group === g).map(([c]) => c);
// what can be compared: demand, totals, every group of the Balance chart, imports, price
export const ITEMS = [
  { id: 'load', label: 'Demand (load)', ds: ['load'], cols: ['load'] },
  { id: 'gen', label: 'Generation (total)', ds: ['gen'], psr: Object.keys(PSR) },
  { id: 'vres', label: 'Wind + solar', ds: ['gen'], psr: [...groupCodes('Wind'), ...groupCodes('Solar')] },
  ...Object.entries(GROUPS).sort((a, b) => a[1].order - b[1].order)
    .map(([g]) => ({ id: `grp:${g}`, label: g === 'Storage' ? 'Storage (output)' : g, ds: ['gen'], psr: groupCodes(g) })),
  { id: 'imp', label: 'Net imports (all borders)', ds: ['flows'], cols: ['netflow:total'] },
  { id: 'price', label: 'Day-ahead price (average)', ds: ['price'], price: true, agg: 'mean' },
];
const ITEM = Object.fromEntries(ITEMS.map(i => [i.id, i]));
// the search from our first analysis: low wind, hydro and nuclear, demand up, Italian gas up
const DEFAULT_CONDS = [
  { item: 'grp:Wind', scope: 'each', dir: 'lower', pct: 0 },
  { item: 'grp:Hydro', scope: 'each', dir: 'lower', pct: 0 },
  { item: 'grp:Nuclear', scope: 'each', dir: 'lower', pct: 0 },
  { item: 'load', scope: 'all', dir: 'higher', pct: 0 },
  { item: 'grp:Gas', scope: 'IT', dir: 'higher', pct: 0 },
];

let getZones = () => ['IT', 'FR', 'DE_LU'];
let conds = DEFAULT_CONDS.map(c => ({ ...c }));
let lastResult = null;

const isoDay = ms => new Date(ms).toISOString().slice(0, 10);
const addDays = (s, k) => isoDay(Date.parse(s + 'T00:00:00Z') + k * 864e5);
const fmtDay = s => new Date(s + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const pct = v => (Number.isFinite(v) ? `${v > 0 ? '+' : ''}${fmtNum(v * 100, Math.abs(v) < 0.001 ? 2 : Math.abs(v) < 0.1 ? 1 : 0)}%` : 'n/a');
const tag = z => esc(z.replace('_LU', '').replace('_', '-'));

export function initYoy(zonePicker) {
  getZones = zonePicker($('yyZones'), $('yyZonesHead'), ['IT', 'FR', 'DE_LU'], MAX_ZONES);
  $('yyAdd').onclick = () => { conds.push({ item: 'grp:Solar', scope: 'each', dir: 'lower', pct: 0 }); drawConds(); };
  $('yyReset').onclick = () => { conds = DEFAULT_CONDS.map(c => ({ ...c })); drawConds(); };
  $('yyRun').onclick = run;
  $('yyZones').addEventListener('change', drawConds);
  drawConds();
}

/** Called when Events opens or the period on the left changes. */
export function yoyReady() {
  const Y = Number(state.from.slice(0, 4));
  const sel = $('yyYear'); const keep = Number(sel.value) || Y - 1;
  const years = []; for (let y = Y - 1; y >= 2015; y--) years.push(y);
  sel.innerHTML = years.map(y => `<option value="${y}" ${y === (keep < Y ? keep : Y - 1) ? 'selected' : ''}>${y}</option>`).join('');
  const days = Math.round((Date.parse(state.to) - Date.parse(state.from)) / 864e5) + 1;
  $('yyWhat').innerHTML = `Searches <b>${esc(fmtDay(state.from))} → ${esc(fmtDay(state.to))}</b> (${days} days, the period on the left) against the same days of the year you pick.`;
}

function scopeOptions(c) {
  const zones = getZones();
  const opts = [['each', 'in each zone'], ['all', 'zones added together'], ...zones.map(z => [z, `in ${areaLabel(z)} only`])];
  if (!opts.some(([v]) => v === c.scope)) c.scope = 'each';
  return opts.map(([v, l]) => `<option value="${esc(v)}" ${v === c.scope ? 'selected' : ''}>${esc(l)}</option>`).join('');
}

function drawConds() {
  $('yyConds').innerHTML = conds.map((c, i) => `<div class="yy-cond" data-i="${i}">
      <select data-k="item" aria-label="Item">${ITEMS.map(it => `<option value="${it.id}" ${it.id === c.item ? 'selected' : ''}>${esc(it.label)}</option>`).join('')}</select>
      <select data-k="scope" aria-label="Where">${scopeOptions(c)}</select>
      <select data-k="dir" aria-label="Direction"><option value="lower" ${c.dir === 'lower' ? 'selected' : ''}>lower than</option><option value="higher" ${c.dir === 'higher' ? 'selected' : ''}>higher than</option></select>
      <span class="yy-by">the year compared, by at least</span>
      <span class="inunit"><input type="number" data-k="pct" value="${c.pct}" min="0" max="500" step="1" aria-label="Minimum change"><span>%</span></span>
      <button type="button" class="yy-del" title="Remove this condition" aria-label="Remove this condition">✕</button>
    </div>`).join('');
  $('yyConds').querySelectorAll('.yy-cond').forEach(row => {
    const c = conds[row.dataset.i];
    row.querySelectorAll('[data-k]').forEach(inp => { inp.onchange = () => { c[inp.dataset.k] = inp.dataset.k === 'pct' ? Math.max(0, Number(inp.value) || 0) : inp.value; }; });
    row.querySelector('.yy-del').onclick = () => { conds.splice(row.dataset.i, 1); drawConds(); };
  });
}

/** Daily values (GWh, or €/MWh for the price) of every item used, for one zone and date range. */
async function daily(zone, from, to, items) {
  const tz = displayTz(zone);
  const [y1, m1, d1] = from.split('-').map(Number);
  const [y2, m2, d2] = to.split('-').map(Number);
  const start = localToUtc(tz, Date.UTC(y1, m1 - 1, d1));
  const end = localToUtc(tz, Date.UTC(y2, m2 - 1, d2 + 1));
  const ds = [...new Set(items.flatMap(i => i.ds))];
  const frame = await app.loader.load(zone, ds, start, end);
  const R = resample(frame, [...frame.cols.keys()], { res: 'day', tz, unit: 'GWh', levelUnit: 'GWh' });
  const n = R.t.length;
  const out = {};
  for (const it of items) {
    let ids;
    if (it.cols) ids = it.cols.filter(id => R.cols[id]);
    else if (it.psr) ids = it.psr.map(c => `gen:${c}`).filter(id => R.cols[id]);
    else if (it.price) ids = R.cols.price ? ['price'] : Object.keys(R.cols).filter(id => id.startsWith('price:'));
    if (!ids?.length) continue; // this zone doesn't have the item
    const arr = new Float64Array(n).fill(NaN);
    for (let d = 0; d < n; d++) {
      let s = 0; let k = 0;
      for (const id of ids) {
        const c = R.cols[id];
        if (c.coverage[d] >= 0.5 && Number.isFinite(c.values[d])) { s += c.values[d]; k++; }
      }
      if (k) arr[d] = it.price ? s / k : s;
    }
    out[it.id] = arr;
  }
  return { out, n, missing: frame.missing ?? [] };
}

/** The dates compared with: same calendar days, or (Match weekdays) moved at most 3 days. */
function compRange(year, weekday) {
  const dy = year - Number(state.from.slice(0, 4));
  const [y, m, d] = state.from.split('-').map(Number);
  let from = `${y + dy}-${String(m).padStart(2, '0')}-${String(m === 2 && d === 29 ? 28 : d).padStart(2, '0')}`;
  let move = 0;
  if (weekday) {
    move = (new Date(state.from + 'T00:00:00Z').getUTCDay() - new Date(from + 'T00:00:00Z').getUTCDay() + 7) % 7;
    if (move > 3) move -= 7;
    from = addDays(from, move);
  }
  const len = Math.round((Date.parse(state.to) - Date.parse(state.from)) / 864e5);
  return { from, to: addDays(from, len), move };
}

async function run() {
  // the zone on the left first (Show opens it), then the others
  const zones = getZones().sort((a, b) => (b === state.zone) - (a === state.zone));
  if (!zones.length) return message('info', 'Pick at least one zone for Compare years.');
  if (!conds.length) return message('info', 'Add at least one condition for Compare years.');
  const minDays = Math.max(1, Math.round(Number($('yyMin').value) || 7));
  const year = Number($('yyYear').value);
  const weekday = $('yyWeekday').checked;
  const days = Math.round((Date.parse(state.to) - Date.parse(state.from)) / 864e5) + 1;
  if (days < minDays) return message('info', `The period on the left is ${days} days: pick a longer one than the minimum length (${minDays} days).`);
  if (days > 400) return message('info', 'Compare years searches up to about a year at a time: pick a shorter period on the left.');
  const comp = compRange(year, weekday);
  const items = [...new Set(conds.map(c => c.item))].map(id => ITEM[id]);
  const btn = $('yyRun'); btn.disabled = true;
  const host = $('yyOut');
  const data = {}; const missing = [];
  try {
    for (const z of zones) {
      for (const [k, from, to] of [['base', state.from, state.to], ['comp', comp.from, comp.to]]) {
        btn.textContent = `Loading ${areaLabel(z)} ${from.slice(0, 4)}…`;
        const r = await daily(z, from, to, items);
        (data[z] ??= { base: {}, comp: {} })[k] = r.out;
        missing.push(...r.missing);
      }
    }
  } catch (e) {
    message('error', 'Compare years: some data could not be loaded. Try again in a moment.', [e.message]);
    return;
  } finally { btn.disabled = false; btn.textContent = 'Find'; }

  const cs = conds.map(c => ({ ...c, agg: ITEM[c.item].agg ?? 'sum' }));
  const { periods, ignored } = findYoyPeriods(data, cs, { days, minDays, zones });
  const rows = periods.map(p => ({ ...p, from: addDays(state.from, p.a), to: addDays(state.from, p.b), cfrom: addDays(comp.from, p.a), cto: addDays(comp.from, p.b), sum: periodSummary(data, cs, p.a, p.b, zones) }));
  lastResult = { rows, cs, zones, year, weekday, comp, minDays };
  render(host, lastResult, ignored, missing);
}

function condTitle(c) {
  const where = c.scope === 'each' ? 'each zone' : c.scope === 'all' ? 'zones together' : tag(c.scope);
  return `${esc(ITEM[c.item].label)} ${c.dir === 'lower' ? '↓' : '↑'}${c.pct ? ` ≥${c.pct}%` : ''}<small>${where}</small>`;
}
function condCell(c, s) {
  if (!s.zones.length) return '<span class="muted">no data</span>';
  const mark = v => { const ok = c.dir === 'lower' ? v <= -c.pct / 100 && v < 0 : v >= c.pct / 100 && v > 0; return ok ? '' : '<sup title="Over the whole period this one misses the condition, though every window of the minimum length inside it meets it">*</sup>'; };
  if (c.scope === 'all') return `<b>${pct(s.all)}</b>${mark(s.all)}`;
  const zs = c.scope === 'each' ? s.zones : s.zones.filter(z => z === c.scope);
  return zs.map(z => `<span class="yy-z">${tag(z)} <b>${pct(s.per[z])}</b>${mark(s.per[z])}</span>`).join(' ');
}

function render(host, r, ignored, missing) {
  host.dataset.state = 'done';
  const notes = [];
  if (ignored.length) notes.push(`Not judged, no data in the zones picked: ${ignored.map(k => esc(ITEM[r.cs[k].item].label) + (r.cs[k].scope !== 'each' && r.cs[k].scope !== 'all' ? ` in ${tag(r.cs[k].scope)}` : '')).join(', ')}.`);
  if (missing.length) notes.push('Some data needs your passphrase or token (Setup): days without data are never counted as matches.');
  if (!r.rows.length) {
    host.innerHTML = `<div class="ev-hint none">No stretch of ${r.minDays}+ days meets all the conditions. Try fewer conditions, a smaller minimum change, a shorter minimum length or a longer period.${notes.length ? '<br>' + notes.join('<br>') : ''}</div>`;
    return;
  }
  host.innerHTML = `<div class="ev-meta"><span class="ev-count">${r.rows.length} period${r.rows.length === 1 ? '' : 's'} found</span><span>compared with ${r.year}${r.weekday ? ', matched weekdays' : ', same dates'} · changes over each whole period</span><button type="button" class="btn vbtn yy-csv">Download CSV</button></div>
    <div class="tablewrap"><table class="data evt yy-table"><thead><tr><th>Period</th><th>Compared with</th><th>Days</th>${r.cs.map(c => `<th>${condTitle(c)}</th>`).join('')}<th><span class="sr-only">Open in Compare periods</span></th></tr></thead>
    <tbody>${r.rows.map((p, i) => `<tr><td><b>${esc(fmtDay(p.from))}</b> → ${esc(fmtDay(p.to))}</td><td>${esc(fmtDay(p.cfrom))} → ${esc(fmtDay(p.cto))}</td><td>${p.b - p.a + 1}</td>${r.cs.map((c, k) => `<td>${condCell(c, p.sum[k])}</td>`).join('')}<td><button type="button" class="showbtn" data-i="${i}" aria-label="Open this period in Compare periods">Show <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></button></td></tr>`).join('')}</tbody></table></div>
    <p class="vnote">Every ${r.minDays}-day window inside each period meets all the conditions; the % are over the whole period (<sup>*</sup> = over the whole period this one misses, though each window meets it). Totals per day in GWh, prices averaged. <b>Show</b> opens the period in Compare periods for ${esc(areaLabel(r.zones[0]))}; change the zone on the left to see the others.${notes.length ? '<br>' + notes.join('<br>') : ''}</p>`;
  host.querySelectorAll('.showbtn').forEach(b => {
    b.onclick = () => {
      const p = r.rows[b.dataset.i];
      goState({ zone: r.zones[0], from: p.from, to: p.to, tab: 'periods' });
      openPeriods({ year: r.year, weekday: r.weekday, metric: 'gen' });
    };
  });
  host.querySelector('.yy-csv').onclick = () => csv(r);
}

function csv(r) {
  const head = ['period_from', 'period_to', 'compared_from', 'compared_to', 'days'];
  for (const c of r.cs) {
    const name = `${ITEM[c.item].label} ${c.dir}`;
    if (c.scope === 'all') head.push(`${name} (zones together) %`);
    else for (const z of c.scope === 'each' ? r.zones : [c.scope]) head.push(`${name} ${z} %`);
  }
  const lines = [head.join(',')];
  for (const p of r.rows) {
    const vals = [p.from, p.to, p.cfrom, p.cto, p.b - p.a + 1];
    r.cs.forEach((c, k) => {
      const s = p.sum[k];
      const f = v => (Number.isFinite(v) ? (v * 100).toFixed(2) : '');
      if (c.scope === 'all') vals.push(f(s.all));
      else for (const z of c.scope === 'each' ? r.zones : [c.scope]) vals.push(f(s.per[z]));
    });
    lines.push(vals.map(v => (/[",]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v)).join(','));
  }
  download(`compare-years_${state.from}_${state.to}_vs_${r.year}.csv`, lines.join('\n') + '\n', 'text/csv');
}
