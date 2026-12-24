// silhouette-changing layouts. A kind used to have one fixed layout, so a large library had many near-twins.
// A spec may carry `lay` (1..n): it picks the n-th layout below for its kind (0 or absent = the layout in formdraw.ts). Every layout takes the
// same data as its kind, so any form of that kind can wear any of them; forms-specs/silhouette.ts is the gate that says which pairs still look alike.
// Nothing here runs at import time (formdraw.ts and this file import each other).
import { Pen, matrixAxes, matrixLeft, box, L, R, T, B, lerp, W, INK, MUTED, ACCENT, PAPER, TINT, ACCENT_TINT, textWidth, heatFill } from "./formdraw";

type Pt = [number, number];
type Draw = (p: Pen, s: any) => void;
const CY = () => (T + B) / 2 + 10;
const fillOf = (i: number, n: number) => (i === n - 1 ? ACCENT_TINT : TINT);
/** signature marks the layouts share with the kind's own layout: a grid cell's hl or heat backdrop, a 2x2's centre zone, a dot kept off the dividers */
const isHl = (s: any, i: number, j: number) => (s.hl ?? []).some(([a, b]: number[]) => a === i && b === j);
const cellMark = (p: Pen, s: any, i: number, j: number, x: number, y: number, w: number, h: number) => { const hv = s.heat?.[i]?.[j]; if (isHl(s, i, j)) p.rect(x, y, w, h, { r: 10, fill: ACCENT_TINT, stroke: ACCENT, lw: 4 }); else if (hv !== undefined) p.rect(x, y, w, h, { r: 10, fill: heatFill(hv) }); };
const cellText = (s: any, i: number, j: number) => (isHl(s, i, j) ? { bold: true, c: ACCENT } : {});
const matrixCenter = (p: Pen, s: any, mx: number, my: number) => { if (!s.center) return; const cw = Math.max(200, textWidth(s.center, 32) + 50); p.rect(mx - cw / 2, my - 42, cw, 84, { r: 42, fill: PAPER, stroke: ACCENT, lw: 3 }); p.text(s.center, mx, my + 11, cw - 30, { s: 32, bold: true, c: ACCENT }); };
const offCross = (x: number, y: number, mx: number, my: number): Pt => [Math.abs(x - mx) < 30 ? mx + Math.sign(x - mx || 1) * 30 : x, Math.abs(y - my) < 30 ? my + Math.sign(y - my || 1) * 30 : y];
/** a straight arrow from the edge of one box to the edge of the next (boxes w x h centred on a and b) */
function link(p: Pen, a: Pt, b: Pt, aw: number, ah: number, bw: number, bh: number, c = MUTED) {
  const dx = b[0] - a[0], dy = b[1] - a[1], ex = (w: number, h: number, g: number) => Math.min((w / 2 + g) / Math.max(Math.abs(dx), 1e-6), (h / 2 + g) / Math.max(Math.abs(dy), 1e-6));
  const ka = ex(aw, ah, 6), kb = 1 - ex(bw, bh, 12);
  if (kb > ka) p.line([[a[0] + dx * ka, a[1] + dy * ka], [a[0] + dx * kb, a[1] + dy * kb]], c, 4, { arrow: true });
}
const arc = (cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, n = 48): Pt[] => Array.from({ length: n + 1 }, (_, i) => { const a = lerp(a0, a1, i / n); return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)] as Pt; });

// ---------- flow: 8 more layouts ----------
const flowLadder: Draw = (p, s) => {   // one column, top to bottom (a 5-whys ladder)
  const n = s.steps.length, bh = Math.min(84, (B - T) / n - 26), gap = Math.min(120, (B - T - bh) / Math.max(n - 1, 1)), top = (T + B) / 2 - (gap * (n - 1)) / 2, pos = s.steps.map((_: string, i: number) => [W / 2, top + i * gap] as Pt);
  s.steps.forEach((l: string, i: number) => { box(p, pos[i][0], pos[i][1], 560, bh, l, { fill: fillOf(i, n) }); if (i) link(p, pos[i - 1], pos[i], 560, bh, 560, bh); });
};
const flowStairs = (down: boolean): Draw => (p, s) => {   // a staircase: each step one tread across and one down (or up)
  const n = s.steps.length, bw = 300, bh = 76, dx = (R - L - bw) / Math.max(n - 1, 1), dy = Math.min(92, (B - T - 140 - bh) / Math.max(n - 1, 1));
  const pos = s.steps.map((_: string, i: number) => [L + bw / 2 + dx * i, down ? T + 60 + bh / 2 + dy * i : (T + B) / 2 + (dy * (n - 1)) / 2 - dy * i] as Pt);   // the rising stairs sit centred in the drawing area
  s.steps.forEach((_: string, i: number) => { if (i) link(p, pos[i - 1], pos[i], bw, bh, bw, bh); });
  s.steps.forEach((l: string, i: number) => box(p, pos[i][0], pos[i][1], bw, bh, l, { fill: fillOf(i, n) }));
};
const flowChevrons: Draw = (p, s) => {   // touching arrow-shaped plates in one row
  const n = s.steps.length, cw = (R - L) / n, h = 170, y = CY(), pt = Math.min(44, cw / 3);
  const rev = !!s.reverse, mir = (pts: Pt[], x: number): Pt[] => (rev ? pts.map(([a, b]) => [2 * x + cw - a, b] as Pt) : pts);   // reverse: the plates point right to left, working back from the goal
  s.steps.forEach((l: string, i: number) => { const x = L + cw * (rev ? n - 1 - i : i); p.line(mir([[x, y - h / 2], [x + cw - pt, y - h / 2], [x + cw, y], [x + cw - pt, y + h / 2], [x, y + h / 2], ...(i ? [[x + pt, y] as Pt] : [])], x), INK, 3, { close: true, fill: rev ? fillOf(n - 1 - i, n) : fillOf(i, n) }); p.text(l, x + cw / 2 + (i ? (rev ? -1 : 1) * pt / 4 : 0), y + 10, cw - pt * 1.6 - 16, { s: 30 }); });
};
const flowZigzag: Draw = (p, s) => {   // a row of boxes alternately high and low
  const n = s.steps.length, gw = (R - L) / n, bw = Math.min(300, gw * 1.75), bh = 90, pos = s.steps.map((_: string, i: number) => [L + gw * (i + 0.5), i % 2 ? B - 150 : T + 130] as Pt);
  s.steps.forEach((_: string, i: number) => { if (i) link(p, pos[i - 1], pos[i], bw, bh, bw, bh); });
  s.steps.forEach((l: string, i: number) => box(p, pos[i][0], pos[i][1], bw, bh, l, { fill: fillOf(i, n) }));
};
const flowDots: Draw = (p, s) => {   // dots on one line, labels above and below alternately (no boxes)
  const n = s.steps.length, gw = (R - L) / n, y = CY();
  p.line([[L, y], [R, y]], INK, 4, { arrow: true });
  s.steps.forEach((l: string, i: number) => { const x = L + gw * (i + 0.5), up = i % 2 === 0; p.circle(x, y, 17, { fill: i === n - 1 ? ACCENT : INK, stroke: PAPER, lw: 3 }); p.line([[x, y + (up ? -20 : 20)], [x, y + (up ? -92 : 92)]], MUTED, 2); p.text(l, x, y + (up ? -112 : 134), gw * 1.9, { s: 30, bold: true }); });
};
const flowFork: Draw = (p, s) => {   // first step, the middle steps side by side, last step: they run in parallel
  const n = s.steps.length, mid = s.steps.slice(1, -1), m = mid.length, bw = 230, bh = 84, midH = Math.min(100, (B - T - 60) / Math.max(m, 1)), top = CY() - (midH * (m - 1)) / 2;
  const a: Pt = [L + bw / 2, CY()], z: Pt = [R - bw / 2, CY()], mp = mid.map((_: string, i: number) => [W / 2, top + i * midH] as Pt);
  mp.forEach((q: Pt) => { link(p, a, q, bw, bh, 310, bh); link(p, q, z, 310, bh, bw, bh); });
  box(p, a[0], a[1], bw, bh, s.steps[0], { fill: TINT }); box(p, z[0], z[1], bw, bh, s.steps[n - 1], { fill: ACCENT_TINT });
  mid.forEach((l: string, i: number) => box(p, mp[i][0], mp[i][1], 310, bh, l, { fill: PAPER, stroke: INK }));
};
const flowLanes: Draw = (p, s) => {   // two lanes: even steps on the top lane, odd steps on the bottom, one band through them
  const n = s.steps.length, gw = (R - L) / n, bw = Math.min(290, gw * 1.9), bh = 84, ys = [T + 110, B - 110], pos = s.steps.map((_: string, i: number) => [L + gw * (i + 0.5), ys[i % 2]] as Pt);
  p.line([[L, CY()], [R, CY()]], TINT, 10);
  s.steps.forEach((_: string, i: number) => { if (i) link(p, pos[i - 1], pos[i], bw, bh, bw, bh); });
  s.steps.forEach((l: string, i: number) => box(p, pos[i][0], pos[i][1], bw, bh, l, { fill: fillOf(i, n) }));
};

