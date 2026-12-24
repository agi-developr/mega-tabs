// Typed spec -> deterministic layout -> list of draw ops.
// The browser paints the ops on a canvas (paintCanvas); forms-specs/validate.ts paints the same ops to SVG (toSVG),
// so every spec is checked and rendered by the same code. An agent writes only the spec (meaning); never coordinates.
import { NAMED_LAY, VARIANT } from "./formvariants";
import { checkModel, compute as computeModel, money, type ModelKind } from "./models";
import { clashes, overlaps } from "./overlap";
import { boardRefusal } from "./formvol";   // a cycle by design: used only when checkSpec runs, never while the modules load
export const W = 1200, H = 900;
export const INK = "#2b2a27", MUTED = "#7d776c", ACCENT = "#b8744c", PAPER = "#fbf9f4", TINT = "#efe9dd", ACCENT_TINT = "#f3e3d6";
export const MIN_FONT = 26;
/** the width in px of the texture each surface paints a drawing into (inroomtiles.ts for tile faces, formswall.tsx for the wall). The drawing is W wide, so a surface narrower than W shrinks its 26 px text. */
export const SURFACE_W = { tile: W, wall: W } as const;
export const SURFACE_SCALE = { tile: SURFACE_W.tile / W, wall: SURFACE_W.wall / W } as const;
const FONT = "-apple-system, 'Helvetica Neue', Helvetica, Arial, sans-serif";

// ---------- spec types ----------
/** Drawing ability d1/d2 (volumetric engine only): a part's research state. "unresearched" is "not researched yet". */
export const STATES = ["ok", "partial", "fail", "unresearched"] as const;
export type St = (typeof STATES)[number];
/** The fill of a part or cell in each state (warm paper palette: green, amber, red, cool grey for "not researched yet"), and the plain label a key carries when the spec gives none. */
export const STATE_FILL: Record<St, string> = { ok: "#c9dfbf", partial: "#f1dc9c", fail: "#eeb8aa", unresearched: "#d8dde1" };
export const STATE_NAME: Record<St, string> = { ok: "researched, solid", partial: "researched, partly", fail: "researched, fails", unresearched: "not researched yet" };
/** Two #rrggbb colours mixed: t of b, the rest of a. */
export const mixHex = (a: string, b: string, t: number): string => { const p = (h: string, i: number) => parseInt(h.slice(1 + 2 * i, 3 + 2 * i), 16); return "#" + [0, 1, 2].map((i) => Math.round(p(a, i) * (1 - t) + p(b, i) * t).toString(16).padStart(2, "0")).join(""); };
/** d2: a colour key (a swatch and a plain label per state) and plain fact lines, standing under the object. */
export type KeyItem = { st: St; l: string };
type Base = { id: string; title?: string; from?: string; room?: string; lay?: number; key?: KeyItem[] | number; facts?: string[] };   // key: the colour key (a board's own key stays its accent column index)   // lay: layout variant (0 or absent = the first layout; see formvariants.ts)
export type TreeNode = { l: string; e?: string; k?: TreeNode[] };
export type Spec = Base & (
  | { kind: "matrix2x2"; x?: [string, string]; y?: [string, string]; xName?: string; yName?: string; q: [string, string, string, string]; pts?: { l: string; x: number; y: number }[]; tint?: 0 | 1 | 2 | 3; center?: string; axes?: boolean; sts?: (St | null)[] }
  | { kind: "wardley"; anchor: string; nodes: { id: string; l: string; ev: number; vis: number }[]; links: [string, string][] }
  | { kind: "fishbone"; effect: string; bones: { l: string; causes: string[] }[] }
  | { kind: "loop"; nodes: string[]; links: { a: number; b: number; s: "+" | "-" }[]; loops?: { l: string; name?: string }[] }
  | { kind: "tree"; root: TreeNode; brace?: boolean }
  | { kind: "cycle"; steps: string[]; center?: string }
  | { kind: "flow"; steps: string[]; gates?: boolean; reverse?: boolean; chevron?: boolean; support?: string[]; margin?: string; below?: number[]; bands?: [string, string] }   // support + margin: a value chain (layout 12); below + bands: a loop split into two worlds (layout 13)
  | { kind: "timeline"; events: { t: string; l: string }[]; wave?: boolean }
  | { kind: "layers"; layers: string[]; pyramid?: boolean; ladder?: boolean; waterline?: number }
  | { kind: "venn"; sets: string[]; mid?: string }
  | { kind: "axis"; left: string; right: string; pts: { l: string; x: number }[]; arrow?: [number, number] }   // arrow: [from, to] indexes of pts, drawn as a curved arrow under the axis
  | { kind: "grid"; cols: string[]; rows: string[]; cells?: string[][]; hl?: [number, number][]; heat?: number[][]; headers?: boolean }
  | { kind: "funnel"; stages: string[]; v?: number[] }
  | { kind: "rings"; rings: string[]; square?: boolean }
  | { kind: "network"; nodes: string[]; links: [number, number][]; hub?: number; directed?: boolean; frame?: string }   // frame (layout 3): the first node comes in, the last goes out, the rest sit in a box with this name
  | { kind: "curve"; x: string; y: string; shape: CurveShape; marks?: { l: string; x: number }[]; k?: number; floor?: number }
  | { kind: "radar"; axes: string[]; v: number[] }
  | { kind: "swim"; lanes: string[]; steps: { lane: number; l: string }[] }
  | { kind: "bars"; unit?: string; items: { l: string; v: number; tag?: string; weak?: boolean }[]; cumulative?: boolean }   // cumulative: the Pareto layout (same as lay NAMED_LAY.pareto); its bars are drawn largest first
  | { kind: "links"; left: string[]; right: string[]; links: { a: number; b: number; weak?: boolean }[]; note?: string }
  | { kind: "treemap"; unit?: string; items: { l: string; v: number }[] }
  | { kind: "gantt"; start: string; end: string; rows: { l: string; from: string; to: string; n?: string }[] }
  | { kind: "board"; cols: { l: string; cards: string[] }[]; key?: number; wip?: boolean }   // wip: each column header also carries its card count (a work-in-progress limit board); key: the one accented column
  | { kind: "mindmap"; center: string; branches: { l: string; k?: string[] }[] }
  | { kind: "xyz"; x: string; y: string; z: string; pts?: { l: string; x: number; y: number; z: number }[] }
  | { kind: "model"; model: ModelKind; p: Record<string, number>; live?: boolean }   // a model kind of ours (src/models.ts) filled with plain numbers
  | { kind: "table"; cols: string[]; rows: { cells: string[] }[] }   // volumetric engine: rows as slabs stepping back, cells as pills with printed words (tablevol.ts); tablePlan sizes it for the flat tile too
  | { kind: "system"; layers: SysLayer[]; links?: { a: string; b: string }[]; loop?: { name: string; steps: string[] } }   // volumetric engine: a whole system, layers at depth, parts you can click into (systemvol.ts)
);
export type SysPart = { id: string; l: string; st?: St; inside?: { layers: { name: string; parts: { id: string; l: string }[] }[]; links?: { a: string; b: string }[] } };
export type SysLayer = { name: string; parts: SysPart[] };
/** A part's inside, read as its own system spec (the view you glide into when you click that part). */
export const insideSpec = (s: Extract<Spec, { kind: "system" }>, partId: string): Extract<Spec, { kind: "system" }> | null => {
  const p = s.layers.flatMap((l) => l.parts).find((q) => q.id === partId);
  return p?.inside ? { id: `${s.id}--${p.id}`, kind: "system", title: p.l, layers: p.inside.layers, links: p.inside.links } : null;
};
/** each kind's signature fields and the layouts (lay) that draw them; a field a lay does not draw is refused, so it never vanishes silently.
 *  headers and axes count only when false (true is the default look). lay 0 (the kind's own layout) draws them all. */
export const SIGNATURE: Record<string, Record<string, number[]>> = {
  grid: { hl: [1, 2, 3, 4], heat: [1, 2, 3, 4], headers: [] },
  matrix2x2: { center: [1, 2, 3, 4, 5], axes: [1, 2, 3, 4, 5], pts: [1, 2, 3, 4, 5], tint: [1, 2, 3, 4, 5] },
  layers: { waterline: [], ladder: [] },
  bars: { cumulative: [1] },
  funnel: { v: [] },
  flow: { reverse: [4], chevron: [] },
  board: { key: [1, 3] },
};
export const KINDS = ["matrix2x2", "wardley", "fishbone", "loop", "tree", "cycle", "flow", "timeline", "layers", "venn", "axis", "grid", "funnel", "rings", "network", "curve", "radar", "swim", "bars", "links", "treemap", "gantt", "board", "mindmap", "xyz", "model", "system", "table"] as const;
// hump peaks at x 0.5; arch rises from zero, peaks at 0.45 and falls below zero after 0.9 (Kelly growth); hype peaks early, dips, then climbs to a plateau;
// dip (a change curve, Satir): level, falls to its low near x 0.4, then rises past the old level to a new one
export const CURVE_SHAPES = ["s", "bell", "exp", "u", "decay", "hump", "arch", "hype", "dip"] as const;
type CurveShape = (typeof CURVE_SHAPES)[number];
/** The curve as a value per x in 0..1 (0 = bottom of the plot, 1 = top). `k` (0..1) sets how fast a decay falls, `floor` (0..1) where it settles. */
export function curveAt(shape: CurveShape, t: number, k = 0.25, floor = 0): number {
  switch (shape) {
    case "s": return 1 / (1 + Math.exp(-12 * (t - 0.5)));
    case "bell": return Math.exp(-((t - 0.5) ** 2) / 0.03);
    case "exp": return (Math.exp(4 * t) - 1) / (Math.exp(4) - 1);
    case "u": return 4 * (t - 0.5) ** 2;
    case "decay": return floor + (1 - floor) * Math.exp(-(1 + 12 * k) * t);   // k 0.25 (unset) keeps the old rate 4
    case "hump": return Math.exp(-((t - 0.5) ** 2) / 0.07) * 0.9 + 0.05;   // broader than the bell
    case "arch": return ARCH_ZERO + 0.6 * ((t * (0.9 - t)) / 0.2025);
    case "hype": return 0.05 + 0.9 * Math.exp(-((t - 0.2) ** 2) / 0.008) + 0.5 / (1 + Math.exp(-14 * (t - 0.62)));
    case "dip": return 0.45 + 0.4 / (1 + Math.exp(-14 * (t - 0.65))) - 0.3 * Math.exp(-((t - 0.4) ** 2) / 0.012);
  }
}
const ARCH_ZERO = 0.35; // where the arch's zero line sits in the plot

// ---------- draw ops ----------
export type Op =
  | { t: "line"; pts: [number, number][]; c: string; w: number; dash?: boolean; arrow?: boolean; close?: boolean; fill?: string }
  | { t: "rect"; x: number; y: number; w: number; h: number; r?: number; stroke?: string; fill?: string; lw?: number }
  | { t: "circle"; x: number; y: number; r: number; stroke?: string; fill?: string; lw?: number }
  | { t: "text"; x: number; y: number; s: number; c: string; text: string; align: "left" | "center" | "right"; bold?: boolean; rot?: number };   // rot: radians, turned about (x, y); -PI/2 reads upward

export type Drawn = { ops: Op[]; problems: string[] };
const charW = (s: number) => s * 0.54; // conservative width estimate per char for the validator
export const textWidth = (text: string, s: number) => text.length * charW(s);
/** a grid cell's heat (0..1) as a warm tint, paper at 0 */
export const heatFill = (v: number) => { const a = [0xfb, 0xf9, 0xf4], b = [0xe0, 0xa8, 0x84], m = a.map((x, k) => Math.round(lerp(x, b[k], Math.max(0, Math.min(1, v))))); return `rgb(${m.join(",")})`; };

export class Pen {
  ops: Op[] = []; problems: string[] = [];
  line(pts: [number, number][], c = INK, w = 3, o: { dash?: boolean; arrow?: boolean; close?: boolean; fill?: string } = {}) { this.ops.push({ t: "line", pts, c, w, ...o }); }
  rect(x: number, y: number, w: number, h: number, o: { r?: number; stroke?: string; fill?: string; lw?: number } = {}) { this.ops.push({ t: "rect", x, y, w, h, ...o }); }
  circle(x: number, y: number, r: number, o: { stroke?: string; fill?: string; lw?: number } = {}) { this.ops.push({ t: "circle", x, y, r, ...o }); }
  /** Text turned to read upward (a y-axis name), centred on (x, y); fitted like text() but along its length. */
  upright(text: string, x: number, y: number, len: number, o: { s?: number; c?: string; bold?: boolean } = {}) {
    let s = o.s ?? 30; while (s > MIN_FONT && textWidth(text, s) > len) s -= 2;
    if (textWidth(text, s) > len) this.problems.push(`axis name too long for its space: "${text}"`);
    this.ops.push({ t: "text", x, y, s, c: o.c ?? INK, text, align: "center", bold: o.bold, rot: -Math.PI / 2 });
  }
  // Text that fits maxW: shrinks to MIN_FONT, then wraps to 2 lines; anything still too wide is a validation problem.
  text(text: string, x: number, y: number, maxW: number, o: { s?: number; c?: string; align?: "left" | "center" | "right"; bold?: boolean } = {}) {
    const align = o.align ?? "center", c = o.c ?? INK; let s = o.s ?? 32;
    while (s > MIN_FONT && textWidth(text, s) > maxW) s -= 2;
    if (textWidth(text, s) <= maxW) { this.ops.push({ t: "text", x, y, s, c, text, align, bold: o.bold }); return; }
    const words = text.split(" "); let a = "", i = 0;
    while (i < words.length && textWidth((a + " " + words[i]).trim(), s) <= maxW) a = (a + " " + words[i++]).trim();
    const b = words.slice(i).join(" ");
    if (!a || textWidth(b, s) > maxW) this.problems.push(`label too long for its space: "${text}" (max ~${Math.floor(maxW / charW(MIN_FONT))} chars here)`);
    this.ops.push({ t: "text", x, y: y - s * 0.55, s, c, text: a || text, align, bold: o.bold }, { t: "text", x, y: y + s * 0.6, s, c, text: b, align, bold: o.bold });
  }
}

/** A table sized in one place for the flat tile and the volumetric object (tablevol.ts): one column width for every row (natural, else squeezed toward a two-line wrap),
 *  a row as tall as its longest cell (one or two lines), and a plain problem when it cannot fit maxW x maxH at px. Header first: lines[0] is the column names. */
export type TablePlan = { colW: number[]; lines: string[][][]; rowH: number[]; w: number; h: number; problems: string[] };
const split2 = (text: string, px: number, w: number): string[] | null => {
  if (textWidth(text, px) <= w) return [text];
  const ws = text.split(" ");
  for (let i = 1; i < ws.length; i++) { const a = ws.slice(0, i).join(" "), b = ws.slice(i).join(" "); if (textWidth(a, px) <= w && textWidth(b, px) <= w) return [a, b]; }
  return null;
};
const need2 = (text: string, px: number) => { const ws = text.split(" "); let best = textWidth(text, px); for (let i = 1; i < ws.length; i++) best = Math.min(best, Math.max(textWidth(ws.slice(0, i).join(" "), px), textWidth(ws.slice(i).join(" "), px))); return best; };
export function tablePlan(s: { cols: string[]; rows: { cells: string[] }[] }, px: number, maxW: number, maxH: number, o: { padX: number; padY: number; gap: number; minW?: number }): TablePlan {
  const grid = [s.cols, ...s.rows.map((r) => r.cells)], n = s.cols.length, problems: string[] = [], lh = px * 1.2;
  const nat = s.cols.map((_, j) => Math.max(o.minW ?? 0, ...grid.map((r) => textWidth(r[j] ?? "", px) + 2 * o.padX)));
  const min = s.cols.map((_, j) => Math.max(o.minW ?? 0, ...grid.map((r) => need2(r[j] ?? "", px) + 2 * o.padX)));
  const avail = maxW - o.gap * (n - 1), sn = nat.reduce((a, b) => a + b, 0), sm = min.reduce((a, b) => a + b, 0);
  let colW = nat;
  if (sn > avail) {
    if (sm > avail) { problems.push(`table too wide: its columns need ${Math.round(sm + o.gap * (n - 1))} px even on two lines, ${Math.round(maxW)} fit (shorten cells or drop a column)`); colW = min; }
    else { const k = (avail - sm) / (sn - sm); colW = min.map((m, j) => m + (nat[j] - m) * k); }
  }
  const lines = grid.map((r) => r.map((c, j) => split2(c, px, colW[j] - 2 * o.padX + 0.01) ?? [c]));
  const rowH = lines.map((r) => Math.max(...r.map((l) => l.length)) * lh + 2 * o.padY);
  const w = colW.reduce((a, b) => a + b, 0) + o.gap * (n - 1), h = rowH.reduce((a, b) => a + b, 0) + o.gap * (rowH.length - 1);
  if (h > maxH) problems.push(`table too tall: ${rowH.length} rows need ${Math.round(h)} px, ${Math.round(maxH)} fit (keep cells to one line, or drop rows)`);
  return { colW, lines, rowH, w, h, problems };
}

