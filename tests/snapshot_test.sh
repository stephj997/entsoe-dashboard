#!/bin/sh
# End-to-end test of scripts/snapshot.mjs against a mocked ENTSO-E API (no network).
set -e
ROOT=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp -d)
cp -r "$ROOT/js" "$ROOT/vendor" "$ROOT/scripts" "$T/"
cd "$T"
cat > mock.mjs <<'MOCK'
globalThis.fetch = async (u) => {
  const p = new URL(u).searchParams; const s = p.get('periodStart');
  const iso = `${s.slice(0,4)}-${s.slice(4,6)}-${s.slice(6,8)}T00:00Z`;
  const e = new Date(Date.parse(iso) + 3600e3).toISOString().slice(0,16) + 'Z';
  const key = p.get('documentType') === 'A44' ? 'price.amount' : 'quantity';
  return new Response(`<?xml version="1.0"?><X_MarketDocument><TimeSeries><curveType>A01</curveType><MktPSRType><psrType>B04</psrType></MktPSRType><Period><timeInterval><start>${iso}</start><end>${e}</end></timeInterval><resolution>PT60M</resolution><Point><position>1</position><${key}>42.5</${key}></Point></Period></TimeSeries></X_MarketDocument>`, { headers: { 'content-type': 'text/xml' } });
};
MOCK
cfg() { echo "{\"areas\":[\"ES\"],\"datasets\":$1,\"privateDatasets\":$2,\"excludeNeighbours\":[\"GB\"],\"from\":\"2026-11\"}" > snapshot.config.json; }

# 1. a non-free dataset in the open list is refused
cfg '["flows","price"]' '[]'
if ENTSOE_API_KEY=x node --import ./mock.mjs scripts/snapshot.mjs >/dev/null 2>&1; then echo "FAIL: open price accepted"; exit 1; fi

# 2. private datasets without passphrase are skipped
cfg '["flows"]' '["price","gen"]'
OUT=$(ENTSOE_API_KEY=x node --import ./mock.mjs scripts/snapshot.mjs)
echo "$OUT" | grep -q "private datasets skipped"
test -z "$(find data -name '*.enc')" || { echo "FAIL: encrypted written without passphrase"; exit 1; }
test -z "$(find data/chunks/price data/chunks/gen 2>/dev/null)" || { echo "FAIL: private data written"; exit 1; }

# 3. with passphrase: private data only encrypted, open data plain
rm -rf data
ENTSOE_API_KEY=x SNAPSHOT_PASSPHRASE='a long test passphrase' node --import ./mock.mjs scripts/snapshot.mjs >/dev/null
test -n "$(find data/chunks/price -name '*.json.gz.enc')" || { echo "FAIL: no encrypted price"; exit 1; }
test -z "$(find data/chunks/price data/chunks/gen -name '*.json.gz')" || { echo "FAIL: clear private file"; exit 1; }
test -n "$(find data/chunks/flows -name '*.json.gz')" || { echo "FAIL: no open flows"; exit 1; }
if grep -rq '42.5' data/chunks/price; then echo "FAIL: plaintext value in encrypted file"; exit 1; fi

# 4. the browser-side reader decrypts with the right passphrase only
cat > read.mjs <<'READ'
import { readFile } from 'node:fs/promises';
globalThis.fetch = async u => { try { return new Response(await readFile(u.split('?')[0])); } catch { return new Response('', { status: 404 }); } };
const { Snapshot } = await import('./js/app/sources.js');
const s = await new Snapshot('data/').init();
const key = Object.keys(s.manifest.enc)[0];
if (s.has(key)) throw new Error('locked snapshot claims encrypted chunk');
if (await s.unlock('wrong passphrase....')) throw new Error('wrong passphrase accepted');
if (!(await s.unlock('a long test passphrase'))) throw new Error('right passphrase rejected');
const d = await s.get(key);
if (!d.series.length || d.series[0].segs[0].v[0] !== 42.5) throw new Error('bad decrypted content');
console.log('reader ok', key);
READ
node read.mjs

