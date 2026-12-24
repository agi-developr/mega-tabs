// a thinking form standing in the bubble as a volumetric object, drawn from the parts src/formvol.ts lays out of its spec.
// It stands outside the tile's turning face (as the volumetric table does), turned toward the seat and a little aside, so walking round it shows
// its sides and its parts move against each other. Sized from the seat: one layout unit is one px at its distance in a 1080-tall view (seatUnit),
// so its words read at 26 px or more from the seat. Nothing in it moves at rest: no frame loop, no animation; words that stand in space turn to
// face the user only when a frame is drawn anyway. Flag forms-vol (page address flags=forms-vol, or data-forms-vol="on" on the host page); off, every
// drawing keeps its flat tile and none of this runs.
import { useMemo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { meshBoxes as pbMeshBoxes, renderables as pbRenderables } from "./probebox";
import * as THREE from "three";
import { Billboard, RoundedBox } from "@react-three/drei";
import { useThree, type ThreeEvent } from "@react-three/fiber";
import { labelTex } from "./xyz3d";
import { volForm, seatUnit, VOL_KINDS, TURN, type Part, type V3, type VolForm, type Label } from "./formvol";
import { type Spec } from "./formdraw";
import { insideVol, hoverView, fitScale, BACK_ID, dimWord, SYS_LIFT } from "./systemvol";
import { sysFitView, standOf, drawnParts } from "./sysfit";

export const formVolOn = () => typeof location !== "undefined" && (/(^|,)forms-vol(,|$)/.test(new URLSearchParams(location.search).get("flags") ?? "") || document.documentElement.dataset.formsVol === "on");
/** True when this drawing stands as a volumetric object (flag on and its kind has a builder). */
export const standsVol = (spec?: Spec | null): spec is Spec => !!spec && !!VOL_KINDS[spec.kind] && (spec.kind === "system" || spec.kind === "table" ? systemVolOn() : formVolOn());
/** Volumetric engine: flag system-vol (flags=system-vol, or data-system-vol="on"); off, a system drawing keeps its flat tile. */
export const systemVolOn = () => typeof location !== "undefined" && (/(^|,)system-vol(,|$)/.test(new URLSearchParams(location.search).get("flags") ?? "") || document.documentElement.dataset.systemVol === "on");
/** Which part of a system drawing the user is inside, per thing id (absent: the whole system). A click on a part goes in, a click on Back comes out. */
export const SYS_IN = new Map<string, string>();
export function sysGo(thing: string, part: string | null) {
  if (part) SYS_IN.set(thing, part); else SYS_IN.delete(thing);
  window.dispatchEvent(new CustomEvent("sysvol", { detail: { thing, part } }));
}
const EYE: V3 = [0, 5, 0];   // the seat (bubble.tsx camera start)

/** Where a form at floor point `at` and height y stands: its seat unit and its turn (the object's +z toward the seat, then TURN aside). */
export const volPose = (at: [number, number], y: number, kind?: string) => ({ u: seatUnit(Math.hypot(at[0] - EYE[0], y - EYE[1], at[1] - EYE[2])), yaw: Math.atan2(EYE[0] - at[0], EYE[2] - at[1]) + (kind === "system" || kind === "table" ? 0 : TURN) });   // a system faces the seat square: turned, its near side grew 1.6x off the screen

// every mesh has its own material: the room fades a thing by the opacity of its materials (bubble.tsx focus and edge fade), so none is shared between things
// a system lifts its plates and pills by SYS_LIFT of their own colour (emissive), so they come out cream under the room light and not grey, and its words keep their contrast
const Solid = ({ c, lift = 0 }: { c: string; lift?: number }) => <meshStandardMaterial color={c} roughness={0.82} metalness={0} {...(lift ? { emissive: c, emissiveIntensity: lift } : {})} />;
// a part the user is not pointing at (nor linked to the one the user is) dims toward the cloud's white by colour, never by opacity: the room's focus and edge
// fade own every material's opacity (bubble.tsx), and a dim by opacity would be overwritten on its next frame
const CLOUD = new THREE.Color("#fdfcfa"), DIMS = new Map<string, string>();
const dimmed = (c: string) => { let d = DIMS.get(c); if (!d) { d = "#" + new THREE.Color(c).lerp(CLOUD, 0.72).getHexString(); DIMS.set(c, d); } return d; };

function Words({ l, dim = false }: { l: Label; dim?: boolean }) {
  const { t, aspect } = labelTex(l.text, dim ? dimWord(l.color) : l.color, l.bold ?? false), h = l.px * 1.3, w = h * aspect, a = l.anchor ?? "center";
  const dx = a === "left" ? w / 2 - h * 0.1 : a === "right" ? -w / 2 + h * 0.1 : 0;   // labelTex pads each side by about a tenth of its height
  const mesh = <mesh position={[dx, 0, 0]} renderOrder={4} userData={{ volLabel: l.text, px: l.px }}><planeGeometry args={[w, h]} /><meshBasicMaterial map={t} transparent toneMapped={false} depthWrite={false} /></mesh>;
  return l.printed ? <group position={l.c}>{mesh}</group> : <Billboard position={l.c}>{mesh}</Billboard>;
}
function Tube({ p }: { p: Extract<Part, { t: "tube" }> }) {   // a system link carries userData.link (the probe counts the links drawn)
  const g = useMemo(() => { const v = p.pts.map((q) => new THREE.Vector3(...q)), c = v.length === 2 ? new THREE.LineCurve3(v[0], v[1]) : new THREE.CatmullRomCurve3(v);
    return new THREE.TubeGeometry(c, Math.max(8, v.length * 3), p.r, 10, false); }, [p]);
  const head = useMemo(() => { if (!p.head) return null; const a = new THREE.Vector3(...p.pts[p.pts.length - 2]), b = new THREE.Vector3(...p.pts[p.pts.length - 1]), dir = b.clone().sub(a).normalize();
    return { at: b.clone().add(dir.clone().multiplyScalar(p.r * 3)).toArray() as V3, q: new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir) }; }, [p]);
  return (<>
    <mesh geometry={g} userData={p.of ? { link: p.of.join(">") } : undefined}><Solid c={p.color} /></mesh>
    {head && <mesh position={head.at} quaternion={head.q}><coneGeometry args={[p.r * 3, p.r * 7, 16]} /><Solid c={p.color} /></mesh>}
  </>);
}
const HALF_X: [number, number, number] = [Math.PI / 2, 0, 0];
const turnOf = (p: Part): V3 | undefined => (p.t === "pill" || p.t === "label" || p.t === "tube" ? p.turn : undefined);
function Piece({ p, dim = false, lift = 0 }: { p: Part; dim?: boolean; lift?: number }) {
  const col = (c: string) => (dim ? dimmed(c) : c);
  switch (p.t) {
    case "box": return <mesh position={p.c}><boxGeometry args={p.s} /><Solid c={p.color} lift={lift} /></mesh>;
    case "pill": { const r = Math.min(p.h, p.d) / 2 - 0.5;
      return (<group position={p.c} userData={{ volPill: true, ...(p.sys || p.part ? { sysPart: p.sys, sysHot: p.part } : {}) }}>
        <RoundedBox args={[p.w, p.h, p.d]} radius={r} smoothness={3}><Solid c={col(p.color)} lift={lift} /></RoundedBox>
        {p.rim && <RoundedBox args={[p.w + 6, p.h + 6, p.d * 0.7]} radius={r + 1} smoothness={3}><Solid c={col(p.rim)} /></RoundedBox>}
      </group>); }
    case "coin": return (<group position={p.c} rotation={HALF_X} userData={p.sys || p.part ? { sysPart: p.sys, sysHot: p.part } : undefined}>
      <mesh><cylinderGeometry args={[p.r, p.r, p.d, 40]} /><Solid c={col(p.color)} lift={lift} /></mesh>
      {p.rim && <mesh><cylinderGeometry args={[p.r + 3, p.r + 3, p.d * 0.7, 40]} /><Solid c={col(p.rim)} /></mesh>}
    </group>);
    case "ball": return <mesh position={p.c}><sphereGeometry args={[p.r, 24, 16]} /><Solid c={p.color} /></mesh>;
    case "tube": return <Tube p={p} />;
    case "sheet": return <mesh position={p.c} rotation={[-Math.PI / 2, 0, 0]} renderOrder={2}><planeGeometry args={[p.w, p.d]} /><meshBasicMaterial color={p.color} transparent opacity={p.opacity} side={THREE.DoubleSide} depthWrite={false} toneMapped={false} /></mesh>;
    case "label": return <Words l={p} dim={dim} />;
  }
}

