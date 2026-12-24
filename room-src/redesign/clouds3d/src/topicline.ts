// what a topic room's page (topicroom3d.tsx) and the door's layout (aidoor/topiclayout.ts) must agree on: how a model stands turned to the start seat,
// where its name goes so nothing hides it, and how big a line's label and arrowhead are. Pure numbers, no three.js, no DOM.
export type P3 = [number, number, number];
/** One world unit's share of the window's height at depth 1 from the seat (vertical view angle 62 degrees). */
const UNIT = 1 / (2 * Math.tan((62 * Math.PI) / 360));
/** A line's label plate and its arrowhead, as shares of the window's height seen from the seat: 28 px (16 px letters) and 20 by 14 px in a window 992 high. */
export const LABEL_SHARE = 28 / 992, HEAD_LONG = 20 / 992, HEAD_WIDE = 14 / 992;
export const LINE_PX = 3;
/** The world size that takes `share` of the window's height at this depth from the seat. */
export const worldAt = (share: number, depth: number) => (share * Math.max(depth, 1)) / UNIT;
/** A label's width for its height (bubblethings labelOf: 64 px letters on a 112 px plate, 24 px of space each side), a little generous. */
export const labelW = (text: string, h: number) => ((text.length * 37 + 48) / 112) * h;

/** The turn about the up axis that faces a model (glTF front +z) to the seat, plus the file's own turn (degrees), in radians. */
export const facing = (at: [number, number], turn = 0) => Math.atan2(-at[0], -at[1]) + (turn * Math.PI) / 180;
/** How far down the user looks at a model at its stop (radians), from its own drawn size: a low, broad one (an open chest, a plate) shows what is in it only from above, and one about as
 *  tall as it is broad is met level. From level at 0.9 as tall as broad, in even steps, to 28 degrees at 0.55 and lower. */
export const lookDown = (w: number, h: number, d: number) => (Math.max(0, Math.min(1, (0.9 - h / Math.max(w, d, 1e-6)) / 0.35)) * 28 * Math.PI) / 180;
/** How far a box (w wide, d deep, turned by `yaw`) reaches from its middle along the floor direction `dir` (an angle, 0 = +z). */
export const reachOf = (w: number, d: number, yaw: number, dir: number) => (Math.abs(Math.sin(dir - yaw)) * w + Math.abs(Math.cos(dir - yaw)) * d) / 2;
/** A model's name stands in front of the model, not under its middle: a deep model's front edge hid the plate there. `depth`: the model's middle from the eye
 *  along the view; `reach`: how far the model comes toward the eye; `foot`: its lowest edge; `y`: the plate's height under its middle. k: how far the plate moves
 *  along the floor line to the eye (a share of that line); size: so it looks as big as before; its top stays under the model's lowest edge. big: how much larger it is made (nameBig). */
export function nameSpot(depth: number, reach: number, foot: number, y: number, big = 1, eye?: number): { k: number; y: number; size: number } {
  const r = Math.max(0, Math.min(reach + 0.05, depth - 1)), size = (depth > 0 ? (depth - r) / depth : 1) * big;
  return { k: depth > 0 ? r / depth : 0, y: (eye === undefined || depth <= 0 ? foot : eye + (foot - eye) * (1 - r / depth)) - (foot - y) * size, size };
}

/** In a wide row, which stands far off, a name plate (`h` high) is made larger, so its letters never come under 14.5 px from the seat in a window 992 high. */
export const nameBig = (depth: number, h: number) => Math.max(1, worldAt(26.6 / 992, depth) / h);

/** A fan's model stands off the eye's height (a row far below it), where the window shows it smaller than its distance says: its name is made this much larger. */
export const RAISED_BIG = 1.12;

/** The polyline without its last `cut` units: the arrowhead stands there. */
export function cutEnd(path: P3[], cut: number): P3[] {
  const out = path.slice(); let left = cut;
  while (out.length > 1) {
    const a = out[out.length - 2], b = out[out.length - 1], l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (l > left) { const t = (l - left) / l; out[out.length - 1] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; return out; }
    if (out.length === 2) return out;
    left -= l; out.pop();
  }
  return out;
}
/** Where a line's label stands: over the line's middle point, clear of all of the line that runs under its width (a steep one, up to a table, ran through its own words). */
export function labelSpot(path: P3[], text: string): { at: P3; h: number } {
  const m = path[Math.floor(path.length / 2)], h = worldAt(LABEL_SHARE, -m[2]), half = labelW(text, h) / 2, top = Math.max(...path.filter((p) => Math.abs(p[0] - m[0]) <= half).map((p) => p[1]));
  return { at: [m[0], top + h * 0.8, m[2]], h };
}
/** A straight route as its two ends: many short strokes on one another showed as beads when the line is drawn faint. A bent one as it is. */
export function plainEnds(path: P3[]): P3[] {
  const a = path[0], b = path[path.length - 1], n = path.length - 1;
  return n > 1 && path.every((p, i) => p.every((x, k) => Math.abs(x - (a[k] + ((b[k] - a[k]) * i) / n)) < 0.005)) ? [a, b] : path;
}
