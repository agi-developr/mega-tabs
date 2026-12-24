// Scale-to-fit for a volumetric system. Pure maths, no three.js, so a test without a browser checks it.
// Cause it removes: a system is laid out in seat px and set up by seatUnit(d), so its size on screen depends only on the window HEIGHT (formvol.ts seatUnit; systemvol.ts FRAME_X = 955
// assumes a 16:9 window). On a window that is narrower than 16:9 (1728x992, 1368x992 with a side panel open) it ran past the sides and the foot.
// Here the object is drawn K times its laid-out size, K <= 1: the largest K at which its real box (every part's extent, projected from the seat) is inside [M, W-M] x [M, H-M],
// so the words are as big as the space allows. One rule for every window, 16:9 included: no aspect special case and no second path (1920x1080 and 2560x1440 take the same fit as 1728x992).
// The apparent size does not depend on the distance the user stands at (the object's world size grows with its distance from the seat), so one K serves the seat view and the glide's view,
// both taken at the seat's own distance and pitch (REF_PITCH).
import { seatUnit, wordW, type Part, type V3 } from "./formvol";

/** The seat's eye height (bubble.tsx EYE) and the pitch the user starts with (bubble.tsx seat: NAV.pitch = -0.12). */
export const SEAT_EYE = 5, REF_PITCH = -0.12;
/** The margin the whole object keeps from the window edge, px (the walk rows' margin). */
export const FIT_MARGIN = 10;
const FOV_BASE = 62, ASPECT_MIN = 1080 / 757;
/** The view's vertical angle in degrees at this aspect: a copy of bubble.tsx fovFor (that module cannot be imported here without a cycle; src/sysfit.test.ts pins both ends). */
export const fovFor = (aspect: number) => (aspect >= ASPECT_MIN ? FOV_BASE : (2 * Math.atan((Math.tan((FOV_BASE * Math.PI) / 360) * ASPECT_MIN) / aspect) * 180) / Math.PI);

/** Where a system stands as seen from the seat: horizontal distance from the seat to its centre, and the height of its centre. */
export type Stand = { r: number; yc: number };
export const standOf = (at: [number, number], yc: number): Stand => ({ r: Math.hypot(at[0], at[1]), yc });

/** A word's plane as drawn (formvol3d.tsx Words, xyz3d.tsx labelTex): 1.3 px tall; as wide as the text plus 24 of 125 canvas px; the left anchor starts a tenth of its height before the point. */
const LABEL_H = 1.3;
export function labelPlane(l: Extract<Part, { t: "label" }>): [number, number] {
  const h = l.px * LABEL_H, aspect = (wordW(l.text, 96) + 24) / Math.round(96 * 1.3), w = h * aspect, a = l.anchor ?? "center";
  const x0 = a === "left" ? l.c[0] - h * 0.1 : a === "right" ? l.c[0] - w + h * 0.1 : l.c[0] - w / 2;
  return [x0, x0 + w];
}
/** Every part's extreme points in the object's own space (x right, y up, z toward the seat). Rim, coin, tube and arrowhead thickness included. */
export function cornersOf(p: Part): V3[] {
  const box = (cx: number, cy: number, cz: number, hx: number, hy: number, hz: number): V3[] => { const o: V3[] = []; for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) o.push([cx + sx * hx, cy + sy * hy, cz + sz * hz]); return o; };
  switch (p.t) {
    case "box": return box(p.c[0], p.c[1], p.c[2], p.s[0] / 2, p.s[1] / 2, p.s[2] / 2);
    case "pill": { const m = p.rim ? 3 : 0; return box(p.c[0], p.c[1], p.c[2], p.w / 2 + m, p.h / 2 + m, p.d / 2); }
    case "coin": { const m = p.rim ? 3 : 0; return box(p.c[0], p.c[1], p.c[2], p.r + m, p.r + m, p.d / 2); }
    case "ball": return box(p.c[0], p.c[1], p.c[2], p.r, p.r, p.r);
    case "sheet": return box(p.c[0], p.c[1], p.c[2], p.w / 2, 0, p.d / 2);
    case "label": { const [x0, x1] = labelPlane(p), h = p.px * LABEL_H; return box((x0 + x1) / 2, p.c[1], p.c[2], (x1 - x0) / 2, h / 2, 0); }
    case "tube": { const out: V3[] = []; p.pts.forEach((q, i) => { const pad = p.head && i === p.pts.length - 1 ? 3 * p.r : p.r; out.push(...box(q[0], q[1], q[2], pad, pad, pad)); });   // the arrowhead's base (radius 3 r) stands at the last point only; the tube itself is r thick
     
      if (p.head && p.pts.length > 1) { const a = p.pts[p.pts.length - 2], b = p.pts[p.pts.length - 1], d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...d) || 1, tip = 6.5 * p.r;
        out.push([b[0] + (d[0] / l) * tip, b[1] + (d[1] / l) * tip, b[2] + (d[2] / l) * tip]); }
      return out; }
  }
}
const turnOf = (p: Part): V3 | undefined => (p.t === "pill" || p.t === "label" || p.t === "tube" ? p.turn : undefined);
/** The object's screen box [x0, y0, x1, y1] in px when drawn `k` times its laid-out size, seen from the seat (eye at SEAT_EYE, looking at it at pitch REF_PITCH) in a W x H window.
 *  Null when any point is behind the eye. A part with a turn point (the loop) is a Billboard: it stays parallel to the window from the seat (see th). */
