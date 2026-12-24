// Bundles the Canvas room into extension/vendor/:
//   canvas.js + canvas.css   React + React Flow + our code in src/ (the 2D room)
//   canvas3d.js              three.js + 3d-force-graph + a glTF reader + our code (the 3D view and 3D model cards),
//                            loaded only when a card shows a model or the 3D view is switched on
//   katex.js + katex/        KaTeX (MIT) with its stylesheet and fonts: formulas in cards, loaded when a card has one
//   mermaid.js               mermaid (MIT): diagrams in cards, loaded only when a card has a ```mermaid fence
// and gathers the licenses of everything inside into extension/vendor/LICENSE-canvas-bundle.
// The extension never fetches anything: this runs once on a developer machine and its output is
// checked in.  Run:  cd canvas && bun install && bun run build   (then `node stamp.js` in the repo root)

import fs from 'node:fs';
import path from 'node:path';

const here = import.meta.dir;
const out = path.join(here, '..', 'extension', 'vendor');

const r = await Bun.build({
  entrypoints: [path.join(here, 'src', 'entry.jsx')],
  outdir: out,
  naming: 'canvas.[ext]',
  format: 'iife',
  target: 'browser',
  minify: true,
  // zustand (inside React Flow) reads import.meta.env.MODE; a classic script cannot contain import.meta
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{"MODE":"production"}' },
});
if (!r.success) {
  for (const l of r.logs) console.error(String(l));
  process.exit(1);
}

// Text no bundle may contain: no network, no eval. (test/canvas.test.js checks the same list on the built files.)
// A global fetch(...) call with an argument is a request; `parser.fetch()` (KaTeX's tokenizer) is not, so a method named
// fetch, or one with no argument, passes, while fetch(url), await fetch(url) and window.fetch are refused.
const BANNED = ['import.meta', 'eval(', 'new Function', 'XMLHttpRequest', 'WebSocket', 'sendBeacon', 'importScripts'];
const BANNED_RE = [/(?<![\w$.])fetch\([^)]/, /\b(?:window|self|globalThis)\.fetch\b/];
const check = (file) => {
  const js = fs.readFileSync(path.join(out, file), 'utf8');
  for (const bad of BANNED) if (js.includes(bad)) throw new Error(`${file} contains ${bad}: not allowed in an extension page script`);
  for (const re of BANNED_RE) if (re.test(js)) throw new Error(`${file} matches ${re}: a network request is not allowed in an extension page script`);
};
check('canvas.js');

// ---- the 3D bundle. three.js reads URLs with fetch() in two loaders (FileLoader, ImageBitmapLoader); a model here
// never loads a URL, so those two modules are replaced by small ones that decode data:/blob: URLs in place and refuse
// everything else (src/three-stubs/). three-forcegraph has one more fetch(): its `jsonUrl` option (load a graph from
// a URL), which this view never sets; that call is replaced by a rejection. The WebGPU build, which 3d-force-graph imports and never uses, is replaced by
// an empty class. 'three' is bundled from its source files (three/src/Three.js) so each module can be swapped.
const threeSrc = path.join(here, 'node_modules', 'three', 'src');
const stub = (name) => fs.readFileSync(path.join(here, 'src', 'three-stubs', name), 'utf8').replaceAll('THREE_SRC', threeSrc.split(path.sep).join('/'));
const noNetwork = {
  name: 'three-without-network',
  setup(build) {
    build.onResolve({ filter: /^three$/ }, () => ({ path: path.join(threeSrc, 'Three.js') }));
    build.onResolve({ filter: /^three\/webgpu$/ }, () => ({ path: path.join(here, 'src', 'three-stubs', 'webgpu.js') }));
    build.onLoad({ filter: /three[\\/]src[\\/]loaders[\\/]FileLoader\.js$/ }, () => ({ contents: stub('FileLoader.js'), loader: 'js' }));
    build.onLoad({ filter: /three-forcegraph[\\/]dist[\\/]three-forcegraph\.mjs$/ }, async ({ path: file }) => {
      const code = await Bun.file(file).text();
      const call = 'fetch(jsonUrl).then(r => r.json())';
      if (!code.includes(call)) throw new Error('three-forcegraph changed: its jsonUrl fetch() is not where build.js expects it; look at it before bundling');
      return { contents: code.replace(call, 'Promise.reject(new Error("jsonUrl is not supported: this view never loads a URL"))'), loader: 'js' };
    });
    build.onLoad({ filter: /three[\\/]src[\\/]loaders[\\/]ImageBitmapLoader\.js$/ }, () => ({ contents: stub('ImageBitmapLoader.js'), loader: 'js' }));
  },
};
const r3 = await Bun.build({
  entrypoints: [path.join(here, 'src', 'three-entry.mjs')],
  outdir: out,
  naming: 'canvas3d.[ext]',
  format: 'iife',
  target: 'browser',
  minify: true,
  plugins: [noNetwork],
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{"MODE":"production"}' },
});
if (!r3.success) {
  for (const l of r3.logs) console.error(String(l));
  process.exit(1);
}
check('canvas3d.js');