/** Whether Pen.text can set this label in maxW (one line, or two at the smallest size) without a "too long" problem. */
export function fitsIn(text: string, maxW: number): boolean {
  if (textWidth(text, MIN_FONT) <= maxW) return true;
  const words = text.split(" "); let a = "", i = 0;
  while (i < words.length && textWidth((a + " " + words[i]).trim(), MIN_FONT) <= maxW) a = (a + " " + words[i++]).trim();
  return !!a && textWidth(words.slice(i).join(" "), MIN_FONT) <= maxW;
}
export const L = 70, R = W - 70, T = 140, B = H - 50; // drawing area under the title
/** One size for a set of labels that belong together (a chain, a stack, a tree level): the largest size from s0 down to MIN_FONT
 *  at which every label fits its own width on one line; MIN_FONT when one of them must wrap (no 26 px label beside 30 px ones). */
const oneSize = (items: [string, number][], s0 = 30) => { for (let s = s0; s > MIN_FONT; s -= 2) if (items.every(([l, w]) => textWidth(l, s) <= w)) return s; return MIN_FONT; };
type Spot = { x: number; y: number; align: "left" | "right" | "center" };
/** The spots round a point a label may take, nearest first: right, left, above, below, then the four corners. */
const spotsRound = (x: number, y: number, g = 22, s = 28): Spot[] => [
  { x: x + g, y: y + s * 0.36, align: "left" }, { x: x - g, y: y + s * 0.36, align: "right" }, { x, y: y - g - 6, align: "center" }, { x, y: y + g + s * 0.72, align: "center" },
  { x: x + g * 0.8, y: y - g * 0.7, align: "left" }, { x: x - g * 0.8, y: y - g * 0.7, align: "right" }, { x: x + g * 0.8, y: y + g + s * 0.5, align: "left" }, { x: x - g * 0.8, y: y + g + s * 0.5, align: "right" }];
/** Sets a one-line label at the first spot that clashes with nothing drawn so far. With no free spot it takes the first,
 *  and the overlap check in checkSpec reports the clash, so a crowded spec fails loudly rather than drawing on top. */
function placeLabel(p: Pen, text: string, spots: Spot[], o: { s?: number; bold?: boolean; c?: string; area?: [number, number, number, number]; pad?: number } = {}) {
  const s = o.s ?? 28, sp = spots.find((c) => !clashes({ x: c.x, y: c.y, s, text, align: c.align, bold: o.bold }, p.ops, o.pad ?? 6, o.area)) ?? spots[0];
  p.ops.push({ t: "text", x: sp.x, y: sp.y, s, c: o.c ?? INK, text, align: sp.align, bold: o.bold });
}
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** The heading a drawing is painted with: the title given, else the one written, else the id read as words; never a file slug. */
export const headingOf = (spec: Spec, title?: string) => title ?? spec.title ?? spec.id.replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase());
export function drawForm(spec: Spec, title?: string): Drawn {
  const p = new Pen();
  p.rect(0, 0, W, H, { fill: PAPER });
  const cap = spec.from ? `from ${spec.from}` : "", capW = cap ? textWidth(cap, 28) + 30 : 0;
  // row 14 P4: never a file slug as the heading; with no title given or written, the id read as words
  p.text(headingOf(spec, title), L, 74, R - L - capW, { s: 46, align: "left", bold: true });
  if (cap) p.text(cap, R, 72, capW, { s: 28, c: ACCENT, align: "right" });
  // bars with cumulative: true draw as main's Pareto layout (lay pareto), so there is one Pareto chart and one rule for it
  const lay = spec.lay || (spec.kind === "bars" && spec.cumulative ? NAMED_LAY.pareto : 0);
  try { ((lay ? VARIANT[spec.kind]?.[lay - 1] : undefined) ?? DRAW[spec.kind])(p, spec as never); } catch (e) { p.problems.push(`draw failed: ${(e as Error).message}`); }
  return { ops: p.ops, problems: p.problems };
}

export const box = (p: Pen, x: number, y: number, w: number, h: number, label: string, o: { fill?: string; stroke?: string; s?: number } = {}) => {
  p.rect(x - w / 2, y - h / 2, w, h, { r: 14, fill: o.fill ?? TINT, stroke: o.stroke, lw: 3 });
  p.text(label, x, y + (o.s ?? 30) * 0.35, w - 24, { s: o.s ?? 30 });
};
export const arrowTo = (p: Pen, x1: number, y1: number, x2: number, y2: number, c = MUTED, w = 3) => p.line([[x1, y1], [x2, y2]], c, w, { arrow: true });

/** The axis words of a 2x2: the two end words joined by an arrow under the plot, or, with names, the two end words at the ends and the name between; y words at the left, the y name turned upward. */
export function matrixAxes(p: Pen, s: { x: [string, string]; y: [string, string]; xName?: string; yName?: string }, x0: number, x1: number, y0: number, y1: number, dy = 44, dx = 14) {
  if (s.xName) { p.text(s.x[0], x0, y1 + dy, 300, { s: 28, c: MUTED, align: "left" }); p.text(s.x[1], x1, y1 + dy, 300, { s: 28, c: MUTED, align: "right" }); p.text(s.xName, (x0 + x1) / 2, y1 + dy, 420, { s: 30, bold: true }); }
  else p.text(`${s.x[0]}  →  ${s.x[1]}`, (x0 + x1) / 2, y1 + dy, x1 - x0, { s: 30, c: MUTED });
  p.text(s.y[1], x0 - dx, y0 + 30, 150, { s: 28, c: MUTED, align: "right" }); p.text(s.y[0], x0 - dx, y1 - 6, 150, { s: 28, c: MUTED, align: "right" });
  if (s.yName) p.upright(s.yName, L + 34, (y0 + y1) / 2, 380, { s: 30, bold: true });
}
export const matrixLeft = (s: { yName?: string }, base = 90) => L + (s.yName ? base + 80 : base);   // the plot starts further right when the y name needs a column

