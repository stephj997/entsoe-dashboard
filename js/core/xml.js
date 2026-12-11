// Minimal, dependency-free parser for ENTSO-E IEC-CIM XML documents.
// Works in browsers and Node (no DOMParser needed) and is fast on large documents.

const LEAF_RE = /<([A-Za-z_][\w.\-]*)(?:\s[^>]*)?>([^<]*)<\/\1>/g;

// Collect leaf elements as {name: firstValue}; repeated names are also kept in {'name*': [all]}.
function leaves(xml, into = {}) {
  LEAF_RE.lastIndex = 0;
  let m;
  while ((m = LEAF_RE.exec(xml))) {
    const k = m[1];
    const v = m[2].trim();
    if (!(k in into)) into[k] = v;
    else (into[k + '*'] ??= [into[k]]).push(v);
  }
  return into;
}

function blocks(xml, tag) {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g');
  const out = [];
  let m;
  while ((m = re.exec(xml))) out.push(m[1]);
  return out;
}

/**
 * Parse an ENTSO-E document.
 * @returns {{root: string, ack: null|{code: string, text: string}, header: object, timeSeries: Array}}
 */
export function parseDocument(xml) {
  const rootMatch = /<([A-Za-z_][\w]*_MarketDocument|[A-Za-z_][\w]*Document)[\s>]/.exec(xml);
  const root = rootMatch ? rootMatch[1] : '';
  if (root === 'Acknowledgement_MarketDocument') {
    const reason = blocks(xml, 'Reason')[0] ?? '';
    const r = leaves(reason);
    return { root, ack: { code: r.code ?? '', text: r.text ?? '' }, header: {}, timeSeries: [] };
  }
  const tsBlocks = blocks(xml, 'TimeSeries');
  const firstTs = xml.indexOf('<TimeSeries');
  const header = leaves(firstTs > 0 ? xml.slice(0, firstTs) : xml);
  const timeSeries = tsBlocks.map(tsXml => {
    const periodsXml = blocks(tsXml, 'Period');
    const headPart = tsXml.replace(/<Period(?:\s[^>]*)?>[\s\S]*?<\/Period>/g, '');
    const fields = leaves(headPart);
    const periods = periodsXml.map(pXml => {
      const ti = blocks(pXml, 'timeInterval')[0] ?? '';
      const tiLeaves = leaves(ti);
      const resolution = (/<resolution>([^<]+)<\/resolution>/.exec(pXml) || [])[1];
      const points = blocks(pXml, 'Point').map(ptXml => leaves(ptXml));
      return { start: tiLeaves.start, end: tiLeaves.end, resolution, points };
    });
    return { fields, periods };
  });
  return { root, ack: null, header, timeSeries };
}

export function isNoData(doc) {
  return !!doc.ack && /no matching data/i.test(doc.ack.text);
}
