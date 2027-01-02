// Generation by year: the totals of every Balance item (demand, each generation group or type, storage,
// net imports) over the period on the left, one cluster per item with a bar per year.
import { resample, ENERGY_UNITS, POWER_UNITS } from '../core/frame.js';
import { localToUtc } from '../core/time.js';
import { PSR, GROUPS } from '../core/psr.js';
import { incomplete } from '../core/coverage.js';
import { areaLabel } from '../core/areas.js';
import { INK, legendFilter } from './charts.js';
import { state, app, displayTz, message, missingWhy } from './main.js';
import { fmtNum, esc, download } from './format.js';

const $ = id => document.getElementById(id);
const FIRST_YEAR = 2015;
// reference year first (blue), then one distinct colour per other year (up to 11 others: 2015 → today)
const YEAR_COLORS = ['#5b7cff', '#e8892b', '#2bb8a4', '#d94a8c', '#8a7564', '#9c4fb8', '#f2c12e', '#2f7d32', '#a33a2f', '#9ccc65', '#4fc3f7', '#a6a6a6'];

let chart = null;
let years = null;      // the other years ticked
let refYear = null;    // the year the others are compared with (drop-down)
const hidden = new Set(); // items switched off in "Show"

let last = null; // { key, res: one entry per year, items, group }

