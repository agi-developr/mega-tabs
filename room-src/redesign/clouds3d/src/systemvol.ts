// Volumetric engine: a whole system (formdraw.ts kind "system") laid out as one walkable object, from the parts formvol.ts draws.
// Layers stand at depth like a stadium: the first layer lowest and nearest the user, each next one raised and set back, so every layer shows.
// Parts are pills on their layer's plate with their words printed on the front; a part with an inside carries an accent rim and a "+" coin,
// and clicking it glides into that inside (bubblethings.tsx, userData.sysPart). Links are tubes that bow toward the user between part fronts, with a
// head on the part they point to; they are drawn only while the user points at one of their parts (hoverView), and at rest a muted line counts them. The loop is a ring of step pills beside the layers, arrows round it, its name under it.
// Pure layout, no three.js; units are seat px (formvol.ts header). Every word is sized from where it stands, so a word on a back layer or far to
// the side is set larger and still reads 26 px or more from the seat (the same rule formvol.test.ts checks with seatPx).
import { INK, MUTED, ACCENT, PAPER, TINT, ACCENT_TINT, STATE_FILL, mixHex, insideSpec, type Spec } from "./formdraw";
import { wrap, labelBox, volForm, SEAT_PX, type Part, type V3, type VolForm } from "./formvol";

type Sys = Extract<Spec, { kind: "system" }>;
const PW = 190, PH = 80, PD = 26, GAP = 36, VGAP = 16, PER_ROW = 5, PAD = 22, HEAD = 46, DEPTH = 110, LIFT = 1.5, TARGET = 27, PLATE_D = 20;
// link lanes: spacing between lanes, margin above the first row of parts, tube radius, first side lane off the plate edge, side lane spacing
/** the words that name a thing (a plate, the loop, the back pill) stand in this dark brown on every system, one hue with the accent (the accent on its
 *  plate measured 1.4 to 1 in the room as drawn); the count line takes the darker muted. litLum below is what the unit test checks both against. */
export const NAME_INK = "#47200a", COUNT_INK = "#625c52";
/** Light the room gives a solid facing the user, the light a system adds to its plates, pills and coins so they come
 *  out cream and not grey (emissive, formvol3d.tsx), and how far a dimmed word moves toward the cloud (dimmed 0.72 like its pill it came out pale on grey). */
export const ROOM_LIT = 0.283, SYS_LIFT = 0.24, DIM_WORD = 0.12;
const rgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
/** Relative luminance of a colour as WCAG reads it. */
export const lumOf = (c: string) => { const v = rgb(c).map((x) => x / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
/** Luminance of a plate or pill of colour c as the room draws it in a system (room light plus SYS_LIFT), unfogged and at full opacity. */
export const litLum = (c: string) => lumOf(c) * (ROOM_LIT + SYS_LIFT);
/** The colour a word takes while a part the user is not pointing at is dimmed: its own colour moved a little toward the cloud (the dim is carried by the pills and rims); a light word (the + on its coin) goes dark. */
export const dimWord = (c: string, cloud = "#fdfcfa") => (lumOf(c) > 0.5 ? NAME_INK : "#" + rgb(c).map((x, i) => Math.round(x * (1 - DIM_WORD) + rgb(cloud)[i] * DIM_WORD).toString(16).padStart(2, "0")).join(""));
const LG = 6, LM = 9, LR = 2.2, SIDE = 18, SG = 7, LINK_R = 3;
// the count line's gap over the top of the object, and the room kept over the highest part for the title (formvol.ts volForm sets it there)
const COUNT_GAP = 16, TITLE_GAP = 8;
// the loop column: its gap from the side lanes, how far its return arrow stands out, the gap between steps (the down arrow), how far it stands
// forward of the front layer, where its centre may stand at most (seat px right of the object's centre), and the half view width the front layer keeps inside
const LOOP_GAP = 14, RET = 26, LOOP_VG = 36, LOOP_DZ = 30, LOOP_X = 500, FRAME_X = 955;
export const BACK_ID = "‹back";   // the sysPart id of the back pill in an inside view

/** The px a word needs at depth z so it reads TARGET px from the seat (x kept so callers read the same). */
// A system faces the seat square (formvol3d volPose), so a word is sized for its depth alone; turned, the far side set 2 lines too tall for a pill.
const pxAt = (x: number, z: number, lo = 30) => Math.max(lo, Math.ceil((TARGET * (SEAT_PX - z)) / SEAT_PX));

function printed(out: Part[], problems: string[], text: string, c: V3, maxW: number, o: { color?: string; bold?: boolean; anchor?: "left" | "center"; most?: number; part?: string; turn?: V3 } = {}) {
  // seatPx reads a word from its anchor point, so the size is solved there; a word too wide at 30 px steps down, never under what its place needs
  const need = pxAt(c[0], c[2], 0); let px = Math.max(30, need), lines = wrap(text, px, maxW, o.most ?? 2);
  while (!lines && px - 1 >= need && px > 27) { px -= 1; lines = wrap(text, px, maxW, o.most ?? 2); }
  if (!lines) problems.push(`"${text}" is too long for its place (${Math.round(maxW)} px at ${px} px)`);
  const ls = lines ?? [text], step = px * 1.2;
  ls.forEach((l, i) => out.push({ t: "label", text: l, c: [c[0], c[1] + ((ls.length - 1) / 2 - i) * step, c[2]], px, color: o.color ?? INK, bold: o.bold ?? true, anchor: o.anchor ?? "center", printed: true, ...(o.part ? { part: o.part } : {}), ...(o.turn ? { turn: o.turn } : {}) }));
}

/** A route with a point every `step` units and its corners kept, so the renderer's smooth curve through it stays on the route. */
function dense(pts: V3[], step = 10): V3[] {
  const out: V3[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]); if (len < 0.5) continue;
    const n = Math.ceil(len / step);
    for (let t = 1; t <= n; t++) out.push([a[0] + ((b[0] - a[0]) * t) / n, a[1] + ((b[1] - a[1]) * t) / n, a[2] + ((b[2] - a[2]) * t) / n]);
  }
  return out;
}

