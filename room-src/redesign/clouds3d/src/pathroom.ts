// what a room with a topic's path does its own way while the user is in it: how far the user may walk and where the fog ends. bubblethings.tsx tells each
// room's path as it opens and none as it closes (megatabs:room-path), so an ordinary room has its own again.   bun test src/pathroom.test.ts
import { FOG_FAR_TOPIC, fogFarK } from "./edgefade";

export const R = 36; // bubble radius; the seat is its centre (0, 0, 0), the user faces -z
export const WALK_ROOM = R * 0.72, WALK_TOPIC = R * 0.82;
export let WALK = WALK_ROOM; // how far from the centre the user may walk: at the limit the floor edge, its far ring and the dome are still in view. In a topic's room (ON_PATH) further: the ends of its row stand up to 32 out, and at the plain limit the user could not come near enough to a table there to read it
export let ON_PATH = false; // this room has a topic's path: its fog ends further off too
const set = (on: boolean) => { ON_PATH = on; WALK = on ? WALK_TOPIC : WALK_ROOM; };
/** Where the fog ends for an eye `off` the seat; focused: the user is in a thing. */
export const fogFar = (off: number, focused: boolean) => R * Math.max(ON_PATH ? FOG_FAR_TOPIC : 0, fogFarK(off, WALK, focused));
/** Follows the rooms the user opens; `then` hears whether this one has a path. Returns how to stop, which leaves the ordinary room's rules. */
export function hearPath(then: (on: boolean) => void): () => void {
  const h = (e: Event) => { set(!!(e as CustomEvent).detail); then(ON_PATH); };
  addEventListener("megatabs:room-path", h); return () => { removeEventListener("megatabs:room-path", h); set(false); };
}
