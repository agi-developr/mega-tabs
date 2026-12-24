// a thinking-form spec (formdraw.ts Spec, meaning only) laid out as a volumetric object: slabs, pills, coins, balls, tubes and words
// at real, different depths, so walking round it shows its sides and its parts shift against each other. Pure layout, no three.js, so a test
// without a browser checks it; src/formvol3d.tsx draws the parts. One builder per kind in VOL_KINDS; a kind with no builder returns null and the
// room keeps its flat tile. Units are seat px: the room scales the object so 1 unit is one screen px at the object's own distance from the seat
// in a 1080-tall view, so every word keeps its size in px wherever the object stands (26 px floor holds by construction, LABEL_MIN).
// Axes: x right, y up, z toward the user (the object's front faces +z); the origin is the object's centre.
import { system, extentOf } from "./systemvol";
import { sysFit, sysBox, wordPx } from "./sysfit";
import { table } from "./tablevol";
import { INK, MUTED, ACCENT, PAPER, TINT, ACCENT_TINT, STATE_FILL, STATE_NAME, stUsed, textWidth, type Spec } from "./formdraw";

export type V3 = [number, number, number];
type Anchor = "left" | "right" | "center";
export type Label = { t: "label"; text: string; c: V3; px: number; color: string; bold?: boolean; anchor?: Anchor; printed?: boolean; part?: string; turn?: V3 };   // part: the system part id these words belong to (systemvol.ts hover); turn: see pill
export type Part =
  | { t: "box"; c: V3; s: V3; color: string }                                              // a slab
  | { t: "pill"; c: V3; w: number; h: number; d: number; color: string; rim?: string; sys?: string; part?: string; turn?: V3 }     // a rounded slab facing +z; rim: a thin outline round it; sys: a system part id a click goes into (systemvol.ts); part: the system part it is (hover); turn: every part with the same turn point turns as one round it to face the user (yaw only)
  | { t: "coin"; c: V3; r: number; d: number; color: string; rim?: string; sys?: string; part?: string }                // a disc facing +z; part: the system part it marks (hover)
  | { t: "ball"; c: V3; r: number; color: string }
  | { t: "tube"; pts: V3[]; r: number; color: string; head?: boolean; of?: [string, string]; turn?: V3 }                     // a solid line along pts; head: a cone at its end; of: a system link's two part ids (drawn only while the user points at one of them)
  | { t: "sheet"; c: V3; w: number; d: number; color: string; opacity: number }            // a level see-through plane (an iceberg's surface)
  | Label;   // printed: words lying on the front of a part (they turn with the object); otherwise words standing in space, turned to face the user
/** size is the clear plane (the box the edge rule reads); foot (set only when a board hangs outside it) is the placement footprint: the whole drawn form, board included; w is centred on the origin, y0 and y1 the true bottom and top. */
export type VolForm = { parts: Part[]; size: V3; problems: string[]; foot?: { w: number; y0: number; y1: number } };

