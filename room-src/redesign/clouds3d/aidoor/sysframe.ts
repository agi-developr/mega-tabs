// Where a volumetric system is placed and framed. A system is not a 3 x 3 note card: from the seat it fills the window (src/sysfit.ts
// scales it to the largest size that is whole there), and that size does not change with the distance the user stands at (its world size grows with its distance from the seat). So:
//  - FRAMING it is standing where the seat's own view of it is taken: the same distance from it, the seat's eye height and pitch (REF_PITCH), facing it. A note card is framed by a distance that
//    fits a 3 x 3 card, which put the system 6 units off, a screen several times the window.
//  - PLACING it, when something of the user's is already in view, is wholly out of view (it would cover whatever stands in front of the user), on the user's preferred side, turned far enough away that its
//    whole box (about as wide as the window) clears the window's edge. With nothing in view the room's own place rule stands (straight ahead, whole).
//    A system stands on the SEAT's ring (SEAT_RING from the seat, where its glide view is taken from), at an angle where its world box is out of the window of the user's ACTUAL eye (explicit test,
//    systemInView) and at least MIN_EYE_DIST from that eye; an eye that walked off the seat gets the same ring, never a ring round itself (a spot off the seat is a spot whose glide view fits no size).
import { SEAT_EYE, REF_PITCH, fovFor, sysFitView, sysBox, standOf, cornersOf } from "../src/sysfit";
import { volForm, seatUnit, type Part } from "../src/formvol";
import type { Spec } from "../src/formdraw";
import { KEEP_IN, cardY, drawnBox, project, type Pose, type Thing } from "./bubblegeom";

export const SYSTEM_VOL = "system-vol";
/** The seat's ring: the radius a made system stands at round the seat (the door passes [SEAT_RING]); a system's size does not change with its distance, so only the angle clears a blocker. */
export const SEAT_RING = 9;
export const MIN_EYE_DIST = 6;
/** The system's world-box corners as the page draws it (formvol3d.tsx volPose and the group): at [at x, cardY, at z], turned to face the seat, scaled seatUnit(distance from the seat's eye) times its fit K, shifted by the fit's layout offset first. */
export function sysWorldCorners(parts: Part[], k: number, off: [number, number], at: [number, number]): [number, number, number][] {
  const y = cardY(at), u = seatUnit(Math.hypot(at[0], y - SEAT_EYE, at[1])) * k, yaw = Math.atan2(-at[0], -at[1]), c = Math.cos(yaw), s = Math.sin(yaw), out: [number, number, number][] = [];
  for (const p of parts) for (const q of cornersOf(p)) { const x = (q[0] + off[0]) * u, h = (q[1] + off[1]) * u, z = q[2] * u; out.push([at[0] + x * c + z * s, y + h, at[1] - x * s + z * c]); }
  return out;
}
/** Does any of these world points reach the user's window (the user's pose `v`, the user's actual eye)? All behind the user, or the screen box of the rest clear of the window on one side, is out of view; a box that reaches behind the user spreads toward that side (bubblegeom.project). */
export function worldInView(pts: [number, number, number][], v: Pose): boolean {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, front = false;
  for (const p of pts) { const [sx, sy, f] = project(p, v); if (f) front = true; x0 = Math.min(x0, sx); y0 = Math.min(y0, sy); x1 = Math.max(x1, sx); y1 = Math.max(y1, sy); }
  return front && x1 > 0 && x0 < 1 && y1 > 0 && y0 < 1;
}
/** Is a system made at `at` on the user's screen from `v` (any part of its world box in the user's window)? Null when the spec has no volumetric form. */
export function systemInView(v: Pose, at: [number, number], spec: Spec, title: string | undefined, W: number, H: number): boolean | null {
  const form = volForm(spec, title); if (!form) return null; const st = standOf(at, cardY(at)), fit = sysFitView(form.parts, W, H, st);
  return worldInView(sysWorldCorners(form.parts, fit.k, [fit.ox, fit.oy], at), v);
}
/** The pose that frames a system at `at`: the thing's own seat pose, from ANY start (pos [0, SEAT_EYE, 0], yaw toward `at`, REF_PITCH: the model sysBox draws, src/sysfit.ts). The yaw is unwrapped against the start yaw
 *  like posePair (bubblegeom.ts): NAV.yaw is never wrapped and the page lerps it raw, so a raw atan2 a whole turn away would spin the user round once. The shortest way is always under 180 degrees. */
