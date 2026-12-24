// (flag vol-table): how a number cube reads. Pure functions, no three.js, so a browser-free probe can test them (aidoor/probe-vol-read.ts).
// A data cube can span about six orders of magnitude, so colour runs on a LOG ramp (light yellow low, deep purple high; lightness falls as value rises),
// a value is shown in a short human form (1.2B, 340M), and a cell that holds nothing is drawn faint and small, never like a full one.
export const RAMP = ["#f1e6a0", "#efb04a", "#d2623a", "#8e2b52", "#3a1a4c"] as const;
/** [smallest positive value, largest] of a cube's numbers; one number or none gives a range of 1 so nothing divides by zero. */
export const rangeOf = (vals: number[]): [number, number] => { const p = vals.filter((v) => Number.isFinite(v) && v > 0); if (!p.length) return [1, 10]; const lo = Math.min(...p), hi = Math.max(...p); return [lo, hi > lo ? hi : lo * 10]; };
/** 0..1 on a log scale between lo and hi (both > 0); a value at or under zero is 0, over hi is 1. */
export const logT = (v: number, lo: number, hi: number): number => (v <= 0 || !(lo > 0) || !(hi > lo) ? 0 : Math.max(0, Math.min(1, (Math.log10(v) - Math.log10(lo)) / (Math.log10(hi) - Math.log10(lo)))));
const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
/** The ramp colour for t in 0..1, as [r, g, b] 0..255 (piecewise linear between the stops). */
export function rampRGB(t: number): [number, number, number] {
  const x = Math.max(0, Math.min(1, t)) * (RAMP.length - 1), i = Math.min(RAMP.length - 2, Math.floor(x)), f = x - i, a = hex(RAMP[i]), b = hex(RAMP[i + 1]);
  return [0, 1, 2].map((k) => Math.round(a[k] + (b[k] - a[k]) * f)) as [number, number, number];
}
export const lightness = (c: [number, number, number]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
/** 1234 -> "1.23K", 340e6 -> "340M", 1.2e9 -> "1.2B": three significant digits, K / M / B / T, nothing longer. */
export function human(n: number): string {
  if (!Number.isFinite(n)) return "·"; const sign = n < 0 ? "-" : "", U = ["", "K", "M", "B", "T"]; let a = Math.abs(n), u = 0;
  const r3 = (x: number) => (x >= 100 ? Math.round(x) : x >= 10 ? Math.round(x * 10) / 10 : Math.round(x * 100) / 100);
  while (u < 4 && a >= 1000) { a /= 1000; u++; }
  let t = r3(a); if (t >= 1000 && u < 4) { t = 1; u++; }
  return sign + t + U[u];
}
/** A number for inside a cell, at most 4 characters: 8.7B, 87B, 340M, 12K, 0.04, <.01, -9B, -.3T; a magnitude past 999 quadrillion is shown as 999Q. */
export function humanCell(n: number): string {
  if (!Number.isFinite(n)) return "·"; if (n === 0) return "0";
  const neg = n < 0, U = ["", "K", "M", "B", "T", "Q"], strip = (s: string) => (s.startsWith("0.") ? s.slice(1) : s); let a = Math.abs(n), u = 0;
  while (u < 5 && a >= 1000) { a /= 1000; u++; }
  if (a < 0.01) return neg ? "~0" : "<.01";
  if (a < 1) { const s = String(Math.round(a * 100) / 100); return neg ? "-" + strip(s) : s; }
  let r = a >= 10 || neg ? Math.round(a) : Math.round(a * 10) / 10;
  if (r >= 1000) { if (u >= 5) return (neg ? "-99" : "999") + "Q"; r = 1; u++; }
  if (neg && r >= 100) { if (u >= 5) return "-99Q"; return "-" + strip(String(Math.round((a / 1000) * 10) / 10)) + U[u + 1]; }
  return (neg ? "-" : "") + r + U[u];
}
/** The face: its cell, margin and legend sizes in canvas pixels, and the canvas it needs: the grid or the legend, whichever is taller. */
export const FACE = { LEG: 17, cw: 100, ch: 48, L: 420, T: 290, R: 240, B: 64, legend: 1120, steps: 85, num: 54, name: 43, pad: 4, stepPx: 11.85, digitPx: 10 } as const;
/** Canvas px -> screen px at 1080 for a face W canvas px wide (the face is FACE.steps cube steps wide; a step is about FACE.stepPx px there, measured on the 1080 run). */
export const pxPerCanvas = (W: number): number => (FACE.steps * FACE.stepPx) / W;
/** Digit height as a share of the font size (Arial/Helvetica Bold: 0.716). */
export const DIGIT_H = 0.72;
/** Width of a cell label in Arial/Helvetica Bold at px, from the font's advance widths in em (digits .556, "." .278, "-" .333, "<" .584, "~" .584, else .7). The browser measures the real text; this is the browser-free estimate the probe uses. */
export const estWidth = (t: string, px: number): number => [...t].reduce((w, c) => w + (/[0-9]/.test(c) ? 0.556 : c === "." ? 0.278 : c === "-" ? 0.333 : c === "<" || c === "~" ? 0.584 : 0.7), 0) * px;
export const faceDims = (n0: number, n1: number, legend: number = FACE.legend) => ({ W: FACE.L + n0 * FACE.cw + FACE.R, H: Math.max(FACE.T + n1 * FACE.ch + FACE.B, FACE.T + legend) });
/** Text that fits a width, cut on the RIGHT with an ellipsis (the start always stays). measure gives a string's width. */
export function fitText(measure: (s: string) => number, text: string, maxW: number): string {
  if (measure(text) <= maxW) return text; let s = text;
  while (s.length > 1 && measure(s.trimEnd() + "…") > maxW) s = s.slice(0, -1);
  return s.trimEnd() + "…";
}
/** A short name for a long place name on a column (a column is only about 25 px wide). */
const PLACE: Record<string, string> = { "United Arab Emirates": "UAE", "United Kingdom": "UK", "United States": "United States", "South Korea": "S. Korea", "Hong Kong": "Hong Kong", "Saudi Arabia": "Saudi Arabia", "Russian Federation": "Russia", "Czech Republic": "Czechia", "Netherlands": "Netherlands" };
export const shortPlace = (n: string): string => (Object.hasOwn(PLACE, n) ? PLACE[n] : n);
/** The legend's text rows, top to bottom, each with its own y, so no two overlap; barY is where the colour bar starts and bottom is the height the legend needs (from the top margin). */
export function legendLayout(title: string, axisLine: string, hint: string, note: string, LEG: number = FACE.LEG) {
  const rows: { text: string; size: number; weight: number; y: number; bar?: boolean }[] = []; let y = 16;
  const add = (text: string, size: number, weight: number) => { for (const ln of wrapLines(text, LEG)) { rows.push({ text: ln, size, weight, y }); y += Math.round(size * 1.25); } y += 12; };
  add(title, 30, 800); add(axisLine, 26, 700); add(hint, 22, 500);
  const barY = y + 20, bh = 700; y = barY + bh + 36; add(note, 22, 500);
  return { rows, barY, bh, bottom: y };
}
export const EMPTY_REST = "#c9c4bb";
/** The two axes the face lays out as columns and rows when the solid layer is on axis a. */
export const faceAxes = (a: number): [number, number] => { const o = [0, 1, 2].filter((x) => x !== a); return [o[0], o[1]]; };
export const faceHint = (at: number, of: number, axisName: string) => `layer ${at} of ${of}. [ and ] change ${axisName}`;
/** Words broken into lines of at most `max` characters (a word longer than max is cut), so legend text never runs off its column. */
export function wrapLines(text: string, max: number): string[] {
  const out: string[] = []; let line = "";
  for (let w of text.split(/\s+/).filter(Boolean)) { while (w.length > max) { if (line) { out.push(line); line = ""; } out.push(w.slice(0, max)); w = w.slice(max); } if (!line) line = w; else if ((line + " " + w).length <= max) line += " " + w; else { out.push(line); line = w; } }
  if (line) out.push(line); return out;
}
/** A row or column name on the face: the whole name when it fits, else cut with an ellipsis AFTER the code prefix, so two names that differ only in their code never become equal. */
export const faceLabel = (name: string, max: number): string => (name.length > max ? name.slice(0, max - 1).trimEnd() + "…" : name);
/** What a cell looks like: its size (a share of a step) and how far it fades toward the background. A cell with no value is faint and small. */
export function cellLook(has: boolean, focused: boolean, onSlice: boolean): { scale: number; fade: number } {
  if (!has) return focused ? { scale: onSlice ? 0.22 : 0.1, fade: 0.65 } : { scale: 1, fade: 0 };   // at rest blocks touch (a smaller block leaves the paper showing between them) and an empty one is the neutral EMPTY_REST grey, not a near-white
  return focused ? { scale: onSlice ? 0.9 : 0.3, fade: onSlice ? 0 : 0.7 } : { scale: 1, fade: 0 };
}

/** The unit a face's numbers are written in, so a cell reads "263" and the legend says "billions": the largest power of 1000 that keeps the biggest value under 999.5. */
export function faceUnit(maxReal: number): { div: number; word: string } {
  const W = ["", "thousands", "millions", "billions", "trillions", "quadrillions"]; let u = 0, a = Math.abs(maxReal);
  while (u < 5 && a >= 999.5) { a /= 1000; u++; }
  return { div: 1000 ** u, word: W[u] };
}
/** A number for inside a cell with no unit letter (the legend names the unit): 263, 87, 8.7, .34, ~0, -9. */
export function cellBare(n: number, div: number): string {
  if (!Number.isFinite(n)) return "·"; const v = n / div, a = Math.abs(v), neg = v < 0; if (v === 0) return "0";
  if (a < 0.005) return "~0";
  const r = a >= 9.95 ? String(Math.round(a)) : a >= 0.995 ? String(Math.round(a * 10) / 10) : String(Math.round(a * 100) / 100).replace(/^0\./, ".");
  return (neg ? "-" : "") + r;
}
/** Which cells carry a number (grid[col][row]): the biggest nTop of every column and every row, plus EVERY cell whose value is at least band of the biggest value (a big cell is never left unnamed because a neighbour is bigger), no neighbour skipping because each label fits inside its own cell. With more than cap picks the smaller ones go first, but the first of every column and row stays. */
export function pickLabelled(grid: (number | undefined)[][], nTop: number, band = 0.2, cap = 240): Set<string> {
  const cand = new Map<string, { i: number; j: number; v: number; first: boolean }>(), add = (i: number, j: number, first: boolean) => { const v = grid[i]?.[j]; if (v === undefined || !(v > 0)) return; const k = i + "," + j, ex = cand.get(k); if (ex) ex.first ||= first; else cand.set(k, { i, j, v, first }); };
  let mx = 0; for (const c of grid) for (const v of c) if (v !== undefined && v > mx) mx = v;
  for (let i = 0; i < grid.length; i++) [...grid[i].keys()].filter((j) => (grid[i][j] ?? 0) > 0).sort((a, b) => grid[i][b]! - grid[i][a]!).slice(0, nTop).forEach((j, r) => add(i, j, r === 0));
  const rows = grid[0]?.length ?? 0;
  for (let j = 0; j < rows; j++) [...grid.keys()].filter((i) => (grid[i][j] ?? 0) > 0).sort((a, b) => grid[b][j]! - grid[a][j]!).slice(0, nTop).forEach((i, r) => add(i, j, r === 0));
  if (mx > 0) for (let i = 0; i < grid.length; i++) for (let j = 0; j < grid[i].length; j++) if ((grid[i][j] ?? 0) >= mx * band) add(i, j, false);
  const all = [...cand.values()].sort((a, b) => Number(b.first) - Number(a.first) || b.v - a.v);
  return new Set(all.slice(0, Math.max(cap, all.filter((c) => c.first).length)).map((c) => c.i + "," + c.j));
}
/** The unit a face's cell numbers use: from this face's own largest value (never the whole cube's). The legend and planLabels both read it here, so they cannot differ. */
export const gridUnit = (grid: (number | undefined)[][], sc: number) => { let mx = 0; for (const c of grid) for (const v of c) if (v !== undefined && v > mx) mx = v; return faceUnit(mx * sc); };
/** The legend's note line: the value's own unit, then the unit word the cell numbers are written in. */
export const legendNote = (unitName: string | undefined, word: string) => `${unitName || "value"}${word ? " in " + word : ""}. Log colour. Grey crossed = no data`;
export type PlacedLabel = { i: number; j: number; txt: string; px: number; w: number; x0: number; x1: number; y0: number; y1: number };
/** Lay out the cell numbers of a face: which cells, written in one unit, each centred in its own cell at the biggest font (at most FACE.num) at which it fits inside the cell minus FACE.pad on each side and the cell's height. A label that cannot fit even at the floor (digits FACE.digitPx tall at 1080) is dropped and listed, never drawn wider than its cell. measure(text, px) gives the text's width at px (canvas in the browser, estWidth in the probe). Coordinates are canvas px; col(i) maps a column index to its drawn slot (the face flips from behind). */
export function planLabels(grid: (number | undefined)[][], o: { sc: number; W: number; measure: (t: string, px: number) => number; nTop?: number; col?: (i: number) => number; stroke?: number }) {
  const { cw, ch, L, T, pad } = FACE, n0 = grid.length, n1 = grid[0]?.length ?? 0, col = o.col ?? ((i: number) => i), stroke = o.stroke ?? 5;
  const unit = gridUnit(grid, o.sc), floorPx = Math.ceil(FACE.digitPx / (DIGIT_H * pxPerCanvas(o.W)) * 10) / 10, labels: PlacedLabel[] = [], dropped: { i: number; j: number; txt: string }[] = [];
  const maxW = cw - 2 * pad, maxH = ch - 4;
  for (const key of pickLabelled(grid, o.nTop ?? 3)) {
    const [i, j] = key.split(",").map(Number), txt = cellBare(grid[i][j]! * o.sc, unit.div); let px: number = FACE.num;   // a face so wide that the floor is above FACE.num drops every label (the loop below never runs there)
    const fits = (p: number) => o.measure(txt, p) <= maxW && DIGIT_H * p + stroke <= maxH;
    while (px > floorPx && !fits(px)) px = Math.max(floorPx, px - 1);
    if (px < floorPx || !fits(px)) { dropped.push({ i, j, txt }); continue; }
    const w = o.measure(txt, px), cx = L + col(i) * cw + cw / 2, cy = T + (n1 - 1 - j) * ch + ch / 2;
    labels.push({ i, j, txt, px, w, x0: cx - w / 2, x1: cx + w / 2, y0: cy - (DIGIT_H * px) / 2, y1: cy + (DIGIT_H * px) / 2 });
  }
  return { unit, labels, dropped, gridX0: L, gridX1: L + n0 * cw, gridY0: T, gridY1: T + n1 * ch, floorPx, digitPx1080: (px: number) => DIGIT_H * px * pxPerCanvas(o.W) };
}
