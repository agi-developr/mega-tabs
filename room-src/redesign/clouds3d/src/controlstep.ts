// the room's fixed buttons (the room name, Find a room, the rooms inside, Slice, Draw, Make, Remove, Put back) stand on one
// top line, and a control that would stand on a WORD or title of one of the user's things, as drawn now, steps back: it is not drawn and takes no clicks, and comes back when the pointer rests near the top line,
// when the view changes so that it is clear, or when it has keyboard focus. A control in active use (Draw on, Slice on, the Make box open) never steps back. This file is the pure part; bubble.tsx applies it.
import { inter, type Box } from "./wordrects";

/** The top line the controls stand on: its top and height, px; the pointer is "near" it within NEAR_Y of the window's top. */
export const LINE_TOP = 14, LINE_H = 38, NEAR_Y = 60;
/** A control steps back when a word comes within STEP_PAD px of it; once back it returns only when every word is more than CLEAR_PAD px away (no flicker while the user turns). */
export const STEP_PAD = 3, CLEAR_PAD = 14;
/** The pointer must rest this long (ms) in the top strip before the stepped-back controls are drawn: a press right after arriving reaches the thing under them. */
export const NEAR_DWELL = 350;

const grow = (b: Box, p: number): Box => [b[0] - p, b[1] - p, b[2] + p, b[3] + p];
/** The new stepped-back state of each control. `rect` is the control's box in px (its drawn place, also while it is back), `active` a control in use, `stepped` its state now. */
export function stepStates(ctls: readonly { rect: Box; active: boolean; stepped: boolean }[], words: readonly Box[]): boolean[] {
  return ctls.map((c) => {
    if (c.active) return false;
    if (c.rect[2] - c.rect[0] < 1 || c.rect[3] - c.rect[1] < 1) return c.stepped;   // not laid out (display none): nothing to judge
    const box = grow(c.rect, c.stepped ? CLEAR_PAD : STEP_PAD);
    return words.some((w) => inter(box, w) > 0);
  });
}

/** How many of the rooms-inside links fit on the top line. `left` is where the first link may start, `limit` the right end it must stay inside (the nearest control on the right, less air),
 *  `widths` each link's width, `more` the width of the "+N" button that stands for the rest (kept when any link is left out), `gap` the space between buttons. At least one link is shown when it fits. */
export function fitRooms(left: number, limit: number, widths: readonly number[], more: number, gap = 8): number {
  let x = left, n = 0;
  for (let i = 0; i < widths.length; i++) {
    const end = x + widths[i], rest = widths.length - i - 1;
    if (end + (rest ? gap + more : 0) > limit) break;
    x = end + gap; n++;
  }
  return n;
}

/** Page text that stands in the top band (the made line, the AI's say line, a chip): a fixed obstacle, never moved, shortened or faded. A control that would touch one is not drawn at all
 *  (no pointer reveal either, unlike a word of a thing), unless it is in active use. */
export const OBSTACLE_PAD = 6;
export function hardStates(ctls: readonly { rect: Box; active: boolean }[], obstacles: readonly Box[]): boolean[] {
  return ctls.map((c) => !c.active && c.rect[2] - c.rect[0] >= 1 && obstacles.some((o) => inter(grow(c.rect, OBSTACLE_PAD), o) > 0));
}
/** Where the rooms-inside links must end: the nearest obstacle that starts right of `left`, less `air`; Infinity when none. */
export function limitBeforeObstacle(left: number, obstacles: readonly Box[], air = 16): number {
  return Math.min(Infinity, ...obstacles.filter((o) => o[0] > left).map((o) => o[0] - air));
}
