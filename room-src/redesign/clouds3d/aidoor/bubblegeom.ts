// aidoor/bubblegeom.ts (MT-AIBubble, briefs/MT-AIBubble.md A3; serves ISA C84, C89): one place for what a bubble thing measures and how
// it lands on his screen, so the door's calm placement and the page agree. Pure math, no DOM, no three.js: the door (bun) and the page import it.
// Sizes from MT-InRoom (10:02): every tile at most 3 wide × 3 high centred at cardY(at); the model on a pedestal r 2.45, h 4.85.

/** How close to the window's edge a placed tile may come (fraction of the window). */
export const EDGE = 0.02;
export const CARD_W = 3, CARD_H = 3, MODEL_R = 2.45, MODEL_H = 4.85, KEEP_IN = 31, MAX_THINGS = 7;
/** A tile's centre height from its floor distance to the seat (same formula as bubblethings). */
export const cardY = (a: [number, number]) => 4.0 + Math.min(Math.max((Math.hypot(a[0], a[1]) - 11.5) * 0.32, -1.45), 1.6); // MT-InRoom 10:19 (b70333d)

/** His view as the page reports it: eye position, yaw and pitch (three.js YXZ, he faces -z at yaw 0), vertical fov in degrees, width/height. */
export type Pose = { pos: [number, number, number]; yaw: number; pitch: number; fov: number; aspect: number };
/** scale and h: the tile as the page draws it (tileScale × face height; MT-Room2 S3). Absent = the full 3 × 3 tile (the door). */
/** shift (MT-Room3 T4): a drawing shown beside its note stands this far to the side of `at` (the page's -BESIDE × scale), turning with the note. */
/** minFace (MT-Narrow3 L5): the smallest font on its face, px on the 1024 px face (the page's probe rows carry it); absent = 112, his words. */
/** pts (MT-Narrow5 row 14 P1, manager ruling on MT-Check10): a model as drawn, points on its outline (its pedestal and its meshes) as flat [x, y, z, …]
 *  offsets from [at[0], 0, at[1]]; every box, whole, free and place rule reads a model by these. Absent: MODEL_PTS, the pedestal cylinder the
 *  model is fitted into (r MODEL_R, 0..MODEL_H), which a model not loaded yet or a door with no page still fills. */
export type Thing = { id: string; kind: string; at: [number, number]; scale?: number; h?: number; shift?: number; minFace?: number; pts?: number[] };
/** The pedestal cylinder as outline points (24 round, at the floor and at MODEL_H). */
export const MODEL_PTS: number[] = Array.from({ length: 24 }, (_, i) => [Math.cos((i * Math.PI) / 12) * MODEL_R, Math.sin((i * Math.PI) / 12) * MODEL_R]).flatMap(([x, z]) => [x, 0, z, x, MODEL_H, z]);
/** Screen box in fractions of the window: [left, top, right, bottom], 0..1; whole = every corner in front of him and inside. */
export type Box = { box: [number, number, number, number]; whole: boolean };

/** A world point → [x, y] fractions of the window and whether it is in front of him. */
export function project(p: [number, number, number], v: Pose): [number, number, boolean] {
  const dx = p[0] - v.pos[0], dy = p[1] - v.pos[1], dz = p[2] - v.pos[2];
  const cy = Math.cos(v.yaw), sy = Math.sin(v.yaw), cp = Math.cos(v.pitch), sp = Math.sin(v.pitch);
  const x1 = dx * cy - dz * sy, z1 = dx * sy + dz * cy;          // undo yaw
  const y2 = dy * cp + z1 * sp, z2 = -dy * sp + z1 * cp;          // undo pitch
  const front = z2 < -0.1, zz = front ? -z2 : 0.1; // behind his eye: pushed onto the near plane, so a box that reaches behind him spreads toward that side
  const t = Math.tan((v.fov * Math.PI) / 360), nx = x1 / zz / (t * v.aspect), ny = y2 / zz / t;
  return [(nx + 1) / 2, (1 - ny) / 2, front];
}

/** MT-Narrow3 L4: a tile stands parallel to his screen (it copies his view's yaw and pitch, turned about its centre at cardY), so its corners
 *  are its centre ± half its width along his view's right axis and ± half its height along his view's up axis: a true rectangle on screen.
 *  A model is its outline points (pts, or the pedestal cylinder), projected as they stand. pad: world units added round a tile (the free-spot box). */
