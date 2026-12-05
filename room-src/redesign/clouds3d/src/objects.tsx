// OWNED BY MT-Objects. Contract (do not change the signature; MT-Rooms mounts it in every room):
// places the room's objects (found pictures, found or drawn 3D models) on a shelf that starts at `origin` and runs `width` units along +x.
// Data: ../objects/manifest.json = [{ id, room, kind: "image"|"model"|"shape", file, title, source, licence, author, cost_usd, how: "found"|"drawn"|"ai", spec? }]
// Files: objects/files/<file> (build.ts copies them to dist/objects/<file>, served at /objects/<file>).
// Order for every object, cheapest first: found by API (free, licensed) > drawn by code from a typed spec > AI-made picture > AI-made 3D (not yet).
// Drop a picture, a .glb or an image URL on the page: it appears on the shelf of the room last pointed at. Browser memory only; nothing is written to disk.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import * as THREE from "three";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import MANIFEST from "../objects/manifest.json";

// ---------- types ----------
export type Prim = { type: "box" | "sphere" | "cylinder" | "cone" | "torus" | "capsule"; at?: [number, number, number]; size?: [number, number, number]; rot?: [number, number, number]; color?: string };
export type ShapeSpec = { prims: Prim[] };
export type ObjRow = {
  id: string; room: string; kind: "image" | "model" | "shape"; file: string; title: string;
  source: string; licence: string; author: string; cost_usd: number; how: "found" | "drawn" | "ai" | "dropped" | "placed"; from?: string;
  spec?: ShapeSpec; w?: number; h?: number;
};

const INK = "#2b2a27", MUTED = "#8a857b", PAPER = "#fbf9f4", SHELF = "#e4d9c6";
const PIC_H = 4.2, MODEL_H = 7.5, GAP = 1;
const url = (r: ObjRow) => (/^(blob:|https?:|data:)/.test(r.file) ? r.file : `objects/${r.file}`);

// ---------- dropped objects: a tiny store kept in browser memory ----------
const dropped = new Map<string, ObjRow[]>();
const subs = new Set<() => void>();
let version = 0, lastRoom = "";
const mounted: string[] = [];
const emit = () => { version++; subs.forEach((f) => f()); };
function addDropped(row: Omit<ObjRow, "room">) {
  const room = lastRoom || mounted[mounted.length - 1];
  if (!room) return;
  dropped.set(room, [...(dropped.get(room) ?? []), { ...row, room }]);
  emit();
}
let listening = false;
function listenForDrops() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener("dragover", (e) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; });
  window.addEventListener("drop", (e) => {
    e.preventDefault();
    const dt = e.dataTransfer; if (!dt) return;
    const stamp = Date.now().toString(36);
    const files = [...dt.files];
    if (files.length) {
      files.forEach((f, i) => {
        const name = f.name.replace(/\.[^.]+$/, "");
        const base = { id: `drop-${stamp}-${i}`, title: name, source: "dropped file", licence: "yours", author: "you", cost_usd: 0, how: "dropped" as const, file: URL.createObjectURL(f) };
        if (/\.glb$/i.test(f.name)) addDropped({ ...base, kind: "model" });
        else if (f.type.startsWith("image/")) addDropped({ ...base, kind: "image" });
      });
      return;
    }
    const link = (dt.getData("text/uri-list") || dt.getData("text/plain") || "").split("\n").find((l) => /^https?:\/\//.test(l.trim()))?.trim();
    if (link) addDropped({ id: `drop-${stamp}`, kind: /\.glb(\?|$)/i.test(link) ? "model" : "image", file: link, title: decodeURIComponent(link.split("/").pop()!.split("?")[0]).slice(0, 40) || "Picture", source: link, licence: "unknown (dropped link)", author: "unknown", cost_usd: 0, how: "dropped" });
  });
}
function useDropped(room: string) {
  useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => version);
  return dropped.get(room) ?? [];
}