const DRAW: { [K in Spec["kind"]]: (p: Pen, s: Extract<Spec, { kind: K }>) => void } = {
  matrix2x2(p, s) {
    const x0 = matrixLeft(s), x1 = R, y0 = T + 10, y1 = B - 70, mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    // the tint follows meaning: only the cell the spec names (s.tint, a q index) carries it; no tint named, no cell tinted
    if (s.tint !== undefined) { const [cx, cy] = ([[x0, y0], [mx, y0], [x0, my], [mx, my]] as const)[s.tint]; p.rect(cx, cy, mx - x0, my - y0, { fill: ACCENT_TINT }); }
    p.rect(x0, y0, x1 - x0, y1 - y0, { stroke: INK, lw: 3 });
    p.line([[mx, y0], [mx, y1]], INK, 3); p.line([[x0, my], [x1, my]], INK, 3);
    const qw = (x1 - x0) / 2 - 40;
    [[(x0 + mx) / 2, y0 + 56], [(mx + x1) / 2, y0 + 56], [(x0 + mx) / 2, y1 - 30], [(mx + x1) / 2, y1 - 30]].forEach(([x, y], i) => p.text(s.q[i], x, y, qw, { s: 36, bold: true, c: i === s.tint ? ACCENT : INK }));
    if (s.axes !== false && s.x && s.y) matrixAxes(p, s as never, x0, x1, y0, y1);
    // signature mark: a centre zone over the crossing (Cynefin's disorder, Stacey's complex zone), drawn above the dividers
    if (s.center) { const cw = Math.max(200, textWidth(s.center, 32) + 50); p.rect(mx - cw / 2, my - 42, cw, 84, { r: 42, fill: PAPER, stroke: ACCENT, lw: 3 }); p.text(s.center, mx, my + 11, cw - 30, { s: 32, bold: true, c: ACCENT }); }
    // every dot first, then each point label at the first spot round its dot that keeps off the dividers, the quadrant names and the other labels
    const dots = (s.pts ?? []).map((q) => { const qx = Math.abs(q.x - 0.5) < 0.07 ? 0.5 + Math.sign(q.x - 0.5 || 1) * 0.07 : q.x, qy = Math.abs(q.y - 0.5) < 0.07 ? 0.5 + Math.sign(q.y - 0.5 || 1) * 0.07 : q.y; const x = lerp(x0 + 30, x1 - 30, qx), y = lerp(y1 - 70, y0 + 100, qy), off = 30;   // a dot keeps 30 px off each divider, so it never grazes one
      return [Math.abs(x - mx) < off ? mx + Math.sign(x - mx || 1) * off : x, Math.abs(y - my) < off ? my + Math.sign(y - my || 1) * off : y, qx] as const; });
    for (const [x, y] of dots) p.circle(x, y, 12, { fill: ACCENT });
    (s.pts ?? []).forEach((q, i) => { const [x, y, qx] = dots[i], round = spotsRound(x, y); placeLabel(p, q.l, qx < 0.78 ? round : [round[1], round[0], ...round.slice(2)], { s: 28, area: [x0 + 4, y0 + 4, x1 - 4, y1 - 4], pad: 10 }); });
  },
  wardley(p, s) {
    const x0 = L + 90, x1 = R, y0 = T + 10, y1 = B - 70;
    p.line([[x0, y1], [x0, y0]], INK, 3, { arrow: true }); p.line([[x0, y1], [x1, y1]], INK, 3, { arrow: true });
    ["Genesis", "Custom", "Product", "Commodity"].forEach((st, i) => { const xa = lerp(x0, x1, i / 4); if (i) p.line([[xa, y0 + 60], [xa, y1]], MUTED, 2, { dash: true }); p.text(st, xa + (x1 - x0) / 8, y1 + 40, (x1 - x0) / 4 - 10, { s: 28, c: MUTED }); });
    p.text("Visible", x0 - 12, y0 + 30, 150, { s: 26, c: MUTED, align: "right" }); p.text("Hidden", x0 - 12, y1 - 6, 150, { s: 26, c: MUTED, align: "right" });
    const pos: Record<string, [number, number]> = {};
    for (const n of s.nodes) pos[n.id] = [lerp(x0 + 40, x1 - 60, n.ev), lerp(y1 - 40, y0 + 100, n.vis)];
    const ax = x0 + 60, ay = y0 + 22; p.circle(ax, ay, 16, { stroke: INK, lw: 3, fill: PAPER }); p.text(s.anchor, ax + 28, ay - 8, 500, { s: 30, align: "left", bold: true });   // the need's name sits up and right, clear of the links that leave its foot
    pos.anchor = [ax, ay + 16];   // the user need can be linked too, as "anchor"
    // with no link to "anchor", the anchor (the user) hangs off its most visible need, so the chain reads from the user down
    if (!s.links.some((l) => l.includes("anchor"))) { const top = s.nodes.reduce((a, n) => (n.vis > a.vis ? n : a), s.nodes[0]); p.line([[ax, ay + 16], pos[top.id]], MUTED, 3); }
    for (const [a, b] of s.links) { if (!pos[a] || !pos[b]) { p.problems.push(`wardley link to unknown node ${a}->${b}`); continue; } p.line([pos[a], pos[b]], MUTED, 3); }
    for (const n of s.nodes) { const [x, y] = pos[n.id]; p.circle(x, y, 13, { fill: PAPER, stroke: INK, lw: 4 }); }
    // each label takes the first spot round its node that no link, node or other label touches (above-right first, as before)
    for (const n of s.nodes) { const [x, y] = pos[n.id], r = spotsRound(x, y, 24), sp = [r[4], r[5], r[0], r[1], r[2], r[3], r[6], r[7]]; placeLabel(p, n.l, x < x1 - 260 ? sp : [sp[1], sp[0], sp[3], sp[2], ...sp.slice(4)], { s: 28, area: [x0 + 4, y0 + 50, W - 8, y1 - 4] }); }
  },
  fishbone(p, s) {
    const spineY = (T + B) / 2 + 10, x0 = L, hx = R - 240;
    p.line([[x0, spineY], [hx, spineY]], INK, 5, { arrow: true });
    box(p, hx + 125, spineY, 230, 130, s.effect, { fill: ACCENT_TINT, stroke: ACCENT, s: 32 });
    const top = Math.ceil(s.bones.length / 2), step = (hx - x0 - 60) / Math.max(top, 1);
    s.bones.forEach((b, i) => {
      const up = i % 2 === 0, col = Math.floor(i / 2), tipX = x0 + 60 + step * (col + 1) - 10, bx = tipX - 150, by = up ? T + 50 : B - 30;
      p.line([[bx, by], [tipX, spineY]], INK, 3);
      p.text(b.l, bx, up ? by - 14 : by + 34, step + 40, { s: 32, bold: true });
      b.causes.slice(0, 3).forEach((c, j) => { const t = (j + 1) / 4, cx = lerp(bx, tipX, t), cy = lerp(by, spineY, t); p.line([[cx - 26, cy], [cx, cy]], MUTED, 2); p.text(c, cx - 32, cy + 9, step - 60, { s: 26, c: MUTED, align: "right" }); });
    });
  },
  loop(p, s) {
    const cx = W / 2, cy = (T + B) / 2 + 10, rx = 390, ry = 280, n = s.nodes.length;
    const pos = s.nodes.map((_, i) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n, c = Math.cos(a), sn = Math.sin(a), q = s.lay === 1 ? Math.abs(c) + Math.abs(sn) : 1; return [cx + (rx * c) / q, cy + (ry * sn) / q] as [number, number]; });   // lay 1: the nodes on a diamond
    for (const k of s.links) {
      const A = pos[k.a], Bp = pos[k.b]; if (!A || !Bp) { p.problems.push("loop link index out of range"); continue; }
      const mx = (A[0] + Bp[0]) / 2, my = (A[1] + Bp[1]) / 2, dx = Bp[0] - A[0], dy = Bp[1] - A[1], dl = Math.hypot(dx, dy) || 1, chord = Math.hypot(mx - cx, my - cy) < 120, side = s.loops?.length === 1 ? -1 : 1, ox = chord ? (-dy / dl) * 150 * side : (mx - cx) * 0.3, oy = chord ? (dx / dl) * 150 * side : (my - cy) * 0.3, c: [number, number] = [mx + ox, my + oy];
      const inPill = (q: [number, number], n: [number, number], pad: number) => Math.abs(q[0] - n[0]) < 140 + pad && Math.abs(q[1] - n[1]) < 28 + pad;
      const pts: [number, number][] = []; for (let t = 0; t <= 1.0001; t += 0.01) { const q: [number, number] = [(1 - t) ** 2 * A[0] + 2 * (1 - t) * t * c[0] + t * t * Bp[0], (1 - t) ** 2 * A[1] + 2 * (1 - t) * t * c[1] + t * t * Bp[1]]; if (!inPill(q, A, 6) && !inPill(q, Bp, 14)) pts.push(q); }   // the arc runs from the edge of one node to the edge of the next
      if (pts.length < 4) { p.problems.push("loop: two nodes sit too close for an arrow"); continue; }
      const col = k.s === "-" ? ACCENT : MUTED; p.line(pts, col, 3, { arrow: true });
      const m = pts[Math.floor(pts.length / 2)]; p.circle(m[0], m[1], 20, { fill: PAPER, stroke: col, lw: 2 }); p.text(k.s === "-" ? "–" : "+", m[0], m[1] + 11, 30, { s: 32, c: k.s === "-" ? ACCENT : INK, bold: true });
    }
    s.nodes.forEach((l, i) => { p.rect(pos[i][0] - 140, pos[i][1] - 28, 280, 56, { r: 28, fill: PAPER, stroke: INK, lw: 3 }); p.text(l, pos[i][0], pos[i][1] + 11, 280, { s: 32, bold: true }); });
    const LP: [number, number][] = s.loops?.length === 1 ? [[cx, cy]] : [[cx - 200, cy + 110], [cx + 200, cy + 110]]; // one loop sits in the middle of the ring; two sit in the lower quadrants, where the chords stay clear
    // each loop marker (with its circular arrow, radius 66) takes the first spot near its default where no badge, arrow, node or other marker touches it
    const badges = p.ops.filter((o): o is Extract<Op, { t: "circle" }> => o.t === "circle"), arcs = p.ops.filter((o): o is Extract<Op, { t: "line" }> => o.t === "line"), placed: [number, number][] = [];
    const nameClear = (x: number, y: number) => !arcs.some((l) => l.pts.some((q) => Math.abs(q[0] - x) < 125 && q[1] > y + 76 && q[1] < y + 120)) && !badges.some((b) => Math.abs(b.x - x) < 125 + b.r && b.y + b.r > y + 76 && b.y - b.r < y + 120) && !s.nodes.some((_, k) => Math.abs(pos[k][0] - x) < 140 + 125 && pos[k][1] + 28 > y + 76 && pos[k][1] - 28 < y + 120);   // the loop's name sits under its marker
    const freeAt = (x: number, y: number, named = false) => (!named || nameClear(x, y)) && !badges.some((b) => Math.hypot(b.x - x, b.y - y) < b.r + 78) && !placed.some(([a, b]) => Math.hypot(a - x, b - y) < 150)
      && !arcs.some((l) => l.pts.some((q) => Math.hypot(q[0] - x, q[1] - y) < 76)) && !s.nodes.some((_, k) => Math.abs(pos[k][0] - x) < 140 + 72 && Math.abs(pos[k][1] - y) < 28 + 72);
    const spotsFor = ([bx, by]: [number, number]) => [0, 40, -40, 80, -80, 120, -120].flatMap((dy) => [0, 50, -50, 100, -100].map((dx): [number, number] => [bx + dx, by + dy]));
    (s.loops ?? []).forEach((lp, i) => { const [x, y] = spotsFor(LP[i]).find(([a, b]) => freeAt(a, b, !!lp.name)) ?? spotsFor(LP[i]).find(([a, b]) => freeAt(a, b)) ?? LP[i], ccw = /^b/i.test(lp.l); placed.push([x, y]); p.circle(x, y, 46, { stroke: INK, lw: 3, fill: PAPER }); p.text(lp.l, x, y + 12, 80, { s: 34, bold: true });
      const arcPts: [number, number][] = []; for (let t = 0; t <= 1.0001; t += 0.04) { const a = (ccw ? -1 : 1) * (-Math.PI * 0.35 + t * Math.PI * 1.55) - Math.PI / 2; arcPts.push([x + 66 * Math.cos(a), y + 66 * Math.sin(a)]); }
      p.line(arcPts, ACCENT, 4, { arrow: true });   // the circular arrow: clockwise for a reinforcing loop, anticlockwise for a balancing one
      if (lp.name) p.text(lp.name, x, y + 108, 230, { s: 26, c: MUTED }); });
  },
  tree(p, s) {
    // layout lives in maps keyed by node, so drawing never writes into the spec it was given
    const D = new Map<TreeNode, number>(), P = new Map<TreeNode, number>(), levels: TreeNode[][] = [], leaves: TreeNode[] = [];
    const walk = (n: TreeNode, d: number) => { D.set(n, d); (levels[d] ??= []).push(n); if (!n.k?.length) leaves.push(n); else n.k.forEach((c) => walk(c, d + 1)); };
    walk(s.root, 0);
    const depth = levels.length, span = (s.brace ? B - T - 40 : R - L) / Math.max(leaves.length, 1);
    leaves.forEach((n, i) => P.set(n, (s.brace ? T + 20 : L) + span * (i + 0.5)));   // a leaf's place across (or down, for a brace map)
    for (let d = depth - 1; d >= 0; d--) for (const n of levels[d]) if (n.k?.length) P.set(n, (P.get(n.k[0])! + P.get(n.k[n.k.length - 1])!) / 2);
    if (s.brace) {
      // brace map: the whole on the left, its parts in a column to the right held by one curly brace, their parts further right
      const colW = (R - L) / depth, colX = (d: number) => L + d * colW;
      const brace = (bx: number, ya: number, yb: number) => {
        const ym = (ya + yb) / 2, k = Math.min(18, (yb - ya) / 4), pts: [number, number][] = [];
        const q = (a: [number, number], c: [number, number], b: [number, number]) => { for (let t = 0; t <= 1.0001; t += 0.125) pts.push([(1 - t) ** 2 * a[0] + 2 * (1 - t) * t * c[0] + t * t * b[0], (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * c[1] + t * t * b[1]]); };
        q([bx + k, ya], [bx, ya], [bx, ya + k]); q([bx, ym - k], [bx, ym], [bx - k, ym]); q([bx - k, ym], [bx, ym], [bx, ym + k]); q([bx, yb - k], [bx, yb], [bx + k, yb]);
        p.line(pts, MUTED, 3);
      };
      for (const lv of levels) for (const n of lv) {
        const d = D.get(n)!, y = P.get(n)!, kids = n.k ?? [];
        if (kids.length > 1) brace(colX(d + 1) - 34, P.get(kids[0])! - 26, P.get(kids[kids.length - 1])! + 26);
        else if (kids.length === 1) p.line([[colX(d + 1) - 50, y], [colX(d + 1) - 14, y]], MUTED, 3);
        if (n.e) p.text(n.e, colX(d), y - 34, colW - 70, { s: 26, c: ACCENT, align: "left", bold: true });
        p.text(n.l, colX(d), y + 11, colW - 70, { s: d === 0 ? 34 : 30, align: "left", bold: d === 0 || kids.length > 0, c: d === 0 ? ACCENT : INK });
      }
      return;
    }
    const yAt = (d: number) => T + 50 + d * ((B - T - 100) / Math.max(depth - 1, 1));
    const bw = Math.min(280, span - 16);
    const edges = (n: TreeNode) => { for (const c of n.k ?? []) { const ym = (yAt(D.get(n)!) + yAt(D.get(c)!)) / 2; p.line([[P.get(n)!, yAt(D.get(n)!) + 34], [P.get(n)!, ym], [P.get(c)!, ym], [P.get(c)!, yAt(D.get(c)!) - 34]], MUTED, 3); if (c.e) p.text(c.e, P.get(c)! + 10, ym + 34, bw, { s: 26, c: ACCENT, align: "left", bold: true }); edges(c); } };
    edges(s.root);
    // one label size per level, the largest at which every label of that level fits its box
    for (const lv of levels) { const d = D.get(lv[0])!, w = d === 0 ? Math.max(bw, 320) : bw, fs = oneSize(lv.map((n) => [n.l, w - 24])); for (const n of lv) box(p, P.get(n)!, yAt(d), w, 68, n.l, { fill: d === 0 ? ACCENT_TINT : n.k?.length ? TINT : PAPER, stroke: n.k?.length ? undefined : INK, s: fs }); }
  },
  cycle(p, s) {
    const n = s.steps.length, big = n >= 6, cx = W / 2, cy = (T + B) / 2 + 10, rx = big ? 440 : 380, ry = big ? 300 : 270, bw = 260, bh = 78;   // one box width, so every label of a cycle keeps one size; a big ring opens wider instead
    const at = (a: number): [number, number] => [cx + rx * Math.cos(a), cy + ry * Math.sin(a)], ang = (i: number) => -Math.PI / 2 + (i * 2 * Math.PI) / n;
    const pos = s.steps.map((_, i) => at(ang(i)));
    const inBox = (q: [number, number], c: [number, number], pad: number) => Math.abs(q[0] - c[0]) < bw / 2 + pad && Math.abs(q[1] - c[1]) < bh / 2 + pad;
    // each arrow runs along the ring from where it leaves one box to where it reaches the next, so its head is never under a box
    for (let i = 0; i < n; i++) {
      const next = pos[(i + 1) % n], pts: [number, number][] = [];
      for (let t = 0; t <= 1.0001; t += 1 / 80) { const q = at(lerp(ang(i), ang(i + 1), t)); if (!inBox(q, pos[i], 10) && !inBox(q, next, 18)) pts.push(q); }
      if (pts.length >= 2) p.line(pts, MUTED, 4, { arrow: true }); else p.problems.push(`cycle: steps ${i + 1} and ${(i + 1) % n + 1} sit too close for an arrow`);
    }
    const fs = oneSize(s.steps.map((l) => [l, bw - 24]));
    s.steps.forEach((l, i) => box(p, pos[i][0], pos[i][1], bw, bh, l, { fill: i === 0 ? ACCENT_TINT : TINT, s: fs }));
    if (s.center) p.text(s.center, cx, cy + 12, 320, { s: 34, c: MUTED, bold: true });
  },
  flow(p, s) {
    // up to 6 steps stay on one row when every label fits its box; longer chains take two rows, both read left to right,
    // the second row starting under the first (no gap on the left) with an elbow from the end of row 1 back to its start.
    // Every step label of one flow has one size. reverse draws the chain right to left (working backwards from the goal);
    // chevron draws the steps as arrow-shaped bands touching each other (a value chain). Five or six steps take one row only when every label holds 30 px there; else two rows.
    const n = s.steps.length, gap = (k: number) => (s.chevron ? 6 : k > 4 ? 40 : 60), roomOf = (k: number) => { const bw = (R - L) / k - gap(k); return s.gates ? bw * 0.6 : s.chevron ? bw - 60 : bw - 24; };
    const perRow = n <= 6 && s.steps.every((l) => (n <= 4 ? fitsIn(l, roomOf(n)) : textWidth(l, 30) <= roomOf(n))) ? n : n > 4 ? Math.ceil(n / 2) : n, rows = Math.ceil(n / perRow), gw = (R - L) / perRow, g2 = rows > 1 && !s.chevron && !s.gates ? 30 : gap(perRow), bw = gw - g2, room = rows > 1 && !s.chevron && !s.gates ? bw - 24 : roomOf(perRow);   // two rows: a narrower gap, so a step label keeps 30 px
    const fs = oneSize(s.steps.map((l) => [l, room]), s.gates ? 28 : 30), hh = s.gates ? 90 : 60;
    const yOf = (row: number) => rows === 1 ? (T + B) / 2 : T + 170 + row * 330;
    const at = (i: number): [number, number] => { const row = Math.floor(i / perRow), col = s.reverse ? perRow - 1 - (i % perRow) : i % perRow; return [L + gw * (col + 0.5), yOf(row)]; };
    s.steps.forEach((l, i) => {
      const [x, y] = at(i), fill = i === (s.reverse ? 0 : n - 1) ? ACCENT_TINT : TINT, d = s.reverse ? -1 : 1;   // the goal carries the tint: the last step, or the first when working backwards
      if (s.gates) { p.line([[x, y - 90], [x + bw / 2, y], [x, y + 90], [x - bw / 2, y]], INK, 3, { close: true, fill }); p.text(l, x, y + 10, room, { s: fs }); }
      else if (s.chevron) { const a = x - (d * bw) / 2, b = x + (d * bw) / 2, k = 34 * d; p.line([[a, y - 70], [b - k, y - 70], [b + k * 0.1, y], [b - k, y + 70], [a, y + 70], [a + (i % perRow ? k : 0), y]], INK, 2, { close: true, fill }); p.text(l, x + (d * 6), y + fs * 0.35, room, { s: fs }); }
      else box(p, x, y, bw, 120, l, { fill, s: fs });
      if (i === n - 1 || s.chevron) return;
      const [nx, ny] = at(i + 1);
      if (ny === y) arrowTo(p, x + d * (bw / 2 + 6), y, nx - d * (bw / 2 + 6), y, s.reverse ? ACCENT : MUTED, 4);
      else { const mid = (y + hh + ny - hh) / 2; p.line([[x, y + hh + 4], [x, mid], [nx, mid], [nx, ny - hh - 6]], s.reverse ? ACCENT : MUTED, 4, { arrow: true }); }
    });
  },
  timeline(p, s) {
    const y = (T + B) / 2 + 20, n = s.events.length, gw = (R - L) / n, yrs = s.events.map((e) => Number(e.t)), byYear = yrs.every((v) => Number.isInteger(v) && v > 1000 && v < 3000);
    const xAt = (i: number) => byYear ? lerp(L + gw * 0.5, R - gw * 0.5, (yrs[i] - yrs[0]) / Math.max(yrs[n - 1] - yrs[0], 1)) : L + gw * (i + 0.5);
    if (s.wave) {
      // long waves: one crest per event, a trough between each two; the axis carries the dates, each crest its name
      const ay = B - 80, base = ay - 40, amp = 330, xs = s.events.map((_, i) => xAt(i)), step = n > 1 ? (xs[n - 1] - xs[0]) / (n - 1) : R - L;
      const crests = [xs[0] - step, ...xs, xs[n - 1] + step], pts: [number, number][] = [];
      for (let x = L; x <= R - 20; x += 6) { let j = 0; while (j < crests.length - 2 && x > crests[j + 1]) j++; const u = (x - crests[j]) / (crests[j + 1] - crests[j]); pts.push([x, base - amp * (0.5 + 0.5 * Math.cos(2 * Math.PI * u))]); }
      p.line([[L, ay], [R, ay]], INK, 4, { arrow: true });
      p.line(pts, ACCENT, 5);
      s.events.forEach((e, i) => { const x = xs[i], top = base - amp; p.line([[x, top + 16], [x, ay - 10]], MUTED, 2, { dash: true }); p.circle(x, top, 12, { fill: i === n - 1 ? ACCENT : INK }); p.circle(x, ay, 7, { fill: INK }); p.text(e.t, x, ay + 40, gw * 1.6, { s: 28, c: MUTED }); p.text(e.l, x, top - 26, Math.min(gw * 1.8, step) - 10, { s: 30, bold: true }); });
      return;
    }
    p.line([[L, y], [R, y]], INK, 4, { arrow: true });
    s.events.forEach((e, i) => { const x = xAt(i), up = i % 2 === 0; p.circle(x, y, 12, { fill: i === n - 1 ? ACCENT : INK }); p.line([[x, y + (up ? -16 : 16)], [x, y + (up ? -110 : 110)]], MUTED, 2); p.text(e.t, x, y + (up ? 50 : -30), gw * 1.6, { s: 28, c: MUTED }); p.text(e.l, x, y + (up ? -130 : 150), gw * 1.8 - 10, { s: 30, bold: true }); });
  },
  layers(p, s) {
    const n = s.layers.length, h = Math.min(120, (B - T - 20) / n), top = T + (B - T - h * n) / 2;
    const TIP = 90, wAt = (u: number) => lerp(TIP, R - L, u);   // the pyramid's width at height u (0 = its tip, 1 = its base)
    // a stack keeps one width (a narrowing stack read as a funnel), and every label of a stack has one size
    const sw = R - L - 120, wl = s.waterline;
    if (s.ladder) {
      // a ladder: two rails and one rung per layer, the top rung first; the label sits on its rung, climbing reads upward
      const lx = W / 2 - 300, rx = W / 2 + 300, fs = oneSize(s.layers.map((l) => [l, rx - lx - 60]));
      p.line([[lx, top - 20], [lx, top + h * n + 10]], INK, 6); p.line([[rx, top - 20], [rx, top + h * n + 10]], INK, 6);
      s.layers.forEach((l, i) => { const y = top + i * h + h / 2; p.rect(lx, y - 22, rx - lx, 44, { r: 8, fill: i === 0 ? ACCENT_TINT : TINT, stroke: i === 0 ? ACCENT : INK, lw: 2 }); p.text(l, W / 2, y + fs * 0.35, rx - lx - 40, { s: fs, bold: i === 0 }); });
      arrowTo(p, rx + 70, top + h * n - 10, rx + 70, top + 10, ACCENT, 5);
      return;
    }
    if (!s.pyramid) {
      const fs = oneSize(s.layers.map((l) => [l, sw - 24]));
      s.layers.forEach((l, i) => { const y = top + i * h, below = wl !== undefined && i >= wl; box(p, W / 2, y + h / 2, sw, h - 12, l, { fill: i === 0 ? ACCENT_TINT : below ? "#e3dccd" : TINT, s: fs }); });
      if (wl !== undefined && wl > 0 && wl < n) {
        // a waterline between the layers seen and the layers under the surface (an iceberg): a wavy line across, named at both ends
        const y = top + wl * h - 6, pts: [number, number][] = []; for (let x = L; x <= R; x += 10) pts.push([x, y + 5 * Math.sin((x - L) / 18)]);
        p.line(pts, ACCENT, 4); p.text("seen", L, y - 14, 120, { s: 26, c: ACCENT, align: "left", bold: true }); p.text("hidden", L, y + 38, 160, { s: 26, c: ACCENT, align: "left", bold: true });
      }
      return;
    }
    const fsP = oneSize(s.layers.map((l, i) => [l, fitsIn(l, wAt((i + 0.3) / n) - 36) ? wAt((i + 0.3) / n) - 36 : R - (W / 2 + wAt((i + 0.5) / n) / 2) - 40]));
    s.layers.forEach((l, i) => {
      const y = top + i * h;
      const w0 = wAt(i / n), w1 = wAt((i + 1) / n), cx = W / 2;
      p.line([[cx - w0 / 2, y], [cx + w0 / 2, y], [cx + w1 / 2, y + h - 6], [cx - w1 / 2, y + h - 6]], INK, 2, { close: true, fill: i === 0 ? ACCENT_TINT : TINT });
      // a label sits inside its band only where the band is wide enough at the label's own height (a wrapped first line sits higher,
      // where the band is narrower); otherwise it stands beside the band with a short leader, never over the slanted edges
      const room = wAt((i + 0.3) / n) - 36;
      if (fitsIn(l, room)) p.text(l, cx, y + h / 2 + 8, room, { s: fsP });
      else { const ex = cx + wAt((i + 0.5) / n) / 2; p.line([[ex + 8, y + h / 2], [ex + 40, y + h / 2]], MUTED, 2); p.text(l, ex + 50, y + h / 2 + 10, R - ex - 40, { s: fsP, align: "left" }); }
    });
  },
  venn(p, s) {
    const cy = (T + B) / 2 + 10, three = s.sets.length === 3, r = three ? 210 : 240;
    const C: [number, number][] = three ? [[W / 2 - 150, cy - 90], [W / 2 + 150, cy - 90], [W / 2, cy + 140]] : [[W / 2 - 160, cy], [W / 2 + 160, cy]];
    C.forEach(([x, y]) => p.circle(x, y, r, { stroke: INK, lw: 4 }));
    const lab: [number, number][] = three ? [[W / 2 - 250, cy - 170], [W / 2 + 250, cy - 170], [W / 2, cy + 270]] : [[W / 2 - 270, cy + 10], [W / 2 + 270, cy + 10]];
    // a set's name sits inside its own part of its circle, clear of every ring: the first size from 32 down and the first nudge outward that fits
    s.sets.forEach((l, i) => { const [lx, ly] = lab[i], ux = lx - W / 2, uy = ly - cy, ul = Math.hypot(ux, uy) || 1;
      const spots = [0, -16, 16, -32, 32, -48].map((k): Spot => ({ x: lx + (ux / ul) * k, y: ly + (uy / ul) * k, align: "center" }));
      for (const s0 of [32, 30, 28, 26]) { const sp = spots.find((c) => !clashes({ x: c.x, y: c.y, s: s0, text: l, align: "center", bold: true }, p.ops, 4)); if (sp || s0 === 26) { p.ops.push({ t: "text", x: (sp ?? spots[0]).x, y: (sp ?? spots[0]).y, s: s0, c: INK, text: l, align: "center", bold: true }); break; } } });
    if (s.mid) { const my = three ? cy - 10 : cy; p.rect(W / 2 - 80, my - 26, 160, 50, { r: 25, fill: PAPER, stroke: ACCENT, lw: 2 }); p.text(s.mid, W / 2, my + 10, 150, { s: 28, c: ACCENT, bold: true }); }
  },
  axis(p, s) {
    const y = (T + B) / 2 + 80;
    p.line([[L + 20, y], [R - 20, y]], INK, 5, { arrow: true }); p.line([[R - 20, y], [L + 20, y]], INK, 5, { arrow: true });
    // the scale's two ends are where x 0 and x 1 land (the dots' span, not the arrow tips): a tick at each, its name starting there,
    // so a point at 0.95 on a 0-10 scale reads as 9.5 (NPS "Promoters 9-10" had read as 8.6 against labels at the arrow tips)
    for (const x of [L + 120, R - 120]) p.line([[x, y - 16], [x, y + 16]], INK, 3);
    p.text(s.left, L + 120, y + 60, 420, { s: 32, c: MUTED, align: "left" }); p.text(s.right, R - 120, y + 60, 420, { s: 32, c: MUTED, align: "right" });
    s.pts.forEach((q, i) => { const x = lerp(L + 120, R - 120, q.x), up = i % 2 === 0; p.circle(x, y, 14, { fill: ACCENT }); p.line([[x, y - 18], [x, y - (up ? 110 : 200)]], MUTED, 2); p.text(q.l, x, y - (up ? 128 : 218), 280, { s: 30, bold: true }); });
    if (s.arrow) { const xa = lerp(L + 120, R - 120, s.pts[s.arrow[0]].x), xb = lerp(L + 120, R - 120, s.pts[s.arrow[1]].x), pts: [number, number][] = []; for (let t = 0; t <= 1.0001; t += 0.05) pts.push([lerp(xa, xb, t), y + 26 + 70 * Math.sin(Math.PI * t)]); p.line(pts, ACCENT, 5, { arrow: true }); }   // the update: from one point to the other, under the axis
  },
  grid(p, s) {
    // signature marks: hl names the cells that carry the meaning (a chosen path, a centre, a diagonal) in the accent; heat gives
    // every cell a 0..1 strength drawn as a warm tint (a risk matrix, an evidence gap map); headers:false drops the row and column
    // names and draws the cells as frames (crazy eights, a lotus centre)
    const heads = s.headers !== false, nc = s.cols.length, nr = s.rows.length, hx = heads ? L + 230 : L, cw = (R - hx) / nc;
    const rh = Math.min(nr <= 3 ? 190 : 130, (B - T - (heads ? 70 : 10)) / nr), y0 = (heads ? T + 70 : T) + Math.max(0, (B - T - (heads ? 90 : 20) - rh * nr) / 2);
    const isHl = (i: number, j: number) => (s.hl ?? []).some(([a, b]) => a === i && b === j);
    if (heads) s.cols.forEach((c, j) => p.text(c, hx + cw * (j + 0.5), y0 - 30, cw - 16, { s: 30, bold: true }));
    const fs = oneSize((s.cells ?? []).flat().filter(Boolean).map((c) => [c, cw - 24] as [string, number]), 28);
    s.rows.forEach((r, i) => { const y = y0 + i * rh; if (heads) p.text(r, hx - 16, y + rh / 2 + 10, 220, { s: 30, bold: true, align: "right" });
      s.cols.forEach((_, j) => { const c = s.cells?.[i]?.[j] ?? "", hl = isHl(i, j), hv = s.heat?.[i]?.[j];
        p.rect(hx + cw * j + 4, y + 4, cw - 8, rh - 8, { r: 10, fill: hl ? ACCENT_TINT : hv !== undefined ? heatFill(hv) : PAPER, stroke: hl ? ACCENT : heads ? MUTED : INK, lw: hl ? 4 : heads ? 3 : 2 });
        if (c) p.text(c, hx + cw * (j + 0.5), y + rh / 2 + 10, cw - 24, { s: fs, bold: hl, c: hl ? ACCENT : INK }); }); });
  },
  funnel(p, s) {
    // with v (one count per stage) each stage's top width follows its count on a log scale, so 10,000 → 100 narrows as hard as it
    // should (widths ignored the numbers); without v the funnel tapers evenly. One label size for every stage.
    const n = s.stages.length, h = (B - T - 20) / n, cx = W / 2, MINW = 280;
    const lv = s.v?.map((v) => Math.log(Math.max(v, 1e-9))), lo = lv ? Math.min(...lv) : 0, hi = lv ? Math.max(...lv) : 1;
    const wTop = (i: number) => (lv ? lerp(MINW, R - L, hi > lo ? (lv[i] - lo) / (hi - lo) : 1) : lerp(R - L, MINW, i / n));
    const wBot = (i: number) => (i + 1 < n ? wTop(i + 1) : lv ? MINW * 0.8 : lerp(R - L, MINW, 1));
    const fs = oneSize(s.stages.map((l, i) => [l, Math.max(wBot(i), 260) - 30]));
    s.stages.forEach((l, i) => { const w0 = wTop(i), w1 = wBot(i), y = T + 10 + i * h; p.line([[cx - w0 / 2, y], [cx + w0 / 2, y], [cx + w1 / 2, y + h - 8], [cx - w1 / 2, y + h - 8]], INK, 2, { close: true, fill: i === n - 1 ? ACCENT_TINT : TINT });
      if (!s.v) { p.text(l, cx, y + h / 2 + 8, Math.max(w1, 260) - 30, { s: fs }); return; }
      p.text(l, cx, y + h / 2 - 4, Math.max(w1, 260) - 30, { s: fs }); p.text(s.v[i].toLocaleString("en-US"), cx, y + h / 2 + 30, Math.max(w1, 200) - 20, { s: 26, c: MUTED, bold: true }); });
  },
  rings(p, s) {
    const n = s.rings.length, cx = W / 2, cy = (T + B) / 2 + 10, rmax = (B - T) / 2 - 10, step = rmax / n;
    for (let i = n - 1; i >= 0; i--) { const r = step * (i + 1); if (s.square) p.rect(cx - r * 1.5, cy - r, r * 3, r * 2, { r: 18, fill: i === 0 ? ACCENT_TINT : i % 2 ? TINT : PAPER, stroke: INK, lw: 2 }); else p.circle(cx, cy, r, { fill: i === 0 ? ACCENT_TINT : i % 2 ? TINT : PAPER, stroke: INK, lw: 2 }); }
    s.rings.forEach((l, i) => p.text(l, cx, i === 0 ? cy + 10 : cy - step * i - step / 2 + 10, i === 0 ? step * 1.8 : s.square ? step * 3 * (i + 1) * 0.5 : step * 1.6 * Math.sqrt(i + 1), { s: 30, bold: i === 0 }));
  },
  network(p, s) {
    // ring layout: the nodes off the hub sit on a ring in the order that crosses the fewest links, then keeps linked nodes nearest
    // (ties keep the written order); links end at the box edges, and a directed network ([a, b] reads a → b) carries arrowheads
    const n = s.nodes.length, cx = W / 2, cy = (T + B) / 2 + 10, hub = s.hub, bh = 70, bwOf = (i: number) => (i === hub ? 260 : 230);
    for (const [a, b] of s.links) if (!(a in s.nodes) || !(b in s.nodes) || a === b) { p.problems.push(`network link [${a}, ${b}] out of range or to itself`); return; }
    const ring = s.nodes.map((_, i) => i).filter((i) => i !== hub), m = ring.length;
    const slot = (k: number): [number, number] => { const a = -Math.PI / 2 + (k * 2 * Math.PI) / m; return [cx + 400 * Math.cos(a), cy + 270 * Math.sin(a)]; };
    const posFor = (order: number[]) => { const pos: [number, number][] = []; order.forEach((node, k) => (pos[node] = slot(k))); if (hub !== undefined) pos[hub] = [cx, cy]; return pos; };
    const cross = (p1: number[], p2: number[], p3: number[], p4: number[]) => { const d = (a: number[], b: number[], c: number[]) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); return d(p1, p2, p3) * d(p1, p2, p4) < 0 && d(p3, p4, p1) * d(p3, p4, p2) < 0; };
    const cost = (pos: [number, number][]) => { let c = 0; s.links.forEach(([a, b], i) => { c += Math.hypot(pos[a][0] - pos[b][0], pos[a][1] - pos[b][1]); for (let j = i + 1; j < s.links.length; j++) { const [e, f] = s.links[j]; if (a !== e && a !== f && b !== e && b !== f && cross(pos[a], pos[b], pos[e], pos[f])) c += 1e5; } }); return c; };
    let best = ring, bestCost = cost(posFor(ring));
    const permute = (fixed: number[], rest: number[]) => { if (!rest.length) { const c = cost(posFor(fixed)); if (c < bestCost - 1e-6) { best = fixed; bestCost = c; } return; } rest.forEach((r, i) => permute([...fixed, r], [...rest.slice(0, i), ...rest.slice(i + 1)])); };
    if (m > 2) permute([ring[0]], ring.slice(1));   // the first node keeps the top slot, so turning the ring never counts as a new order
    const pos = posFor(best);
    const edge = (from: [number, number], to: [number, number], i: number, gap: number): [number, number] => { const dx = to[0] - from[0], dy = to[1] - from[1], k = Math.min((bwOf(i) / 2 + gap) / Math.max(Math.abs(dx), 1e-6), (bh / 2 + gap) / Math.max(Math.abs(dy), 1e-6)); return [from[0] + dx * k, from[1] + dy * k]; };
    for (const [a, b] of s.links) p.line([edge(pos[a], pos[b], a, 6), edge(pos[b], pos[a], b, s.directed ? 10 : 6)], MUTED, 3, { arrow: !!s.directed });
    s.nodes.forEach((l, i) => box(p, pos[i][0], pos[i][1], bwOf(i), bh, l, { fill: i === hub ? ACCENT_TINT : TINT, s: 28 }));
  },
  curve(p, s) {
    const x0 = L + 30, x1 = R - 20, y0 = T + 20, y1 = B - 70;
    p.line([[x0, y1], [x0, y0]], INK, 3, { arrow: true }); p.line([[x0, y1], [x1, y1]], INK, 3, { arrow: true });
    p.text(s.x, x1, y1 + 46, 600, { s: 28, c: MUTED, align: "right" }); p.text(s.y, x0 + 20, y0 + 14, 600, { s: 28, c: MUTED, align: "left" });
    const f = (t: number) => curveAt(s.shape, t, s.k, s.floor);
    if (s.shape === "arch") { const zy = lerp(y1 - 22, y0 + 80, ARCH_ZERO); p.line([[x0, zy], [x1 - 20, zy]], MUTED, 2, { dash: true }); p.text("0", x0 - 14, zy + 10, 40, { s: 26, c: MUTED, align: "right" }); }
    const pts: [number, number][] = []; for (let t = 0; t <= 1.0001; t += 0.02) pts.push([lerp(x0 + 10, x1 - 30, t), lerp(y1 - 22, y0 + 80, f(t))]);
    if (s.lay === 1) p.line([...pts, [pts[pts.length - 1][0], y1 - 22], [pts[0][0], y1 - 22]], ACCENT, 1, { close: true, fill: ACCENT_TINT });   // lay 1: the area under the curve filled
    p.line(pts, ACCENT, 6);
    // a mark's label takes the first spot (above-left first, as before) whose box stays clear of the curve, the other labels and the plot edge
    const dense: [number, number][] = []; for (let t = 0; t <= 1.0001; t += 0.004) dense.push([lerp(x0 + 10, x1 - 30, t), lerp(y1 - 22, y0 + 80, f(t))]);
    const taken: number[][] = (s.marks ?? []).map((m) => { const x = lerp(x0 + 10, x1 - 30, m.x), y = lerp(y1 - 22, y0 + 80, f(m.x)); return [x - 14, y - 14, x + 14, y + 14]; }).concat([[x0 + 20, y0 - 14, x0 + 20 + textWidth(s.y, 28), y0 + 22]]);   // the dots and the y-axis name
    const clear = (b: number[]) => b[0] >= x0 + 6 && b[2] <= W - 10 && b[1] >= y0 && b[3] <= y1 - 4 && !dense.some(([px, py]) => px > b[0] - 10 && px < b[2] + 10 && py > b[1] - 10 && py < b[3] + 10) && !taken.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]);
    for (const m of s.marks ?? []) {
      const x = lerp(x0 + 10, x1 - 30, m.x), y = lerp(y1 - 22, y0 + 80, f(m.x)), tw = textWidth(m.l, 28);
      const spots: { tx: number; ty: number; align: "left" | "right" | "center" }[] = [
        m.x < 0.15 ? { tx: x + 22, ty: y - 24, align: "left" } : { tx: x - 22, ty: y - 24, align: "right" },
        { tx: x + 22, ty: y - 24, align: "left" }, { tx: x - 22, ty: y - 24, align: "right" }, { tx: x, ty: y - 30, align: "center" },
        { tx: x + 22, ty: y + 44, align: "left" }, { tx: x - 22, ty: y + 44, align: "right" }, { tx: x, ty: y + 52, align: "center" },
        { tx: x + 26, ty: y + 10, align: "left" }, { tx: x - 26, ty: y + 10, align: "right" },
        { tx: x - 30, ty: y - 40, align: "left" }, { tx: x + 30, ty: y - 40, align: "right" }, { tx: x - 30, ty: y - 54, align: "left" }, { tx: x + 30, ty: y - 54, align: "right" }, { tx: x + 22, ty: y - 64, align: "left" }, { tx: x - 22, ty: y - 64, align: "right" }, { tx: x + 22, ty: y - 100, align: "left" }, { tx: x - 22, ty: y - 100, align: "right" },   // steps higher, for a dot on a flat tail whose label would run into the rise
      ];
      const boxOf = (sp: (typeof spots)[number]) => { const l = sp.align === "left" ? sp.tx : sp.align === "right" ? sp.tx - tw : sp.tx - tw / 2; return [l, sp.ty - 24, l + tw, sp.ty + 6]; };
      const sp = spots.find((c) => clear(boxOf(c)) && !clashes({ x: c.tx, y: c.ty, s: 28, text: m.l, align: c.align, bold: true }, p.ops, 2)) ?? spots.find((c) => clear(boxOf(c))) ?? spots[0];
      taken.push(boxOf(sp)); p.circle(x, y, 12, { fill: INK }); p.text(m.l, sp.tx, sp.ty, 300, { s: 28, align: sp.align, bold: true });
      if (sp.ty <= y - 64) p.line([[x, y - 14], [sp.align === "right" ? sp.tx - 8 : sp.tx + 8, sp.ty + 10]], MUTED, 2);   // a label lifted off its dot keeps a short leader down to it
    }
  },
  radar(p, s) {
    const n = s.axes.length, cx = W / 2, cy = (T + B) / 2 + 20, r = 280;
    const at = (i: number, k: number) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; return [cx + r * k * Math.cos(a), cy + r * k * Math.sin(a)] as [number, number]; };
    for (const k of [0.33, 0.66, 1]) p.line(s.axes.map((_, i) => at(i, k)), TINT, 3, { close: true });
    s.axes.forEach((l, i) => { p.line([[cx, cy], at(i, 1)], MUTED, 2); const [x, y] = at(i, 1.2); p.text(l, x, y + 10, 240, { s: 28, bold: true }); });
    p.line(s.v.map((v, i) => at(i, Math.max(0.05, Math.min(1, v)))), ACCENT, 4, { close: true, fill: "rgba(184,116,76,0.18)" });
  },
  swim(p, s) {
    const n = s.lanes.length, lh = (B - T - 10) / n, hx = L + 180, m = s.steps.length, gw = (R - hx) / m;
    s.lanes.forEach((l, i) => { const y = T + i * lh; p.rect(L, y, R - L, lh - 6, { fill: i % 2 ? PAPER : TINT, r: 10 }); p.text(l, L + 88, y + lh / 2 + 10, 160, { s: 28, bold: true }); });
    s.steps.forEach((st, i) => { const x = hx + gw * (i + 0.5), y = T + st.lane * lh + lh / 2 - 3, bw = gw - 30; box(p, x, y, bw, Math.min(80, lh - 30), st.l, { fill: PAPER, stroke: i === m - 1 ? ACCENT : INK, s: 26 }); if (i < m - 1) { const nx = hx + gw * (i + 1.5), ny = T + s.steps[i + 1].lane * lh + lh / 2 - 3; p.line([[x + bw / 2, y], [(x + nx) / 2, y], [(x + nx) / 2, ny], [nx - bw / 2, ny]], MUTED, 3, { arrow: true }); } });
  },
  bars(p, s) {
    // labels in a left column, one zero line, one scale for both sides; a bar's value and tag sit just past its own far end, on its own
    // side of the zero line (a force-field's "restraining" never sits among the driving ones), so negatives get a gutter left of them too
    const n = s.items.length, rh = Math.min(150, (B - T - 40) / n), end = R - 250;
    const maxP = Math.max(0, ...s.items.map((i) => i.v)), maxN = Math.max(0, ...s.items.map((i) => -i.v)), lab = L + 280 + (maxN > 0 ? 200 : 0);
    const k = (end - lab) / Math.max(maxP + maxN, 1), z = lab + maxN * k;
    p.line([[z, T + 10], [z, T + 30 + rh * n]], INK, 3);
    s.items.forEach((it, i) => { const y = T + 30 + i * rh + rh / 2, w = Math.abs(it.v) * k, neg = it.v < 0, x = neg ? z - w : z, tx = neg ? x - 16 : z + w + 16;
      const side = { align: (neg ? "right" : "left") as "left" | "right" }, room = neg ? tx - (L + 280) : R - tx;
      p.rect(x, y - rh * 0.28, w, rh * 0.56, { r: 8, fill: it.weak ? TINT : ACCENT_TINT, stroke: it.weak ? MUTED : ACCENT, lw: 2 });
      p.text(it.l, L, y + 10, 260, { s: 30, bold: true, align: "left" });
      p.text(`${it.v > 0 && maxN > 0 ? "+" : ""}${it.v}${s.unit ?? ""}`, tx, y + (it.tag ? 0 : 10), Math.min(200, room), { s: 32, ...side, c: it.weak ? MUTED : INK, bold: true });
      if (it.tag) p.text(it.tag, tx, y + 34, room, { s: 26, c: MUTED, ...side }); });
  },
  links(p, s) {
    // Bipartite "what rests on what". More than 4 crossing arrows reads badly, so it becomes a dot matrix.
    let cross = 0; for (const x of s.links) for (const y of s.links) if ((x.a - y.a) * (x.b - y.b) < 0) cross++;
    if (cross / 2 > 4) {
      const lab = L + 250, cw = (R - lab) / s.right.length, rh = Math.min(130, (B - T - 160) / s.left.length), y0 = T + 120;
      s.right.forEach((r, j) => p.text(r, lab + cw * (j + 0.5), T + 56, cw - 4, { s: 28, bold: true }));
      s.left.forEach((l, i) => { const y = y0 + i * rh + rh / 2; p.rect(L, y - rh / 2 + 4, R - L, rh - 8, { r: 12, fill: i % 2 ? PAPER : TINT }); p.text(l, lab - 20, y + 10, lab - L - 24, { s: 28, bold: true, align: "right" }); });
      for (const k of s.links) { const x = lab + cw * (k.b + 0.5), y = y0 + k.a * rh + rh / 2; p.circle(x, y, 20, k.weak ? { stroke: MUTED, lw: 3, fill: PAPER } : { fill: ACCENT }); }
      if (s.note) p.text(s.note, W / 2, B + 20, R - L, { s: 28, c: ACCENT, bold: true });
      return;
    }
    const lx = L + 170, rx = R - 190, yl = (i: number, n: number) => T + 60 + (i + 0.5) * ((B - T - 100) / n);
    for (const k of s.links) { const a = [lx + 160, yl(k.a, s.left.length)] as [number, number], b = [rx - 160, yl(k.b, s.right.length)] as [number, number]; p.line([a, b], k.weak ? MUTED : INK, k.weak ? 2 : 3, { dash: k.weak, arrow: true }); }
    s.left.forEach((l, i) => box(p, lx, yl(i, s.left.length), 320, 76, l, { fill: TINT, s: 28 }));
    s.right.forEach((l, i) => box(p, rx, yl(i, s.right.length), 320, 70, l, { fill: PAPER, stroke: INK, s: 28 }));
    if (s.note) p.text(s.note, W / 2, B + 20, R - L, { s: 28, c: ACCENT, bold: true });
  },
  treemap(p, s) {
    // a balanced split (the items, largest first, cut into two groups of near-equal sum along the longer side, again and again)
    // keeps cells close to square. Every cell's area follows its value exactly. A cell too small for its name and value on one line
    // gets them below the map, on one line with the unit, joined to the cell by a leader.
    const items = [...s.items].sort((a, b) => (s.lay === 2 ? a.v - b.v : b.v - a.v)), unit = s.unit ?? "", one = (it: { l: string; v: number }) => `${it.l} ${it.v}${unit}`;
    const layout = (h0: number) => { const cells: { it: (typeof items)[number]; x: number; y: number; w: number; h: number }[] = [];
      const split = (list: typeof items, x: number, y: number, w: number, h: number, turn = false) => {
        if (list.length === 1) { cells.push({ it: list[0], x, y, w, h }); return; }
        const tot = list.reduce((a, i) => a + i.v, 0); let acc = 0, cut = 1;
        for (let k = 0, best = Infinity; k < list.length - 1; k++) { acc += list[k].v; if (Math.abs(acc - tot / 2) < best) { best = Math.abs(acc - tot / 2); cut = k + 1; } }   // the cut nearest half
        const a = list.slice(0, cut), b = list.slice(cut), fa = a.reduce((t, i) => t + i.v, 0) / tot;
        if ((w >= h) !== turn) { split(a, x, y, w * fa, h); split(b, x + w * fa, y, w * (1 - fa), h); } else { split(a, x, y, w, h * fa); split(b, x, y + h * fa, w, h * (1 - fa)); }
      };
      split(items, L, T, R - L, h0, s.lay === 1 || s.lay === 2); return cells; };   // lay 1 and 2 (main): the first cut turned
    const inside = (c: { it: (typeof items)[number]; w: number; h: number }) => (c.w > 150 && c.h > 90 && fitsIn(c.it.l, c.w - 30)) || (c.h >= 44 && textWidth(one(c.it), 26) <= c.w - 24) || (c.h >= 84 && textWidth(c.it.l, 26) <= c.w - 24 && textWidth(`${c.it.v}${unit}`, 26) <= c.w - 24);
    let cells = layout(B - T - 10); const outside = cells.some((c) => !inside(c)); if (outside) cells = layout(B - T - 80);
    cells.forEach(({ it, x, y, w: rw, h: rh }, i) => {
      const first = it === items[0];
      p.rect(x + 4, y + 4, Math.max(rw - 8, 2), Math.max(rh - 8, 2), { r: Math.min(12, rw / 4, rh / 4), fill: first ? ACCENT_TINT : i % 2 ? TINT : PAPER, stroke: first ? ACCENT : INK, lw: 2 });
      if (rw > 150 && rh > 90 && fitsIn(it.l, rw - 30)) { p.text(it.l, x + rw / 2, y + rh / 2 - 6, rw - 30, { s: 30, bold: true }); p.text(`${it.v}${unit}`, x + rw / 2, y + rh / 2 + 34, rw - 30, { s: 28, c: MUTED }); }
      else if (rh >= 44 && textWidth(one(it), 26) <= rw - 24) p.text(one(it), x + rw / 2, y + rh / 2 + 10, rw - 24, { s: 26 });
      else if (rh >= 84 && textWidth(it.l, 26) <= rw - 24 && textWidth(`${it.v}${unit}`, 26) <= rw - 24) { p.text(it.l, x + rw / 2, y + rh / 2 - 6, rw - 24, { s: 26, bold: true }); p.text(`${it.v}${unit}`, x + rw / 2, y + rh / 2 + 26, rw - 24, { s: 26, c: MUTED }); }
    });
    // the cells too small to hold their words: a dot in the cell, a leader down past the map, the words on one line below it
    if (outside) cells.filter((c) => !inside(c)).forEach((c) => { const cx = c.x + c.w / 2, mb = B - 80, ly = B - 8, tw = textWidth(one(c.it), 28);
      const tx = Math.min(Math.max(cx, L + tw / 2), R - tw / 2);
      p.circle(cx, c.y + c.h / 2, 6, { fill: INK }); p.line([[cx, c.y + c.h / 2 + 8], [cx, mb + 8], [tx, ly - 30]], MUTED, 2);
      p.text(one(c.it), tx, ly, R - L, { s: 28, bold: true }); });
  },
  gantt(p, s) {
    // a range whose end comes before its start in the calendar wraps the year end: dates before the start month count in the next year
    const raw = (d: string) => { const [m, dd] = d.split("-").map(Number); return m * 31 + dd; }, wrap = raw(s.end) < raw(s.start), day = (d: string) => raw(d) + (wrap && raw(d) < raw(s.start) ? 12 * 31 : 0);
    const d0 = day(s.start), d1 = day(s.end), lab = L + 380, n = s.rows.length, rh = Math.min(110, (B - T - 60) / n);
    const X = (d: string) => lerp(lab, R - 20, (day(d) - d0) / Math.max(d1 - d0, 1));
    // a dated axis, one tick and a faint grid line at each month's start, and square-ended bars, so a schedule never reads as a bar chart
    const ay = T + 20 + rh * n, MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], m0 = Number(s.start.slice(0, 2)), m1 = Number(s.end.slice(0, 2));
    const months = Array.from({ length: Math.max(0, m1 - m0 + 1 + (wrap ? 12 : 0)) }, (_, k) => ((m0 + k - 1) % 12) + 1).filter((m) => day(`${String(m).padStart(2, "0")}-01`) >= d0 && day(`${String(m).padStart(2, "0")}-01`) <= d1);
    const ticks = months.map((m) => [m, X(`${String(m).padStart(2, "0")}-01`)] as const);
    for (const [, x] of ticks) p.line([[x, T + 10], [x, ay]], TINT, 2);
    p.line([[lab, ay], [R - 20, ay]], INK, 3);
    // the spec's own start and end dates stay printed under the axis ends (a row below the month names when there are months)
    { const dy = ticks.length < 2 ? 40 : 74; p.text(s.start, lab, ay + dy, 150, { s: 26, c: MUTED, align: "left" }); p.text(s.end, R - 20, ay + dy, 150, { s: 26, c: MUTED, align: "right" }); }
    ticks.forEach(([m, x], k) => { p.line([[x, ay], [x, ay + 12]], INK, 3); const nx = k + 1 < ticks.length ? ticks[k + 1][1] : X(s.end); if (nx - x >= 56) p.text(MON[m - 1], (x + nx) / 2, ay + 42, nx - x, { s: 26, c: MUTED, bold: true }); });
    s.rows.forEach((r, i) => { const y = T + 20 + i * rh + rh / 2, xa = X(r.from), xb = Math.max(X(r.to), xa + 14);
      p.text(r.l, lab - 20, y + 10, lab - L - 20, { s: 28, bold: i === 0, align: "right" });
      p.rect(xa, y - rh * 0.25, xb - xa, rh * 0.5, { r: 3, fill: i === 0 ? ACCENT_TINT : TINT, stroke: i === 0 ? ACCENT : MUTED, lw: 2 });
      if (r.n) p.text(r.n, xb - xa > 90 ? (xa + xb) / 2 : xb + 14, y + 10, 120, { s: 26, bold: true, align: xb - xa > 90 ? "center" : "left" }); });
  },
  board(p, s) {
    // the accent goes only on the column the spec names as key (it was always the last, so "Won't" and "Cons" looked like the
    // goal); each column is as tall as its cards, and every card of a board has one label size
    const n = s.cols.length, cw = (R - L) / n, most = Math.max(1, ...s.cols.map((c) => c.cards.length)), fs = oneSize(s.cols.flatMap((c) => c.cards.map((x) => [x, cw - 84] as [string, number])), 28);
    s.cols.forEach((c, j) => { const x = L + j * cw, key = j === s.key, ch = Math.min(B - T - 10, 100 + Math.max(c.cards.length, 1) * 108); p.rect(x + 8, T, cw - 16, most ? ch : B - T - 10, { r: 16, fill: key ? ACCENT_TINT : TINT, stroke: key ? ACCENT : undefined, lw: 3 });
      p.text(s.wip ? `${c.l} · ${c.cards.length}` : c.l, x + cw / 2, T + 50, cw - 40, { s: 30, bold: true, c: key ? ACCENT : INK });
      c.cards.forEach((card, k) => box(p, x + cw / 2, T + 130 + k * 108, cw - 60, 84, card, { fill: PAPER, stroke: key ? ACCENT : undefined, s: fs })); });
  },
  mindmap(p, s) {
    // centre topic, branches split left and right on curves, each branch's items fan out beyond it (not a symmetric star)
    const cx = W / 2, cy = (T + B) / 2 + 10, n = s.branches.length, right = s.branches.slice(0, Math.ceil(n / 2)), left = s.branches.slice(Math.ceil(n / 2));
    const side = (list: typeof s.branches, dir: 1 | -1) => list.forEach((b, i) => {
      const y = T + 30 + (i + 0.5) * ((B - T - 60) / list.length), bx = cx + dir * 200, items = b.k ?? [], top = y - items.length * 17;
      const pts: [number, number][] = []; for (let t = 0; t <= 1.001; t += 0.1) pts.push([lerp(cx + dir * 110, bx - dir * 14, t), lerp(cy, top, t * t * (3 - 2 * t))]);
      p.line(pts, i % 2 ? MUTED : ACCENT, 5);
      p.text(b.l, bx, top + 10, R - 200 - cx, { s: 30, bold: true, align: dir > 0 ? "left" : "right" });
      items.forEach((it, j) => { const iy = top + 48 + j * 36; p.line([[bx + dir * 6, top + 22], [bx + dir * 6, iy - 8], [bx + dir * 18, iy - 8]], MUTED, 2); p.text(it, bx + dir * 28, iy, R - 230 - cx, { s: 26, c: MUTED, align: dir > 0 ? "left" : "right" }); });
    });
    side(right, 1); side(left, -1);
    p.rect(cx - 120, cy - 44, 240, 88, { r: 44, fill: ACCENT_TINT, stroke: ACCENT, lw: 3 }); p.text(s.center, cx, cy + 11, 220, { s: 32, bold: true });
  },
  xyz(p, s) {
    // the flat (export) view of a three-axis space: an oblique projection, x to the right, y up, z going back; each point stands on
    // the floor (the x-z plane) with a dashed stem so its depth reads. The room draws the same spec as a real 3D object (src/xyz3d.tsx).
    const O: [number, number] = [L + 260, B - 130], EX = [560, 0], EY = [0, -380], EZ = [240, -150];
    const P = (x: number, y: number, z: number): [number, number] => [O[0] + x * EX[0] + y * EY[0] + z * EZ[0], O[1] + x * EX[1] + y * EY[1] + z * EZ[1]];
    for (const t of [0.25, 0.5, 0.75, 1]) { p.line([P(t, 0, 0), P(t, 0, 1)], TINT, 2); p.line([P(0, 0, t), P(1, 0, t)], TINT, 2); p.line([P(0, t, 0), P(0, t, 1)], TINT, 2); p.line([P(0, 0, t), P(0, 1, t)], TINT, 2); }
    p.line([O, P(1.12, 0, 0)], INK, 4, { arrow: true }); p.line([O, P(0, 1.1, 0)], INK, 4, { arrow: true }); p.line([O, P(0, 0, 1.18)], INK, 4, { arrow: true });
    const [xe, ye, ze] = [P(1.12, 0, 0), P(0, 1.1, 0), P(0, 0, 1.18)];
    const box = (x: number, y: number, w: number, align: "left" | "right" | "center", s = 30) => { const l = align === "left" ? x : align === "right" ? x - w : x - w / 2; return [l, y - s * 0.8, l + w, y + s * 0.25]; };
    const tops = (s.pts ?? []).map((q) => P(q.x, q.y, q.z));
    const taken: number[][] = [...tops.map(([x, y]) => [x - 16, y - 16, x + 16, y + 16])];
    for (const end of [xe, ye, ze]) for (let t = 0.05; t <= 1; t += 0.05) { const x = lerp(O[0], end[0], t), y = lerp(O[1], end[1], t); taken.push([x - 6, y - 6, x + 6, y + 6]); }   // labels keep off the axes too
    const free = (b: number[]) => b[0] >= L - 20 && b[2] <= W - 12 && b[1] >= T - 20 && b[3] <= H - 10 && !taken.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]);
    // every stem first and every dot over them, so a stem passes behind a dot rather than across it; labels keep off the stems too
    (s.pts ?? []).forEach((q, i) => { const foot = P(q.x, 0, q.z), top = tops[i]; p.line([foot, top], MUTED, 2, { dash: true }); p.circle(foot[0], foot[1], 6, { fill: MUTED });
      for (let t = 0; t <= 1; t += 0.05) { const x = lerp(foot[0], top[0], t), y = lerp(foot[1], top[1], t); taken.push([x - 5, y - 5, x + 5, y + 5]); } });
    for (const top of tops) p.circle(top[0], top[1], 13, { fill: ACCENT, stroke: PAPER, lw: 3 });
    // the axis names are placed after the stems, each at the first spot that keeps off every stem, dot and earlier name (a stem used to cross a name)
    const axisSpots: [string, [number, number, "left" | "right"][]][] = [[s.x, [[xe[0], xe[1] + 50, "right"], [xe[0], xe[1] + 92, "right"], [xe[0] - 40, xe[1] + 50, "right"], [xe[0], xe[1] - 30, "right"]]], [s.y, [[ye[0] + 22, ye[1] + 12, "left"], [ye[0] + 22, ye[1] - 24, "left"], [ye[0] - 22, ye[1] + 12, "right"], [ye[0] + 22, ye[1] + 52, "left"]]], [s.z, [[ze[0] + 20, ze[1] - 2, "left"], [ze[0] + 20, ze[1] + 40, "left"], [ze[0] + 20, ze[1] - 40, "left"], [ze[0] - 24, ze[1] - 30, "right"]]]];
    for (const [name, spots] of axisSpots) { const w = textWidth(name, 30), [tx, ty, al] = spots.find(([x, y, a]) => free(box(x, y, w, a, 30))) ?? spots[0]; taken.push(box(tx, ty, w, al, 30)); p.text(name, tx, ty, 520, { s: 30, c: MUTED, align: al, bold: true }); }
    (s.pts ?? []).forEach((q, i) => {
      const top = tops[i], tw = textWidth(q.l, 28);
      // the label takes the first free spot round its point: right, left, above, below
      const spots: [number, number, "left" | "right" | "center"][] = [[top[0] + 22, top[1] - 12, "left"], [top[0] - 22, top[1] - 12, "right"], [top[0], top[1] - 28, "center"], [top[0], top[1] + 46, "center"], [top[0] + 22, top[1] + 30, "left"], [top[0] - 22, top[1] + 30, "right"]];
      const [tx, ty, align] = spots.find(([x, y, a]) => free(box(x, y, tw, a, 28)) && !clashes({ x, y, s: 28, text: q.l, align: a, bold: true }, p.ops, 2)) ?? spots.find(([x, y, a]) => free(box(x, y, tw, a, 28))) ?? spots[0];
      taken.push(box(tx, ty, tw, align, 28)); p.text(q.l, tx, ty, 320, { s: 28, align, bold: true });
    });
  },
  system(p, s) {
    const rows = s.layers.map((l) => Math.ceil(l.parts.length / 5)), extra = (s.loop ? 1 : 0) + (s.links?.length ? 1 : 0);
    const rowH = Math.min(120, (B - T - 20 - s.layers.length * 50 - extra * 50) / Math.max(1, rows.reduce((a, b) => a + b, 0)));
    let y = T + 10;
    s.layers.forEach((l) => {
      p.text(l.name, L, y + 30, R - L, { s: 30, align: "left", bold: true, c: ACCENT }); y += 50;
      for (let r = 0; r * 5 < l.parts.length; r++) {
        const row = l.parts.slice(r * 5, r * 5 + 5), bw = (R - L) / 5;
        row.forEach((q, i) => box(p, L + bw * i + bw / 2, y + rowH / 2, bw - 16, rowH - 16, q.inside ? q.l + " +" : q.l, { s: 26, stroke: q.inside ? ACCENT : undefined }));
        y += rowH;
      }
    });
    if (s.loop) { p.text(`${s.loop.name}: ${s.loop.steps.join(" → ")} ↺`, L, y + 36, R - L, { s: 28, align: "left" }); y += 50; }
    if (s.links?.length) p.text(`${s.links.length} links, drawn in 3D`, L, y + 36, R - L, { s: 26, align: "left", c: MUTED });
  },
  table(p, s) {
    // floor: every word 26 px. The plan squeezes columns toward two lines and refuses a table that would need smaller words.
    const pl = tablePlan(s, MIN_FONT, R - L, B - T, { padX: 10, padY: 7, gap: 6 }); p.problems.push(...pl.problems);
    let y = T; const x0 = L + (R - L - pl.w) / 2;
    pl.lines.forEach((row, i) => {
      const h = pl.rowH[i]; let x = x0;
      row.forEach((ls, j) => {
        p.rect(x, y, pl.colW[j], h, { r: 10, fill: i === 0 ? ACCENT_TINT : TINT });
        ls.forEach((l, k) => p.ops.push({ t: "text", x: x + pl.colW[j] / 2, y: y + h / 2 + (k - (ls.length - 1) / 2) * MIN_FONT * 1.2 + MIN_FONT * 0.35, s: MIN_FONT, c: i === 0 ? ACCENT : INK, text: l, align: "center", bold: i === 0 || j === 0 }));
        x += pl.colW[j] + 6;
      });
      y += h + 6;
    });
  },
  model(p, s) {
    // the model's own numbers drawn by typed code (src/models.ts): a big answer, one picture of it, three readouts. Same layout for every kind.
    const r = computeModel(s), mn = money;
    p.text(r.headline, L, 215, R - L, { s: 72, align: "left", bold: true, c: ACCENT });
    p.text(r.sub, L, 275, R - L, { s: 30, align: "left", c: MUTED });
    if (r.bars) {
      const x0 = L + 440, top = Math.max(...r.bars.map((b) => b.v), 1), wMax = R - 210 - x0;
      r.bars.forEach((b, i) => { const y = 400 + i * 120, w = Math.max(3, (b.v / top) * wMax);
        p.text(b.l, L, y + 10, 420, { s: 28, align: "left", bold: !!b.mark, c: b.mark ? INK : MUTED });
        p.rect(x0, y - 30, w, 60, { r: 8, fill: b.mark ? ACCENT : TINT, stroke: b.mark ? undefined : MUTED, lw: 2 });
        p.text(mn(b.v), x0 + w + 16, y + 10, 190, { s: 30, align: "left", bold: !!b.mark }); });
    }
    if (r.scene) {
      // a cross-section: ground on top, rock below, the sensor at its depth (the depth slider moves it), the hollow above it (the size slider grows it, drawn larger than true
      // scale so a 10 m hollow still shows), and the cone of muons between them. Depth 250..1000 m maps to 190 px of travel, and even the biggest hollow at the shallowest depth stays under the ground line.
      const cx = W / 2, ground = 345, sy = ground + 160 + ((r.scene.depth - 250) / 750) * 190, hr = 9 + r.scene.size * 0.36, hy = sy - 90;
      p.rect(L + 40, ground, R - L - 80, 722 - ground, { fill: TINT });
      p.line([[L + 40, ground], [R - 40, ground]], INK, 4);
      p.text("Ground level", R - 50, ground - 12, 300, { s: 26, align: "right", c: MUTED });
      p.line([[cx - 60, sy - 14], [cx - hr, hy]], ACCENT, 3, { dash: true }); p.line([[cx + 60, sy - 14], [cx + hr, hy]], ACCENT, 3, { dash: true });
      p.circle(cx, hy, hr, { fill: PAPER, stroke: ACCENT, lw: 5 });
      p.rect(cx - 60, sy - 14, 120, 28, { r: 6, fill: INK });
      const ax = L + 100; p.line([[ax, ground + 6], [ax, sy - 6]], MUTED, 3, { arrow: true });
      p.text(`${Math.round(r.scene.depth)} m down`, ax + 18, (ground + sy) / 2 + 9, 260, { s: 28, align: "left", bold: true });
      p.text(`Hollow, ${Math.round(r.scene.size)} m across`, cx + hr + 24, hy + 9, 380, { s: 28, align: "left", bold: true, c: ACCENT });
      p.text("Sensor", cx + 84, sy + 9, 200, { s: 28, align: "left", bold: true });
      p.text("Hollow drawn larger than true scale", R - 50, ground + 40, 520, { s: 26, align: "right", c: MUTED });
      if (r.scene.note) p.text(r.scene.note, L, 316, 760, { s: 26, align: "left", c: MUTED });   // under the answer: in the rock it met the Sensor label
    }
    if (r.path && r.ref) {
      const gx = L + 40, gy = 590, pw = R - 40 - gx, ph = 250, all = [...r.path, ...r.ref];
      const mx = Math.max(...all.map((q) => q[0]), 1) * 1.04, my = Math.max(...all.map((q) => q[1]), 1) * 1.15, k = Math.min(pw / mx, ph / my);
      const at = (q: [number, number]): [number, number] => [gx + q[0] * k, gy - q[1] * k];
      p.line([[gx - 20, gy], [R - 20, gy]], INK, 3);
      p.line(r.ref.map(at), MUTED, 3, { dash: true }); p.line(r.path.map(at), ACCENT, 7);
      const land = at(r.path[r.path.length - 1]), top = at(r.path.reduce((a, q) => (q[1] > a[1] ? q : a)));
      p.circle(land[0], land[1], 12, { fill: ACCENT, stroke: PAPER, lw: 3 });
      // the peak dot is left out when it would sit on the landing dot or graze the ground line (a flat or slow shot peaks within a few px of the ground):
      // the landing dot already marks the arc, and a dot a few px off the axis reads as on it
      if (Math.hypot(land[0] - top[0], land[1] - top[1]) >= 12 + 10 && gy - top[1] >= 10 + 3 + 4 + 4) p.circle(top[0], top[1], 10, { fill: INK, stroke: PAPER, lw: 3 });
      p.text(`range ${(r.range ?? 0).toFixed(1)} m`, land[0], gy + 46, 220, { s: 28, bold: true });
      p.line([[L + 40, 700], [L + 100, 700]], ACCENT, 7); p.text("your shot", L + 116, 710, 200, { s: 26, align: "left", c: MUTED });
      p.line([[L + 340, 700], [L + 400, 700]], MUTED, 3, { dash: true }); p.text("45 degrees, same speed", L + 416, 710, 420, { s: 26, align: "left", c: MUTED });
    }
    r.lines.forEach((ln, i) => { const x = L + i * 350; p.text(ln.l, x, 770, 330, { s: 26, align: "left", c: MUTED }); p.text(ln.v, x, 825, 330, { s: 40, align: "left", bold: true }); });
  },
};

