// aidoor/bubblegeom.ts: one place for what a bubble thing measures and how
// it lands on the user's screen, so the door's calm placement and the page agree. Pure math, no DOM, no three.js: the door (bun) and the page import it.
// Sizes from: every tile at most 3 wide × 3 high centred at cardY(at); the model on a pedestal r 2.45, h 4.85.

/** How close to the window's edge a placed tile may come (fraction of the window). */
export const EDGE = 0.02;
export const CARD_W = 3, CARD_H = 3, MODEL_R = 2.45, MODEL_H = 4.85, KEEP_IN = 31, MAX_THINGS = 7;
/** A tile's centre height from its floor distance to the seat (same formula as bubblethings). */
/** Where a thing the user drags may stand: within KEEP_IN of the seat, or as far out as it already stands (`from`), so a small drag never pulls in the end of a topic's row. The page and both doors (serve-door.ts, extension/bubble-boot.js) keep this one rule. */
export const keepWithin = (to: [number, number], from?: [number, number], keepIn = KEEP_IN): [number, number] => { const far = Math.max(keepIn, from ? Math.hypot(from[0], from[1]) : 0), h = Math.hypot(to[0], to[1]); return h > far ? [(to[0] * far) / h, (to[1] * far) / h] : to; };
export const cardY = (a: [number, number]) => 4.0 + Math.min(Math.max((Math.hypot(a[0], a[1]) - 11.5) * 0.32, -1.45), 1.6);

/** The user's view as the page reports it: eye position, yaw and pitch (three.js YXZ, the user faces -z at yaw 0), vertical fov in degrees, width/height. */
export type Pose = { pos: [number, number, number]; yaw: number; pitch: number; fov: number; aspect: number };
/** scale and h: the tile as the page draws it (tileScale × face height). Absent = the full 3 × 3 tile (the door). */
/** shift: a drawing shown beside its note stands this far to the side of `at` (the page's -BESIDE × scale), turning with the note. */
/** minFace: the smallest font on its face, px on the 1024 px face (the page's probe rows carry it) */
/** pts: a model as drawn, points on its outline (its pedestal and its meshes) as flat [x, y, z, …]
 *  offsets from [at[0], 0, at[1]]; every box, whole, free and place rule reads a model by these. Absent: MODEL_PTS, the pedestal cylinder the
 *  model is fitted into (r MODEL_R, 0..MODEL_H), which a model not loaded yet or a door with no page still fills. */
export type Thing = { id: string; kind: string; owner?: string; at: [number, number]; scale?: number; h?: number; shift?: number; minFace?: number; pts?: number[]; solid?: { r: number; top: number }; fw?: number; fy?: [number, number] };   // solid: a model fitted by its longest side: how far it reaches from its middle, whichever way it is turned, and its top (src/modelfit.ts); absent: the cylinder below · fw, fy: a form with a board is placed by its whole drawn width and its bottom and top (world units, from cardY): the clear plane is smaller
/** The pedestal cylinder as outline points (24 round, at the floor and at MODEL_H). */
export const MODEL_PTS: number[] = Array.from({ length: 24 }, (_, i) => [Math.cos((i * Math.PI) / 12) * MODEL_R, Math.sin((i * Math.PI) / 12) * MODEL_R]).flatMap(([x, z]) => [x, 0, z, x, MODEL_H, z]);
/** Screen box in fractions of the window: [left, top, right, bottom], 0..1; whole = every corner in front of the user and inside. */
export type Box = { box: [number, number, number, number]; whole: boolean };

/** A world point → [x, y] fractions of the window and whether it is in front of the user. */
export function project(p: [number, number, number], v: Pose): [number, number, boolean] {
  const dx = p[0] - v.pos[0], dy = p[1] - v.pos[1], dz = p[2] - v.pos[2];
  const cy = Math.cos(v.yaw), sy = Math.sin(v.yaw), cp = Math.cos(v.pitch), sp = Math.sin(v.pitch);
  const x1 = dx * cy - dz * sy, z1 = dx * sy + dz * cy;          // undo yaw
  const y2 = dy * cp + z1 * sp, z2 = -dy * sp + z1 * cp;          // undo pitch
  const front = z2 < -0.1, zz = front ? -z2 : 0.1; // behind the user's eye: pushed onto the near plane, so a box that reaches behind the user spreads toward that side
  const t = Math.tan((v.fov * Math.PI) / 360), nx = x1 / zz / (t * v.aspect), ny = y2 / zz / t;
  return [(nx + 1) / 2, (1 - ny) / 2, front];
}

/** a tile stands parallel to the user's screen (it copies the user's view's yaw and pitch, turned about its centre at cardY), so its corners
 *  are its centre ± half its width along the user's view's right axis and ± half its height along the user's view's up axis: a true rectangle on screen.
 *  A model is its outline points (pts, or the pedestal cylinder), projected as they stand. pad: world units added round a tile (the free-spot box). */
export function boxCorners(t: Thing, v: Pose, pad = 0, faceEye = false): [number, number, boolean][] {
  if (t.kind === "model") { const q = t.pts?.length ? t.pts : MODEL_PTS, out: [number, number, boolean][] = [];   // a model is its drawn outline, not a face-on rectangle
    for (let i = 0; i + 2 < q.length; i += 3) out.push(project([t.at[0] + q[i], q[i + 1], t.at[1] + q[i + 2]], v)); return out; }
  const m = t.kind === "model", sc = m ? 1 : t.scale ?? 1, th = t.h ?? CARD_H * sc, hw = m ? MODEL_R : t.fw ? t.fw / 2 + pad : (CARD_W / 2) * sc + pad, y0 = m ? 0 : t.fy ? cardY(t.at) + t.fy[0] - pad : cardY(t.at) - th / 2 - pad, y1 = m ? MODEL_H : t.fy ? cardY(t.at) + t.fy[1] + pad : cardY(t.at) + th / 2 + pad;
  const ex = v.pos[0] - t.at[0], ez = v.pos[2] - t.at[1], l = Math.hypot(ex, ez) || 1;
  const sh = m ? 0 : t.shift ?? 0, cyy = (y0 + y1) / 2, cp = Math.cos(v.pitch), sp = Math.sin(v.pitch), cyw = Math.cos(v.yaw), syw = Math.sin(v.yaw);
  // the face's axes in the world (YXZ, no roll); R is the user's view's LEFT, as the eye-facing rule's was, so a drawing's shift (-BESIDE × scale) stays on the user's right
  // faceEye: the old rule (upright, turned to face the user's eye point), kept for posePair, calmSpot and lineHits until L5 moves them onto the drawn rule
  const eyeR = m || faceEye, R = eyeR ? [-ez / l, 0, ex / l] : [-cyw, 0, syw], U = eyeR ? [0, 1, 0] : [syw * sp, cp, cyw * sp];
  return [-1, 1].flatMap((s) => [y0, y1].map((y) => { const dx = sh + hw * s, dy = y - cyy;
    return project([t.at[0] + R[0] * dx + U[0] * dy, cyy + U[1] * dy, t.at[1] + R[2] * dx + U[2] * dy], v); }));
}
/** A thing's box as the user sees it, in window fractions; whole = every corner in front of the user and inside the window.
 *  Still the old eye-facing rule (faceEye) for the landing and the door's placement; placeInView uses the drawn rule (boxCorners). */