// ---------- caption: a paper strip drawn on a canvas (no font fetch) ----------
function captionTexture(title: string, line2: string) {
  const W = 1024, H = 200, cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const ctx = cv.getContext("2d")!;
  ctx.fillStyle = INK; ctx.font = "600 64px -apple-system, Helvetica, sans-serif"; ctx.textBaseline = "top";
  const fit = (s: string, max: number) => { let t = s; while (ctx.measureText(t).width > max && t.length > 4) t = t.slice(0, -2); return t === s ? s : t.trimEnd() + "…"; };
  ctx.fillText(fit(title, W - 20), 10, 20);
  ctx.fillStyle = MUTED; ctx.font = "40px -apple-system, Helvetica, sans-serif";
  ctx.fillText(fit(line2, W - 20), 10, 112);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return { tex: t, aspect: W / H };
}
function Caption({ row, width, y }: { row: ObjRow; width: number; y: number }) {
  const line2 = row.how === "dropped" ? "dropped here · this browser only" : `${row.licence} · ${row.author}${row.how === "ai" ? ` · AI-made $${row.cost_usd.toFixed(3)}` : row.how === "drawn" ? " · drawn by code" : ""}`;
  const { tex, aspect } = useMemo(() => captionTexture(row.title, line2), [row.title, line2]);
  const w = 12, h = w / aspect; // fixed size, left edge on the frame edge: the caption never shrinks with a narrow picture
  return (
    <mesh position={[-width / 2 + w / 2, y - h / 2, 0.06]} renderOrder={2}>
      <planeGeometry args={[w, h]} />
      <meshBasicMaterial map={tex} transparent depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

// ---------- a picture in a paper frame ----------
function useTexture(src: string) {
  const [tex, setTex] = useState<THREE.Texture | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    const l = new THREE.TextureLoader(); l.setCrossOrigin("anonymous");
    l.load(src, (t) => { if (!live) return; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; setTex(t); }, undefined, () => live && setFailed(true));
    return () => { live = false; };
  }, [src]);
  return { tex, failed };
}
function Picture({ row, onFly }: { row: ObjRow; onFly: (b: THREE.Box3) => void }) {
  const { tex, failed } = useTexture(url(row));
  const img = tex?.image as { width?: number; height?: number } | undefined;
  const aspect = img?.width && img?.height ? img.width / img.height : row.w && row.h ? row.w / row.h : 1;
  const h = PIC_H, w = h * aspect, m = 0.7; // m: paper margin around the picture
  const ref = useRef<THREE.Group>(null);
  const click = (e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); if (ref.current) onFly(new THREE.Box3().setFromObject(ref.current)); };
  return (
    <group ref={ref} onClick={click}>
      <mesh position={[0, h / 2, -0.12]} castShadow>
        <boxGeometry args={[w + m * 2, h + m * 2, 0.2]} />
        <meshStandardMaterial color={PAPER} roughness={0.92} />
      </mesh>
      <mesh position={[0, h / 2, 0.0]}>
        <planeGeometry args={[w, h]} />
        {tex ? <meshBasicMaterial map={tex} toneMapped={false} /> : <meshStandardMaterial color={failed ? "#e9e2d6" : "#f3efe7"} />}
      </mesh>
      <Caption row={failed ? { ...row, title: `${row.title} (could not load)` } : row} width={w + m * 2} y={-m - 0.3} />
    </group>
  );
}

// ---------- a 3D model on the shelf, turned by dragging ----------
const gltfCache = new Map<string, Promise<THREE.Object3D>>();
function loadModel(src: string) {
  if (!gltfCache.has(src)) gltfCache.set(src, new Promise((res, rej) => new GLTFLoader().load(src, (g) => res(g.scene), undefined, rej)));
  return gltfCache.get(src)!.then((s) => s.clone(true));
}
function fitToHeight(obj: THREE.Object3D, h: number) {
  const box = new THREE.Box3().setFromObject(obj), size = box.getSize(new THREE.Vector3());
  const s = h / Math.max(size.y, 1e-6);
  obj.scale.setScalar(s);
  const b2 = new THREE.Box3().setFromObject(obj), c = b2.getCenter(new THREE.Vector3());
  obj.position.set(-c.x, -b2.min.y, -c.z);
  obj.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return (size.x / Math.max(size.y, 1e-6)) * h;
}
function Turnable({ children, onFly, width, onPick, spin = 0.25 }: { children: React.ReactNode; onFly: (b: THREE.Box3) => void; width: number; onPick?: (o: THREE.Object3D) => void; spin?: number }) {
  const ref = useRef<THREE.Group>(null);
  const drag = useRef<{ x: number; moved: boolean } | null>(null);
  const touched = useRef(false);
  useFrame((_, dt) => { if (ref.current && !touched.current) ref.current.rotation.y += dt * spin; });
  return (
    <group ref={ref}
      onPointerDown={(e) => { e.stopPropagation(); touched.current = true; drag.current = { x: e.clientX, moved: false }; (e.target as Element)?.setPointerCapture?.(e.pointerId); }}
      onPointerMove={(e) => { if (!drag.current || !ref.current) return; const dx = e.clientX - drag.current.x; if (Math.abs(dx) > 2) drag.current.moved = true; ref.current.rotation.y += dx * 0.012; drag.current.x = e.clientX; }}
      onPointerUp={(e) => { const d = drag.current; drag.current = null; if (d && !d.moved && ref.current) { e.stopPropagation(); if (onPick) return onPick(e.object); onFly(new THREE.Box3().setFromObject(ref.current).expandByScalar(width * 0.3)); } }}>
      {children}
    </group>
  );
}
function Model({ row, onFly }: { row: ObjRow; onFly: (b: THREE.Box3) => void }) {
  const [obj, setObj] = useState<THREE.Object3D | null>(null);
  const [failed, setFailed] = useState(false);
  const [w, setW] = useState(MODEL_H * 0.6);
  useEffect(() => { let live = true; loadModel(url(row)).then((o) => { if (!live) return; setW(fitToHeight(o, MODEL_H)); setObj(o); }, () => live && setFailed(true)); return () => { live = false; }; }, [row.file]);
  return (
    <group>
      <Turnable onFly={onFly} width={w}>{obj ? <primitive object={obj} /> : <mesh position={[0, MODEL_H / 2, 0]}><boxGeometry args={[2, MODEL_H, 2]} /><meshStandardMaterial color={failed ? "#e9e2d6" : "#f3efe7"} transparent opacity={0.5} /></mesh>}</Turnable>
      <group position={[0, -0.7, 3.62]}><Caption row={failed ? { ...row, title: `${row.title} (could not load)` } : row} width={12} y={0} /></group>
    </group>
  );
}

