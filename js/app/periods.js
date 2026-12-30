// Compare periods: the same chart for the same dates in different years, most recent on top.
// Older years are drawn on the most recent year's calendar, so hovering, zooming and dragging act on
// the same day and hour in every chart; tooltips show each chart's real date. Dragging on a chart picks
// a window, and the table gives every item's change in that window: (this year / year before) − 1.
import { localToUtc } from '../core/time.js';
import { ENERGY_UNITS } from '../core/frame.js';
import { areaLabel } from '../core/areas.js';
import { PANELS, buildPanel, legendFilter, isCompact } from './charts.js';
import { state, app, displayTz, resampleFor, message } from './main.js';
import { fmtNum, esc } from './format.js';

const $ = id => document.getElementById(id);
const MAX_YEARS = 3; // earlier years next to the chosen one
const FIRST_YEAR = 2015;
// charts whose values add up over time when shown as energy (MWh…); the others are averaged
const SUMMABLE = new Set(['gen', 'load', 'vres', 'border', 'netpos', 'imbvol', 'err']);

let charts = [];
let last = null; // { key, panel, years, Rs }
let years = null; // earlier years ticked, e.g. [2025]
let tableRaf = 0;
let syncing = false; // while one chart's zoom is copied to the others

const isLeap = y => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
/** Same wall-clock time `dy` years later (dy can be negative); null for 29 Feb in a non-leap year. */
function shiftTime(t, dy) {
  const d = new Date(t);
  const y = d.getUTCFullYear() + dy;
  if (d.getUTCMonth() === 1 && d.getUTCDate() === 29 && !isLeap(y)) return null;
  return Date.UTC(y, d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes());
}
/** A YYYY-MM-DD date `dy` years earlier or later (29 Feb → 28 Feb). */
function shiftDate(s, dy) {
  const [y, m, d] = s.split('-').map(Number);
  const yy = y + dy;
  const dd = m === 2 && d === 29 && !isLeap(yy) ? 28 : d;
  return `${yy}-${String(m).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}
const baseYear = () => Number(state.from.slice(0, 4));
const addDaysIso = (s, k) => new Date(Date.parse(s + 'T00:00:00Z') + k * 864e5).toISOString().slice(0, 10);
const weekday = s => new Date(s + 'T00:00:00Z').getUTCDay();
const fmtDay = s => new Date(s + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
/** The dates compared for an earlier year: the same calendar dates, or (Match weekdays) the nearest
 * stretch of the same length starting on the same weekday (moved at most 3 days). */
function rangeFor(dy) {
  let from = shiftDate(state.from, dy);
  let move = 0;
  if (dy && $('perWeekday').checked) {
    move = (weekday(state.from) - weekday(from) + 7) % 7;
    if (move > 3) move -= 7;
    from = addDaysIso(from, move);
  }
  const len = Math.round((Date.parse(state.to) - Date.parse(state.from)) / 864e5);
  const to = dy && $('perWeekday').checked ? addDaysIso(from, len) : shiftDate(state.to, dy);
  return { from, to, move };
}

export function initPeriods() {
  $('perMetric').innerHTML = PANELS.map(p => `<option value="${p.id}">${esc(p.title)}</option>`).join('');
  $('perMetric').value = 'gen';
  $('perLoad').onclick = run;
  $('perMetric').onchange = () => { if (last) run(); };
  $('perWeekday').onchange = () => { if (last) run(); else yearChips(); };
  document.addEventListener('legendfilter', () => { if (charts.length) queueTable(); });
}

function yearChips() {
  const Y = baseYear();
  if (!years) years = [Y - 1];
  years = years.filter(y => y < Y && y >= FIRST_YEAR);
  if (!years.length && Y - 1 >= FIRST_YEAR) years = [Y - 1];
  const opts = [];
  for (let y = Y - 1; y >= Math.max(FIRST_YEAR, Y - 8); y--) opts.push(y);
  $('perYears').innerHTML = `<button class="chip on" disabled title="The period chosen on the left">${Y}</button>` +
    opts.map(y => `<button class="chip ${years.includes(y) ? 'on' : ''}" data-y="${y}">${y}</button>`).join('');
  $('perYears').querySelectorAll('[data-y]').forEach(b => {
    b.onclick = () => {
      const y = Number(b.dataset.y);
      if (years.includes(y)) years = years.filter(x => x !== y);
      else if (years.length >= MAX_YEARS) return message('info', `Up to ${MAX_YEARS} earlier years at a time: untick one first.`);
      else years = [...years, y];
      yearChips();
    };
  });
  const span = Math.round((Date.parse(state.to) - Date.parse(state.from)) / 864e5) + 1;
  $('perWhat').innerHTML = `<b>${esc(areaLabel(state.zone))}</b>, ${esc(state.from.slice(5))} → ${esc(state.to.slice(5))} (${span} day${span === 1 ? '' : 's'}) · change the zone and dates on the left`;
}

const runKey = () => [state.zone, state.from, state.to, state.res, state.unit, state.tz, $('perMetric').value, $('perWeekday').checked, (years || []).join(','), JSON.stringify(state.opts)].join('|');

export function renderPeriods() {
  yearChips();
  if (last && last.key !== runKey()) run(); // the zone, dates or display changed: redo it
  else if (last) draw();
}

/** Open a comparison from elsewhere (Events → Compare years): set the controls, then compare. */
export function openPeriods({ year, weekday = false, metric = 'gen' }) {
  years = [year];
  $('perWeekday').checked = weekday;
  $('perMetric').value = metric;
  last = null;
  yearChips();
  run();
}

export function resizePeriods() { charts.forEach(c => c.resize()); }

let runSeq = 0;
async function run() {
  const seq = ++runSeq; const key = runKey(); // a newer choice replaces this one, even if it finishes first
  const panel = PANELS.find(p => p.id === $('perMetric').value);
  const Y = baseYear();
  const list = [Y, ...[...years].sort((a, b) => b - a)]; // most recent first
  const btn = $('perLoad');
  btn.disabled = true;
  const tz = displayTz();
  const ds = panel.datasets(state.opts);
  const Rs = [];
  try {
    for (let k = 0; k < list.length; k++) {
      btn.textContent = `Loading ${list[k]}…`;
      const dy = list[k] - Y;
      const { from, to, move } = rangeFor(dy);
      const [y1, m1, d1] = from.split('-').map(Number);
      const [y2, m2, d2] = to.split('-').map(Number);
      const start = localToUtc(tz, Date.UTC(y1, m1 - 1, d1));
      const end = localToUtc(tz, Date.UTC(y2, m2 - 1, d2 + 1));
      const frame = await app.loader.load(state.zone, ds, start, end);
      if (seq !== runSeq) return;
      Rs.push({ year: list[k], dy, frame, R: resampleFor(frame), from, to, move });
    }
  } catch (e) {
    if (seq !== runSeq) return;
    message('error', `Couldn't load ${esc(String(list[Rs.length]))} for the comparison. Check your connection and try again in a moment.`, [e.message]);
    return;
  } finally {
    if (seq === runSeq) { btn.disabled = false; btn.textContent = 'Compare'; }
  }
  last = { key, panel, years: list, Rs };
  draw();
}