export function boxOf(t: Thing, v: Pose, pad = 0): Box {
  const ps = boxCorners(t, v, pad, true);
  if (!ps.some((p) => p[2])) return { box: [-9, -9, -9, -9], whole: false }; // wholly behind the user: nothing on screen
  const xs = ps.map((p) => p[0]), ys = ps.map((p) => p[1]);
  return { box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], whole: ps.every((p) => p[2] && p[0] >= 0 && p[0] <= 1 && p[1] >= 0 && p[1] <= 1) };
}
/** The box as drawn since L4 (a tile parallel to the user's screen; the model upright), in window fractions. */
export function drawnBox(t: Thing, v: Pose, pad = 0): Box {
  const ps = boxCorners(t, v, pad);
  if (!ps.some((p) => p[2])) return { box: [-9, -9, -9, -9], whole: false };
  const xs = ps.map((p) => p[0]), ys = ps.map((p) => p[1]);
  return { box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], whole: ps.every((p) => p[2] && p[0] >= 0 && p[0] <= 1 && p[1] >= 0 && p[1] <= 1) };
}
/** how tall the user's smallest words on a tile read on screen, px, in a window H px tall (a tile parallel to the screen: its height on
 *  screen over its world height, times the words' world height); 0 when the tile is not wholly in front of the user. */
export function wordsPx(t: Thing, v: Pose, H: number): number {
  const sc = t.scale ?? 1, th = t.h ?? CARD_H * sc, b = drawnBox({ ...t, shift: 0 }, v); if (!b.whole && !boxCorners(t, v).every((p) => p[2])) return 0;
  return (((t.minFace ?? 112) / 1024) * CARD_W * sc * ((b.box[3] - b.box[1]) * H)) / th;
}
export const overlap = (a: Box["box"], b: Box["box"], gap = 0.012, gy = gap) => a[0] < b[2] + gap && b[0] < a[2] + gap && a[1] < b[3] + gy && b[1] < a[3] + gy;
/** The thing nearest the middle of the user's view, if its centre is inside the middle 60%. */
export function lookingAt(things: Thing[], v: Pose): string | null {
  let best: string | null = null, bd = 0.3;
  for (const t of things) { const b = boxOf(t, v).box, c = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], d = Math.max(Math.abs(c[0] - 0.5), Math.abs(c[1] - 0.5));
    if (project([t.at[0], 2, t.at[1]], v)[2] && d < bd) { bd = d; best = t.id; } }
  return best;
}

/**
 * Where a new tile goes, calmly: beside `rel` (or what the user is looking at), about the same distance from the user, the smallest turn away.
 * With a pose it must be whole on the user's screen (EDGE from the border) and overlap no box on screen (the focused one included);
 * without a pose (no page open) it keeps 4.2 from every thing on the floor. Returns null when nothing fits: the caller refuses.
 **/
/** R9: the user's ink is occupied space too. A new thing never stands within INK_GAP of a stroke point on the floor, and on the user's screen its box
 *  never meets a stroke's box (padded by EDGE). ink = the user's strokes, each a flat [x, y, z, x, y, z, ...] list. */