// ---------- cycle: 3 more layouts ----------
const cycleWheel: Draw = (p, s) => {   // a wheel: a ring cut in equal wedges, each wedge named outside the rim, one arrow round the hub
  const n = s.steps.length, cx = W / 2, cy = CY(), r = 235, a = (i: number) => -Math.PI / 2 + (i * 2 * Math.PI) / n;
  p.circle(cx, cy, r, { fill: TINT, stroke: INK, lw: 4 }); p.circle(cx, cy, 120, { fill: PAPER, stroke: INK, lw: 3 });
  for (let i = 0; i < n; i++) p.line([[cx + 120 * Math.cos(a(i)), cy + 120 * Math.sin(a(i))], [cx + r * Math.cos(a(i)), cy + r * Math.sin(a(i))]], INK, 3);
  p.line(arc(cx, cy, 177, 177, a(0) + 0.35, a(0) + 2 * Math.PI - 0.35), ACCENT, 6, { arrow: true });
  s.steps.forEach((l: string, i: number) => { const m = a(i) + Math.PI / n, c = Math.cos(m), sn = Math.sin(m), x = cx + (r + 26) * c, y = cy + (r + 26) * sn, side = Math.abs(c) < 0.25 ? "center" : c > 0 ? "left" : "right";
    p.text(l, x, y + (side === "center" ? (sn > 0 ? 36 : -10) : 10), 320, { s: 30, bold: i === 0, align: side as "left" }); });
  if (s.center) p.text(s.center, cx, cy + 12, 220, { s: 30, c: MUTED, bold: true });
};
const cycleTrack: Draw = (p, s) => {   // a race track: the first half runs along the top, the second half back along the bottom
  const n = s.steps.length, top = Math.ceil(n / 2), bot = n - top, bw = 250, bh = 84, y0 = T + 130, y1 = B - 110, x0 = L + 30, x1 = R - 30, ry = (y1 - y0) / 2;
  p.line([...arc(x1 - 120, CY() - 10, 120, ry, -Math.PI / 2, Math.PI / 2, 24), ...arc(x0 + 120, CY() - 10, 120, ry, Math.PI / 2, (3 * Math.PI) / 2, 24)], MUTED, 5, { close: true });
  const xs = (k: number, i: number) => lerp(x0 + bw / 2 + 20, x1 - bw / 2 - 20, k === 1 ? 0.5 : i / (k - 1));
  s.steps.forEach((l: string, i: number) => { const t = i < top, j = t ? i : i - top, k = t ? top : bot, x = t ? xs(k, j) : xs(k, k - 1 - j); box(p, x, t ? y0 : y1, bw, bh, l, { fill: i === 0 ? ACCENT_TINT : TINT }); });
  // the order is the cycle's meaning: an arrow between neighbours on each straight (left to right on top, right to left below)
  // and one down the right bend and one up the left bend
  const yTop = CY() - 10 - ry, yBot = CY() - 10 + ry;
  for (let j = 0; j + 1 < top; j++) { const a = xs(top, j) + bw / 2 + 8, b = xs(top, j + 1) - bw / 2 - 10; if (b - a > 30) p.line([[a, yTop], [b, yTop]], INK, 4, { arrow: true }); }
  for (let j = bot - 1; j > 0; j--) { const a = xs(bot, j) - bw / 2 - 8, b = xs(bot, j - 1) + bw / 2 + 10; if (a - b > 30) p.line([[a, yBot], [b, yBot]], INK, 4, { arrow: true }); }
  if (bot > 0) p.line(arc(x1 - 120, CY() - 10, 120, ry, -0.45, 0.45, 12), INK, 4, { arrow: true });
  p.line(arc(x0 + 120, CY() - 10, 120, ry, Math.PI - 0.45, Math.PI + 0.45, 12), INK, 4, { arrow: true });
  if (s.center) p.text(s.center, W / 2, CY() + 12, 360, { s: 34, c: MUTED, bold: true });
};
const cycleBubbles: Draw = (p, s) => {   // round nodes on a ring, arrows between neighbours
  const n = s.steps.length, cx = W / 2, cy = CY(), rx = 360, ry = 255, r = n > 6 ? 84 : 98, ang = (i: number) => -Math.PI / 2 + (i * 2 * Math.PI) / n, pos = s.steps.map((_: string, i: number) => [cx + rx * Math.cos(ang(i)), cy + ry * Math.sin(ang(i))] as Pt);
  for (let i = 0; i < n; i++) { const a = pos[i], b = pos[(i + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy); if (d > 2 * r + 30) p.line([[a[0] + (dx / d) * (r + 6), a[1] + (dy / d) * (r + 6)], [b[0] - (dx / d) * (r + 14), b[1] - (dy / d) * (r + 14)]], MUTED, 4, { arrow: true }); else p.problems.push("cycle: round nodes touch"); }
  s.steps.forEach((l: string, i: number) => { p.circle(pos[i][0], pos[i][1], r, { fill: i === 0 ? ACCENT_TINT : TINT, stroke: INK, lw: 3 }); p.text(l, pos[i][0], pos[i][1] + 10, r * 1.75, { s: 28 }); });
  if (s.center) p.text(s.center, cx, cy + 12, 320, { s: 34, c: MUTED, bold: true });
};

// ---------- grid: 3 more layouts ----------
const gridHeaded: Draw = (p, s) => {   // shaded header row and header column, hairline cells
  const nc = s.cols.length, nr = s.rows.length, hx = L + 230, cw = (R - hx) / nc, rh = Math.min(nr <= 3 ? 170 : 120, (B - T - 110) / nr), y0 = T + 20, hh = 76;
  p.rect(hx, y0, R - hx, hh, { r: 10, fill: ACCENT_TINT }); p.rect(L, y0 + hh + 8, hx - L - 8, rh * nr, { r: 10, fill: TINT });
  s.cols.forEach((c: string, j: number) => p.text(c, hx + cw * (j + 0.5), y0 + hh / 2 + 10, cw - 16, { s: 30, bold: true }));
  s.rows.forEach((r: string, i: number) => { const y = y0 + hh + 8 + i * rh; p.text(r, L + (hx - L - 8) / 2, y + rh / 2 + 10, hx - L - 28, { s: 30, bold: true });
    s.cols.forEach((_: string, j: number) => { const c = s.cells?.[i]?.[j] ?? ""; cellMark(p, s, i, j, hx + cw * j + 4, y + 4, cw - 8, rh - 8); p.line([[hx + cw * j, y + rh], [hx + cw * (j + 1), y + rh]], TINT, 3); if (c) p.text(c, hx + cw * (j + 0.5), y + rh / 2 + 10, cw - 24, { s: 28, ...cellText(s, i, j) }); }); });
};
const gridZebra: Draw = (p, s) => {   // banded rows with no cell borders
  const nr = s.rows.length, nc = s.cols.length, hx = L + 230, cw = (R - hx) / nc, rh = Math.min(nr <= 3 ? 170 : 116, (B - T - 90) / nr), y0 = T + 80;
  s.cols.forEach((c: string, j: number) => p.text(c, hx + cw * (j + 0.5), y0 - 24, cw - 16, { s: 30, bold: true }));
  p.line([[L, y0 - 4], [R, y0 - 4]], INK, 4);
  s.rows.forEach((r: string, i: number) => { const y = y0 + i * rh; if (i % 2 === 0) p.rect(L, y + 2, R - L, rh - 4, { r: 10, fill: TINT }); p.text(r, L + 16, y + rh / 2 + 10, 210, { s: 30, bold: true, align: "left" });
    s.cols.forEach((_: string, j: number) => { const c = s.cells?.[i]?.[j] ?? ""; cellMark(p, s, i, j, hx + cw * j + 4, y + 6, cw - 8, rh - 12); if (c) p.text(c, hx + cw * (j + 0.5), y + rh / 2 + 10, cw - 24, { s: 28, ...cellText(s, i, j) }); }); });
};
const gridLanes: Draw = (p, s) => {   // tall lanes side by side, one per column; the rows are only text steps down the lane
  const nc = s.cols.length, nr = s.rows.length, cw = (R - L) / nc, rh = (B - T - 130) / nr;
  s.cols.forEach((c: string, j: number) => { const x = L + cw * j; p.rect(x + 8, T, cw - 16, B - T - 10, { r: 22, fill: j % 2 ? PAPER : TINT, stroke: j % 2 ? TINT : undefined, lw: 3 }); p.text(c, x + cw / 2, T + 54, cw - 40, { s: 30, bold: true });
    s.rows.forEach((r: string, i: number) => { const y = T + 110 + i * rh + rh / 2, cell = s.cells?.[i]?.[j] ?? ""; cellMark(p, s, i, j, x + 18, y - rh / 2 + 6, cw - 36, rh - 12); p.text(cell ? `${r}: ${cell}` : r, x + cw / 2, y + 10, cw - 36, { s: 26, c: cell ? INK : MUTED, ...cellText(s, i, j) }); }); });
};

// ---------- matrix2x2: 3 more layouts ----------
const matrixChecker: Draw = (p, s) => {   // two diagonal quadrants filled, arrows for the axes
  const x0 = matrixLeft(s), x1 = R - 10, y0 = T + 10, y1 = B - 70, mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
  p.rect(x0, y0, mx - x0, my - y0, { fill: TINT }); p.rect(mx, my, x1 - mx, y1 - my, { fill: TINT });
  if (s.tint !== undefined) { const [cx, cy] = ([[x0, y0], [mx, y0], [x0, my], [mx, my]] as const)[s.tint]; p.rect(cx, cy, mx - x0, my - y0, { fill: ACCENT_TINT }); }
  if (s.axes !== false) { p.line([[x0, y1], [x0, y0 - 6]], INK, 4, { arrow: true }); p.line([[x0, y1], [x1 + 6, y1]], INK, 4, { arrow: true }); }
  [[(x0 + mx) / 2, y0 + 56], [(mx + x1) / 2, y0 + 56], [(x0 + mx) / 2, y1 - 30], [(mx + x1) / 2, y1 - 30]].forEach(([x, y], i) => p.text(s.q[i], x, y, (x1 - x0) / 2 - 40, { s: 34, bold: true, c: i === s.tint ? ACCENT : INK }));
  if (s.axes !== false) matrixAxes(p, s, x0, x1, y0, y1, 44, 14);
  matrixCenter(p, s, mx, my);
  for (const q of s.pts ?? []) { const [x, y] = offCross(lerp(x0 + 30, x1 - 30, q.x), lerp(y1 - 70, y0 + 100, q.y), mx, my), right = q.x < 0.78; p.circle(x, y, 12, { fill: ACCENT, stroke: PAPER, lw: 3 }); p.text(q.l, right ? x + 22 : x - 22, y + 10, right ? x1 - x - 30 : x - x0 - 30, { s: 28, align: right ? "left" : "right", bold: true }); }
};
const matrixTiles: Draw = (p, s) => {   // four separate tiles with a gutter between them
  const x0 = matrixLeft(s, 60), x1 = R, y0 = T + 10, y1 = B - 70, g = 28, tw = (x1 - x0 - g) / 2, th = (y1 - y0 - g) / 2;
  [[x0, y0], [x0 + tw + g, y0], [x0, y0 + th + g], [x0 + tw + g, y0 + th + g]].forEach(([x, y], i) => { p.rect(x, y, tw, th, { r: 26, fill: i === s.tint ? ACCENT_TINT : TINT }); p.text(s.q[i], x + tw / 2, y + 52, tw - 40, { s: 34, bold: true, c: i === s.tint ? ACCENT : INK }); });
  const mx = x0 + tw + g / 2, my = y0 + th + g / 2;
  if (s.axes !== false) { p.line([[x0 - 22, y1], [x0 - 22, y0]], INK, 4, { arrow: true }); p.line([[x0, y1 + 20], [x1, y1 + 20]], INK, 4, { arrow: true }); }
  if (s.axes !== false) matrixAxes(p, s, x0, x1, y0, y1, 66, 34);
  matrixCenter(p, s, mx, my);
  for (const q of s.pts ?? []) { const [x, y] = offCross(lerp(x0 + 30, x1 - 30, q.x), lerp(y1 - 50, y0 + 100, q.y), mx, my), right = q.x < 0.78; p.circle(x, y, 12, { fill: ACCENT, stroke: PAPER, lw: 3 }); p.text(q.l, right ? x + 22 : x - 22, y + 10, right ? x1 - x - 30 : x - x0 - 30, { s: 28, align: right ? "left" : "right" }); }
};
const matrixOff: Draw = (p, s) => {   // a cross that is not in the middle: the left column and the top row are the narrow ones
  const x0 = matrixLeft(s), x1 = R, y0 = T + 10, y1 = B - 70, mx = lerp(x0, x1, 0.38), my = lerp(y0, y1, 0.42);
  const cellsXYWH = [[x0, y0, mx - x0, my - y0], [mx, y0, x1 - mx, my - y0], [x0, my, mx - x0, y1 - my], [mx, my, x1 - mx, y1 - my]];
  if (s.tint !== undefined) { const [cx, cy, w, h] = cellsXYWH[s.tint]; p.rect(cx, cy, w, h, { fill: ACCENT_TINT }); }
  p.rect(x0, y0, x1 - x0, y1 - y0, { stroke: INK, lw: 3 }); p.line([[mx, y0], [mx, y1]], INK, 3); p.line([[x0, my], [x1, my]], INK, 3);
  cellsXYWH.forEach(([cx, cy, w, h], i) => p.text(s.q[i], cx + w / 2, cy + (i < 2 ? 56 : h - 30), w - 30, { s: 34, bold: true, c: i === s.tint ? ACCENT : INK }));
  if (s.axes !== false) matrixAxes(p, s, x0, x1, y0, y1, 44, 14);
  matrixCenter(p, s, mx, my);
  for (const q of s.pts ?? []) { const [x, y] = offCross(lerp(x0 + 30, x1 - 30, q.x), lerp(y1 - 50, y0 + 70, q.y), mx, my), right = q.x < 0.78; p.circle(x, y, 12, { fill: ACCENT }); p.text(q.l, right ? x + 22 : x - 22, y + 10, right ? x1 - x - 30 : x - x0 - 30, { s: 28, align: right ? "left" : "right" }); }
};

// ---------- layers: 3 more layouts ----------
const layersInverted: Draw = (p, s) => {   // an upside-down pyramid: wide at the top, narrowing to a point
  const n = s.layers.length, h = Math.min(120, (B - T - 20) / n), top = T + (B - T - h * n) / 2, wAt = (u: number) => lerp(R - L, 90, u);
  s.layers.forEach((l: string, i: number) => { const y = top + i * h, w0 = wAt(i / n), w1 = wAt((i + 1) / n), cx = W / 2; p.line([[cx - w0 / 2, y], [cx + w0 / 2, y], [cx + w1 / 2, y + h - 6], [cx - w1 / 2, y + h - 6]], INK, 2, { close: true, fill: i === n - 1 ? ACCENT_TINT : TINT }); p.text(l, cx, y + h / 2 + 8, Math.max(w1 - 30, 300), { s: 30 }); });
};
const layersBars: Draw = (p, s) => {   // left-aligned bars growing longer down the page
  const n = s.layers.length, h = Math.min(104, (B - T - 20) / n), top = T + 10;
  s.layers.forEach((l: string, i: number) => { const w = lerp(420, R - L, n > 1 ? i / (n - 1) : 1); p.rect(L, top + i * h, w, h - 14, { r: 14, fill: i === n - 1 ? ACCENT_TINT : TINT }); p.text(l, L + 24, top + i * h + h / 2 + 4, w - 48, { s: 30, align: "left" }); });
};
const layersNested: Draw = (p, s) => {   // boxes inside boxes, each named along its top edge
  const n = s.layers.length, gap = Math.min(70, (B - T - 160) / (2 * n));
  s.layers.forEach((l: string, i: number) => { const x = L + i * gap * 1.6, y = T + i * gap, w = R - L - i * gap * 3.2, h = B - T - i * gap * 2; p.rect(x, y, w, h, { r: 22, fill: i % 2 ? PAPER : TINT, stroke: INK, lw: 2 }); p.text(l, W / 2, y + 40, w - 60, { s: 30, bold: i === n - 1 }); });
};

// ---------- tree: 2 more layouts ----------
function treeLayout(root: any) { const D = new Map<any, number>(), P = new Map<any, number>(), leaves: any[] = [], lv: any[][] = []; const walk = (n: any, d: number) => { D.set(n, d); (lv[d] ??= []).push(n); if (!n.k?.length) leaves.push(n); else n.k.forEach((c: any) => walk(c, d + 1)); }; walk(root, 0); leaves.forEach((n, i) => P.set(n, i + 0.5)); for (let d = lv.length - 1; d >= 0; d--) for (const n of lv[d]) if (n.k?.length) P.set(n, (P.get(n.k[0])! + P.get(n.k[n.k.length - 1])!) / 2); return { D, P, lv, leaves }; }
const treeSideways: Draw = (p, s) => {   // root on the left, branches running right; with edge labels the elbow hugs the parent so the label has the whole gap
  const { D, P, lv, leaves } = treeLayout(s.root), depth = lv.length, colW = (R - L) / depth, hasE = !!s.root.k?.some(function e(c: any): boolean { return !!c.e || (c.k ?? []).some(e); }), bw = Math.min(250, colW - (hasE ? 120 : 60)), span = (B - T - 20) / Math.max(leaves.length, 1), bh = Math.min(64, span - 10);
  const X = (n: any) => L + colW * D.get(n)! + bw / 2, Y = (n: any) => T + 20 + span * P.get(n)!;
  const edges = (n: any) => { for (const c of n.k ?? []) { const xm = hasE ? X(n) + bw / 2 + 16 : (X(n) + bw / 2 + X(c) - bw / 2) / 2; p.line([[X(n) + bw / 2, Y(n)], [xm, Y(n)], [xm, Y(c)], [X(c) - bw / 2, Y(c)]], MUTED, 3); if (c.e) p.text(c.e, xm + 8, Y(c) - 14, X(c) - bw / 2 - xm - 18, { s: 26, c: ACCENT, align: "left", bold: true }); edges(c); } };
  edges(s.root);
  for (const l of lv) for (const n of l) box(p, X(n), Y(n), bw, bh, n.l, { fill: D.get(n) === 0 ? ACCENT_TINT : n.k?.length ? TINT : PAPER, stroke: n.k?.length ? undefined : INK, s: 28 });
};
const treeOutline: Draw = (p, s) => {   // an indented outline: one row per node, each level indented, a rail down from each parent
  const rows: { n: any; d: number }[] = []; const walk = (n: any, d: number) => { rows.push({ n, d }); (n.k ?? []).forEach((c: any) => walk(c, d + 1)); }; walk(s.root, 0);
  const rh = Math.min(74, (B - T - 10) / rows.length), x0 = L + 20, ind = 120, ys = rows.map((_, i) => T + 20 + rh * (i + 0.5));
  rows.forEach(({ n, d }, i) => { const x = x0 + d * ind, par = rows.findIndex((r) => r.n.k?.includes(n));
    if (par >= 0) p.line([[x0 + (d - 1) * ind + 22, ys[par] + 24], [x0 + (d - 1) * ind + 22, ys[i]], [x - 6, ys[i]]], MUTED, 3);
    p.rect(x, ys[i] - rh / 2 + 5, 520, rh - 10, { r: 12, fill: d === 0 ? ACCENT_TINT : n.k?.length ? TINT : PAPER, stroke: n.k?.length ? undefined : INK, lw: 2 });
    p.text(n.l, x + 20, ys[i] + 9, 480, { s: 28, align: "left", bold: !!n.k?.length }); if (n.e) p.text(n.e, x + 540, ys[i] + 9, 180, { s: 26, c: ACCENT, align: "left", bold: true }); });
};

// ---------- network: 2 more layouts ----------
const netDots: Draw = (p, s) => {   // round nodes on a wide ellipse, names beside them
  const n = s.nodes.length, cx = W / 2, cy = CY(), ring = s.nodes.map((_: string, i: number) => i).filter((i: number) => i !== s.hub), pos = s.nodes.map((_: string, i: number) => { if (i === s.hub) return [cx, cy] as Pt; const k = ring.indexOf(i), a = -Math.PI / 2 + (k * 2 * Math.PI) / ring.length; return [cx + 330 * Math.cos(a), cy + 250 * Math.sin(a)] as Pt; });   // the hub, if any, stands in the middle
  for (const [a, b] of s.links) p.line([pos[a], pos[b]], MUTED, 3, { arrow: !!s.directed });
  s.nodes.forEach((l: string, i: number) => { const [x, y] = pos[i], right = x > cx + 20, mid = Math.abs(x - cx) <= 20; p.circle(x, y, i === s.hub ? 30 : 22, { fill: i === s.hub ? ACCENT : INK, stroke: PAPER, lw: 3 }); p.text(l, mid ? x : right ? x + 40 : x - 40, mid ? (i === s.hub ? y + 62 : y < cy ? y - 40 : y + 62) : y + 10, 300, { s: 28, bold: true, align: mid ? "center" : right ? "left" : "right" }); });
};
const netRows: Draw = (p, s) => {   // two rows of boxes; a link inside a row runs round it, a link between rows runs straight
  const n = s.nodes.length, top = Math.ceil(n / 2), bw = 220, bh = 72, pos = s.nodes.map((_: string, i: number) => { const t = i < top, k = t ? top : n - top, j = t ? i : i - top; return [lerp(L + bw / 2 + 20, R - bw / 2 - 20, k === 1 ? 0.5 : j / (k - 1)), t ? T + 120 : B - 110] as Pt; });
  for (const [a, b] of s.links) { const A = pos[a], Bp = pos[b]; if (A[1] === Bp[1]) { const dir = A[1] < CY() ? -1 : 1, y = A[1] + dir * (bh / 2 + 40); p.line([[A[0], A[1] + dir * bh / 2], [A[0], y], [Bp[0], y], [Bp[0], Bp[1] + dir * bh / 2]], MUTED, 3, { arrow: !!s.directed }); } else { const d = A[1] < Bp[1] ? 1 : -1; p.line([[A[0], A[1] + d * bh / 2], [Bp[0], Bp[1] - d * bh / 2]], MUTED, 3, { arrow: !!s.directed }); } }
  s.nodes.forEach((l: string, i: number) => box(p, pos[i][0], pos[i][1], bw, bh, l, { fill: i === s.hub ? ACCENT_TINT : TINT, s: 28 }));
};

// ---------- rings: 2 more layouts ----------
const ringsDome: Draw = (p, s) => {   // nested arches standing on one floor line
  const n = s.rings.length, cx = W / 2, base = B - 40, rmax = Math.min((R - L) / 2, base - T), step = rmax / n;
  p.line([[L, base], [R, base]], INK, 4);
  for (let i = n - 1; i >= 0; i--) p.line(arc(cx, base, step * (i + 1), step * (i + 1), Math.PI, 2 * Math.PI, 40), INK, 2, { close: true, fill: i === 0 ? ACCENT_TINT : i % 2 ? TINT : PAPER });
  s.rings.forEach((l: string, i: number) => p.text(l, cx, i === 0 ? base - 24 : base - step * i - step / 2 + 8, i === 0 ? step * 1.8 : step * 1.7 * Math.sqrt(i + 1), { s: 30, bold: i === 0 }));
};
const ringsTangent: Draw = (p, s) => {   // circles that touch at the bottom, each inside the next
  const n = s.rings.length, cx = W / 2, base = B - 20, rmax = Math.min((B - T - 20) / 2, (R - L) / 2), step = rmax / n;
  for (let i = n - 1; i >= 0; i--) { const r = step * (i + 1); p.circle(cx, base - r, r, { fill: i === 0 ? ACCENT_TINT : i % 2 ? TINT : PAPER, stroke: INK, lw: 2 }); }
  s.rings.forEach((l: string, i: number) => p.text(l, cx, i === 0 ? base - step + 10 : base - 2 * step * (i + 1) + step + 10, i === 0 ? step * 1.8 : step * 1.5 * Math.sqrt(i + 1), { s: 30, bold: i === 0 }));
};

// ---------- board: 2 more layouts ----------
const boardLanes: Draw = (p, s) => {   // rows instead of columns: each state is a lane, cards run left to right
  const n = s.cols.length, lh = (B - T - 10) / n;
  s.cols.forEach((c: any, j: number) => { const y = T + j * lh; p.rect(L, y + 4, R - L, lh - 10, { r: 16, fill: j % 2 ? PAPER : TINT, stroke: j % 2 ? TINT : undefined, lw: 3 }); p.text((s.wip ? `${c.l} · ${c.cards.length}` : c.l), L + 20, y + lh / 2 + 10, 190, { s: 30, bold: true, align: "left", c: j === (s.key ?? n - 1) ? ACCENT : INK });
    const cw = (R - L - 240) / Math.max(c.cards.length, 1); c.cards.forEach((card: string, k: number) => box(p, L + 230 + cw * (k + 0.5), y + lh / 2 - 3, cw - 12, Math.min(84, lh - 30), card, { fill: PAPER, stroke: j === (s.key ?? n - 1) ? ACCENT : undefined, s: 26 })); });
};
const boardSlice: Draw = (p, s) => {   // a story map: each column's header across the top, its cards hanging below, a dashed line cutting the first release
  const n = s.cols.length, cw = (R - L) / n, y0 = T + 10, most = Math.max(...s.cols.map((c: any) => c.cards.length), 2), sp = Math.min(130, (B - y0 - 210) / (most - 1));
  s.cols.forEach((c: any, j: number) => { const x = L + j * cw; p.rect(x + 6, y0, cw - 12, 84, { r: 16, fill: ACCENT_TINT, stroke: ACCENT, lw: 3 }); p.text((s.wip ? `${c.l} · ${c.cards.length}` : c.l), x + cw / 2, y0 + 52, cw - 36, { s: 30, bold: true });
    c.cards.forEach((card: string, k: number) => box(p, x + cw / 2, y0 + 170 + k * sp, cw - 44, 76, card, { fill: TINT, s: 26 })); });
  const ly = y0 + 170 + sp / 2 - 4; p.line([[L, ly], [R, ly]], ACCENT, 4, { dash: true }); if (sp >= 120) { p.rect(L + 6, ly - 22, 190, 44, { r: 22, fill: PAPER, stroke: ACCENT, lw: 2 }); p.text("Release 1", L + 101, ly + 9, 180, { s: 26, c: ACCENT, bold: true }); }
};

// ---------- mindmap: 3 more layouts ----------
const mindStar: Draw = (p, s) => {   // branches in a star round the middle, their items beside each branch
  const n = s.branches.length, cx = W / 2, cy = CY(), rx = 330, ry = 230;
  s.branches.forEach((b: any, i: number) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n, x = cx + rx * Math.cos(a), y = cy + ry * Math.sin(a), right = Math.cos(a) >= 0;
    p.line([[cx, cy], [x, y]], i % 2 ? MUTED : ACCENT, 5); p.circle(x, y, 14, { fill: PAPER, stroke: i % 2 ? MUTED : ACCENT, lw: 4 });
    p.text(b.l, x + (right ? 28 : -28), y + 4, 260, { s: 30, bold: true, align: right ? "left" : "right" }); (b.k ?? []).forEach((it: string, j: number) => p.text(it, x + (right ? 28 : -28), y + 40 + j * 34, 290, { s: 26, c: MUTED, align: right ? "left" : "right" })); });
  p.rect(cx - 120, cy - 44, 240, 88, { r: 44, fill: ACCENT_TINT, stroke: ACCENT, lw: 3 }); p.text(s.center, cx, cy + 11, 220, { s: 32, bold: true });
};
const mindRight: Draw = (p, s) => {   // the topic on the left, every branch fanning out to the right
  const n = s.branches.length, cx = L + 130, cy = CY(), bx = L + 420;
  p.rect(cx - 120, cy - 44, 240, 88, { r: 44, fill: ACCENT_TINT, stroke: ACCENT, lw: 3 }); p.text(s.center, cx, cy + 11, 220, { s: 32, bold: true });
  s.branches.forEach((b: any, i: number) => { const y = T + 30 + (i + 0.5) * ((B - T - 60) / n), pts: Pt[] = []; for (let t = 0; t <= 1.001; t += 0.1) pts.push([lerp(cx + 120, bx - 14, t), lerp(cy, y, t * t * (3 - 2 * t))]);
    p.line(pts, i % 2 ? MUTED : ACCENT, 5); p.text(b.l, bx, y + 10, 250, { s: 30, bold: true, align: "left" }); const ks: string[] = b.k ?? []; ks.forEach((it, j) => p.text(it, bx + 270, y + 6 + (j - (ks.length - 1) / 2) * 34, R - bx - 280, { s: 26, c: MUTED, align: "left" })); });
};
const mindDown: Draw = (p, s) => {   // the topic on top, each branch a column below it with its items stacked
  const n = s.branches.length, cw = (R - L) / n, cx = W / 2, ty = T + 50;
  p.rect(cx - 120, ty - 44, 240, 88, { r: 44, fill: ACCENT_TINT, stroke: ACCENT, lw: 3 }); p.text(s.center, cx, ty + 11, 220, { s: 32, bold: true });
  s.branches.forEach((b: any, i: number) => { const x = L + cw * (i + 0.5); p.line([[cx, ty + 44], [cx, ty + 80], [x, ty + 80], [x, ty + 130]], i % 2 ? MUTED : ACCENT, 4);
    box(p, x, ty + 170, cw - 14, 80, b.l, { fill: TINT, s: 28 }); (b.k ?? []).forEach((it: string, j: number) => p.text(it, x, ty + 290 + j * 62, cw - 10, { s: 26, c: MUTED })); });
};