// ---------------------------------------------------------------- probe surface (test and shot pages only): each form's words as seen now
const PROBE = typeof location !== "undefined" && /[?&](test|shot)(=|&|$)/.test(location.search);
let SEEN: { camera: THREE.Camera; scene: THREE.Scene; size: { width: number; height: number } } | null = null;
if (PROBE) (window as unknown as { __formVol: () => object[] }).__formVol = () => {
  if (!SEEN) return []; const { camera, scene, size } = SEEN, out: object[] = [], v = new THREE.Vector3();
  const scr = (o: THREE.Object3D, x: number, y: number) => { v.set(x, y, 0).applyMatrix4(o.matrixWorld).project(camera); return [((v.x + 1) / 2) * size.width, ((1 - v.y) / 2) * size.height, v.z < 1 ? 1 : 0]; };
  scene.traverse((g) => { if (!g.userData.formVol) return; g.updateMatrixWorld(true); const words: { text: string; px: number; front: boolean; x: number; y: number; box: number[] }[] = []; let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    g.traverse((m) => { if (!m.userData.volLabel) return; const p = (m as THREE.Mesh).geometry as THREE.PlaneGeometry, h = p.parameters.height, w = p.parameters.width;
      const top = scr(m, 0, h / 2), bot = scr(m, 0, -h / 2), front = !!(top[2] && bot[2]); let x0w = 1e9, y0w = 1e9, x1w = -1e9, y1w = -1e9;
      for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { const c = scr(m, (sx * w) / 2, (sy * h) / 2); x0w = Math.min(x0w, c[0]); x1w = Math.max(x1w, c[0]); y0w = Math.min(y0w, c[1]); y1w = Math.max(y1w, c[1]); x0 = Math.min(x0, c[0]); x1 = Math.max(x1, c[0]); y0 = Math.min(y0, c[1]); y1 = Math.max(y1, c[1]); }
      const mid = scr(m, 0, 0); words.push({ box: [x0w, y0w, x1w, y1w].map(Math.round), text: m.userData.volLabel, px: Math.round((Math.hypot(top[0] - bot[0], top[1] - bot[1]) / 1.3) * 10) / 10, front, x: Math.round(mid[0]), y: Math.round(mid[1]) }); });
    const box = new THREE.Box3().setFromObject(g), sz = box.getSize(new THREE.Vector3());
    // W2 reference: the same scene's world box with the vertical part of the fit offset taken off (the offset group's y put to 0 for this one synchronous read, then restored): a vertical world offset shows as world centre y != worldNoOffY
    let worldNoOffY = (box.min.y + box.max.y) / 2; g.traverse((o) => { if (!o.userData.sysOff) return; const keep = o.position.y; o.position.y = 0; g.updateMatrixWorld(true); const b0 = new THREE.Box3().setFromObject(g); worldNoOffY = (b0.min.y + b0.max.y) / 2; o.position.y = keep; g.updateMatrixWorld(true); });
    // system kind: each clickable part's screen centre (a probe clicks it for real) and which part the user is inside ("" = the whole system)
    const sysParts: { id: string; x: number; y: number }[] = []; g.traverse((m) => { if (m.userData.sysPart) { const c = scr(m, 0, 0); sysParts.push({ id: m.userData.sysPart, x: Math.round(c[0]), y: Math.round(c[1]) }); } });
    // every part the user can point at (screen centre), the part the user points at now, how many links are drawn, the whole form's screen box,
    // how far the room's fog has whitened it (0 none, 1 gone) and the faintest material in it (the room's focus and edge fade set opacity)
    const hotParts: { id: string; x: number; y: number }[] = []; let links = 0, minOpacity = 1;
    g.traverse((m) => { if (m.userData.sysHot) { const c = scr(m, 0, 0); hotParts.push({ id: m.userData.sysHot, x: Math.round(c[0]), y: Math.round(c[1]) }); } if (m.userData.link) links++;
      const mat = (m as THREE.Mesh).material as THREE.Material | undefined; if (mat && !m.userData.volLabel && !Array.isArray(mat)) minOpacity = Math.min(minOpacity, mat.opacity); });
    // walk-fit: every pill's screen box (loop steps carry no part id)
    // (box: its screen box from the real vertices; z: the depth of its middle in clip space, to tell a tube over it from one behind it)
    const pillBoxes: { box: number[]; z: number; hot: string }[] = []; g.traverse((m) => { if (!m.userData.volPill) return; const q = [1e9, 1e9, -1e9, -1e9]; let z0 = 1e9, z1 = -1e9;
      m.traverse((o) => { const geo = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined; if (!geo || (o as THREE.Mesh).userData.volLabel) return; const pos = geo.attributes.position; if (!pos) return;
        for (let i = 0; i < pos.count; i += 3) { v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).project(camera); const sx = ((v.x + 1) / 2) * size.width, sy = ((1 - v.y) / 2) * size.height; q[0] = Math.min(q[0], sx); q[1] = Math.min(q[1], sy); q[2] = Math.max(q[2], sx); q[3] = Math.max(q[3], sy); z0 = Math.min(z0, v.z); z1 = Math.max(z1, v.z); } });
      pillBoxes.push({ box: q.map(Math.round), z: (z0 + z1) / 2, hot: m.userData.sysHot ?? "" }); });
    // every tube (a link or a loop arrow, shown or not): one screen point per ring along it with its clip depth
    const tubes: { of: string; pts: number[][] }[] = []; g.traverse((m) => { const geo = (m as THREE.Mesh).geometry as THREE.TubeGeometry | undefined; if (!geo || geo.type !== "TubeGeometry") return; const pos = geo.attributes.position, ring = (geo.parameters.radialSegments ?? 10) + 1, pts: number[][] = [];
      for (let i = 0; i < pos.count; i += ring) { v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld).project(camera); pts.push([Math.round(((v.x + 1) / 2) * size.width), Math.round(((1 - v.y) / 2) * size.height), v.z]); }
      tubes.push({ of: m.userData.link ?? "", pts }); });
    // the whole thing: every visible mesh under this root (probebox.ts), never a list of part kinds
    const meshBoxes = pbMeshBoxes(g, camera, size), renderables = pbRenderables(g);
    // the back pill's screen box (an inside keeps it whole on screen)
    let backBox: number[] | null = null; g.traverse((m) => { if (backBox || m.userData.sysPart !== BACK_ID) return; const bb = new THREE.Box3().setFromObject(m), q = [1e9, 1e9, -1e9, -1e9];
      for (let i = 0; i < 8; i++) { v.set(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z).project(camera); const sx = ((v.x + 1) / 2) * size.width, sy = ((1 - v.y) / 2) * size.height; q[0] = Math.min(q[0], sx); q[1] = Math.min(q[1], sy); q[2] = Math.max(q[2], sx); q[3] = Math.max(q[3], sy); }
      backBox = q.map(Math.round); });
    const sb = [1e9, 1e9, -1e9, -1e9]; for (let i = 0; i < 8; i++) { v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(camera);
      const sx = ((v.x + 1) / 2) * size.width, sy = ((1 - v.y) / 2) * size.height; sb[0] = Math.min(sb[0], sx); sb[1] = Math.min(sb[1], sy); sb[2] = Math.max(sb[2], sx); sb[3] = Math.max(sb[3], sy); }
    const fog = scene.fog as THREE.Fog | null, dist = camera.position.distanceTo(box.getCenter(new THREE.Vector3())), fogK = fog && "near" in fog ? Math.min(1, Math.max(0, (dist - fog.near) / (fog.far - fog.near))) : 0;
    out.push({ id: g.userData.formVol, kind: g.userData.kind, sysIn: g.userData.sysIn ?? "", sysParts, hot: g.userData.hot ?? "", hotParts, links, scrBox: sb.map(Math.round), backBox, pillBoxes, tubes, meshBoxes, renderables, fit: g.userData.fit ?? 1, fitK: g.userData.fitK ?? 1, fog: Math.round(fogK * 1000) / 1000, minOpacity: Math.round(minOpacity * 1000) / 1000, words, minPx: Math.min(...words.map((w) => w.px)), wordBox: [x0, y0, x1, y1].map(Math.round), depth: Math.round(sz.z * 100) / 100, world: box.min.toArray().concat(box.max.toArray()).map((n) => Math.round(n * 100) / 100), worldNoOffY: Math.round(worldNoOffY * 100) / 100 }); });
  return out;
};