/** no word is drawn under 26 px from the seat; words are laid out at 30 to 32, so one turned away and set back still reads 26 or more (formvol.test.ts). */
export const LABEL_MIN = 26;
const PX = 32, SMALL = 30, TITLE = 30, LIFT = 1.5;   // LIFT: how far printed words stand off the face they lie on, so they never flicker into it
/** World units per seat px at distance d: one px of a 1080-tall view through the room's 62° view up and down (bubble.tsx FOV_BASE). */
export const seatUnit = (d: number) => (d * 2 * Math.tan((62 * Math.PI) / 360)) / 1080;
/** How far, in seat px, the seat stands from an object's centre (1080 / (2 tan 31°)), and how far the object turns aside from facing the seat. */
export const SEAT_PX = 1080 / (2 * Math.tan((62 * Math.PI) / 360)), TURN = 0.26;
/** A word's size in px from the seat, the object turned TURN aside: one side of it comes nearer and the other goes back (the far side counted). */
export const seatPx = (l: Label) => (l.px * SEAT_PX) / (SEAT_PX - (l.c[2] * Math.cos(TURN) - Math.abs(l.c[0]) * Math.sin(TURN)));
export const wordW = (text: string, px: number) => textWidth(text, px);
/** Words split into lines no wider than maxW at px (at most `most` lines); null when even that does not fit. */
export function wrap(text: string, px: number, maxW: number, most = 2): string[] | null {
  if (wordW(text, px) <= maxW) return [text];
  const lines: string[] = []; let cur = "";
  for (const w of text.split(" ")) { const t = cur ? cur + " " + w : w; if (wordW(t, px) <= maxW || !cur) cur = t; else { lines.push(cur); cur = w; } }
  if (cur) lines.push(cur);
  return lines.length <= most && lines.every((l) => wordW(l, px) <= maxW) ? lines : null;
}
/** A label's box [x0, y0, x1, y1] as laid out, seen from the front; keeps words off each other. */
export function labelBox(l: Label): [number, number, number, number] {
  const w = wordW(l.text, l.px), h = l.px * 1.15, a = l.anchor ?? "center", x0 = a === "left" ? l.c[0] : a === "right" ? l.c[0] - w : l.c[0] - w / 2;
  return [x0, l.c[1] - h / 2, x0 + w, l.c[1] + h / 2];
}
export const overlaps = (a: number[], b: number[]) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const isLabel = (p: Part): p is Label => p.t === "label";

/** Words centred at c, wrapped to maxW in up to two lines (one label per line); a problem when they do not fit. */
function words(out: Part[], problems: string[], text: string, c: V3, maxW: number, o: { px?: number; color?: string; bold?: boolean; printed?: boolean } = {}) {
  // a word too wide at the given size steps down to SMALL (still over the floor) before it is called a problem
  const want = o.px ?? PX, px = wrap(text, want, maxW) || want <= SMALL ? want : SMALL, lines = wrap(text, px, maxW);
  if (!lines) problems.push(`"${text}" is too long for its place (${Math.round(maxW)} px)`);
  const ls = lines ?? [text], step = px * 1.2;
  ls.forEach((l, i) => out.push({ t: "label", text: l, c: [c[0], c[1] + ((ls.length - 1) / 2 - i) * step, c[2]], px, color: o.color ?? INK, bold: o.bold ?? true, anchor: "center", printed: o.printed }));
}