/** The real extent of every part (seen from the front): each part's x and y edges and its depth. */
export function extentOf(ps: Part[]): { X: number[]; Y: number[]; Z: number[] } {
  const X: number[] = [], Y: number[] = [], Z: number[] = [];
  for (const p of ps) {
    if (p.t === "tube") { for (const q of p.pts) { X.push(q[0]); Y.push(q[1]); Z.push(q[2]); } continue; }
    if (p.t === "label") { const b = labelBox(p); X.push(b[0], b[2]); Y.push(b[1], b[3]); Z.push(p.c[2]); continue; }
    const [hw, hh] = p.t === "box" ? [p.s[0] / 2, p.s[1] / 2] : p.t === "pill" ? [p.w / 2, p.h / 2] : p.t === "sheet" ? [p.w / 2, 0] : [p.r, p.r];
    X.push(p.c[0] - hw, p.c[0] + hw); Y.push(p.c[1] - hh, p.c[1] + hh); Z.push(p.c[2]);
  }
  return { X, Y, Z };
}

/** A system spec as laid out: back names the whole system (an inside view), wide adds that much plate width (an inside view widened to its parent's shape). */
export type SysView = Sys & { back?: string; wide?: number };
export function system(s: SysView): VolForm {
  let parts: Part[] = [];
  const problems: string[] = [], n = s.layers.length, all = s.layers.flatMap((l) => l.parts);
  if (all.length > 20) problems.push(`${all.length} parts, 20 at most`);
  // the widest layer sets one plate width for all, so the stadium reads as one object
  const cols = Math.min(PER_ROW, Math.max(...s.layers.map((l) => l.parts.length))), plateW = Math.max(cols * PW + (cols - 1) * GAP + 2 * PAD, 420) + Math.max(0, s.wide ?? 0);
  const linked = new Set((s.links ?? []).flatMap((k) => [k.a, k.b]));
  // where each part stands across its plate: the first row centred; later rows on the same column grid, so the gaps between columns line up and a link can climb one
  const at = new Map<string, { i: number; row: number; x: number }>();
  s.layers.forEach((l, i) => l.parts.forEach((q, j) => {
    const row = Math.floor(j / PER_ROW), inRow = Math.min(PER_ROW, l.parts.length - row * PER_ROW), c = j % PER_ROW;
    at.set(q.id, { i, row, x: (row === 0 ? c - (inRow - 1) / 2 : Math.floor((cols - inRow) / 2) + c - (cols - 1) / 2) * (PW + GAP) });
  }));
  // each layer keeps a lane band under its name, sized by the links that touch it (the band a link from a first-row part runs along; linkPath below)
  const lanes = s.layers.map(() => [0, 0]), sideN = [0, 0];
  const routes: { a: string; b: string; sd: number; la: number; lb: number; g: number }[] = [];
  for (const k of s.links ?? []) {
    const A = at.get(k.a), B = at.get(k.b); if (!A || !B) { problems.push(`link to unknown part ${k.a}->${k.b}`); continue; }
    const sd = (A.x + B.x) / 2 < 0 ? 0 : 1, la = lanes[A.i][sd]++, lb = A.i === B.i ? la : lanes[B.i][sd]++;
    routes.push({ a: k.a, b: k.b, sd, la, lb, g: A.i === B.i ? -1 : sideN[sd]++ });
  }
  const sideW = (sd: number) => (sideN[sd] ? SIDE + (sideN[sd] - 1) * SG : 0);
  // the loop is a column of step pills right of the side lanes, stood forward of the front layer (a walk of 35 degrees either way
  // keeps it whole and facing the user, see the loop below). Across, the object is centred on its origin, then moved left as far as the front layer's
  // near edge allows (seen from the seat, with its side lanes, it stays inside the 1920-wide view), so the loop stands near the middle
  const SW = 164, loopCx = plateW / 2 + sideW(1) + LOOP_GAP + SW / 2, zFront = ((n - 1) / 2) * DEPTH + PLATE_D / 2;
  const rightX = s.loop ? loopCx + SW / 2 + RET + 6 : plateW / 2 + sideW(1), leftX = -plateW / 2 - sideW(0) - LR;
  const oxMid = -(rightX + leftX) / 2, oxMin = (-FRAME_X * (SEAT_PX - (zFront + 4))) / SEAT_PX - leftX;   // oxMin: the front layer's left lane at the frame's edge
  const ox = s.loop ? Math.max(oxMin, Math.min(oxMid, LOOP_X - loopCx)) : oxMid;
  const band = lanes.map(([l, r]) => { const m = Math.max(l, r); return m ? (m - 1) * LG + 2 * LM : 0; });
  const heights = s.layers.map((l, i) => HEAD + band[i] + Math.ceil(l.parts.length / PER_ROW) * (PH + VGAP) - VGAP + PAD);
  const total = heights.reduce((a, b) => a + b, 0) + (n - 1) * 6, L: { top: number; zf: number }[] = [], pos = new Map<string, [number, number]>();
  let yTop = -total / 2;   // build from the bottom (layer 0) up
  s.layers.forEach((l, i) => {
    const h = heights[i], yc = yTop + h / 2, z = ((n - 1) / 2 - i) * DEPTH, zf = z + PLATE_D / 2, top = yc + h / 2;
    yTop += h + 6; L.push({ top, zf });
    parts.push({ t: "box", c: [ox, yc, z], s: [plateW, h, PLATE_D], color: i % 2 ? "#e6dfd1" : TINT });
    printed(parts, problems, l.name, [ox - plateW / 2 + PAD, top - HEAD / 2, zf + LIFT], plateW - 2 * PAD, { color: NAME_INK, anchor: "left", most: 1 });   // every system names its tiers in NAME_INK (it was the accent, faintest on the plate, and only a drawing with states, a key or facts took the darker TIER)
    l.parts.forEach((q) => {
      const P = at.get(q.id)!, x = ox + P.x, y = top - HEAD - band[i] - P.row * (PH + VGAP) - PH / 2, zp = zf + PD, deep = !!q.inside;
      parts.push({ t: "pill", c: [x, y, zf + PD / 2], w: PW, h: PH, d: PD, color: q.st ? (deep ? mixHex(STATE_FILL[q.st], ACCENT_TINT, 0.4) : STATE_FILL[q.st]) : deep ? ACCENT_TINT : PAPER, rim: deep ? ACCENT : MUTED, sys: deep ? q.id : undefined, part: q.id });
      printed(parts, problems, q.l, [x, y, zp + LIFT], PW - 20, { part: q.id });
      if (deep) { const cx = x + PW / 2 + 2, cy = y + PH / 2 - 12;   /* the coin sits on the right end of the pill, half off it, so the words keep the whole pill */ parts.push({ t: "coin", c: [cx, cy, zp + 3], r: 15, d: 6, color: ACCENT, sys: q.id, part: q.id }); parts.push({ t: "label", text: "+", c: [cx, cy, zp + 6 + LIFT], px: pxAt(cx, zp), color: PAPER, bold: true, anchor: "center", printed: true, part: q.id }); }
      // a part with links carries a small dot on its left end (links are drawn only while the user points at a part, so the dot says they are there)
      if (linked.has(q.id)) parts.push({ t: "coin", c: [x - PW / 2 - 2, y + PH / 2 - 12, zp + 3], r: 8, d: 5, color: MUTED, part: q.id });
      pos.set(q.id, [x, y]);
    });
  });
  const zb = (i: number) => L[i].zf + 4, zm = (i: number) => L[i].zf + PD / 2;
  // a link takes the shortest readable path, never doubling back. It leaves its part by the edge that faces the other part (its top
  // when the other stands higher, its bottom when lower, its top when level), runs along the free channel there (the lane band over a first row,
  // the gap between two rows, the plate's foot under a last row), climbs or drops in one free column (straight up its own column when nothing is in
  // the way, else the column gap nearest the straight line, the plate's side only when no gap is free), runs along the other part's channel and
  // enters it with its head. Every candidate column is checked against every pill (with its dot and "+" coin) and every layer name it passes.
  const rows = s.layers.map((l) => Math.ceil(l.parts.length / PER_ROW)), names = parts.filter((p): p is Extract<Part, { t: "label" }> => p.t === "label" && !p.part).map(labelBox);
  const chan = (id: string, up: boolean): number => { const A = at.get(id)!, y = pos.get(id)![1];
    if (up) return A.row === 0 ? L[A.i].top - HEAD - LM : y + PH / 2 + VGAP / 2;
    return A.row === rows[A.i] - 1 ? y - PH / 2 - PAD / 2 : y - PH / 2 - VGAP / 2; };
  const gaps = Array.from({ length: Math.max(0, cols - 1) }, (_, c) => ox + (c - (cols - 1) / 2) * (PW + GAP) + PW / 2 + 21.5);
  const free = (x: number, y0: number, y1: number, skip: string[]) => { const lo = Math.min(y0, y1), hi = Math.max(y0, y1), m = LINK_R + 0.5;   // the gap between two pills is 9 clear (a dot pokes 10 out of a pill, a coin 17)
    for (const [id, [px, py]] of pos) { if (skip.includes(id)) continue;
      if (py + PH / 2 + 3 > lo && py - PH / 2 < hi && x + m > px - PW / 2 - 10 && x - m < px + PW / 2 + 17) return false; }
    return !names.some((b) => b[3] + m > lo && b[1] - m < hi && x + m > b[0] && x - m < b[2]); };
  const linkPath = (a: string, b: string): V3[] => {
    const A = at.get(a)!, B = at.get(b)!, [xa, ya] = pos.get(a)!, [xb, yb] = pos.get(b)!, up = yb > ya + 1, level = Math.abs(yb - ya) <= 1;
    const ha = chan(a, up || level), hb = chan(b, !up || level), ea: V3 = [xa, ya + (up || level ? 1 : -1) * (PH / 2 + 1), zm(A.i)], eb: V3 = [xb, yb + (!up || level ? 1 : -1) * (PH / 2 + 1), zm(B.i)];
    const side = [ox - plateW / 2 - SIDE, ox + plateW / 2 + SIDE];
    const cands = [...new Set([xa, xb, ...gaps.sort((p, q) => Math.abs(p - (xa + xb) / 2) - Math.abs(q - (xa + xb) / 2))])].filter((x) => free(x, ha, hb, [a, b]));
    const xg = cands.length ? cands.reduce((p, q) => (Math.abs(xa - q) + Math.abs(q - xb) < Math.abs(xa - p) + Math.abs(p - xb) - 0.5 ? q : p)) : side.reduce((p, q) => (Math.abs(xa - q) < Math.abs(xa - p) ? q : p));
    // the climb: it steps back (or forward) to the next layer's depth in the 6-unit gap over (or under) each plate edge it crosses
    const climb: V3[] = [[xg, ha, zb(A.i)]]; let i = A.i;
    while (i !== B.i) { const n = B.i > i ? i + 1 : i - 1, yEdge = B.i > i ? L[i].top + 3 : L[n].top + 3; climb.push([xg, yEdge - (B.i > i ? 2 : -2), zb(i)], [xg, yEdge + (B.i > i ? 2 : -2), zb(n)]); i = n; }
    climb.push([xg, hb, zb(B.i)]);
    const pts: V3[] = [ea, [xa, ha, zb(A.i)], ...climb, [xb, hb, zb(B.i)], eb], out: V3[] = [];
    for (const q of pts) { const l = out[out.length - 1]; if (!l || Math.hypot(q[0] - l[0], q[1] - l[1], q[2] - l[2]) > 0.5) out.push(q); }
    return out;
  };
  for (const r of routes) parts.push({ t: "tube", pts: dense(linkPath(r.a, r.b)), r: LINK_R, color: ACCENT, head: true, of: [r.a, r.b] });
  // the loop: its step pills in a column, an arrow down between each two, a return arrow up its right side into the first, its name under it.
  // It stands LOOP_DZ forward of the front layer, so a link's side lane (at its layer's depth) passes behind it and never over a step, and the
  // whole loop turns as one round its centre to face the user (turn), so walked 35 degrees either way no step is seen edge-on
  if (s.loop) {
    const k = s.loop.steps.length, z = zFront + LOOP_DZ, cx = ox + loopCx, px = Math.max(30, pxAt(cx, z + PD + LIFT, 0));
    const nl = Math.max(...s.loop.steps.map((st) => (wrap(st, px, SW - 24, 2) ?? [st, st]).length)), sh = Math.round(nl * px * 1.2 + 26);
    const colH = k * sh + (k - 1) * LOOP_VG, ys = s.loop.steps.map((_, i) => colH / 2 - sh / 2 - i * (sh + LOOP_VG)), turn: V3 = [cx, 0, z + PD / 2];
    s.loop.steps.forEach((st, i) => { parts.push({ t: "pill", c: [cx, ys[i], z + PD / 2], w: SW, h: sh, d: PD, color: PAPER, rim: INK, turn }); printed(parts, problems, st, [cx, ys[i], z + PD + LIFT], SW - 24, { turn }); });
    // down arrows: from just under a step to just over the next (the head adds about 21 past the end, so the tip stops 3 short of the next rim)
    for (let i = 0; i + 1 < k; i++) parts.push({ t: "tube", pts: [[cx, ys[i] - sh / 2 - 5, z + PD / 2], [cx, ys[i + 1] + sh / 2 + 27, z + PD / 2]], r: 3.2, color: ACCENT, head: true, turn });
    const rx = cx + SW / 2 + RET, yl = ys[k - 1], y0 = ys[0];
    parts.push({ t: "tube", pts: dense([[cx + SW / 2 + 5, yl, z + PD / 2], [rx, yl, z + PD / 2], [rx, y0, z + PD / 2], [cx + SW / 2 + 27, y0, z + PD / 2]]), r: 3.2, color: ACCENT, head: true, turn });
    printed(parts, problems, `${s.loop.name} ↺`, [cx, -colH / 2 - 36, z + LIFT], SW + 2 * RET, { color: NAME_INK, most: 1, turn });
  }
  // an inside view carries a back pill at its top left: click it to return to the whole system
  let top = Math.max(...extentOf(parts).Y);
  if (s.back) {
    const bw = 260, x = ox - plateW / 2 + bw / 2, y = top + 30 + 29, z = ((n - 1) / 2) * DEPTH + PLATE_D / 2;
    parts.push({ t: "pill", c: [x, y, z + PD / 2], w: bw, h: 58, d: PD, color: PAPER, rim: ACCENT, sys: BACK_ID });
    printed(parts, problems, `‹ ${s.back}`, [x, y, z + PD + LIFT], bw - 20, { color: NAME_INK, most: 1 });
    top = y + 29 + 3;   // the rim stands 3 past the pill
  }
  // links are drawn only while the user points at a part; at rest one muted line says how many there are, under the title and clear of all else
  const nl = routes.length;
  if (nl) { parts.push({ t: "label", text: `${nl} link${nl === 1 ? "" : "s"} · point at a part`, c: [0, top + COUNT_GAP + 15, 0], px: 30, color: COUNT_INK, bold: false, anchor: "center" }); top += COUNT_GAP + 30; }
  // centre it up and down (across it is centred already), and report the size it really takes; the size's top stands TITLE_GAP over the highest
  // part, so the title (formvol.ts volForm, set over size/2) is clear of the back pill and the count line
  const { X, Y, Z } = extentOf(parts), y1 = Math.max(...Y, top) + TITLE_GAP, y0 = Math.min(...Y), my = (y0 + y1) / 2, up = (c: V3): V3 => [c[0], c[1] - my, c[2]];
  // the loop (the parts that turn) keeps its centre on the object's centre line, so walked either way its top and bottom steps stay in the view
  parts = parts.map((p) => ("turn" in p && p.turn ? p : p.t === "tube" ? { ...p, pts: p.pts.map(up) } : { ...p, c: up(p.c) }));
  return { parts, size: [2 * Math.max(Math.max(...X), -Math.min(...X)), y1 - y0, Math.max(...Z) - Math.min(...Z) + 40], problems };
}

