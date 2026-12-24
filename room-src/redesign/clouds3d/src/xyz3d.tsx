// an X-Y-Z axis drawing (formdraw.ts kind "xyz") as a real 3D object in the room: three solid axes with heads, a floor grid
// and two faint back walls, each point a ball on a dashed stem standing on the floor, labels that always face the user. It fills the
// same w × h box the flat tile would, so the room's placement and framing rules hold; the flat view (drawForm) stays the export.
import { useMemo } from "react";
import * as THREE from "three";
import { Billboard, Line } from "@react-three/drei";
import { INK, MUTED, ACCENT, PAPER, type Spec } from "./formdraw";

type XyzSpec = Extract<Spec, { kind: "xyz" }>;
const GRID = "#d9d0c0";   // grid lines a step darker than the paper tint, so they read on the paper floor
const FONT = "-apple-system, 'Helvetica Neue', Helvetica, Arial, sans-serif";
const labels = new Map<string, { t: THREE.CanvasTexture; aspect: number }>();
let ruler: CanvasRenderingContext2D | null = null;
/** The aspect (width / height) labelTex would give a text, measured on one shared canvas without making a texture. */
export function labelAspect(text: string, bold: boolean): number {
  const g = ruler ??= document.createElement("canvas").getContext("2d")!; g.font = `${bold ? 600 : 500} 96px ${FONT}`; return (Math.ceil(g.measureText(text).width) + 24) / Math.round(96 * 1.3);
}
/** A label texture (cached by words and look): canvas text measured, so the plane keeps the words' own shape. */
export function labelTex(text: string, color: string, bold: boolean): { t: THREE.CanvasTexture; aspect: number } {
  const key = `${text}\0${color}\0${bold}`, hit = labels.get(key); if (hit) return hit;
  const px = 96, c = document.createElement("canvas"), g = c.getContext("2d")!, font = `${bold ? 600 : 500} ${px}px ${FONT}`;
  g.font = font; const w = Math.ceil(g.measureText(text).width) + 24;
  c.width = w; c.height = Math.round(px * 1.3);
  g.font = font; g.fillStyle = color; g.textBaseline = "middle"; g.fillText(text, 12, c.height / 2);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  const l = { t, aspect: c.width / c.height }; labels.set(key, l); return l;
}
/** Words standing in space and turned to face the camera; anchor "left" puts their start at the point, "center" their middle. */
export function Label({ text, at, h, color = INK, bold = true, anchor = "left", off = [0, 0], rot = 0, tag }: { text: string; at: [number, number, number]; h: number; color?: string; bold?: boolean; anchor?: Anchor; off?: [number, number]; rot?: number; tag?: Record<string, unknown> }) {   // tag (rest): userData for the word's mesh, so the first-click card can find it
  const { t, aspect } = labelTex(text, color, bold), w = h * aspect;
  return (
    <Billboard position={at}>
      <group rotation={[0, 0, rot]}>{/* rot: the words turned in the view, about the point they stand at; 0 is as before */}
        <mesh position={[off[0] + (anchor === "left" ? w / 2 : anchor === "right" ? -w / 2 : 0), off[1], 0]} renderOrder={3} userData={tag}>
          <planeGeometry args={[w, h]} />
          <meshBasicMaterial map={t} transparent toneMapped={false} depthWrite={false} />
        </mesh>
      </group>
    </Billboard>
  );
}
type Anchor = "left" | "right" | "center";
const PITCH = 0.18, YAW = -0.62;   // the default 3/4 view: origin the far corner, all three axes opening toward the user
/** The view as the user sees it, without perspective: a point of the cube turned by the object's rotation (three.js Euler XYZ: yaw, then pitch). */
export const project = (v: [number, number, number], yaw: number, pitch = PITCH): [number, number] => {
  const x = v[0] * Math.cos(yaw) + v[2] * Math.sin(yaw), z = -v[0] * Math.sin(yaw) + v[2] * Math.cos(yaw);
  return [x, v[1] * Math.cos(pitch) - z * Math.sin(pitch)];
};
export type XyzLayout = { yaw: number; labels: { anchor: Anchor; off: [number, number] }[] };
/** Where the object turns and where each point's label stands, so no two balls, labels, axis names or axes land on each other in the user's view.
 *  Each label takes the first free spot round its ball (right, left, above, below, the diagonals, then the same a step further out), the
 *  spot search the flat view uses; the turn is the one nearest the default whose balls stand apart and whose labels all find a spot. widthOf(text) gives a
 *  label's width for a height of 1. */