// ---------- venn, funnel ----------
const vennRow: Draw = (p, s) => {   // circles in a row: two overlap, three chain (the middle one touches both)
  const n = s.sets.length, r = n === 3 ? 190 : 230, cy = CY(), xs = n === 3 ? [W / 2 - 250, W / 2, W / 2 + 250] : [W / 2 - 150, W / 2 + 150];
  xs.forEach((x) => p.circle(x, cy, r, { stroke: INK, lw: 4 }));
  s.sets.forEach((l: string, i: number) => p.text(l, xs[i] + (n === 3 ? 0 : i ? 70 : -70), i === 1 && n === 3 ? cy - r - 24 : cy + (n === 3 ? r + 44 : 10), 230, { s: 32, bold: true }));
  if (s.mid) { p.rect(W / 2 - 80, cy - 26, 160, 50, { r: 25, fill: PAPER, stroke: ACCENT, lw: 2 }); p.text(s.mid, W / 2, cy + 10, 150, { s: 28, c: ACCENT, bold: true }); }
};
const vennNested: Draw = (p, s) => {   // the first set holds the second (which holds the third), touching at the bottom
  const n = s.sets.length, cx = W / 2, bottom = B - 10, rs = n === 3 ? [300, 205, 110] : [300, 180];
  rs.forEach((r, i) => p.circle(cx, bottom - r, r, { stroke: INK, lw: 4, fill: i === 0 ? TINT : i === 1 && n === 3 ? PAPER : undefined }));
  s.sets.forEach((l: string, i: number) => p.text(l, cx, i === n - 1 ? bottom - rs[i] + 10 : bottom - 2 * rs[i] + 48, Math.max(rs[Math.min(i + 1, n - 1)] * 1.6, 220), { s: 30, bold: true }));
};
const funnelBars: Draw = (p, s) => {   // centred bars that shrink, with a gap between them
  const n = s.stages.length, h = (B - T - 20) / n;
  s.stages.forEach((l: string, i: number) => { const w = lerp(R - L, 300, n > 1 ? i / (n - 1) : 0), y = T + 10 + i * h; p.rect(W / 2 - w / 2, y + 6, w, h - 18, { r: 16, fill: i === n - 1 ? ACCENT_TINT : TINT }); p.text(l, W / 2, y + h / 2 + 6, w - 30, { s: 30 }); });
};

