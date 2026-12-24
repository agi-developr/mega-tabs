// The Room: a white curved studio per folder. Rooms nest (all spaces → a space → a mega tab → a subfolder);
// each child room sits behind its doorway in world space, so stepping through is a real fly and Back flies out again.
// Address: #room=Space/MegaTab[/sub].
import * as THREE from "three";
import { Component, useEffect, useMemo, type ReactNode } from "react";

/** One failing part (a model that will not load, a drawing, a portal) must never take the whole room down. */
export class Safe extends Component<{ children: ReactNode; name: string }, { bad: boolean }> {
  state = { bad: false };
  static getDerivedStateFromError() { return { bad: true }; }
  componentDidCatch(e: unknown) { console.warn(`room part "${this.props.name}" failed and was left out:`, e); }
  render() { return this.state.bad ? null : this.props.children; }
}
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Billboard, CameraControls, ContactShadows, MeshPortalMaterial } from "@react-three/drei";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { RoomObjects, useComparing } from "./objects";
import { RoomLive } from "./roomlive";
import { FormsWall, FormSheet, roomFormIds } from "./formswall";

export type File = { id: string; name: string; text: string; bytes: number };
type Tab = { id: string; name: string; files: File[] };
type Space = { id: string; name: string; tabs: Tab[] };
export type Room = { key: string; path: string[]; name: string; files: File[]; children: Room[]; parent: Room | null; origin: THREE.Vector3; home: { pos: THREE.Vector3; target: THREE.Vector3 } };

export const INK = "#2b2a27";
const PAPER = "#fdfcf9";
const DEPTH = 64; // a child room sits this far behind its parent's doorway
const DOOR_W = 4.6, DOOR_H = 7.4, DOOR_GAP = 8.5, DOOR_Z = -9;
const CW = 5.2, CH = 3.38, PER = 12;

// ---------------------------------------------------------------- the tree
const blank = () => ({ origin: new THREE.Vector3(), home: { pos: new THREE.Vector3(), target: new THREE.Vector3() } });
function mk(path: string[], name: string, files: File[], parent: Room | null): Room {
  const r: Room = { key: path.join("/"), path, name, files: files.filter((f) => !f.name.includes("/")), children: [], parent, ...blank() };
  const groups = new Map<string, File[]>();
  for (const f of files) { const i = f.name.indexOf("/"); if (i < 0) continue; const k = f.name.slice(0, i); if (!groups.has(k)) groups.set(k, []); groups.get(k)!.push({ ...f, name: f.name.slice(i + 1) }); }
  r.children = [...groups].map(([k, fs]) => mk(path.concat(k), k, fs, r));
  return r;
}
export function buildRooms(spaces: Space[]) {
  const root: Room = { key: "", path: [], name: "All spaces", files: [], children: [], parent: null, ...blank() };
  root.children = spaces.map((s) => {
    const loose = s.tabs.find((t) => t.name === "Loose notes");
    const sr = mk([s.name], s.name, loose?.files ?? [], root);
    sr.children = [...sr.children, ...s.tabs.filter((t) => t !== loose).map((t) => mk([s.name, t.name], t.name, t.files, sr))];
    return sr;
  });
  const index = new Map<string, Room>();
  const place = (r: Room) => {
    index.set(r.key, r);
    const n = r.children.length, rowW = Math.max(0, n - 1) * DOOR_GAP;
    // the camera stands inside the room at eye height (the layout is per room)
    if (layoutOf(r) === "arc") { r.home.pos.set(r.origin.x, r.origin.y + 6.2, r.origin.z + 21); r.home.target.set(r.origin.x, r.origin.y + 3.6, r.origin.z - 4); }
    else { const cx = r.files.length ? -5 : 0; r.home.pos.set(r.origin.x + cx, r.origin.y + 6.4, r.origin.z + 14 + rowW * 0.55); r.home.target.set(r.origin.x + cx, r.origin.y + 4.2, r.origin.z - 9); }
    r.children.forEach((c, i) => { c.origin.copy(r.origin).add(new THREE.Vector3(doorX(i, n), 0, -DEPTH)); place(c); });
  };
  place(root);
  return { root, index };
}
/** How a room is laid out: "arc" = drawings stand on an arc around the user's model (rooms without doorways); "doors" = doorways in a row. */
export const layoutOf = (r: Room): "arc" | "doors" => (r.children.length ? "doors" : "arc");
const stackX = (r: Room) => (r.children.length ? (Math.max(0, r.children.length - 1) * DOOR_GAP) / 2 + 9 : 12);
export const doorX = (i: number, n: number) => (i - (n - 1) / 2) * DOOR_GAP;
export const roomKeyFromHash = (h = location.hash): string | null => {
  const m = h.match(/room=([^&]*)/); if (!m) return null;
  return m[1].split("/").filter(Boolean).map(decodeURIComponent).join("/");
};
export const hashFor = (key: string) => "#room=" + key.split("/").filter(Boolean).map(encodeURIComponent).join("/");

