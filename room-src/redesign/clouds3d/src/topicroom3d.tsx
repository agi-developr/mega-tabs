// how a topic's room (x-aidoor.topic) is drawn where it differs from the user's other rooms: the light on its models, the names in front of them, and its lines, each
// one stroke through the air with an arrowhead at its end and its short label over its middle. The routes come from the door (aidoor/topiclayout.ts).
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { Line } from "@react-three/drei";
import { INK } from "./formdraw";
import { MODEL_LIFT, MODEL_SIDE, NAME_H, NAME_Y } from "./modelfit";
import { HEAD_LONG, HEAD_WIDE, LINE_PX, RAISED_BIG, cutEnd, labelSpot, nameBig, nameSpot, plainEnds, reachOf, worldAt, type P3 } from "./topicline";
import { LIGHTS, lift, type Part } from "./topiclight";
import { keep } from "./wake";

export type TopicRoute = { id: string; pts: P3[]; label?: string; flow?: boolean };
type Plate = { t: THREE.Texture; w: number; h: number };
const NO_HIT = () => null;
/** flow (optional, x3d.flow): a few ink dots glide along the line toward its arrow, so the connection reads as a thing happening and its way is plain. Calm:
 *  FLOW_N dots, FLOW_SPEED of the line a second, each fading in at the start and out before the arrow so the loop has no jump. A line with no flow draws none. */
const FLOW_N = 3, FLOW_SPEED = 0.17;

export function TopicLights() {
  return <><directionalLight position={LIGHTS.key.at} intensity={LIGHTS.key.intensity} /><hemisphereLight args={[LIGHTS.sky.up, LIGHTS.sky.down, LIGHTS.sky.intensity]} /></>;
}
/** Lights a loaded model for a topic's room: no part is metal, none is a mirror, and one that is dark all over is lifted. `o` holds its own copies of its materials. */
export function litForTopic(o: THREE.Object3D): void {
  o.updateMatrixWorld(true); const parts: Part[] = [], mats: THREE.MeshStandardMaterial[] = [], a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  o.traverse((x) => { const m = x as THREE.Mesh; if (!m.isMesh || Array.isArray(m.material)) return; const mat = m.material as THREE.MeshStandardMaterial, pos = m.geometry.getAttribute("position"), ix = m.geometry.index; if (!mat.color || !pos) return;
    let area = 0; const n = ix ? ix.count : pos.count, at = (i: number, v: THREE.Vector3) => v.fromBufferAttribute(pos as THREE.BufferAttribute, ix ? ix.getX(i) : i).applyMatrix4(m.matrixWorld);
    for (let i = 0; i + 2 < n; i += 3) { at(i, a); at(i + 1, b).sub(a); at(i + 2, c).sub(a); area += b.cross(c).length() / 2; }
    parts.push({ color: [mat.color.r, mat.color.g, mat.color.b], area }); mats.push(mat); });
  const k = lift(parts);
  for (const mat of mats) { mat.color.multiplyScalar(k); if (mat.metalness !== undefined) { mat.metalness = 0; mat.roughness = Math.max(mat.roughness, 0.55); } }
}

/** A model's name stands in front of it, under its lowest edge, wherever the user looks from. `g`: the name's group, with userData.reach = the model's width, depth and turn. */
const AT = new THREE.Vector3();
export function standName(g: THREE.Object3D, cam: THREE.Camera, face: { yaw: number; pitch: number }): void {
  const { w, d, yaw, up, along, move = [0, 0] } = g.userData.reach as { w: number; d: number; yaw: number; up: number; along: number; move?: [number, number] }; if (!g.parent) return;
  g.parent.getWorldPosition(AT); const dx = AT.x - cam.position.x, dz = AT.z - cam.position.z, depth = -dx * Math.sin(face.yaw) - dz * Math.cos(face.yaw), s = nameSpot(depth, reachOf(w, d, yaw, face.yaw), MODEL_LIFT + up, NAME_Y + up, nameBig(-AT.z, NAME_H) * (up ? RAISED_BIG : 1), up ? cam.position.y : undefined), side = (along - 0.5) * w * (1 - s.k);
  g.position.set(-dx * s.k + Math.cos(yaw) * side + move[0] * (1 - s.k), s.y + move[1] * (1 - s.k), -dz * s.k - Math.sin(yaw) * side); g.rotation.set(face.pitch, face.yaw, 0, "YXZ"); g.scale.setScalar(s.size); g.updateMatrixWorld(true);
}

