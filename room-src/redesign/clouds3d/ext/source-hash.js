'use strict';
// The source hash of the room bundle (extension/bubble/app.js).
// Every file the bundle is built from inside this repo: ext/entry.tsx and everything it imports by a relative path, followed
// file by file, plus build-ext.ts and this file. Packages from node_modules are not hashed (their versions are pinned by
// the lockfile of the folder they come from). The build stamps the hash into the bundle's first line; a unit test
// (test/bubble-bundle.test.js), scripts/store-build.ts and scripts/export-public.sh recompute it and refuse a stale bundle.
//   node ext/source-hash.js                    prints the hash
//   node ext/source-hash.js --check <app.js>   exit 0 when the bundle carries the current hash, else 1 with one plain line
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..'); // proto/redesign/clouds3d
const STAMP = /^\/\* megatabs-bubble-src:([0-9a-f]{64}) \*\//;
const EXTS = ['', '.ts', '.tsx', '.js', '.jsx', '.json', '/index.ts', '/index.tsx', '/index.js'];

function resolveRel(from, spec) {
  const base = path.resolve(path.dirname(from), spec);
  for (const e of EXTS) { const f = base + e; if (fs.existsSync(f) && fs.statSync(f).isFile()) return f; }
  return null;
}
/** Every in-repo file reached from the entry by relative imports, sorted. */
function inputs() {
  const seen = new Set();
  const todo = [path.join(ROOT, 'ext', 'entry.tsx')];
  while (todo.length) {
    const f = todo.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    if (!/\.(tsx?|jsx?)$/.test(f) || /\.min\.js$|\.umd\.js$/.test(f)) continue; // vendored libraries: hashed, not crawled
    const text = fs.readFileSync(f, 'utf8');
    for (const m of text.matchAll(/(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g)) {
      const r = resolveRel(f, m[1]);
      // Gitignored generated data is not hashed: build-ext.ts swaps gen/spaces.json for a runtime value, gen/forms-rooms.json for an
      // empty list and filters gen/forms.json to its public rows (same filters as there). They are rewritten from ~/Spaces by build.ts, so
      // hashing them made the stamp follow the worktree, not the commit.
      // forms-specs/drawn.gen.json is committed and does enter the bundle, so it is hashed.
      if (r && /gen\/spaces\.json$|gen\/forms(-rooms)?\.json$/.test(r)) continue;
      if (r) todo.push(r);
    }
  }
  // build-ext.ts reads these committed files for the wall's rows (it fails when one is missing), so they are hashed even though no import reaches lookup
  for (const extra of [path.join(ROOT, 'build-ext.ts'), __filename, path.join(ROOT, 'forms-specs', 'lookup.gen.json'), path.join(ROOT, 'forms-specs', 'drawn.gen.json')]) seen.add(extra);
  return [...seen].sort();
}
function sourceHash() {
  const h = crypto.createHash('sha256');
  for (const f of inputs()) {
    h.update(path.relative(ROOT, f) + '\0');
    h.update(fs.readFileSync(f));
    h.update('\0');
  }
  return h.digest('hex');
}
/** { ok, why } for a built app.js */
function check(appJs) {
  if (!fs.existsSync(appJs)) return { ok: false, why: `the room bundle is missing: ${appJs}. Build it: cd proto/redesign/clouds3d && bun build-ext.ts` };
  const head = fs.readFileSync(appJs, 'utf8').slice(0, 120);
  const m = head.match(STAMP);
  if (!m) return { ok: false, why: `the room bundle carries no source stamp: ${appJs}. Rebuild it: cd proto/redesign/clouds3d && bun build-ext.ts` };
  const now = sourceHash();
  if (m[1] !== now) return { ok: false, why: `the room bundle is stale (built from ${m[1].slice(0, 12)}, sources are ${now.slice(0, 12)}). Rebuild it: cd proto/redesign/clouds3d && bun build-ext.ts` };
  return { ok: true, why: '' };
}
module.exports = { sourceHash, inputs, check, STAMP };

if (require.main === module) {
  const i = process.argv.indexOf('--check');
  if (i < 0) { console.log(sourceHash()); process.exit(0); }
  const r = check(path.resolve(process.argv[i + 1]));
  if (!r.ok) { console.error(r.why); process.exit(1); }
  console.log('room bundle is current');
}