const isLeap = y => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const addDays = (s, k) => new Date(Date.parse(s + 'T00:00:00Z') + k * 864e5).toISOString().slice(0, 10);
const fmtDay = s => new Date(s + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const leftYear = () => Number(state.from.slice(0, 4));
const thisYear = () => new Date().getUTCFullYear();
const ref = () => refYear ?? leftYear();

/** Dates used for an earlier year: same calendar dates, or moved ≤ 3 days to match weekdays. */
function rangeFor(year) {
  const [, m, d] = state.from.split('-').map(Number);
  const on = y => `${y}-${String(m).padStart(2, '0')}-${String(m === 2 && d === 29 && !isLeap(y) ? 28 : d).padStart(2, '0')}`;
  const refFrom = on(ref());
  let from = on(year);
  let move = 0;
  if (year !== ref() && $('yrWeekday').checked) {
    move = (new Date(refFrom + 'T00:00:00Z').getUTCDay() - new Date(from + 'T00:00:00Z').getUTCDay() + 7) % 7;
    if (move > 3) move -= 7;
    from = addDays(from, move);
  }
  if ($('yrWeekday').checked) {
    const len = Math.round((Date.parse(state.to) - Date.parse(state.from)) / 864e5);
    return { from, to: addDays(from, len), move };
  }
  // same calendar dates: the end by date too, not by length (a leap year would lose 31 December)
  const [, m2, d2] = state.to.split('-').map(Number);
  const y2 = year + Number(state.to.slice(0, 4)) - leftYear();
  return { from, to: `${y2}-${String(m2).padStart(2, '0')}-${String(m2 === 2 && d2 === 29 && !isLeap(y2) ? 28 : d2).padStart(2, '0')}`, move };
}

export function initYears() {
  $('yrLoad').onclick = run;
  $('yrWeekday').onchange = () => { if (last) run(); };
  $('yrGroup').onchange = () => { hidden.clear(); if (last) run(); };
  $('yrRef').onchange = () => { refYear = Number($('yrRef').value); years = (years || []).filter(y => y !== refYear); yearChips(); if (last) run(); };
}

function yearChips() {
  const top = Math.max(thisYear(), leftYear());
  if (refYear === null || refYear > top || refYear < FIRST_YEAR) refYear = leftYear();
  const R = ref();
  if (!years) years = [R - 1];
  years = years.filter(y => y !== R && y >= FIRST_YEAR && y <= top);
  const all = []; for (let y = top; y >= FIRST_YEAR; y--) all.push(y);
  $('yrRef').innerHTML = all.map(y => `<option value="${y}" ${y === R ? 'selected' : ''}>${y}</option>`).join('');
  $('yrYears').innerHTML = all.filter(y => y !== R).map(y => `<button class="chip ${years.includes(y) ? 'on' : ''}" data-y="${y}">${y}</button>`).join('') +
    `<button type="button" class="linkbtn" data-yall="1">all</button><button type="button" class="linkbtn" data-ynone="1">none</button>`;
  $('yrYears').querySelector('[data-yall]').onclick = () => { years = all.filter(y => y !== R); yearChips(); if (last) run(); };
  $('yrYears').querySelector('[data-ynone]').onclick = () => { years = []; yearChips(); if (last) run(); };
  $('yrYears').querySelectorAll('[data-y]').forEach(b => {
    b.onclick = () => {
      const y = Number(b.dataset.y);
      years = years.includes(y) ? years.filter(x => x !== y) : [...years, y];
      yearChips();
      if (last) run();
    };
  });
  const span = Math.round((Date.parse(state.to) - Date.parse(state.from)) / 864e5) + 1;
  $('yrWhat').innerHTML = `<b>${esc(areaLabel(state.zone))}</b>, ${esc(fmtMD(state.from))} → ${esc(fmtMD(state.to))} of each year (${span} day${span === 1 ? '' : 's'}) · the dates, zone and unit come from the left; the year from <b>Reference year</b>`;
}
const fmtMD = s => new Date(s + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

const runKey = () => [state.zone, state.from.slice(5), state.to.slice(5), ref(), state.unit, state.tz, $('yrWeekday').checked, $('yrGroup').checked, (years || []).join(',')].join('|');

export function renderYears() {
  yearChips();
  if (!last || last.key !== runKey()) run(); else draw();
  requestAnimationFrame(() => { if (pendingDraw) draw(); chart?.resize(); }); // the tab is visible now: use its real size
}
let pendingDraw = false;
export function resizeYears() {
  if (!chart || !last || chart.getWidth() === chart.getDom().offsetWidth || !chart.getDom().offsetWidth) { chart?.resize(); return; }
  const selected = chart.getOption()?.legend?.[0]?.selected; // a new width can need another label size: draw again, same years shown
  draw();
  if (selected) chart.setOption({ legend: { selected } });
}

/** Totals (MWh) per Balance item for one year's dates, with how complete the data is. */
async function totals(from, to, group) {
  const tz = displayTz();
  const [y1, m1, d1] = from.split('-').map(Number);
  const [y2, m2, d2] = to.split('-').map(Number);
  const start = localToUtc(tz, Date.UTC(y1, m1 - 1, d1));
  const end = localToUtc(tz, Date.UTC(y2, m2 - 1, d2 + 1));
  const frame = await app.loader.load(state.zone, ['gen', 'load', 'flows'], start, end);
  const missing = frame.missing ?? [];
  const ids = [...frame.cols.keys()].filter(id => /^gen:B\d\d(:cons)?$/.test(id) || id === 'load' || id === 'netflow:total');
  const R = resample(frame, ids, { res: 'day', tz, unit: 'MWh' });
  const hours = R.hours.reduce((a, b) => a + b, 0);
  const out = new Map();
  const types = new Map(); // MWh per single production type, for the check of missing data
  const add = (name, v) => out.set(name, (out.get(name) ?? 0) + v);
  for (const id of ids) {
    const c = R.cols[id];
    let s = 0; let n = 0;
    c.values.forEach(v => { if (Number.isFinite(v)) { s += v; n++; } });
    if (!n) continue;
    if (id === 'load') add('Demand', s);
    else if (id === 'netflow:total') add('Net imports', s);
    else if (id.endsWith(':cons')) add('Storage (consumption)', s);
    else {
      const p = PSR[id.slice(4, 7)];
      add(group ? (p?.group ?? 'Other') : (p?.name ?? id), s);
      types.set(id, s);
    }
  }
  return { out, types, hours, gaps: gapsOf(frame, group), missing };
}

/** What lacks data in this period: [{ name, share of the hours with data, id: only if that type has no data at all }]. */
function gapsOf(frame, group) {
  const hours = Math.floor(frame.n / 4);
  const read = ids => ids.map(id => {
    const d = frame.col(id).data; const has = new Uint8Array(hours); let energy = 0;
    for (let h = 0; h < hours; h++) {
      let s = 0; let k = 0;
      for (let q = h * 4; q < h * 4 + 4; q++) if (!Number.isNaN(d[q])) { s += Math.abs(d[q]); k++; }
      if (k) { has[h] = 1; energy += s / k; }
    }
    return { id, has, energy };
  });
  const found = new Map();
  const put = (name, share, id = null) => { const g = found.get(name); if (!g || share < g.share) found.set(name, { name, share, id }); };
  const genIds = frame.ids('gen:').filter(id => /^gen:B\d\d(:cons)?$/.test(id));
  const typeOf = id => PSR[id.slice(4, 7)];
  // the group's name if every type in it is short, else the single type's
  const genName = (id, short) => {
    const g = typeOf(id)?.group;
    const whole = group && g && genIds.every(x => x.endsWith(':cons') || typeOf(x)?.group !== g || short.some(q => q.id === x));
    return whole ? g : (typeOf(id)?.name ?? id);
  };
  const border = id => `Net imports (border with ${id.slice(5).split('>').find(z => z !== state.zone) ?? id.slice(5)})`;
  const sets = [
    [genIds, genName, 'Generation'],
    [frame.ids('load').filter(id => id === 'load'), () => 'Demand', 'Demand'],
    [frame.ids('flow:'), border, 'Net imports'],
  ];
  for (const [ids, name, all] of sets) {
    const { best, short } = incomplete(read(ids), hours);
    if (best < 0.98) put(all, best);          // even the most complete series stops early
    for (const s of short) put(name(s.id, short), s.share, s.weight === null ? s.id : null);
  }
  return [...found.values()].sort((a, b) => a.share - b.share);
}

/** One line per year with missing hours; items with the same share are listed together. */
function gapLines(res) {
  return res.map(r => {
    // no data at all: worth a mention only if it counts in another year (or there is no other year to tell)
    const gen = x => [...x.out].reduce((a, [n, v]) => a + (v > 0 && n !== 'Demand' && n !== 'Net imports' ? v : 0), 0);
    const others = res.filter(x => x !== r);
    const list = r.gaps.filter(g => !g.id || !g.id.startsWith('gen:') || !others.length || others.some(x => (x.types.get(g.id) ?? 0) >= 0.01 * gen(x)));
    const by = new Map();
    for (const g of list) { const p = Math.floor(g.share * 100); by.set(p, [...(by.get(p) ?? []), g.name]); }
    return by.size ? `<b>${r.year}</b>: ${[...by].map(([p, names]) => `${esc(names.join(', '))} ${p} %`).join(' · ')}` : '';
  }).filter(Boolean);
}

let runSeq = 0;
async function run() {
  const seq = ++runSeq; const key = runKey(); // a newer choice replaces this one, even if it finishes first
  const list = [...new Set([...(years || []), ref()])].sort((a, b) => a - b); // oldest first: bars read left to right in time
  const group = $('yrGroup').checked;
  const btn = $('yrLoad'); btn.disabled = true;
  const res = [];
  try {
    for (const y of list) {
      btn.textContent = `Loading ${y}…`;
      const r = rangeFor(y);
      res.push({ year: y, ...r, ...(await totals(r.from, r.to, group)) });
      if (seq !== runSeq) return;
    }
  } catch (e) {
    if (seq !== runSeq) return;
    message('error', 'Generation by year: some data could not be loaded. Try again in a moment.', [e.message]);
    return;
  } finally { if (seq === runSeq) { btn.disabled = false; btn.textContent = 'Compare'; } }
  // the items, in the Balance chart's order: demand, generation groups/types, storage pumping, imports
  const names = new Set(res.flatMap(r => [...r.out.keys()]));
  const order = n => n === 'Demand' ? -2 : n === 'Net imports' ? 1e4 : n === 'Storage (consumption)' ? 9e3
    : group ? (GROUPS[n]?.order ?? 50) : (Object.values(PSR).find(p => p.name === n)?.order ?? 50);
  const items = [...names].sort((a, b) => order(a) - order(b));
  last = { key, res, items, group };
  draw();
}

function unitOf() {
  const energy = state.unit in ENERGY_UNITS;
  return { energy, unit: state.unit, conv: (mwh, hours) => (energy ? mwh / ENERGY_UNITS[state.unit] : hours ? mwh / hours / (POWER_UNITS[state.unit] ?? 1) : NaN) };
}

function drawShow(all) {
  $('yrShow').innerHTML = `<span class="yr-show-lbl">Show</span>` + all.map(n => `<button type="button" class="chip ${hidden.has(n) ? '' : 'on'}" data-n="${esc(n)}">${esc(n)}</button>`).join('') +
    `<button type="button" class="linkbtn" data-all="1">all</button><button type="button" class="linkbtn" data-gen="1">generation only</button>`;
  $('yrShow').querySelectorAll('[data-n]').forEach(b => { b.onclick = () => { const n = b.dataset.n; hidden.has(n) ? hidden.delete(n) : hidden.add(n); draw(); }; });
  $('yrShow').querySelector('[data-all]').onclick = () => { hidden.clear(); draw(); };
  $('yrShow').querySelector('[data-gen]').onclick = () => { hidden.clear(); ['Demand', 'Net imports', 'Storage (consumption)'].forEach(n => hidden.add(n)); draw(); };
}

// The totals written on the bars. Change these to restyle them.
const BAR_LABEL = { max: 14, min: 9, weight: 700, gap: 7 }; // largest / smallest size, boldness, space from the bar (px)
const barText = v => (v === null ? '' : fmtNum(v, Math.abs(v) < 10 ? 1 : 0));

// Picks the largest size that fits the bars: upright if the text fits the bar's width, else turned by 90°.
function fitLabels(values, width, nItems, nYears, font) {
  const slot = (width - 80) / Math.max(1, nItems) * (nYears > 6 ? 0.86 : 0.8) / nYears; // px for one bar
  const ctx = document.createElement('canvas').getContext('2d');
  const wide = (list, size) => { ctx.font = `${BAR_LABEL.weight} ${size}px ${font}`; return Math.max(0, ...list.map(v => ctx.measureText(barText(v)).width)); };
  let size = BAR_LABEL.max;
  while (size > 12 && wide(values, size) > slot) size--;
  const turned = wide(values, size) > slot;
  if (turned) size = Math.max(BAR_LABEL.min, Math.min(BAR_LABEL.max, Math.floor(slot)));
  const room = list => (list.length ? BAR_LABEL.gap + (turned ? wide(list, size) : size) : 0);
  return { size, turned, above: room(values.filter(v => v >= 0)), below: room(values.filter(v => v < 0)) };
}

function draw() {
  if (!last) return;
  const { res } = last;
  drawShow(last.items);
  const items = last.items.filter(n => !hidden.has(n));
  const u = unitOf();
  const val = (r, n) => (r.out.has(n) ? u.conv(r.out.get(n), r.hours) : null);
  const host = $('yrChart');
  // drawing into a hidden tab gives a squeezed chart: wait until the tab is shown
  if (!host.offsetWidth) { pendingDraw = true; return; }
  pendingDraw = false;
  if (!chart || chart.getDom() !== host) { chart?.dispose(); chart = echarts.init(host); legendFilter(chart); }
  chart.resize();
  const font = getComputedStyle(document.body).fontFamily;
  const fit = fitLabels(res.flatMap(r => items.map(n => val(r, n))).filter(Number.isFinite), host.offsetWidth, items.length, res.length, font);
  // above a positive bar, below a negative one
  const labelAt = v => (v < 0
    ? { position: 'bottom', align: fit.turned ? 'right' : 'center', verticalAlign: fit.turned ? 'middle' : 'top' }
    : { position: 'top', align: fit.turned ? 'left' : 'center', verticalAlign: fit.turned ? 'middle' : 'bottom' });
  const opt = {
    animationDuration: 300,
    textStyle: { fontFamily: font },
    xAxis: { type: 'category', data: items, axisLabel: { color: INK.secondary, interval: 0, rotate: items.length > 9 ? 30 : 0, fontSize: 11, margin: 8 + fit.below }, axisTick: { alignWithLabel: true } },
    yAxis: { type: 'value', name: u.unit, nameTextStyle: { color: INK.secondary, align: 'right', padding: [0, 8, 0, 0] }, axisLabel: { color: INK.secondary, formatter: v => fmtNum(v) }, splitLine: { lineStyle: { color: INK.grid ?? 'rgba(127,127,127,.15)' } } },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: v => (v === null || v === undefined ? 'no data' : `${fmtNum(v, Math.abs(v) < 10 ? 2 : 0)} ${u.unit}`) },
    legend: { top: 0, textStyle: { color: INK.secondary } },
    grid: { left: 64, right: 16, top: 40 + fit.above, bottom: (items.length > 9 ? 80 : 40) + fit.below, containLabel: false },
    dataZoom: [],
    series: res.map((r, k) => ({
      name: r.year === ref() ? `${r.year} (reference)` : String(r.year), type: 'bar', barGap: res.length > 6 ? '4%' : '8%', barCategoryGap: res.length > 6 ? '14%' : '22%',
      itemStyle: { color: r.year === ref() ? YEAR_COLORS[0] : YEAR_COLORS[1 + (res.filter(x => x.year !== ref()).indexOf(r) % (YEAR_COLORS.length - 1))], borderRadius: [3, 3, 0, 0] }, // reference year in blue
      label: { show: true, rotate: fit.turned ? 90 : 0, distance: BAR_LABEL.gap, fontSize: fit.size, fontWeight: BAR_LABEL.weight, color: INK.primary ?? INK.secondary, formatter: p => barText(p.value) },
      data: items.map(n => { const v = val(r, n); return { value: v, label: labelAt(v) }; }),
    })),
  };
  chart.setOption(opt, true);

  // the table: each year's value, and the change of the latest year against each earlier one
  const L = res.find(r => r.year === ref()) ?? res[res.length - 1];
  const chg = (a, b) => (Number.isFinite(a) && Number.isFinite(b) && b !== 0 ? (a - b) / Math.abs(b) : NaN);
  const pc = v => (Number.isFinite(v) ? `<b class="chg ${v > 0 ? 'up' : v < 0 ? 'down' : ''}">${v > 0 ? '+' : ''}${fmtNum(v * 100, 1)} %</b>` : '–');
  const earlier = res.filter(r => r !== L).reverse();
  const gaps = gapLines(res);
  const miss = res.flatMap(r => r.missing || []);
  const warn = $('yrWarn');
  warn.className = gaps.length ? 'status warn' : 'status';
  warn.innerHTML = gaps.length ? `<b>Some data is missing, so these totals may be too low.</b> Share of the period's hours with data: ${gaps.join('; ')}. ` +
    `${miss.length ? `${missingWhy(miss).short}. ` : ''}<i>↻ Update</i> asks ENTSO-E for the missing hours. A source that closed or started in that time shows here too.` : '';
  $('yrTable').innerHTML = `<div class="chartbox sumbox"><h4><span class="ttl">Totals</span><span class="sub">${u.energy ? `total ${esc(u.unit)}` : `average ${esc(u.unit)}`} over each year's dates · change = (${L.year} / year) − 1</span><button type="button" class="btn vbtn yr-csv">Download CSV</button></h4>
    <div class="tablewrap"><table class="data stack"><thead><tr><th>Item</th>${res.map(r => `<th>${r.year}<small>${esc(fmtDay(r.from))} → ${esc(fmtDay(r.to))}${r.move ? ` (${r.move > 0 ? '+' : ''}${r.move} d)` : ''}</small></th>`).join('')}${earlier.map(r => `<th>${L.year} vs ${r.year}</th>`).join('')}</tr></thead>
    <tbody>${items.map(n => `<tr><td>${esc(n)}</td>${res.map(r => `<td>${val(r, n) === null ? '–' : fmtNum(val(r, n), Math.abs(val(r, n)) < 10 ? 2 : 0)}</td>`).join('')}${earlier.map(r => `<td>${pc(chg(val(L, n), val(r, n)))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <p class="vnote">Click a legend year to show only that year (Ctrl/Cmd+click for more); click outside the chart for all. Storage (consumption) is pumping, so it is negative; net imports are negative when the zone exported more.</p></div>`;
  $('yrTable').querySelector('.yr-csv').onclick = () => {
    const lines = [['item', ...res.map(r => `${r.year} ${u.unit}`), ...earlier.map(r => `${L.year} vs ${r.year} %`)].join(',')];
    for (const n of items) lines.push([`"${n}"`, ...res.map(r => (val(r, n) === null ? '' : val(r, n).toFixed(3))), ...earlier.map(r => { const v = chg(val(L, n), val(r, n)); return Number.isFinite(v) ? (v * 100).toFixed(2) : ''; })].join(','));
    download(`generation-by-year_${state.zone}_${state.from.slice(5)}_${state.to.slice(5)}.csv`, lines.join('\n') + '\n', 'text/csv');
  };
}
