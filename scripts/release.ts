// Release steps for Mega Tabs. One file, used by the workflows.
//
//   bun scripts/release.ts prepare (--version X.Y.Z | --bump patch|minor|major) --notes-file f   only in the maintainers' working repository: bump manifest + kwin metadata, write CHANGELOG.md
//   bun scripts/release.ts check                       manifest, kwin metadata and CHANGELOG.md agree; prints the version (exit 1 if not a release)
//   bun scripts/release.ts notes                       prints the CHANGELOG.md section of the manifest version
//   bun scripts/release.ts stage --out <dir>           copies the checkout to <dir> and adds the export marker
//   bun scripts/release.ts publish --zip <file> [--dry-run]   uploads the zip to the Chrome Web Store and submits it for review
//
// Chrome Web Store API v2: https://developer.chrome.com/docs/webstore/using-api and the reference pages
// .../api/reference/rest/v2/media/upload, .../publishers.items/{publish,fetchStatus}, .../UploadState.
// UploadState is SUCCEEDED | IN_PROGRESS | FAILED | NOT_FOUND (NOT_FOUND only as lastAsyncUploadState). Upload: send the zip as the body to
// the /upload/ URI, no uploadType parameter.
//   token    POST https://oauth2.googleapis.com/token   (grant_type=refresh_token, scope https://www.googleapis.com/auth/chromewebstore)
//   upload   POST https://chromewebstore.googleapis.com/upload/v2/publishers/{publisher}/items/{item}:upload   body = the zip
//   status   GET  https://chromewebstore.googleapis.com/v2/publishers/{publisher}/items/{item}:fetchStatus
//   publish  POST https://chromewebstore.googleapis.com/v2/publishers/{publisher}/items/{item}:publish
// --dry-run reads no secret and makes no network call: it prints each request it would send, secrets redacted.
import { fileURLToPath } from "node:url";
import { readFileSync, writeFileSync, existsSync, cpSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve, dirname } from "node:path";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST = `${ROOT}/extension/manifest.json`;
const KWIN = `${ROOT}/kwin/metadata.json`;
const CHANGELOG = `${ROOT}/CHANGELOG.md`;
const ITEM_ID_DEFAULT = "ffljdmgilkkgcbkddldnokfbjibkaefh"; // the listing's id; public, not a secret (override with CWS_ITEM_ID)
const MARK = ".megatabs-public-export";
const VERSION_RE = /^\d+\.\d+\.\d+$/;

const [cmd, ...rest] = process.argv.slice(2);
const flag = (n: string) => { const i = rest.indexOf(`--${n}`); return i < 0 ? undefined : rest[i + 1]; };
const has = (n: string) => rest.includes(`--${n}`);
const die = (m: string): never => { console.error(`release: ${m}`); process.exit(1); };

const manifestVersion = () => (readFileSync(MANIFEST, "utf8").match(/"version":\s*"([^"]+)"/) || [])[1] || die("no version in manifest.json");
const kwinVersion = () => (readFileSync(KWIN, "utf8").match(/"Version":\s*"([^"]+)"/) || [])[1];
const cmp = (a: string, b: string) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1; return 0; };
const sectionOf = (version: string) => {
  if (!existsSync(CHANGELOG)) return "";
  const t = readFileSync(CHANGELOG, "utf8");
  const m = t.match(new RegExp(`^## \\[${version.replace(/\./g, "\\.")}\\][^\\n]*\\n([\\s\\S]*?)(?=^## \\[|(?![\\s\\S]))`, "m"));
  return m ? m[1].trim() : "";
};

function bumpFile(file: string, key: string, from: string, to: string) {
  const t = readFileSync(file, "utf8");
  const re = new RegExp(`("${key}":\\s*")${from.replace(/\./g, "\\.")}(")`);
  if (!re.test(t)) die(`${file}: "${key}" is not ${from}`);
  writeFileSync(file, t.replace(re, `$1${to}$2`));
}

// The phrases that release notes must not hold, read from scripts/leak-scan.sh (LEAK_P). It is in the maintainers' working repository, where prepare runs.
function leakRegex() {
  const f = `${ROOT}/scripts/leak-scan.sh`;
  if (!existsSync(f)) die("prepare runs in the maintainers' working repository (scripts/leak-scan.sh is missing here, so the notes cannot be checked)");
  const m = readFileSync(f, "utf8").match(/^LEAK_P='([^']+)'/m) || die("LEAK_P not found in scripts/leak-scan.sh");
  return new RegExp(m![1], "i");
}

