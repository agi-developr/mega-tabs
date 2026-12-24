// Builds the Chrome Web Store candidate of Mega Tabs from a staged copy.
//
//   bun scripts/release.ts stage --out <export-dir>   # first: a copy with no pinned key
//   bun scripts/store-build.ts <export-dir> <out-dir> # then: <out-dir>/extension (unpacked) + <out-dir>/mega-tabs-<version>-store.zip
//
// Cuts from the export's extension/: the BUILD file, the 2 s development auto-reload poll and the payment code (nothing is for sale:
// PAY_FILES, their lines in background.js's importScripts and their two script tags in bubble.html). The 3D room (bubble/, bubble.html, bubble-boot.js,
// bubble-store.js, its licence) and the edge rail with its slide-out drawer ship; `scripting` stays.
// Changes the manifest: `nativeMessaging` becomes OPTIONAL (asked for when a person turns the helper on; without it the extension has no
// connectNative and behaves as with no helper), and the optional web access narrows from `<all_urls>` to http and https.
// Refuses the build unless: the room bundle's stamp matches its source, no remote code is loaded (vendored only, CSP unchanged), the
// manifest has no key and the two permission changes above, no payment file or payment address is left, every script a page or the
// service worker loads is there, and the welcome page says what happens to tab data in every language.
// Never writes inside this repo. Uploads nothing.
import { fileURLToPath } from "node:url";
import { cpSync, rmSync, readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve, dirname } from "node:path";

const [exportDir, outDir] = process.argv.slice(2).map((p) => p && resolve(p));
if (!exportDir || !outDir) { console.error("usage: bun scripts/store-build.ts <export-dir> <out-dir>"); process.exit(2); }
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
if (outDir === REPO || outDir.startsWith(REPO + "/")) { console.error("refusing: out-dir is inside the repo"); process.exit(2); }
if (!existsSync(`${exportDir}/.megatabs-public-export`)) { console.error("refusing: not an export made by scripts/export-public.sh"); process.exit(2); }
const MARK = ".megatabs-store-build";
if (existsSync(outDir) && readdirSync(outDir).length && !existsSync(`${outDir}/${MARK}`)) {
  console.error("refusing: out-dir is not empty and is not a previous store build"); process.exit(2);
}

const SRC = `${exportDir}/extension`;
const OUT = `${outDir}/extension`;
mkdirSync(outDir, { recursive: true });
writeFileSync(`${outDir}/${MARK}`, "");
rmSync(OUT, { recursive: true, force: true });
cpSync(SRC, OUT, { recursive: true });
for (const lic of [`${exportDir}/LICENSE`, `${import.meta.dir}/../LICENSE`]) if (existsSync(lic)) { cpSync(lic, `${OUT}/LICENSE`); break; }   // GPL-3.0: the licence text travels with the package
// NOTICE (written by the export: upstream credit and the notice derived works keep) and the two files it points to. ADDITIONAL-TERMS.md
// asks others to keep NOTICE, so a package without it would break our own terms.
for (const f of ["NOTICE", "ADDITIONAL-TERMS.md", "TRADEMARK.md"]) {
  if (!existsSync(`${exportDir}/${f}`)) throw new Error(`refusing: ${f} is missing from the export`);
  cpSync(`${exportDir}/${f}`, `${OUT}/${f}`);
}

const edit = (f: string, pairs: [RegExp | string, string][]) => {
  let t = readFileSync(`${OUT}/${f}`, "utf8");
  for (const [a, b] of pairs) {
    const before = t;
    t = t.replace(a as any, b);
    if (t === before) throw new Error(`no match in ${f}: ${a}`);
  }
  writeFileSync(`${OUT}/${f}`, t);
};

const m = JSON.parse(readFileSync(`${OUT}/manifest.json`, "utf8"));
if ("key" in m) throw new Error("the export still has a manifest key");
if (!m.permissions.includes("scripting")) throw new Error("the edge rail needs scripting");
if (JSON.stringify(m.optional_host_permissions) !== JSON.stringify(["<all_urls>"])) throw new Error("<all_urls> must be optional host permission only");
if (m.host_permissions) throw new Error("no required host permissions");
if (!m.permissions.includes("nativeMessaging")) throw new Error("the export's manifest does not list nativeMessaging: the unpacked copy needs it");
m.permissions = m.permissions.filter((p: string) => p !== "nativeMessaging");
m.optional_permissions = ["nativeMessaging"];
m.optional_host_permissions = ["http://*/*", "https://*/*"];
writeFileSync(`${OUT}/manifest.json`, JSON.stringify(m, null, 2) + "\n");

