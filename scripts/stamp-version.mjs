// Run by the deploy workflow just before the site is published (never on your own copy).
// Browsers keep saved copies of the site's files; after an update, some could keep using an
// old file next to new ones (Safari does this with JavaScript modules). This script adds
// "?v=<version>" to every link between the site's own files, so each update is a new set of
// addresses and the browser has to download all of it again.
//   node scripts/stamp-version.mjs <version>
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const v = (process.argv[2] || Date.now().toString(36)).slice(0, 12);
const tag = p => `${p}?v=${v}`;
let files = 0;

function walk(dir, out = []) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out); else if (/\.js$/.test(n)) out.push(p);
  }
  return out;
}

// relative module paths in import / export ... from / import()
const REL = /((?:\bfrom\s*|\bimport\s*\(?\s*)(['"]))(\.{1,2}\/[^'"?]+\.js)\2/g;
for (const f of walk('js')) {
  const s = readFileSync(f, 'utf8');
  const t = s.replace(REL, (_, pre, q, path) => `${pre}${tag(path)}${q}`);
  if (t !== s) { writeFileSync(f, t); files++; }
}

const html = readFileSync('index.html', 'utf8');
const html2 = html.replace(/(\b(?:src|href)=")((?:js|css)\/[^"?]+\.(?:js|css))"/g, (_, pre, path) => `${pre}${tag(path)}"`);
writeFileSync('index.html', html2);
console.log(`stamped version ${v} into index.html and ${files} script file(s)`);