/** Hover: what is drawn and what is dimmed while the user points at part `hot` (null: at rest). A link is drawn only while one
 *  of its two parts is pointed at; at rest none is. Pointed at, every part that is neither it nor joined to it by a link dims. Words and shapes
 *  with no part (plates, layer names, the loop, the back pill, the title) never dim. The renderer (formvol3d.tsx) draws exactly this. */
export function hoverView(parts: Part[], hot: string | null): { show: boolean; dim: boolean }[] {
  const lit = new Set<string>(); if (hot) { lit.add(hot); for (const p of parts) if (p.t === "tube" && p.of?.includes(hot)) p.of.forEach((id) => lit.add(id)); }
  return parts.map((p) => {
    if (p.t === "tube" && p.of) return { show: !!hot && p.of.includes(hot), dim: false };
    const part = p.t === "pill" || p.t === "coin" || p.t === "label" ? p.part : undefined;
    return { show: true, dim: !!hot && !!part && !lit.has(part) };
  });
}

/** F1: the inside of part `partId`, laid out at its parent's footprint. The inside is widened to the parent's shape (wide), then
 *  scaled by k so it fills the same front the whole system took from the seat (k never under 1, so no word gets smaller than laid out).
 *  null when the part has no inside. `whole` is the whole system's form (volForm of the whole spec with its title). */