export function boxCorners(t: Thing, v: Pose, pad = 0, faceEye = false): [number, number, boolean][] {
  if (t.kind === "model") { const q = t.pts?.length ? t.pts : MODEL_PTS, out: [number, number, boolean][] = [];   // P1: a model is its drawn outline, not a face-on rectangle
    for (let i = 0; i + 2 < q.length; i += 3) out.push(project([t.at[0] + q[i], q[i + 1], t.at[1] + q[i + 2]], v)); return out; }
  const m = t.kind === "model", sc = m ? 1 : t.scale ?? 1, th = t.h ?? CARD_H * sc, hw = m ? MODEL_R : (CARD_W / 2) * sc + pad, y0 = m ? 0 : cardY(t.at) - th / 2 - pad, y1 = m ? MODEL_H : cardY(t.at) + th / 2 + pad;
  const ex = v.pos[0] - t.at[0], ez = v.pos[2] - t.at[1], l = Math.hypot(ex, ez) || 1;
  const sh = m ? 0 : t.shift ?? 0, cyy = (y0 + y1) / 2, cp = Math.cos(v.pitch), sp = Math.sin(v.pitch), cyw = Math.cos(v.yaw), syw = Math.sin(v.yaw);
  // the face's axes in the world (YXZ, no roll); R is his view's LEFT, as the eye-facing rule's was, so a drawing's shift (-BESIDE × scale) stays on his right
  // faceEye: the old rule (upright, turned to face his eye point), kept for posePair, calmSpot and lineHits until L5 moves them onto the drawn rule
  const eyeR = m || faceEye, R = eyeR ? [-ez / l, 0, ex / l] : [-cyw, 0, syw], U = eyeR ? [0, 1, 0] : [syw * sp, cp, cyw * sp];
  return [-1, 1].flatMap((s) => [y0, y1].map((y) => { const dx = sh + hw * s, dy = y - cyy;
    return project([t.at[0] + R[0] * dx + U[0] * dy, cyy + U[1] * dy, t.at[1] + R[2] * dx + U[2] * dy], v); }));
}
/** A thing's box as he sees it, in window fractions; whole = every corner in front of him and inside the window.
 *  Still the old eye-facing rule (faceEye) for the landing and the door's placement; placeInView uses the drawn rule (boxCorners). */
export function boxOf(t: Thing, v: Pose, pad = 0): Box {
  const ps = boxCorners(t, v, pad, true);
  if (!ps.some((p) => p[2])) return { box: [-9, -9, -9, -9], whole: false }; // wholly behind him: nothing on screen
  const xs = ps.map((p) => p[0]), ys = ps.map((p) => p[1]);
  return { box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], whole: ps.every((p) => p[2] && p[0] >= 0 && p[0] <= 1 && p[1] >= 0 && p[1] <= 1) };
}
/** The box as drawn since L4 (a tile parallel to his screen; the model upright), in window fractions. */
export function drawnBox(t: Thing, v: Pose, pad = 0): Box {
  const ps = boxCorners(t, v, pad);
  if (!ps.some((p) => p[2])) return { box: [-9, -9, -9, -9], whole: false };
  const xs = ps.map((p) => p[0]), ys = ps.map((p) => p[1]);
  return { box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], whole: ps.every((p) => p[2] && p[0] >= 0 && p[0] <= 1 && p[1] >= 0 && p[1] <= 1) };
}
/** MT-Narrow3 L5: how tall his smallest words on a tile read on screen, px, in a window H px tall (a tile parallel to the screen: its height on
 *  screen over its world height, times the words' world height); 0 when the tile is not wholly in front of him. */
export function wordsPx(t: Thing, v: Pose, H: number): number {
  const sc = t.scale ?? 1, th = t.h ?? CARD_H * sc, b = drawnBox({ ...t, shift: 0 }, v); if (!b.whole && !boxCorners(t, v).every((p) => p[2])) return 0;
  return (((t.minFace ?? 112) / 1024) * CARD_W * sc * ((b.box[3] - b.box[1]) * H)) / th;
}
export const overlap = (a: Box["box"], b: Box["box"], gap = 0.012, gy = gap) => a[0] < b[2] + gap && b[0] < a[2] + gap && a[1] < b[3] + gy && b[1] < a[3] + gy;
/** The thing nearest the middle of his view, if its centre is inside the middle 60%. */
export function lookingAt(things: Thing[], v: Pose): string | null {
  let best: string | null = null, bd = 0.3;
  for (const t of things) { const b = boxOf(t, v).box, c = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], d = Math.max(Math.abs(c[0] - 0.5), Math.abs(c[1] - 0.5));
    if (project([t.at[0], 2, t.at[1]], v)[2] && d < bd) { bd = d; best = t.id; } }
  return best;
}

/**
 * Where a new tile goes, calmly: beside `rel` (or what he is looking at), about the same distance from him, the smallest turn away.
 * With a pose it must be whole on his screen (EDGE from the border) and overlap no box on screen (the focused one included);
 * without a pose (no page open) it keeps 4.2 from every thing on the floor. Returns null when nothing fits: the caller refuses.
 */
/** R9 (MT-Room): his ink is occupied space too. A new thing never stands within INK_GAP of a stroke point on the floor, and on his screen its box
 *  never meets a stroke's box (padded by EDGE). ink = his strokes, each a flat [x, y, z, x, y, z, ...] list. */