// ---------------------------------------------------------------- textures (canvas, offline, no font fetch)
const tex = new Map<string, THREE.CanvasTexture>();
function fit(ctx: CanvasRenderingContext2D, s: string, w: number) { if (ctx.measureText(s).width <= w) return s; while (s.length > 1 && ctx.measureText(s + "…").width > w) s = s.slice(0, -1); return s + "…"; }
function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxW: number, max: number) {
  const out: string[] = []; let line = "";
  for (const w of text.split(/\s+/)) { const t = line ? `${line} ${w}` : w; if (ctx.measureText(t).width > maxW && line) { out.push(line); line = w; if (out.length >= max) break; } else line = t; }
  if (out.length < max && line) out.push(line); return out;
}
export const titleOf = (f: File) => f.name.replace(/\.md$/, "").split("/").pop()!.replace(/[-_]+/g, " ");
/** R: a note as its tile names it (the door's rule in aidoor/serve-door.ts noteNode): its first `# heading` past the front matter, else the file name
 *  without .md/.txt; at most 90 characters. The reader's list uses it so a note reads the same in the room and in the list. */
export const tileTitleOf = (f: File) => ((f.text ?? "").replace(/^---[\s\S]*?\n---\n/, "").match(/^#\s+(.+)$/m)?.[1] ?? f.name.split("/").pop()!.replace(/\.(md|txt)$/i, "")).trim().slice(0, 90);
function cardTex(f: File) {
  const hit = tex.get("c" + f.id); if (hit) return hit;
  const W = 640, H = 416, cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const ctx = cv.getContext("2d")!;
  ctx.fillStyle = PAPER; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "#ece7dd"; ctx.lineWidth = 3; ctx.strokeRect(1.5, 1.5, W - 3, H - 3);
  ctx.fillStyle = INK; ctx.font = "600 56px -apple-system, Helvetica, sans-serif";
  const lines = wrapLines(ctx, titleOf(f), W - 64, 3); lines[0] = fit(ctx, lines[0], W - 64);
  lines.forEach((l, i) => ctx.fillText(i === 2 ? fit(ctx, l, W - 64) : l, 32, 70 + i * 68));
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; tex.set("c" + f.id, t); return t;
}
function labelTex(text: string, sub?: string) {
  const k = `l${text}|${sub ?? ""}`;
  const m = document.createElement("canvas").getContext("2d")!; m.font = "600 88px -apple-system, Helvetica, sans-serif";
  const w1 = m.measureText(text).width; m.font = "50px -apple-system, Helvetica, sans-serif"; const w2 = sub ? m.measureText(sub).width : 0;
  const W = Math.ceil(Math.max(w1, w2)) + 48, H = sub ? 184 : 120;
  const hit = tex.get(k); if (hit) return { t: hit, aspect: W / H };
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const ctx = cv.getContext("2d")!; ctx.textAlign = "center";
  ctx.fillStyle = INK; ctx.font = "600 88px -apple-system, Helvetica, sans-serif"; ctx.fillText(text, W / 2, 92);
  if (sub) { ctx.fillStyle = "#8a857b"; ctx.font = "50px -apple-system, Helvetica, sans-serif"; ctx.fillText(sub, W / 2, 162); }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; tex.set(k, t); return { t, aspect: W / H };
}

/** What you see through a doorway: the room's own note titles (or its rooms) on paper, fading into white. */
function peekTex(r: Room) {
  const k = "p" + r.key; const hit = tex.get(k); if (hit) return hit;
  const W = 460, H = 740, cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const ctx = cv.getContext("2d")!;
  const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, "#ffffff"); g.addColorStop(0.62, "#fbfaf6"); g.addColorStop(1, "#ece7dd");
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  const items = r.files.length ? r.files.map(titleOf) : r.children.map((c) => c.name);
  const shown = items.slice(0, 7);
  shown.forEach((t, i) => {
    const y = 120 + i * 74, inset = 40 + i * 6;
    ctx.fillStyle = "#ffffff"; ctx.shadowColor = "rgba(60,50,30,.12)"; ctx.shadowBlur = 14; ctx.shadowOffsetY = 4;
    ctx.fillRect(inset, y, W - inset * 2, 60); ctx.shadowColor = "transparent";
    ctx.fillStyle = INK; ctx.font = "600 30px -apple-system, Helvetica, sans-serif"; ctx.fillText(fit(ctx, t, W - inset * 2 - 28), inset + 14, y + 40);
  });
  if (items.length > shown.length) { ctx.fillStyle = "#8a857b"; ctx.font = "26px -apple-system, Helvetica, sans-serif"; ctx.textAlign = "center"; ctx.fillText(`+ ${items.length - shown.length} more`, W / 2, 120 + shown.length * 74 + 34); }
  if (!items.length) { ctx.fillStyle = "#aaa498"; ctx.font = "28px -apple-system, Helvetica, sans-serif"; ctx.textAlign = "center"; ctx.fillText("nothing here yet", W / 2, H / 2); }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; tex.set(k, t); return t;
}

/** A name that floats upright and always faces the camera. */
export function FloatLabel({ text, sub, pos, height }: { text: string; sub?: string; pos: [number, number, number]; height: number }) {
  const { t, aspect } = useMemo(() => labelTex(text, sub), [text, sub]);
  return (
    <Billboard position={pos}>
      <mesh renderOrder={3}><planeGeometry args={[height * aspect, height]} /><meshBasicMaterial map={t} transparent depthWrite={false} toneMapped={false} /></mesh>
    </Billboard>
  );
}

// ---------------------------------------------------------------- the curved white backdrop: the floor bends up into the back wall
function backdropGeometry(W: number, front: number, R: number, H: number, back: number) {
  const prof: { z: number; y: number; nz: number; ny: number }[] = [];
  for (let i = 0; i <= 10; i++) prof.push({ z: front - ((front - back) * i) / 10, y: 0, nz: 0, ny: 1 });
  for (let i = 1; i <= 28; i++) { const a = (i / 28) * (Math.PI / 2); prof.push({ z: back - R * Math.sin(a), y: R - R * Math.cos(a), nz: Math.sin(a), ny: Math.cos(a) }); }
  for (let i = 1; i <= 8; i++) prof.push({ z: back - R, y: R + ((H - R) * i) / 8, nz: 1, ny: 0 });
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [], col: number[] = [];
  const lo = new THREE.Color("#efebe3"), hi = new THREE.Color("#ffffff"), c = new THREE.Color();
  prof.forEach((p, i) => { for (const x of [-W / 2, W / 2]) { pos.push(x, p.y, p.z); nor.push(0, p.ny, p.nz); uv.push(x > 0 ? 1 : 0, i / (prof.length - 1)); c.copy(lo).lerp(hi, Math.min(1, p.y / (R * 1.6))); col.push(c.r, c.g, c.b); } });
  for (let i = 0; i < prof.length - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
  return g;
}
export const BACK_Z = -20;
const BACKDROP = backdropGeometry(420, 70, 9, 60, BACK_Z + 9);

/** White horizon: a huge back-faced sphere, warm white near the ground to pure white above. */
export function Horizon() {
  const mat = useMemo(() => new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { lo: { value: new THREE.Color("#f4f1ea") }, hi: { value: new THREE.Color("#ffffff") } },
    vertexShader: "varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
    fragmentShader: "uniform vec3 lo; uniform vec3 hi; varying vec3 vP; void main(){ float t = smoothstep(-0.3, 0.3, vP.y); gl_FragColor = vec4(mix(lo, hi, t), 1.0); }",
  }), []);
  const { camera } = useThree();
  return <mesh material={mat} renderOrder={-1} position={camera.position} frustumCulled={false}><sphereGeometry args={[1400, 32, 16]} /></mesh>;
}