/** The resampled data of an earlier year moved onto the most recent year's calendar. */
function onBaseCalendar(R, dy, base, ent) {
  if (!dy) return R;
  if (ent?.move !== undefined && $('perWeekday').checked) {
    // weekday-matched: one fixed shift (whole days), so 29 February needs no special care
    const off = Date.parse(state.from + 'T00:00:00Z') - Date.parse(ent.from + 'T00:00:00Z');
    return { ...R, t: R.t.map(x => x + off), xMin: base.xMin, xMax: base.xMax, realTime: x => x - off };
  }
  const keep = []; const t = [];
  R.t.forEach((x, i) => { const s = shiftTime(x, -dy); if (s !== null) { keep.push(i); t.push(s); } });
  const cols = {};
  for (const [id, c] of Object.entries(R.cols)) cols[id] = { ...c, values: Float64Array.from(keep, i => c.values[i]) };
  return { ...R, t, cols, xMin: base.xMin, xMax: base.xMax, realTime: x => shiftTime(x, dy) ?? x };
}

function draw() {
  charts.forEach(c => c.dispose());
  charts = [];
  const host = $('perCharts');
  host.innerHTML = '';
  $('perTable').innerHTML = '';
  if (!last) return;
  const { panel, Rs } = last;
  const base = Rs[0].R;
  const compact = isCompact();
  const shown = [];
  Rs.forEach((ent, k) => {
    const { year, dy, frame, R } = ent;
    const Rb = onBaseCalendar(R, dy, base, ent);
    const lastOne = k === Rs.length - 1;
    const b = buildPanel(panel.id, Rb, frame, { ...state.opts, slider: lastOne });
    const box = document.createElement('div');
    box.className = 'chartbox';
    box.style.setProperty('--panel', panel.color);
    box.innerHTML = `<h4><span class="ttl">${year}</span><span class="when">${esc(fmtDay(ent.from))} → ${esc(fmtDay(ent.to))}${ent.move ? ` · moved ${ent.move > 0 ? '+' : ''}${ent.move} day${Math.abs(ent.move) === 1 ? '' : 's'} to match weekdays` : ''}</span><span class="sub">${esc(panel.title)}${b ? ` · ${esc(b.sub)}` : ''}</span>${k ? `<span class="when">drawn on the ${Rs[0].year} dates; the tooltip shows the real date</span>` : ''}</h4>` +
      (b ? '<div class="chart"></div>' : `<div class="nodata small"><span class="nodata-icon">–</span>No data for ${year}: it may not be in the daily copy yet (the history is still downloading), or ENTSO-E has none.</div>`);
    host.appendChild(box);
    if (!b) return;
    const el = box.querySelector('.chart');
    el.style.height = `${(panel.id === 'gen' ? 300 : 220) + (lastOne ? 40 : 0) + (compact ? 40 : 0)}px`;
    const c = echarts.init(el);
    c.group = 'periods';
    c.setOption(b.option);
    c.dispatchAction({ type: 'takeGlobalCursor', key: 'dataZoomSelect', dataZoomSelectActive: true });
    c.__year = year;
    legendFilter(c, { scope: host }); // the charts are connected: a legend click reaches every year's chart
    // the slider sits under the last chart only: copy every zoom to the other years' charts
    c.on('datazoom', () => {
      if (syncing) return;
      const [x0, x1] = windowOf(c);
      syncing = true;
      try {
        for (const o of charts) {
          if (o === c) continue;
          const [y0, y1] = windowOf(o);
          if (Math.abs(y0 - x0) > 1000 || Math.abs(y1 - x1) > 1000) o.dispatchAction({ type: 'dataZoom', startValue: x0, endValue: x1 }); // only when it differs: no ping-pong
        }
      } finally { syncing = false; }
      queueTable();
    });
    charts.push(c);
    shown.push(year);
  });
  echarts.connect('periods');
  queueTable();
}