if (existsSync(`${OUT}/pro-gate.json`)) throw new Error("refusing: extension/pro-gate.json is in the export: the Pro gate must ship off");
if (existsSync(`${OUT}/models.json`)) throw new Error("refusing: extension/models.json is in the export: the model blocks prototype must ship off");
for (const f of ["picks.json", "ai-tab.json", "learn.json", "panel-sections.json", "one-list.json", "make.json", "vol-table.json", "big-table.json", "image-cells.json", "glance.json", "panel-zoom.json", "edge-left.json", "form-picker.json", "system-vol.json", "forms-vol.json", "preview-card.json", "spaces-why.json", "model-drawn.json", "note-ask.json"]) if (existsSync(`${OUT}/${f}`)) throw new Error(`refusing: extension/${f} is in the export: every feature flag must ship off`);
if (/tabdoor/i.test(readFileSync(`${OUT}/background.js`, "utf8"))) throw new Error("refusing: background.js still names the tab door");
for (const f of ["tabdoor.js"]) if (existsSync(`${OUT}/${f}`)) throw new Error(`refusing: extension/${f} is in the export: the AI tab door is not a Store feature`);
if (existsSync(`${exportDir}/host/tabdoor.js`) || existsSync(`${exportDir}/host/megatabs-mcp.js`)) throw new Error("refusing: the tab door helper files are in the export");
rmSync(`${OUT}/BUILD`, { force: true });

const PAY_FILES = ["billing.js", "billing-config.js", "billing-test.html", "billing-test.js", "pro-gate.js", "vendor/ExtPay.js", "vendor/LICENSE-extpay-lgpl-3.0"];
for (const f of PAY_FILES) rmSync(`${OUT}/${f}`, { force: true });
edit("background.js", [["  'vendor/ExtPay.js',\n  'billing-config.js',\n  'billing.js',\n", ""]]);
edit("bubble.html", [['  <script src="billing-config.js"></script>\n', ""], ['  <script src="pro-gate.js"></script>\n', ""]]);

