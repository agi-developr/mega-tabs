// where the words of the user's things stand on screen. Pure part: a face's text rows (recorded when the face is drawn,
// inroomtiles.ts track) as fractions of the face, and a face's fractions as boxes in window px from the face's own screen box. The page collects them (bubblethings.tsx
// __bubbleWords); the controls rule (controlstep.ts) and the probe read that one list, so what is tested is what is drawn.
export type Box = [number, number, number, number];   // left, top, right, bottom

/** A text row's canvas box (before any scale): its anchor (x, y), measured width, font size, canvas textAlign and textBaseline. */
export function textBox(x: number, y: number, w: number, px: number, align: string, baseline: string): Box {
  const x0 = align === "center" ? x - w / 2 : align === "right" || align === "end" ? x - w : x;
  const top = baseline === "top" || baseline === "hanging" ? y : baseline === "middle" ? y - px * 0.6 : baseline === "bottom" || baseline === "ideographic" ? y - px * 1.2 : y - px * 0.95;   // alphabetic: the ascent stands above the baseline
  return [x0, top, x0 + w, top + px * 1.2];
}
/** Text rows in canvas px to fractions of a canvas (cw x ch); rows that fall outside it are cut to it, and empty ones dropped. */
export function toFractions(rows: readonly Box[], cw: number, ch: number): Box[] {
  const out: Box[] = [];
  for (const r of rows) { const b: Box = [Math.max(0, r[0]) / cw, Math.max(0, r[1]) / ch, Math.min(cw, r[2]) / cw, Math.min(ch, r[3]) / ch]; if (b[2] > b[0] && b[3] > b[1]) out.push(b); }
  return out;
}
/** A face's text rows (fractions of the face) as boxes in px, from the face's screen box [l, t, r, b] (the face faces the view, so its screen box is a straight rectangle). */
export function wordsInPaper(paper: Box, rows: readonly Box[]): Box[] {
  const w = paper[2] - paper[0], h = paper[3] - paper[1];
  return rows.map((q) => [paper[0] + q[0] * w, paper[1] + q[1] * h, paper[0] + q[2] * w, paper[1] + q[3] * h] as Box);
}
/** The overlap area (px squared) of two boxes. */
export const inter = (a: Box, b: Box): number => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