// ---------- matrix2x2: 2 more; flow: 1 more ----------
const matrixOpen: Draw = (p, s) => {   // no outer border: arrows for the axes and a dashed cross, the top row tinted
  const x0 = matrixLeft(s), x1 = R - 10, y0 = T + 10, y1 = B - 70, mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
  p.rect(x0, y0, x1 - x0, my - y0, { fill: TINT });
  if (s.tint !== undefined) { const [cx, cy] = ([[x0, y0], [mx, y0], [x0, my], [mx, my]] as const)[s.tint]; p.rect(cx, cy, mx - x0, my - y0, { fill: ACCENT_TINT }); }
  if (s.axes !== false) { p.line([[x0, y1], [x0, y0 - 6]], INK, 4, { arrow: true }); p.line([[x0, y1], [x1 + 6, y1]], INK, 4, { arrow: true }); }
  p.line([[mx, y0], [mx, y1]], MUTED, 3, { dash: true }); p.line([[x0, my], [x1, my]], MUTED, 3, { dash: true });
  [[(x0 + mx) / 2, y0 + 56], [(mx + x1) / 2, y0 + 56], [(x0 + mx) / 2, y1 - 30], [(mx + x1) / 2, y1 - 30]].forEach(([x, y], i) => p.text(s.q[i], x, y, (x1 - x0) / 2 - 40, { s: 34, bold: true, c: i === s.tint ? ACCENT : INK }));
  if (s.axes !== false) matrixAxes(p, s, x0, x1, y0, y1, 44, 14);
  matrixCenter(p, s, mx, my);
  for (const q of s.pts ?? []) { const [x, y] = offCross(lerp(x0 + 30, x1 - 30, q.x), lerp(y1 - 70, y0 + 100, q.y), mx, my), right = q.x < 0.78; p.circle(x, y, 12, { fill: ACCENT }); p.text(q.l, right ? x + 22 : x - 22, y + 10, right ? x1 - x - 30 : x - x0 - 30, { s: 28, align: right ? "left" : "right" }); }
};
const matrixWide: Draw = (p, s) => {   // the cross sits right and low: the right column and the bottom row are the narrow ones
  const x0 = matrixLeft(s), x1 = R, y0 = T + 10, y1 = B - 70, mx = lerp(x0, x1, 0.64), my = lerp(y0, y1, 0.6);
  const c = [[x0, y0, mx - x0, my - y0], [mx, y0, x1 - mx, my - y0], [x0, my, mx - x0, y1 - my], [mx, my, x1 - mx, y1 - my]];
  if (s.tint !== undefined) { const [cx, cy, w, h] = c[s.tint]; p.rect(cx, cy, w, h, { fill: ACCENT_TINT }); }
  p.rect(x0, y0, x1 - x0, y1 - y0, { stroke: INK, lw: 3 }); p.line([[mx, y0], [mx, y1]], INK, 3); p.line([[x0, my], [x1, my]], INK, 3);
  c.forEach(([cx, cy, w, h], i) => p.text(s.q[i], cx + w / 2, cy + (i < 2 ? 56 : h - 30), w - 30, { s: 34, bold: true, c: i === s.tint ? ACCENT : INK }));
  if (s.axes !== false) matrixAxes(p, s, x0, x1, y0, y1, 44, 14);
  matrixCenter(p, s, mx, my);
  for (const q of s.pts ?? []) { const [x, y] = offCross(lerp(x0 + 30, x1 - 30, q.x), lerp(y1 - 50, y0 + 70, q.y), mx, my), right = q.x < 0.78; p.circle(x, y, 12, { fill: ACCENT }); p.text(q.l, right ? x + 22 : x - 22, y + 10, right ? x1 - x - 30 : x - x0 - 30, { s: 28, align: right ? "left" : "right" }); }
};
const flowColumns: Draw = (p, s) => {   // two columns read top to bottom: the left one first, then the right one
  const n = s.steps.length, left = Math.ceil(n / 2), bw = 420, bh = 76, gap = Math.min(120, (B - T - bh - 20) / Math.max(left - 1, 1)), top = T + 60, xs = [L + bw / 2 + 40, R - bw / 2 - 40];
  const pos = s.steps.map((_: string, i: number) => (i < left ? [xs[0], top + i * gap] : [xs[1], top + (i - left) * gap]) as Pt);
  s.steps.forEach((_: string, i: number) => { if (!i) return; if (i === left) p.line([[pos[i - 1][0] + bw / 2, pos[i - 1][1]], [W / 2, pos[i - 1][1]], [W / 2, pos[i][1]], [pos[i][0] - bw / 2 - 6, pos[i][1]]], MUTED, 4, { arrow: true }); else link(p, pos[i - 1], pos[i], bw, bh, bw, bh); });
  s.steps.forEach((l: string, i: number) => box(p, pos[i][0], pos[i][1], bw, bh, l, { fill: fillOf(i, n) }));
};

