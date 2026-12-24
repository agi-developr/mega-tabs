// F3 (pick your forms, serves): builds the pairs the user taps between, and reports where the user's picks stand.
//   bun aidoor/picks.ts pairs [--dir <picks folder>] [--max N]   writes <dir>/pairs.json from forms-specs (drawn + lookup + fit)
//   bun aidoor/picks.ts status [--dir <picks folder>]            counts, and the forms the user's picks put first
// A pair is two drawn forms that answer a common question (they share a question type or a job in lookup.gen.json, so the lookup can return both)
// and whose fit numbers (forms-specs/fit.gen.json) are within 2 of each other, so the user's tap decides between near-ties.
// The pairs file holds names and drawn specs only: no fit number, no word of the user's. It lives in the picks folder (default: MT_PICKS, else the
// app-data folder the Board host reads: host/picks.js), never in the extension and never in the repo. Pairs are ordered best fit first, so the
// forms the lookup returns most are decided first. The page (extension/picks.html, flag picks.json { on: true }) shows one pair at a time.
import { mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { underTest } from "./roots";
const picksUnset = (): never => { throw new Error("MT_PICKS is not set under test: the picks folder would fall back to the real app-data folder. Point MT_PICKS at a temp folder first."); };

const HERE = import.meta.dir;
const FORMS = process.env.MT_FORMS ?? join(HERE, "..", "forms-specs");
// Under test (NODE_ENV=test, or MT_TEST=1 from a node test) an unset MT_PICKS throws instead of falling back to the user's real app-data picks folder (same guard as roots.ts).
export const picksDir = (override?: string) => override ?? process.env.MT_PICKS ?? (underTest() ? picksUnset() : process.platform === "darwin" ? join(homedir(), "Library", "Application Support", "Megatabs", "picks") : join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "megatabs", "picks"));

type Pair = [string, string];
/** Greedy near-tie pairing: sorted by fit (best first), each unused form takes the unused form within `gap` fit points that shares a question type or job with it:
 *  the closest fit first, then a different drawing kind, then the most shared tags. A form that shares nothing within the gap is left unpaired. */
export function makePairs(forms: { id: string; kind: string; tags?: string[] }[], fit: Record<string, number>, gap = 2, window = 60): Pair[] {
  const f = (id: string) => (typeof fit[id] === "number" ? fit[id] : 0);
  const sorted = [...forms].sort((a, b) => f(b.id) - f(a.id) || a.id.localeCompare(b.id));
  const used = new Set<string>(), pairs: Pair[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i]; if (used.has(a.id)) continue;
    const shared = (x: { tags?: string[] }) => (x.tags ?? []).filter((t) => (a.tags ?? []).includes(t)).length;
    const near = sorted.slice(i + 1, i + 1 + window).filter((b) => !used.has(b.id) && f(a.id) - f(b.id) <= gap && shared(b) > 0);
    const b = [...near].sort((x, y) => (f(a.id) - f(x.id)) - (f(a.id) - f(y.id)) || Number(y.kind !== a.kind) - Number(x.kind !== a.kind) || shared(y) - shared(x))[0]; if (!b) continue;
    used.add(a.id); used.add(b.id); pairs.push([a.id, b.id]);
  }
  return pairs;
}

export function writePairs(dir: string, max = 400): { pairs: number; forms: number; file: string } {
  const drawn = JSON.parse(readFileSync(join(FORMS, "drawn.gen.json"), "utf8")) as { id: string; kind: string }[];
  const rows = JSON.parse(readFileSync(join(FORMS, "lookup.gen.json"), "utf8")) as { id: string; name: string; question_types?: string[]; jobs?: string[] }[];
  const names = new Map(rows.map((r) => [r.id, r.name])), tags = new Map(rows.map((r) => [r.id, [...(r.question_types ?? []).map((t) => "q:" + t), ...(r.jobs ?? []).map((j) => "j:" + j)]]));
  let fit: Record<string, number> = {}; try { fit = JSON.parse(readFileSync(join(FORMS, "fit.gen.json"), "utf8")); } catch { /* ties sort by id */ }
  const pairs = makePairs(drawn.map((s) => ({ ...s, tags: tags.get(s.id) ?? [] })), fit).slice(0, max);
  const byId = new Map(drawn.map((s) => [s.id, s]));
  const used = new Set(pairs.flat());
  const doc = { v: 1, pairs, forms: Object.fromEntries([...used].map((id) => [id, { name: names.get(id) ?? id, spec: byId.get(id) }])) };
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "pairs.json"), tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(doc) + "\n", { mode: 0o600 }); renameSync(tmp, file);
  return { pairs: pairs.length, forms: used.size, file };
}

if (import.meta.main) {
  const args = process.argv.slice(2), cmd = args[0], opt = (n: string) => { const i = args.indexOf(n); return i > 0 ? args[i + 1] : undefined; };
  const dir = picksDir(opt("--dir"));
  if (cmd === "pairs") { const r = writePairs(dir, opt("--max") ? Number(opt("--max")) : 400); console.log(`${r.pairs} pairs of ${r.forms} forms -> ${r.file}`); }
  else if (cmd === "status") {
    let doc: any = {}; try { doc = JSON.parse(readFileSync(join(dir, "picks.json"), "utf8")); } catch { /* none yet */ }
    const net = new Map<string, number>(); for (const p of doc.picks ?? []) { net.set(p.win, (net.get(p.win) ?? 0) + 1); net.set(p.lose, (net.get(p.lose) ?? 0) - 1); }
    console.log(`${(doc.picks ?? []).length} picks, ${(doc.skips ?? []).length} skipped; first: ${[...net].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id, n]) => `${id} (${n})`).join(", ") || "none"}`);
  } else { console.error("usage: bun aidoor/picks.ts pairs|status [--dir <folder>] [--max N]"); process.exit(2); }
}