// ---- formulas and diagrams: two more lazy bundles (one global each), same defines, same checks
// mermaid imports all of d3, and d3-fetch (load a file from a URL) is the one part of it that calls fetch(); a diagram is
// text in a card and never loads a URL, so that package is replaced by a module with the same names that refuses
// and its "elk" layout chunk (elkjs: EPL-2.0 OR GPL-3.0-or-later) is replaced the same way, because neither license is ours to ship
const noFetch = {
  name: 'mermaid-without-fetch-and-elk',
  setup(build) {
    build.onResolve({ filter: /^d3-fetch$/ }, () => ({ path: path.join(here, 'src', 'd3-fetch-stub.mjs') }));
    build.onResolve({ filter: /[\\/]elk-[A-Za-z0-9]+\.mjs$/ }, () => ({ path: path.join(here, 'src', 'elk-stub.mjs') }));
  },
};
const lazy = async (entry, name) => {
  const r = await Bun.build({
    entrypoints: [path.join(here, 'src', entry)],
    outdir: out,
    naming: `${name}.[ext]`,
    format: 'iife',
    target: 'browser',
    minify: true,
    plugins: [noFetch],
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{"MODE":"production"}' },
  });
  if (!r.success) {
    for (const l of r.logs) console.error(String(l));
    process.exit(1);
  }
  check(`${name}.js`);
  return r;
};
const rk = await lazy('katex-entry.mjs', 'katex');
const rm = await lazy('mermaid-entry.mjs', 'mermaid');

// KaTeX's stylesheet with only the woff2 fonts (every browser that runs this extension reads woff2), and those fonts
const kdist = path.join(here, 'node_modules', 'katex', 'dist');
const kout = path.join(out, 'katex');
fs.rmSync(kout, { recursive: true, force: true });
fs.mkdirSync(path.join(kout, 'fonts'), { recursive: true });
const css = fs.readFileSync(path.join(kdist, 'katex.min.css'), 'utf8').replace(/,url\(fonts\/[^)]+\.(?:woff|ttf)\) format\("(?:woff|truetype)"\)/g, '');
fs.writeFileSync(path.join(kout, 'katex.css'), css);
const fonts = [...new Set([...css.matchAll(/url\(fonts\/([^)]+\.woff2)\)/g)].map((m) => m[1]))];
if (!fonts.length || /\.(?:woff|ttf)\b/.test(css)) throw new Error('katex.css: the stylesheet changed shape; look at it before bundling');
for (const f of fonts) fs.copyFileSync(path.join(kdist, 'fonts', f), path.join(kout, 'fonts', f));
if (/url\((?!fonts\/)/.test(css)) throw new Error('katex.css loads something other than its own fonts');

// Licenses: every runtime package in node_modules (types-only packages ship no code)
const mods = path.join(here, 'node_modules');
const pkgs = [];
// installed for mermaid's sake but replaced by a stub above, so not in any bundle (build.js checks the bundle has none of its code)
const NOT_SHIPPED = new Set(['elkjs']);
if (fs.readFileSync(path.join(out, 'mermaid.js'), 'utf8').includes('org.eclipse.elk')) throw new Error('mermaid.js still holds elkjs');
const collect = (modsDir) => {
  for (const d of fs.readdirSync(modsDir)) {
    if (d === '.bin' || d === '@types' || NOT_SHIPPED.has(d)) continue;
    const dirs = d.startsWith('@') ? fs.readdirSync(path.join(modsDir, d)).map((x) => path.join(modsDir, d, x)) : [path.join(modsDir, d)];
    for (const dir of dirs) {
      if (!fs.existsSync(path.join(dir, 'package.json'))) continue;
      pkgs.push(dir);
      if (fs.existsSync(path.join(dir, 'node_modules'))) collect(path.join(dir, 'node_modules')); // a package that brought its own copy of another
    }
  }
};
collect(mods);
// Unlicense is a public-domain dedication (robust-predicates, inside mermaid's d3-delaunay)
const ALLOWED = new Set(['MIT', 'ISC', 'BSD-3-Clause', 'BSD-2-Clause', 'Apache-2.0', '0BSD', 'Unlicense']);
// A package whose package.json names no license but whose license file was read: khroma ships `license` (MIT text)
const DECLARED = { khroma: 'MIT' };
let text = 'Third-party code bundled into canvas.js, canvas.css, canvas3d.js, katex.js, mermaid.js and katex/ (extension/vendor/). Built by canvas/build.js.\nEvery license below is permissive (MIT, ISC, BSD or Apache); build.js refuses anything else.\nA package offered under several licenses is listed under the permissive one we use.\n';
for (const dir of pkgs.sort()) {
  const p = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  // "(MPL-2.0 OR Apache-2.0)": any one allowed alternative is enough, and that one is the license we list
  const alts = String(p.license ?? DECLARED[p.name]).replace(/[()]/g, '').split(/\s+OR\s+/);
  const lic = alts.find((a) => ALLOWED.has(a));
  if (!lic) throw new Error(`${p.name}@${p.version}: license ${p.license} is not on the allowed list`);
  const file = fs.readdirSync(dir).find((f) => /^(?:licen[sc]e|unlicense)(\.md|\.txt)?$/i.test(f));
  if (!file) throw new Error(`${p.name}: no license file`);
  text += `\n${'='.repeat(78)}\n${p.name}@${p.version} (${lic})\n${'='.repeat(78)}\n${fs.readFileSync(path.join(dir, file), 'utf8').trim()}\n`;
}
fs.writeFileSync(path.join(out, 'LICENSE-canvas-bundle'), text);

for (const o of [...r.outputs, ...r3.outputs, ...rk.outputs, ...rm.outputs]) console.log(path.relative(path.join(here, '..'), o.path), `${(o.size / 1024).toFixed(0)} KB`);
console.log('LICENSE-canvas-bundle:', pkgs.length, 'packages');