export const INK_GAP = 2.2;
export function inkBoxes(ink: number[][], v: Pose): Box["box"][] {
  const out: Box["box"][] = [];
  for (const s of ink) { const ps: [number, number][] = []; for (let i = 0; i + 2 < s.length; i += 3) { const p = project([s[i], s[i + 1], s[i + 2]], v); if (p[2]) ps.push([p[0], p[1]]); }
    if (ps.length) out.push([Math.min(...ps.map((p) => p[0])) - EDGE, Math.min(...ps.map((p) => p[1])) - EDGE, Math.max(...ps.map((p) => p[0])) + EDGE, Math.max(...ps.map((p) => p[1])) + EDGE]); }
  return out;
}
export const nearInk = (ink: number[][], at: [number, number], gap = INK_GAP) => ink.some((s) => { for (let i = 0; i + 2 < s.length; i += 3) if (Math.hypot(s[i] - at[0], s[i + 2] - at[1]) < gap) return true; return false; });
/** How far a thing reaches from its middle on the floor, and the air kept between two when one's true reach is known (Thing.solid). */
const reach = (t: Thing) => t.solid?.r ?? (t.kind === "model" ? MODEL_R : (t.fw ?? CARD_W * (t.scale ?? 1)) / 2), SOLID_GAP = 0.6;
export function calmSpot(things: Thing[], v: Pose | null, rel: string | null, screen = true, ink: number[][] = [], kind = "square", model?: Pick<Thing, "pts" | "solid">): { at: [number, number]; why: string } | null { // kind: the new thing's (a model is wider and taller than a tile)
  const eye: [number, number] = v ? [v.pos[0], v.pos[2]] : [0, 0];
  const anchor = things.find((t) => t.id === rel) ?? null;
  const base: [number, number] = anchor ? anchor.at : v ? [eye[0] - Math.sin(v.yaw) * 12, eye[1] - Math.cos(v.yaw) * 12] : [0, -12];
  const r0 = Math.max(7, Math.hypot(base[0] - eye[0], base[1] - eye[1])), a0 = Math.atan2(base[0] - eye[0], base[1] - eye[1]);
  const boxes = v ? [...things.map((t) => boxOf(t, v).box), ...inkBoxes(ink, v)] : [];
  const cands: { at: [number, number]; cost: number }[] = [];
  for (let deg = kind === "system" ? 0 : 6; deg <= 70; deg += 2) for (const s of [1, -1]) for (const k of [1, 0.85, 1.15, 1.3, 0.7, 1.5]) {
    const a = a0 + (s * deg * Math.PI) / 180, r = Math.max(6, r0 * k);
    let at: [number, number] = [eye[0] + Math.sin(a) * r, eye[1] + Math.cos(a) * r];
    const h = Math.hypot(at[0], at[1]); if (h > KEEP_IN) at = [(at[0] * KEEP_IN) / h, (at[1] * KEEP_IN) / h];
    at = [Math.round(at[0] * 100) / 100, Math.round(at[1] * 100) / 100];
    if (things.some((t) => Math.hypot(t.at[0] - at[0], t.at[1] - at[1]) < Math.max(t.kind === "model" || kind === "model" ? 5 : 4.2, t.solid || model?.solid ? reach(t) + (model?.solid?.r ?? (kind === "model" ? MODEL_R : CARD_W / 2)) + SOLID_GAP : 0))) continue;
    if (nearInk(ink, at)) continue;
    if (v && !screen) { // off screen is fine, a part of it on screen is not
      const b = boxOf({ id: "", kind, at, ...model }, v), front = project([at[0], cardY(at), at[1]], v)[2];
      if (front && b.box[2] > 0 && b.box[0] < 1 && b.box[3] > 0 && b.box[1] < 1) continue; } // wholly off the user's screen, never cut at the edge (a loose part)
    if (v && screen) { const b = boxOf({ id: "", kind, at, ...model }, v); if (!b.whole || b.box[0] < EDGE || b.box[2] > 1 - EDGE || b.box[1] < EDGE || b.box[3] > 1 - EDGE) continue;
      if (boxes.some((o) => overlap(b.box, o))) continue; }
    cands.push({ at, cost: Math.hypot(at[0] - base[0], at[1] - base[1]) }); // nearest to the thing it relates to, on the floor
  }
  cands.sort((p, q) => p.cost - q.cost);
  return cands[0] ? { at: cands[0].at, why: anchor ? `beside ${anchor.id}` : v ? "in front of the user" : "on the floor" } : null;
}

/** The pose that frames a thing from where the user stands: about `d` away on the line from the user to it, eye height kept, facing it. */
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
/** turn: the line leaves a model that far round from the straight way (radians). */
const footOf = (t: Thing, toward: [number, number], turn = 0): [number, number, number][] => {
  const ux = toward[0] - t.at[0], uz = toward[1] - t.at[1], l = Math.hypot(ux, uz) || 1, dx = ux * Math.cos(turn) - uz * Math.sin(turn), dz = ux * Math.sin(turn) + uz * Math.cos(turn);
  if (t.kind === "model") return [[t.at[0] + (dx / l) * (reach(t) + 0.2), 0.04, t.at[1] + (dz / l) * (reach(t) + 0.2)]];
  return [[t.at[0], cardY(t.at) - 0.7, t.at[1]], [t.at[0], 0.04, t.at[1]]];
};
/** Does the polyline pass through a third thing, in the room (its volume) or, with a pose, on the user's screen (its box)? Dense samples. */
export function lineHits(pts: [number, number, number][], others: Thing[], v: Pose | null): string[] {
  const hit = new Set<string>(), boxes = v ? others.map((o) => ({ o, b: boxOf(o, v) })) : [];
  for (let i = 0; i + 1 < pts.length; i++) for (let k = 0; k <= 8; k++) {
    const t = k / 8, p: [number, number, number] = [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t, pts[i][2] + (pts[i + 1][2] - pts[i][2]) * t];
    for (const o of others) { const m = o.kind === "model", r = m ? reach(o) + 0.3 : CARD_W / 2 + 0.3, top = m ? (o.solid?.top ?? MODEL_H) + 0.3 : cardY(o.at) + CARD_H / 2 + 0.3, bot = m ? -1 : cardY(o.at) - CARD_H / 2 - 0.3;
      if (Math.hypot(p[0] - o.at[0], p[2] - o.at[1]) < r && p[1] < top && p[1] > bot) hit.add(o.id); }
    if (v) { const q = project(p, v); if (q[2]) for (const { o, b } of boxes) if (b.box[2] > 0 && b.box[0] < 1 && q[0] > b.box[0] - 0.004 && q[0] < b.box[2] + 0.004 && q[1] > b.box[1] - 0.004 && q[1] < b.box[3] + 0.004) hit.add(o.id); }
  }
  return [...hit];
}
/**
 * A route from a to b that clears every third thing: down to the floor, along it, up again (the old room's floor lines: a view of
 * lines across the room). The floor run bows sideways (0, ±2 … ±8) until it touches nothing. Null when none clears.
 */