/** Soft studio light from three's RoomEnvironment (built in, no HDRI fetch). */
export function StudioLight() {
  const { gl, scene } = useThree();
  useEffect(() => {
    const pm = new THREE.PMREMGenerator(gl); const env = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    const before = scene.environment; scene.environment = env; scene.environmentIntensity = 0.55;
    return () => { scene.environment = before; env.dispose(); pm.dispose(); };
  }, [gl, scene]);
  return (<>
    <hemisphereLight args={["#ffffff", "#e6dfd2", 0.8]} />
    <directionalLight position={[18, 30, 22]} intensity={0.55} />
  </>);
}

// ---------------------------------------------------------------- what is in a room
const paper = <meshStandardMaterial color={PAPER} roughness={1} />;
function Stacks({ room, onOpen, preview, at }: { room: Room; onOpen?: (i: number) => void; preview?: boolean; at?: [number, number, number] }) {
  const shown = room.files.slice(0, preview ? 12 : 48);
  const stacks = Math.ceil(shown.length / PER);
  return (
    <group position={at ?? (layoutOf(room) === "arc" ? [-14, 0, 2] : [-stackX(room), 0, -3])} rotation={[0, at ? 0 : layoutOf(room) === "arc" ? 0.5 : 0.3, 0]}>
      {shown.map((f, i) => {
        const s = Math.floor(i / PER), k = i % PER;
        const x = -s * (CW + 1), y = 1.0 + CH / 2 + k * 0.6, z = -k * 0.55;
        return (
          <mesh key={f.id} position={[x, y, z]} rotation={[0, 0, 0]}
            onClick={onOpen ? (e) => { e.stopPropagation(); if (e.delta <= 4) onOpen(i); } : undefined}
            onPointerOver={onOpen ? (e) => { e.stopPropagation(); document.body.style.cursor = "pointer"; } : undefined} onPointerOut={() => { document.body.style.cursor = ""; }}>
            <planeGeometry args={[CW, CH]} />
            <meshBasicMaterial map={cardTex(f)} toneMapped={false} side={THREE.DoubleSide} />
          </mesh>
        );
      })}
      {Array.from({ length: stacks }, (_, s) => (
        <mesh key={s} position={[-s * (CW + 1), 0.5, -3]}><boxGeometry args={[CW + 0.7, 1, 8.4]} />{paper}</mesh>
      ))}
    </group>
  );
}