export function xyzLayout(spec: XyzSpec, S: number, lh: number, widthOf: (text: string) => number): XyzLayout {
  const pts = (spec.pts ?? []).map((q) => [q.x * S, q.y * S, q.z * S] as [number, number, number]), ball = S * 0.04, need = ball * 3.2;
  const minGap = (yaw: number) => { let m = Infinity; const pp = pts.map((v) => project(v, yaw)); for (let i = 0; i < pp.length; i++) for (let j = i + 1; j < pp.length; j++) m = Math.min(m, Math.hypot(pp[i][0] - pp[j][0], pp[i][1] - pp[j][1])); return m; };
  const yaws = Array.from({ length: 17 }, (_, i) => -0.35 - i * 0.05).sort((a, b) => Math.abs(a - YAW) - Math.abs(b - YAW));
  type Box = [number, number, number, number];
  const boxOf = (c: [number, number], off: [number, number], anchor: Anchor, w: number, h: number): Box => { const l = c[0] + off[0] - (anchor === "left" ? 0 : anchor === "right" ? w : w / 2); return [l, c[1] + off[1] - h / 2, l + w, c[1] + off[1] + h / 2]; };
  const m = S * 0.025, lh9 = lh * 0.9, g = ball + m + S * 0.012;   // m: room for the perspective this flat projection leaves out
  // one turn's labels, and how many of them found no free spot
  const place = (yaw: number) => {
    const at = (v: [number, number, number]) => project(v, yaw);
    const taken: Box[] = pts.map((v) => { const [x, y] = at(v); return [x - ball - m, y - ball - m, x + ball + m, y + ball + m]; });
    taken.push(boxOf(at([S * 1.1, -lh * 0.9, 0]), [0, 0], "center", widthOf(spec.x) * lh, lh), boxOf(at([lh * 0.4, S * 1.24, 0]), [0, 0], "left", widthOf(spec.y) * lh, lh), boxOf(at([0, -lh * 0.9, S * 1.18]), [0, 0], "center", widthOf(spec.z) * lh, lh));
    for (const d of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) for (let k = 0.04; k <= 1.12; k += 0.04) { const [x, y] = at([d[0] * S * k, d[1] * S * k, d[2] * S * k]); taken.push([x - m, y - m, x + m, y + m]); }
    for (const v of pts) for (let k = 0; k <= 1; k += 0.1) { const [x, y] = at([v[0], v[1] * k, v[2]]); taken.push([x - m / 2, y - m / 2, x + m / 2, y + m / 2]); }   // the stems
    const hit = (bx: Box) => taken.some((o) => bx[0] < o[2] && bx[2] > o[0] && bx[1] < o[3] && bx[3] > o[1]);
    let misses = 0;
    const labels = pts.map((v, i) => {
      const c = at(v), w = widthOf(spec.pts![i].l) * lh9, spots: { anchor: Anchor; off: [number, number] }[] = [];
      for (const k of [1, 1.8]) spots.push({ anchor: "left", off: [g * k, ball * 0.6] }, { anchor: "right", off: [-g * k, ball * 0.6] }, { anchor: "center", off: [0, g * k + lh9 * 0.5] }, { anchor: "center", off: [0, -g * k - lh9 * 0.5] },
        { anchor: "left", off: [g * 0.8 * k, g * k + lh9 * 0.4] }, { anchor: "right", off: [-g * 0.8 * k, g * k + lh9 * 0.4] }, { anchor: "left", off: [g * 0.8 * k, -g * k - lh9 * 0.4] }, { anchor: "right", off: [-g * 0.8 * k, -g * k - lh9 * 0.4] });
      let sp = spots.find((s) => !hit(boxOf(c, s.off, s.anchor, w, lh9)));
      if (!sp) { misses++; sp = spots[0]; }
      taken.push(boxOf(c, sp.off, sp.anchor, w, lh9)); return sp;
    });
    return { yaw, labels, misses };
  };
  // the turn: nearest the default among those whose balls stand apart and whose labels all find a free spot; else the fewest misses
  const apart = yaws.filter((y) => minGap(y) >= need), tries = (apart.length ? apart : [yaws.reduce((x, y) => (minGap(y) > minGap(x) + 1e-9 ? y : x))]).map(place);
  const { yaw, labels } = tries.find((r) => r.misses === 0) ?? tries.reduce((x, y) => (y.misses < x.misses ? y : x));
  return { yaw, labels };
}
/** One solid axis from the origin along `dir`, with a cone head. */
function Axis({ dir, len, r }: { dir: [number, number, number]; len: number; r: number }) {
  const q = useMemo(() => new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...dir)), [dir[0], dir[1], dir[2]]);
  return (
    <group quaternion={q}>
      <mesh position={[0, len / 2, 0]} castShadow><cylinderGeometry args={[r, r, len, 16]} /><meshStandardMaterial color={INK} roughness={0.6} /></mesh>
      <mesh position={[0, len + r * 3, 0]} castShadow><coneGeometry args={[r * 3, r * 7, 20]} /><meshStandardMaterial color={INK} roughness={0.6} /></mesh>
    </group>
  );
}