const funnelStairs: Draw = (p, s) => {   // left-aligned bars that shrink step by step, a staircase down
  const n = s.stages.length, h = (B - T - 20) / n;
  s.stages.forEach((l: string, i: number) => { const w = lerp(R - L, 380, n > 1 ? i / (n - 1) : 0), y = T + 10 + i * h; p.rect(L, y + 6, w, h - 18, { r: 16, fill: i === n - 1 ? ACCENT_TINT : TINT }); p.text(l, L + 26, y + h / 2 + 6, w - 52, { s: 30, align: "left" }); });
};
const axisVertical: Draw = (p, s) => {   // the same spectrum stood upright: the left label at the bottom, the right label at the top
  const x = W / 2 - 60, y0 = T + 40, y1 = B - 30;
  p.line([[x, y1], [x, y0]], INK, 5, { arrow: true }); p.line([[x, y0], [x, y1]], INK, 5, { arrow: true });
  p.text(s.right, x, y0 - 14, 420, { s: 32, c: MUTED }); p.text(s.left, x, y1 + 34, 420, { s: 32, c: MUTED });
  s.pts.forEach((q: any, i: number) => { const y = lerp(y1 - 70, y0 + 70, q.x), side = i % 2 ? -1 : 1; p.circle(x, y, 14, { fill: ACCENT }); p.line([[x + side * 18, y], [x + side * 110, y]], MUTED, 2); p.text(q.l, x + side * 126, y + 10, 400, { s: 30, bold: true, align: side > 0 ? "left" : "right" }); });
};

