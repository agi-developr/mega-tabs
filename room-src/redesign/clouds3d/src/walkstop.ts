// a walk stops short of a note and stays stopped. The walk used to move the user and let keep push the user out of the note's keep-out
// sphere the shortest way, which on a note below the user's eye is UP: a walk straight at a note rose to the roof, passed over it and ran on to the wall.
// Now every walk step goes only as far as stopDist allows (the first place keep would move the user), minus a small margin; at the stop a further step goes nowhere.
// bun test src/walkstop.test.ts   (run from proto/redesign/clouds3d)
import * as THREE from "three";

/** Where the unit ray d from p first enters the sphere (centre c, keep-out radius m); Infinity when it does not, or when p is already inside (the user may walk out). */
export function sphereHit(p: THREE.Vector3, d: THREE.Vector3, c: ArrayLike<number>, m: number): number {
  const ox = p.x - c[0], oy = p.y - c[1], oz = p.z - c[2], bs = ox * d.x + oy * d.y + oz * d.z, cs = ox * ox + oy * oy + oz * oz - m * m;
  if (cs <= 0) return Infinity;
  const disc = bs * bs - cs; if (disc < 0) return Infinity;
  const hit = -bs - Math.sqrt(disc);
  return hit >= 0 ? hit : Infinity;
}

export const WALK_MARGIN = 0.02;

/** Move p by vec, but no further than stop(p, unit direction) allows less the margin. Returns how far the user went. */
export function walkStep(p: THREE.Vector3, vec: THREE.Vector3, stop: (p: THREE.Vector3, d: THREE.Vector3) => number): number {
  const len = vec.length(); if (len < 1e-9) return 0;
  const d = vec.clone().divideScalar(len), go = Math.min(len, Math.max(stop(p, d) - WALK_MARGIN, 0));
  p.addScaledVector(d, go); return go;
}

type Stop = (p: THREE.Vector3, d: THREE.Vector3) => number;
/** a two-finger walk moves at most `max` per frame and never loses distance. A walk event moves the user now as far as this frame's
 *  budget allows and queues the rest; frame refills the budget and drains the queue. So a flick goes its whole distance whether Chrome sends it as many
 *  small events or merges them into a few big ones on a slow frame (the old per-event cap dropped the rest: 8 × 120 went 22.4 of 28.8), and the user still never
 *  jumps more than `max` in one frame. Every move goes through walkStep, so the thing stop holds; a blocked step, input the other way or clear empties it. */
export class WalkCarry {
  readonly q = new THREE.Vector3(); budget: number;
  constructor(readonly max: number) { this.budget = max; }
  private go(p: THREE.Vector3, v: THREE.Vector3, stop: Stop): boolean {   // move by v within the budget; true when the whole of it was walked
    const len = v.length(), now = Math.min(len, this.budget); if (now <= 0) return true;
    const want = v.clone().multiplyScalar(now / len), went = walkStep(p, want, stop); this.budget -= now;
    return went >= now - 1e-6;
  }
  push(p: THREE.Vector3, vec: THREE.Vector3, stop: Stop): void {
    const len = vec.length(); if (len < 1e-9) return;
    if (this.q.lengthSq() > 1e-12 && this.q.dot(vec) < 0) this.q.set(0, 0, 0);   // the other way: what was queued is dropped, never walked against the user
    const now = Math.min(len, Math.max(this.budget, 0));
    if (!this.go(p, vec, stop)) { this.q.set(0, 0, 0); return; }   // stopped at a thing: nothing left to carry
    if (len > now) this.q.addScaledVector(vec, (len - now) / len);
  }
  /** Start of a frame: a full budget, then the queue drains into it. Returns true while some is still queued (keep frames coming). */
  frame(p: THREE.Vector3, stop: Stop): boolean {
    this.budget = this.max; const l = this.q.length(); if (l < 1e-9) { this.q.set(0, 0, 0); return false; }
    const now = Math.min(l, this.budget), v = this.q.clone().multiplyScalar(now / l);
    if (!this.go(p, v, stop)) { this.q.set(0, 0, 0); return false; }
    this.q.multiplyScalar((l - now) / l); if (this.q.length() < 1e-9) this.q.set(0, 0, 0);
    return this.q.lengthSq() > 0;
  }
  clear(): void { this.q.set(0, 0, 0); }
  get queued(): number { return this.q.length(); }
}