/** The xyz spec as an object fitting a w × h box centred on the origin (the tile's place). */
export function Xyz3D({ spec, w, h }: { spec: XyzSpec; w: number; h: number }) {
  const S = Math.min(w, h) * 0.5, r = S * 0.014, lh = S * 0.085;   // the cube's edge, an axis's radius, the label height
  const grid = useMemo(() => {
    const floor: [number, number, number][][] = [], walls: [number, number, number][][] = [];
    for (const t of [0.25, 0.5, 0.75, 1]) {
      floor.push([[t * S, 0, 0], [t * S, 0, S]], [[0, 0, t * S], [S, 0, t * S]]);
      // the two walls through the origin (x = 0 and z = 0): the origin is the far corner, so they stand behind the points
      walls.push([[0, t * S, 0], [0, t * S, S]], [[0, 0, t * S], [0, S, t * S]], [[0, t * S, 0], [S, t * S, 0]], [[t * S, 0, 0], [t * S, S, 0]]);
    }
    return { floor, walls };
  }, [S]);
  const lay = useMemo(() => xyzLayout(spec, S, lh, (s) => labelTex(s, INK, true).aspect), [spec, S, lh]);
  return (
    // a 3/4 view turned so all three axes open toward the user (xyzLayout picks the turn), the cube centred in the tile's box
    <group rotation={[PITCH, lay.yaw, 0]} userData={{ xyz: spec.id, yaw: lay.yaw }}>
      <group position={[-S / 2, -S * 0.4, -S / 2]}>{/* a little above centre: the floor's near corner comes toward the user and down */}
        <mesh position={[S / 2, -r * 2, S / 2]} receiveShadow><boxGeometry args={[S * 1.06, r * 2, S * 1.06]} /><meshBasicMaterial color={PAPER} toneMapped={false} /></mesh>
        {grid.floor.map((pts, i) => <Line key={"f" + i} points={pts} color={GRID} lineWidth={1.5} />)}
        {grid.walls.map((pts, i) => <Line key={"w" + i} points={pts} color={GRID} lineWidth={1} transparent opacity={0.7} />)}
        <Axis dir={[1, 0, 0]} len={S * 1.1} r={r} /><Axis dir={[0, 1, 0]} len={S * 1.1} r={r} /><Axis dir={[0, 0, 1]} len={S * 1.1} r={r} />
        <Label text={spec.x} at={[S * 1.1, -lh * 0.9, 0]} h={lh} color={MUTED} anchor="center" />
        <Label text={spec.y} at={[lh * 0.4, S * 1.24, 0]} h={lh} color={MUTED} />
        <Label text={spec.z} at={[0, -lh * 0.9, S * 1.18]} h={lh} color={MUTED} anchor="center" />
        {(spec.pts ?? []).map((q, i) => {
          const at: [number, number, number] = [q.x * S, q.y * S, q.z * S];
          return (
            <group key={i}>
              <Line points={[[at[0], 0, at[2]], at]} color={MUTED} lineWidth={1.5} dashed dashSize={S * 0.03} gapSize={S * 0.025} />
              <mesh position={[at[0], r, at[2]]} rotation={[-Math.PI / 2, 0, 0]}><circleGeometry args={[r * 2.4, 20]} /><meshBasicMaterial color={MUTED} /></mesh>
              <mesh position={at} castShadow><sphereGeometry args={[S * 0.04, 24, 16]} /><meshStandardMaterial color={ACCENT} roughness={0.45} /></mesh>
              <Label text={q.l} at={at} h={lh * 0.9} anchor={lay.labels[i].anchor} off={lay.labels[i].off} />
            </group>
          );
        })}
      </group>
    </group>
  );
}