export function linkRoute(a: Thing, b: Thing, things: Thing[], v: Pose | null): [number, number, number][] | null {
  const others = things.filter((t) => t.id !== a.id && t.id !== b.id);
  // the straight way out and a soft bow first; where none clears (a broad thing nearer to the user than both hides their inner sides), the line leaves both models round to one side and passes it there,
  // by the way that keeps most of it in the user's window, then the shortest
  const plain = routeBy(a, b, others, v, 0, [0, 2, -2, 4, -4, 6, -6, 8, -8]); if (plain) return plain;
  const outside = (r: [number, number, number][]) => (v ? r.filter((p) => { const q = project(p, v); return !q[2] || q[0] < 0 || q[0] > 1 || q[1] < 0 || q[1] > 1; }).length : 0), long = (r: [number, number, number][]) => r.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - r[i][0], p[2] - r[i][2]), 0);
  const ways = [0.35, 0.7, 1.05, 1.4, 1.75].flatMap((t) => [t, -t]).flatMap((turn) => [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 8, -8].flatMap((bow) => { const r = routeBy(a, b, others, v, turn, [bow]); return r ? [r] : []; }));
  return ways.sort((p, q) => outside(p) - outside(q) || long(p) - long(q))[0] ?? null;
}
function routeBy(a: Thing, b: Thing, others: Thing[], v: Pose | null, turn: number, bows: number[]): [number, number, number][] | null {
  const fa = footOf(a, b.at, turn), fb = footOf(b, a.at, -turn).reverse();
  const s0 = fa[fa.length - 1], s1 = fb[0], dx = s1[0] - s0[0], dz = s1[2] - s0[2], l = Math.hypot(dx, dz) || 1, nx = -dz / l, nz = dx / l;
  for (const bow of bows) {
    const run: [number, number, number][] = Array.from({ length: 7 }, (_, i) => { const t = (i + 1) / 8, w = bow * Math.sin(Math.PI * t); return [s0[0] + dx * t + nx * w, 0.04, s0[2] + dz * t + nz * w]; });
    const pts = [...fa, ...run, ...fb];
    if (pts.some((p) => Math.hypot(p[0], p[2]) > KEEP_IN + 2)) continue;
    if (!lineHits(pts, others, v).length) return pts.map((p) => p.map((x) => Math.round(x * 100) / 100) as [number, number, number]);
  }
  return null;
}

/** The pose that shows two things whole together: facing their middle from the user's side, backing off
 *  until both boxes sit inside the window. Falls back to framing `t` alone when no stand point inside the walk limit shows both. */
/** R2: the view that shows t and u together. Tried best first: the model not standing between the user and either of them, both whole and readable (each at least 12% of the window wide, about 20 px
 *  words on a note), none of the room's other things cut by the window and no two boxes on screen overlapping; then readable with nothing cut;
 *  then readable; then just whole (the old rule). others = the room's other things. */
