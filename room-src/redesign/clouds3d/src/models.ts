// model blocks. A model KIND is
// ours, typed code in this file; the AI (or the user) only fills the plain numbers in `p`. No eval, no fetched code, nothing from the network:
// Manifest V3 forbids running fetched or AI-written code in an extension, so a model is data (kind + numbers) over code that ships in the bundle.
// Three kinds so far: "market" and "projectile" (range
// vs angle and speed) and "muon" (days until a sensor under rock sees a hollow: the built-in calculator, src/muoncalc.ts). A spec { kind: "model", model, p, live? } is a drawing: formdraw paints it (the still model, prototype A); with the
// models switch on, `live: true` opens with sliders that recompute the numbers and the drawing.
export type Field = { k: string; label: string; unit: string; min: number; max: number; step: number; def: number; slider: boolean };
export type Line = { l: string; v: string };
export type Result = { headline: string; sub: string; lines: Line[]; scene?: { depth: number; size: number; note?: string }; bars?: { l: string; v: number; mark?: boolean }[]; path?: [number, number][]; ref?: [number, number][]; range?: number; peak?: number };
export type ModelKind = "market" | "projectile" | "muon";
export const MODEL_KINDS: ModelKind[] = ["market", "projectile", "muon"];
export const MAX_PARAMS = 6;   // bounded size: at most 6 numbers in one model spec

import { muonCalc } from "./muoncalc";
const G = 9.81;
export const money = (usd: number) => usd >= 1e8 ? `$${(usd / 1e9).toFixed(2)}B` : usd >= 1e6 ? `$${(usd / 1e6).toFixed(0)}M` : `$${Math.round(usd).toLocaleString("en-US")}`;
const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

type Def = { title: string; from: string; fields: Field[]; compute: (p: Record<string, number>) => Result };
export const MODELS: Record<ModelKind, Def> = {
  market: {
    title: "Subscriptions sold in a year", from: "example numbers",
    fields: [
      { k: "offices", label: "Offices", unit: "", min: 1000, max: 200000, step: 1000, def: 120000, slider: false },
      { k: "price", label: "Price per office", unit: "dollars a month", min: 50, max: 800, step: 10, def: 100, slider: true },
      { k: "share", label: "Offices paying", unit: "%", min: 0, max: 100, step: 1, def: 100, slider: true },   // 100 = the ceiling
    ],
    compute(p) {
      const yearly = p.offices * p.price * 12 * (p.share / 100), atLow = p.offices * 100 * 12, atHigh = p.offices * 200 * 12;
      return {
        headline: `${money(yearly)} a year`,
        sub: `${Math.round(p.offices).toLocaleString("en-US")} offices × $${Math.round(p.price)} a month × ${Math.round(p.share)}% paying`,
        lines: [{ l: "Per year", v: money(yearly) }, { l: "Per month", v: money(yearly / 12) }, { l: "Paying offices", v: Math.round(p.offices * p.share / 100).toLocaleString("en-US") }],
        bars: [{ l: "This setting", v: yearly, mark: true }, { l: "Ceiling at $100 a month", v: atLow }, { l: "Ceiling at $200 a month", v: atHigh }],
      };
    },
  },
  projectile: {
    title: "Projectile: range and height", from: "physics, no drag",
    fields: [
      { k: "speed", label: "Launch speed", unit: "m/s", min: 1, max: 100, step: 1, def: 30, slider: true },
      { k: "angle", label: "Launch angle", unit: "degrees", min: 5, max: 85, step: 1, def: 45, slider: true },
    ],
    compute(p) {
      const a = p.angle * Math.PI / 180, vx = p.speed * Math.cos(a), vy = p.speed * Math.sin(a), T = 2 * vy / G, range = vx * T, peak = vy * vy / (2 * G);
      const trace = (ang: number): [number, number][] => { const aa = ang * Math.PI / 180, x = p.speed * Math.cos(aa), y = p.speed * Math.sin(aa), t = 2 * y / G;
        return Array.from({ length: 41 }, (_, i) => { const s = t * i / 40; return [x * s, y * s - 0.5 * G * s * s] as [number, number]; }); };
      return {
        headline: `${round(range)} m`,
        sub: `launched at ${Math.round(p.speed)} m/s, ${Math.round(p.angle)} degrees`,
        lines: [{ l: "Range", v: `${round(range)} m` }, { l: "Peak height", v: `${round(peak)} m` }, { l: "Time in air", v: `${round(T)} s` }],
        path: trace(p.angle), ref: trace(45), range, peak,
      };
    },
  },
  muon: {
    title: "Muon sensor and a hollow", from: "built-in calculator",
    // Two sliders; every other input of the calculator stays at the page's own default (rock 2.65 g/cm3, a void, its centre 150 m above the sensor, 1 m2, 90 %,
    // straight up, a 4 degree window). The ranges never reach an input the calculator refuses: the hollow must lie wholly between sensor and surface, so
    // depth above 150 + size/2 is needed, and the smallest depth (250) with the largest hollow (100 m, radius 50) leaves 50 m to spare.
    fields: [
      { k: "depth_m", label: "Depth of the sensor", unit: "m", min: 250, max: 1000, step: 10, def: 500, slider: true },
      { k: "target_size_m", label: "Size of the hollow", unit: "m across", min: 10, max: 100, step: 5, def: 20, slider: true },
    ],
    compute(p) {
      const r = muonCalc({ depth_m: p.depth_m, target_size_m: p.target_size_m }), d = r.days_to_3sigma, pct = r.relative_signal * 100;
      return {
        headline: muonSpan(d), sub: `Calculated for a made-up site, not measured.${r.few_counts ? " Few muons: a rough answer." : ""}`,
        scene: { depth: p.depth_m, size: p.target_size_m, note: r.window_narrower ? "Counts a narrow 4 degree view: only the middle of this hollow" : "Counts a narrow 4 degree view" },
        lines: [{ l: "A day, solid rock", v: muons(r.counts_per_day_background) }, { l: "A day, with the hollow", v: muons(r.counts_per_day_target) }, { l: "Difference", v: `${pct >= 0 ? "+" : ""}${pct < 10 ? round(pct, 1) : Math.round(pct)}%` }],
      };
    },
  },
};

