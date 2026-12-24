// overlap check: no label may sit on another label, and no visible line may run through a label.
// It works on the draw ops alone (src/formdraw.ts), so it judges exactly what the wall paints. A line counts only where it is
// visible: a stretch hidden under a filled shape painted after it (a polarity badge, a box over an arrow's tail) is skipped.
type Pt = [number, number];
type TextOp = { t: "text"; x: number; y: number; s: number; text: string; align: "left" | "center" | "right"; bold?: boolean; rot?: number };
type LineOp = { t: "line"; pts: Pt[]; c: string; w: number; close?: boolean; fill?: string; dash?: boolean };
type RectOp = { t: "rect"; x: number; y: number; w: number; h: number; fill?: string; stroke?: string; lw?: number };
type CircleOp = { t: "circle"; x: number; y: number; r: number; fill?: string; stroke?: string; lw?: number };
type AnyOp = TextOp | LineOp | RectOp | CircleOp;
export type Box = [number, number, number, number];

// Helvetica advance widths per em, grouped. Closer to the real glyphs than formdraw's flat 0.54 (which stays the fit rule),
// so this check does not flag labels that only the conservative fit estimate makes touch.
const NARROW = new Set("iljI.,:;'!|ft r()[]-".split("")), WIDE = new Set("mwMW@%".split(""));
const glyph = (ch: string) => NARROW.has(ch) ? 0.3 : WIDE.has(ch) ? 0.86 : ch >= "A" && ch <= "Z" ? 0.68 : ch >= "0" && ch <= "9" ? 0.56 : ch === "→" ? 1 : 0.53;
export const inkWidth = (text: string, s: number, bold = false) => [...text].reduce((w, ch) => w + glyph(ch), 0) * s * (bold ? 1.06 : 1);

/** The box a text op's ink fills: cap height above the baseline, descenders below. */
export function textBox(o: TextOp): Box {
  const w = inkWidth(o.text, o.s, o.bold), x0 = o.align === "left" ? o.x : o.align === "right" ? o.x - w : o.x - w / 2;
  // upright text (rot -90°, Pen.upright, centred): the run goes up the page and the cap height lies to the left of x
  if (o.rot) { const u0 = x0 - o.x, u1 = u0 + w; return o.rot < 0 ? [o.x - o.s * 0.72, o.y - u1, o.x + o.s * 0.2, o.y - u0] : [o.x - o.s * 0.2, o.y + u0, o.x + o.s * 0.72, o.y + u1]; }
  return [x0, o.y - o.s * 0.72, x0 + w, o.y + o.s * 0.2];
}
/** The stroked path of an op as a polyline (a line, a stroked rect's outline or a stroked circle's ring: a label may sit inside a box
 *  or a circle, never across its edge); null when nothing is stroked. */
function stroked(o: AnyOp): { pts: Pt[]; w: number } | null {
  if (o.t === "line") return o.c === FAINT ? null : { pts: o.close ? [...o.pts, o.pts[0]] : o.pts, w: o.w };
  if (o.t === "rect" && o.stroke && o.stroke !== "none" && o.stroke !== FAINT) return { pts: [[o.x, o.y], [o.x + o.w, o.y], [o.x + o.w, o.y + o.h], [o.x, o.y + o.h], [o.x, o.y]], w: o.lw ?? 2 };
  if (o.t === "circle" && o.stroke && o.stroke !== "none" && o.stroke !== FAINT) { const n = Math.max(24, Math.ceil(o.r / 3)), c = o; return { pts: Array.from({ length: n + 1 }, (_, k): Pt => [c.x + c.r * Math.cos((2 * Math.PI * k) / n), c.y + c.r * Math.sin((2 * Math.PI * k) / n)]), w: o.lw ?? 2 }; }
  return null;
}
/** Distance from point q to the segment a-b. */
const segDist = (q: Pt, a: Pt, b: Pt) => { const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy, u = L2 ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / L2)) : 0; return Math.hypot(q[0] - a[0] - u * dx, q[1] - a[1] - u * dy); };
const meets = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
const inside = (x: number, y: number, b: Box, pad: number) => x > b[0] - pad && x < b[2] + pad && y > b[1] - pad && y < b[3] + pad;

/** Whether a filled shape hides point q. */
function hides(o: AnyOp, q: Pt): boolean {
  if (o.t === "rect") return !!o.fill && o.fill !== "none" && q[0] > o.x && q[0] < o.x + o.w && q[1] > o.y && q[1] < o.y + o.h;
  if (o.t === "circle") return !!o.fill && Math.hypot(q[0] - o.x, q[1] - o.y) < o.r;
  if (o.t === "line" && o.close && o.fill) { let c = false; const p = o.pts; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > q[1]) !== (p[j][1] > q[1]) && q[0] < ((p[j][0] - p[i][0]) * (q[1] - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c; return c; }
  return false;
}

/** The faint grid colour (formdraw TINT): a grid line that pale under a label is paper grain, not a collision. */
export const FAINT = "#efe9dd";
const shrink = (b: Box, k: number): Box => [b[0] + k, b[1] + k, b[2] - k, b[3] - k];
/** A filled dot that a label box cuts into (a badge holding its label whole does not count). */
const dotCuts = (c: CircleOp, b: Box) => {
  const nx = Math.max(b[0], Math.min(c.x, b[2])), ny = Math.max(b[1], Math.min(c.y, b[3]));
  if (Math.hypot(nx - c.x, ny - c.y) >= c.r) return false;
  return ![[b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]]].every(([x, y]) => Math.hypot(x - c.x, y - c.y) <= c.r + 2);
};

