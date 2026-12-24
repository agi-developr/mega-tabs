// F3 probe: the user's taps between two near-equal forms are stored on the user's machine and change the lookup's ranking.
//   bun aidoor/probe-picks.ts       exit 0 when every check passes; no browser, no network, scratch folders only (MT_FORMS, MT_PICKS, the host's rooms)
// Six forms with the same words and fit 31..36 make three near-tie pairs; dd1 (fit 40) meets no one, zz1 (fit 31) shares no question type with anyone.
// The probe picks the LOWER-fit form of each pair through the real Board host (ops picksnext, picksput), then reads the lookup (aidoor/forms.ts):
// before, the higher fit leads; after, each picked form stands above its partner, and no form moved past one it never met.
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { PassThrough } from "node:stream";
const scratch = mkdtempSync(join(tmpdir(), "f3-picks-")), formsDir = join(scratch, "forms"), picksDir = join(scratch, "picks");
process.env.MT_FORMS = formsDir; process.env.MT_PICKS = picksDir;
const fails: string[] = []; const need = (n: string, ok: boolean, d?: unknown) => { console.log(ok ? "PASS" : "FAIL", n, ok ? "" : JSON.stringify(d)?.slice(0, 300)); if (!ok) fails.push(n); };
const ids = ["aa1", "aa2", "bb1", "bb2", "cc1", "cc2", "dd1", "zz1"], fit: Record<string, number> = { aa1: 31, aa2: 32, bb1: 33, bb2: 34, cc1: 35, cc2: 36, dd1: 40, zz1: 31 };
const { mkdirSync } = await import("node:fs"); mkdirSync(formsDir, { recursive: true });
writeFileSync(join(formsDir, "lookup.gen.json"), JSON.stringify(ids.map((id) => ({ id, name: "Alpha " + id, family: "t", aliases: [], question_types: [id === "zz1" ? "predict" : "compare"], jobs: [], description: "same words" }))));
writeFileSync(join(formsDir, "drawn.gen.json"), JSON.stringify(ids.map((id, i) => ({ id, kind: i % 2 ? "flow" : "funnel", ...(i % 2 ? { steps: ["A", "B"] } : { stages: ["A", "B"] }) }))));
writeFileSync(join(formsDir, "fit.gen.json"), JSON.stringify(fit));
const Q = "which option is best to compare";
const { rankIds } = await import("./forms");
const { writePairs } = await import("./picks");
const before = rankIds(Q);
need("before any pick the higher fit leads (dd1, cc2, cc1, bb2, bb1, aa2, aa1)", before.join() === "dd1,cc2,cc1,bb2,bb1,aa2,aa1", before);

const w = writePairs(picksDir); need("pairs are written to the picks folder: three near-tie pairs, none with dd1 (no near fit) or zz1 (shares no question type)", w.pairs === 3 && !JSON.parse(readFileSync(join(picksDir, "pairs.json"), "utf8")).pairs.flat().some((i: string) => i === "dd1" || i === "zz1") && existsSync(join(picksDir, "pairs.json")), w);
const pairs = JSON.parse(readFileSync(join(picksDir, "pairs.json"), "utf8"));
need("every pair is within 2 fit points", pairs.pairs.every(([a, b]: string[]) => Math.abs(fit[a] - fit[b]) <= 2), pairs.pairs);
need("the pairs file holds no fit number", !/"fit"|fit\.gen/.test(JSON.stringify(pairs)), Object.keys(pairs));

// the real host, over its own wire: one frame = 4-byte length + JSON
const require = createRequire(import.meta.url);
const host = require("../../../../host/board-host.js");
const out = new PassThrough(), frames: any[] = []; let buf = Buffer.alloc(0);
out.on("data", (d: Buffer) => { buf = Buffer.concat([buf, d]); for (;;) { if (buf.length < 4) return; const len = require("node:os").endianness() === "LE" ? buf.readUInt32LE(0) : buf.readUInt32BE(0); if (buf.length < 4 + len) return; frames.push(JSON.parse(buf.subarray(4, 4 + len).toString())); buf = buf.subarray(4 + len); } });
const h = host.start({ root: join(scratch, "spaces"), rooms: join(scratch, "rooms"), picks: picksDir, stdin: new PassThrough(), stdout: out, exit: () => {} });
let seq = 0; const call = async (m: object) => { const id = ++seq; h.handle({ id, ...m }); for (let i = 0; i < 50 && !frames.some((f) => f.id === id); i++) await new Promise((r) => setTimeout(r, 5)); return frames.find((f) => f.id === id); };

const picked: { win: string; lose: string }[] = [];
for (let k = 0; k < 3; k++) {
  const n = await call({ type: "picksnext" }); if (!n.pair) break;
  const [a, b] = [n.pair.a, n.pair.b], win = fit[a.id] < fit[b.id] ? a.id : b.id, lose = win === a.id ? b.id : a.id;
  if (k === 0) need("the host serves a pair with both drawn specs", !!a.spec?.kind && !!b.spec?.kind && n.left === 3, n);
  const r = await call({ type: "picksput", a: a.id, b: b.id, win }); need(`pick ${k + 1} stored (${win} over ${lose})`, r.ok === true && r.picked === k + 1, r); picked.push({ win, lose });
}
need("three picks stored", picked.length === 3);
const disk = JSON.parse(readFileSync(join(picksDir, "picks.json"), "utf8"));
need("picks.json on disk holds the three picks, in the picks folder only", disk.picks.length === 3 && disk.picks.every((p: any, i: number) => p.win === picked[i].win && p.lose === picked[i].lose), disk);
need("no pair left after three answers", (await call({ type: "picksnext" })).pair === null);
need("a pair not in pairs.json is refused", (await call({ type: "picksput", a: "aa1", b: "cc2", win: "aa1" })).error === "no-pair");
need("answering a pair twice does not store it twice", (await call({ type: "picksput", a: picked[0].win, b: picked[0].lose, win: picked[0].lose })).picked === 3);

const after = rankIds(Q);
need("the ranking changed", after.join() !== before.join(), { before, after });
need("each picked form now ranks above the form it was picked over", picked.every((p) => after.indexOf(p.win) < after.indexOf(p.lose)), { after, picked });
// the one a pick must not do: lift a form past forms it never met. aa1 (31) beat aa2 (32) and nothing else; cc2 (36) and dd1 (40) outranked it and still do.
need("a winner stays below every unmet form that outranked it (aa1 below dd1 and cc2; bb1 below dd1 and cc2)", ["aa1", "bb1"].every((w) => ["dd1", "cc2"].every((u) => after.indexOf(w) > after.indexOf(u))), after);
need("forms no pick touched keep their order (dd1 first)", after[0] === "dd1", after);
need("an unpicked lookup (no picks file) is unchanged", (() => { process.env.MT_PICKS = join(scratch, "nowhere"); const r = rankIds(Q); process.env.MT_PICKS = picksDir; return r.join() === before.join(); })());
console.log(`before ${before.join(" ")}\nafter  ${after.join(" ")}`);
console.log(fails.length ? `\n${fails.length} FAILED` : "\nall passed"); process.exit(fails.length ? 1 : 0);