edit("megatabs.js", [
  // A new Store install starts empty: nobody asked for four ready-made mega tabs
  [/const SEED_MEGAS = \[[^\]]*\];/, "const SEED_MEGAS = [];"],
  [/if \(typeof fetch === 'function' && typeof setInterval === 'function'\) \{\n  checkBuild\(\);\n  setInterval\(checkBuild, BUILD_POLL_MS\);\n\}/, "// Store build: no development auto-reload."],
]);
if (existsSync(`${OUT}/BUILD`)) throw new Error("BUILD still there");
for (const f of ["edge.js", "edge-content.js", "bubble/app.js", "bubble/bubble.css", "bubble.html", "bubble-boot.js", "bubble-store.js", "vendor/LICENSE-bubble-bundle"]) if (!existsSync(`${OUT}/${f}`)) throw new Error(`refusing: ${f} is missing from the Store build`);
if (!readFileSync(`${OUT}/sidepanel.js`, "utf8").includes("const ROOM_ON = true;")) throw new Error("refusing: the Room button is off in the Store build");
// the room bundle is current with its source: the export ships that source in room-src/, which is the reference
const HASHER = existsSync(`${exportDir}/room-src/redesign/clouds3d/ext/source-hash.js`) ? `${exportDir}/room-src/redesign/clouds3d/ext/source-hash.js` : `${REPO}/proto/redesign/clouds3d/ext/source-hash.js`;
try { execFileSync("node", [HASHER, "--check", `${OUT}/bubble/app.js`], { stdio: "pipe" }); }
catch (e: any) { throw new Error("refusing: stale room bundle: " + String(e.stdout || e.message).trim()); }
// no remote code: vendored only, CSP unchanged
const html = readFileSync(`${OUT}/bubble.html`, "utf8");
const csp = (html.match(/http-equiv="Content-Security-Policy" content="([^"]*)"/) || [])[1] || "";
if (!/default-src 'self'/.test(csp) || !/script-src 'self' 'wasm-unsafe-eval'/.test(csp) || /https?:|\*|unsafe-eval'(?!.*wasm)/.test(csp.replace("'wasm-unsafe-eval'", ""))) throw new Error("refusing: bubble.html CSP is not self-only: " + csp);
for (const f of readdirSync(OUT).filter((n) => n.endsWith(".html"))) if (/<(script|link|iframe)\b[^>]*(src|href)=["']?(https?:)?\/\//i.test(readFileSync(`${OUT}/${f}`, "utf8"))) throw new Error(`refusing: ${f} loads a remote file`);
const app = readFileSync(`${OUT}/bubble/app.js`, "utf8");
if (/importScripts\(\s*["']https?:|new Worker\(\s*["']https?:|import\(\s*["']https?:|<script[^>]+src=["']https?:/.test(app)) throw new Error("refusing: the room bundle loads remote code");
for (const f of ["bubble-boot.js", "bubble-store.js"]) if (/importScripts\(\s*["']https?:|import\(\s*["']https?:/.test(readFileSync(`${OUT}/${f}`, "utf8"))) throw new Error(`refusing: ${f} loads remote code`);
// ---- what was built, read back
const built = JSON.parse(readFileSync(`${OUT}/manifest.json`, "utf8"));
if (built.permissions.includes("nativeMessaging") || !built.optional_permissions?.includes("nativeMessaging")) throw new Error("refusing: nativeMessaging must be an optional permission");
if (!readFileSync(`${OUT}/i18n.js`, "utf8").includes("chrome.permissions.request({ permissions: ['nativeMessaging'] })")) throw new Error("refusing: nothing asks for the helper's permission");
if (JSON.stringify(built.optional_host_permissions) !== JSON.stringify(["http://*/*", "https://*/*"])) throw new Error("refusing: optional web access must be exactly http and https");
for (const f of PAY_FILES) if (existsSync(`${OUT}/${f}`)) throw new Error(`refusing: payment file ${f} is in the Store build`);
const files = (readdirSync(OUT, { recursive: true }) as string[]).filter((f) => /\.(js|html)$/.test(f));
for (const f of files) {
  const t = readFileSync(`${OUT}/${f}`, "utf8");
  if (t.includes("extensionpay.com")) throw new Error(`refusing: ${f} names the payment provider's address`);
}
const worker = [...readFileSync(`${OUT}/background.js`, "utf8").matchAll(/^\s*importScripts\(([\s\S]*?)\);/gm)].flatMap((c) => [...c[1].matchAll(/'([^']+)'/g)].map((x) => x[1]));
const pages = files.filter((f) => f.endsWith(".html")).flatMap((f) => [...readFileSync(`${OUT}/${f}`, "utf8").matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((x) => x[1]));
// tabdoor.js is loaded in a try and is cut with its block; bubble/app.js and the rest must be there
for (const f of [...worker, ...pages]) if (!existsSync(`${OUT}/${f}`)) throw new Error(`refusing: ${f} is loaded but is not in the Store build`);
if (!readFileSync(`${OUT}/home.html`, "utf8").includes('data-i18n="welcomeData"')) throw new Error("refusing: the welcome page does not say what happens to tab data");
for (const c of readdirSync(`${OUT}/_locales`)) if (!JSON.parse(readFileSync(`${OUT}/_locales/${c}/messages.json`, "utf8")).welcomeData?.message?.trim()) throw new Error(`refusing: ${c} has no sentence about tab data`);
const zip = `${outDir}/mega-tabs-${m.version}-store.zip`;
rmSync(zip, { force: true });
execFileSync("zip", ["-qr", "-X", zip, "."], { cwd: OUT });
console.log("built", zip);
console.log(JSON.stringify({ permissions: m.permissions, optional_permissions: m.optional_permissions, host_permissions: m.host_permissions, optional_host_permissions: m.optional_host_permissions, content_scripts: m.content_scripts, key: "key" in m }));