export const INK_GAP = 2.2;
export function inkBoxes(ink: number[][], v: Pose): Box["box"][] {
  const out: Box["box"][] = [];
  for (const s of ink) { const ps: [number, number][] = []; for (let i = 0; i + 2 < s.length; i += 3) { const p = project([s[i], s[i + 1], s[i + 2]], v); if (p[2]) ps.push([p[0], p[1]]); }
    if (ps.length) out.push([Math.min(...ps.map((p) => p[0])) - EDGE, Math.min(...ps.map((p) => p[1])) - EDGE, Math.max(...ps.map((p) => p[0])) + EDGE, Math.max(...ps.map((p) => p[1])) + EDGE]); }
  return out;
}
export const nearInk = (ink: number[][], at: [number, number], gap = INK_GAP) => ink.some((s) => { for (let i = 0; i + 2 < s.length; i += 3) if (Math.hypot(s[i] - at[0], s[i + 2] - at[1]) < gap) return true; return false; });
export function calmSpot(things: Thing[], v: Pose | null, rel: string | null, screen = true, ink: number[][] = [], kind = "square"): { at: [number, number]; why: string } | null { // kind: the new thing's (MT-Make: a model is wider and taller than a tile)
  const eye: [number, number] = v ? [v.pos[0], v.pos[2]] : [0, 0];
  const anchor = things.find((t) => t.id === rel) ?? null;
  const base: [number, number] = anchor ? anchor.at : v ? [eye[0] - Math.sin(v.yaw) * 12, eye[1] - Math.cos(v.yaw) * 12] : [0, -12];
  const r0 = Math.max(7, Math.hypot(base[0] - eye[0], base[1] - eye[1])), a0 = Math.atan2(base[0] - eye[0], base[1] - eye[1]);
  const boxes = v ? [...things.map((t) => boxOf(t, v).box), ...inkBoxes(ink, v)] : [];
  const cands: { at: [number, number]; cost: number }[] = [];
  for (let deg = 6; deg <= 70; deg += 2) for (const s of [1, -1]) for (const k of [1, 0.85, 1.15, 1.3, 0.7, 1.5]) {
    const a = a0 + (s * deg * Math.PI) / 180, r = Math.max(6, r0 * k);
    let at: [number, number] = [eye[0] + Math.sin(a) * r, eye[1] + Math.cos(a) * r];
    const h = Math.hypot(at[0], at[1]); if (h > KEEP_IN) at = [(at[0] * KEEP_IN) / h, (at[1] * KEEP_IN) / h];
    at = [Math.round(at[0] * 100) / 100, Math.round(at[1] * 100) / 100];
    if (things.some((t) => Math.hypot(t.at[0] - at[0], t.at[1] - at[1]) < (t.kind === "model" || kind === "model" ? 5 : 4.2))) continue;
    if (nearInk(ink, at)) continue;   // R9
    if (v && !screen) { // off screen is fine, a part of it on screen is not
      const b = boxOf({ id: "", kind, at }, v), front = project([at[0], cardY(at), at[1]], v)[2];
      if (front && b.box[2] > 0 && b.box[0] < 1 && b.box[3] > 0 && b.box[1] < 1) continue; } // wholly off his screen, never cut at the edge (a loose part)
    if (v && screen) { const b = boxOf({ id: "", kind, at }, v); if (!b.whole || b.box[0] < EDGE || b.box[2] > 1 - EDGE || b.box[1] < EDGE || b.box[3] > 1 - EDGE) continue;
      if (boxes.some((o) => overlap(b.box, o))) continue; }
    cands.push({ at, cost: Math.hypot(at[0] - base[0], at[1] - base[1]) }); // nearest to the thing it relates to, on the floor
  }
  cands.sort((p, q) => p.cost - q.cost);
  return cands[0] ? { at: cands[0].at, why: anchor ? `beside ${anchor.id}` : v ? "in front of him" : "on the floor" } : null;
}

/** The pose that frames a thing from where he stands: about `d` away on the line from him to it, eye height kept, facing it. */
export function poseToward(t: Thing, from: { pos: [number, number, number]; yaw: number }, fov = 62): { pos: [number, number, number]; yaw: number; pitch: number } {
  const h = t.kind === "model" ? MODEL_H : CARD_H, cy = t.kind === "model" ? MODEL_H * 0.55 : cardY(t.at);
  const d = Math.max(6, (h / 0.6) / 2 / Math.tan((fov * Math.PI) / 360) + (t.kind === "model" ? MODEL_R : 0.5));
  let vx = from.pos[0] - t.at[0], vz = from.pos[2] - t.at[1]; const l = Math.hypot(vx, vz);
  if (l < 1e-3) { vx = Math.sin(from.yaw); vz = Math.cos(from.yaw); } else { vx /= l; vz /= l; }
  let px = t.at[0] + vx * d, pz = t.at[1] + vz * d; const ph = Math.hypot(px, pz), lim = 36 * 0.72;
  if (ph > lim) { px *= lim / ph; pz *= lim / ph; }
  const py = Math.min(Math.max(from.pos[1], 1.6), 6.5);
  let yaw = Math.atan2(-(t.at[0] - px), -(t.at[1] - pz)); while (yaw - from.yaw > Math.PI) yaw -= 2 * Math.PI; while (yaw - from.yaw < -Math.PI) yaw += 2 * Math.PI;
  const pitch = Math.max(-Math.PI / 3, Math.min(Math.PI / 3, Math.atan2(cy - py, Math.hypot(t.at[0] - px, t.at[1] - pz))));
  return { pos: [px, py, pz], yaw, pitch };
}


