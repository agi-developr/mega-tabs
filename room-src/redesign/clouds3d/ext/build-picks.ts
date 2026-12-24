// builds the pick-your-forms page code: extension/picks/app.js (committed, like extension/bubble/app.js).
//   bun ext/build-picks.ts            (from proto/redesign/clouds3d)
// The bundle holds the drawing code (src/formdraw.ts) and the page; never a form, a fit number or a word of the user's (they come from the helper at run
// time). Its first line stamps the hash of its sources (picks-entry.ts, src/formdraw.ts, this file); test/picks.test.js refuses a stale bundle.
import { mkdir, rm, rename } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
const ROOT = join(import.meta.dir, ".."), OUT = join(ROOT, "..", "..", "..", "extension", "picks"), NEXT = OUT + ".next";
const SOURCES = [join(ROOT, "ext", "picks-entry.ts"), join(ROOT, "src", "formdraw.ts"), join(ROOT, "ext", "build-picks.ts")];
export const picksHash = () => { const h = createHash("sha256"); for (const f of SOURCES) h.update(f.slice(ROOT.length) + "\0" + readFileSync(f) + "\0"); return h.digest("hex"); };
if (import.meta.main && process.argv.includes("--check")) {   // exit 0 when the committed bundle carries the current source hash
  const head = readFileSync(join(OUT, "app.js"), "utf8").slice(0, 120);
  if (!head.startsWith(`/* megatabs-picks-src:${picksHash()} */`)) { console.error("the pick-your-forms bundle is stale or missing: cd proto/redesign/clouds3d && bun ext/build-picks.ts"); process.exit(1); }
  console.log("picks bundle is current");
} else if (import.meta.main) {
  const hash = picksHash();
  await rm(NEXT, { recursive: true, force: true }); await mkdir(NEXT, { recursive: true });
  const r = await Bun.build({ entrypoints: [SOURCES[0]], outdir: NEXT, naming: "app.js", target: "browser", format: "iife", minify: true, banner: `/* megatabs-picks-src:${hash} */` });
  if (!r.success) { for (const l of r.logs) console.error(l); await rm(NEXT, { recursive: true, force: true }); process.exit(1); }
  await rm(OUT, { recursive: true, force: true }); await rename(NEXT, OUT);
  console.log(`extension/picks/app.js ${Math.round((await Bun.file(join(OUT, "app.js")).arrayBuffer()).byteLength / 1024)} KB, source ${hash.slice(0, 12)}`);
}