// cause (checked at :157-158): overlap was tested at level 0 only, on unscaled 3 × 3 boxes; level 0 failed on those
// too-big boxes and the chip silently landed on level 1-2, where no tile is tested against another or the model. Now every level but the
// last tests overlap on boxes sized as drawn, and any other tile whole on screen must read 16 px or more (10.5% of the window wide: 112 of 1024 face px, ≥ 16 px at 1440).
// T3: gap = the least room between two boxes on screen, [x, y] in window fractions (the page passes 12 px: [12/width, 12/height]);
// the 3D box test passed while two tiles sat 4 px apart on screen. without H (the door) the width floor stays.
export const WORDS_MIN = 16;
// withT = things that travel with t (a drawing standing beside the new note, its own row with shift): framed whole with t at every
// level, never judged as one of the others, and the view turned to centre their union on screen (the floor centre of the pair ignores the shift).
export function posePair(t: Thing, u: Thing, from: { pos: [number, number, number]; yaw: number; pitch?: number }, fov = 62, aspect = 1.9, others: Thing[] = [], gap: [number, number] = [0, 0], H = 0, withT: Thing[] = []): { pos: [number, number, number]; yaw: number; pitch: number; level: number } {
  // So first: the user stays on the user's side (within
  // 20° round it), starting at the user's own distance and coming closer only until that size, levels 0-2: with the pair, then the user's note alone (the pal
  // stays a tile like any other), then the pair at the 16 px floor. Only then the whole search below as before.
  const at0 = { pos: from.pos, yaw: from.yaw, pitch: from.pitch ?? 0, fov, aspect };
  const was = H > 0 && t.kind !== "model" ? Math.min(3 * WORDS_MIN, wordsPx(t, at0, H)) : 0, solo = u.id === t.id;
  // a model in the pair keeps main's landing exactly, no keep-out skip (noClash) (probe-aibubble A3: the note and the model it relates to, both whole)
  if (t.kind === "model" || u.kind === "model") return search(solo ? [t] : [t, u], others, WORDS_MIN, false, [], true) ?? { ...poseToward(t, from, fov), level: 4 };
  const withId = new Set(withT.map((x) => x.id)), rest = withId.size ? others.filter((x) => !withId.has(x.id)) : others, me = [t, ...withT];
  // (1440): the relative judged as an other (second search) may be left out of view, never left cut by the window edge at any level; with it cut the
  // short search used to end at its level 2 before the whole search found a view that cuts nothing.
  return search(solo ? me : [...me, u], rest, Math.max(WORDS_MIN, was), true) ?? (solo ? null : search(me, [...rest, u], Math.max(WORDS_MIN, was), true, [u]))
    ?? (solo || was <= WORDS_MIN ? null : search([...me, u], rest, WORDS_MIN, true)) ?? search(solo ? me : [...me, u], rest, WORDS_MIN, false) ?? { ...poseToward(t, from, fov), level: 4 };
  function search(pair: Thing[], others: Thing[], floor: number, short: boolean, keep: Thing[] = [], noClash = false): { pos: [number, number, number]; yaw: number; pitch: number; level: number } | null {
  const mx = pair.reduce((a, x) => a + x.at[0], 0) / pair.length, mz = pair.reduce((a, x) => a + x.at[1], 0) / pair.length, cy = 4, eye = Math.min(Math.max(from.pos[1], 1.6), 6.5);
  let vx = from.pos[0] - mx, vz = from.pos[2] - mz; const l = Math.hypot(vx, vz); if (l < 1e-3) { vx = Math.sin(from.yaw); vz = Math.cos(from.yaw); } else { vx /= l; vz /= l; }
  // the page's keep (bubble.tsx) measures each thing's bounding sphere from its meshes: a tile is its card (hypot(CARD_W, CARD_H) / 2 × scale, padded .6 as
  // bubblethings' __bubbleThings pads it); a note with its drawing beside it is the union of the two cards, whose centre stands half the shift to the user's
  // right of the note (the drawn rule: the shift is along the user's view's right) and whose half width is (shift + a card) / 2; a model's centre is 2.3 high, r 3.
  const drawn = [...others, ...pair, ...withT].filter((x) => x.kind === "drawing-of");
  const spheres = [...others, ...pair].filter((x) => x.kind !== "drawing-of").map((x) => { const dr = drawn.find((w) => w.owner === x.id || (!w.owner && w.at[0] === x.at[0] && w.at[1] === x.at[1])), sc = x.scale ?? 1, sh = Math.abs(dr?.shift ?? 0);
    return { x, sh, y: x.kind === "model" ? 2.3 : cardY(x.at), r: x.kind === "model" ? 3 : (sh ? Math.min(6, Math.hypot((sh + CARD_W * sc) / 2, (CARD_H * sc) / 2)) : Math.hypot(CARD_W, CARD_H) / 2 * sc) + 0.6 * sc }; });
  const clash = (px: number, ey: number, pz: number, yaw: number) => spheres.some((q) => { const cx = q.x.at[0] + (q.sh / 2) * Math.cos(yaw), cz = q.x.at[1] - (q.sh / 2) * Math.sin(yaw);
    return Math.hypot(px - cx, ey - q.y, pz - cz) < q.r + 1.2; });
  const cut = (b: Box) => !b.whole && b.box[2] > 0 && b.box[0] < 1 && b.box[3] > 0 && b.box[1] < 1;
  const models = [...others, ...pair].filter((x) => x.kind === "model");
  // the model stands between the user and a thing when, on the floor, the line from the user's eye to it passes within the pedestal round (r 2.45) plus half a tile
  const blocks = (px: number, pz: number, x: Thing) => models.some((m) => { if (m.id === x.id) return false; const ax = x.at[0] - px, az = x.at[1] - pz, L = ax * ax + az * az || 1, k = Math.max(0, Math.min(1, ((m.at[0] - px) * ax + (m.at[1] - pz) * az) / L)); return Math.hypot(px + ax * k - m.at[0], pz + az * k - m.at[1]) < MODEL_R + CARD_W / 2; });
  const sws = [0, ...Array.from({ length: 60 }, (_, i) => [(i + 1) * 0.05, -(i + 1) * 0.05]).flat()].filter((sw) => !short || Math.abs(sw) <= 0.35 + 1e-9);   // nearest the user's side first, then round the pair (0.05 rad steps; at 0.15 one pose was left and it had a 2 px gap)
  // the user's own eye height first; then a little higher or lower (tiles at different distances stand at different heights, so two that line up
  // from the side part vertically). R and F move the user's height freely, so a changed height is a pose the user can reach themselves.
  const eyes = [eye, eye + 1.2, eye + 2.4, eye - 1.2].filter((e, i, a) => e >= 1.6 && e <= 6.5 && a.indexOf(e) === i);
  // landing on tiles the user reads, the view looks level at them (eye at their height, pitch 0), so a tile and its mark
  // are true rectangles on screen. The eye never goes under EYE_MIN (1.6, the walk floor); a tile standing lower keeps the smallest pitch that
  // fits. A model in the pair keeps today's landing. Flat first at levels 0-2, then today's heights, then flat or not at level 3.
  const flatY = pair.some((x) => x.kind === "model") ? null : pair.reduce((a, x) => a + cardY(x.at), 0) / pair.length, flatEye = flatY === null ? null : Math.min(Math.max(flatY, 1.6), 6.5);
  const tries: [number, number, boolean][] = (flatEye === null ? [0, 1, 2, 3].flatMap((lv) => eyes.map((e) => [lv, e, false] as [number, number, boolean]))
    : [...[0, 1, 2].map((lv) => [lv, flatEye, true] as [number, number, boolean]), ...[0, 1, 2].flatMap((lv) => eyes.map((e) => [lv, e, false] as [number, number, boolean])), [3, flatEye, true], ...eyes.map((e) => [3, e, false] as [number, number, boolean])]).filter(([lv]) => (!short || lv < 3));
  // short: the user's own distance first, then closer (down to 3.5), then farther; the whole search keeps 6 to 26 from the pair
  const d0 = Math.min(26, Math.max(3.5, Math.round(l * 2) / 2));
  const ds = short ? [...Array.from({ length: Math.round((d0 - 3.5) * 2) + 1 }, (_, i) => d0 - i * 0.5), ...Array.from({ length: Math.round((26 - d0) * 2) }, (_, i) => d0 + (i + 1) * 0.5)] : Array.from({ length: 41 }, (_, i) => 6 + i * 0.5);
  for (const [level, ey, flat] of tries) for (const sw of sws) for (const d of ds) {
    const a = Math.atan2(vx, vz) + sw, px = mx + Math.sin(a) * d, pz = mz + Math.cos(a) * d;
    if (Math.hypot(px, pz) > 36 * 0.72) { if (short) continue; break; }
    let yaw = Math.atan2(-(mx - px), -(mz - pz)); while (yaw - from.yaw > Math.PI) yaw -= 2 * Math.PI; while (yaw - from.yaw < -Math.PI) yaw += 2 * Math.PI;
    if (!noClash && clash(px, ey, pz, yaw)) continue;   // (1440; a model pair is exempt, noClash: it lands exactly as on main): the page's keep pushes the user out of every thing's keep-out sphere, so a stand point inside one is not the view judged
    const v: Pose = { pos: [px, ey, pz], yaw, pitch: flat ? Math.atan2(flatY! - ey, d) : Math.atan2(cy - ey, d), fov, aspect };
    let pb = pair.map((x) => drawnBox(x, v));
    if (withT.length) { const l0 = Math.min(...pb.map((b) => b.box[0])), r0 = Math.max(...pb.map((b) => b.box[2]));   // turn so the subject with its drawing sits centred
      if (Number.isFinite(l0) && Number.isFinite(r0)) { v.yaw -= Math.atan((l0 + r0 - 1) * Math.tan((fov * Math.PI) / 360) * aspect); pb = pair.map((x) => drawnBox(x, v)); } }
    if (!pb.every((b) => b.whole && b.box[0] >= EDGE && b.box[2] <= 1 - EDGE && b.box[1] >= EDGE && b.box[3] <= 1 - EDGE)) continue;
    if (level < 3 && pair.some((x, i) => x.kind !== "model" && pb[i].box[2] - pb[i].box[0] < 0.12)) continue;
    if (H > 0 && t.kind !== "model" && wordsPx(t, v, H) < floor) continue;
    // framing a note with its drawing stands the user farther back, so every tile left whole in that view (the relative, the drawing, the others) must
    // still read 16 px (the landing rule S4); without withT the view is the one it always was
    if (H > 0 && withT.length && level < 3 && [...pair, ...others].some((x) => x.kind !== "model" && x.id !== t.id && !!x.minFace && (pair.includes(x) || drawnBox(x, v).whole) && wordsPx(x, v, H) < WORDS_MIN)) continue;
    if (keep.some((x) => cut(drawnBox(x, v)))) continue;   // (1440): the relative is whole or out of view, never cut
    if (level === 0 && pair.some((x) => blocks(px, pz, x))) continue;
    if (level < 3) { const ob = others.map((x) => drawnBox(x, v)); if (level < 2 && ob.some(cut)) continue;
      if (others.some((x, i) => x.kind !== "model" && ob[i].whole && ob[i].box[2] - ob[i].box[0] < 0.105)) continue;
      const on = [...pb, ...ob.filter((b) => b.whole || cut(b))].map((b) => b.box); if (on.some((p, i) => on.some((q, j) => j > i && overlap(p, q, gap[0], gap[1])))) continue; }
    return { pos: v.pos, yaw: v.yaw, pitch: v.pitch, level };
  }
  return null;
  }
}

