// height away from the seat counts as off seat. Any displacement from the seat pose, in x/z or in
// height, shows the ring map and the seat chip; at rest on the seat nothing is drawn. Today's x/z rule (3 m, nothing in view) is kept.
export const SEAT_XZ = 3, SEAT_Y_TOL = 0.3;
/** True when the eye is off the seat's height (the seat's eye height is `seatY`). */
export function offSeatHeight(y: number, seatY: number): boolean { return Math.abs(y - seatY) >= SEAT_Y_TOL; }
/** Which side the seat chip sits on, or null for no chip (and no ring map). `right` = seat vector . the user's right vector > 0. */
export function seatSide(p: { x: number; y: number; z: number; seatY: number; seen: boolean; glide: boolean; right: boolean }): "left" | "right" | null {
  if (p.glide) return null;
  const atSeatXZ = Math.hypot(p.x, p.z) < SEAT_XZ, high = offSeatHeight(p.y, p.seatY);
  if (!high && (p.seen || atSeatXZ)) return null;
  return p.right ? "right" : "left";
}
/** a thing counts as in view only when its projected center sits inside the frame (NDC, with a small inner margin) and in front of the eye.
 *  The old test (frustum meets the keep-out sphere, radius up to 6) counted a note whose sphere merely grazed the frame while the note itself sat cut off below it. */
export const VIEW_MARGIN = 0.9;
export const MIN_DRAWN = 0.5;
/** `drawn` is the thing's drawn strength 0-1 (bubble.tsx DRAWN); a faded one reads as nothing, so it is not in view even when its center is. */
export function inViewNdc(x: number, y: number, z: number, drawn = 1): boolean { return z < 1 && Math.abs(x) <= VIEW_MARGIN && Math.abs(y) <= VIEW_MARGIN && drawn >= MIN_DRAWN; }
/** away from the seat in x/z or height, outside a thing, the Home control stands at full strength, so one cue always says how to get back
 *  (the chip and ring map stay for the no-thing-in-view case above; at the seat Home stays dim). */
export function awayFromSeat(p: { x: number; y: number; z: number; seatY: number; focus: boolean }): boolean {
  return !p.focus && (Math.hypot(p.x, p.z) >= SEAT_XZ || offSeatHeight(p.y, p.seatY));
}
/** the user stands and looks as at the start of a topic's room, near enough that the whole room is still before the user (Home itself may turn up to 6 degrees). */
export function atStart(p: { pos: ArrayLike<number>; yaw: number; pitch: number }, seat: { y: number; yaw: number; pitch: number }): boolean {
  return Math.hypot(p.pos[0], p.pos[2]) < 0.5 && !offSeatHeight(p.pos[1], seat.y) && Math.cos(p.yaw - seat.yaw) > Math.cos(0.2) && Math.abs(p.pitch - seat.pitch) < 0.2;
}
/** the view still stands exactly where the user first stood (the seat, or the small turn this rule gave it), untouched.
 *  Only such a view may be turned once more by the first-things settle or a resize. Positions in world units, angles in radians. */
export function onSeatView(p: { x: number; y: number; z: number; yaw: number; pitch: number }, seat: { y: number; yaw: number; pitch: number }, settledYaw: number | null): boolean {
  return Math.hypot(p.x, p.z) < 1e-6 && Math.abs(p.y - seat.y) < 1e-6 && Math.abs(p.pitch - seat.pitch) < 1e-6 && (Math.abs(p.yaw - seat.yaw) < 1e-6 || (settledYaw !== null && Math.abs(p.yaw - settledYaw) < 1e-9));
}

/** rest: which way the seat lies from the eye, for the Seat button's arrow (left or right), or null when there is no side to name: the seat is within AHEAD_DEG of straight ahead
 *  or the eye stands over it (under 0.5 in x and z). The seat is the origin; `yaw` is the eye's turn (three.js: forward (-sin yaw, -cos yaw), right (cos yaw, -sin yaw)). */
export const AHEAD_DEG = 15;
export function seatPoints(p: { x: number; z: number; yaw: number }): "left" | "right" | null {
  if (Math.hypot(p.x, p.z) < 0.5) return null;
  const lateral = -p.x * Math.cos(p.yaw) + p.z * Math.sin(p.yaw), along = p.x * Math.sin(p.yaw) + p.z * Math.cos(p.yaw);   // the seat vector (-x, -z) on the user's right and forward axes
  if (Math.abs(Math.atan2(lateral, along)) < AHEAD_DEG * Math.PI / 180) return null;
  return lateral > 0 ? "right" : "left";
}