// ---------- painters ----------
export function paintCanvas(ctx: CanvasRenderingContext2D, ops: Op[]) {
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  for (const o of ops) {
    if (o.t === "rect") { ctx.beginPath(); ctx.roundRect(o.x, o.y, o.w, o.h, o.r ?? 0); if (o.fill) { ctx.fillStyle = o.fill; ctx.fill(); } if (o.stroke) { ctx.strokeStyle = o.stroke; ctx.lineWidth = o.lw ?? 2; ctx.stroke(); } }
    else if (o.t === "circle") { ctx.beginPath(); ctx.arc(o.x, o.y, o.r, 0, Math.PI * 2); if (o.fill) { ctx.fillStyle = o.fill; ctx.fill(); } if (o.stroke) { ctx.strokeStyle = o.stroke; ctx.lineWidth = o.lw ?? 2; ctx.stroke(); } }
    else if (o.t === "text") { ctx.fillStyle = o.c; ctx.textAlign = o.align; ctx.font = `${o.bold ? 600 : 400} ${o.s}px ${FONT}`; if (o.rot) { ctx.save(); ctx.translate(o.x, o.y); ctx.rotate(o.rot); ctx.fillText(o.text, 0, 0); ctx.restore(); } else ctx.fillText(o.text, o.x, o.y); }
    else {
      ctx.beginPath(); ctx.setLineDash(o.dash ? [10, 10] : []); o.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); if (o.close) ctx.closePath(); if (o.fill) { ctx.fillStyle = o.fill; ctx.fill(); } ctx.strokeStyle = o.c; ctx.lineWidth = o.w; ctx.stroke(); ctx.setLineDash([]);
      if (o.arrow && o.pts.length > 1) { const [a, b] = [o.pts[o.pts.length - 2], o.pts[o.pts.length - 1]], ang = Math.atan2(b[1] - a[1], b[0] - a[0]), h = 10 + o.w * 3; ctx.beginPath(); ctx.moveTo(b[0], b[1]); ctx.lineTo(b[0] - h * Math.cos(ang - 0.45), b[1] - h * Math.sin(ang - 0.45)); ctx.lineTo(b[0] - h * Math.cos(ang + 0.45), b[1] - h * Math.sin(ang + 0.45)); ctx.closePath(); ctx.fillStyle = o.c; ctx.fill(); }
    }
  }
}

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export function toSVG(ops: Op[]): string {
  const out: string[] = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Helvetica, Arial, sans-serif">`];
  for (const o of ops) {
    if (o.t === "rect") out.push(`<rect x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" rx="${o.r ?? 0}" fill="${o.fill ?? "none"}" stroke="${o.stroke ?? "none"}" stroke-width="${o.lw ?? 2}"/>`);
    else if (o.t === "circle") out.push(`<circle cx="${o.x}" cy="${o.y}" r="${o.r}" fill="${o.fill ?? "none"}" stroke="${o.stroke ?? "none"}" stroke-width="${o.lw ?? 2}"/>`);
    else if (o.t === "text") out.push(`<text x="${o.x}" y="${o.y}" font-size="${o.s}" fill="${o.c}" font-weight="${o.bold ? 600 : 400}" text-anchor="${o.align === "left" ? "start" : o.align === "right" ? "end" : "middle"}"${o.rot ? ` transform="rotate(${(o.rot * 180) / Math.PI} ${o.x} ${o.y})"` : ""}>${esc(o.text)}</text>`);
    else {
      const d = o.pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ") + (o.close ? " Z" : "");
      out.push(`<path d="${d}" fill="${o.fill ?? "none"}" stroke="${o.c}" stroke-width="${o.w}" stroke-linecap="round" stroke-linejoin="round"${o.dash ? ' stroke-dasharray="10 10"' : ""}/>`);
      if (o.arrow && o.pts.length > 1) { const [a, b] = [o.pts[o.pts.length - 2], o.pts[o.pts.length - 1]], ang = Math.atan2(b[1] - a[1], b[0] - a[0]), h = 10 + o.w * 3; out.push(`<path d="M${b[0]} ${b[1]} L${b[0] - h * Math.cos(ang - 0.45)} ${b[1] - h * Math.sin(ang - 0.45)} L${b[0] - h * Math.cos(ang + 0.45)} ${b[1] - h * Math.sin(ang + 0.45)} Z" fill="${o.c}"/>`); }
    }
  }
  out.push("</svg>"); return out.join("\n");
}

