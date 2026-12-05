// The room's pattern (decide/NAV-DESIGN.md): three floor rings around the visitor's seat. One source for the CLI
// (aidoor/room.ts), the renderer (src/roomlive.tsx) and the bubble (MT-Rooms may import ringSlot to draw the rings).
// Units are world units of the 3D page; the seat is (0, 0, 0) and the visitor faces -z. Pure: no DOM, no three.
export type Ring = "near" | "middle" | "far";
export const RING_NAMES: Ring[] = ["near", "middle", "far"];
//            radius: distance from the seat · cap: things per lap · spread: degrees the lap covers · size: long side of a thing · y: its centre height
export const RINGS: Record<Ring, { radius: number; cap: number; spread: number; size: number; y: number }> = {
  near: { radius: 12, cap: 4, spread: 170, size: 3.8, y: 4.6 }, // ±28° clears the stage; the outer pair (±85°) sits beside him, a head turn away
  middle: { radius: 17, cap: 10, spread: 150, size: 3.8, y: 6 },
  far: { radius: 27, cap: 18, spread: 220, size: 3.4, y: 8 },
};
/** Slot order runs centre-out (0 straight ahead, then right, left, right…), so the first things land in front of him. */
function order(n: number): number[] {
  const mid = (n - 1) / 2;
  return [...Array(n).keys()].sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid) || b - a);
}
/** MT-Objects' stage seen from the seat in arc rooms: box x in [-6.5, 6.5], nearest face 23.8 straight ahead, pedestal at 27
 *  (src/rooms.tsx:54,265; src/objects.tsx:371-387). Nothing stands in front of it or behind it, at any radius. */
export const STAGE = { halfWidth: 6.5, nearZ: 23.8 };
export const CONE_HALF = (Math.atan(STAGE.halfWidth / STAGE.nearZ) * 180) / Math.PI; // 15.3 degrees
const KIND_MAX = 1.3; // the largest per-kind scale in thingSize (model, drawing)
/** True when a card of long side size*KIND_MAX at this angle and radius keeps its whole width out of the stage cone. */
export const clearOfStage = (deg: number, size: number, radius: number) => Math.abs(deg) - (Math.atan((size * KIND_MAX) / 2 / radius) * 180) / Math.PI >= CONE_HALF;
/** Drawn long side of a thing: models and drawings larger, squares and circles a little smaller than the ring size. */
export const thingSize = (ring: Ring, kind?: string) => RINGS[ring].size * (kind === "model" || kind === "drawing" ? KIND_MAX : kind === "square" || kind === "circle" ? 0.9 : 1);
/** The angles (degrees) one lap of a ring offers, centre-out, with the pedestal cone left empty. */
export function lapAngles(ring: Ring, lap = 0): number[] {
  const r = RINGS[ring], step = r.spread / (r.cap - 1), radius = r.radius + lap * 4;
  return order(r.cap).map((i) => -r.spread / 2 + i * step + (lap % 2 ? step / 2 : 0)).filter((d) => clearOfStage(d, r.size, radius));
}
/** Where slot `index` of a ring sits, relative to the seat. A slot past one lap goes to a further lap behind (never on top). */
export function ringSlot(ring: Ring, index: number): { x: number; y: number; z: number; angle: number; size: number; lap: number } {
  const r = RINGS[ring]; let lap = 0, i = index;
  while (i >= lapAngles(ring, lap).length) { i -= lapAngles(ring, lap).length; lap++; }
  const deg = lapAngles(ring, lap)[i];
  const angle = (deg * Math.PI) / 180, radius = r.radius + lap * 4;
  return { x: Math.sin(angle) * radius, y: r.y + lap * 1.4, z: -Math.cos(angle) * radius, angle, size: r.size, lap };
}