export function systemGlidePose(at: [number, number], from: { pos: [number, number, number]; yaw: number }): { pos: [number, number, number]; yaw: number; pitch: number } {
  let yaw = Math.hypot(at[0], at[1]) < 1e-6 ? from.yaw : Math.atan2(-at[0], -at[1]);
  while (yaw - from.yaw > Math.PI) yaw -= 2 * Math.PI; while (yaw - from.yaw < -Math.PI) yaw += 2 * Math.PI;
  return { pos: [0, SEAT_EYE, 0], yaw, pitch: REF_PITCH };
}
/** Why a made system cannot stand at all, or null: a drawing with no volumetric form, or one with no box from the seat. Checked BEFORE the search for a place: an empty search on a form that cannot be
 *  drawn used to end as "something stands in its way" and a "crowded" ask that never re-opens, with nothing standing in its way. */
export function systemRefusal(spec: Spec | undefined, title: string | undefined, W: number, H: number): string | null {
  const form = spec ? volForm(spec, title) : null;
  if (!form) return "this drawing cannot stand as a system: its form has nothing to draw. Nothing was added.";
  const at: [number, number] = [SEAT_RING, 0], st = standOf(at, cardY(at)), fit = sysFitView(form.parts, W, H, st);
  return sysBox(form.parts, fit.k, W, H, st, [fit.ox, fit.oy]) ? null : "this drawing cannot stand as a system: no box of it can be drawn from the seat. Nothing was added.";
}
/** Is any of these things on the user's screen now (some of its box in front of the user and in the window)? */
export function anyInView(things: Thing[], v: Pose, box: (t: Thing, v: Pose) => { box: number[] }): boolean {
  return things.some((t) => { const b = box(t, v).box; return b[2] > 0 && b[0] < 1 && b[3] > 0 && b[1] < 1; });
}
/** The margin: the probe row demands 10 px clear, plus what the model box can be off the drawn box by. That residual is MEASURED, not the old 35 px (sysfit.ts:57 says that gap was fixed): probe-place prints it as INFO for every size,
 *  model sysBox against the drawn union box at r = 9 (max edge difference over the rooms: 1368 0, 1728 1, 1920 1.6, 2560 2.1 px), so 3 covers it (rounded up). */
export const MODEL_RESIDUAL = 3, CLEAR_PX = 10, MARGIN_PX = CLEAR_PX + MODEL_RESIDUAL;
type Cand = { at: [number, number]; side: "left" | "right"; blockers: string[]; usable: boolean };
/** Every candidate place in search order, each with the things that stand in the way of its glide view. The search is by ANGLE: the user's eye turned from the user's view's middle by more than the window's
 *  whole angle (so the new thing is wholly out of view where the user stands), preferred side first, at each radius in `radii` (the door passes [9] only: the system's size does not change with
 *  distance, so only the angle clears a blocker). A place is valid when, from the pose that frames a system there (systemGlidePose), every other thing is wholly outside the window or at least
 *  MARGIN_PX clear of the system's modelled screen box (sysfit.sysBox at its fitted size: the real height of that spot, things behind it included). */