function prepare() {
  const cur = manifestVersion();
  let next = flag("version");
  const bump = flag("bump");
  if (!next) {
    if (!bump) die("prepare needs --version X.Y.Z or --bump patch|minor|major");
    const [a, b, c] = cur.split(".").map(Number);
    next = bump === "major" ? `${a + 1}.0.0` : bump === "minor" ? `${a}.${b + 1}.0` : bump === "patch" ? `${a}.${b}.${c + 1}` : die(`unknown bump ${bump}`);
  }
  if (!VERSION_RE.test(next)) die(`version ${next} is not X.Y.Z`);
  if (cmp(next, cur) <= 0) die(`version ${next} is not above the manifest's ${cur}`);
  if (kwinVersion() !== cur) die(`kwin/metadata.json is at ${kwinVersion()}, manifest at ${cur}: fix that first`);
  const notesFile = flag("notes-file") || die("prepare needs --notes-file <file>: write the public release notes by hand, commit subjects never go into CHANGELOG.md");
  const notes = readFileSync(resolve(notesFile), "utf8").trim() || die("the notes file is empty");
  const hit = notes.match(leakRegex());
  if (hit) die(`refusing: the notes contain "${hit[0]}", a phrase the release check refuses`);
  bumpFile(MANIFEST, "version", cur, next);
  bumpFile(KWIN, "Version", cur, next);
  const head = `# Changelog\n\nAll notable changes to Mega Tabs. Written by scripts/release.ts when a release is prepared.\n`;
  const old = existsSync(CHANGELOG) ? readFileSync(CHANGELOG, "utf8") : head;
  const i = old.search(/^## \[/m);
  const before = i < 0 ? old : old.slice(0, i);
  const after = i < 0 ? "" : old.slice(i);
  const entry = `## [${next}] - ${new Date().toISOString().slice(0, 10)}\n\n${notes}\n\n`;
  writeFileSync(CHANGELOG, `${before.trimEnd()}\n\n${entry}${after}`.replace(/\n+$/, "\n"));
  console.log(`prepared ${cur} -> ${next}: extension/manifest.json, kwin/metadata.json, CHANGELOG.md`);
}

function check() {
  const v = manifestVersion();
  if (kwinVersion() !== v) die(`kwin/metadata.json is ${kwinVersion()}, manifest is ${v}`);
  if (!VERSION_RE.test(v)) die(`manifest version ${v} is not X.Y.Z`);
  if (!sectionOf(v)) { console.error(`release: CHANGELOG.md has no section for ${v}: this is a plain version bump, not a release`); process.exit(1); }
  console.log(v);
}

function stage() {
  const out = flag("out") ? resolve(flag("out")!) : die("stage needs --out <dir>");
  // Refuse a checkout that holds the working files of the maintainers.
  for (const p of ["scripts/export-public.sh", "scripts/leak-scan.sh", "store"]) if (existsSync(`${ROOT}/${p}`)) die(`refusing: ${p} is in the checkout, so this is not a copy to release from`);
  if (/"key"\s*:/.test(readFileSync(MANIFEST, "utf8"))) die("refusing: manifest.json carries a key");
  if (out === ROOT || out.startsWith(ROOT + "/")) die("refusing: out is inside the checkout");
  if (existsSync(out) && readdirSync(out).length) die("refusing: out is not empty");
  mkdirSync(out, { recursive: true });
  cpSync(ROOT, out, { recursive: true, filter: (s) => !/(^|\/)(\.git|node_modules)$/.test(s) });
  writeFileSync(`${out}/${MARK}`, ""); // the marker export-public.sh keeps out of git; store-build.ts still runs every one of its own checks
  console.log(`staged the export at ${out}`);
}

const REDACT = (n: string) => `***REDACTED(${n})***`;
async function publish() {
  const zip = flag("zip") ? resolve(flag("zip")!) : die("publish needs --zip <file>");
  if (!existsSync(zip)) die(`no such zip: ${zip}`);
  const DRY = has("dry-run");
  const sec = (n: string): string => (DRY ? REDACT(n) : process.env[n] || die(`secret ${n} is not set`));
  const publisher = sec("CWS_PUBLISHER_ID");
  const item = process.env.CWS_ITEM_ID || ITEM_ID_DEFAULT;
  const base = `publishers/${publisher}/items/${item}`;
  const zipInfo = `<zip ${zip.split("/").pop()}, ${statSync(zip).size} bytes, sha256 ${createHash("sha256").update(readFileSync(zip)).digest("hex").slice(0, 16)}...>`;
  const call = async (method: string, url: string, headers: Record<string, string>, body?: string | Uint8Array, shown?: string): Promise<Response> => {
    if (DRY) {
      console.log(`WOULD SEND ${method} ${url}`);
      for (const [k, v] of Object.entries(headers)) console.log(`  ${k}: ${v}`);
      if (shown ?? body) console.log(`  body: ${shown ?? body}`);
      // canned answers shaped like the documented v2 responses, so the code below parses them exactly as it parses real ones
      const canned = url.includes("oauth2") ? { access_token: "dry-run" } : url.endsWith(":upload") ? { uploadState: "IN_PROGRESS" } : url.endsWith(":fetchStatus") ? { lastAsyncUploadState: "SUCCEEDED" } : { state: "dry-run" };
      return new Response(JSON.stringify(canned), { status: 200 });
    }
    return fetch(url, { method, headers, body });
  };
  const form = (o: Record<string, string>) => Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
  // 1. access token from the refresh token
  const tr = await call("POST", "https://oauth2.googleapis.com/token", { "content-type": "application/x-www-form-urlencoded" },
    form({ client_id: sec("CWS_CLIENT_ID"), client_secret: sec("CWS_CLIENT_SECRET"), refresh_token: sec("CWS_REFRESH_TOKEN"), grant_type: "refresh_token" }),
    DRY ? `client_id=${REDACT("CWS_CLIENT_ID")}&client_secret=${REDACT("CWS_CLIENT_SECRET")}&refresh_token=${REDACT("CWS_REFRESH_TOKEN")}&grant_type=refresh_token` : undefined);
  if (!tr.ok) die(`token request failed: HTTP ${tr.status}`);
  const token: string = ((await tr.json()) as any).access_token || die("no access_token in the token response");
  if (!DRY) console.log(`::add-mask::${token}`);
  const auth = { authorization: `Bearer ${DRY ? REDACT("access_token from the previous response") : token}` };
  // 2. upload the zip
  const up = await call("POST", `https://chromewebstore.googleapis.com/upload/v2/${base}:upload`, auth, DRY ? undefined : readFileSync(zip), zipInfo);
  if (!up.ok) die(`upload failed: HTTP ${up.status} ${DRY ? "" : await up.text()}`);
  let state: string = ((await up.json()) as any).uploadState;
  // 3. wait while the Store processes it
  for (let i = 0; state === "IN_PROGRESS" && i < 20; i++) { // polls every 5 s, up to 20 times (no wait in a dry run)
    if (!DRY) await new Promise((r) => setTimeout(r, 5000));
    const j: any = await (await call("GET", `https://chromewebstore.googleapis.com/v2/${base}:fetchStatus`, auth)).json();
    state = j.lastAsyncUploadState || state;
  }
  if (state !== "SUCCEEDED") die(`upload state is ${state}, not SUCCEEDED`);
  // 4. submit for review (DEFAULT_PUBLISH: goes live by itself once the review passes)
  const pb = await call("POST", `https://chromewebstore.googleapis.com/v2/${base}:publish`, { ...auth, "content-type": "application/json" }, JSON.stringify({ publishType: "DEFAULT_PUBLISH" }));
  if (!pb.ok) die(`publish failed: HTTP ${pb.status} ${DRY ? "" : await pb.text()}`);
  console.log(DRY ? "dry run done: nothing was sent" : `submitted: ${JSON.stringify(await pb.json())}`);
}

switch (cmd) {
  case "prepare": prepare(); break;
  case "check": check(); break;
  case "notes": { const s = sectionOf(manifestVersion()); if (!s) die("no changelog section"); console.log(s); break; }
  case "stage": stage(); break;
  case "publish": await publish(); break;
  default: die("usage: release.ts prepare|check|notes|stage|publish");
}