export function sysBox(parts: Part[], k: number, W: number, H: number, st: Stand, off: [number, number] = [0, 0]): number[] | null {
  const pb = partBoxes(parts, k, W, H, st, off, true); if (!pb) return null;
  const q = [1e9, 1e9, -1e9, -1e9]; for (const b of pb) { q[0] = Math.min(q[0], b[0]); q[1] = Math.min(q[1], b[1]); q[2] = Math.max(q[2], b[2]); q[3] = Math.max(q[3], b[3]); }
  return q[0] > q[2] ? null : q;
}
/** Every part's own screen box [x0, y0, x1, y1] (same model as sysBox). Link tubes are left out unless withLinks: a link is drawn only while the user points at a part (systemvol.ts hoverView). Null when any point is behind the eye. */
export function partBoxes(parts: Part[], k: number, W: number, H: number, st: Stand, off: [number, number] = [0, 0], withLinks = false): number[][] | null {
  const u = seatUnit(Math.hypot(st.r, st.yc - SEAT_EYE)) * k, fpx = H / (2 * Math.tan((fovFor(W / H) * Math.PI) / 360)), cp = Math.cos(REF_PITCH), sp = Math.sin(REF_PITCH);
  const out: number[][] = [];
  for (const p of parts) {
    if (!withLinks && p.t === "tube" && p.of) continue;
    const q = [1e9, 1e9, -1e9, -1e9];
    const t0 = turnOf(p), t: V3 | undefined = t0 && [t0[0] + off[0], t0[1] + off[1], t0[2]], th = 0, c = Math.cos(th), s = Math.sin(th);   // drei Billboard (lockX lockZ) copies the camera's yaw, not a look-at: the seat faces the object square, so the loop stays parallel to the window (th = 0). The old look-at turn drew the loop 35 px too far right in the model
    for (const pt0 of cornersOf(p)) {
      const pt: V3 = [pt0[0] + off[0], pt0[1] + off[1], pt0[2]];   // the system is shifted by `off` (layout px) before it is scaled and turned
      let x = pt[0], z = pt[2]; if (t) { const dx = x - t[0], dz = z - t[2]; x = t[0] + dx * c + dz * s; z = t[2] - dx * s + dz * c; }
      const fwd = st.r - u * z, vert = st.yc - SEAT_EYE + u * pt[1], depth = fwd * cp + vert * sp, up = -fwd * sp + vert * cp;
      if (depth <= 0.05) return null;
      const sx = W / 2 + (fpx * u * x) / depth, sy = H / 2 - (fpx * up) / depth;
      q[0] = Math.min(q[0], sx); q[1] = Math.min(q[1], sy); q[2] = Math.max(q[2], sx); q[3] = Math.max(q[3], sy);
    }
    if (q[0] <= q[2]) out.push(q);
  }
  return out.length ? out : null;
}
/** A word's size in px as the page measures it (probe __formVol: the plane's height on screen over 1.3) when the form is drawn k times its laid-out size, from the seat, in a W x H window; a loop's turned words are not modelled. */
export function wordPx(l: Extract<Part, { t: "label" }>, k: number, W: number, H: number, st: Stand, off: [number, number] = [0, 0]): number {
  const u = seatUnit(Math.hypot(st.r, st.yc - SEAT_EYE)) * k, fpx = H / (2 * Math.tan((fovFor(W / H) * Math.PI) / 360)), cp = Math.cos(REF_PITCH), sp = Math.sin(REF_PITCH);
  const fwd = st.r - u * l.c[2], vert = st.yc - SEAT_EYE + u * (l.c[1] + off[1]), depth = fwd * cp + vert * sp;
  return (fpx * u * l.px) / depth;
}
const inside = (b: number[] | null, W: number, H: number, m: number) => !!b && b[0] >= m && b[1] >= m && b[2] <= W - m && b[3] <= H - m;
/** A window-space box [x0, y0, x1, y1] in px. */
export type Rect = [number, number, number, number];
/** the clear space a system keeps from every control drawn over the seat view, px; the most sideways shift (px, off the centre) taken to get it. */
export const CHROME_CLEAR = 10, MAX_SHIFT = 40;
/** The controls drawn over the window at the end of a glide, as the page lays them out (bubble.tsx and style.css: the rooms crumb, Find a room, Make, Draw, Slice at the top; the Seat chip at the
 *  foot, shown when the user is off the seat). Measured at 1368 and 1728 wide, 992 tall; the right-hand ones stand off the right edge, the others off the left and the foot. */