type PinNode = { id: string; type: string; width: number; height: number; x3d?: { kind?: string; ring?: Ring; slot?: number; [k: string]: unknown } };
/** Gives every thing without a ring a far-ring slot, largest first. The near ring stays empty until he or the AI puts something there on purpose.
 *  Things that already have a ring and slot never move. Returns the same doc (mutated). */
export function pin<D extends { nodes: PinNode[] }>(doc: D): D {
  const taken: Record<Ring, Set<number>> = { near: new Set(), middle: new Set(), far: new Set() };
  for (const n of doc.nodes) if (n.x3d?.ring && Number.isInteger(n.x3d.slot)) taken[n.x3d.ring].add(n.x3d.slot!);
  const loose = doc.nodes.filter((n) => n.type !== "group" && !(n.x3d?.ring && Number.isInteger(n.x3d.slot)))
    .map((n, i) => ({ n, i })).sort((a, b) => b.n.width * b.n.height - a.n.width * a.n.height || a.i - b.i).map((x) => x.n);
  for (const n of loose) {
    const ring: Ring = n.x3d?.ring ?? "far";
    const slot = freeSlot(taken[ring], ring === "near" ? RINGS.near.cap : Infinity);
    if (slot === null) continue;
    taken[ring].add(slot);
    n.x3d = { kind: n.x3d?.kind ?? kindOfType(n), ...(n.x3d ?? {}), ring, slot };
  }
  return doc;
}
const kindOfType = (n: PinNode & { file?: string }) => (n.type === "file" ? (/\.(glb|gltf)$/i.test(n.file ?? "") ? "model" : /\.(png|jpe?g|webp|gif|svg)$/i.test(n.file ?? "") ? "image" : "file") : n.type);
export function freeSlot(taken: Set<number>, cap = Infinity, prefer?: number): number | null {
  if (prefer !== undefined) for (let d = 1; d < 40; d++) for (const s of [prefer + d, prefer - d]) if (s >= 0 && s < cap && !taken.has(s)) return s;
  for (let s = 0; s < cap; s++) if (!taken.has(s)) return s;
  return null;
}

/** The free slot nearest on the floor to slot `by` (plus 1 unit per lap apart, so beside beats behind). Null when none is free below cap. */
export function besideSlot(ring: Ring, taken: Set<number>, by: number, cap: number): number | null {
  const at = ringSlot(ring, by); let best: number | null = null, bd = Infinity;
  for (let s = 0; s < cap; s++) if (!taken.has(s)) { const p = ringSlot(ring, s), d = Math.hypot(p.x - at.x, p.z - at.z) + Math.abs(p.lap - at.lap); if (d < bd) { bd = d; best = s; } }
  return best;
}

/** A line between two things, kept low: down from each thing to the floor, in to FLOOR_R (in front of the stage), then along the
 *  floor arc between their angles, never through the air across the view. Points are relative to the seat. */
export const FLOOR_R = 20, FLOOR_Y = 0.15;
export function linkPath(a: { ring: Ring; slot: number }, b: { ring: Ring; slot: number }, n = 32): { x: number; y: number; z: number }[] {
  const pa = ringSlot(a.ring, a.slot), pb = ringSlot(b.ring, b.slot);
  const ra = Math.hypot(pa.x, pa.z), rb = Math.hypot(pb.x, pb.z), rf = Math.min(ra, rb, FLOOR_R);
  const at = (g: number, r: number, y: number) => ({ x: Math.sin(g) * r, y, z: -Math.cos(g) * r });
  const pts = [at(pa.angle, ra, pa.y - pa.size / 2), at(pa.angle, ra, FLOOR_Y), at(pa.angle, rf, FLOOR_Y)];
  for (let i = 1; i < n; i++) pts.push(at(pa.angle + ((pb.angle - pa.angle) * i) / n, rf, FLOOR_Y));
  pts.push(at(pb.angle, rf, FLOOR_Y), at(pb.angle, rb, FLOOR_Y), at(pb.angle, rb, pb.y - pb.size / 2));
  return pts;
}