function Backdrop() {
  return <mesh geometry={BACKDROP}><meshStandardMaterial vertexColors roughness={0.95} metalness={0} /></mesh>;
}

function DoorFrame({ x }: { x: number }) {
  const t = 0.3;
  return (
    <group position={[x, 0, DOOR_Z]}>
      <mesh position={[-DOOR_W / 2 - t / 2, DOOR_H / 2, 0]}><boxGeometry args={[t, DOOR_H, 0.6]} />{paper}</mesh>
      <mesh position={[DOOR_W / 2 + t / 2, DOOR_H / 2, 0]}><boxGeometry args={[t, DOOR_H, 0.6]} />{paper}</mesh>
      <mesh position={[0, DOOR_H + t / 2, 0]}><boxGeometry args={[DOOR_W + 2 * t, t, 0.6]} />{paper}</mesh>
    </group>
  );
}

/** The room as seen through a doorway: its backdrop, its stack, its own doors, its own soft light. */
function Preview({ room, at }: { room: Room; at: THREE.Vector3 }) {
  return (
    <>
      <color attach="background" args={["#ffffff"]} />
      <fog attach="fog" args={["#ffffff", 50, 190]} />
      <hemisphereLight args={["#ffffff", "#e9e2d6", 1.7]} />
      <directionalLight position={[18, 30, 22]} intensity={0.9} />
      <group position={at}>
        <Stacks room={room} preview at={[0, -0.6, 0]} />
        {room.children.slice(0, 9).map((c, i) => <DoorFrame key={c.key} x={doorX(i, room.children.length)} />)}
      </group>
    </>
  );
}

