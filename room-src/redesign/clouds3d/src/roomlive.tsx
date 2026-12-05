// OWNED BY MT-AIDoor, then MT-DoorMCP (row 6, 2026-12-03 08:0x). Renders one room file (aidoor/rooms/<room>.room.json, served at dist/aidoor/rooms/) in 3D and
// picks up changes within 2 s (polls once a second). Writers: bun aidoor/room.ts (the AI's door).
// Layout: the room's canvas plane is bent into an arc around the visitor standing at `origin` (x → angle, y → height,
// x3d.z → nearer or further), so things sit in depth around him, never on one flat wall. Click a thing: onFly(its box).
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { Line } from "@react-three/drei";
import { useThree } from "@react-three/fiber";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { drawForm, paintCanvas, W as FW, H as FH, type Spec } from "./formdraw";
import { pin, ringSlot, thingSize, linkPath, type Ring } from "../aidoor/rings";
export { ringSlot, RINGS } from "../aidoor/rings";
/** The AI door's page endpoint (aidoor/serve-door.ts, localhost only): his notes and sketches go through the same add code as the CLI. */
export const DOOR = (typeof location !== "undefined" && new URLSearchParams(location.search).get("door")) || "http://127.0.0.1:5183";

type X3D = { kind: string; ring?: Ring; slot?: number; by?: string; pinned?: boolean; strokes?: number[][]; z?: number; rot?: [number, number, number]; spec?: Spec; src?: string; preview?: string };
type RNode = { id: string; type: string; x: number; y: number; width: number; height: number; color?: string; text?: string; file?: string; label?: string; x3d?: X3D };
type REdge = { id: string; fromNode: string; toNode: string; label?: string; color?: string };
type RDoc = { nodes: RNode[]; edges: REdge[]; "x-aidoor"?: { rev: number } };

const INK = "#2b2a27", MUTED = "#7d776c", PAPER = "#fbf9f4", ACCENT = "#b8744c";
const S = 1 / 55;          // world units per canvas px
const R = 20;              // arc radius around the visitor
const LIFT = 2.2;          // lowest thing sits this far above the floor
const CANVAS_COLORS: Record<string, string> = { "1": "#c96b5c", "2": "#d49a5a", "3": "#d9c46a", "4": "#7fa77a", "5": "#6f9fb8", "6": "#9a83b8" };
const colorOf = (c?: string, d = PAPER) => (c ? CANVAS_COLORS[c] ?? c : d);
export const roomUrl = (room: string) => "aidoor/rooms/" + room.split("/").map(encodeURIComponent).join("/") + ".room.json";

function useRoomDoc(room: string): RDoc | null {
  const [doc, setDoc] = useState<RDoc | null>(null);
  const last = useRef("");
  useEffect(() => {
    let live = true;
    let busy = false;
    const tick = async () => {
      if (busy) return; busy = true;
      try {
        const r = await fetch(roomUrl(room) + "?t=" + Date.now(), { cache: "no-store" });
        if (!r.ok) { if (live && last.current) { last.current = ""; setDoc(null); } return; }
        const t = await r.text();
        if (live && t !== last.current) { last.current = t; setDoc(pin(JSON.parse(t))); const m = JSON.parse(t)["x-aidoor"] ?? {}; (window as any).__roomLive = { room, rev: m.rev ?? 0, lagMs: m.at ? Date.now() - Date.parse(m.at) : null }; }
      } catch { /* a half-written file or a server blip: try again next tick */ } finally { busy = false; }
    };
    void tick(); const h = setInterval(tick, 1000);
    return () => { live = false; clearInterval(h); };
  }, [room]);
  return doc;
}