/** The door's route while both things stand where it was laid; else a straight one between them, clear of both. long: a thing's longest side when it is larger than a plain model's (a fan's row), so its line may end that much further from its middle. */
export function routeOf(path: number[][] | undefined, a: { at: [number, number]; y: number; long?: number }, b: { at: [number, number]; y: number; long?: number }): P3[] {
  const by = (p: number[], t: { at: [number, number]; long?: number }) => Math.hypot(p[0] - t.at[0], p[2] - t.at[1]) < Math.max(MODEL_SIDE, t.long ?? 0) * 0.75;
  if (Array.isArray(path) && path.length > 2 && path.every((p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite)) && by(path[0], a) && by(path[path.length - 1], b)) return path as P3[];
  const A: P3 = [a.at[0], a.y, a.at[1]], B: P3 = [b.at[0], b.y, b.at[1]], l = Math.hypot(B[0] - A[0], B[2] - A[2]), off = l > MODEL_SIDE * 1.3 ? (MODEL_SIDE * 0.55) / l : 0;
  return Array.from({ length: 9 }, (_, i): P3 => { const s = off + (i / 8) * (1 - 2 * off); return [0, 1, 2].map((k) => A[k] + (B[k] - A[k]) * s) as P3; });
}
const UP = new THREE.Vector3(0, 1, 0);
/** How a line stands at a stop that frames its line (x3d.frame): `with` the user at full strength, or `away` with the thing it reaches; `none` at any other stop. Undefined at the whole room, where the last one is kept while everything comes back, so nothing blinks. Read by the fade pass (bubble.tsx). */
export type LineFrame = "with" | "away" | "none";
export function TopicLine({ line, plate, live = false, frame }: { line: TopicRoute; plate: Plate | null; live?: boolean; frame?: LineFrame }) {
  const kept = useRef<LineFrame>("none"); if (frame) kept.current = frame;
  const g = useMemo(() => { const tip = line.pts[line.pts.length - 1], long = worldAt(HEAD_LONG, -tip[2]), wide = worldAt(HEAD_WIDE, -tip[2]), body = cutEnd(plainEnds(line.pts), long), from = body[body.length - 1];
    const dir = new THREE.Vector3(...tip).sub(new THREE.Vector3(...from)).normalize(), mid = new THREE.Vector3(...tip).addScaledVector(dir, -long / 2);
    return { body, long, wide, mid, turn: new THREE.Quaternion().setFromUnitVectors(UP, dir), spot: labelSpot(line.pts, line.label ?? "") }; }, [line.pts, line.label]);
  // flow: the line sampled by distance so dots glide at an even pace whatever its shape; `at(s)` is the point s world units along it, `r` a dot's radius (about 9 px from the seat).
  const flow = useMemo(() => { if (!line.flow) return null; const pts = line.pts.map((p) => new THREE.Vector3(...p)); if (pts.length < 2) return null;
    const acc = [0]; for (let i = 1; i < pts.length; i++) acc.push(acc[i - 1] + pts[i].distanceTo(pts[i - 1])); const total = acc[acc.length - 1]; if (!(total > 0)) return null;
    const at = (s: number) => { s = Math.max(0, Math.min(total, s)); let i = 1; while (i < acc.length - 1 && acc[i] < s) i++; const t = (s - acc[i - 1]) / Math.max(1e-6, acc[i] - acc[i - 1]); return pts[i - 1].clone().lerp(pts[i], t); };
    const mid = pts[Math.floor(pts.length / 2)]; return { total, at, r: worldAt(9 / 992, -mid.z) / 2 }; }, [line.pts, line.flow]);
  const dots = useRef<THREE.Group>(null);
  // The dots glide only while this line's stop is in focus (live): at the whole-room view every line rests, so the room costs nothing.
  useFrame((state) => { if (!flow || !dots.current) return;
    if (!live) { for (const c of dots.current.children) ((c as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 0; return; }
    const now = state.clock.elapsedTime, span = flow.total * 0.9;   // dots stop short of the arrow
    dots.current.children.forEach((c, i) => { const ph = (now * FLOW_SPEED + i / FLOW_N) % 1, m = c as THREE.Mesh; c.position.copy(flow.at(span * ph + flow.total * 0.05)); (m.material as THREE.MeshBasicMaterial).opacity = 0.55 * Math.sin(ph * Math.PI); });
    keep(); });
  return (
    <group userData={{ topicLine: line.id, lineFrame: kept.current }}>
      <Line points={g.body} color={INK} lineWidth={LINE_PX} />
      <mesh position={g.mid} quaternion={g.turn} raycast={NO_HIT}><coneGeometry args={[g.wide / 2, g.long, 20]} /><meshBasicMaterial color={INK} toneMapped={false} fog={false} /></mesh>
      {flow && <group ref={dots}>{Array.from({ length: FLOW_N }).map((_, i) => (
        <mesh key={i} raycast={NO_HIT}><sphereGeometry args={[flow.r, 12, 10]} /><meshBasicMaterial color={INK} transparent opacity={0} toneMapped={false} fog={false} /></mesh>))}</group>}
      {plate && <mesh position={g.spot.at} raycast={NO_HIT} userData={{ lineLabel: line.label }} onBeforeRender={function (this: THREE.Mesh, _r, _s, cam) { this.quaternion.copy(cam.quaternion); this.updateMatrixWorld(true); }}>
        <planeGeometry args={[(plate.w * g.spot.h) / plate.h, g.spot.h]} /><meshBasicMaterial map={plate.t} alphaTest={0.5} toneMapped={false} fog={false} /></mesh>}
    </group>
  );
}

/** Probe truth: for every name and line, how much of it the user sees from where the user is (rays from the user's eye against the things as drawn), and where it is on screen, px. */
export function topicSeen(scene: THREE.Object3D, cam: THREE.Camera, el: HTMLElement, lines: TopicRoute[]) {
  const r = el.getBoundingClientRect(), solid: THREE.Mesh[] = [], names: THREE.Mesh[] = [], labels = new Map<string, THREE.Mesh>(), ray = new THREE.Raycaster(), v = new THREE.Vector3();
  scene.updateMatrixWorld(true);
  scene.traverse((o) => { const m = o as THREE.Mesh; if (!m.isMesh) return; if (m.userData.lineLabel) labels.set(String(m.parent?.userData.topicLine), m); if (m.userData.modelName && m.visible) names.push(m);
    let t: THREE.Object3D | null = m; while (t && !t.userData.thing) t = t.parent; const mat = m.material as THREE.Material; if ((t || m.userData.scenery) && m.visible && !(mat.transparent && mat.opacity === 0)) solid.push(m); });
  const px = (p: THREE.Vector3) => { const q = p.clone().project(cam); return [r.left + ((q.x + 1) / 2) * r.width, r.top + ((1 - q.y) / 2) * r.height]; };
  const free = (p: THREE.Vector3, own?: THREE.Object3D) => { const d = p.distanceTo(cam.position), q = p.clone().project(cam); if (q.z >= 1 || Math.abs(q.x) > 1 || Math.abs(q.y) > 1) return false;
    ray.set(cam.position, v.copy(p).sub(cam.position).normalize()); ray.far = d - 0.02; return !ray.intersectObjects(own ? solid.filter((m) => m !== own) : solid, false).length; };
  const plate = (m: THREE.Mesh) => { const { width: w, height: h } = (m.geometry as THREE.PlaneGeometry).parameters, at = (x: number, y: number) => m.localToWorld(new THREE.Vector3((x * w) / 2, (y * h) / 2, 0)), pts = [-0.95, -0.5, 0, 0.5, 0.95].flatMap((x) => [-0.9, 0, 0.9].map((y) => at(x, y))), c = [px(at(-1, 1)), px(at(1, -1))];
    return { box: [c[0][0], c[0][1], c[1][0], c[1][1]].map(Math.round), seen: pts.filter((p) => free(p, m)).length / pts.length, letters: Math.round(((c[1][1] - c[0][1]) * 640) / 112) / 10 }; };   // letters: 64 px of the plate's 112
  /** A thing's own box on screen, its name left out. */
  const bare = (t: THREE.Object3D | null) => { const b = [Infinity, Infinity, -Infinity, -Infinity]; for (const m of solid) { let u: THREE.Object3D | null = m; while (u && u !== t) u = u.parent; const pos = m.geometry.getAttribute("position"); if (!u || m.userData.modelName || !pos) continue;
    for (let i = 0; i < pos.count; i++) { const [x, y] = px(v.fromBufferAttribute(pos as THREE.BufferAttribute, i).applyMatrix4(m.matrixWorld)); b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); } } return b.map(Math.round); };
  return { names: names.map((m) => { let t: THREE.Object3D | null = m; while (t && !t.userData.thing) t = t.parent; return { bare: bare(t), id: t?.userData.thing as string, text: String(m.userData.modelName), yaw: (m.parent?.userData.reach as { yaw: number } | undefined)?.yaw, ...plate(m) }; }),
    lines: lines.map((l) => { const ps = l.pts.map((p) => new THREE.Vector3(...p)), m = labels.get(l.id); return { id: l.id, pts: ps.map((p) => px(p).map(Math.round)), seen: ps.filter((p) => free(p)).length / ps.length, width: LINE_PX, label: m ? { text: String(m.userData.lineLabel), ...plate(m) } : null }; }) };
}