// ---------------------------------------------------------------- matrix2x2: four slabs on a back plate, the dividing cross standing out between them,
// the meaning cell standing forward, axes in front, points on pins
function matrix2x2(s: Extract<Spec, { kind: "matrix2x2" }>): VolForm {
  const parts: Part[] = [], problems: string[] = [];
  const W = 540, H = 420, gap = 12, qw = (W - gap) / 2, qh = (H - gap) / 2, back = 18, raised = 64, cross = 56;
  const qc = (i: number): [number, number] => [(i % 2 ? 1 : -1) * (qw / 2 + gap / 2), (i < 2 ? 1 : -1) * (qh / 2 + gap / 2)];
  parts.push({ t: "box", c: [0, 0, -back - 20 - 6], s: [W + 24, H + 24, 12], color: "#e4ddcf" });   // the plate the cells float in front of
  parts.push({ t: "box", c: [0, 0, (cross - back) / 2], s: [8, H + 14, cross + back], color: INK }, { t: "box", c: [0, 0, (cross - back) / 2], s: [W + 14, 8, cross + back], color: INK });   // the dividers
  for (let i = 0; i < 4; i++) {
    const [x, y] = qc(i), up = s.tint === i, d = up ? raised : back;
    parts.push({ t: "box", c: [x, y, -back + d / 2], s: [qw, qh, d], color: s.sts?.[i] ? STATE_FILL[s.sts[i]!] : up ? ACCENT_TINT : TINT });   // every cell's back is flush; the meaning cell is deeper
    // the cell's name printed on its front, top cells at their top and bottom cells at their bottom (as the flat drawing), clear of the points
    const ny = i < 2 ? y + qh / 2 - 42 : y - qh / 2 + 42;
    words(parts, problems, s.q[i], [x, ny, -back + d + LIFT], qw - 20, { color: up ? ACCENT : INK, printed: true });
  }
  const zA = 30;   // the axes stand in front of the cells
  if (s.axes !== false && s.x && s.y) {
    const xb = -H / 2 - 30, yl = -W / 2 - 30;
    parts.push({ t: "tube", pts: [[yl, xb, zA], [W / 2 + 34, xb, zA]], r: 3.5, color: INK, head: true }, { t: "tube", pts: [[yl, xb, zA], [yl, H / 2 + 34, zA]], r: 3.5, color: INK, head: true });
    const stagger = wordW(s.x[0], SMALL) + wordW(s.x[1], SMALL) + 30 > W ? 36 : 0;   // two long ends sit on two rows rather than on each other
    parts.push({ t: "label", text: s.x[0], c: [-W / 2, xb - 32, zA], px: SMALL, color: MUTED, anchor: "left" }, { t: "label", text: s.x[1], c: [W / 2, xb - 32 - stagger, zA], px: SMALL, color: MUTED, anchor: "right" });
    if (s.xName) parts.push({ t: "label", text: s.xName, c: [0, xb - 72 - stagger, zA], px: PX, color: INK, bold: true });   // the axis name under its two ends
    parts.push({ t: "label", text: s.y[0], c: [yl - 16, -H / 2 + 20, zA], px: SMALL, color: MUTED, anchor: "right" }, { t: "label", text: s.y[1], c: [yl - 16, H / 2 - 20, zA], px: SMALL, color: MUTED, anchor: "right" });
    if (s.yName) parts.push({ t: "label", text: s.yName, c: [yl, H / 2 + 70, zA], px: PX, color: INK, bold: true });
  }
  if (s.center) { const cw = Math.max(140, wordW(s.center, PX) + 44); parts.push({ t: "pill", c: [0, 0, cross + 14], w: cw, h: 56, d: 24, color: PAPER, rim: ACCENT }, { t: "label", text: s.center, c: [0, 0, cross + 26 + LIFT], px: PX, color: ACCENT, bold: true, printed: true }); }
  // points: a ball on a pin standing out of the board; its words take the first free spot round the ball (right, left, above, below, diagonals)
  const zP = 120, r = 13, at = (q: { x: number; y: number }): [number, number] => [lerp(-W / 2 + 40, W / 2 - 40, q.x), lerp(-H / 2 + 70, H / 2 - 70, q.y)];
  const taken = parts.filter(isLabel).map(labelBox), nWords = taken.length;   // the first nWords boxes are words (padded in the first tier), the rest are the balls
  for (const q of s.pts ?? []) { const [x, y] = at(q); taken.push([x - r - 4, y - r - 4, x + r + 4, y + r + 4]); parts.push({ t: "tube", pts: [[x, y, 0], [x, y, zP - r]], r: 2.5, color: MUTED }, { t: "ball", c: [x, y, zP], r, color: ACCENT }); }
  // a point's words stay on its own quadrant's plate and clear of the centre bars (8 wide) and the plate's edge: never under a bar, never off the plate.
  // Per point, three tiers: strict with a clear margin round every other word (words at different depths slide over each other as the viewer walks), strict, then loose
  // (only the old limits; the point's words may then cross a bar, so a problem is recorded). One crowded point never moves another point's words.
  const CLEAR = 12, EDGE = 18;
  for (const q of s.pts ?? []) {
    const [x, y] = at(q), g = 22;
    const spots: Label[] = ([[g, 0, "left"], [-g, 0, "right"], [0, 36, "center"], [0, -36, "center"], [g, 30, "left"], [-g, 30, "right"], [g, -30, "left"], [-g, -30, "right"]] as const)
      .map(([dx, dy, a]) => ({ t: "label", text: q.l, c: [x + dx, y + dy, zP], px: SMALL, color: INK, bold: true, anchor: a }));
    const sx = x >= 0 ? 1 : -1, sy = y >= 0 ? 1 : -1;
    const [qx0, qx1] = sx > 0 ? [CLEAR, W / 2 - EDGE] : [-W / 2 + EDGE, -CLEAR], [qy0, qy1] = sy > 0 ? [CLEAR, H / 2 - EDGE] : [-H / 2 + EDGE, -CLEAR];
    const inPlate = (b: number[]) => b[0] >= qx0 && b[2] <= qx1 && b[1] >= qy0 && b[3] <= qy1;
    const wl = wordW(q.l, SMALL), slid: Label[] = [36, -36, 66, -66, 96, -96, 126, -126].flatMap((dy) => [x, ...[0, 0.17, 0.33, 0.5, 0.67, 0.83, 1].map((u) => qx0 + wl / 2 + u * Math.max(0, qx1 - qx0 - wl))].map((cx) => ({ t: "label", text: q.l, c: [cx, y + dy, zP], px: SMALL, color: INK, bold: true, anchor: "center" } as Label)));   // slid along the plate when no spot round the ball fits
    const free = (b: number[], pad: number) => !taken.some((o, k) => { const p = k < nWords ? pad : 0; return overlaps(b, [o[0] - p, o[1] - p, o[2] + p, o[3] + p]); });
    const strictSpots = [...spots, ...slid];
    let pick = strictSpots.find((l) => inPlate(labelBox(l)) && free(labelBox(l), 14)) ?? strictSpots.find((l) => inPlate(labelBox(l)) && free(labelBox(l), 0));
    if (!pick) {
      pick = spots.find((l) => { const b = labelBox(l); return b[0] >= -W / 2 - 40 && b[2] <= W / 2 + 40 && free(b, 0); });
      problems.push(pick ? `point "${q.l}" has no spot clear of the bars and its plate; its words use the loose rule and may cross a bar` : `point "${q.l}" has no free spot for its words`);
    }
    const l = pick ?? spots[0]; taken.push(labelBox(l)); parts.push(l);
  }
  return { parts, size: [W + 160, H + 130, raised + zP], problems };
}