export function insideVol(whole: VolForm, spec: Sys, partId: string, title?: string): { spec: SysView; form: VolForm; k: number } | null {
  const sub = insideSpec(spec, partId); if (!sub) return null;
  const v0: SysView = { ...sub, back: title ?? spec.title ?? "back" }, f0 = volForm(v0 as Spec, sub.title); if (!f0) return null;
  const want = (whole.size[0] / whole.size[1]) * f0.size[1] - f0.size[0];   // the width it lacks for the parent's shape
  const v: SysView = want > 1 ? { ...v0, wide: want } : v0, f = want > 1 ? volForm(v as Spec, sub.title)! : f0;
  return { spec: v, form: f, k: Math.max(1, Math.min(whole.size[0] / f.size[0], whole.size[1] / f.size[1])) };
}

/** The part of the window an inside may take (fractions of the window): the go-in frames the whole system's flat front, but an inside's front
 *  layer stands nearer the user than that front, so laid out at the parent's footprint it ran past both sides.
 *  0.05 each side keeps it at most 0.90 of the width (the probe's bound is 0.92); top and bottom keep the made line and the Esc line clear. */
export const FIT_SAFE = { x: 0.05, top: 0.06, bottom: 0.07 };
/** F2: the largest s in [0.3, 1] at which every corner of the form's box (extentOf), scaled by s about the form's origin, lands
 *  inside the window's safe box. project(p, s) is where layout point p lands on the window (px) with the form drawn s times its laid-out size;
 *  the renderer (formvol3d.tsx) passes its live camera, the tests a pinhole camera at the go-in's fill pose. */
export function fitScale(parts: Part[], project: (p: V3, s: number) => [number, number] | null, W: number, H: number, safe = FIT_SAFE): number {
  const { X, Y, Z } = extentOf(parts), xs = [Math.min(...X), Math.max(...X)], ys = [Math.min(...Y), Math.max(...Y)], zs = [Math.min(...Z), Math.max(...Z)];
  const corners: V3[] = []; for (const x of xs) for (const y of ys) for (const z of zs) corners.push([x, y, z]);
  const fits = (s: number) => corners.every((c) => { const q = project(c, s); return !!q && q[0] >= safe.x * W && q[0] <= (1 - safe.x) * W && q[1] >= safe.top * H && q[1] <= (1 - safe.bottom) * H; });
  if (fits(1)) return 1;
  let lo = 0.3, hi = 1; if (!fits(lo)) return lo;
  for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (fits(m)) lo = m; else hi = m; }
  return lo;
}