// ---------- links, bars, network: layouts that carry a named form ----------
const linksCanvas: Draw = (p, s) => {   // a square (the value map) facing a circle (the customer profile), one arrow per link; the square's rows and the circle's wedges are the lists
  const nl = s.left.length, nr = s.right.length, sx = L + 20, sw = 470, sy = T + 40, sh = B - T - 80, cx = R - 250, cy = (sy + sy + sh) / 2, r = Math.min(250, sh / 2);
  p.rect(sx, sy, sw, sh, { stroke: INK, lw: 4, fill: PAPER });
  const rh = sh / nl, ys = s.left.map((_: string, i: number) => sy + rh * (i + 0.5));
  s.left.forEach((l: string, i: number) => { p.rect(sx + 8, sy + rh * i + 8, sw - 16, rh - 16, { r: 12, fill: i % 2 ? TINT : ACCENT_TINT }); p.text(l, sx + sw / 2, ys[i] + 10, sw - 50, { s: 30, bold: true }); });
  p.circle(cx, cy, r, { stroke: INK, lw: 4, fill: PAPER });
  const wedge = (i: number) => { const a0 = Math.PI / 2 + (2 * Math.PI * i) / nr, a1 = Math.PI / 2 + (2 * Math.PI * (i + 1)) / nr; return [[cx, cy] as Pt, ...arc(cx, cy, r, r, a0, a1, 20)]; };
  s.right.forEach((l: string, i: number) => { p.line(wedge(i), INK, 3, { close: true, fill: i % 2 ? TINT : ACCENT_TINT }); const m = Math.PI / 2 + (2 * Math.PI * (i + 0.5)) / nr; p.text(l, cx + r * 0.52 * Math.cos(m), cy + r * 0.52 * Math.sin(m) + 10, r * 0.8, { s: 28, bold: true }); });
  for (const k of s.links) { const y = ys[k.a], m = Math.PI / 2 + (2 * Math.PI * (k.b + 0.5)) / nr, ty = cy + r * 0.52 * Math.sin(m); if (k.weak) p.line([[sx + sw + 4, y], [cx - r - 10, ty]], MUTED, 2, { dash: true }); }   // only weak links are drawn as dashed ties; the big arrow carries the fit
  p.line([[sx + sw + 10, cy], [cx - r - 14, cy]], ACCENT, 5, { arrow: true });
  if (s.note) p.text(s.note, W / 2, B + 20, R - L, { s: 28, c: ACCENT, bold: true });
};
const barsPareto: Draw = (p, s) => {   // a Pareto chart: bars standing, largest first, and a line of the running total
  const items = [...s.items].sort((a: any, b: any) => b.v - a.v), n = items.length, total = items.reduce((t: number, i: any) => t + i.v, 0), x0 = L + 110, x1 = R - 90, y0 = T + 40, y1 = B - 90, bw = ((x1 - x0) / n) * 0.62, mx = Math.max(...items.map((i: any) => i.v)); void mx;
  p.line([[x0, y1], [x0, y0]], INK, 3); p.line([[x0, y1], [x1, y1]], INK, 3); p.line([[x1, y1], [x1, y0]], MUTED, 3);
  p.text("0", x0 - 14, y1 + 8, 60, { s: 26, c: MUTED, align: "right" }); p.text("100%", x1 + 14, y0 + 10, 90, { s: 26, c: MUTED, align: "left" });
  const run: Pt[] = []; let acc = 0;
  items.forEach((it: any, i: number) => { const cx = lerp(x0, x1, (i + 0.5) / n), h = (it.v / total) * (y1 - y0); p.rect(cx - bw / 2, y1 - h, bw, h, { r: 6, fill: it.weak ? TINT : ACCENT_TINT, stroke: it.weak ? MUTED : ACCENT, lw: 2 });
    p.text(it.l, cx, y1 + 38, (x1 - x0) / n - 10, { s: 26, bold: !it.weak }); acc += it.v; run.push([cx, y1 - (acc / total) * (y1 - y0)]); p.text(`${it.v}${s.unit ?? ""}`.trim(), cx, i === 0 && h > 70 ? y1 - h + 36 : y1 - h - 12, bw + 20, { s: 26, c: it.weak ? MUTED : INK, bold: true }); });
  p.line(run, INK, 4); run.forEach(([x, y]) => p.circle(x, y, 8, { fill: INK, stroke: PAPER, lw: 2 }));
};
const barsLog: Draw = (p, s) => {   // rank-size: each item a dot at (log rank, log size); a power law lies on a straight line
  const items = [...s.items].sort((a: any, b: any) => b.v - a.v), n = items.length, x0 = L + 90, x1 = R - 30, y0 = T + 30, y1 = B - 70, mv = Math.max(...items.map((i: any) => i.v)), lo = Math.min(...items.map((i: any) => i.v));
  const X = (i: number) => lerp(x0 + 40, x1 - 150, Math.log(i + 1) / Math.log(n)), Y = (v: number) => lerp(y1 - 20, y0 + 40, (Math.log(v) - Math.log(lo * 0.8)) / (Math.log(mv) - Math.log(lo * 0.8)));
  p.line([[x0, y1], [x0, y0]], INK, 3, { arrow: true }); p.line([[x0, y1], [x1, y1]], INK, 3, { arrow: true });
  p.text("size (log)", x0 + 14, y0 - 14, 300, { s: 26, c: MUTED, align: "left" }); p.text("rank (log)", x1, y1 + 46, 300, { s: 26, c: MUTED, align: "right" });
  p.line([[X(0), Y(items[0].v)], [X(n - 1), Y(items[n - 1].v)]], ACCENT, 4, { dash: true });
  items.forEach((it: any, i: number) => { p.circle(X(i), Y(it.v), 14, { fill: INK, stroke: PAPER, lw: 3 }); p.text(`${it.l} ${it.v}${s.unit ?? ""}`, X(i) + 24, Y(it.v) - 18, 300, { s: 26, align: "left", bold: true }); });
};
const netFrame: Draw = (p, s) => {   // input, a framed transformation, output: the first node comes in, the last goes out, the others sit inside the frame and keep their links
  const n = s.nodes.length, mid = n - 2, fx = L + 250, fw = R - L - 500, fy = T + 30, fh = B - T - 100, cols = mid > 4 ? 3 : 2, rows = Math.ceil(mid / cols), cw = (fw - 60) / cols, rh = Math.min(130, (fh - 110) / rows);
  p.rect(fx, fy, fw, fh, { r: 24, stroke: ACCENT, lw: 4, fill: PAPER }); p.text(s.frame ?? "Transformation", fx + fw / 2, fy + 50, fw - 40, { s: 32, bold: true, c: ACCENT });
  const pos: Pt[] = []; for (let i = 0; i < mid; i++) pos[i + 1] = [fx + 30 + cw * ((i % cols) + 0.5), fy + 90 + (fh - 90 - rh * rows) / 2 + rh * (Math.floor(i / cols) + 0.5)];
  pos[0] = [L + 110, fy + fh / 2]; pos[n - 1] = [R - 110, fy + fh / 2];
  for (const [a, b] of s.links) if (a !== 0 && a !== n - 1 && b !== 0 && b !== n - 1) p.line([pos[a], pos[b]], MUTED, 3);
  p.line([[L + 215, pos[0][1]], [fx - 4, pos[0][1]]], INK, 5, { arrow: true }); p.line([[fx + fw + 4, pos[n - 1][1]], [R - 215, pos[n - 1][1]]], INK, 5, { arrow: true });
  s.nodes.forEach((l: string, i: number) => box(p, pos[i][0], pos[i][1], i === 0 || i === n - 1 ? 200 : cw - 24, 76, l, { fill: i === 0 ? TINT : i === n - 1 ? ACCENT_TINT : PAPER, stroke: i && i < n - 1 ? INK : undefined, s: 28 }));
};