/** A line runs down from under tile A to the floor, along the floor, and up to under tile B (the model: from its pedestal's edge). */
const footOf = (t: Thing, toward: [number, number]): [number, number, number][] => {
  const dx = toward[0] - t.at[0], dz = toward[1] - t.at[1], l = Math.hypot(dx, dz) || 1;
  if (t.kind === "model") return [[t.at[0] + (dx / l) * (MODEL_R + 0.2), 0.04, t.at[1] + (dz / l) * (MODEL_R + 0.2)]];
  return [[t.at[0], cardY(t.at) - 0.7, t.at[1]], [t.at[0], 0.04, t.at[1]]];
};
/** Does the polyline pass through a third thing, in the room (its volume) or, with a pose, on his screen (its box)? Dense samples. */
export function lineHits(pts: [number, number, number][], others: Thing[], v: Pose | null): string[] {
  const hit = new Set<string>(), boxes = v ? others.map((o) => ({ o, b: boxOf(o, v) })) : [];
  for (let i = 0; i + 1 < pts.length; i++) for (let k = 0; k <= 8; k++) {
    const t = k / 8, p: [number, number, number] = [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t, pts[i][2] + (pts[i + 1][2] - pts[i][2]) * t];
    for (const o of others) { const m = o.kind === "model", r = m ? MODEL_R + 0.3 : CARD_W / 2 + 0.3, top = m ? MODEL_H + 0.3 : cardY(o.at) + CARD_H / 2 + 0.3, bot = m ? -1 : cardY(o.at) - CARD_H / 2 - 0.3;
      if (Math.hypot(p[0] - o.at[0], p[2] - o.at[1]) < r && p[1] < top && p[1] > bot) hit.add(o.id); }
    if (v) { const q = project(p, v); if (q[2]) for (const { o, b } of boxes) if (b.box[2] > 0 && b.box[0] < 1 && q[0] > b.box[0] - 0.004 && q[0] < b.box[2] + 0.004 && q[1] > b.box[1] - 0.004 && q[1] < b.box[3] + 0.004) hit.add(o.id); }
  }
  return [...hit];
}
/**
 * A route from a to b that clears every third thing: down to the floor, along it, up again (the old room's floor lines, his 07:31 view of
 * lines across the room). The floor run bows sideways (0, ±2 … ±8) until it touches nothing. Null when none clears.
 */
export function linkRoute(a: Thing, b: Thing, things: Thing[], v: Pose | null): [number, number, number][] | null {
  const others = things.filter((t) => t.id !== a.id && t.id !== b.id), fa = footOf(a, b.at), fb = footOf(b, a.at).reverse();
  const s0 = fa[fa.length - 1], s1 = fb[0], dx = s1[0] - s0[0], dz = s1[2] - s0[2], l = Math.hypot(dx, dz) || 1, nx = -dz / l, nz = dx / l;
  for (const bow of [0, 2, -2, 4, -4, 6, -6, 8, -8]) {
    const run: [number, number, number][] = Array.from({ length: 7 }, (_, i) => { const t = (i + 1) / 8, w = bow * Math.sin(Math.PI * t); return [s0[0] + dx * t + nx * w, 0.04, s0[2] + dz * t + nz * w]; });
    const pts = [...fa, ...run, ...fb];
    if (pts.some((p) => Math.hypot(p[0], p[2]) > KEEP_IN + 2)) continue;
    if (!lineHits(pts, others, v).length) return pts.map((p) => p.map((x) => Math.round(x * 100) / 100) as [number, number, number]);
  }
  return null;
}

/** The pose that shows two things whole together (audit 10:31: he must see the relation): facing their middle from his side, backing off
 *  until both boxes sit inside the window. Falls back to framing `t` alone when no stand point inside the walk limit shows both. */
/** R2 (MT-Room): the view that shows t and u together. Tried best first: the model not standing between him and either of them (judged on the
 *  floor by the pedestal round, manager 10:58), both whole and readable (each at least 12% of the window wide, about 20 px
 *  words on a note), none of the room's other things cut by the window and no two boxes on screen overlapping; then readable with nothing cut;
 *  then readable; then just whole (the old rule). others = the room's other things. */