// ---------------------------------------------------------------- textures
const texCache = new Map<string, THREE.Texture>();
let texK = 1; // the texture's px per canvas px while painting (text sizes are floored against it)
function paintTex(key: string, w: number, h: number, paint: (c: CanvasRenderingContext2D, w: number, h: number) => void) {
  const hit = texCache.get(key); if (hit) return hit;
  const k = Math.min(4, 2048 / Math.max(w, h)), cv = document.createElement("canvas");
  cv.width = Math.round(w * k); cv.height = Math.round(h * k);
  const ctx = cv.getContext("2d")!; ctx.scale(k, k); texK = k; paint(ctx, w, h);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; texCache.set(key, t); return t;
}
const plain = (s: string) => s.replace(/\*\*|__|`|^#+\s*/gm, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number, maxLines: number) {
  const lines: string[] = [];
  for (const para of text.split("\n")) {
    let cur = "";
    for (const w of para.split(/\s+/).filter(Boolean)) { const t = cur ? cur + " " + w : w; if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t; }
    lines.push(cur);
    if (lines.length >= maxLines) break;
  }
  if (lines.length > maxLines) lines.length = maxLines;
  return lines;
}
function cardPaint(title: string, body: string, bg: string, fg = INK) {
  return (c: CanvasRenderingContext2D, w: number, h: number) => {
    c.fillStyle = bg; c.beginPath(); c.roundRect(0, 0, w, h, 14); c.fill();
    const pad = Math.max(14, w * 0.06); let y = pad;
    const fs = Math.max(24, Math.min(44, w / 8.5), 34 / texK);
    if (title) { c.fillStyle = fg; c.font = `600 ${fs}px ui-sans-serif, -apple-system, Helvetica, sans-serif`; c.textBaseline = "top";
      for (const l of wrap(c, title, w - 2 * pad, 3)) { c.fillText(l, pad, y); y += fs * 1.25; } y += fs * 0.3; }
    if (body) { const bs = Math.max(fs * 0.72, 26 / texK); c.fillStyle = fg === INK ? MUTED : fg; c.font = `400 ${bs}px ui-sans-serif, -apple-system, Helvetica, sans-serif`; c.textBaseline = "top";
      for (const l of wrap(c, body, w - 2 * pad, Math.max(1, Math.floor((h - y - pad) / (bs * 1.35))))) { c.fillText(l, pad, y); y += bs * 1.35; } }
  };
}
function splitText(t: string): [string, string] {
  const s = plain(t).trim(), nl = s.indexOf("\n");
  if (nl > 0 && nl < 90) return [s.slice(0, nl), s.slice(nl + 1)];
  const dot = s.search(/[.:!?]\s/);
  return dot > 0 && dot < 80 ? [s.slice(0, dot + 1), s.slice(dot + 2)] : [s, ""];
}

// ---------------------------------------------------------------- one thing in the room
const glb = new Map<string, Promise<THREE.Object3D>>();
function loadFirst(srcs: string[]): Promise<THREE.Object3D> {
  const k = srcs.join("|");
  if (!glb.has(k)) glb.set(k, srcs.reduce<Promise<THREE.Object3D>>((p, s) => p.catch(() => new GLTFLoader().loadAsync(s).then((g) => g.scene)), Promise.reject()));
  return glb.get(k)!;
}
function Model({ srcs, w, h, fallback }: { srcs: string[]; w: number; h: number; fallback: JSX.Element }) {
  const [obj, setObj] = useState<THREE.Object3D | null>(null), [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true; loadFirst(srcs).then((o) => { if (!live) return; const c = o.clone(true), b = new THREE.Box3().setFromObject(c), s = b.getSize(new THREE.Vector3());
      const k = Math.min(w / s.x, h / s.y) * 0.9; c.scale.setScalar(k); c.position.sub(b.getCenter(new THREE.Vector3()).multiplyScalar(k)); setObj(c); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [srcs.join("|"), w, h]);
  return obj ? <primitive object={obj} /> : failed ? fallback : null;
}
function Thing({ n, room }: { n: RNode; room: string }) {
  const w = n.width * S, h = n.height * S, kind = n.type === "file" && !n.x3d?.src ? "file" : n.x3d?.kind ?? n.type;
  const key = `${n.id}:${n.width}x${n.height}:${n.color ?? ""}:${n.text ?? n.file ?? n.label ?? ""}`;
  if (kind === "square" || kind === "circle") {
    const [t, b] = splitText(n.text ?? ""), bg = colorOf(n.color, ACCENT);
    const map = paintTex("sq:" + key, n.width, n.height, cardPaint(t, b, bg, "#fffdf8"));
    return (<group>
      {kind === "square" ? <mesh position={[0, 0, -0.18]}><boxGeometry args={[w, h, 0.36]} /><meshStandardMaterial color={bg} roughness={0.7} /></mesh>
        : <mesh position={[0, 0, -0.18]} rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[w / 2, w / 2, 0.36, 64]} /><meshStandardMaterial color={bg} roughness={0.7} /></mesh>}
      <mesh position={[0, 0, 0.005]}>{kind === "square" ? <planeGeometry args={[w, h]} /> : <circleGeometry args={[w / 2, 64]} />}<meshBasicMaterial map={map} toneMapped={false} transparent /></mesh>
    </group>);
  }
  if (kind === "drawing" && n.x3d?.spec) {
    const map = paintTex("dr:" + key + JSON.stringify(n.x3d.spec).length, FW, FH, (c) => paintCanvas(c, drawForm(n.x3d!.spec!, n.text || undefined).ops));
    const ww = Math.min(w, h * FW / FH), hh = ww * FH / FW;
    return <mesh><planeGeometry args={[ww, hh]} /><meshBasicMaterial map={map} toneMapped={false} side={THREE.DoubleSide} /></mesh>;
  }
  if (kind === "image" && n.x3d?.src) return <Picture src={n.x3d.src} w={w} h={h} />;
  if (kind === "voice") {
    const map = paintTex("vo:" + key, n.width, n.height, cardPaint("\u25B6  " + (n.text || "Voice note"), "plays when you go in", "#efe9dd"));
    return <group><mesh position={[0, 0, -0.06]}><boxGeometry args={[w, h, 0.1]} /><meshStandardMaterial color="#efe9dd" roughness={1} /></mesh><mesh position={[0, 0, 0.001]}><planeGeometry args={[w, h]} /><meshBasicMaterial map={map} toneMapped={false} transparent /></mesh></group>;
  }
  if (kind === "sketch") return <SketchSheet n={n} w={w} h={h} room={room} />;
  if (kind === "model") {
    const base = (n.file ?? "").split("/").pop()!, slug = room.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const srcs = n.x3d?.src ? [n.x3d.src] : ["objects/private/" + slug + "/" + base, "objects/" + base];
    const card = <Card n={{ ...n, x3d: undefined, type: "file" }} />;
    return <group><Model srcs={srcs} w={w} h={h} fallback={card} /><mesh position={[0, -h / 2 - 0.08, 0]}><boxGeometry args={[w * 0.6, 0.16, 1.2]} /><meshStandardMaterial color="#e4d9c6" roughness={0.9} /></mesh></group>;
  }
  if (kind === "group") return <lineSegments><edgesGeometry args={[new THREE.PlaneGeometry(w, h)]} /><lineBasicMaterial color={MUTED} /></lineSegments>;
  return <Card n={n} />;
}
function Card({ n }: { n: RNode }) {
  const w = n.width * S, h = n.height * S, key = `${n.id}:${n.width}x${n.height}:${n.color ?? ""}:${n.text ?? n.file ?? n.label ?? ""}`;
  const [t, b] = n.type === "file" ? [(n.file ?? "").split("/").pop()!.replace(/\.md$/, "").replace(/[-_]+/g, " "), plain(n.x3d?.preview ?? n.file ?? "")] : splitText(n.text ?? n.label ?? "");
  const map = paintTex("tx:" + key, n.width, n.height, cardPaint(t, b, n.x3d?.by === "him" ? "#f6eedb" : colorOf(n.color)));
  return (<group>
    <mesh position={[0, 0, -0.06]}><boxGeometry args={[w, h, 0.1]} /><meshStandardMaterial color={PAPER} roughness={1} /></mesh>
    <mesh position={[0, 0, 0.001]}><planeGeometry args={[w, h]} /><meshBasicMaterial map={map} toneMapped={false} transparent /></mesh>
  </group>);
}
/** His sheet: drag on it to draw. Each stroke is saved through the door (same rev rule; on a stale rev it re-reads and appends). */
function SketchSheet({ n, w, h, room }: { n: RNode; w: number; h: number; room: string }) {
  const controls = useThree((st) => st.controls) as { enabled: boolean } | null;
  const live = useRef<number[] | null>(null), extra = useRef<number[][]>([]);
  const tex = useMemo(() => { const cv = document.createElement("canvas"); cv.width = 1280; cv.height = Math.round(1280 * n.height / n.width); const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t; }, [n.id, n.width, n.height]);
  const paint = () => {
    const cv = tex.image as HTMLCanvasElement, c = cv.getContext("2d")!, cw = cv.width, ch = cv.height;
    c.fillStyle = "#ffffff"; c.fillRect(0, 0, cw, ch); c.strokeStyle = "#e4ddd0"; c.lineWidth = 4; c.strokeRect(2, 2, cw - 4, ch - 4);
    if (n.text) { c.fillStyle = MUTED; c.font = "500 40px ui-sans-serif, -apple-system, Helvetica, sans-serif"; c.textBaseline = "top"; c.fillText(n.text, 28, 22); }
    c.strokeStyle = INK; c.lineWidth = 6; c.lineCap = "round"; c.lineJoin = "round";
    for (const p of [...(n.x3d?.strokes ?? []), ...extra.current, ...(live.current ? [live.current] : [])]) { c.beginPath(); for (let i = 0; i + 1 < p.length; i += 2) (i ? c.lineTo : c.moveTo).call(c, p[i] * cw, p[i + 1] * ch); c.stroke(); }
    tex.needsUpdate = true;
  };
  useEffect(() => { extra.current = []; paint(); }, [tex, JSON.stringify(n.x3d?.strokes ?? [])]);
  const at = (e: any) => [Math.round(e.uv.x * 1000) / 1000, Math.round((1 - e.uv.y) * 1000) / 1000];
  const save = async (stroke: number[]) => {
    for (let i = 0; i < 2; i++) {
      const cur = await fetch(roomUrl(room) + "?t=" + Date.now(), { cache: "no-store" }).then((r) => r.json()).catch(() => null);
      const node = cur?.nodes?.find((x: RNode) => x.id === n.id); if (!node) return;
      const r = await fetch(DOOR + "/strokes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ room, id: n.id, strokes: [...(node.x3d?.strokes ?? []), stroke], rev: cur["x-aidoor"]?.rev ?? 0 }) }).catch(() => null);
      if (!r || r.status !== 409) return;
    }
  };
  return (
    <mesh name="sketch"
      onPointerDown={(e: any) => { if (!e.uv) return; e.stopPropagation(); if (controls) controls.enabled = false; (e.target as Element)?.setPointerCapture?.(e.pointerId); live.current = at(e); paint(); }}
      onPointerMove={(e: any) => { if (!live.current || !e.uv) return; e.stopPropagation(); live.current.push(...at(e)); paint(); }}
      onPointerUp={(e: any) => { if (controls) controls.enabled = true; const st = live.current; live.current = null; if (!st || st.length < 4) return; e.stopPropagation(); extra.current.push(st); paint(); void save(st); }}>
      <planeGeometry args={[w, h]} /><meshBasicMaterial map={tex} toneMapped={false} side={THREE.DoubleSide} />
    </mesh>
  );
}
function Picture({ src, w, h }: { src: string; w: number; h: number }) {
  const [tex, setTex] = useState<THREE.Texture | null>(null);
  useEffect(() => { let live = true; new THREE.TextureLoader().loadAsync(src).then((t) => { t.colorSpace = THREE.SRGBColorSpace; if (live) setTex(t); }).catch(() => {}); return () => { live = false; }; }, [src]);
  if (!tex) return null;
  const img = tex.image as { width: number; height: number }, a = img.width / img.height, ww = Math.min(w, h * a), hh = ww / a;
  return <mesh><planeGeometry args={[ww, hh]} /><meshBasicMaterial map={tex} toneMapped={false} side={THREE.DoubleSide} /></mesh>;
}

// ---------------------------------------------------------------- the room
type Placed = { n: RNode; pos: THREE.Vector3; rotY: number; k: number; size: number };
function place(doc: RDoc, origin: THREE.Vector3): Map<string, Placed> {
  const m = new Map<string, Placed>();
  for (const n of doc.nodes) {
    if (!n.x3d?.ring || n.x3d.slot === undefined) continue;
    const p = ringSlot(n.x3d.ring, n.x3d.slot), size = thingSize(n.x3d.ring, n.x3d.kind);
    const k = size / (Math.max(n.width, n.height) * S); // the thing's long side becomes the ring's size
    m.set(n.id, { n, pos: new THREE.Vector3(origin.x + p.x, origin.y + p.y, origin.z + p.z), rotY: -p.angle, k, size });
  }
  return m;
}
const audio = new Map<string, HTMLAudioElement>();

/** His note: N (or a double-click on the floor) opens one quiet box; Enter places a note on that ring through the door endpoint. */
async function postNote(room: string, text: string, ring: Ring): Promise<string | null> {
  for (let i = 0; i < 2; i++) {
    const cur = await fetch(roomUrl(room) + "?t=" + Date.now(), { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const rev = cur?.["x-aidoor"]?.rev ?? 0;
    const r = await fetch(DOOR + "/add", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ room, kind: "note", text, ring, rev }) }).catch(() => null);
    if (!r) return "The note door is off (bun aidoor/serve-door.ts).";
    const j = await r.json().catch(() => ({}));
    if (r.ok) return null;
    if (r.status !== 409) return j.error ?? "Not saved.";
  }
  return "The room changed twice while saving; try again.";
}
function openNoteBox(room: string, ring: Ring) {
  if (document.getElementById("aidoor-note")) return;
  const box = document.createElement("div"); box.id = "aidoor-note";
  box.style.cssText = "position:fixed;left:50%;bottom:96px;transform:translateX(-50%);z-index:50;background:#fffdf8;border:1px solid #e4ddd0;border-radius:14px;padding:14px 16px;box-shadow:0 8px 30px rgba(60,50,30,.12);font:500 20px ui-sans-serif,-apple-system,Helvetica,sans-serif;color:#2b2a27;width:min(560px,80vw)";
  const ta = document.createElement("textarea"); ta.rows = 3; ta.placeholder = "Your note (Enter to place it, Esc to close)";
  ta.style.cssText = "width:100%;border:0;outline:0;resize:none;background:transparent;font:inherit;color:inherit";
  const line = document.createElement("div"); line.style.cssText = "font-size:15px;color:#7d776c;margin-top:6px"; line.textContent = `Goes on the ${ring} ring`;
  box.append(ta, line); document.body.append(box); ta.focus();
  const close = () => box.remove();
  ta.addEventListener("keydown", async (e) => {
    e.stopPropagation();
    if (e.key === "Escape") close();
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); const t = ta.value.trim(); if (!t) return close(); line.textContent = "Saving…"; const err = await postNote(room, t, ring); if (err) line.textContent = err; else close(); }
  });
}

export function RoomLive(props: { room: string; origin: [number, number, number]; onFly: (box: THREE.Box3) => void }): JSX.Element | null {
  const doc = useRoomDoc(props.room);
  const o = useMemo(() => new THREE.Vector3(...props.origin), [props.origin[0], props.origin[1], props.origin[2]]);
  const placed = useMemo(() => (doc ? place(doc, o) : new Map<string, Placed>()), [doc, o]);
  const [hover, setHover] = useState<string | null>(null); // lines show only for the thing under the pointer
  const camera = useThree((st) => st.camera), gl = useThree((st) => st.gl), scene = useThree((st) => st.scene); // one selector each: a fresh object would re-render forever
  useEffect(() => { // probe hook (aidoor/probe-hover.ts): a thing's centre in client pixels, and how many lines are drawn now
    (window as any).__roomLiveProbe = {
      hover: () => hover,
      lines: () => { let c = 0; scene.getObjectByName("roomlive:" + props.room)?.traverse((x) => { if (x.name.startsWith("link:")) c++; }); return c; },
      screenOf: (id: string) => { const g = scene.getObjectByName("thing:" + id); if (!g) return null; const v = new THREE.Box3().setFromObject(g).getCenter(new THREE.Vector3()).project(camera); const r = gl.domElement.getBoundingClientRect(); return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height, inView: Math.abs(v.x) < 1 && Math.abs(v.y) < 1 && v.z < 1 }; },
    };
  }, [hover, camera, gl, scene, props.room]);
  useEffect(() => () => { audio.forEach((a) => a.pause()); }, [props.room]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { const t = e.target as HTMLElement; if (e.key.toLowerCase() === "n" && !e.metaKey && !e.ctrlKey && !e.altKey && !(t?.closest?.("input,textarea,[contenteditable]"))) { e.preventDefault(); openNoteBox(props.room, "middle"); } };
    addEventListener("keydown", k); return () => removeEventListener("keydown", k);
  }, [props.room]);
  if (!doc) return null;
  const fly = (n: RNode) => (e: any) => {
    e.stopPropagation(); if (e.delta > 4) return;
    if (n.x3d?.kind === "voice" && n.x3d.src) { audio.forEach((a, id) => id !== n.id && a.pause()); const a = audio.get(n.id) ?? new Audio(n.x3d.src); audio.set(n.id, a); if (a.paused) void a.play().catch(() => {}); else a.pause(); }
    else audio.forEach((a) => a.pause()); // going somewhere else stops the voice
    props.onFly(new THREE.Box3().setFromObject(e.eventObject));
  };
  return (
    <group name={"roomlive:" + props.room}>
      <mesh position={[o.x, o.y + 0.03, o.z]} rotation={[-Math.PI / 2, 0, 0]} onDoubleClick={(e) => { e.stopPropagation(); const d = Math.hypot(e.point.x - o.x, e.point.z - o.z); openNoteBox(props.room, d < 13.5 ? "near" : d < 22 ? "middle" : "far"); }}>
        <circleGeometry args={[30, 64]} /><meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      {[...placed.values()].map(({ n, pos, rotY, k }) => {
        const r = n.x3d?.rot ?? [0, 0, 0], d = Math.PI / 180;
        return (
          <group key={n.id} name={"thing:" + n.id} position={pos} rotation={[r[0] * d, rotY + r[1] * d, r[2] * d]} scale={k} onClick={fly(n)}
            onPointerOver={(e) => { e.stopPropagation(); document.body.style.cursor = "pointer"; setHover(n.id); }} onPointerOut={() => { document.body.style.cursor = ""; setHover((h) => (h === n.id ? null : h)); }}>
            <Thing n={n} room={props.room} />
          </group>
        );
      })}
      {doc.edges.map((e) => {
        // A line shows only while one of its ends is under the pointer, and runs low along the floor in front of the stage (aidoor/rings.ts linkPath).
        const a = placed.get(e.fromNode), b = placed.get(e.toNode); if (!a || !b || (hover !== a.n.id && hover !== b.n.id)) return null;
        const pts = linkPath(a.n.x3d as { ring: Ring; slot: number }, b.n.x3d as { ring: Ring; slot: number }).map((p) => new THREE.Vector3(o.x + p.x, o.y + p.y, o.z + p.z));
        return <Line key={e.id} name={"link:" + e.id} points={pts} color={colorOf(e.color, INK)} lineWidth={2} />;
      })}
    </group>
  );
}