/** Every label collision in a drawing: text on text, a dot cut by a label, and a visible line through text. Empty means clean. */
export function overlaps(ops: readonly { t: string }[]): string[] {
  const all = ops as AnyOp[], out: string[] = [];
  const texts = all.flatMap((o, i) => (o.t === "text" ? [{ o, i, b: textBox(o) }] : []));
  for (let a = 0; a < texts.length; a++) for (let b = a + 1; b < texts.length; b++) {
    // shrunk by 1 px a side: two labels that only kiss are not a collision
    if (meets(shrink(texts[a].b, 1), shrink(texts[b].b, 1))) out.push(`text on text: "${texts[a].o.text}" / "${texts[b].o.text}"`);
  }
  for (const T of texts) for (const o of all) if (o.t === "circle" && o.fill && o.r <= 30 && dotCuts(o, shrink(T.b, 1))) out.push(`dot under text: "${T.o.text}"`);
  // small circles (dots, badges, loop markers; not venn sets or rings, which overlap by design) must not sit on one another
  const smalls = all.filter((o): o is CircleOp => o.t === "circle" && o.r <= 60 && !!(o.fill || o.stroke));
  for (let a = 0; a < smalls.length; a++) for (let b = a + 1; b < smalls.length; b++) { const A = smalls[a], B = smalls[b], d = Math.hypot(A.x - B.x, A.y - B.y); if (d < A.r + B.r - 1 && d > Math.abs(A.r - B.r) - 1) out.push(`circle on circle at ${Math.round(A.x)},${Math.round(A.y)}`); }
  // a dot a straight line runs through off its centre. Joins are by design: a line that ends at a dot, or passes through its centre;
  // so are marks on a sampled curve (more than 10 points), which sit on the true curve a few px off its chords
  for (const c of smalls) { if (!c.fill || c.r > 16) continue;
    for (const l of all) { if (l.t !== "line" || l.c === FAINT || l.dash || l.pts.length > 10) continue;   // dashed guides (Wardley stages, stems) may pass behind a node
      const pts = l.close ? [...l.pts, l.pts[0]] : l.pts;
      if (pts.some((q) => Math.hypot(q[0] - c.x, q[1] - c.y) <= c.r + l.w / 2 + 8)) continue;   // a leader or link that starts at the dot
      for (let k = 0; k + 1 < pts.length; k++) { const d = segDist([c.x, c.y], pts[k], pts[k + 1]); if (d > 3 && d < c.r + l.w / 2 + 4) {   // 4 px of air: a dot that only grazes a line reads as on it
         out.push(`dot on a line at ${Math.round(c.x)},${Math.round(c.y)}`); break; } } } }
  all.forEach((l, li) => {
    const sk = stroked(l); if (!sk) return;
    const pts = sk.pts, pad = sk.w / 2 - 1;
    // shapes painted after the line can hide it; a shape painted after the text would hide the text too, so only those before it count
    for (const T of texts) {
      const covers = all.filter((o, oi) => oi > li && oi < T.i && o.t !== "text");
      let hit = false;
      for (let k = 0; k + 1 < pts.length && !hit; k++) {
        const [a, b] = [pts[k], pts[k + 1]];
        if (Math.max(a[0], b[0]) < T.b[0] - pad || Math.min(a[0], b[0]) > T.b[2] + pad || Math.max(a[1], b[1]) < T.b[1] - pad || Math.min(a[1], b[1]) > T.b[3] + pad) continue;
        const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 3));
        for (let j = 0; j <= n && !hit; j++) {
          const q: Pt = [a[0] + ((b[0] - a[0]) * j) / n, a[1] + ((b[1] - a[1]) * j) / n];
          if (inside(q[0], q[1], T.b, pad) && !covers.some((o) => hides(o, q))) hit = true;
        }
      }
      if (hit) out.push(`line through text: "${T.o.text}"`);
    }
  });
  return out;
}

/** Whether a label set as op o, painted on top of ops, would clash with them: another label, a dot it cuts, a visible line,
 *  or the drawing edge. pad keeps a little air round it. Used by the renderer to pick a free spot for a label. */
export function clashes(o: Omit<TextOp, "t">, ops: readonly { t: string }[], pad = 4, area: Box = [0, 0, 1200, 900]): boolean {
  const b = textBox({ ...o, t: "text" }), B: Box = [b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad];
  if (B[0] < area[0] || B[1] < area[1] || B[2] > area[2] || B[3] > area[3]) return true;
  const all = ops as AnyOp[];
  for (const x of all) {
    if (x.t === "text" && meets(B, textBox(x))) return true;
    if (x.t === "circle" && x.fill && x.r <= 30 && dotCuts(x, B)) return true;
    const sk = stroked(x);
    if (sk) {
      const pts = sk.pts, lp = sk.w / 2;
      for (let k = 0; k + 1 < pts.length; k++) {
        const [a, c] = [pts[k], pts[k + 1]];
        if (Math.max(a[0], c[0]) < B[0] - lp || Math.min(a[0], c[0]) > B[2] + lp || Math.max(a[1], c[1]) < B[1] - lp || Math.min(a[1], c[1]) > B[3] + lp) continue;
        const n = Math.max(1, Math.ceil(Math.hypot(c[0] - a[0], c[1] - a[1]) / 3));
        for (let j = 0; j <= n; j++) { const q = [a[0] + ((c[0] - a[0]) * j) / n, a[1] + ((c[1] - a[1]) * j) / n]; if (inside(q[0], q[1], B, lp)) return true; }
      }
    }
  }
  return false;
}