// ---------------------------------------------------------------- loop: pills on a ring, links as arcs bowing out toward the user, the loop's mark set back
function loop(s: Extract<Spec, { kind: "loop" }>): VolForm {
  const parts: Part[] = [], problems: string[] = [], n = s.nodes.length, rx = 210, ry = 160, ph = 52, pd = 30;
  const pos = s.nodes.map((_, i): [number, number] => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; return [rx * Math.cos(a), -ry * Math.sin(a)]; });   // clockwise from the top
  const pw = s.nodes.map((l) => Math.max(120, wordW(l, PX) + 40));
  s.nodes.forEach((l, i) => parts.push({ t: "pill", c: [pos[i][0], pos[i][1], 0], w: pw[i], h: ph, d: pd, color: PAPER, rim: INK }, { t: "label", text: l, c: [pos[i][0], pos[i][1], pd / 2 + LIFT], px: PX, color: INK, bold: true, printed: true }));
  const inPill = (q: V3, i: number, pad: number) => Math.abs(q[0] - pos[i][0]) < pw[i] / 2 + pad && Math.abs(q[1] - pos[i][1]) < ph / 2 + pad;
  const seen = new Map<string, number>();
  for (const k of s.links) {
    if (!pos[k.a] || !pos[k.b] || k.a === k.b) { problems.push("loop link index out of range"); continue; }
    const pair = [k.a, k.b].sort().join("-"), nth = seen.get(pair) ?? 0; seen.set(pair, nth + 1);
    const A: V3 = [pos[k.a][0], pos[k.a][1], 0], B: V3 = [pos[k.b][0], pos[k.b][1], 0], mx = (A[0] + B[0]) / 2, my = (A[1] + B[1]) / 2;
    // an arc between ring neighbours bows outward and toward the user; one across the ring bends sideways; a second link on the same pair bows away from the user
    const bow = nth % 2 ? -80 : 110, out = Math.hypot(mx, my) > 60, c: V3 = out ? [mx * 1.35, my * 1.35, bow] : [mx + (B[1] - A[1]) * 0.25, my - (B[0] - A[0]) * 0.25, bow];
    const pts: V3[] = [];
    for (let t = 0; t <= 1.0001; t += 0.025) { const q = [0, 1, 2].map((j) => (1 - t) ** 2 * A[j] + 2 * (1 - t) * t * c[j] + t * t * B[j]) as V3; if (!inPill(q, k.a, 6) && !inPill(q, k.b, 16)) pts.push(q); }
    if (pts.length < 4) { problems.push("loop: two nodes sit too close for an arrow"); continue; }
    const col = k.s === "-" ? ACCENT : MUTED, m = pts[Math.floor(pts.length / 2)];
    parts.push({ t: "tube", pts, r: 3.2, color: col, head: true });
    parts.push({ t: "coin", c: m, r: 20, d: 8, color: PAPER, rim: col }, { t: "label", text: k.s === "-" ? "–" : "+", c: [m[0], m[1], m[2] + 4 + LIFT], px: 30, color: k.s === "-" ? ACCENT : INK, bold: true, printed: true });
  }
  // the loop's mark: a coin with its letter, a circular arrow round it (clockwise for R, anticlockwise for B), its name under it; set back behind the ring
  // each mark takes the first spot near its default where its ring clears every sign, pill and other mark, and its name clears every word
  const zL = -70, LP: [number, number][] = s.loops?.length === 2 ? [[-95, -10], [95, -10]] : [[0, 0]];
  const signs = parts.filter((p): p is Extract<Part, { t: "coin" }> => p.t === "coin"), placed: [number, number][] = [];
  const pillBox = (i: number) => [pos[i][0] - pw[i] / 2, pos[i][1] - ph / 2, pos[i][0] + pw[i] / 2, pos[i][1] + ph / 2];
  const nameBox = (x: number, y: number, name?: string) => (name ? labelBox({ t: "label", text: name, c: [x, y - 84, zL], px: SMALL, color: MUTED }) : null);
  const clear = (x: number, y: number, name?: string) => {
    const ring = [x - 62, y - 62, x + 62, y + 62], nb = nameBox(x, y, name);
    return !signs.some((c) => Math.hypot(c.c[0] - x, c.c[1] - y) < c.r + 62) && !placed.some(([a, b]) => Math.hypot(a - x, b - y) < 140)
      && !s.nodes.some((_, i) => overlaps(ring, pillBox(i)) || (nb && overlaps(nb, pillBox(i)))) && !(nb && (signs.some((c) => overlaps(nb, [c.c[0] - c.r, c.c[1] - c.r, c.c[0] + c.r, c.c[1] + c.r])) || placed.some(([a, b]) => overlaps(nb, [a - 62, b - 62, a + 62, b + 62]))));
  };
  const spotsFor = ([bx, by]: [number, number]) => [0, -30, 30, -60, 60, -90, 90, -120].flatMap((dy) => [0, 40, -40, 80, -80, 120, -120].map((dx): [number, number] => [bx + dx, by + dy]));
  (s.loops ?? []).forEach((lp, i) => {
    const spot = spotsFor(LP[i]).find(([a, b]) => clear(a, b, lp.name)) ?? spotsFor(LP[i]).find(([a, b]) => clear(a, b));
    if (!spot) problems.push(`loop mark ${lp.l} has no free spot`);
    const [x, y] = spot ?? LP[i], ccw = /^b/i.test(lp.l), arc: V3[] = []; placed.push([x, y]);
    parts.push({ t: "coin", c: [x, y, zL], r: 36, d: 14, color: PAPER, rim: INK }, { t: "label", text: lp.l, c: [x, y, zL + 7 + LIFT], px: 32, color: INK, bold: true, printed: true });
    for (let t = 0; t <= 1.0001; t += 0.04) { const a = Math.PI / 2 + (ccw ? 1 : -1) * (-Math.PI * 0.35 + t * Math.PI * 1.55); arc.push([x + 54 * Math.cos(a), y + 54 * Math.sin(a), zL]); }
    parts.push({ t: "tube", pts: arc, r: 3.5, color: ACCENT, head: true });
    if (lp.name) parts.push({ t: "label", text: lp.name, c: [x, y - 84, zL], px: SMALL, color: MUTED, bold: true });
  });
  const wMax = Math.max(...pos.map((p, i) => Math.abs(p[0]) + pw[i] / 2)) * 2;
  return { parts, size: [Math.max(wMax, 2 * rx * 1.35), 2 * ry * 1.35 + ph, 110 + 80], problems };
}

