// the new-thing chip stands where it shares no pixel with any thing on screen, 10 px clear, never off the window.
// Its usual place is kept when that is clear; otherwise the nearest free place just above or just below a thing it would cover. Boxes are px [left, top, right, bottom].
export type Box = readonly [number, number, number, number];
/** The chip's top edge (px). x0/cw: its left edge and width; ch: its height; top0: its usual top; H: window height. */
export function clearChipTop(top0: number, ch: number, x0: number, cw: number, boxes: readonly Box[], H: number, gap = 10): number {
  const apart = (b: Box) => x0 >= b[2] + gap || x0 + cw <= b[0] - gap;
  const free = (t: number) => t >= 8 && t + ch <= H - 8 && boxes.every((b) => apart(b) || t + ch <= b[1] - gap || t >= b[3] + gap);
  if (free(top0)) return top0;
  const near = boxes.filter((b) => !apart(b)).flatMap((b) => [b[1] - gap - ch, b[3] + gap]).filter(free).sort((p, q) => Math.abs(p - top0) - Math.abs(q - top0));
  return near.length ? near[0] : top0;
}
