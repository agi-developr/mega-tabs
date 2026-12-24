// nearfade: the pure rule behind edgeStrengths (bubblethings.tsx). A card cut by the screen edge, or standing in the Home/Back/hint corners, eases out;
// but a thing the user has WALKED TO must stay readable on arrival: up close its face overflows the frame, which used to empty it (pageDrawn 1 -> 0.984 -> 0 at the walk stop).
// Band choice: past keepR + HOLD_BAND a far card more than half cut still eases out.
// So a card whose centre is in frame and which is no nearer than the walk-stop distance (less a small slack), and no further than HOLD_BAND past it, is not faded for being cut.
// bun test src/edgefade.test.ts   (run from proto/redesign/clouds3d)
import { clamp } from "three/src/math/MathUtils.js";
import { SEAT_EYE, REF_PITCH } from "./sysfit";

export const KEEP_SLACK = 0.06;   // dist is eye to the thing's bounding-sphere centre, which at any walk stop is keepR - 0.02 (walkstop.ts WALK_MARGIN); this covers float drift only
export const HOLD_BAND = 1.5;     // the arrival zone: from the walk-stop distance out to this much further

/** rest: the least strength edgeK returns. Below it the words read at under 1.3 : 1 against the room (the walk-limit probe counts 1.5 : 1 as a shape), a ghost at the window edge or behind a control; the probe's sweep over
 *  poses at 1368 and 1728 saw such strengths between 0.04 and 0.15. A card at or above the floor is drawn as before. */
export const EDGE_FLOOR = 0.2;

/** True when a card at distance dist from the user's eye (dist: eye to the thing's bounding-sphere centre; keepR = that sphere's radius + 1.2, the walk-stop distance) is in the arrival zone. */
export const inArrival = (dist: number, keepR: number) => dist >= keepR - KEEP_SLACK && dist <= keepR + HOLD_BAND;

/** The strength a card is drawn at, from its projected face box (NDC x0..x1, y0..y1) in a W x H window. arrival: it is in the arrival zone (see inArrival).
 *  corners false: the corner areas fade nothing; the cut-by-the-edge rule still runs. */
export function edgeK(x0: number, x1: number, y0: number, y1: number, W: number, H: number, arrival = false, corners = true): number {
  const zones: [number, number, number, number][] = [[0, H * 0.72, W * 0.34, H], [W * 0.3, H * 0.86, W * 0.7, H]];   // the corner areas where Home, Back and the hint live (px)
  const area = (x1 - x0) * (y1 - y0), vis = Math.max(0, Math.min(x1, 1) - Math.max(x0, -1)) * Math.max(0, Math.min(y1, 1) - Math.max(y0, -1));
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, centred = Math.abs(cx) <= 1 && Math.abs(cy) <= 1;
  const hold = arrival && centred;
  const frac = area > 1e-9 ? vis / area : 1, t = clamp((frac - 0.5) / 0.45, 0, 1);
  let k = vis <= 0 || hold ? 1 : t * t * (3 - 2 * t);
  if (vis > 0) {
    const px0 = (x0 + 1) / 2 * W, px1 = (x1 + 1) / 2 * W, py0 = (1 - y1) / 2 * H, py1 = (1 - y0) / 2 * H, pa = Math.max(1, (px1 - px0) * (py1 - py0));
    for (const [a0, b0, a1, b1] of zones) {
      if (hold || !corners) continue;   // an arrived card is never faded by a corner either: at the stop (eye 1.5 above it) the card's centre stands in the hint zone and that emptied it
      const ov = Math.max(0, Math.min(px1, a1) - Math.max(px0, a0)) * Math.max(0, Math.min(py1, b1) - Math.max(py0, b0)) / pa, u = clamp(ov / 0.25, 0, 1); k *= 1 - u * u * (3 - 2 * u); } }
  return k < EDGE_FLOOR ? 0 : k;   // rest: a strength under the floor (cut by the edge, or eased out in a control corner) is drawn as nothing; a card at or above it is exactly as it was
}

/** true when the camera stands where sysFit placed a system for: on the seat (x and z 0, eye height SEAT_EYE), at the seat pitch REF_PITCH, with the face box centred across
 *  (NDC cx). The seat view and a glide's end view are this; after a walk, a turn off the system or a pitch change they are not, and the corner rule applies to the system as to any card. */
export const inFitView = (pos: ArrayLike<number>, pitch: number, cx: number) => Math.abs(pos[0]) < 0.05 && Math.abs(pos[2]) < 0.05 && Math.abs(pos[1] - SEAT_EYE) < 0.05 && Math.abs(pitch - REF_PITCH) < 0.02 && Math.abs(cx) <= 0.1;

/** the room's fog starts at 0.35 R and ends at 1.05 R from the eye. At the walk limit the room's notes and models stand 1.1 R to 1.7 R away and the fog
 *  took them all to the background colour (a made system, nearer, stayed). Away from the seat the fog's far end moves out, to FOG_FAR_WALK R at the walk limit, so such a thing stays a readable
 *  shape, paler with distance. `off` is the eye's distance from the seat in x and z, `walk` the walk limit; on the seat (under seatXz) and in focus the far end is the room's own (base), so the
 *  seat view and the focus view are as they were. Returns the far end in units of R. */
export const FOG_FAR_BASE = 1.05, FOG_FAR_WALK = 2.6;
/** a topic's row stands up to 27 before the seat, where the room's own fog took half of its colour: in such a room the far end is never nearer than this, in units of R. */
export const FOG_FAR_TOPIC = 1.9;
export function fogFarK(off: number, walk: number, focused: boolean, seatXz = 3): number {
  if (focused) return FOG_FAR_BASE;
  const t = clamp((off - seatXz) / Math.max(walk - seatXz, 1e-6), 0, 1);
  return FOG_FAR_BASE + (FOG_FAR_WALK - FOG_FAR_BASE) * t * t * (3 - 2 * t);
}

/** rest (quiet mode): the strength a card is actually drawn at is its quiet factor times its edge strength (bubble.tsx fade pass). The floor applies to that product, so a quiet card (QUIET_K 0.25) cut by the edge
 *  is either readable or not drawn: 0.25 x 0.6 = 0.15 reads as nothing and is drawn as 0. */
export const drawnK = (quiet: number, edge: number): number => { const s = quiet * edge; return s < EDGE_FLOOR ? 0 : s; };