// ---------------------------------------------------------------- layers: real slabs stacked (a stack, a stepped pyramid, a ladder, an iceberg)
function layers(s: Extract<Spec, { kind: "layers" }>): VolForm {
  const parts: Part[] = [], problems: string[] = [], n = s.layers.length, step = Math.min(74, 460 / n), hh = step - 10, top = (n * step) / 2;
  const yAt = (i: number) => top - i * step - step / 2;
  if (s.ladder) {
    // a ladder leaning away from the user: its foot (the last layer) nearest, its top rung furthest back, so climbing reads as going up and away
    const lx = -230, rx = 230, y0 = yAt(n - 1) - hh, y1 = yAt(0) + hh, lean = 90, zAt = (y: number) => lerp(lean, -lean, (y - y0) / (y1 - y0));
    parts.push({ t: "tube", pts: [[lx, y0, zAt(y0)], [lx, y1, zAt(y1)]], r: 6, color: INK }, { t: "tube", pts: [[rx, y0, zAt(y0)], [rx, y1, zAt(y1)]], r: 6, color: INK });
    s.layers.forEach((l, i) => { const y = yAt(i), z = zAt(y); parts.push({ t: "pill", c: [0, y, z], w: rx - lx, h: Math.min(46, hh), d: 22, color: i === 0 ? ACCENT_TINT : TINT, rim: i === 0 ? ACCENT : INK }); words(parts, problems, l, [0, y, z + 11 + LIFT], rx - lx - 40, { printed: true, bold: i === 0 }); });
    parts.push({ t: "tube", pts: [[rx + 60, y0 + 10, zAt(y0 + 10) + 20], [rx + 60, y1 - 10, zAt(y1 - 10) + 20]], r: 5, color: ACCENT, head: true });
    return { parts, size: [rx - lx + 160, y1 - y0 + 40, 2 * lean + 40], problems };
  }
  const base = 500, tip = 150, wl = s.waterline, wAt = (i: number) => (s.pyramid ? lerp(tip, base, n === 1 ? 1 : i / (n - 1)) : base - 40);
  let beside = 0;
  s.layers.forEach((l, i) => {
    // a pyramid narrows toward its top in width and in depth (a stepped pyramid from any side); a stack keeps one width and one depth and steps
    // down toward the user like stairs, so from the seat (above it) each slab shows its top as well as its front
    const w = wAt(i), d = s.pyramid ? w * 0.6 : 160, y = yAt(i), z = s.pyramid ? 0 : (i - (n - 1) / 2) * 24, below = wl !== undefined && i >= wl;
    parts.push({ t: "box", c: [0, y, z], s: [w, hh, d], color: i === 0 ? ACCENT_TINT : below ? "#e3dccd" : TINT });
    if (wrap(l, PX, w - 28, 1)) words(parts, problems, l, [0, y, z + d / 2 + LIFT], w - 28, { printed: true, color: i === 0 ? ACCENT : INK });
    else { parts.push({ t: "label", text: l, c: [w / 2 + 24, y, z + d / 2], px: PX, color: INK, bold: true, anchor: "left" }); beside = Math.max(beside, w / 2 + 24 + wordW(l, PX) - base / 2); }   // too wide for its step: the words stand beside it
  });
  if (wl !== undefined && wl > 0 && wl < n) {
    const y = top - wl * step + 5, sw = base + 160;
    parts.push({ t: "sheet", c: [0, y, 0], w: sw, d: 320, color: ACCENT_TINT, opacity: 0.55 });
    parts.push({ t: "label", text: "seen", c: [-sw / 2, y + 26, 160], px: SMALL, color: ACCENT, bold: true, anchor: "left" }, { t: "label", text: "hidden", c: [-sw / 2, y - 26, 160], px: SMALL, color: ACCENT, bold: true, anchor: "left" });
  }
  return { parts, size: [base + (wl !== undefined ? 160 : 0) + 2 * beside, n * step + 20, s.pyramid ? base * 0.6 : 320], problems };
}