/** Muons counted in a day: two figures below 100 (a deep sensor counts a few, and 5.8 against 6.3 is the whole story), whole numbers above. */
const muons = (n: number) => `${n < 100 ? Number(n.toPrecision(2)) : Math.round(n).toLocaleString("en-US")} muons`;
/** The answer in plain words: days, then months, then years, and "never" past a hundred years (a sensor does not run that long). */
export function muonSpan(days: number): string {
  const tail = "until the sensor sees the hollow";
  if (!Number.isFinite(days) || days > 36525) return "Never in practice: over 100 years";
  if (days < 1) return `Under a day ${tail}`;
  if (days < 60) return `${Math.round(days)} day${Math.round(days) === 1 ? "" : "s"} ${tail}`;
  if (days < 730) return `${Math.round(days / 30.44)} months ${tail}`;
  const y = days / 365.25;
  return `${y < 10 ? round(y, 1) : Math.round(y)} years ${tail}`;
}

/** The numbers a model starts with. */
export const defaults = (kind: ModelKind): Record<string, number> => Object.fromEntries(MODELS[kind].fields.map((f) => [f.k, f.def]));
/** A complete model spec from a kind and plain numbers (missing ones take the default). Throws a plain line when a number is out of range. */
export function buildModelSpec(model: unknown): { id: string; kind: "model"; model: ModelKind; p: Record<string, number>; live?: boolean; title?: string; from: string } {
  if (!model || typeof model !== "object" || Array.isArray(model)) throw new Error("model is an object {kind, params, live?}");
  const m = model as Record<string, unknown>;
  for (const k of Object.keys(m)) if (!["kind", "params", "live", "title"].includes(k)) throw new Error(`model: unknown field ${k}`);
  const kind = m.kind as ModelKind;
  if (!MODEL_KINDS.includes(kind)) throw new Error(`model kind is one of ${MODEL_KINDS.join(", ")}`);
  if (m.params !== undefined && (typeof m.params !== "object" || m.params === null || Array.isArray(m.params))) throw new Error("params is an object of plain numbers");
  if (m.live !== undefined && typeof m.live !== "boolean") throw new Error("live is true or false");
  const spec: any = { id: `model-${kind}`, kind: "model", model: kind, p: { ...defaults(kind), ...(m.params as object ?? {}) }, from: MODELS[kind].from };
  if (m.live) spec.live = true;
  spec.title = m.title !== undefined ? m.title : MODELS[kind].title;
  const e = checkModel(spec); if (e.length) throw new Error(e.slice(0, 3).join("; "));
  return spec;
}
/** The model part of checkSpec: kind known, every number finite and in its field's range, nothing extra, bounded size. */
export function checkModel(s: any): string[] {
  const e: string[] = [];
  if (!MODEL_KINDS.includes(s?.model)) return [`model: one of ${MODEL_KINDS.join(", ")}`];
  const def = MODELS[s.model as ModelKind];
  if (!s.p || typeof s.p !== "object" || Array.isArray(s.p)) return ["p: an object of plain numbers"];
  const keys = Object.keys(s.p); if (keys.length > MAX_PARAMS) e.push(`p: at most ${MAX_PARAMS} numbers`);
  for (const k of keys) if (!def.fields.some((f) => f.k === k)) e.push(`p.${k}: not a number this model takes (${def.fields.map((f) => f.k).join(", ")})`);
  for (const f of def.fields) { const v = s.p[f.k]; if (typeof v !== "number" || !Number.isFinite(v) || v < f.min || v > f.max) e.push(`p.${f.k}: a number from ${f.min} to ${f.max}`); }
  if (s.live !== undefined && typeof s.live !== "boolean") e.push("live: true or false");
  return e;
}
export const compute = (s: { model: ModelKind; p: Record<string, number> }): Result => MODELS[s.model].compute(s.p);