// MT-Room2 S3 cause (cold read, checked at :157-158): overlap was tested at level 0 only, on unscaled 3 × 3 boxes; level 0 failed on those
// too-big boxes and the chip silently landed on level 1-2, where no tile is tested against another or the model. Now every level but the
// last tests overlap on boxes sized as drawn, and (S4) any other tile whole on screen must read 16 px or more (10.5% of the window wide: 112 of 1024 face px, ≥ 16 px at 1440).
// T3 (MT-Room3): gap = the least room between two boxes on screen, [x, y] in window fractions (the page passes 12 px: [12/width, 12/height]);
// the 3D box test passed while two tiles sat 4 px apart on screen.
// MT-Narrow3 L5 (manager 18:52, MT-Check4 R7): every box is judged as drawn (drawnBox: tiles parallel to the screen since L4, so a pitched landing
// is a true rectangle too), and with the window height H the note he lands on must read his words at least WORDS_MIN px tall at every level
// below the last resort (the 12% width floor let a far flat stand point pass with 10 px words at 920); without H (the door) the width floor stays.
export const WORDS_MIN = 16;
export function posePair(t: Thing, u: Thing, from: { pos: [number, number, number]; yaw: number; pitch?: number }, fov = 62, aspect = 1.9, others: Thing[] = [], gap: [number, number] = [0, 0], H = 0): { pos: [number, number, number]; yaw: number; pitch: number; level: number } {
  // MT-Check6 R10 (manager 19:4x): a thing a short turn away is reached by that short turn, moving no farther than it must, and his note ends at
  // least as large as when he wrote it (its words as placed, in view or just past an edge, at most 48 px). So first: he stays on his side (within
  // 20° round it), starting at his own distance and coming closer only until that size, levels 0-2: with the pair, then his note alone (the pal
  // stays a tile like any other), then the pair at the 16 px floor. Only then the whole search below (MT-Room2/3, MT-Narrow2, L5) as before.
  const at0 = { pos: from.pos, yaw: from.yaw, pitch: from.pitch ?? 0, fov, aspect };
  const was = H > 0 && t.kind !== "model" ? Math.min(3 * WORDS_MIN, wordsPx(t, at0, H)) : 0, solo = u.id === t.id;
  // a model in the pair keeps today's landing (MT-Narrow2; probe-aibubble A3: the note and the model it relates to, both whole)
  if (t.kind === "model" || u.kind === "model") return search(solo ? [t] : [t, u], others, WORDS_MIN, false) ?? { ...poseToward(t, from, fov), level: 4 };
  return search(solo ? [t] : [t, u], others, Math.max(WORDS_MIN, was), true) ?? (solo ? null : search([t], [...others, u], Math.max(WORDS_MIN, was), true))
    ?? (solo || was <= WORDS_MIN ? null : search([t, u], others, WORDS_MIN, true)) ?? search(solo ? [t] : [t, u], others, WORDS_MIN, false) ?? { ...poseToward(t, from, fov), level: 4 };
  function search(pair: Thing[], others: Thing[], floor: number, short: boolean): { pos: [number, number, number]; yaw: number; pitch: number; level: number } | null {
  const mx = pair.reduce((a, x) => a + x.at[0], 0) / pair.length, mz = pair.reduce((a, x) => a + x.at[1], 0) / pair.length, cy = 4, eye = Math.min(Math.max(from.pos[1], 1.6), 6.5);
  let vx = from.pos[0] - mx, vz = from.pos[2] - mz; const l = Math.hypot(vx, vz); if (l < 1e-3) { vx = Math.sin(from.yaw); vz = Math.cos(from.yaw); } else { vx /= l; vz /= l; }
  const cut = (b: Box) => !b.whole && b.box[2] > 0 && b.box[0] < 1 && b.box[3] > 0 && b.box[1] < 1;
  const models = [...others, ...pair].filter((x) => x.kind === "model");
  // the model stands between him and a thing when, on the floor, the line from his eye to it passes within the pedestal round (r 2.45) plus half a tile
  const blocks = (px: number, pz: number, x: Thing) => models.some((m) => { if (m.id === x.id) return false; const ax = x.at[0] - px, az = x.at[1] - pz, L = ax * ax + az * az || 1, k = Math.max(0, Math.min(1, ((m.at[0] - px) * ax + (m.at[1] - pz) * az) / L)); return Math.hypot(px + ax * k - m.at[0], pz + az * k - m.at[1]) < MODEL_R + CARD_W / 2; });
  const sws = [0, ...Array.from({ length: 60 }, (_, i) => [(i + 1) * 0.05, -(i + 1) * 0.05]).flat()].filter((sw) => !short || Math.abs(sw) <= 0.35 + 1e-9);   // nearest his side first, then round the pair (T3: 0.05 rad steps; at 0.15 one pose was left and it had a 2 px gap)
  // T3: his own eye height first; then a little higher or lower (tiles at different distances stand at different heights, so two that line up
  // from the side part vertically). R and F move his height freely, so a changed height is a pose he can reach himself.
  const eyes = [eye, eye + 1.2, eye + 2.4, eye - 1.2].filter((e, i, a) => e >= 1.6 && e <= 6.5 && a.indexOf(e) === i);
  // MT-Narrow2 (manager 18:28): landing on tiles he reads, the view looks level at them (eye at their height, pitch 0), so a tile and its mark
  // are true rectangles on screen. The eye never goes under EYE_MIN (1.6, the walk floor); a tile standing lower keeps the smallest pitch that
  // fits. A model in the pair keeps today's landing. Flat first at levels 0-2, then today's heights, then flat or not at level 3.
  const flatY = pair.some((x) => x.kind === "model") ? null : pair.reduce((a, x) => a + cardY(x.at), 0) / pair.length, flatEye = flatY === null ? null : Math.min(Math.max(flatY, 1.6), 6.5);
  const tries: [number, number, boolean][] = (flatEye === null ? [0, 1, 2, 3].flatMap((lv) => eyes.map((e) => [lv, e, false] as [number, number, boolean]))
    : [...[0, 1, 2].map((lv) => [lv, flatEye, true] as [number, number, boolean]), ...[0, 1, 2].flatMap((lv) => eyes.map((e) => [lv, e, false] as [number, number, boolean])), [3, flatEye, true], ...eyes.map((e) => [3, e, false] as [number, number, boolean])]).filter(([lv]) => !short || lv < 3);
  // short: his own distance first, then closer (down to 3.5), then farther; the whole search keeps 6 to 26 from the pair
  const d0 = Math.min(26, Math.max(3.5, Math.round(l * 2) / 2));
  const ds = short ? [...Array.from({ length: Math.round((d0 - 3.5) * 2) + 1 }, (_, i) => d0 - i * 0.5), ...Array.from({ length: Math.round((26 - d0) * 2) }, (_, i) => d0 + (i + 1) * 0.5)] : Array.from({ length: 41 }, (_, i) => 6 + i * 0.5);
  for (const [level, ey, flat] of tries) for (const sw of sws) for (const d of ds) {
    const a = Math.atan2(vx, vz) + sw, px = mx + Math.sin(a) * d, pz = mz + Math.cos(a) * d;
    if (Math.hypot(px, pz) > 36 * 0.72) { if (short) continue; break; }
    let yaw = Math.atan2(-(mx - px), -(mz - pz)); while (yaw - from.yaw > Math.PI) yaw -= 2 * Math.PI; while (yaw - from.yaw < -Math.PI) yaw += 2 * Math.PI;
    const v: Pose = { pos: [px, ey, pz], yaw, pitch: flat ? Math.atan2(flatY! - ey, d) : Math.atan2(cy - ey, d), fov, aspect };
    const pb = pair.map((x) => drawnBox(x, v));
    if (!pb.every((b) => b.whole && b.box[0] >= EDGE && b.box[2] <= 1 - EDGE && b.box[1] >= EDGE && b.box[3] <= 1 - EDGE)) continue;
    if (level < 3 && pair.some((x, i) => x.kind !== "model" && pb[i].box[2] - pb[i].box[0] < 0.12)) continue;
    if (H > 0 && t.kind !== "model" && wordsPx(t, v, H) < floor) continue;   // L5: his words read (16 px) at every level; R10: as tall as he wrote them on the short pass
    if (level === 0 && pair.some((x) => blocks(px, pz, x))) continue;
    if (level < 3) { const ob = others.map((x) => drawnBox(x, v)); if (level < 2 && ob.some(cut)) continue;
      if (others.some((x, i) => x.kind !== "model" && ob[i].whole && ob[i].box[2] - ob[i].box[0] < 0.105)) continue;
      const on = [...pb, ...ob.filter((b) => b.whole || cut(b))].map((b) => b.box); if (on.some((p, i) => on.some((q, j) => j > i && overlap(p, q, gap[0], gap[1])))) continue; }
    return { pos: v.pos, yaw: v.yaw, pitch: v.pitch, level };
  }
  return null;
  }
}