export const VOL_KINDS: { [K in Spec["kind"]]?: (s: Extract<Spec, { kind: K }>) => VolForm } = { matrix2x2, loop, layers, system, table };
/** Drawing ability d2: the words of a key and of the fact lines are set to read at least NOTE_SEAT px from the seat in a 1080-tall view; that is 26 px in a 992-tall window (26 * 1080 / 992 = 28.3, so 29). */
export const NOTE_SEAT = 29, NOTE_GAP = 28, NOTE_ROW = 46;
/** The colour key and fact lines of a spec (d2) as a paper board standing under the object, its words printed on it. Nothing is added when the spec has neither
 *  (and uses no state), so an older spec lays out exactly as before. Returns the board's lowest y (or null) and pushes any problem. */
function noteBoard(f: VolForm, spec: Spec): number | null {
  const used = stUsed(spec), key = Array.isArray(spec.key) ? spec.key : used.map((st) => ({ st, l: STATE_NAME[st] })), facts = spec.facts ?? [];
  if (!key.length && !facts.length) return null;
  const { X, Y, Z } = extentOf(f.parts), wb = Math.max(560, Math.min(Math.max(...X) - Math.min(...X), 1300)), x0 = -wb / 2;
  const front = Math.max(0, ...f.parts.filter((p): p is Extract<Part, { t: "box" }> => p.t === "box").map((p) => p.c[2] + p.s[2] / 2)), zb = front + 20, pz = zb + 8 + LIFT;
  // a word's seat px at x is px * SEAT / (SEAT - (z cos TURN - |x| sin TURN)); solve px for the worst x the board reaches, so every line holds NOTE_SEAT
  const px = Math.max(30, Math.ceil((NOTE_SEAT * (SEAT_PX - (pz * Math.cos(TURN) - (wb / 2) * Math.sin(TURN)))) / SEAT_PX));
  const items: Part[] = [], sw = 46, sh = 32; let y = Math.min(...Y) - NOTE_GAP - 20, top = y + 20, cx = x0;
  if (key.length) {
    const rowW = (k: { l: string }) => sw + 14 + wordW(k.l, px) + 44;
    key.forEach((k) => { if (cx > x0 && cx + rowW(k) - 44 > x0 + wb) { cx = x0; y -= NOTE_ROW; }
      items.push({ t: "box", c: [cx + sw / 2, y, zb + 6], s: [sw, sh, 12], color: STATE_FILL[k.st] }, { t: "label", text: k.l, c: [cx + sw + 14, y, pz], px, color: INK, bold: true, anchor: "left", printed: true }); cx += rowW(k); });
    y -= NOTE_ROW;
  }
  for (const t of facts) {
    const lines = wrap("• " + t, px, wb, 3); if (!lines) f.problems.push(`fact "${t.slice(0, 40)}" is too long for the board (${Math.round(wb)} px at ${px} px)`);
    for (const l of lines ?? ["• " + t]) { items.push({ t: "label", text: l, c: [x0, y, pz], px, color: INK, bold: false, anchor: "left", printed: true }); y -= px * 1.18; }
    y -= 6;
  }
  const bottom = y + px * 1.18 + 6 - px * 0.7, h = top - bottom + 14;
  f.parts.push({ t: "box", c: [0, (top + bottom) / 2, zb], s: [wb + 48, h, 16], color: PAPER }, ...items);
  return (top + bottom) / 2 - h / 2;
}
/** The spec as a volumetric object with its title (if any) standing above it; null when its kind has no builder yet (the room keeps the flat tile). */
export function volForm(spec: Spec, title?: string): VolForm | null {
  const b = VOL_KINDS[spec.kind] as ((s: Spec) => VolForm) | undefined; if (!b) return null;
  const f = b(spec), t = title ?? spec.title, topY = f.size[1] / 2, low = noteBoard(f, spec);
  // the board hangs under the object but the form's size stays the object's own: size is the clear plane the room's edge rule and placement read, and a plane grown to hold the board ran past the window and the room faded the whole form to 0.57 (measured at r = 9)
  if (t) { const top = Math.max(topY, ...f.parts.filter(isLabel).map((l) => labelBox(l)[3])); f.parts.push({ t: "label", text: t, c: [0, top + 30, 0], px: TITLE, color: MUTED, bold: true }); f.size = [Math.max(f.size[0], wordW(t, TITLE)), f.size[1] + 100, f.size[2]]; }
  if (low !== null) { centre(f); const { X, Y } = extentOf(f.parts); f.foot = { w: 2 * Math.max(...X.map(Math.abs)), y0: Math.min(...Y), y1: Math.max(...Y) }; }
  return f;
}
/** Where the door stands a made drawing (sysframe.ts SEAT_RING = 9 round the seat; bubblethings.tsx cardY(9) = 3.2) and the window it is judged in (1728x992). */
export const BOARD_STAND = { r: 9, yc: 3.2 }, BOARD_WIN: [number, number] = [1728, 992];
/** A form with a board is moved up or down (everything, tubes and turn points too) so its screen box stands centred in the window from the door's stand: the room stands an object by its
 *  origin and a fit has no vertical offset, so a board hanging under the object would otherwise run off the foot while the head has room (measured: K 1.00 centred, 0.81 not). */