// ---------- a shape drawn by code from a small typed spec ("token efficient modeling") ----------
function primGeometry(p: Prim) {
  const [a, b, c] = p.size ?? [1, 1, 1];
  switch (p.type) {
    case "box": return <boxGeometry args={[a, b, c]} />;
    case "sphere": return <sphereGeometry args={[a / 2, 48, 32]} />;
    case "cylinder": return <cylinderGeometry args={[a / 2, a / 2, b, 48]} />;
    case "cone": return <coneGeometry args={[a / 2, b, 48]} />;
    case "torus": return <torusGeometry args={[a / 2, (c ?? 0.2) / 2, 24, 64]} />;
    case "capsule": return <capsuleGeometry args={[a / 2, b, 8, 24]} />;
  }
}
export function ShapeFromSpec({ spec }: { spec: ShapeSpec }) {
  return (
    <group>
      {spec.prims.map((p, i) => (
        <mesh key={i} position={p.at ?? [0, 0, 0]} rotation={p.rot ?? [0, 0, 0]} castShadow receiveShadow>
          {primGeometry(p)}
          <meshStandardMaterial color={p.color ?? "#e8e1d3"} roughness={0.75} />
        </mesh>
      ))}
    </group>
  );
}
function Shape({ row, onFly }: { row: ObjRow; onFly: (b: THREE.Box3) => void }) {
  const holder = useRef<THREE.Group>(null);
  const [w, setW] = useState(4);
  useEffect(() => { if (holder.current) setW(fitToHeight(holder.current, MODEL_H)); }, [row.spec]);
  return (
    <group>
      <Turnable onFly={onFly} width={w}><group ref={holder}>{row.spec && <ShapeFromSpec spec={row.spec} />}</group></Turnable>
      <group position={[0, -0.7, 3.62]}><Caption row={row} width={12} y={0} /></group>
    </group>
  );
}