function queueTable() {
  cancelAnimationFrame(tableRaf);
  tableRaf = requestAnimationFrame(table);
}

/** The window shown (after a drag), on the most recent year's calendar. */
function windowOf(c) {
  const ext = c.getModel().getComponent('xAxis', 0).axis.scale.getExtent();
  return [ext[0], ext[1]];
}

function table() {
  if (!charts.length || !last) return;
  const [x0, x1] = windowOf(charts[0]);
  const sum = SUMMABLE.has(last.panel.id) && state.unit in ENERGY_UNITS;
  const only = charts[0].__legendOnly;
  const names = [];
  const per = charts.map(c => {
    const vals = new Map(); const sel = c.getOption().legend?.[0]?.selected || {};
    for (const s of c.getOption().series || []) {
      if (!s.name || !Array.isArray(s.data)) continue;
      if (only ? !only.has(s.name) : sel[s.name] === false) continue;
      const seen = new Set(); let tot = 0; let n = 0; let pts = 0;
      for (const p of s.data) {
        const t = p[0]; if (seen.has(t) || t < x0 || t >= x1) continue;
        seen.add(t); pts++;
        if (p[1] !== null && Number.isFinite(p[1])) { tot += p[1]; n++; }
      }
      vals.set(s.name, { v: n ? (sum ? tot : tot / n) : NaN, full: pts ? n / pts : 0, color: s.itemStyle?.color ?? s.lineStyle?.color ?? s.color });
      if (!names.includes(s.name)) names.push(s.name);
    }
    return { year: c.__year, vals };
  });
  const unit = state.unit in ENERGY_UNITS && sum ? state.unit : '';
  const fmtTime = t => new Date(t).toISOString().slice(5, 16).replace('T', ' ');
  const pct = (a, b) => (Number.isFinite(a) && Number.isFinite(b) && b !== 0 ? a / b - 1 : NaN);
  const pairs = per.slice(0, -1).map((p, k) => [p, per[k + 1]]);
  const cell = (r) => (Number.isFinite(r) ? `<b class="chg ${r > 0 ? 'up' : r < 0 ? 'down' : ''}">${r > 0 ? '+' : ''}${fmtNum(r * 100, 1)} %</b>` : '–');
  const rows = names.filter(n => per.some(p => Number.isFinite(p.vals.get(n)?.v))).map(n => {
    const color = per.map(p => p.vals.get(n)?.color).find(Boolean) || '#999';
    const partial = per.some(p => p.vals.has(n) && p.vals.get(n).full < 0.95);
    return `<tr><td><span class="sw" style="background:${typeof color === 'string' ? color : '#999'}"></span>${esc(n)}${partial ? ' <span class="pill-muted" title="Some hours have no data in at least one year">gaps</span>' : ''}</td>` +
      per.map(p => `<td>${fmtNum(p.vals.get(n)?.v ?? NaN)}</td>`).join('') +
      pairs.map(([a, b]) => `<td>${cell(pct(a.vals.get(n)?.v, b.vals.get(n)?.v))}</td>`).join('') + '</tr>';
  });
  const full = x0 <= last.Rs[0].R.xMin && x1 >= last.Rs[0].R.xMax;
  $('perTable').innerHTML = `<div class="chartbox sumbox"><h4><span class="ttl">Change</span><span class="sub">${full ? 'whole period' : `window ${esc(fmtTime(x0))} → ${esc(fmtTime(x1))}`} · ${sum ? `total ${esc(unit)}` : 'average'} per item · change = (year / year before) − 1</span></h4>
    <div class="tablewrap"><table class="data stack"><thead><tr><th>Item</th>${per.map(p => `<th>${p.year}</th>`).join('')}${pairs.map(([a, b]) => `<th>${a.year} vs ${b.year}</th>`).join('')}</tr></thead><tbody>${rows.join('') || `<tr><td colspan="9">Nothing to compare.</td></tr>`}</tbody></table></div>
    <p class="vnote">Drag on any chart to pick a window; the table follows. Click legend items to keep only those (Ctrl/Cmd+click for more); click outside the charts to show all again. ${sum ? 'Values are totals over the window.' : 'Values are averages over the window (choose MWh, GWh or TWh on the left for totals).'}</p></div>`;
}
