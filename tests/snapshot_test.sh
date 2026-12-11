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
globalThis.fetch = async u => { try { return new Response(await readFile(u)); } catch { return new Response('', { status: 404 }); } };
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
globalThis.fetch = async u => { try { return new Response(await readFile(u)); } catch { return new Response('', { status: 404 }); } };
const { Snapshot } = await import('./js/app/sources.js');
const s = await new Snapshot('data/').init();
if (await s.unlock('a long test passphrase')) throw new Error('old passphrase still works');
if (!(await s.unlock('another long passphrase'))) throw new Error('new passphrase rejected');
const k = Object.keys(s.manifest.enc)[0];
if (!(await s.get(k)).series.length) throw new Error('re-encrypted chunk unreadable');
console.log('re-encryption ok');
READ
node read2.mjs
echo "snapshot tests passed"
rm -rf "$T"