/** MT-Make4 P2 (manager 19:03): where a thing stands from his pose, in the words his line uses: the shorter turn that brings it into view.
 *  Signed angle from his view direction around the up axis: right or left by its sign; "behind you" only within 30° of straight behind;
 *  within his view side to side but out of it by height, "above you" or "below you". One rule for the chip's side, a made thing's line and
 *  his own note's line, so the words and the arrow he sees never disagree. */
export function whereFrom(at: [number, number], from: { pos: number[]; yaw: number; pitch?: number }, view: { fov?: number; aspect?: number; y?: number } = {}): { side: "left" | "right"; deg: number; words: string } {
  const dx = at[0] - from.pos[0], dz = at[1] - from.pos[2], fwd = -dx * Math.sin(from.yaw) - dz * Math.cos(from.yaw), lat = dx * Math.cos(from.yaw) - dz * Math.sin(from.yaw);
  const deg = (Math.atan2(lat, fwd) * 180) / Math.PI, side = deg >= 0 ? "right" : "left";
  if (Math.abs(deg) > 150) return { side, deg, words: "behind you" };
  const fov = view.fov ?? 62, aspect = view.aspect ?? 1.6, halfH = (Math.atan(Math.tan((fov * Math.PI) / 360) * aspect) * 180) / Math.PI;
  if (Math.abs(deg) <= halfH && from.pitch !== undefined) {   // in view side to side: is it out of view by height?
    const q = project([at[0], view.y ?? cardY(at), at[1]], { pos: from.pos as [number, number, number], yaw: from.yaw, pitch: from.pitch, fov, aspect });
    if (q[2] && q[1] < 0) return { side, deg, words: "above you" }; if (q[2] && q[1] > 1) return { side, deg, words: "below you" };
  }
  return { side, deg, words: `to your ${side}` };
}