// ---------- more flow, swim, board, timeline layouts (the reasoning sheet alone holds 19 flows) ----------
const flowArc: Draw = (p, s) => {   // the steps stand on a rainbow arch, first on the left foot, last on the right
  const n = s.steps.length, cx = W / 2, cy = B - 70, rx = (R - L) / 2 - 130, ry = B - T - 170, bw = Math.min(250, rx * 0.7), bh = 76, pos = s.steps.map((_: string, i: number) => { const a = Math.PI - (Math.PI * i) / Math.max(n - 1, 1); return [cx + rx * Math.cos(a), cy - ry * Math.sin(a)] as Pt; });
  p.line(arc(cx, cy, rx, ry, Math.PI, 2 * Math.PI, 60), TINT, 12);
  // too many steps for the arch: neighbours near its top stand closer than a box is wide and overlap (Kotter's 8 did); refuse, never draw it broken
  for (let i = 1; i < n; i++) if (Math.abs(pos[i][0] - pos[i - 1][0]) < bw + 16 && Math.abs(pos[i][1] - pos[i - 1][1]) < bh + 16) { p.problems.push("flow arc: neighbouring boxes overlap; fewer steps or another lay"); break; }
  s.steps.forEach((_: string, i: number) => { if (i) link(p, pos[i - 1], pos[i], bw, bh, bw, bh); });
  s.steps.forEach((l: string, i: number) => box(p, pos[i][0], pos[i][1], bw, bh, l, { fill: fillOf(i, n) }));
};
const flowList: Draw = (p, s) => {   // full-width bars, each led by a numbered disc
  const n = s.steps.length, h = Math.min(84, (B - T - 20) / n - 14), top = T + 20;
  s.steps.forEach((l: string, i: number) => { const y = top + i * (h + 14) + h / 2; p.rect(L + 70, y - h / 2, R - L - 70, h, { r: h / 2, fill: fillOf(i, n) }); p.circle(L + 36, y, 30, { fill: i === n - 1 ? ACCENT : INK }); p.text(String(i + 1), L + 36, y + 10, 40, { s: 30, c: PAPER, bold: true }); p.text(l, L + 110, y + 10, R - L - 150, { s: 30, align: "left" }); });
};
const flowL: Draw = (p, s) => {   // down the left side, then along the bottom: an L
  const n = s.steps.length, down = Math.ceil(n / 2), across = n - down, bw = 250, bh = 76, x0 = L + bw / 2 + 10, y1 = B - 40 - bh / 2, gy = Math.min(120, (y1 - (T + 40 + bh / 2)) / Math.max(down - 1, 1)), pos: Pt[] = [];
  for (let i = 0; i < down; i++) pos.push([x0, y1 - (down - 1 - i) * gy]);
  for (let j = 0; j < across; j++) pos.push([x0 + (j + 1) * ((R - L - bw - 20) / Math.max(across, 1)), y1]);
  s.steps.forEach((_: string, i: number) => { if (i) link(p, pos[i - 1], pos[i], bw, bh, bw, bh); });
  s.steps.forEach((l: string, i: number) => box(p, pos[i][0], pos[i][1], bw, bh, l, { fill: fillOf(i, n) }));
};
const swimColumns: Draw = (p, s) => {   // lanes stand as columns; the steps run down the page
  const n = s.lanes.length, m = s.steps.length, cw = (R - L) / n, rh = Math.min(110, (B - T - 90) / m), pos = s.steps.map((st: any, i: number) => [L + cw * (st.lane + 0.5), T + 90 + rh * (i + 0.5)] as Pt);
  s.lanes.forEach((l: string, i: number) => { p.rect(L + cw * i + 4, T, cw - 8, B - T - 10, { r: 14, fill: i % 2 ? PAPER : TINT, stroke: i % 2 ? TINT : undefined, lw: 3 }); p.text(l, L + cw * (i + 0.5), T + 48, cw - 20, { s: 28, bold: true }); });
  const bw = Math.min(cw - 30, 260), bh = Math.min(76, rh - 18);
  s.steps.forEach((_: string, i: number) => { if (i) { const a = pos[i - 1], b = pos[i]; if (Math.abs(a[0] - b[0]) < 1) p.line([[a[0], a[1] + bh / 2], [b[0], b[1] - bh / 2 - 6]], MUTED, 3, { arrow: true }); else p.line([[a[0], a[1] + bh / 2], [a[0], b[1]], [b[0] + (b[0] > a[0] ? -bw / 2 - 6 : bw / 2 + 6), b[1]]], MUTED, 3, { arrow: true }); } });
  s.steps.forEach((st: any, i: number) => box(p, pos[i][0], pos[i][1], bw, bh, st.l, { fill: PAPER, stroke: i === m - 1 ? ACCENT : INK, s: 26 }));
};
const boardStacked: Draw = (p, s) => {   // each column a pile of overlapping cards under a header tab
  const n = s.cols.length, cw = (R - L) / n;
  s.cols.forEach((c: any, j: number) => { const x = L + j * cw; const k = j === (s.key ?? n - 1); p.rect(x + 14, T, cw - 28, 80, { r: 40, fill: k ? ACCENT_TINT : TINT }); p.text((s.wip ? `${c.l} · ${c.cards.length}` : c.l), x + cw / 2, T + 50, cw - 70, { s: 30, bold: true, c: k ? ACCENT : INK });
    c.cards.forEach((card: string, k: number) => { const cx = x + 30 + k * 12, cy = T + 110 + k * 92; p.rect(cx, cy, cw - 70, 120, { r: 12, fill: PAPER, stroke: INK, lw: 2 }); p.text(card, cx + (cw - 70) / 2, cy + 40, cw - 110, { s: 26 }); }); });
};
const timelineVertical: Draw = (p, s) => {   // a vertical rail; events hang left and right in turn
  const n = s.events.length, x = W / 2, gy = (B - T - 40) / n;
  p.line([[x, T + 10], [x, B - 20]], INK, 4, { arrow: true });
  s.events.forEach((e: any, i: number) => { const y = T + 40 + gy * (i + 0.5), left = i % 2 === 0; p.circle(x, y, 13, { fill: i === n - 1 ? ACCENT : INK }); p.line([[x + (left ? -16 : 16), y], [x + (left ? -60 : 60), y]], MUTED, 2); p.text(e.t, x + (left ? -76 : 76), y - 6, 360, { s: 28, c: MUTED, align: left ? "right" : "left" }); p.text(e.l, x + (left ? -76 : 76), y + 32, 420, { s: 30, bold: true, align: left ? "right" : "left" }); });
};

const swimRails: Draw = (p, s) => {   // lanes are bare rails with a name tag; each step a dot on its rail with its words under it
  const n = s.lanes.length, m = s.steps.length, lh = (B - T - 10) / n, gw = (R - L - 190) / m, pos = s.steps.map((st: any, i: number) => [L + 190 + gw * (i + 0.5), T + st.lane * lh + lh / 2 - 10] as Pt);
  s.lanes.forEach((l: string, i: number) => { const y = T + i * lh + lh / 2 - 10; p.rect(L, y - 26, 160, 52, { r: 26, fill: i % 2 ? TINT : ACCENT_TINT }); p.text(l, L + 80, y + 10, 140, { s: 26, bold: true }); p.line([[L + 170, y], [R, y]], MUTED, 3, { dash: true }); });
  s.steps.forEach((_: string, i: number) => { if (i) p.line([pos[i - 1], pos[i]], INK, 3, { arrow: true }); });
  s.steps.forEach((st: any, i: number) => { p.circle(pos[i][0], pos[i][1], 15, { fill: i === m - 1 ? ACCENT : INK, stroke: PAPER, lw: 3 }); const tw = Math.min(textWidth(st.l, 26), gw * 1.15) + 16; p.rect(pos[i][0] - tw / 2, pos[i][1] + 26, tw, 40, { r: 10, fill: PAPER }); p.text(st.l, pos[i][0], pos[i][1] + 54, gw * 1.15, { s: 26, bold: true }); });   // a paper plate under the words, so a connector never runs through them
};