/** The form for a drawing thing at floor point `at`, centre height y (in the thing's own group, which stands at `at`). */
export function FormVol({ spec: whole, title: wholeTitle, id, at, y }: { spec: Spec; title?: string; id: string; at: [number, number]; y: number }) {
  const [inside, setInside] = useState<string | null>(SYS_IN.get(id) ?? null);
  useEffect(() => { const on = (e: Event) => { const d = (e as CustomEvent).detail; if (d?.thing === id) setInside(d.part); }; window.addEventListener("sysvol", on); return () => window.removeEventListener("sysvol", on); }, [id]);
  // F1: an inside is laid out at its parent's footprint (insideVol: widened to the parent's shape, scaled by k to its front), so
  // it fills the view the go-in framed for the whole system
  const lay = useMemo((): { f: VolForm | null; k: number } => {
    const wf = volForm(whole, wholeTitle); if (!wf || whole.kind !== "system" || !inside) return { f: wf, k: 1 };
    const iv = insideVol(wf, whole, inside, wholeTitle ?? whole.title); return iv ? { f: iv.form, k: iv.k } : { f: wf, k: 1 };
  }, [whole.id, wholeTitle, inside]);   // eslint-disable-line
  const f = lay.f;
  // F2: links are drawn only while the pointer rests on a part (hoverView); a short dwell, so a sweep across the parts
  // does not flash every part's links on the way
  const [hot, setHot] = useState<string | null>(null), dwell = useRef(0);
  useEffect(() => () => clearTimeout(dwell.current), []);
  useEffect(() => { setHot(null); }, [inside]);
  const point = (next: string | null) => { clearTimeout(dwell.current); if (next === hot) return; if (!next) { setHot(null); return; } dwell.current = window.setTimeout(() => setHot(next), 120); };
  const view = useMemo(() => (f ? hoverView(f.parts, hot) : []), [f, hot]);
  // parts that share a turn point stand in one group that turns to face the user round it
  const turns = useMemo(() => { const m = new Map<string, [string, V3, number[]]>(); (f?.parts ?? []).forEach((p, i) => { const c = turnOf(p); if (!c) return; const k = c.join(","); if (!m.has(k)) m.set(k, [k, c, []]); m.get(k)![2].push(i); }); return [...m.values()]; }, [f]);
  const three = useThree(); if (PROBE) SEEN = { camera: three.camera, scene: three.scene, size: three.size };
  // F2: an inside is drawn at the largest size (never over its footprint) at which all of it, back pill included, stays inside the
  // window from where the user stands when the user goes in (the go-in fill pose; a click on a part never moves the user). Measured once per inside, before paint.
  const root = useRef<THREE.Group>(null), [fit, setFit] = useState(1);
  const { u, yaw } = volPose(at, y, whole.kind);
  // (scale to fit): a system is drawn K times its laid-out size, the largest K at which its whole box stands inside this window from the seat (src/sysfit.ts);
  // K is 1 on a window as wide as 16:9, so those do not move. K follows the whole system, so an inside keeps the same footprint scale.
  const winW = three.size.width, winH = three.size.height;
  const SF = useMemo(() => { if (whole.kind !== "system") return { k: 1, ox: 0, oy: 0 }; const wf = volForm(whole, wholeTitle); return wf ? sysFitView(wf.parts, winW, winH, standOf(at, y)) : { k: 1, ox: 0, oy: 0 }; }, [whole, wholeTitle, winW, winH, at[0], at[1], y]);   // eslint-disable-line
  const drawn = useMemo(() => (!f ? [] : whole.kind === "system" && !inside ? drawnParts(f.parts, winW, winH) : f.parts), [f, inside, whole.kind, winW, winH]);
  const LIFT = whole.kind === "system" ? SYS_LIFT : 0, K = SF.k, OFF: [number, number, number] = inside ? [0, 0, 0] : [SF.ox, SF.oy, 0];   // the system is centred in the window (layout px, before the scale); an inside is framed by its own go-in fit, unshifted
  useLayoutEffect(() => {
    const g = root.current; if (!f || !g?.parent || whole.kind !== "system" || !inside) { setFit(1); return; }
    const cam = three.camera, { width: W, height: H } = three.size, M = new THREE.Matrix4(), v = new THREE.Vector3(), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0));
    g.parent.updateWorldMatrix(true, false); cam.updateMatrixWorld();
    setFit(fitScale(f.parts, (p, s) => { M.compose(new THREE.Vector3(0, y, 0), q, new THREE.Vector3().setScalar(u * K * lay.k * s)).premultiply(g.parent!.matrixWorld);
      v.set(p[0], p[1], p[2]).applyMatrix4(M).project(cam); return v.z >= 1 ? null : [((v.x + 1) / 2) * W, ((1 - v.y) / 2) * H]; }, W, H));
  }, [f, inside, K, three.size.width, three.size.height]);   // eslint-disable-line
  if (!f) return null;
  const hotOf = (o: THREE.Object3D | null): string | null => { for (let x = o; x && !x.userData.formVol; x = x.parent) if (typeof x.userData.sysHot === "string") return x.userData.sysHot; return null; };
  const move = (e: ThreeEvent<PointerEvent>) => point(e.intersections.slice(0, 6).map((i) => hotOf(i.object)).find(Boolean) ?? null);
  return (
    <group ref={root} position={[0, y, 0]} rotation={[0, yaw, 0]} scale={u * K * lay.k * fit} userData={{ formVol: id, fit, fitK: K, fitOff: OFF, kind: whole.kind, size: f.size, sysIn: inside ?? "", hot: hot ?? "" }}
      onPointerMove={whole.kind === "system" ? move : undefined} onPointerLeave={whole.kind === "system" ? () => point(null) : undefined}>
      <group position={OFF} userData={{ sysOff: true }}>
        {drawn.map((p, i) => !turnOf(p) && (view[i]?.show ?? true) && <Piece key={i} p={p} dim={view[i]?.dim} lift={LIFT} />)}
      {turns.map(([k, c, idx]) => (   /* the loop turns as one round its centre to face the user, yaw only (systemvol.ts) */
        <Billboard key={k} position={c} lockX lockZ><group position={[-c[0], -c[1], -c[2]]}>{idx.map((i) => (view[i]?.show ?? true) && <Piece key={i} p={drawn[i]} dim={view[i]?.dim} lift={LIFT} />)}</group></Billboard>))}
      </group>
    </group>
  );
}
/** The object's front size in world units, for the clear plane the tile's placement, edge and click rules read. */
export function volFront(spec: Spec, title: string | undefined, at: [number, number], y: number): [number, number] | null {
  const f = volForm(spec, title); if (!f) return null; const { u } = volPose(at, y, spec.kind); return [f.size[0] * u, f.size[1] * u];
}
