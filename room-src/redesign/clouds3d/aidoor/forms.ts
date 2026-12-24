// aidoor/forms.ts: the door finds a thinking form by id, name, or the question it answers, and fills it
// with the room's own words. Only the generic library lives here (forms-specs/drawn.gen.json + lookup.gen.json, both committed)
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import { checkSpec } from "../src/formdraw";
import { meaningRefused } from "../forms-specs/canon";
import { underTest, roomsDir } from "./roots";

const HERE = import.meta.dir;
const DIR = process.env.MT_FORMS ?? join(HERE, "..", "forms-specs");   // MT_FORMS: a folder with drawn.gen.json and lookup.gen.json
type Row = { id: string; name: string; family: string; aliases: string[]; question_types: string[]; jobs: string[]; description: string };
let cache: { rows: Row[]; specs: Map<string, any> } | null = null;
function lib() {
  if (cache) return cache;
  try { const specs = new Map<string, any>((JSON.parse(readFileSync(join(DIR, "drawn.gen.json"), "utf8")) as any[]).map((s) => [s.id, s]));
    cache = { rows: (JSON.parse(readFileSync(join(DIR, "lookup.gen.json"), "utf8")) as Row[]).filter((r) => specs.has(r.id)), specs }; }
  catch { cache = { rows: [], specs: new Map() }; }
  return cache;
}
// a number per form id (sum of the 11 fit tests, forms-specs/fit.gen.json, numbers only, no words of the user's); a tie in the lookup goes to the higher fit
let fitCache: Record<string, number> | null = null;
const fit = (id: string): number => { if (!fitCache) { try { fitCache = JSON.parse(readFileSync(join(DIR, "fit.gen.json"), "utf8")); } catch { fitCache = {}; } } const v = fitCache![id]; return typeof v === "number" ? v : 0; };
// F3 (pick your forms): what the user picked between two near-equal forms, kept by the Board host (host/picks.js). A picked form never stands below the form
// it was picked over (when both answer the question); forms it never met keep their order, so a pick cannot lift a form past others. No file, no picks,
// the order is the one it always was. The picks folder is resolved exactly as the host does (host/board-host.js picksFor): MT_PICKS = its --picks; else
// the app-data folder when MT_ROOMS is unset or is the default rooms folder; else "<MT_ROOMS>.picks" (the door's MT_ROOMS is the host's --rooms).
const appData = () => process.platform === "darwin" ? join(homedir(), "Library", "Application Support", "Megatabs") : join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "megatabs");
const roomsGuard = () => { if (underTest()) roomsDir(); };   // under test an unset MT_ROOMS throws (roots.ts) instead of picking the user's real app-data folder
const picksDir = () => process.env.MT_PICKS ? resolve(process.env.MT_PICKS) : (roomsGuard(), !process.env.MT_ROOMS) || resolve(process.env.MT_ROOMS) === join(appData(), "rooms") ? join(appData(), "picks") : `${resolve(process.env.MT_ROOMS)}.picks`;
export function readPicks(): { win: string; lose: string }[] {
  try { const d = JSON.parse(readFileSync(join(picksDir(), "picks.json"), "utf8")); return (Array.isArray(d?.picks) ? d.picks : []).filter((p: any) => typeof p?.win === "string" && typeof p?.lose === "string"); } catch { return []; }   // no file: no picks yet
}
export const drawnCount = () => lib().rows.length;
export const drawnNames = () => lib().rows.map((r) => r.name);