export const chromeRects = (W: number, H: number): Rect[] => [[22, 14, 165, 46], [22, 62, 128, 92], [W - 254, 14, W - 186, 48], [W - 84, 14, W - 14, 52], [W - 76, 64, W - 22, 97], [22, H - 62, 106, H - 22]];
const meets = (b: number[], r: Rect, c = CHROME_CLEAR) => b[0] < r[2] + c && b[2] > r[0] - c && b[1] < r[3] + c && b[3] > r[1] - c;
/** The part boxes that come within CHROME_CLEAR of any rect. */
export const hitsKeep = (boxes: number[][], keep: Rect[]) => boxes.filter((b) => keep.some((r) => meets(b, r)));
/** A system's size K and its offset (layout px, in its own x right / y up) in a W x H window from the seat. */
export type SysFit = { k: number; ox: number; oy: number };
/** At size k, the offset that centres the box on the seat's axis: HORIZONTAL only (oy = 0 always). A vertical world drop that suits one view is wrong for every other view (the walk keeps the seat's
 *  35 degree pitch, so a lowered object clips at the bottom and the walk backs off), so there is no vertical offset at all. The centre is solved by secant steps on the real projection (a shift moves points of
 *  different depth by different amounts). Null when the box is behind the eye. */
function centreAt(parts: Part[], k: number, W: number, H: number, st: Stand, _m: number, target = W / 2): { off: [number, number]; box: number[] } | null {
  const b0 = sysBox(parts, k, W, H, st); if (!b0) return null;
  const off: [number, number] = [0, 0], ax = 0;
  const mid = (b: number[]) => (b[ax] + b[ax + 2]) / 2;
  for (let i = 0; i < 8; i++) {
    const b = sysBox(parts, k, W, H, st, off); if (!b) return null; const e = target - mid(b); if (Math.abs(e) < 0.05) break;
    const o2: [number, number] = [off[0] + 1, 0]; const b2 = sysBox(parts, k, W, H, st, o2); if (!b2) return null;
    off[0] += e / (mid(b2) - mid(b) || 1);   // layout px per screen px, from a one-px probe
  }
  const box = sysBox(parts, k, W, H, st, off); return box ? { off, box } : null;
}
/** in a window narrower than ASPECT_MIN (as with the side panel open) a system's words are drawn SMALL_WORD_GAIN times their laid-out size. A smaller K cannot help there: walked 35 degrees
 *  aside the user stands back until the whole object fits, nearer for a smaller one, so its words read the same (the smallest 15.8 px at 1368x992, floor 16.5). Wider windows keep the laid-out words. */
