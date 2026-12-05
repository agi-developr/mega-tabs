// MT-Join: builds the bubble for the extension page: extension/bubble/app.js + extension/bubble/bubble.css.
//   bun build-ext.ts            (from this folder)
// MT-Ship (manager 15:20): the bundle is committed (vendored), like extension/vendor/canvas.js, so a merge never leaves a
// compass that opens a blank page. With it this build
//   - writes extension/vendor/LICENSE-bubble-bundle: the licence of every package the bundle resolves, and refuses a package
//     whose licence is not on the same allowed list as canvas/build.js (marked and DOMPurify come from extension/vendor and
//     keep their own LICENSE-* files there);
//   - stamps the source hash (ext/source-hash.js) into the bundle's first line; test/bubble-bundle.test.js,
//     scripts/store-build.ts and scripts/export-public.sh refuse a bundle whose stamp is not the current hash.
// The bubble imports its room tree from ./gen/spaces.json at build time; here that import becomes the value the page's
// loader (extension/bubble-boot.js) read from the native host before app.js runs, so no note text is ever in the bundle.
import { mkdir, rm, rename } from "node:fs/promises";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { sourceHash } = require("./ext/source-hash.js");
const HERE = import.meta.dir, OUT = join(HERE, "..", "..", "..", "extension", "bubble"), NEXT = OUT + ".next";
const VENDOR = join(HERE, "..", "..", "..", "extension", "vendor");
const runtime: import("bun").BunPlugin = { name: "mt-runtime-data", setup(b) {
  b.onResolve({ filter: /gen\/spaces\.json$/ }, (a) => ({ path: a.path, namespace: "mt-runtime" }));
  // rooms.tsx pulls in the forms wall; its data (forms-rooms.json holds words of his files) never goes into the extension: empty here
  b.onResolve({ filter: /\.gen\.json$|gen\/forms(-rooms)?\.json$/ }, (a) => ({ path: a.path, namespace: "mt-empty" }));
  b.onLoad({ filter: /.*/, namespace: "mt-runtime" }, () => ({ contents: "export default globalThis.__MT_SPACES || { spaces: [] };", loader: "js" }));
  b.onLoad({ filter: /.*/, namespace: "mt-empty" }, () => ({ contents: "export default [];", loader: "js" }));
} };
// Every bare import the build resolves, with the file that imported it: the packages inside the bundle
const bare: [string, string][] = [];
const observe: import("bun").BunPlugin = { name: "mt-packages", setup(b) {
  b.onResolve({ filter: /^[^./]/ }, (a) => { if (a.importer) bare.push([a.path, a.importer]); return undefined; });
} };
await rm(NEXT, { recursive: true, force: true }); await mkdir(NEXT, { recursive: true });
const hash = sourceHash();
const r = await Bun.build({ entrypoints: [join(HERE, "ext", "entry.tsx")], outdir: NEXT, naming: "app.js", target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"' }, plugins: [observe, runtime], banner: `/* megatabs-bubble-src:${hash} */` });
if (!r.success) { for (const l of r.logs) console.error(l); await rm(NEXT, { recursive: true, force: true }); process.exit(1); }
const first = readFileSync(join(NEXT, "app.js"), "utf8").slice(0, 100);
if (!first.startsWith(`/* megatabs-bubble-src:${hash} */`)) { console.error("the bundle does not start with its source stamp"); process.exit(1); }

// Licences: the package dir of each bare import, found from its importer upward (a nested copy wins, as Node resolves)
const pkgName = (spec: string) => (spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0]);
const pkgDirs = new Map<string, string>();
for (const [spec, importer] of bare) {
  const name = pkgName(spec);
  if (name.startsWith("bun:") || name.startsWith("node:")) continue;
  for (let d = dirname(importer); ; d = dirname(d)) {
    const p = join(d, "node_modules", name, "package.json");
    if (existsSync(p)) { pkgDirs.set(dirname(p), name); break; }
    if (dirname(d) === d) { console.error(`no package.json for ${name} (imported by ${importer})`); process.exit(1); }
  }
}
const ALLOWED = new Set(["MIT", "ISC", "BSD-3-Clause", "BSD-2-Clause", "Apache-2.0", "0BSD", "Unlicense"]); // canvas/build.js
let text = "Third-party code bundled into extension/bubble/app.js (the 3D room). Built by proto/redesign/clouds3d/build-ext.ts.\nEvery license below is permissive (MIT, ISC, BSD or Apache); build-ext.ts refuses anything else.\nmarked and DOMPurify come from extension/vendor and keep their own LICENSE-* files there.\n";
const listed: string[] = [];
// Published with no license file; package.json declares the license, listed here by name so a new one is never waved through
const NO_FILE = new Set(["@react-three/fiber"]);
for (const dir of [...pkgDirs.keys()].sort()) {
  const p = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const lic = String(typeof p.license === "object" ? p.license?.type : p.license ?? "").replace(/[()]/g, "").split(/\s+OR\s+/).find((a) => ALLOWED.has(a));
  if (!lic) { console.error(`${p.name}@${p.version}: license ${JSON.stringify(p.license)} is not on the allowed list`); process.exit(1); }
  const file = readdirSync(dir).find((f) => /^(?:licen[sc]e|unlicense)(\.md|\.txt)?$/i.test(f));
  if (!file && !NO_FILE.has(p.name)) { console.error(`${p.name}: no license file`); process.exit(1); }
  const key = `${p.name}@${p.version}`;
  if (listed.includes(key)) continue;
  listed.push(key);
  text += `\n${"=".repeat(78)}\n${key} (${lic})\n${"=".repeat(78)}\n${file ? readFileSync(join(dir, file), "utf8").trim() : `No license file in the published package; its package.json declares ${lic}. Source: ${typeof p.repository === "object" ? p.repository.url : p.repository}`}\n`;
}
writeFileSync(join(VENDOR, "LICENSE-bubble-bundle"), text);
await Bun.write(join(NEXT, "bubble.css"), Bun.file(join(HERE, "src", "style.css")));
await rm(OUT, { recursive: true, force: true }); await rename(NEXT, OUT);
const kb = Math.round((await Bun.file(join(OUT, "app.js")).arrayBuffer()).byteLength / 1024);
console.log(`extension/bubble/app.js ${kb} KB, source ${hash.slice(0, 12)}; LICENSE-bubble-bundle: ${listed.length} packages (${listed.join(", ")})`);
