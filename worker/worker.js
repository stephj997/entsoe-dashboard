// Cloudflare Worker: CORS relay between the dashboard (GitHub Pages) and the ENTSO-E REST API.
//
// The ENTSO-E API sends no CORS headers, so browsers cannot read its responses directly.
// This worker forwards GET /api?<params> to https://web-api.tp.entsoe.eu/api, adding the
// token sent by the dashboard in the X-Entsoe-Token header. The token is never stored here.
//
// Environment variables (Settings → Variables in the Cloudflare dashboard):
//   ALLOWED_ORIGINS  comma-separated origins allowed to call the relay,
//                    e.g. "https://stephj997.github.io" (localhost is always allowed)

const UPSTREAM = 'https://web-api.tp.entsoe.eu/api';
const DEFAULT_ORIGINS = 'https://stephj997.github.io';

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'X-Entsoe-Token',
    'Access-Control-Expose-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function normalizeOrigin(entry) {
  const e = String(entry || '').trim();
  if (!e) return '';
  if (e === '*') return '*';
  try { return new URL(/^https?:\/\//i.test(e) ? e : `https://${e}`).origin; } catch { return ''; }
}

function json(body, status, extra = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...extra } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';
    // Accept entries like "stephj997.github.io", "https://stephj997.github.io/" or
    // "https://stephj997.github.io/entsoe-dashboard": only the origin part counts.
    // The dashboard's own site is always allowed.
    const allowed = [...new Set([DEFAULT_ORIGINS, ...(env.ALLOWED_ORIGINS || '').split(',')].map(normalizeOrigin).filter(Boolean))];
    const originOk = !origin || allowed.includes('*') || allowed.includes(origin) || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
    const cors = origin && originOk ? corsHeaders(origin) : {};

    if (request.method === 'OPTIONS') return new Response(null, { status: originOk ? 204 : 403, headers: cors });
    if (!originOk) return json({ error: `Origin ${origin} is not allowed. Add it to ALLOWED_ORIGINS.` }, 403);
    if (request.method !== 'GET') return json({ error: 'Only GET is supported' }, 405, cors);
    if (url.pathname === '/' || url.pathname === '/health') return json({ ok: true, service: 'entsoe-relay' }, 200, cors);
    if (url.pathname !== '/api') return json({ error: 'Not found' }, 404, cors);

    const token = request.headers.get('X-Entsoe-Token');
    if (!token) return json({ error: 'Missing X-Entsoe-Token header' }, 401, cors);

    const params = new URLSearchParams(url.search);
    params.delete('securityToken');
    if (!params.get('documentType')) return json({ error: 'documentType is required' }, 400, cors);

    // Nothing is kept here, neither tokens nor answers: a cache shared between users could hand ENTSO-E data
    // that is not free to re-use to someone without a valid token of their own.
    const upstreamUrl = `${UPSTREAM}?${params}&securityToken=${encodeURIComponent(token)}`;
    // Answer within 45 s even when ENTSO-E is slow: browsers (Safari in particular) drop
    // long requests with a bare "Load failed"; a 504 with CORS headers can be retried.
    let upstream;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 45_000);
    try {
      upstream = await fetch(upstreamUrl, { headers: { Accept: 'application/xml, application/zip' }, signal: ctrl.signal });
    } catch (e) {
      clearTimeout(timer);
      const timedOut = e.name === 'AbortError';
      return json({ error: timedOut ? 'ENTSO-E did not answer within 45 seconds' : 'Upstream unreachable: ' + e.message }, timedOut ? 504 : 502, cors);
    }
    clearTimeout(timer);

    const headers = new Headers(cors);
    headers.set('Content-Type', upstream.headers.get('Content-Type') || 'application/xml');
    const body = await upstream.arrayBuffer();

    return new Response(body, { status: upstream.status, headers });
  },
};