const STOP = new Set("a an the of to in on for and or me my you your it is are show give make draw put get what how which with this that them please can could would i want like some one".split(" "));
const stem = (w: string) => w.replace(/(ies)$/, "y").replace(/(es|s)$/, "");
const toks = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w)).map(stem);
// the plain words a person uses for what each question type asks
const QUESTION_WORDS: Record<string, string> = {
  "compare": "compare comparison versus vs options option choose between side", "decide": "decide decision choose pick option should", "prioritize": "prioritize priority rank urgent important first",
  "plan-sequence": "plan sequence steps step order schedule roadmap", "diagnose-cause": "cause why root reason problem diagnose", "predict": "predict forecast future expect",
  "find-gaps": "gap missing gaps lack", "evaluate-risk": "risk threat danger safe", "generate-ideas": "idea brainstorm creative new", "map-landscape": "map landscape market overview",
  "monitor-track": "track monitor progress status", "understand": "understand explain how", "learn-remember": "learn remember memorize study", "persuade-communicate": "persuade communicate pitch tell story",
};
// spoken shortcuts to a shape: "a race" is who is ahead on one measure
const SYN: Record<string, string> = { race: "bar", ranking: "bar", leaderboard: "bar", steps: "flow step sequence", loop: "cycle feedback loop", growth: "curve growth adoption", pros: "pro con cost benefit", cons: "pro con cost benefit" };
// the everyday asks whose best form is not a matter of scoring (checked first, only when that form is drawn)
const PHRASES: [RegExp, string][] = [[/\b(race|leaderboard|who is ahead|ranking)\b/, "bar-chart"], [/\bcompar(e|ing|ison)\b|\bside by side\b|\btwo options\b/, "comparison-chart"], [/\bpros? (and|&|vs) cons?\b|\bpros cons\b/, "pros-and-cons-table"],
  [/\btimeline\b|\bwhat happened when\b/, "timeline"], [/\burgent\b.*\bimportant\b/, "eisenhower-matrix"], [/\b(5|five) whys\b|\broot cause\b/, "five-whys"]];
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export type Found = { id: string; name: string; spec: any; via: "id" | "name" | "question"; also: { id: string; name: string }[] };
/** id → exact name or alias → the question: words scored against name, aliases, the question types, jobs and the description. Null when nothing answers. */
export function findForm(q: string): Found | null {
  const { rows, specs } = lib(), n = norm(q); if (n.length < 2) return null;
  const done = (r: Row, via: Found["via"], also: Row[] = []): Found => ({ id: r.id, name: r.name, spec: structuredClone(specs.get(r.id)), via, also: also.map((x) => ({ id: x.id, name: x.name })) });
  const byId = rows.find((r) => r.id === n.replace(/ /g, "-") || r.id === q.trim()); if (byId) return done(byId, "id");
  const byName = rows.find((r) => norm(r.name) === n || r.aliases.some((a) => norm(a) === n)); if (byName) return done(byName, "name");
  const ph = PHRASES.find(([re, id]) => re.test(n) && rows.some((r) => r.id === id)); if (ph) return done(rows.find((r) => r.id === ph[1])!, "question", rankedFor(q).filter((r) => r.id !== ph[1]).slice(0, 3));
  const ranked0 = rankedFor(q); return ranked0.length ? done(ranked0[0], "question", ranked0.slice(1, 4)) : null;
}
/** The ids the lookup ranks for a question, best first (the probes read this; findForm uses the first). */
export const rankIds = (q: string): string[] => rankedFor(q).map((r) => r.id);
function rankedFor(q: string): Row[] {
  const { rows } = lib();
  const want = new Set(toks(q).flatMap((w) => [w, ...(SYN[w] ? toks(SYN[w]) : [])]));
  if (!want.size) return [];
  const score = (r: Row) => { let strong = 0, weak = 0; const hit = (words: string[], wt: number, isStrong: boolean) => { for (const w of new Set(words)) if (want.has(w)) { if (isStrong) strong += wt; else weak += wt; } };
    const nm = toks(r.name); hit(nm, 4, true); hit(r.aliases.flatMap(toks), 3, true); hit(r.question_types.flatMap((t) => toks(QUESTION_WORDS[t] ?? t)), 2, true); hit(r.jobs.flatMap(toks), 1, false); hit(toks(r.description), 1, false);
    return { strong, s: strong + weak - 0.6 * nm.filter((w) => !want.has(w)).length }; };   // a long name that is mostly other words ranks under the plain one
  const picks = readPicks();
  const ranked = rows.map((r) => ({ r, ...score(r) })).filter((x) => x.strong >= 4).sort((a, b) => b.s - a.s || fit(b.r.id) - fit(a.r.id) || a.r.id.localeCompare(b.r.id));
  const out = ranked.map((x) => x.r);
  // a picked form stands above the one it was picked over, and nothing else moves: the winner goes up to just before the loser, oldest pick first
  for (const { win, lose } of picks) { const w = out.findIndex((r) => r.id === win), l = out.findIndex((r) => r.id === lose); if (w > l && l >= 0) out.splice(l, 0, ...out.splice(w, 1)); }
  return out;
}

/** The room's own words: what its notes and things say, plus the words of the ask. A fill may use only these (and numbers). */
export function roomVocab(nodes: any[], askWords: string): Set<string> {
  const v = new Set(toks(askWords));
  for (const n of nodes) for (const t of [n?.x3d?.body, n?.text, n?.x3d?.preview, n?.x3d?.text, n?.title, n?.label, n?.file]) if (typeof t === "string") for (const w of toks(t)) v.add(w);
  return v;
}
const leaves = (x: unknown, out: string[] = []): string[] => { if (typeof x === "string") out.push(x); else if (Array.isArray(x)) x.forEach((y) => leaves(y, out)); else if (x && typeof x === "object") Object.entries(x).forEach(([k, y]) => { if (k !== "st" && k !== "sts") leaves(y, out); }); return out; };   // st / sts are state names (ok, fail ...), not the room's words
const merge = (base: any, over: any): any => (over && typeof over === "object" && !Array.isArray(over) && base && typeof base === "object" && !Array.isArray(base)) ? Object.fromEntries([...new Set([...Object.keys(base), ...Object.keys(over)])].map((k) => [k, k in over ? merge(base[k], over[k]) : base[k]])) : over;
/** The library spec with `fill` laid over it (fields replaced, arrays whole), every word of the fill taken from the room, the result checked by checkSpec. Dies with a plain line. */
export function fillSpec(spec: any, fill: unknown, vocab: Set<string>): any {
  if (!fill || typeof fill !== "object" || Array.isArray(fill)) throw new Error("fill is an object of the form's own fields, for example {\"cells\":[[\"..\",\"..\"],[\"..\",\"..\"]]}");
  const bad = (f: any) => { for (const k of ["id", "kind"]) if (k in f && f[k] !== spec[k]) throw new Error(`fill may not change the form's ${k}`); };
  bad(fill);
  const foreign = [...new Set(leaves(fill).flatMap(toks).filter((w) => !/^\d/.test(w) && !vocab.has(w)))];
  if (foreign.length) throw new Error(`refused: a fill carries only the room's own words (its notes and the user's ask); not in this room: ${foreign.slice(0, 8).join(", ")}`);
  const out = { ...merge(spec, fill), from: "this room" };
  const m = meaningRefused(out); if (m) throw new Error(m);
  const e = checkSpec(out); if (e.length) throw new Error(`the filled form does not check: ${e.slice(0, 3).join("; ")}`);
  return out;
}