function centre(f: VolForm) {
  const [W, H] = BOARD_WIN, mid = (off: number) => { const q = sysBox(f.parts, 1, W, H, BOARD_STAND, [0, off]); return q ? (q[1] + q[3]) / 2 : null; };
  let off = 0; for (let i = 0; i < 8; i++) { const m = mid(off), m1 = mid(off + 1); if (m === null || m1 === null) return; const e = H / 2 - m; if (Math.abs(e) < 0.05) break; off += e / (m1 - m || 1); }
  const up = (v: V3): V3 => [v[0], v[1] + off, v[2]];
  f.parts = f.parts.map((p): Part => (p.t === "tube" ? { ...p, pts: p.pts.map(up), ...(p.turn ? { turn: up(p.turn) } : {}) } : { ...p, c: up(p.c), ...("turn" in p && p.turn ? { turn: up(p.turn) } : {}) }) as Part);
}
/** Why a spec's key and facts cannot stand (null when they can): from the door's stand, in the user's window, at the size the room fits it to, the whole form must be on screen and every word at least 26 px. */
export function boardRefusal(spec: Spec): string | null {
  const f = volForm(spec, spec.title); if (!f) return null;
  const [W, H] = BOARD_WIN, fit = spec.kind === "system" ? sysFit(f.parts, W, H, BOARD_STAND) : { k: 1, ox: 0, oy: 0 }, box = sysBox(f.parts, fit.k, W, H, BOARD_STAND, [fit.ox, fit.oy]);
  const small = Math.min(...f.parts.filter(isLabel).map((l) => wordPx(l, fit.k, W, H, BOARD_STAND, [fit.ox, fit.oy])));
  if (!box || box[0] < 7.9 || box[1] < 7.9 || box[2] > W - 7.9 || box[3] > H - 7.9) return `the key and facts do not fit: the form with them runs off a ${W}x${H} window; drop facts or shorten them`;
  if (small < LABEL_MIN - 0.05) return `the key and facts make the form too big to read: its smallest word would be ${small.toFixed(1)} px (26 needed) in a ${W}x${H} window; drop facts or parts`;
  return null;
}
/** Every pair of standing or printed words that sit on each other in the front view (none for a good layout). */
export function labelClashes(f: VolForm): [string, string][] {
  const ls = f.parts.filter(isLabel), out: [string, string][] = [];
  for (let i = 0; i < ls.length; i++) for (let j = i + 1; j < ls.length; j++) if (overlaps(labelBox(ls[i]), labelBox(ls[j]))) out.push([ls[i].text, ls[j].text]);
  return out;
}