# 5. passphrase change re-encrypts everything
OUT=$(ENTSOE_API_KEY=x SNAPSHOT_PASSPHRASE='another long passphrase' node --import ./mock.mjs scripts/snapshot.mjs)
echo "$OUT" | grep -qi "passphrase changed"
cat > read2.mjs <<'READ'
import { readFile } from 'node:fs/promises';
globalThis.fetch = async u => { try { return new Response(await readFile(u.split('?')[0])); } catch { return new Response('', { status: 404 }); } };
const { Snapshot } = await import('./js/app/sources.js');
const s = await new Snapshot('data/').init();
if (await s.unlock('a long test passphrase')) throw new Error('old passphrase still works');
if (!(await s.unlock('another long passphrase'))) throw new Error('new passphrase rejected');
const k = Object.keys(s.manifest.enc)[0];
if (!(await s.get(k)).series.length) throw new Error('re-encrypted chunk unreadable');
console.log('re-encryption ok');
READ
node read2.mjs

# 6. good data survives a bad answer: no answer for one request, "no data", or everything down
cat > mock2.mjs <<'MOCK'
const real = globalThis.setTimeout; globalThis.setTimeout = (f, ms, ...a) => real(f, Math.min(ms, 1), ...a); // no waiting between retries
const iso = s => `${s.slice(0,4)}-${s.slice(4,6)}-${s.slice(6,8)}T00:00Z`;
globalThis.fetch = async (u) => {
  const p = new URL(u).searchParams; const M = process.env.MODE;
  if (M === 'down') return new Response('busy', { status: 503 });
  if (M === 'half' && p.get('processType') === 'A01') return new Response('busy', { status: 503 });
  if (M === 'empty') return new Response('<Acknowledgement_MarketDocument><Reason><code>999</code><text>No matching data found</text></Reason></Acknowledgement_MarketDocument>', { headers: { 'content-type': 'text/xml' } });
  const a = iso(p.get('periodStart')); const e = new Date(Date.parse(a) + 3600e3).toISOString().slice(0,16) + 'Z';
  return new Response(`<X_MarketDocument><TimeSeries><curveType>A01</curveType><Period><timeInterval><start>${a}</start><end>${e}</end></timeInterval><resolution>PT60M</resolution><Point><position>1</position><quantity>7</quantity></Point></Period></TimeSeries></X_MarketDocument>`, { headers: { 'content-type': 'text/xml' } });
};
MOCK
cat > check.mjs <<'READ'
import { readFile, writeFile } from 'node:fs/promises';
globalThis.fetch = async u => { try { return new Response(await readFile(u.split('?')[0])); } catch { return new Response('', { status: 404 }); } };
const { Snapshot } = await import('./js/app/sources.js');
const s = await new Snapshot('data/').init(); await s.unlock('a long test passphrase');
const k = 'load/ES/2026-11'; const n = (await s.get(k)).series.length; const [want, retry] = process.argv.slice(2);
if (n !== +want) throw new Error(`load series: ${n}, expected ${want}`);
if (!!s.manifest.retry[k] !== (retry === 'retry')) throw new Error(`retry mark: ${s.manifest.retry[k]}`);
for (const c of Object.keys(s.manifest.chunks)) s.manifest.chunks[c] = Date.UTC(2026, 10, 2); // old: ask again next time
await writeFile('data/manifest.json', JSON.stringify(s.manifest));
READ
rm -rf data; cfg '[]' '["load"]'
go() { MODE=$1 ENTSOE_API_KEY=x SNAPSHOT_PASSPHRASE='a long test passphrase' node --import ./mock2.mjs scripts/snapshot.mjs; }
go half >/dev/null; node check.mjs 1 retry          # first time, half an answer: saved, and marked
go good >/dev/null; node check.mjs 2 no             # completed by the next run
go half >/dev/null; node check.mjs 2 retry          # half an answer never replaces the complete one
go good >/dev/null; node check.mjs 2 no
go empty >/dev/null; node check.mjs 2 no            # nor does an empty one
if go down >/dev/null 2>&1; then echo "FAIL: a run that got nothing must fail"; exit 1; fi
node check.mjs 2 no
echo "bad answers ok"
echo "snapshot tests passed"
rm -rf "$T"