// ---------- the room made FROM his files (objects/files/private/rooms.json, written by objects/rooms.ts; gitignored) ----------
// Every object here points at one of his files: a miniature per md file, laid out as a map (files sharing terms sit near, a thin line between),
// and his own model in front; clicking a region shows its name and the line about it from his regions file.
type Mini = { from: string; title: string; tells: string; terms: string[]; table: string[][]; x: number; y: number; kind?: "md" | "pic"; file?: string; w?: number; h?: number; md?: string };
type RegionInfo = { name: string; role: string; for_you: string; line: string; lineFrom: string };
type RoomFiles = { model: { file: string; from: string; title: string; regions: Record<string, RegionInfo> } | null; minis: Mini[]; links: [number, number, number][] };
let roomsP: Promise<Record<string, RoomFiles>> | null = null;
// files placed by placeFile (objects/lib.ts): their rows name his files, so they live in the gitignored private/placed.json
let placedP: Promise<ObjRow[]> | null = null;
function usePlaced(room: string) {
  const [rows, setRows] = useState<ObjRow[]>([]);
  useEffect(() => {
    placedP ??= fetch("objects/private/placed.json").then((r) => (r.ok ? r.json() : [])).catch(() => []);
    let live = true; placedP.then((all) => live && setRows(all.filter((r) => r.room === room))); return () => { live = false; };
  }, [room]);
  return rows;
}
function useRoomFiles(room: string) {
  const [d, setD] = useState<RoomFiles | null>(null);
  useEffect(() => {
    roomsP ??= fetch("objects/private/rooms.json").then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
    let live = true; roomsP.then((j) => live && setD(j[room] ?? null)); return () => { live = false; };
  }, [room]);
  return d;
}
// The md reader belongs to MT-Rooms: window.__openMd("Thinking/Brain/x.md") flies to the room and opens the file (returns true when found).
function openFile(from: string) {
  const rel = from.replace(/^~\/Spaces\//, "");
  const open = (window as unknown as { __openMd?: (p: string) => boolean }).__openMd;
  const ok = open ? open(rel) : false;
  console.log("[objects] open", rel, ok ? "opened" : "no reader");
  window.dispatchEvent(new CustomEvent("megatabs:open-file", { detail: { from: rel } }));
}

function wrap(ctx: CanvasRenderingContext2D, text: string, max: number, lines: number) {
  const out: string[] = []; let cur = "";
  for (const w of text.split(" ")) { const t = cur ? cur + " " + w : w; if (ctx.measureText(t).width > max && cur) { out.push(cur); cur = w; if (out.length === lines) break; } else cur = t; }
  if (out.length < lines && cur) out.push(cur);
  if (out.length === lines && text.length > out.join(" ").length + 1) out[lines - 1] = out[lines - 1].replace(/\s*\S*$/, "") + " …";
  return out;
}
const CARD_W = 1200, CARD_H = 860;
function miniTexture(m: Mini) {
  const cv = document.createElement("canvas"); cv.width = CARD_W; cv.height = CARD_H;
  const c = cv.getContext("2d")!, P = 56, F = "-apple-system, Helvetica, sans-serif";
  c.fillStyle = PAPER; c.fillRect(0, 0, CARD_W, CARD_H);
  c.strokeStyle = "#e2dbcd"; c.lineWidth = 4; c.strokeRect(2, 2, CARD_W - 4, CARD_H - 4);
  c.textBaseline = "top"; let y = P;
  c.fillStyle = INK; c.font = `650 62px ${F}`;
  for (const l of wrap(c, m.title, CARD_W - P * 2, 2)) { c.fillText(l, P, y); y += 74; }
  y += 8; c.fillStyle = "#5f5a51"; c.font = `36px ${F}`;
  for (const l of wrap(c, m.tells, CARD_W - P * 2, 3)) { c.fillText(l, P, y); y += 46; }
  // key terms as soft chips
  y += 18; let x = P; c.font = `600 34px ${F}`;
  for (const t of m.terms.slice(0, 5)) {
    const w = c.measureText(t).width + 36;
    if (x + w > CARD_W - P) { x = P; y += 62; if (y > CARD_H - 300) break; }
    c.fillStyle = "#efe6d6"; c.beginPath(); c.roundRect(x, y, w, 50, 25); c.fill();
    c.fillStyle = "#6b5a3e"; c.fillText(t, x + 18, y + 8); x += w + 14;
  }
  y += 78;
  // a thumbnail of the first table
  if (m.table.length) {
    const cols = Math.max(...m.table.map((r) => r.length)), cw = (CARD_W - P * 2) / cols, rh = 46;
    c.font = `30px ${F}`;
    m.table.forEach((row, ri) => {
      if (y + rh > CARD_H - 70) return;
      if (ri === 0) { c.fillStyle = "#f3ede1"; c.fillRect(P, y, CARD_W - P * 2, rh); }
      c.fillStyle = ri === 0 ? INK : "#4d483f"; c.font = `${ri === 0 ? "600 " : ""}30px ${F}`;
      row.forEach((cell, ci) => { let t = cell; while (c.measureText(t).width > cw - 16 && t.length > 2) t = t.slice(0, -2); c.fillText(t === cell ? t : t + "…", P + ci * cw + 8, y + 8); });
      c.strokeStyle = "#e6dfd2"; c.lineWidth = 2; c.beginPath(); c.moveTo(P, y + rh); c.lineTo(CARD_W - P, y + rh); c.stroke();
      y += rh;
    });
  }
  c.fillStyle = MUTED; c.font = `28px ${F}`; c.fillText(m.from.split("/").pop()!, P, CARD_H - 54);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
function MiniCard({ m, w, pos, onFly }: { m: Mini; w: number; pos: [number, number, number]; onFly: (b: THREE.Box3) => void }) {
  const tex = useMemo(() => miniTexture(m), [m]);
  const h = (w * CARD_H) / CARD_W;
  const [hover, setHover] = useState(false);
  return (
    <group position={pos}>
      <mesh position={[0, 0, -0.1]} castShadow>
        <boxGeometry args={[w + 0.3, h + 0.3, 0.16]} />
        <meshStandardMaterial color={hover ? "#e8dcc6" : "#f4f0e8"} roughness={0.9} />
      </mesh>
      <mesh onPointerOver={(e) => { e.stopPropagation(); setHover(true); document.body.style.cursor = "pointer"; }} onPointerOut={() => { setHover(false); document.body.style.cursor = ""; }}
        onClick={(e) => { e.stopPropagation(); onFly(new THREE.Box3().setFromObject(e.object).expandByScalar(0.2)); openFile(m.from); }}>
        <planeGeometry args={[w, h]} />
        <meshBasicMaterial map={tex} toneMapped={false} />
      </mesh>
    </group>
  );
}
// his own picture (svg/png/jpg in the room) as a card: the picture on paper, its name and the note line that names it below
function picCardTexture(img: HTMLImageElement, m: Mini) {
  const W = 1200, iw = img.naturalWidth || m.w || 4, ih = img.naturalHeight || m.h || 3;
  const imgH = Math.round(Math.min(900, ((W - 80) * ih) / iw)), H = imgH + 230;
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const c = cv.getContext("2d")!, F = "-apple-system, Helvetica, sans-serif";
  c.fillStyle = PAPER; c.fillRect(0, 0, W, H); c.strokeStyle = "#e2dbcd"; c.lineWidth = 4; c.strokeRect(2, 2, W - 4, H - 4);
  const dw = Math.min(W - 80, (imgH * iw) / ih); c.drawImage(img, (W - dw) / 2, 40, dw, imgH - 20);
  c.textBaseline = "top"; c.fillStyle = INK; c.font = `650 52px ${F}`; c.fillText(m.title, 40, imgH + 40);
  c.fillStyle = MUTED; c.font = `32px ${F}`; wrap(c, m.tells, W - 80, 2).forEach((l, i) => c.fillText(l, 40, imgH + 110 + i * 42));
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return { t, aspect: W / H };
}
function usePicCard(m: Mini) {
  const [r, setR] = useState<{ t: THREE.Texture; aspect: number } | null>(null);
  useEffect(() => { let live = true; const img = new Image(); img.onload = () => live && setR(picCardTexture(img, m)); img.onerror = () => { if (!live) return; const c = document.createElement("canvas"); c.width = 4; c.height = 3; const i2 = new Image(); i2.onload = () => live && setR(picCardTexture(i2, { ...m, title: `${m.title} (could not load)` })); i2.src = c.toDataURL(); }; img.src = /^(blob:|https?:|data:)/.test(m.file ?? "") ? m.file! : `objects/${m.file}`; img.crossOrigin = "anonymous"; return () => { live = false; }; }, [m.file]);
  return r;
}
function PicCard({ m, w, pos, onFly }: { m: Mini; w: number; pos: [number, number, number]; onFly: (b: THREE.Box3) => void }) {
  const r = usePicCard(m);
  const h = r ? w / r.aspect : w * 0.8;
  return (
    <group position={pos}>
      <mesh position={[0, 0, -0.1]} castShadow><boxGeometry args={[w + 0.3, h + 0.3, 0.16]} /><meshStandardMaterial color="#f4f0e8" roughness={0.9} /></mesh>
      <mesh onClick={(e) => { e.stopPropagation(); onFly(new THREE.Box3().setFromObject(e.object).expandByScalar(0.2)); if (m.md) openFile(m.md); }}>
        <planeGeometry args={[w, h]} />
        {r ? <meshBasicMaterial map={r.t} toneMapped={false} /> : <meshStandardMaterial color="#f3efe7" />}
      </mesh>
    </group>
  );
}
function RegionCard({ r }: { r: RegionInfo }) {
  const tex = useMemo(() => {
    const W = 1100, H = 520, cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    const c = cv.getContext("2d")!, F = "-apple-system, Helvetica, sans-serif"; let y = 44;
    c.fillStyle = PAPER; c.fillRect(0, 0, W, H); c.strokeStyle = "#d9cdb6"; c.lineWidth = 4; c.strokeRect(2, 2, W - 4, H - 4); c.textBaseline = "top";
    c.fillStyle = INK; c.font = `650 56px ${F}`; c.fillText(r.name, 44, y); y += 80;
    c.fillStyle = "#5f5a51"; c.font = `36px ${F}`; for (const l of wrap(c, r.role, W - 88, 2)) { c.fillText(l, 44, y); y += 46; }
    y += 10; c.fillStyle = INK; c.font = `600 34px ${F}`; for (const l of wrap(c, r.for_you, W - 88, 2)) { c.fillText(l, 44, y); y += 44; }
    if (r.line) { y += 10; c.fillStyle = "#5f5a51"; c.font = `italic 32px ${F}`; for (const l of wrap(c, r.line, W - 88, 3)) { c.fillText(l, 44, y); y += 42; } }
    c.fillStyle = MUTED; c.font = `28px ${F}`; c.fillText(`from ${r.lineFrom || "regions.json"}`, 44, H - 50);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
  }, [r]);
  return <mesh renderOrder={3}><planeGeometry args={[11, 5.2]} /><meshBasicMaterial map={tex} toneMapped={false} /></mesh>;
}
function HisModel({ model, onFly, h }: { model: NonNullable<RoomFiles["model"]>; onFly: (b: THREE.Box3) => void; h: number }) {
  const [obj, setObj] = useState<THREE.Object3D | null>(null);
  const [picked, setPicked] = useState<{ node: string; info: RegionInfo } | null>(null);
  const [w, setW] = useState(h);
  useEffect(() => { let live = true; loadModel(`objects/${model.file}`).then((o) => { if (!live) return; setW(fitToHeight(o, h)); setObj(o); }, (e) => console.warn("[objects] model failed", model.file, e)); return () => { live = false; }; }, [model.file, h]);
  const pick = (o: THREE.Object3D) => {
    let n: THREE.Object3D | null = o; while (n && !model.regions[n.name]) n = n.parent;
    if (!n) return;
    obj?.traverse((m) => { const mm = (m as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined; if (mm?.emissive) mm.emissive.set(m === n || m.parent === n ? "#7a4a10" : "#000000"); });
    setPicked({ node: n.name, info: model.regions[n.name] });
  };
  useEffect(() => {
    // own copies of the materials (so a pick can glow), and a floor on opacity: his see-through regions read as fog on a white room
    obj?.traverse((m) => { const mesh = m as THREE.Mesh; if (mesh.isMesh && !Array.isArray(mesh.material)) { const mm = (mesh.material as THREE.MeshStandardMaterial).clone(); if (mm.transparent) mm.opacity = Math.max(mm.opacity, 0.55); mesh.material = mm; } });
    const want = new URLSearchParams(location.search).get("pick"); if (obj && want) { const n = obj.getObjectByName(want); if (n) pick(n); }
  }, [obj]);
  return (
    <group>
      <mesh position={[0, -0.12, 0]} receiveShadow castShadow><cylinderGeometry args={[w * 0.56, w * 0.6, 0.24, 64]} /><meshStandardMaterial color={SHELF} roughness={0.85} /></mesh>
      <Turnable onFly={onFly} width={w} onPick={pick} spin={picked ? 0 : 0.18}>{obj && <primitive object={obj} />}</Turnable>
      {picked && <group position={[0, h + 1.6, 0.5]} scale={0.42}><RegionCard r={picked.info} /></group>}
      <group position={[-1.9, -0.45, w * 0.66 + 0.1]} scale={0.32}><Caption row={{ id: "m", room: "", kind: "model", file: "", title: "Your brain, region by region", source: "", licence: `from ${model.from.split("/").pop()}`, author: "click a region to read it", cost_usd: 0, how: "found" }} width={12} y={0} /></group>
    </group>
  );
}
// every file in the room (the manager approved the 4-card sample at 07:03); ?minis=N shows fewer
const MINIS_DEFAULT = 99;
// a warm paper pedestal for the room's centre object (floor-level origin since MT-Rooms 07:09)
const PED_H = 2.2;
function Pedestal() {
  return (
    <mesh position={[6.5, PED_H / 2, 0]} castShadow receiveShadow>
      <cylinderGeometry args={[2.6, 2.8, PED_H, 64]} />
      <meshStandardMaterial color={SHELF} roughness={0.85} />
    </mesh>
  );
}
function RoomFromFiles({ data, width, onFly, shelfRow, extras = [] }: { data: RoomFiles; width: number; onFly: (b: THREE.Box3) => void; shelfRow?: ObjRow; extras?: ObjRow[] }) {
  // the shelf fallback is used only when the room has no model or picture of his; every other row stands in the front row
  const shelfUsed = !data.model && !data.minis.some((m) => m.kind === "pic") ? shelfRow : undefined;
  const front = extras.filter((r) => r !== shelfUsed);
  const limit = Number(new URLSearchParams(location.search).get("minis") ?? MINIS_DEFAULT);
  const minis = data.minis.slice(0, limit);
  const keep = new Set(minis.map((_, i) => i));
  // Box (MT-Rooms 07:09): origin is floor level, x 0..width, everything under y 14 above it. Designed at width 13, scaled by u.
  // Rings (decide/NAV-DESIGN.md, manager 07:16): near ring at most 4 things, large and readable from the seat; middle ring the files
  // linked to those; far ring everything else, small, fading toward white. Links show only for the card being looked at.
  // MT-Rooms will export ringSlot(room, ring, index); until its contract is known these three arcs live inside this box.
  const u = width / 13;
  const deg = minis.map((_, i) => data.links.filter(([p, q]) => keep.has(p) && keep.has(q) && (p === i || q === i)).length);
  const order = minis.map((_, i) => i).sort((p, q) => deg[q] - deg[p] || p - q);
  const near = order.slice(0, 4);
  const linkedToNear = new Set(data.links.flatMap(([p, q]) => (near.includes(p) ? [q] : near.includes(q) ? [p] : [])));
  const middle = order.slice(4).filter((i) => linkedToNear.has(i)).slice(0, 10);
  const far = order.filter((i) => !near.includes(i) && !middle.includes(i));
  const ring = new Map<number, { p: [number, number, number]; w: number; fade: number }>();
  // near: two on each side of the centre object, at eye height, in front
  const NEAR_W = 2.6, nearSlots: [number, number][] = [[1.5, 5.3], [11.5, 5.3], [1.5, 2.6], [11.5, 2.6]];
  near.forEach((i, k) => ring.set(i, { p: [nearSlots[k][0], nearSlots[k][1], 1.6], w: NEAR_W, fade: 0 }));
  // middle and far: rows behind and above the centre object, smaller and further back
  const rows = (ids: number[], w: number, y0: number, z: number, fade: number, maxRows: number) => {
    const perRow = Math.max(1, Math.floor(13 / (w + 0.25)));
    const nRows = Math.min(maxRows, Math.ceil(ids.length / perRow));
    const ww = ids.length > perRow * maxRows ? Math.min(w, 13 / Math.ceil(ids.length / maxRows) - 0.2) : w;
    const per = Math.max(1, Math.ceil(ids.length / Math.max(1, nRows)));
    ids.forEach((i, k) => { const r = Math.floor(k / per), c = k % per, inRow = Math.min(per, ids.length - r * per), half = ww / 2 + 0.17;
      ring.set(i, { p: [Math.min(13 - half, Math.max(half, (c + 0.5) * (13 / inRow))), y0 + r * (ww * 0.72 + 0.3), z], w: ww, fade }); });
    return y0 + nRows * (ww * 0.72 + 0.3);
  };
  const midTop = rows(middle, 1.9, 7.8, -2.2, 0, 2);
  rows(far, 1.25, Math.max(midTop, 9.2), -5.6, 0.5, 3);
  const pos = minis.map((_, i) => ring.get(i)!.p);
  const face = (p: [number, number, number]) => Math.atan2(6.5 - p[0], 24 - p[2]); // turn toward a visitor about 24 units in front
  const [focus, setFocus] = useState<number | null>(null);
  const lines = useMemo(() => {
    const pts: number[] = [];
    if (focus !== null) for (const [p, q] of data.links) if ((p === focus || q === focus) && keep.has(p) && keep.has(q)) pts.push(...pos[p], ...pos[q]);
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3)); return g;
  }, [data, minis.length, width, focus]);
  return (
    <group scale={u}>
      <lineSegments geometry={lines}><lineBasicMaterial color="#cbbfa8" /></lineSegments>
      {minis.map((m, i) => { const r = ring.get(i)!; const h = (r.w * CARD_H) / CARD_W; return (
        <group key={m.from} position={r.p} rotation={[0, face(r.p), 0]} onPointerOver={() => setFocus(i)} onPointerOut={() => setFocus((f) => (f === i ? null : f))}>
          {m.kind === "pic" ? <PicCard m={m} w={r.w} pos={[0, 0, 0]} onFly={onFly} /> : <MiniCard m={m} w={r.w} pos={[0, 0, 0]} onFly={onFly} />}
          {r.fade > 0 && focus !== i && <mesh position={[0, 0, 0.02]} raycast={() => null} renderOrder={4}><planeGeometry args={[r.w + 0.32, h + 0.32]} /><meshBasicMaterial color="#f7f5f0" transparent opacity={r.fade} depthWrite={false} toneMapped={false} /></mesh>}
        </group>); })}
      <Pedestal />
      {front.map((r, i) => { const slot = 13 / Math.max(front.length, 4), s = Math.min(1, slot / 3.2); return (
        <group key={r.id} position={[(i + 0.5) * slot, 0, 3.2]} scale={s}>
          {r.kind === "image"
            ? <group position={[0, 1.6, 0]}><PicCard m={{ kind: "pic", from: r.from ?? r.source, md: r.from, file: r.file, title: r.title, tells: `${r.from ? "from " + r.from.split("/").pop() + " · " : ""}${r.how === "ai" ? "AI-made $" + r.cost_usd.toFixed(3) : r.licence + " · " + r.author}`, terms: [], table: [], x: 0, y: 0 }} w={2.4} pos={[0, 0, 0]} onFly={onFly} /></group>
            : r.kind === "model" ? <group scale={0.25}><Model row={r} onFly={onFly} /></group>
            : <group scale={0.25}><Shape row={r} onFly={onFly} /></group>}
        </group>); })}
      {data.model ? <group position={[6.5, PED_H, 0]}><HisModel model={data.model} onFly={onFly} h={4.6} /></group>
        : (() => { const first = data.minis.find((m) => m.kind === "pic"); if (first) return <group position={[6.5, PED_H + 2.1, 0]} rotation={[-0.06, 0, 0]}><PicCard m={first} w={5.4} pos={[0, 0, 0]} onFly={onFly} /></group>;
          // no model or picture of his: a found or AI-made picture made from one of his files, captioned with that file
          if (shelfUsed) return <group position={[6.5, PED_H + 2.1, 0]} rotation={[-0.06, 0, 0]}><PicCard m={{ kind: "pic", from: shelfUsed.from ?? "", md: shelfUsed.from, file: shelfUsed.file, title: shelfUsed.title, tells: `from ${(shelfUsed.from ?? "").split("/").pop()}${shelfUsed.how === "ai" ? ` · AI-made, $${shelfUsed.cost_usd.toFixed(3)}` : ` · ${shelfUsed.licence} · ${shelfUsed.author}`}`, terms: [], table: [], x: 0, y: 0 }} w={5.4} pos={[0, 0, 0]} onFly={onFly} /></group>;
          return null; })()}
    </group>
  );
}

// ---------- the shelf ----------
function slotWidth(r: ObjRow) {
  if (r.kind === "image") return PIC_H * (r.w && r.h ? r.w / r.h : 1) + 1.4;
  return 9;
}
export function RoomObjects({ room, origin, width, onFly }: { room: string; origin: [number, number, number]; width: number; onFly: (box: THREE.Box3) => void }): JSX.Element | null {
  useEffect(() => { listenForDrops(); mounted.push(room); return () => { const i = mounted.lastIndexOf(room); if (i >= 0) mounted.splice(i, 1); }; }, [room]);
  const extra = useDropped(room);
  const placed = usePlaced(room);
  const rows = useMemo(() => [...(MANIFEST as ObjRow[]).filter((r) => r.room === room), ...placed, ...extra], [room, extra, placed]);
  const files = useRoomFiles(room);
  if (!rows.length && !files) return null;
  // Pictures hang on the wall above the shelf; models and shapes stand on it. Each kind is spread evenly over the width.
  const pics = files ? [] : rows.filter((r) => r.kind === "image"), things = files ? [] : rows.filter((r) => r.kind !== "image");
  const place = (list: ObjRow[]) => {
    const total = list.reduce((s, r) => s + slotWidth(r), 0) + GAP * Math.max(0, list.length - 1);
    const scale = total > width ? width / total : 1;
    let x = (width - Math.min(total, width)) / 2;
    return list.map((r) => { const sw = slotWidth(r) * scale; const cx = x + sw / 2; x += sw + GAP * scale; return { r, cx, scale }; });
  };
  const SHELF_Y = 0, WALL_Y = SHELF_Y + 7.6;
  return (
    <group position={origin} onPointerOver={() => { lastRoom = room; }}>
      {files && <RoomFromFiles data={files} width={width} onFly={onFly} shelfRow={rows.find((r) => r.kind === "image")} extras={rows} />}
      {/* shelf board: warm paper colour, a thin lip, soft shadow under it */}
      {things.length > 0 && (
        <mesh position={[width / 2, SHELF_Y - 0.3, 1.8]} receiveShadow castShadow>
          <boxGeometry args={[width, 0.6, 7]} />
          <meshStandardMaterial color={SHELF} roughness={0.85} />
        </mesh>
      )}
      {place(things).map(({ r, cx, scale }) => (
        <group key={r.id} position={[cx, SHELF_Y, 1.8]} scale={scale}>
          {r.kind === "model" ? <Model row={r} onFly={onFly} /> : <Shape row={r} onFly={onFly} />}
        </group>
      ))}
      {place(pics).map(({ r, cx, scale }) => (
        <group key={r.id} position={[cx, WALL_Y, 0]} scale={scale}>
          <Picture row={r} onFly={onFly} />
        </group>
      ))}
    </group>
  );
}