/** where a thing stands from the user's pose, in the words the user's line uses: the shorter turn that brings it into view.
 *  Signed angle from the user's view direction around the up axis: right or left by its sign; "behind you" only within 30° of straight behind;
 *  within the user's view side to side but out of it by height, "above you" or "below you". One rule for the chip's side, a made thing's line and
 *  the user's own note's line, so the words and the arrow the user sees never disagree. */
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

/** P: the one place rule for anything that appears in front of the user, a note the user writes,
 *  a thing the user brings or a thing made for the user. Tried in front first, then wider (0.08 rad
 *  steps either side), at each of `radii`. None free: the nearest free place wholly out of view on the `prefer` side (-1 left, 1 right),
 *  judged the same way from the user's eye turned toward it; still none: behind the user's shoulder on that side, in the room.
 *  v: the user's pose (pitch included) with W and H in px. things: what is drawn, as the page draws it (scale, h; a drawing beside its note as its own
 *  row with shift). ink: the user's strokes. keepIn: the walk radius a place is clamped to. */
/** kind: the new thing's kind; "model" is judged as the model stands (pedestal r 2.45, 0..MODEL_H, upright; no words test; 5 from every thing). */
/** grow: the new thing is judged that many times its tile scale (a square the page may draw up to its seat boost, 1.6); default 1. */
export type PlaceOpts = { W: number; H: number; radii: number[]; half?: number; prefer?: -1 | 1; ink?: number[][]; keepIn?: number; words?: number; wordsMin?: number; kind?: "note" | "model"; model?: Pick<Thing, "pts" | "solid">; grow?: number; foot?: (c: [number, number]) => { w: number; y0: number; y1: number } | null };   // foot: the new thing is a form with a board, placed by its whole drawn width and height (null: a plain tile)
export function placeInView(v: Pose, things: Thing[], o: PlaceOpts): { at: [number, number]; out: boolean; side: "left" | "right" } {
  const { W, H, radii } = o, half = o.half ?? 0.9, prefer = o.prefer ?? 1, ink = o.ink ?? [], keepIn = o.keepIn ?? KEEP_IN, words = o.words ?? 112, wordsMin = o.wordsMin ?? 16, PAD = 0.12;
  const eye: [number, number] = [v.pos[0], v.pos[2]], fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw), rx = Math.cos(v.yaw), rz = -Math.sin(v.yaw);
  const clamp = (x: number, z: number): [number, number] => { const h = Math.hypot(x, z); return h > keepIn ? [(x * keepIn) / h, (z * keepIn) / h] : [x, z]; };
  const at = (off: number, r: number) => { const a = Math.atan2(fz, fx) + off; return clamp(eye[0] + Math.cos(a) * r, eye[1] + Math.sin(a) * r); };
  const sideOf = (c: [number, number]) => ((c[0] - eye[0]) * rx + (c[1] - eye[1]) * rz >= 0 ? "right" : "left") as "left" | "right";
  const round = (c: [number, number]) => c.map((x) => Math.round(x * 100) / 100) as [number, number];
  const tileS = (c: [number, number]) => Math.min(1, Math.max(0.55, Math.hypot(c[0], c[1]) / 8.85));   // the page's tileScale
  // a box in this pose, null when a corner is behind the user (the page's rule); px
  const px = (t: Thing, p: Pose, pad = 0): number[] | null => { const ps = boxCorners(t, p, pad); if (ps.some((q) => !q[2])) return null; const xs = ps.map((q) => q[0] * W), ys = ps.map((q) => q[1] * H); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
  const MARK = 0.14;   // a tile's tan mark stands 0.14 outside it (bubblethings R10 bars: CARD_W + 0.28), so the 10 px rule counts from the mark
  const taken = (p: Pose) => things.map((t) => ({ a: t.at, s: t.kind === "model" ? 0 : t.scale ?? 1, b: px(t, p), m: px(t, p, t.kind === "model" ? 0 : MARK) }));
  const inkPx = (p: Pose) => ink.flatMap((st) => { const xs: number[] = [], ys: number[] = []; for (let i = 0; i + 2 < st.length; i += 3) { const q = project([st[i], st[i + 1], st[i + 2]], p); if (q[2]) { xs.push(q[0] * W); ys.push(q[1] * H); } }
    return xs.length ? [[Math.min(...xs) - 16, Math.min(...ys) - 16, Math.max(...xs) + 16, Math.max(...ys) + 16]] : []; });
  const hits = (p: number[], q: number[]) => Math.min(p[2], q[2]) - Math.max(p[0], q[0]) > 0 && Math.min(p[3], q[3]) - Math.max(p[1], q[1]) > 0;
  const footOf = (c: [number, number]): Partial<Thing> => { const f = o.kind === "model" ? null : o.foot?.(c); return f ? { fw: f.w, fy: [f.y0, f.y1] } : {}; };
  // two things clear each other by the room's spacing, and a form with a board also by its drawn half-widths (a plain tile's half-width is CARD_W/2 × its scale)
  const apart = (t: Thing, c: [number, number], s: number, base: number) => { const mine = footOf(c).fw; if (t.solid || o.model?.solid) base = Math.max(base, reach(t) + (o.model?.solid?.r ?? (isModel ? MODEL_R : (mine ?? CARD_W * s) / 2)) + SOLID_GAP); if (!t.fw && !mine) return base; return Math.max(base, ((t.fw ?? (t.kind === "model" ? 2 * MODEL_R : CARD_W * (t.scale ?? 1))) + (mine ?? CARD_W * s)) / 2 + 1.2 * Math.max(s, t.scale ?? 1)); };
  const grow = o.grow ?? 1, isModel = o.kind === "model", newOne = (c: [number, number]): Thing => { const s = tileS(c) * grow; return isModel ? { id: "", kind: "model", at: c, ...o.model } : { id: "", kind: "note", at: c, scale: s, h: 2 * half * s, ...footOf(c) }; };
  const judge = (p: Pose, tk: ReturnType<typeof taken>, c: [number, number]) => {
    const s = isModel ? 0 : tileS(c) * grow, me = newOne(c), mine = px(me, p, isModel ? 0 : PAD);
    const whole = !!mine && mine[0] >= W * 0.04 && mine[2] <= W * 0.96 && mine[1] >= H * 0.04 && mine[3] <= H * 0.96;
    const face = px(me.fw ? { ...me, fw: undefined, fy: undefined } : me, p), reads = isModel || (!!face && (words / 1024) * CARD_W * ((face[3] - face[1]) / (2 * half)) >= wordsMin);
    const fm = px(me, p, isModel ? 0 : MARK) ?? face, ten = fm ? [fm[0] - 10, fm[1] - 10, fm[2] + 10, fm[3] + 10] : mine!;   // 10 px clear by tile box, made things too (a model stood 4-5 px from a picture)
    return whole && reads && !tk.some((t) => t.b && (hits(mine!, t.b) || hits(ten, t.m ?? t.b))) && tk.every((t, i) => Math.hypot(t.a[0] - c[0], t.a[1] - c[1]) > apart(things[i], c, s, t.s && s ? 4.2 * Math.max(s, t.s) : 5)) && !nearInk(ink, c) && !inkPx(p).some((b) => hits(mine!, b));
  };
  const inView = taken(v);
  for (let k = 0; k <= 24; k++) for (const r of radii) { const c = at((k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.08, r); if (judge(v, inView, c)) return { at: round(c), out: false, side: sideOf(c) }; }
  // out of view: the user's eye turned toward each place (same eye, looking at the tile's centre) and judged there; the preferred side first, then the other
  const probeSign = sideOf(at(0.5, 10)) === "right" ? 1 : -1;
  for (const sgn of [prefer * probeSign, -prefer * probeSign]) for (let k = 11; k <= 36; k++) for (const r of radii) {
    const c = at(sgn * k * 0.08, r), now = px(newOne(c), v, isModel ? 0 : PAD);
    if (now && now[2] > 0 && now[0] < W && now[3] > 0 && now[1] < H) continue;   // out of view means wholly out: never cut by the window edge
    const dx = c[0] - v.pos[0], dz = c[1] - v.pos[2], p: Pose = { ...v, yaw: Math.atan2(-dx, -dz), pitch: Math.atan2((isModel ? MODEL_H / 2 : cardY(c)) - v.pos[1], Math.hypot(dx, dz)) };
    if (judge(p, taken(p), c)) return { at: round(c), out: true, side: sideOf(c) };
  }
  // a full room. It returned one fixed spot behind the user's shoulder, so every note past the full mark stacked there (17 in one
  // stack). Now there is always a next free spot: the nearest place further out (rings from the user's nearest distance to the room's wall, all the way
  // round, the user's preferred side first) that no thing holds and that hides nothing the user sees; only a room packed wall to wall relaxes the spacing, step
  // by step, and even then a held place is never returned.
  const sOf = (c: [number, number]) => (isModel ? 0 : tileS(c) * grow);
  const clear = (c: [number, number], f: number) => !nearInk(ink, c) && things.every((t) => { const ts = t.kind === "model" ? 0 : t.scale ?? 1, s = sOf(c);
    return Math.hypot(t.at[0] - c[0], t.at[1] - c[1]) > apart(t, c, s, ts && s ? f * Math.max(s, ts) : f * 1.2); });
  const r0 = Math.min(...radii), wall = keepIn - 0.05;
  for (const f of [4.2, 3.2, 2.4, 1.6]) for (let r = r0; r <= r0 + 2 * keepIn; r += 0.75) for (let k = 0; k <= 40; k++) {
    const c = at((k % 2 ? 1 : -1) * prefer * probeSign * Math.ceil(k / 2) * 0.16, r); if (Math.hypot(c[0], c[1]) > wall && r > r0) continue;   // past the wall: the clamp would pile them on it
    if (!clear(c, f)) continue;
    const mine = px(newOne(c), v, isModel ? 0 : PAD); if (mine && inView.some((t) => t.b && hits([mine[0] - 10, mine[1] - 10, mine[2] + 10, mine[3] + 10], t.m ?? t.b))) continue;   // never over a thing the user sees, 10 px clear
    const whole = !!mine && mine[0] >= 0 && mine[2] <= W && mine[1] >= 0 && mine[3] <= H; return { at: round(c), out: !whole, side: sideOf(c) };
  }
  const c = at(prefer * probeSign * 1.6, radii[0]); return { at: round(c), out: true, side: sideOf(c) };   // never reached in a room of under ~150 things
}

/** refusals: the page cannot do it (not the user's activity), so the status is refused, never busy. Kept short: answerAsk keeps 80 chars of why. */
export const REFUSE_OLD_PAGE = "the page is an older build that cannot frame a set; reload it", REFUSE_NO_VIEW = "no view shows all of them whole and clear of the buttons", REFUSE_NO_POSE = "the ask carries no view to glide to";

/** (fill): the largest box of a tile's shape (aspect = width / height) inside a W x H window that shares no pixel with any lid
 *  ([left, top, right, bottom] px: buttons, caption, a standing line). Margins are a preference and the fill is the floor: it first keeps
 *  `edge` px from the window edge and `gap` px from every lid, and when that gives less than `target` of the window (the larger of its height
 *  and width share) it gives the margins up in steps (FILL_GRADE) until it does, never below a clear 2 px. Of the places the box fits, the one
 *  nearest the window's centre. Returns height and centre in px, the share, and the margins used, or null when not even the smallest box fits. */
export const FILL_GRADE: [number, number][] = [[14, 14], [10, 8], [6, 4], [4, 2]];
export function fillBox(W: number, H: number, aspect: number, lids: number[][], grade: [number, number][] = FILL_GRADE, target = 0.8): { h: number; cx: number; cy: number; fill: number; edge: number; gap: number } | null {
  let best: { h: number; cx: number; cy: number; fill: number; edge: number; gap: number } | null = null;
  for (const [M, G] of grade) {
    const at = (h: number) => { const w = h * aspect; if (w > W - 2 * M || h > H - 2 * M) return null; let r: { h: number; cx: number; cy: number; d: number } | null = null;
      for (let cy = M + h / 2; cy <= H - M - h / 2 + 0.01; cy += 6) for (let cx = M + w / 2; cx <= W - M - w / 2 + 0.01; cx += 6) {
        const l = cx - w / 2 - G, t = cy - h / 2 - G, rr = cx + w / 2 + G, b = cy + h / 2 + G;
        if (lids.some((o) => o[0] < rr && o[2] > l && o[1] < b && o[3] > t)) continue;
        const d = Math.hypot(cx - W / 2, cy - H / 2); if (!r || d < r.d) r = { h, cx, cy, d }; }
      return r; };
    let lo = 40, hi = Math.min(H - 2 * M, (W - 2 * M) / aspect), got = at(lo); if (!got) continue;
    for (let k = 0; k < 9; k++) { const mid = (lo + hi) / 2, g = at(mid); if (g) { lo = mid; got = g; } else hi = mid; }
    const fill = Math.max(got.h / H, (got.h * aspect) / W), r = { h: got.h, cx: got.cx, cy: got.cy, fill, edge: M, gap: G };
    if (!best || fill > best.fill) best = r;
    if (fill >= target) return r;
  }
  return best;
}
// A room whose file says "x-layout": {"wall": true} stands one wall across its far side.
// The first wall (#ece6dc at 0.85) read only 245 against the backdrop's 254, too faint to call a wall by eye. A wall is a warm stone grey now, and
// WALL_MIN_GAP is the floor the page and the probe hold it to: its mean luma against the bare backdrop (254) at least this many steps darker.
export const WALL = { color: "#a99c86", opacity: 0.92 } as const, BACKDROP_LUMA = 254, WALL_MIN_GAP = 30;
/** The luma a wall's face draws at over the backdrop (basic material, so no lighting): colour mixed by opacity. */
export const wallLuma = (w: { color: string; opacity: number } = WALL, back = BACKDROP_LUMA) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(w.color.slice(i, i + 2), 16)), l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return l * w.opacity + back * (1 - w.opacity);
};
/** A room file's layout, read the one way everywhere: only {wall: true} counts; anything else is no wall (the default). */
export const layoutOf = (doc: unknown): { wall: boolean } => ({ wall: (doc as { "x-layout"?: { wall?: unknown } } | null)?.["x-layout"]?.wall === true });