// ---------- schema check (shared by validate.ts and the wall) ----------
const str = (v: unknown, max = 40) => typeof v === "string" && v.trim().length > 0 && v.length <= max;
const arr = (v: unknown, lo: number, hi: number) => Array.isArray(v) && v.length >= lo && v.length <= hi;
const unit = (v: unknown) => typeof v === "number" && v >= 0 && v <= 1;
/** a drawing's labels are words about its example, never slot names. Numbered or lettered generic words (idea, cause or panel plus a number or a letter) and bare filler (initiative, detail) are placeholders. */
const SLOT = /^(initiative|idea|panel|cause|rank|factor|option|point|category|branch|item|node|label|step|element|detail|thing|topic|group)(\s+|\s*[-:]\s*)([0-9]+|[A-Za-z])$|^(initiative|idea|panel|cause|rank|factor|option|point|category|branch|item|node|label|step|element|detail|thing|topic|group)[0-9]+$/i, FILLER = /^(initiative|factor|detail|item|node|label|placeholder|lorem ipsum|text|name|title)$/i;
/** a number, percent, money amount or time: repeated as labels it is a placeholder even when short; a short word (Go, No) may repeat */
const NUMLIKE = /^[$€£~<>+-]?\d[\d.,:]*\s*(%|[a-z]{1,3})?$/i;
export function placeholders(s: any): string[] {
  const out: string[] = [], all: string[] = [], skip = new Set(["id", "kind", "title", "from", "to", "room", "lay", "alias", "st", "sts", "model", "p", "unit", "start", "end", "e", "t", "s", "x", "y", "z", "links", "tag", "a", "b"]);
  const walk = (v: unknown, key = "") => { if (typeof v === "string") { const t = v.trim(); if (skip.has(key)) return; if (SLOT.test(t) || FILLER.test(t)) out.push(t); else if (key !== "n") all.push(t); } else if (Array.isArray(v)) v.forEach((x) => walk(x, key)); else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, k); };
  // a system's insides share their layer names on purpose, so those names are not repeats
  walk(s?.kind === "system" && Array.isArray(s.layers) ? { ...s, layers: s.layers.map((l: any) => ({ ...l, parts: (l.parts ?? []).map((q: any) => (q?.inside ? { ...q, inside: { ...q.inside, layers: (q.inside.layers ?? []).map((il: any) => ({ parts: il.parts })) } } : q)) })),
    loop: s.loop && { ...s.loop, steps: (s.loop.steps ?? []).filter((v: any) => !s.layers.some((l: any) => (l.parts ?? []).some((q: any) => String(q?.l).toLowerCase() === String(v).toLowerCase()))) } } : s);   // a loop step that names a part is that part, not a repeat
  // a date field (a Gantt row's from/to, start/end, a timeline's t) is skipped by its key above, and a Gantt row's n (its own count: 6 dates on two rows is data) never counts as a repeat; a repeated number, percent or time in a label is flagged
  const stems = new Map<string, Set<string>>(), seen = new Map<string, number>(), dupSkip = new Set<string>(); for (const k of ["rows", "cols", "cells"]) for (const t of (Array.isArray((s as any)?.[k]) ? (s as any)[k].flat(2) : [])) if (typeof t === "string") dupSkip.add(t.trim());
  if ((s as any)?.kind === "table") for (const t of [...((s as any).cols ?? []), ...((s as any).rows ?? []).flatMap((r: any) => r?.cells ?? [])]) if (typeof t === "string") dupSkip.add(t.trim());   // a table repeats words by nature (Yes, Closed, a unit)   // a grid's own rows, columns and cells may repeat a word (a 2x2 table, an N2 chart)
  for (const t of all) { const m = /^(.*?[A-Za-z])\s*([0-9]+)$/.exec(t); if (m) { const k = m[1].toLowerCase(); (stems.get(k) ?? stems.set(k, new Set()).get(k)!).add(m[2]); } if ((t.length >= 3 || NUMLIKE.test(t)) && !dupSkip.has(t)) seen.set(t.toLowerCase(), (seen.get(t.toLowerCase()) ?? 0) + 1); }
  for (const [k, ns] of stems) if (ns.size >= 3) out.push(`${k} 1-${ns.size}`);   // the same noun numbered three times or more is a slot series, not words about the example
  for (const [t, n] of seen) if (n > 1) out.push(`${t} (repeated ${n}x)`);
  return out;
}
/** The states a spec's parts or cells use, in STATES order. */
export const stUsed = (s: any): St[] => {
  const got = new Set<string>(); for (const v of s?.sts ?? []) if (v) got.add(v);
  for (const l of s?.layers ?? []) for (const p of l?.parts ?? []) if (p?.st) got.add(p.st);
  return STATES.filter((x) => got.has(x));
};
/** quality: false runs the structural checks only (kind, fields, sizes, finite numbers, text size and bounds); it skips the quality gates
 *  this branch added (no label crossed by a line or another label, a signature field its lay does not draw, real calendar dates in a gantt).
 *  The room door passes false for a drawing already stored and unchanged, so a room holding an older drawing still takes unrelated writes. */