// ---------- framework layouts: only the form they are named for wears them (assign-variants.ts NAMED) ----------
const flowValueChain: Draw = (p, s) => {   // Porter's value chain: support activities as bars across the top, primary activities as arrows in a row, the margin as an arrow at the end
  const n = s.steps.length, sup: string[] = s.support ?? [], rowH = 62, gap = 12, top = T + 10, pEnd = R - 110, cw = (pEnd - L) / n, py = B - 150, pt = Math.min(30, cw / 5), ph = 170;
  sup.forEach((l, i) => { const y = top + i * (rowH + gap); p.rect(L, y, pEnd - L, rowH, { r: 14, fill: TINT }); p.text(l, (L + pEnd) / 2, y + rowH / 2 + 10, pEnd - L - 40, { s: 30 }); });
  s.steps.forEach((l: string, i: number) => { const x = L + cw * i; p.line([[x, py - ph / 2], [x + cw - pt, py - ph / 2], [x + cw, py], [x + cw - pt, py + ph / 2], [x, py + ph / 2], ...(i ? [[x + pt, py] as Pt] : [])], INK, 3, { close: true, fill: i === n - 1 ? ACCENT_TINT : TINT }); p.text(l, x + cw / 2 + (i ? pt / 4 : 0), py + 10, cw - pt * 1.2 - 12, { s: 30 }); });
  const y0 = top, y1 = py + ph / 2; p.line([[pEnd + 10, y0], [R - 36, y0], [R, (y0 + y1) / 2], [R - 36, y1], [pEnd + 10, y1]], ACCENT, 3, { close: true, fill: ACCENT_TINT });
  p.upright(s.margin ?? "Margin", pEnd + 48, (y0 + y1) / 2, y1 - y0 - 60, { s: 34, c: ACCENT, bold: true });
};
const flowSplitLoop: Draw = (p, s) => {   // a loop of stages round an ellipse, cut by a dashed line into two worlds: the stages named in `below` sit under the line (soft systems methodology)
  const n = s.steps.length, cx = W / 2, cy = CY(), rx = 430, ry = 270, bw = 270, bh = 74, low = new Set<number>(s.below ?? []), mid = low.size ? (Math.min(...low) + Math.max(...low)) / 2 : n / 2, off = Math.PI - (mid * 2 * Math.PI) / n;   // the lower stages are centred at the bottom of the ellipse
  const pos = s.steps.map((_: string, i: number) => { const a = off + (i * 2 * Math.PI) / n; return [cx + rx * Math.sin(a), cy - ry * Math.cos(a)] as Pt; });
  p.line([[L, cy], [R, cy]], MUTED, 3, { dash: true });
  const [up, down] = s.bands ?? ["", ""]; p.text(up, cx, cy - 16, 300, { s: 30, c: MUTED, bold: true }); p.text(down, cx, cy + 44, 300, { s: 30, c: MUTED, bold: true });   // the two world names sit in the middle of the loop, either side of the line
  s.steps.forEach((_: string, i: number) => link(p, pos[i], pos[(i + 1) % n], bw, bh, bw, bh));
  s.steps.forEach((l: string, i: number) => box(p, pos[i][0], pos[i][1], bw, bh, l, { fill: low.has(i) ? TINT : PAPER, stroke: low.has(i) ? undefined : INK, s: 28 }));
};
const matrixKano: Draw = (p, s) => {   // the Kano model: satisfaction against fulfilment, one curve for each kind of requirement (q: delighters, performance, must-haves, indifferent)
  const x0 = matrixLeft(s), x1 = R - 250, y0 = T + 30, y1 = B - 80, X = (u: number) => lerp(x0 + 10, x1, u), Y = (v: number) => lerp(y1 - 10, y0 + 10, v);
  p.line([[x0, y1], [x0, y0 - 10]], INK, 4, { arrow: true }); p.line([[x0, y1], [x1 + 14, y1]], INK, 4, { arrow: true });
  const cur = (f: (u: number) => number, c: string, w: number, dash = false) => { const pts: Pt[] = []; for (let u = 0; u <= 1.0001; u += 0.02) pts.push([X(u), Y(f(u))]); p.line(pts, c, w, { dash }); };
  cur(() => 0.5, MUTED, 3, true);
  cur((u) => 0.5 + 0.45 * u * u, ACCENT, 6); cur((u) => 0.05 + 0.67 * u, INK, 5); cur((u) => 0.05 + 0.25 * (1 - (1 - u) ** 2), MUTED, 6);
  p.text(s.q[0], X(1) + 18, Y(0.95) + 10, 240, { s: 30, bold: true, c: ACCENT, align: "left" }); p.text(s.q[1], X(1) + 18, Y(0.72) + 10, 240, { s: 30, bold: true, align: "left" });
  p.text(s.q[3], X(1) + 18, Y(0.5) + 10, 240, { s: 28, c: MUTED, align: "left" }); p.text(s.q[2], X(1) + 18, Y(0.3) + 10, 240, { s: 30, bold: true, c: MUTED, align: "left" });
  matrixAxes(p, s, x0, x1, y0, y1);
};

const layersCards: Draw = (p, s) => {   // cards in a loose stack, each pushed a little left or right of the one above
  const n = s.layers.length, h = Math.min(110, (B - T - 20) / n), top = T + 10, w = R - L - 220;
  s.layers.forEach((l: string, i: number) => { const x = L + (i % 2 ? 160 : 40) + (i % 3) * 20, y = top + i * h; p.rect(x, y, w, h - 12, { r: 16, fill: i === n - 1 ? ACCENT_TINT : i % 2 ? PAPER : TINT, stroke: INK, lw: 2 }); p.text(l, x + w / 2, y + (h - 12) / 2 + 10, w - 40, { s: 30 }); });
};
const layersRise: Draw = (p, s) => {   // steps rising from left to right: each layer a block taller than the one before it, named inside
  const n = s.layers.length, bw = (R - L) / n, base = B - 10, hmin = 150, hmax = B - T - 40;
  s.layers.forEach((l: string, i: number) => { const h = lerp(hmin, hmax, n > 1 ? i / (n - 1) : 1), x = L + bw * i; p.rect(x + 4, base - h, bw - 8, h, { r: 12, fill: i === n - 1 ? ACCENT_TINT : TINT }); p.text(l, x + bw / 2, base - h + 46, bw - 24, { s: 28, bold: true }); });
};
const gridRules: Draw = (p, s) => {   // a plain table: a rule under the header and between rows, no boxes and no fills
  const nc = s.cols.length, nr = s.rows.length, hx = L + 230, cw = (R - hx) / nc, rh = Math.min(nr <= 3 ? 170 : 116, (B - T - 90) / nr), y0 = T + 80;
  s.cols.forEach((c: string, j: number) => p.text(c, hx + cw * (j + 0.5), y0 - 24, cw - 16, { s: 30, bold: true }));
  p.line([[L, y0 - 4], [R, y0 - 4]], INK, 4); p.line([[hx - 8, y0 - 70], [hx - 8, y0 + rh * nr]], MUTED, 2);
  s.rows.forEach((r: string, i: number) => { const y = y0 + i * rh; p.line([[L, y + rh], [R, y + rh]], MUTED, 2); p.text(r, L + 16, y + rh / 2 + 10, 210, { s: 30, bold: true, align: "left" });
    s.cols.forEach((_: string, j: number) => { const c = s.cells?.[i]?.[j] ?? ""; cellMark(p, s, i, j, hx + cw * j + 4, y + 6, cw - 8, rh - 12); if (c) p.text(c, hx + cw * (j + 0.5), y + rh / 2 + 10, cw - 24, { s: 28, ...cellText(s, i, j) }); }); });
};

/** the extra layouts per kind: spec.lay = n picks entry n-1 */
export const VARIANT: Partial<Record<string, Draw[]>> = {
  flow: [flowLadder, flowStairs(true), flowStairs(false), flowChevrons, flowZigzag, flowDots, flowFork, flowLanes, flowColumns, flowArc, flowList, flowL, flowValueChain, flowSplitLoop],
  cycle: [cycleWheel, cycleTrack, cycleBubbles],
  grid: [gridHeaded, gridZebra, gridLanes, gridRules],
  matrix2x2: [matrixChecker, matrixTiles, matrixOff, matrixOpen, matrixWide, matrixKano],
  layers: [layersInverted, layersBars, layersNested, layersCards, layersRise],
  tree: [treeSideways, treeOutline],
  network: [netDots, netRows, netFrame],
  rings: [ringsDome, ringsTangent],
  board: [boardLanes, boardSlice, boardStacked],
  mindmap: [mindStar, mindRight, mindDown],
  venn: [vennRow, vennNested],
  funnel: [funnelBars, funnelStairs],
  axis: [axisVertical],
  swim: [swimColumns, swimRails],
  timeline: [timelineVertical],
  links: [linksCanvas],
  bars: [barsPareto, barsLog],
  loop: [undefined as unknown as Draw],       // lay 1 is drawn inside formdraw.ts (nodes on a diamond)
  curve: [undefined as unknown as Draw],      // lay 1 is drawn inside formdraw.ts (area under the curve filled)
  treemap: [undefined as unknown as Draw, undefined as unknown as Draw],    // lay 1 and 2 are drawn inside formdraw.ts (first cut runs the other way; 2 also puts the smallest first)
};

/** the lay numbers of the framework layouts (only the form each is named for may wear them) */
export const NAMED_LAY = { valueChain: VARIANT.flow!.indexOf(flowValueChain) + 1, splitLoop: VARIANT.flow!.indexOf(flowSplitLoop) + 1, kano: VARIANT.matrix2x2!.indexOf(matrixKano) + 1,
  /** layouts that add a meaning of their own (a running total, a release cut, steps run in parallel): only a form whose framework means that may wear one */
  pareto: VARIANT.bars!.indexOf(barsPareto) + 1, slice: VARIANT.board!.indexOf(boardSlice) + 1, fork: VARIANT.flow!.indexOf(flowFork) + 1 } as const;
