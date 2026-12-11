// Derived indicators computed on the 15-minute grid after loading.
import { WIND, SOLAR, PSR } from './psr.js';

const RES_PSR = ['B01', 'B09', 'B11', 'B12', 'B13', 'B15', 'B16', 'B18', 'B19'];

export function deriveAll(frame) {
  const genIds = frame.ids('gen:').filter(id => !id.endsWith(':cons') && id.split(':').length === 2 && id.slice(4) in PSR);
  const has = id => frame.has(id);

  if (genIds.length) {
    frame.derive('gen:total', { kind: 'power', unit: 'MW', label: 'Total generation' }, frame.sumOf(genIds));
    const windIds = WIND.map(p => `gen:${p}`).filter(has);
    const solarIds = SOLAR.map(p => `gen:${p}`).filter(has);
    if (windIds.length) frame.derive('gen:wind', { kind: 'power', unit: 'MW', label: 'Wind (on+offshore)' }, frame.sumOf(windIds));
    if (solarIds.length) frame.derive('gen:solar', { kind: 'power', unit: 'MW', label: 'Solar' }, frame.sumOf(solarIds));
    if (windIds.length || solarIds.length) frame.derive('gen:vres', { kind: 'power', unit: 'MW', label: 'Wind + solar' }, frame.sumOf([...windIds, ...solarIds]));
    const resIds = RES_PSR.map(p => `gen:${p}`).filter(has);
    const resSum = frame.sumOf(resIds);
    const tot = frame.col('gen:total').data;
    frame.derive('gen:res', { kind: 'power', unit: 'MW', label: 'Renewable generation' }, resSum);
    frame.derive('share:res', { kind: 'share', unit: '%', label: 'Renewable share of generation' }, i => {
      const r = frame.col('gen:res').data[i];
      return tot[i] > 0 ? (100 * r) / tot[i] : NaN;
    });
    const consIds = frame.ids('gen:').filter(id => id.endsWith(':cons'));
    if (consIds.length) frame.derive('gen:cons', { kind: 'power', unit: 'MW', label: 'Storage consumption' }, frame.sumOf(consIds));
  }

  if (has('load')) {
    const load = frame.col('load').data;
    const vres = frame.col('gen:vres')?.data;
    if (vres) frame.derive('residual', { kind: 'power', unit: 'MW', label: 'Residual load (load − wind − solar)' },
      i => load[i] - (Number.isNaN(vres[i]) ? 0 : vres[i]));
    if (has('load:fcst')) {
      const f = frame.col('load:fcst').data;
      frame.derive('err:load', { kind: 'power', unit: 'MW', label: 'Load forecast error (actual − forecast)' }, i => load[i] - f[i]);
    }
  }

  // Net imports per border (+ = import into the area)
  for (const kind of ['flow', 'sched']) {
    const pre = `${kind}:`;
    const borders = new Set();
    for (const id of frame.ids(pre)) {
      const [a, b] = id.slice(pre.length).split('>');
      borders.add(a === frame.area ? b : a);
    }
    if (!borders.size) continue;
    const netIds = [];
    for (const n of [...borders].sort()) {
      const imp = frame.col(`${pre}${n}>${frame.area}`)?.data;
      const exp = frame.col(`${pre}${frame.area}>${n}`)?.data;
      if (!imp && !exp) continue;
      const id = `net${kind}:${n}`;
      frame.derive(id, { kind: 'power', unit: 'MW', label: `${n.replace('_', '-')}` }, i => {
        const a = imp ? imp[i] : 0;
        const b = exp ? exp[i] : 0;
        if (Number.isNaN(a) && Number.isNaN(b)) return NaN;
        return (Number.isNaN(a) ? 0 : a) - (Number.isNaN(b) ? 0 : b);
      });
      netIds.push(id);
    }
    if (netIds.length) frame.derive(`net${kind}:total`, { kind: 'power', unit: 'MW', label: kind === 'flow' ? 'Net physical import' : 'Net scheduled import' }, frame.sumOf(netIds));
  }

  // Capacity factors (% of installed capacity)
  const capOf = psrs => {
    const cols = psrs.map(p => frame.col(`cap:${p}`)?.data).filter(Boolean);
    if (!cols.length) return null;
    return i => cols.reduce((s, d) => s + (Number.isNaN(d[i]) ? 0 : d[i]), 0);
  };
  const cfDefs = [
    ['cf:wind', 'gen:wind', WIND, 'Wind capacity factor'],
    ['cf:solar', 'gen:solar', SOLAR, 'Solar capacity factor'],
    ['cf:vres', 'gen:vres', [...WIND, ...SOLAR], 'Wind+solar capacity factor'],
  ];
  for (const [id, genId, psrs, label] of cfDefs) {
    const g = frame.col(genId)?.data;
    const cap = capOf(psrs.filter(p => frame.has(`gen:${p}`)));
    if (!g || !cap) continue;
    frame.derive(id, { kind: 'share', unit: '%', label }, i => { const c = cap(i); return c > 0 ? (100 * g[i]) / c : NaN; });
  }

  // Wind/solar forecast errors
  const wf = WIND.map(p => `wsf:${p}`).filter(has);
  if (wf.length && has('gen:wind')) {
    const f = frame.sumOf(wf); const a = frame.col('gen:wind').data;
    frame.derive('wsf:wind', { kind: 'power', unit: 'MW', label: 'Wind forecast' }, f);
    frame.derive('err:wind', { kind: 'power', unit: 'MW', label: 'Wind forecast error' }, i => a[i] - f(i));
  }
  if (has('wsf:B16') && has('gen:solar')) {
    const f = frame.col('wsf:B16').data; const a = frame.col('gen:solar').data;
    frame.derive('err:solar', { kind: 'power', unit: 'MW', label: 'Solar forecast error' }, i => a[i] - f[i]);
  }
  return frame;
}