export function checkSpec(s: any, o: { quality?: boolean } = {}): string[] {
  const quality = o.quality !== false;
  const e: string[] = [], need = (ok: boolean, msg: string) => { if (!ok) e.push(msg); };
  need(str(s?.id, 80), "id missing"); need((KINDS as readonly string[]).includes(s?.kind), `unknown kind "${s?.kind}" (one of ${KINDS.join(", ")})`);
  if (s?.title !== undefined) need(str(s.title, 40), "title over 40 chars");
  if (s?.kind === "bars" && (s?.lay === NAMED_LAY.pareto || (s?.cumulative === true && !s?.lay))) need(Array.isArray(s.items) && s.items.every((i: any) => typeof i?.v === "number" && i.v >= 0) && s.items.some((i: any) => i.v > 0), "lay 1 (Pareto: bars and a running total) needs every value 0 or more and one above zero");
  if (s?.kind === "bars" && s?.lay === 2) need(Array.isArray(s.items) && s.items.every((i: any) => typeof i?.v === "number" && i.v > 0), "lay 2 (log-log) needs every value above zero");
  if (quality && s?.lay) for (const [k, lays] of Object.entries(SIGNATURE[s?.kind] ?? {})) { const set = k === "headers" || k === "axes" ? s[k] === false : s[k] !== undefined && s[k] !== false; if (set) need(lays.includes(s.lay), `lay ${s.lay} does not draw ${k === "headers" || k === "axes" ? k + ":false" : '"' + k + '"'}${lays.length ? " (lay " + lays.join(", ") + " do)" : ""}; drop the lay or the field`); }
  if (s?.lay !== undefined) need(Number.isInteger(s.lay) && s.lay >= 0 && s.lay <= (VARIANT[s?.kind]?.length ?? 0), `lay: 0..${VARIANT[s?.kind]?.length ?? 0} (a layout variant of this kind)`);
  if (s?.from !== undefined) need(str(s.from, 30), "from: file name ≤30");
  // drawing ability d1/d2: part states, a colour key and fact lines; absent, a form draws exactly as before
  const isSt = (v: unknown) => (STATES as readonly string[]).includes(v as string);
  if (s?.key !== undefined && s?.kind !== "board") need(arr(s.key, 1, 4) && s.key.every((k: any) => isSt(k?.st) && str(k?.l, 30)) && new Set((s.key ?? []).map((k: any) => k?.st)).size === (s.key ?? []).length, `key: 1-4 {st (${STATES.join("|")}), l≤30}, one per state`);
  if (s?.facts !== undefined) need(arr(s.facts, 1, 8) && s.facts.every((v: unknown) => str(v, 110)), "facts: 1-8 lines ≤110 chars");
  if (s?.sts !== undefined) need(s?.kind === "matrix2x2" && arr(s.sts, 4, 4) && s.sts.every((v: unknown) => v === null || isSt(v)), "sts: 4 states (or null), one per cell in q order, on a matrix2x2");
  if (s?.kind === "system" && Array.isArray(s.layers)) for (const p of s.layers.flatMap((l: any) => (Array.isArray(l?.parts) ? l.parts : []))) if (p?.st !== undefined) need(isSt(p.st), `part "${p?.id}" st: one of ${STATES.join("|")}`);
  if (s?.kind !== "board" && Array.isArray(s?.key)) { const used = stUsed(s); need(used.every((u) => s.key.some((k: any) => k?.st === u)), "key: a swatch and label for every state used"); }
  switch (s?.kind) {
    case "matrix2x2": if (s.axes !== false || s.x !== undefined) need(arr(s.x, 2, 2) && s.x.every((v: unknown) => str(v, 26)), "x: 2 labels ≤26"); if (s.axes !== false || s.y !== undefined) need(arr(s.y, 2, 2) && s.y.every((v: unknown) => str(v, 9)), "y: 2 labels ≤9"); if (s.axes !== undefined) need(typeof s.axes === "boolean", "axes: true or false (false: no axes, the four cells are domains)"); if (s.center !== undefined) need(str(s.center, 16), "center ≤16"); need(arr(s.q, 4, 4) && s.q.every((v: unknown) => str(v, 24)), "q: 4 labels ≤24"); if (s.pts) need(arr(s.pts, 0, 6) && s.pts.every((q: any) => str(q.l, 18) && unit(q.x) && unit(q.y)), "pts: ≤6 {l≤18,x,y in 0..1}"); if (s.xName !== undefined) need(str(s.xName, 24), "xName ≤24"); if (s.yName !== undefined) need(str(s.yName, 24), "yName ≤24"); if (s.tint !== undefined) need([0, 1, 2, 3].includes(s.tint), "tint: the q index (0-3) of the cell that carries the meaning tint"); break;
    case "wardley": need(str(s.anchor, 24), "anchor ≤24"); need(arr(s.nodes, 3, 9) && s.nodes.every((n: any) => str(n.id, 20) && str(n.l, 16) && unit(n.ev) && unit(n.vis)), "nodes: 3-9 {id,l≤16,ev,vis 0..1}"); need(arr(s.links, 1, 14), "links: 1-14 pairs"); break;
    case "fishbone": need(str(s.effect, 20), "effect ≤20"); need(arr(s.bones, 2, 6) && s.bones.every((b: any) => str(b.l, 14) && arr(b.causes, 1, 3) && b.causes.every((c: unknown) => str(c, 14))), "bones: 2-6 {l≤14, causes 1-3 ≤14}"); break;
    case "loop": need(arr(s.nodes, 3, 7) && s.nodes.every((v: unknown) => str(v, 16)), "nodes: 3-7 ≤16"); need(arr(s.links, 2, 12) && s.links.every((k: any) => Number.isInteger(k.a) && Number.isInteger(k.b) && (k.s === "+" || k.s === "-")), "links: {a,b,s:+|-}"); if (s.loops) need(arr(s.loops, 1, 2) && s.loops.every((l: any) => str(l.l, 4) && (l.name === undefined || str(l.name, 14))), "loops: 1-2 {l≤4 like R1/B1, name≤14}"); break;
    case "tree": { let count = 0, leaves = 0, depth = 0; const w = (n: any, d: number) => { count++; depth = Math.max(depth, d); if (!str(n?.l, 16)) e.push(`tree label "${n?.l}" missing or over 16`); if (n?.e !== undefined && !str(n.e, 10)) e.push("edge label over 10"); if (n?.k?.length) n.k.forEach((c: any) => w(c, d + 1)); else leaves++; }; w(s.root, 0); need(count >= 3 && leaves <= 6 && depth <= 3, "tree: ≥3 nodes, ≤6 leaves, ≤4 levels"); if (s.brace !== undefined) need(typeof s.brace === "boolean", "brace: true or false"); break; }
    case "cycle": need(arr(s.steps, 3, 8) && s.steps.every((v: unknown) => str(v, 14)), "steps: 3-8 ≤14"); if (s.center !== undefined) need(str(s.center, 16), "center ≤16"); break;
    case "flow": need(arr(s.steps, 2, 8) && s.steps.every((v: unknown) => str(v, 18)), "steps: 2-8 ≤18"); for (const k of ["gates", "reverse", "chevron"]) if (s[k] !== undefined) need(typeof s[k] === "boolean", `${k}: true or false`); need(!(s.gates && s.chevron), "gates and chevron: one or the other"); if (s.support !== undefined) need(arr(s.support, 1, 5) && s.support.every((v: unknown) => str(v, 24)), "support: 1-5 ≤24"); if (s.margin !== undefined) need(str(s.margin, 14), "margin ≤14"); if (s.below !== undefined) need(arr(s.below, 1, 7) && s.below.every((i: unknown) => Number.isInteger(i) && (i as number) >= 0 && (i as number) < (s.steps?.length ?? 0)), "below: step indexes"); if (s.bands !== undefined) need(arr(s.bands, 2, 2) && s.bands.every((v: unknown) => str(v, 20)), "bands: 2 labels ≤20"); break;
    case "timeline": need(arr(s.events, 2, 7) && s.events.every((v: any) => str(v.t, 12) && str(v.l, 16)), "events: 2-7 {t≤12,l≤16}"); if (s.wave !== undefined) need(typeof s.wave === "boolean", "wave: true or false"); break;
    case "layers": need(arr(s.layers, 2, 7) && s.layers.every((v: unknown) => str(v, 24)), "layers: 2-7 ≤24"); for (const k of ["pyramid", "ladder"]) if (s[k] !== undefined) need(typeof s[k] === "boolean", `${k}: true or false`); need(!(s.pyramid && s.ladder), "pyramid and ladder: one or the other"); if (s.waterline !== undefined) need(Number.isInteger(s.waterline) && s.waterline > 0 && s.waterline < (s.layers?.length ?? 0) && !s.pyramid && !s.ladder, "waterline: the index of the first layer under the surface (1..n-1), stack style only"); break;
    case "venn": need(arr(s.sets, 2, 3) && s.sets.every((v: unknown) => str(v, 12)), "sets: 2-3 ≤12"); if (s.mid !== undefined) need(str(s.mid, 9), "mid ≤9"); break;
    case "axis": need(str(s.left, 20) && str(s.right, 20), "left/right ≤20"); need(arr(s.pts, 1, 6) && s.pts.every((q: any) => str(q.l, 16) && unit(q.x)), "pts: 1-6 {l≤16,x 0..1}"); if (s.arrow !== undefined) need(arr(s.arrow, 2, 2) && s.arrow.every((i: unknown) => Number.isInteger(i) && (i as number) >= 0 && (i as number) < (s.pts?.length ?? 0)) && s.arrow[0] !== s.arrow[1], "arrow: [from, to] indexes of pts"); break;
    case "grid": need(arr(s.cols, 2, 5) && s.cols.every((v: unknown) => str(v, 14)), "cols: 2-5 ≤14"); need(arr(s.rows, 2, 6) && s.rows.every((v: unknown) => str(v, 12)), "rows: 2-6 ≤12"); if (s.cells) need(Array.isArray(s.cells) && s.cells.every((r: any) => Array.isArray(r) && r.every((c: unknown) => c === "" || str(c, 14))), "cells ≤14 chars"); if (s.hl !== undefined) need(Array.isArray(s.hl) && s.hl.length <= 12 && s.hl.every((c: any) => arr(c, 2, 2) && Number.isInteger(c[0]) && Number.isInteger(c[1]) && c[0] >= 0 && c[0] < (s.rows?.length ?? 0) && c[1] >= 0 && c[1] < (s.cols?.length ?? 0)), "hl: ≤12 [row, col] cells in range"); if (s.heat !== undefined) need(arr(s.heat, s.rows?.length ?? 0, s.rows?.length ?? 0) && s.heat.every((r: any) => arr(r, s.cols?.length ?? 0, s.cols?.length ?? 0) && r.every(unit)), "heat: one 0..1 value per cell"); if (s.headers !== undefined) need(typeof s.headers === "boolean", "headers: true or false"); break;
    case "funnel": need(arr(s.stages, 3, 6) && s.stages.every((v: unknown) => str(v, 16)), "stages: 3-6 ≤16"); if (s.v !== undefined) need(arr(s.v, s.stages?.length ?? 0, s.stages?.length ?? 0) && s.v.every((x: unknown) => typeof x === "number" && Number.isFinite(x) && x > 0), "v: one finite count > 0 per stage"); break;
    case "rings": need(arr(s.rings, 2, 5) && s.rings.every((v: unknown) => str(v, 14)), "rings: 2-5 ≤14 (inner first)"); break;
    case "network": need(arr(s.nodes, 3, 9) && s.nodes.every((v: unknown) => str(v, 14)), "nodes: 3-9 ≤14"); need(arr(s.links, 2, 18) && s.links.every((k: any) => arr(k, 2, 2) && k.every((i: unknown) => Number.isInteger(i) && (i as number) >= 0 && (i as number) < (s.nodes?.length ?? 0)) && k[0] !== k[1]), "links: 2-18 [i,j] index pairs in range, i≠j"); if (s.hub !== undefined) need(Number.isInteger(s.hub) && s.hub >= 0 && s.hub < (s.nodes?.length ?? 0), "hub: a node index"); if (s.directed !== undefined) need(typeof s.directed === "boolean", "directed: true or false"); if (s.frame !== undefined) need(str(s.frame, 16), "frame ≤16"); break;
    case "curve": need(str(s.x, 30) && str(s.y, 30), "x/y ≤30"); need((CURVE_SHAPES as readonly string[]).includes(s.shape), `shape: ${CURVE_SHAPES.join("|")}`); if (s.marks) need(arr(s.marks, 0, 4) && s.marks.every((m: any) => str(m.l, 16) && unit(m.x)), "marks ≤4 {l≤16,x}"); if (s.k !== undefined) need(unit(s.k), "k: 0..1 (how fast a decay falls)"); if (s.floor !== undefined) need(unit(s.floor) && s.floor < 0.9, "floor: 0..0.9 (where a decay settles)"); break;
    case "radar": need(arr(s.axes, 3, 8) && s.axes.every((v: unknown) => str(v, 14)), "axes: 3-8 ≤14"); need(arr(s.v, s.axes?.length ?? 0, s.axes?.length ?? 0) && s.v.every(unit), "v: one 0..1 value per axis"); break;
    case "swim": need(arr(s.lanes, 2, 5) && s.lanes.every((v: unknown) => str(v, 10)), "lanes: 2-5 ≤10"); need(arr(s.steps, 2, 7) && s.steps.every((q: any) => str(q.l, 14) && Number.isInteger(q.lane) && q.lane >= 0 && q.lane < (s.lanes?.length ?? 0)), "steps: 2-7 {lane,l≤14}"); break;
    case "bars": need(arr(s.items, 2, 6) && s.items.every((i: any) => str(i.l, 18) && typeof i.v === "number" && (i.tag === undefined || str(i.tag, 18))), "items: 2-6 {l≤18, v number, tag≤18}"); if (Array.isArray(s.items)) need(s.items.every((i: any) => typeof i?.v !== "number" || Number.isFinite(i.v)), "items: every value a finite number (non-finite: Infinity or NaN)"); if (s.cumulative !== undefined) need(typeof s.cumulative === "boolean", "cumulative: true or false"); break;
    case "links": need(arr(s.left, 1, 5) && s.left.every((v: unknown) => str(v, 18)) && arr(s.right, 1, 6) && s.right.every((v: unknown) => str(v, 18)), "left 1-5, right 1-6, labels ≤18"); need(arr(s.links, 1, 20) && s.links.every((k: any) => Number.isInteger(k.a) && Number.isInteger(k.b) && k.a < s.left.length && k.b < s.right.length), "links {a,b} in range"); if (s.note !== undefined) need(str(s.note, 60), "note ≤60"); break;
    case "treemap": need(arr(s.items, 2, 7) && s.items.every((i: any) => str(i.l, 18) && typeof i.v === "number" && i.v > 0), "items: 2-7 {l≤18, v>0}"); break;
    case "gantt": { const DIM = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31], md = (v: unknown) => typeof v === "string" && /^\d\d-\d\d$/.test(v) && (!quality || +v.slice(0, 2) >= 1 && +v.slice(0, 2) <= 12 && +v.slice(3) >= 1 && +v.slice(3) <= DIM[+v.slice(0, 2) - 1]);
      need(md(s.start) && md(s.end), "start/end: real dates as MM-DD (month 01-12, a day that month has; \"13-40\" is not one)");
      if (quality && md(s.start) && md(s.end) && Array.isArray(s.rows)) { const raw = (d: string) => +d.slice(0, 2) * 31 + +d.slice(3), wrap = raw(s.end) < raw(s.start), day = (d: string) => raw(d) + (wrap && raw(d) < raw(s.start) ? 372 : 0);
        for (const r of s.rows) if (md(r?.from) && md(r?.to)) { need(day(r.to) >= day(r.from), `row "${r.l}": ends (${r.to}) before it starts (${r.from})`); need(day(r.from) >= day(s.start) && day(r.to) <= day(s.end), `row "${r.l}": ${r.from} to ${r.to} falls outside ${s.start} to ${s.end}`); } } need(arr(s.rows, 2, 7) && s.rows.every((r: any) => str(r.l, 22) && md(r.from) && md(r.to) && (r.n === undefined || str(r.n, 8))), "rows: 2-7 {l≤22, from/to MM-DD, n≤8}"); break; }
    case "mindmap": need(str(s.center, 16), "center ≤16"); need(arr(s.branches, 2, 8) && s.branches.every((b: any) => str(b.l, 14) && (b.k === undefined || (arr(b.k, 0, 3) && b.k.every((x: unknown) => str(x, 16))))), "branches: 2-8 {l≤14, k: 0-3 items ≤16}"); break;
    case "xyz": need(str(s.x, 24) && str(s.y, 24) && str(s.z, 24), "x/y/z axis labels ≤24"); if (s.pts) need(arr(s.pts, 0, 6) && s.pts.every((q: any) => str(q.l, 16) && unit(q.x) && unit(q.y) && unit(q.z)), "pts: ≤6 {l≤16, x,y,z in 0..1}"); break;
    case "model": e.push(...checkModel(s)); break;
    case "system": { const ids = new Set<string>(); let n = 0; const lay = (ls: any, lo: number, hi: number, plo: number, phi: number, deep: boolean, where: string) => {
        need(arr(ls, lo, hi), `${where}layers: ${lo}-${hi}`); if (!Array.isArray(ls)) return;
        for (const l of ls) { need(str(l?.name, 20), `${where}layer name ≤20`); need(arr(l?.parts, plo, phi), `${where}layer "${l?.name}": ${plo}-${phi} parts`);
          for (const q of Array.isArray(l?.parts) ? l.parts : []) { need(str(q?.id, 20) && str(q?.l, 14), `${where}part {id≤20, l≤14}: "${q?.l}"`); need(!ids.has(q?.id), `part id "${q?.id}" used twice`); ids.add(q?.id); if (deep) n++;
            if (q?.inside !== undefined) { need(deep, `part "${q?.id}": inside goes one level only`); if (deep) { lay(q.inside?.layers, 1, 3, 1, 5, false, `${q.id} inside: `); if (q.inside?.links !== undefined) need(arr(q.inside.links, 0, 8) && q.inside.links.every((k: any) => (q.inside.layers ?? []).some((il: any) => il.parts?.some((x: any) => x.id === k?.a)) && (q.inside.layers ?? []).some((il: any) => il.parts?.some((x: any) => x.id === k?.b))), `${q.id} inside links: ≤8 {a,b} naming parts inside it`); } } } } };
      lay(s.layers, 2, 4, 1, 9, true, ""); need(n <= 20, `system: ${n} parts, 20 at most (split it, or put detail inside a part)`);
      if (s.links !== undefined) need(arr(s.links, 0, 14) && s.links.every((k: any) => ids.has(k?.a) && ids.has(k?.b) && k.a !== k.b), "links: ≤14 {a,b} naming two different part ids");
      if (s.loop !== undefined) need(str(s.loop?.name, 20) && arr(s.loop?.steps, 3, 6) && s.loop.steps.every((v: unknown) => str(v, 14)), "loop: {name≤20, steps 3-6 ≤14}");
      break; }
    case "table": need(arr(s.cols, 1, 6) && s.cols.every((c: unknown) => str(c, 14)), "cols: 1-6 names ≤14");
      need(arr(s.rows, 1, 12) && s.rows.every((r: any) => arr(r?.cells, 1, 6) && r.cells.every((c: unknown) => str(c, 20)) && r.cells.length === s.cols?.length), "rows: 1-12 {cells: one non-empty string ≤20 per column, up to 6}"); break;
    case "board": if (s.wip !== undefined) need(typeof s.wip === "boolean", "wip: true or false"); need(arr(s.cols, 2, 4) && s.cols.every((c: any) => str(c.l, 14) && arr(c.cards, 0, 6) && c.cards.every((x: unknown) => str(x, 18))), "cols: 2-4 {l≤14, cards 0-6 ≤18}"); if (s.key !== undefined) need(Number.isInteger(s.key) && s.key >= 0 && s.key < (s.cols?.length ?? 0), "key: the index of the one column that carries the accent"); break;
  }
  if (!e.length) for (const w of placeholders(s)) e.push(`generic placeholder label "${w}": write the example's own words`);
  if (!e.length) {
    const d = drawForm(s as Spec); e.push(...d.problems);
    for (const o of d.ops) { const nums = Object.values(o).flat(2).filter((v) => typeof v === "number"); if (nums.some((v) => !Number.isFinite(v))) { e.push(`a drawing op (${o.t}) has a non-finite number`); break; } }   // every number on it: x, y, w, h, r, the points, the size
    for (const o of d.ops) { if (o.t === "text") { if (o.s < MIN_FONT) e.push(`text under ${MIN_FONT}px: "${o.text}"`); const w = textWidth(o.text, o.s); if (o.rot) { if (o.x - o.s < 0 || o.x + o.s > W || o.y - w / 2 < 0 || o.y + w / 2 > H) e.push(`text off the drawing: "${o.text}"`); continue; } const x0 = o.align === "left" ? o.x : o.align === "right" ? o.x - w : o.x - w / 2; if (x0 < -2 || x0 + w > W + 2 || o.y < o.s * 0.7 || o.y > H) e.push(`text off the drawing: "${o.text}"`); } }
    if (quality) e.push(...overlaps(d.ops));   // no label on a label, no visible line through a label
  }
  if (!e.length && (Array.isArray(s?.key) || (Array.isArray(s?.facts) && s.facts.length) || stUsed(s).length)) { const r = boardRefusal(s as Spec); if (r) e.push(r); }   // d2: a key, facts or states (which draw a default key) must still leave every word 26 px or more in the user's window
  return e;
}
