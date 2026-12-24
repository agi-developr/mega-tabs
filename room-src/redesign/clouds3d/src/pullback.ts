// the part of a pinch-out's pull-back that decides where the user goes when a note's keep-out stops it. Pure (no page state), so a plain test can drive the very code the page runs.
import * as THREE from "three";
import { sphereHit } from "./walkstop";
export type Sph = { id: string; c: ArrayLike<number>; r: number };
/** What the pull-back needs from the page: the notes' keep-out spheres (keep-out radius r + 1.2), the page's own stopDist (limits false: things only), and which sphere to leave out (the focused tile's, drawn as a box). */
export type PullCtx = { spheres: () => Sph[]; skip: (id: string) => boolean; stopDist: (p: THREE.Vector3, d: THREE.Vector3, limits?: boolean) => number };
/** How far the pull-back of `want` along `back` goes (to 0.02 short of the first stop) and whether a note's keep-out, not a wall, is what cuts it short. */
export function pullStop(p: THREE.Vector3, back: THREE.Vector3, want: number, ctx: PullCtx) {
  const sAll = ctx.stopDist(p, back), sTh = ctx.stopDist(p, back, false);
  return { go: Math.min(want, Math.max(sAll - 0.02, 0)), byNote: sTh < want && sTh <= sAll + 1e-6 };
}
/** the class is any state where the pull-back has nowhere to go. A pinch-out that a thing's
 *  keep-out stops (the user stands at its edge with it behind the user) used to end there, and with nothing to go Back to (empty STACK) the user stayed trapped. The rest of the pull-back
 *  now slides along that keep-out's surface (the reversed ray's part along it, as the roof and floor do), and straight behind, where that part is nil, to the same hand of
 *  the user's view every event (the other hand only when that one is shut); each step stops short of every keep-out and limit (stopDist), so the user is never pushed into a thing and
 *  nothing else moves. Up to 3 hand-overs (round one thing into the next). It runs only when a thing's keep-out is what stopped the pull-back (pullStop's byNote), so a stop at
 *  the walk limit never slides the user along a note beside it (row C). The thing slid along is the one that blocks the way the user is going now, so after one keep-out the next is the
 *  one in front of the user, never the one the user just left. */
export function slideOff(p: THREE.Vector3, dir0: THREE.Vector3, rest0: number, ctx: PullCtx) {
  let dir = dir0.clone(), rest = rest0;
  for (let i = 0; i < 3 && rest > 1e-4; i++) {
    let hit: Sph | null = null, hd = 0.1;   // the keep-out in the way along dir, within 0.1 (the pull-back stops 0.02 short of it)
    for (const s of ctx.spheres()) { if (ctx.skip(s.id)) continue; const m = s.r + 1.2, h = sphereHit(p, dir, s.c, m);
      const at = Math.hypot(p.x - s.c[0], p.y - s.c[1], p.z - s.c[2]) - m, into = dir.x * (s.c[0] - p.x) + dir.y * (s.c[1] - p.y) + dir.z * (s.c[2] - p.z) > 0;   // sitting on the keep-out itself (sphereHit says clear from inside)
      const d = h < Infinity ? h : at < 0.005 && into ? 0 : Infinity; if (d < hd) { hd = d; hit = s; } }
    if (!hit) return;
    const n = new THREE.Vector3(p.x - hit.c[0], 0, p.z - hit.c[2]); if (n.lengthSq() < 1e-8) return; n.normalize();   // level: the user walks round the thing at the user's height, never up and over it
    const along = (v: THREE.Vector3) => { const h = v.clone().setY(0); return h.addScaledVector(n, -h.dot(n)); };
    let t = along(dir);
    if (t.length() < 1e-3) { // straight behind: the same hand of the user's view every event (never flipping by where the user stands, which would walk the user to and fro), the other hand only when that one is shut
      const perp = new THREE.Vector3(-dir.z, 0, dir.x); if (perp.lengthSq() < 1e-8) perp.set(1, 0, 0); perp.normalize();
      const a = along(perp).normalize(), b = along(perp.clone().negate()).normalize(); t = ctx.stopDist(p, a) >= 0.5 || ctx.stopDist(p, a) >= ctx.stopDist(p, b) ? a : b; }
    const tl = t.length(); if (tl < 1e-6) return; t.divideScalar(tl);
    const step = Math.min(rest, Math.max(ctx.stopDist(p, t) - 0.02, 0)); if (step <= 1e-4) return;
    p.addScaledVector(t, step); rest -= step; dir = t;
  }
}