export const SMALL_WORD_GAIN = 1.07;
export const drawnParts = (parts: Part[], W: number, H: number): Part[] => (W / H >= ASPECT_MIN ? parts : parts.map((p) => (p.t === "label" ? { ...p, px: p.px * SMALL_WORD_GAIN } : p)));
/** The system's fit, one rule for every window (no aspect special case): the largest K (down to 0.25) at which, centred as above, the whole box is inside the margin.
 *  K = 1 stays K = 1 where centring alone lets the laid-out size in. */
export function sysFit(parts: Part[], W: number, H: number, st: Stand, m = FIT_MARGIN, keep: Rect[] = []): SysFit {
  if (!(W > 0 && H > 0)) return { k: 1, ox: 0, oy: 0 };
  const at = (k: number): SysFit | null => {
    const c = centreAt(parts, k, W, H, st, m); if (!(c && inside(c.box, W, H, m - 1e-6))) return null;
    if (!keep.length) return { k, ox: c.off[0], oy: c.off[1] };
    // no part may come within CHROME_CLEAR of a control drawn over the window. Centred first; else the least sideways shift (at most MAX_SHIFT px) that clears them
    // and keeps the whole box inside the margin; else a smaller k. Words never shrink for it unless no shift clears.
    const free = (cc: { off: [number, number]; box: number[] } | null) => !!cc && inside(cc.box, W, H, m - 1e-6) && !hitsKeep(partBoxes(parts, k, W, H, st, cc.off) ?? [], keep).length;
    if (free(c)) return { k, ox: c.off[0], oy: c.off[1] };
    const shifts = new Set<number>();
    for (const b of hitsKeep(partBoxes(parts, k, W, H, st, c.off) ?? [], keep)) for (const r of keep) { if (!meets(b, r)) continue; for (const e of [0, 3, 8]) { shifts.add(r[2] + CHROME_CLEAR - b[0] + e); shifts.add(r[0] - CHROME_CLEAR - b[2] - e); } }
    for (const sh of [...shifts].filter((v) => Math.abs(v) <= MAX_SHIFT).sort((a, b) => Math.abs(a) - Math.abs(b))) { const cc = centreAt(parts, k, W, H, st, m, W / 2 + sh); if (free(cc)) return { k, ox: cc!.off[0], oy: cc!.off[1] }; }
    return null;
  };
  const f1 = at(1); if (f1) return f1;
  let lo = 0.25, hi = 1, best = at(lo); if (!best) return { k: lo, ox: 0, oy: 0 };
  for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2, f = at(mid); if (f) { lo = mid; best = f; } else hi = mid; }
  return best;
}
/** The fit as the page draws it: the whole system in the window and clear of the controls over it (chromeRects). The door's placement model (aidoor/sysframe.ts) and the probes read this one, so what they model is what is drawn. */
export const sysFitView = (parts: Part[], W: number, H: number, st: Stand): SysFit => sysFit(drawnParts(parts, W, H), W, H, st, FIT_MARGIN, chromeRects(W, H));
/** K alone (see sysFit). */
export const sysFitK = (parts: Part[], W: number, H: number, st: Stand, m = FIT_MARGIN, keep: Rect[] = []): number => sysFit(parts, W, H, st, m, keep).k;
