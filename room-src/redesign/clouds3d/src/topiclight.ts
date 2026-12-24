// how a topic room's models are lit. The room's own light suits paper tiles; a model under it came out at about a quarter of its file's colour: a surface that
// faces the seat gets under half the light that shows a colour as it is (pi), and a part marked as metal reflects a room that is not there, so that share is black.
// In a topic room two more lights stand (LIGHTS), no part is metal, and a model that is dark all over is lifted as a whole, its hues kept. Pure numbers, no three.js.
export type Part = { color: [number, number, number]; area: number };

/** Added to the room's own light: one from over the user's left shoulder, one all round. On a surface that faces the user they sum to about pi. */
export const LIGHTS = { key: { at: [-9, 13, 20] as [number, number, number], intensity: 1.2 }, sky: { up: "#ffffff", down: "#efe9df", intensity: 0.7 } };
/** The middle tone a dark model is lifted to, the most it is lifted, and the brightest any of its parts may get by it (so a white part never moves). */
const MIDDLE = 0.17, MOST = 2.6, TOP = 0.8;
/** How much brighter a model's own colours are drawn: 1 for one that is bright enough. Colours in linear light, weighted by the area they cover. */
export function lift(parts: Part[]): number {
  const area = parts.reduce((s, p) => s + p.area, 0); if (!(area > 0)) return 1;
  const tone = parts.reduce((s, p) => s + p.area * (0.2126 * p.color[0] + 0.7152 * p.color[1] + 0.0722 * p.color[2]), 0) / area, top = Math.max(...parts.flatMap((p) => p.color));
  if (!(tone > 0) || !(top > 0)) return 1;
  return Math.max(1, Math.min(MIDDLE / tone, MOST, TOP / top));
}