/** MT-Narrow3 P (manager ruling 2, MT-Narrow2 hand-off item 3): the one place rule for anything that appears in front of him, a note he writes,
 *  a thing he brings or a thing made for him. Pure math, the page's freeSpot moved here unchanged so the page and every maker agree:
 *  first a place in his view, judged on screen from his pose: whole inside the window (4% margin), his words at least `wordsMin` px TALL
 *  (`words` px on the 1024 px face, drawn CARD_W wide), its box (padded 0.12) meeting no other thing's box nor his ink (padded 16 px), on the
 *  floor more than 4.2 × the larger scale from every tile (5 from a model) and clear of his ink. Tried in front first, then wider (0.08 rad
 *  steps either side), at each of `radii`. None free: the nearest free place wholly out of view on the `prefer` side (-1 left, 1 right),
 *  judged the same way from his eye turned toward it; still none: behind his shoulder on that side, in the room.
 *  v: his pose (pitch included) with W and H in px. things: what is drawn, as the page draws it (scale, h; a drawing beside its note as its own
 *  row with shift). ink: his strokes. keepIn: the walk radius a place is clamped to. */
/** kind (MT-Make6): the new thing's kind; "model" is judged as the model stands (pedestal r 2.45, 0..MODEL_H, upright; no words test; 5 from every thing). */
/** grow (MT-Narrow5 row 18): the new thing is judged that many times its tile scale (a square the page may draw up to its seat boost, 1.6); default 1. */
export type PlaceOpts = { W: number; H: number; radii: number[]; half?: number; prefer?: -1 | 1; ink?: number[][]; keepIn?: number; words?: number; wordsMin?: number; kind?: "note" | "model"; grow?: number };
export function placeInView(v: Pose, things: Thing[], o: PlaceOpts): { at: [number, number]; out: boolean; side: "left" | "right" } {
  const { W, H, radii } = o, half = o.half ?? 0.9, prefer = o.prefer ?? 1, ink = o.ink ?? [], keepIn = o.keepIn ?? KEEP_IN, words = o.words ?? 112, wordsMin = o.wordsMin ?? 16, PAD = 0.12;
  const eye: [number, number] = [v.pos[0], v.pos[2]], fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw), rx = Math.cos(v.yaw), rz = -Math.sin(v.yaw);
  const clamp = (x: number, z: number): [number, number] => { const h = Math.hypot(x, z); return h > keepIn ? [(x * keepIn) / h, (z * keepIn) / h] : [x, z]; };
  const at = (off: number, r: number) => { const a = Math.atan2(fz, fx) + off; return clamp(eye[0] + Math.cos(a) * r, eye[1] + Math.sin(a) * r); };
  const sideOf = (c: [number, number]) => ((c[0] - eye[0]) * rx + (c[1] - eye[1]) * rz >= 0 ? "right" : "left") as "left" | "right";
  const round = (c: [number, number]) => c.map((x) => Math.round(x * 100) / 100) as [number, number];
  const tileS = (c: [number, number]) => Math.min(1, Math.max(0.55, Math.hypot(c[0], c[1]) / 8.85));   // the page's tileScale
  // a box in this pose, null when a corner is behind him (the page's rule); px
  const px = (t: Thing, p: Pose, pad = 0): number[] | null => { const ps = boxCorners(t, p, pad); if (ps.some((q) => !q[2])) return null; const xs = ps.map((q) => q[0] * W), ys = ps.map((q) => q[1] * H); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
  const MARK = 0.14;   // row 26: a tile's tan mark stands 0.14 outside it (bubblethings R10 bars: CARD_W + 0.28), so the 10 px rule counts from the mark
  const taken = (p: Pose) => things.map((t) => ({ a: t.at, s: t.kind === "model" ? 0 : t.scale ?? 1, b: px(t, p), m: px(t, p, t.kind === "model" ? 0 : MARK) }));
  const inkPx = (p: Pose) => ink.flatMap((st) => { const xs: number[] = [], ys: number[] = []; for (let i = 0; i + 2 < st.length; i += 3) { const q = project([st[i], st[i + 1], st[i + 2]], p); if (q[2]) { xs.push(q[0] * W); ys.push(q[1] * H); } }
    return xs.length ? [[Math.min(...xs) - 16, Math.min(...ys) - 16, Math.max(...xs) + 16, Math.max(...ys) + 16]] : []; });
  const hits = (p: number[], q: number[]) => Math.min(p[2], q[2]) - Math.max(p[0], q[0]) > 0 && Math.min(p[3], q[3]) - Math.max(p[1], q[1]) > 0;
  const grow = o.grow ?? 1, isModel = o.kind === "model", newOne = (c: [number, number]): Thing => { const s = tileS(c) * grow; return isModel ? { id: "", kind: "model", at: c } : { id: "", kind: "note", at: c, scale: s, h: 2 * half * s }; };
  const judge = (p: Pose, tk: ReturnType<typeof taken>, c: [number, number]) => {
    const s = isModel ? 0 : tileS(c) * grow, me = newOne(c), mine = px(me, p, isModel ? 0 : PAD);
    const whole = !!mine && mine[0] >= W * 0.04 && mine[2] <= W * 0.96 && mine[1] >= H * 0.04 && mine[3] <= H * 0.96;
    const face = px(me, p), reads = isModel || (!!face && (words / 1024) * CARD_W * ((face[3] - face[1]) / (2 * half)) >= wordsMin);
    const fm = px(me, p, isModel ? 0 : MARK) ?? face, ten = fm ? [fm[0] - 10, fm[1] - 10, fm[2] + 10, fm[3] + 10] : mine!;   // MT-Narrow5 row 26: 10 px clear by tile box, made things too (a model stood 4-5 px from a picture)
    return whole && reads && !tk.some((t) => t.b && (hits(mine!, t.b) || hits(ten, t.m ?? t.b))) && tk.every((t) => Math.hypot(t.a[0] - c[0], t.a[1] - c[1]) > (t.s && s ? 4.2 * Math.max(s, t.s) : 5)) && !nearInk(ink, c) && !inkPx(p).some((b) => hits(mine!, b));
  };
  const inView = taken(v);
  for (let k = 0; k <= 24; k++) for (const r of radii) { const c = at((k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.08, r); if (judge(v, inView, c)) return { at: round(c), out: false, side: sideOf(c) }; }
  // out of view: his eye turned toward each place (same eye, looking at the tile's centre) and judged there; the preferred side first, then the other
  const probeSign = sideOf(at(0.5, 10)) === "right" ? 1 : -1;
  for (const sgn of [prefer * probeSign, -prefer * probeSign]) for (let k = 11; k <= 36; k++) for (const r of radii) {
    const c = at(sgn * k * 0.08, r), now = px(newOne(c), v, isModel ? 0 : PAD);
    if (now && now[2] > 0 && now[0] < W && now[3] > 0 && now[1] < H) continue;   // out of view means wholly out: never cut by the window edge (audit 10:25)
    const dx = c[0] - v.pos[0], dz = c[1] - v.pos[2], p: Pose = { ...v, yaw: Math.atan2(-dx, -dz), pitch: Math.atan2((isModel ? MODEL_H / 2 : cardY(c)) - v.pos[1], Math.hypot(dx, dz)) };
    if (judge(p, taken(p), c)) return { at: round(c), out: true, side: sideOf(c) };
  }
  // MT-Narrow5 row 24: a full room. It returned one fixed spot behind his shoulder, so every note past the full mark stacked there (17 in one
  // stack). Now there is always a next free spot: the nearest place further out (rings from his nearest distance to the room's wall, all the way
  // round, his preferred side first) that no thing holds and that hides nothing he sees; only a room packed wall to wall relaxes the spacing, step
  // by step, and even then a held place is never returned.
  const sOf = (c: [number, number]) => (isModel ? 0 : tileS(c) * grow);
  const clear = (c: [number, number], f: number) => !nearInk(ink, c) && things.every((t) => { const ts = t.kind === "model" ? 0 : t.scale ?? 1, s = sOf(c);
    return Math.hypot(t.at[0] - c[0], t.at[1] - c[1]) > (ts && s ? f * Math.max(s, ts) : f * 1.2); });
  const r0 = Math.min(...radii), wall = keepIn - 0.05;
  for (const f of [4.2, 3.2, 2.4, 1.6]) for (let r = r0; r <= r0 + 2 * keepIn; r += 0.75) for (let k = 0; k <= 40; k++) {
    const c = at((k % 2 ? 1 : -1) * prefer * probeSign * Math.ceil(k / 2) * 0.16, r); if (Math.hypot(c[0], c[1]) > wall && r > r0) continue;   // past the wall: the clamp would pile them on it
    if (!clear(c, f)) continue;
    const mine = px(newOne(c), v, isModel ? 0 : PAD); if (mine && inView.some((t) => t.b && hits([mine[0] - 10, mine[1] - 10, mine[2] + 10, mine[3] + 10], t.m ?? t.b))) continue;   // never over a thing he sees, 10 px clear
    const whole = !!mine && mine[0] >= 0 && mine[2] <= W && mine[1] >= 0 && mine[3] <= H; return { at: round(c), out: !whole, side: sideOf(c) };
  }
  const c = at(prefer * probeSign * 1.6, radii[0]); return { at: round(c), out: true, side: sideOf(c) };   // never reached in a room of under ~150 things
}