/** slice depth: distance from the camera to the clipping plane. `c` = camera to the centre of the things in view (the focused thing, or all the
 *  room's things when nothing is focused), `r` = their bounding radius, `s` in 0..1. s=0 is the near edge of those things, s=1 the far edge, both
 *  focused and not; the old unfocused span (1 + s*43) ran over the whole room, so at s=0.5 the plane sat past a small room's things and cut them all. */
export function sliceDepth(c: number, r: number, s: number): number {
  const cc = Math.max(0.2, c), rr = Math.max(0.05, r);
  return cc - rr + 2 * rr * Math.min(1, Math.max(0, s));
}

/** the plane sits at a depth ALONG the view direction, so the distance to the things' centre must be measured along it too: fwd . (centre - camera),
 *  not the straight-line distance (which is larger for anything off the view axis, pushing the plane past a thing that is off to the side). */
export function depthAlong(fwd: [number, number, number], cam: [number, number, number], centre: [number, number, number]): number {
  return fwd[0] * (centre[0] - cam[0]) + fwd[1] * (centre[1] - cam[1]) + fwd[2] * (centre[2] - cam[2]);
}

type V3 = [number, number, number];
/** the sphere of the things IN VIEW, for the slice when nothing is focused. A thing is in view when its bounding sphere meets the view cone
 *  (half angle `half`, radians) in front of the camera; with none in view, all of them (so the slice always has something to span). In a room whose
 *  things ring the seat, the centre of all things sits at the camera and the plane would land at the clamp and cut nothing. */
export function viewSphere(items: { c: V3; r: number }[], cam: V3, fwd: V3, half: number): { c: V3; r: number } {
  const inView = items.filter(({ c, r }) => {
    const v: V3 = [c[0] - cam[0], c[1] - cam[1], c[2] - cam[2]], d = Math.hypot(v[0], v[1], v[2]); if (d < 1e-6) return true;
    const ahead = (v[0] * fwd[0] + v[1] * fwd[1] + v[2] * fwd[2]) / d;
    return Math.acos(Math.max(-1, Math.min(1, ahead))) <= half + Math.asin(Math.min(1, r / d));
  });
  const use = inView.length ? inView : items;
  if (!use.length) return { c: [...cam] as V3, r: 0.05 };
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const { c, r } of use) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], c[i] - r); hi[i] = Math.max(hi[i], c[i] + r); }
  const c: V3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
  return { c, r: Math.max(...use.map((u) => Math.hypot(u.c[0] - c[0], u.c[1] - c[1], u.c[2] - c[2]) + u.r)) };
}