function Doorway({ child, i, n, live, onEnter }: { child: Room; i: number; n: number; live: boolean; onEnter: (r: Room) => void }) {
  const x = doorX(i, n);
  const click = (e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); if (e.delta <= 4) onEnter(child); };
  const count = child.files.length + child.children.reduce((a, c) => a + c.files.length, 0);
  return (
    <group>
      <DoorFrame x={x} />
      <mesh position={[x, DOOR_H / 2, DOOR_Z]} onClick={click} onPointerOver={(e) => { e.stopPropagation(); document.body.style.cursor = "pointer"; }} onPointerOut={() => { document.body.style.cursor = ""; }}>
        <planeGeometry args={[DOOR_W, DOOR_H]} />
        {live ? <MeshPortalMaterial events={false}><Preview room={child} at={new THREE.Vector3(x, 0, DOOR_Z - 6).add(child.parent!.origin)} /></MeshPortalMaterial>
          : <meshBasicMaterial map={peekTex(child)} toneMapped={false} />}
      </mesh>
      <FloatLabel text={child.name} sub={count ? `${count} notes` : child.children.length ? `${child.children.length} rooms` : "empty"} pos={[x, DOOR_H + 1.7, DOOR_Z]} height={1.5} />
    </group>
  );
}

/** One room, mounted at its world origin, with the shelf and the forms wall in every room. */
export function RoomView({ room, onOpen, onEnter, onFly, portals = true }: { room: Room; onOpen: (i: number) => void; onEnter: (r: Room) => void; onFly: (b: THREE.Box3) => void; portals?: boolean }) {
  const arc = layoutOf(room) === "arc";
  const sheets = useMemo(() => (arc ? roomFormIds(room.key) : []), [room.key, arc]);
  const n = room.children.length, live = portals && n <= 8 && new URLSearchParams(location.search).has("portal");
  const o = room.origin;
  const calm = useComparing(); // while two regions of a model are shown side by side, the room's notes, doors, live things and drawings step aside
  return (
    <group>
      <group position={o}>
        <group position={[0, 0, arc ? -26 : 0]}><Backdrop /></group>
        {!calm && <Stacks room={room} onOpen={onOpen} />}
        <Safe name="doorways">{calm ? null : room.children.map((c, i) => <Doorway key={c.key} child={c} i={i} n={n} live={live} onEnter={onEnter} />)}</Safe>
        <ContactShadows key={room.key} position={[0, 0.02, arc ? -6 : -2]} scale={arc ? [90, 80] : [80, 44]} resolution={1024} blur={2.2} opacity={0.5} far={14} frames={60} color="#4d4436" />
      </group>
      <Safe name="objects"><RoomObjects room={room.key} origin={n ? [o.x + n * DOOR_GAP / 2 + 3, o.y, o.z - 3] : [o.x - 6.5, o.y, o.z - 6]} width={13} onFly={onFly} /></Safe>
      <Safe name="live">{calm ? null : <RoomLive room={room.key} origin={[room.home.pos.x, o.y, room.home.pos.z]} /* the seat: aidoor/rings.ts rings are centred on it */ onFly={onFly} />}</Safe>
      <Safe name="drawings">{calm ? null : arc ? sheets.map((id, i) => {
        // an arc around the model at varied depth, height and angle; the sheets turn toward the middle of the room
        const k = sheets.length, a = k > 1 ? -1.25 + (2.5 * i) / (k - 1) : 0, r = 15 + (i % 3) * 4.5;
        const x = Math.sin(a) * r, z = -4 - Math.cos(a) * r * 0.85, y = 3.4 + (i % 2) * 2.2;
        return <FormSheet key={id} id={id} position={[o.x + x, o.y + y, o.z + z]} rotationY={-a * 0.9} width={5.6} onFly={onFly} />;
      }) : <FormsWall topic={room.name} origin={[o.x - 19, o.y + 30, o.z + BACK_Z + 0.05]} width={38} height={15} onFly={onFly} />}</Safe>
      {arc && !calm && sheets.map((id, i) => { const k = sheets.length, a = k > 1 ? -1.25 + (2.5 * i) / (k - 1) : 0, r = 15 + (i % 3) * 4.5; const y = 3.4 + (i % 2) * 2.2;
        return <mesh key={"leg" + id} position={[o.x + Math.sin(a) * r, o.y + (y - 2.1) / 2, o.z - 4 - Math.cos(a) * r * 0.85]}><cylinderGeometry args={[0.07, 0.07, y - 2.1, 8]} /><meshStandardMaterial color="#e9e4da" roughness={0.9} /></mesh>; })}
    </group>
  );
}