function candidates(v: Pose, others: Thing[], W: number, H: number, radii: number[], prefer: -1 | 1, spec: Spec, title?: string): Cand[] {
  const fpx = H / (2 * Math.tan((fovFor(W / H) * Math.PI) / 360)), half = Math.atan(W / 2 / fpx), from = 2 * half + 0.12;
  const eye: [number, number] = [v.pos[0], v.pos[2]], a0 = Math.atan2(-Math.cos(v.yaw), -Math.sin(v.yaw));
  const clamp = (x: number, z: number): [number, number] => { const h = Math.hypot(x, z); return h > KEEP_IN ? [(x * KEEP_IN) / h, (z * KEEP_IN) / h] : [x, z]; };
  const form = volForm(spec, title), fits = new Map<string, { k: number; ox: number; oy: number }>(), out: Cand[] = [];
  for (const sgn of [prefer, -prefer] as const) for (let d = from; d <= Math.PI; d += 0.08) for (const r of radii) {
    const a = a0 + sgn * d, c0 = clamp(Math.cos(a) * r, Math.sin(a) * r), at: [number, number] = [Math.round(c0[0] * 100) / 100, Math.round(c0[1] * 100) / 100], side = sgn > 0 ? "right" : "left";   // the SEAT's ring (r round [0, 0]); the angle's start is the user's view direction, so an eye at the seat gets the same order as before
    const st = standOf(at, cardY(at)), key = st.r.toFixed(2) + "/" + st.yc.toFixed(2); let fit = fits.get(key); if (!fit && form) { fit = sysFitView(form.parts, W, H, st); fits.set(key, fit); }
    const sb = form && fit ? sysBox(form.parts, fit.k, W, H, st, [fit.ox, fit.oy]) : null;
    if (!sb || !fit || Math.hypot(at[0] - eye[0], at[1] - eye[1]) < MIN_EYE_DIST || worldInView(sysWorldCorners(form!.parts, fit.k, [fit.ox, fit.oy], at), v)) { out.push({ at, side, blockers: [], usable: false }); continue; }   // no model box, too near the user's eye, or on the user's screen from the user's actual eye: not a place
    const g = systemGlidePose(at, v), gp: Pose = { pos: g.pos, yaw: g.yaw, pitch: g.pitch, fov: v.fov, aspect: v.aspect }, blockers: string[] = [];
    for (const t of others) {
      const bs = [drawnBox(t, gp).box].map((b) => [b[0] * W, b[1] * H, b[2] * W, b[3] * H]);   // as the room draws it (parallel to the window). boxOf (the old eye-facing rule) runs about 85-90 px wider at these views (1728/1920/2560, measured offline), so it would call a thing that peeks 20 px into the window blocking when the page shows it clear; the probe measures the drawn box
      const gone = bs.every((b) => b[2] <= 0 || b[0] >= W || b[3] <= 0 || b[1] >= H), clear = bs.every((b) => Math.max(b[0] - sb[2], sb[0] - b[2], b[1] - sb[3], sb[1] - b[3]) >= MARGIN_PX);
      if (!gone && !clear) blockers.push(t.id);
    }
    out.push({ at, side, blockers, usable: true });
  }
  return out;
}
/** The place for a system made while something of the user's is in view, or null when there is none (never a fallback to a spot something stands on). */
export function placeSystemOut(v: Pose, others: Thing[], W: number, H: number, radii: number[], prefer: -1 | 1 = 1, spec?: Spec, title?: string): { at: [number, number]; side: "left" | "right" } | null {
  if (!spec) return null;
  const c = candidates(v, others, W, H, radii, prefer, spec, title).find((x) => x.usable && !x.blockers.length);
  return c ? { at: c.at, side: c.side } : null;
}
/** When there is no place: the things in the way at the least blocked candidate (the fewest, the first), so one going frees it. */
export function systemBlockers(v: Pose, others: Thing[], W: number, H: number, radii: number[], prefer: -1 | 1, spec: Spec, title?: string): string[] {
  let best: string[] | null = null; for (const c of candidates(v, others, W, H, radii, prefer, spec, title)) if (c.usable && (!best || c.blockers.length < best.length)) best = c.blockers;
  return best ?? [];
}
/** Free arc in degrees at radius `r` (the search's own 0.08 rad steps, both sides, counted by their width), the arc the search covers, and the angle the system itself needs (the window's whole angle, about 92). */
export function freeArc(v: Pose, others: Thing[], W: number, H: number, r: number, spec: Spec, title?: string): { free: number; total: number; needs: number } {
  const fpx = H / (2 * Math.tan((fovFor(W / H) * Math.PI) / 360)), half = Math.atan(W / 2 / fpx), cs = candidates(v, others, W, H, [r], 1, spec, title), deg = (n: number) => Math.round(((n * 0.08) / Math.PI) * 180);
  return { free: deg(cs.filter((c) => c.usable && !c.blockers.length).length), total: deg(cs.length), needs: Math.round(((2 * half) / Math.PI) * 180) };
}