/** The seat view: stand at the room's home and look toward its middle. The orbit point sits 0.1 in front of the eye, so a drag turns the head and never swings the camera through things. */
export function seat(c: CameraControls | null, r: Room, smooth: boolean) {
  if (!c) return; const h = r.home, t = h.target.clone().sub(h.pos).normalize().multiplyScalar(0.1).add(h.pos);
  void c.setFocalOffset(0, 0, 0, smooth); return c.setLookAt(h.pos.x, h.pos.y, h.pos.z, t.x, t.y, t.z, smooth);
}
export const FREE = typeof location !== "undefined" && new URLSearchParams(location.search).get("nav") === "free"; // ?nav=free keeps the old free flying
const BUTTONS = { down: false };
if (typeof window !== "undefined") { addEventListener("pointerdown", () => { BUTTONS.down = true; }); addEventListener("pointerup", () => { BUTTONS.down = false; }); addEventListener("pointercancel", () => { BUTTONS.down = false; }); }
/** The camera for rooms: the first room is placed at once, every later room is flown to (through the doorway, or back out). */
export function RoomRig({ room, controls, still }: { room: Room; controls: React.RefObject<CameraControls | null>; still?: () => boolean }) {
  const { camera, pointer } = useThree();
  useEffect(() => { const pc = camera as THREE.PerspectiveCamera; const f = pc.fov; pc.fov = 58; pc.updateProjectionMatrix(); return () => { pc.fov = f; pc.updateProjectionMatrix(); }; }, [camera]);
  const off = useMemo(() => new THREE.Vector2(), []);
  useEffect(() => {
    const el = document.querySelector("canvas"); if (!el) return;
    // Mac trackpad: many small pixel deltas with momentum; pinch = wheel + ctrlKey. Move toward the cursor, each event clamped to ±8%
    // of the seat distance, applied at once (no easing on top of the system's momentum); sideways scroll turns the head a little.
    const ray = new THREE.Vector3();
    const w = (e: WheelEvent) => {
      const c = controls.current; if (!c) return; e.preventDefault();
      if (document.querySelector(".reader") || FREE) return;
      const p = c.getPosition(new THREE.Vector3(), true), t = c.getTarget(new THREE.Vector3(), true);
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && !e.ctrlKey) { void c.rotate(-e.deltaX * 0.0025, 0, false); return; }
      const unit = 20, k = e.ctrlKey ? 0.01 : 0.0015, dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      const step = THREE.MathUtils.clamp(-dy * k * unit, -0.08 * unit, 0.08 * unit);
      const r = el.getBoundingClientRect();
      ray.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1, 0.5).unproject(camera).sub(camera.position).normalize();
      const next = p.clone().addScaledVector(ray, step);
      next.y = THREE.MathUtils.clamp(next.y, room.home.pos.y - 4.5, room.home.pos.y + 6); // never under the floor, never up in the air
      const far = next.distanceTo(room.home.pos);
      if (far > 22 && far > p.distanceTo(room.home.pos)) return; // the bubble's edge
      const moved = next.clone().sub(p);
      void c.setLookAt(next.x, next.y, next.z, t.x + moved.x, t.y + moved.y, t.z + moved.z, false);
    };
    el.addEventListener("wheel", w, { passive: false }); return () => el.removeEventListener("wheel", w);
  }, [room]);
  useFrame(() => {
    const c = controls.current; if (!c || (still && still()) || BUTTONS.down) return;
    const tx = pointer.x * 0.9, ty = pointer.y * 0.45;
    if (Math.abs(tx - off.x) + Math.abs(ty - off.y) < 0.004) return;
    off.lerp(new THREE.Vector2(tx, ty), 0.06); void c.setFocalOffset(off.x, off.y, 0, false);
  });
  useEffect(() => {
    const c = controls.current; if (!c) return;
    const first = !(window as unknown as { __roomRigDone?: boolean }).__roomRigDone;
    const h = room.home;
    if (FREE) { c.dollyToCursor = true; c.minDistance = 1.5; c.maxDistance = 400; c.smoothTime = 0.45; c.minPolarAngle = 0; c.maxPolarAngle = Math.PI; c.minAzimuthAngle = -Infinity; c.maxAzimuthAngle = Infinity; void c.setLookAt(h.pos.x, h.pos.y, h.pos.z, h.target.x, h.target.y, h.target.z, !first); return; }
    // three moves only: look around (drag turns the head), go in (click or scroll), go back (Backspace, Esc, Back, Home)
    c.mouseButtons.right = 0; c.mouseButtons.middle = 0; c.mouseButtons.wheel = 0; c.touches.two = 0; c.touches.three = 0; // no truck, no free dolly
    c.dollyToCursor = false; c.minDistance = 0.05; c.maxDistance = 40; c.smoothTime = 0.45; c.draggingSmoothTime = 0.12;
    c.minAzimuthAngle = -Math.PI / 3; c.maxAzimuthAngle = Math.PI / 3; // ±60° left and right
    c.minPolarAngle = THREE.MathUtils.degToRad(62); c.maxPolarAngle = THREE.MathUtils.degToRad(93); // ±~15° up and down around eye level
    c.azimuthRotateSpeed = -0.3; c.polarRotateSpeed = -0.25; // head-turn: drag right looks right c.dollySpeed = 0.5; c.truckSpeed = 0.6;
    const o = room.origin, B = layoutOf(room) === "arc" ? [32, 18, 34, 30] : [Math.max(32, room.children.length * DOOR_GAP / 2 + 18), 18, 20, 30 + room.children.length * DOOR_GAP * 0.6];
    c.setBoundary(new THREE.Box3(new THREE.Vector3(o.x - B[0], o.y + 0.8, o.z - B[2]), new THREE.Vector3(o.x + B[0], o.y + B[1], o.z + B[3])));
    c.boundaryEnclosesCamera = true; c.boundaryFriction = 0.2;
    void seat(c, room, !first);
    // land even when frames stall (headless, a hidden tab)
    const land = setTimeout(() => { if (camera.position.distanceTo(h.pos) > 1.5) void seat(c, room, false); }, 1700);
    (window as unknown as { __roomRigDone?: boolean }).__roomRigDone = true;
    (window as unknown as { __cam: () => number[]; __camNow: () => number[] }).__cam = () => { const v = c.getPosition(new THREE.Vector3(), true); return [v.x, v.y, v.z].map((n) => Math.round(n * 10) / 10); };
    (window as unknown as { __camNow: () => number[] }).__camNow = () => [camera.position.x, camera.position.y, camera.position.z].map((v) => Math.round(v * 10) / 10);
    return () => clearTimeout(land);
  }, [room]);
  return null;
}
