// Contract (do not change the signature; mounts it in every room):
// places the room's objects (found pictures, found or drawn 3D models) on a shelf that starts at `origin` and runs `width` units along +x.
// Data: ../objects/manifest.json = [{ id, room, kind: "image"|"model"|"shape", file, title, source, licence, author, cost_usd, how: "found"|"drawn"|"ai", spec? }]
// Files: objects/files/<file> (build.ts copies them to dist/objects/<file>, served at /objects/<file>).
// Order for every object, cheapest first: found by API (free, licensed) > drawn by code from a typed spec > AI-made picture > AI-made 3D (not yet).
// Drop a picture, a .glb or an image URL on the page: it appears on the shelf of the room last pointed at. Browser memory only; nothing is written to disk.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import * as THREE from "three";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import MANIFEST from "../objects/manifest.json";
import { LEGEND_NOTE, paintByVerdict } from "./verdictcolour";
import { REGION_ROOM, hexOfRegion, legendRows, neutralMini, regionCardLines, shadesOf, type CardLine } from "./regionwords";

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
function Turnable({ children, onFly, width, onPick, spin = 0.25 }: { children: React.ReactNode; onFly: (b: THREE.Box3) => void; width: number; onPick?: (o: THREE.Object3D, e: ThreeEvent<PointerEvent>) => void; spin?: number }) {
  const ref = useRef<THREE.Group>(null);
  const drag = useRef<{ x: number; moved: boolean } | null>(null);
  const touched = useRef(false);
  useFrame((_, dt) => { if (ref.current && !touched.current) ref.current.rotation.y += dt * spin; });
  return (
    <group ref={ref}
      onPointerDown={(e) => { e.stopPropagation(); touched.current = true; drag.current = { x: e.clientX, moved: false }; (e.target as Element)?.setPointerCapture?.(e.pointerId); }}
      onPointerMove={(e) => { if (!drag.current || !ref.current) return; const dx = e.clientX - drag.current.x; if (Math.abs(dx) > 2) drag.current.moved = true; ref.current.rotation.y += dx * 0.012; drag.current.x = e.clientX; }}
      onPointerUp={(e) => { const d = drag.current; drag.current = null; if (d && !d.moved && ref.current) { e.stopPropagation(); if (onPick) return onPick(e.object, e); onFly(new THREE.Box3().setFromObject(ref.current).expandByScalar(width * 0.3)); } }}>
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

// ---------- a shape drawn by code from a small typed spec ----------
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

// ---------- the room made FROM the user's files (objects/files/private/rooms.json, written by objects/rooms.ts; gitignored) ----------
// Every object here points at one of the user's files: a miniature per md file, laid out as a map (files sharing terms sit near, a thin line between),
// and the user's own model in front; clicking a region shows its name and the line about it from the user's regions file.
type Mini = { from: string; title: string; tells: string; terms: string[]; table: string[][]; x: number; y: number; kind?: "md" | "pic"; file?: string; w?: number; h?: number; md?: string };
type RegionInfo = { name: string; role: string; for_you: string; line: string; lineFrom: string; verdict?: string; trust?: string; trustLevel?: string };
type RoomFiles = { model: { file: string; from: string; title: string; regions: Record<string, RegionInfo> } | null; minis: Mini[]; links: [number, number, number][] };
let roomsP: Promise<Record<string, RoomFiles>> | null = null;
// files placed by placeFile (objects/lib.ts): their rows name the user's files, so they live in the gitignored private/placed.json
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
// compare: while two regions are shown side by side the rest of the room's cards step aside (calm: at most 5 things on screen).
let comparing = false; const cmpSubs = new Set<() => void>();
export const setComparingFlag = (v: boolean) => setComparing(v);
const setComparing = (v: boolean) => { if (v !== comparing) { comparing = v; cmpSubs.forEach((f) => f()); } };
export const useComparing = () => useSyncExternalStore((f) => { cmpSubs.add(f); return () => cmpSubs.delete(f); }, () => comparing);
// The md reader: window.__openMd flies to the room and opens the file (returns true when found).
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
// the user's own picture (svg/png/jpg in the room) as a card: the picture on paper, its name and the note line that names it below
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
const shrink = (b: THREE.Box3, k: number) => { const c = b.getCenter(new THREE.Vector3()), s = b.getSize(new THREE.Vector3()).multiplyScalar(k / 2); return new THREE.Box3(c.clone().sub(s), c.clone().add(s)); };
const NEAR_PX = 300; // narrower than this on screen, the model is too small to aim at
const CARD_WORLD = 4.6; // world width of a region card, one size for the single pick and the compare view
// A card sits on its bottom edge (the group origin), so it grows upward. The whole trust label is printed: its caveat is part of the verdict.
function RegionCard({ r }: { r: RegionInfo }) {
  const { tex, ratio } = useMemo(() => {
    const W = 1300, F = "-apple-system, Helvetica, sans-serif", P = 52, cv = document.createElement("canvas"); cv.width = W; cv.height = 1400;
    const c = cv.getContext("2d")!; c.textBaseline = "top";
    const rows: [string, string, number, number][] = []; // [text, font, colour index, line height]
    const add = (text: string, font: string, col: string, lh: number, max: number) => { c.font = font; for (const l of wrap(c, text, W - P * 2, max)) rows.push([l, font, col, lh]); };
    // v2 rule (regionwords.ts): the lean verdict always travels with its trust label; a region with no lean says so in neutral
    // words.
    const style: Record<CardLine["kind"], [string, string, number, number]> = {
      name: [`650 78px ${F}`, INK, 98, 2], role: [`46px ${F}`, "#5f5a51", 60, 2], verdict: [`600 50px ${F}`, INK, 66, 1],
      trust: [`600 46px ${F}`, "#5f5a51", 62, 2], label: [`italic 44px ${F}`, "#5f5a51", 58, 16], from: [`32px ${F}`, MUTED, 44, 1] };
    const lines = regionCardLines(r);
    for (const l of lines) { if (l.kind === "verdict" || l.kind === "from") rows.push(["", "", INK, 14]); const [font, col, lh, max] = style[l.kind]; add(l.text, font, col, lh, max); }
    // test hook (read-only): the words this card drew, by region name; nothing leaves the page
    const hook = window as unknown as { __tfCardLines?: Record<string, string[]> }; hook.__tfCardLines = { ...(hook.__tfCardLines ?? {}), [r.name]: rows.map((x) => x[0]).filter(Boolean) };
    const H = P + rows.reduce((s, x) => s + x[3], 0) + 20; cv.height = H;
    c.fillStyle = PAPER; c.fillRect(0, 0, W, H); c.strokeStyle = "#d9cdb6"; c.lineWidth = 5; c.strokeRect(2, 2, W - 4, H - 4); c.textBaseline = "top";
    let y = P; for (const [text, font, col, lh] of rows) { if (text) { c.font = font; c.fillStyle = col; c.fillText(text, P, y); } y += lh; }
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return { tex: t, ratio: H / W };
  }, [r]);
  return <mesh renderOrder={3} position={[0, (CARD_WORLD * ratio) / 2, 0]}><planeGeometry args={[CARD_WORLD, CARD_WORLD * ratio]} /><meshBasicMaterial map={tex} toneMapped={false} /></mesh>;
}
const GLOW = "#7a4a10"; // the pick glow, one colour for the single view and both compare copies
const isIn = (m: THREE.Object3D, n: THREE.Object3D) => { for (let p: THREE.Object3D | null = m; p; p = p.parent) if (p === n) return true; return false; };
// One copy of the user's model for the compare view: the chosen region lit and turned to face the room, everything else a faint ghost.
function CompareCopy({ model, node, h, x, onClear, tag }: { model: NonNullable<RoomFiles["model"]>; node: string; h: number; x: number; onClear: () => void; tag: string }) {
  const [obj, setObj] = useState<THREE.Object3D | null>(null);
  const [turn, setTurn] = useState(0);
  const gref = useRef<THREE.Group>(null);
  useEffect(() => {
    let live = true;
    loadModel(`objects/${model.file}`).then((o) => {
      if (!live) return; fitToHeight(o, h); o.updateMatrixWorld(true);
      const n = o.getObjectByName(node);
      if (n) {
        const c = new THREE.Box3().setFromObject(n).getCenter(new THREE.Vector3()); setTurn(-Math.atan2(c.x, c.z));
        // v2 rule: every part keeps its VERDICT colour (never the file's own); the picked region is lit by a glow on top, the same on both copies
        const shades = shadesOf(model.regions); paintByVerdict(o as never, model.regions, (r) => hexOfRegion(shades, r));
        o.traverse((m) => { const mesh = m as THREE.Mesh; if (!mesh.isMesh || Array.isArray(mesh.material)) return; const mm = mesh.material as THREE.MeshStandardMaterial;
          if (isIn(m, n)) { mm.transparent = false; mm.opacity = 1; mm.emissive?.set(GLOW); mm.depthWrite = true; mesh.renderOrder = 2; }
          else { mm.transparent = true; mm.opacity = 0.1; mm.depthWrite = false; mm.emissive?.set("#000000"); mesh.castShadow = false; } });
      }
      setObj(o);
    }, (e) => console.warn("[objects] compare copy failed", node, e));
    return () => { live = false; };
  }, [model.file, node, h]);
  useEffect(() => { (window as unknown as { __tfCopies?: Record<string, THREE.Object3D | null> }).__tfCopies = { ...((window as unknown as { __tfCopies?: Record<string, THREE.Object3D | null> }).__tfCopies ?? {}), [tag]: gref.current }; });
  return <group position={[x, 0, 0]}><Turnable onFly={() => {}} width={h} onPick={() => onClear()} spin={0}><group ref={gref} rotation={[0, turn, 0]}>{obj && <primitive object={obj} />}</group></Turnable></group>;
}
// The full trust label is on the region card (one click).
function useVerdictLegend(visible: () => boolean, regions: Record<string, RegionInfo>) {
  const { gl } = useThree();
  const el = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const d = document.createElement("div"); d.dataset.tf = "verdict-legend";
    d.style.cssText = "position:fixed;left:22px;bottom:92px;z-index:9;display:none;box-sizing:border-box;padding:10px 14px 11px;border:1px solid #d9cdb6;border-radius:8px;background:rgba(251,249,244,.96);color:#2b2a27;font:15px/1.35 -apple-system,Helvetica,sans-serif;pointer-events:auto;max-width:420px";
    const line = (text: string, px: number, color: string) => { const p = document.createElement("div"); p.textContent = text; p.style.cssText = `font-size:${px}px;color:${color};white-space:normal`; return p; };
    // v2 rule: each colour carries its trust label beside it, every time the model is on screen (never only behind a click);
    // the labels come from the regions as drawn, so every coloured region's label is on one of these rows
    d.appendChild(line("Lean verdict and its trust label", 15, "#6f6a60"));
    const rowsEl = document.createElement("div"); rowsEl.style.cssText = "display:grid;grid-template-columns:auto minmax(0,1fr);column-gap:10px;row-gap:3px;margin:6px 0 5px;font-size:16px;align-items:start";
    const rowEls: { verdict: string; hex: string; trust: string[]; el: HTMLElement }[] = [];
    for (const l of legendRows(regions)) {
      const c = document.createElement("span"); c.style.cssText = "display:inline-flex;align-items:center;gap:7px;white-space:nowrap"; c.dataset.tf = "verdict-row"; c.dataset.verdict = l.verdict;
      const dot = document.createElement("i"); dot.style.cssText = `display:inline-block;width:14px;height:14px;border-radius:50%;background:${l.hex}`;
      const t = document.createElement("span"); t.textContent = l.verdict; t.dataset.tf = "verdict-name"; t.style.color = "#2b2a27"; c.append(dot, t);
      const tl = document.createElement("span"); tl.textContent = l.trust.length ? l.trust.join(" · ") : "not in this model"; tl.dataset.tf = "verdict-trust"; tl.style.cssText = "color:#5f5a51;white-space:normal;overflow-wrap:anywhere";
      rowsEl.append(c, tl); rowEls.push({ ...l, el: tl });
    }
    d.appendChild(rowsEl);
    const trust = line("a lead, never proven", 17, "#6f6a60"); trust.dataset.tf = "verdict-trust-line"; d.appendChild(trust);
    d.appendChild(line("Click a region for its full trust label.", 14, "#8a8478"));
    document.body.appendChild(d); el.current = d;
    const W = window as unknown as { __tfLegend?: () => unknown };
    W.__tfLegend = () => { const r = d.getBoundingClientRect(), t = trust.getBoundingClientRect(); return { verdicts: rowEls.map((l) => ({ verdict: l.verdict, hex: l.hex })), rows: rowEls.map((l) => { const b = l.el.getBoundingClientRect(); return { verdict: l.verdict, hex: l.hex, trust: l.trust, text: l.el.textContent, fontPx: parseFloat(getComputedStyle(l.el).fontSize), rect: { x: b.x, y: b.y, w: b.width, h: b.height } }; }), text: d.innerText, note: LEGEND_NOTE, shown: d.style.display !== "none", rect: { x: r.x, y: r.y, w: r.width, h: r.height }, trust: { text: trust.textContent, fontPx: parseFloat(getComputedStyle(trust).fontSize), h: t.height }, view: { w: innerWidth, h: innerHeight } }; };
    return () => { d.remove(); delete W.__tfLegend; };
  }, [regions]);
  useFrame(() => { const d = el.current; if (d) { const v = visible() ? "block" : "none"; if (d.style.display !== v) d.style.display = v; } });
  void gl;
}
function HisModel({ model, onFly, h }: { model: NonNullable<RoomFiles["model"]>; onFly: (b: THREE.Box3) => void; h: number }) {
  const [obj, setObj] = useState<THREE.Object3D | null>(null);
  // picks: [A] shows one region as before; [A, B] is the compare view. A pick of A again, Esc, or a click on a copy clears.
  const [picks, setPicks] = useState<string[]>([]);
  const [w, setW] = useState(h);
  const { camera, size, scene } = useThree();
  const compare = picks.length === 2;
  const root = useRef<THREE.Group>(null);
  // shown whenever any part of the coloured model (or its compare copies) is in the view: its box crosses the screen, not only its middle
  const legendBox = useMemo(() => new THREE.Box3(), []);
  useVerdictLegend(() => {
    if (!obj || !root.current) return false; root.current.updateWorldMatrix(true, true); legendBox.setFromObject(root.current); if (legendBox.isEmpty()) return false;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, front = false;
    for (const x of [legendBox.min.x, legendBox.max.x]) for (const y of [legendBox.min.y, legendBox.max.y]) for (const z of [legendBox.min.z, legendBox.max.z]) {
      const p = new THREE.Vector3(x, y, z).project(camera); if (p.z < 1) front = true; x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
    return front && x1 > -1 && x0 < 1 && y1 > -1 && y0 < 1;
  }, model.regions);
  useEffect(() => { let live = true; loadModel(`objects/${model.file}`).then((o) => { if (!live) return; setW(fitToHeight(o, h)); setObj(o); }, (e) => console.warn("[objects] model failed", model.file, e)); return () => { live = false; }; }, [model.file, h]);
  const regionOf = (o: THREE.Object3D) => { let n: THREE.Object3D | null = o; while (n && !model.regions[n.name]) n = n.parent; return n; };
  const centreOf = (n: THREE.Object3D) => { n.updateWorldMatrix(true, true); return new THREE.Box3().setFromObject(n).getCenter(new THREE.Vector3()).project(camera); };
  // The region picked is the one whose middle sits nearest the pointer among all regions the ray passes through, so a small region under a big
  // see-through neighbour is still reachable from the seat, where the whole model is a couple of hundred pixels wide.
  const pick = (o: THREE.Object3D, e?: ThreeEvent<PointerEvent>) => {
    let n = regionOf(o);
    // From the seat the whole model is about a hundred pixels wide, too small to aim at a region: the first click on it brings the camera close (no pick yet).
    if (obj && picks.length === 0) {
      obj.updateWorldMatrix(true, true); const bx = new THREE.Box3().setFromObject(obj), xs: number[] = [];
      for (const x of [bx.min.x, bx.max.x]) for (const y of [bx.min.y, bx.max.y]) for (const z of [bx.min.z, bx.max.z]) xs.push(new THREE.Vector3(x, y, z).project(camera).x);
      if (((Math.max(...xs) - Math.min(...xs)) / 2) * size.width < NEAR_PX) { onFly(shrink(bx, 0.6)); return; }
    }
    if (e && obj) {
      const seen = new Map<string, THREE.Object3D>();
      for (const it of e.intersections) { const q = regionOf(it.object); if (q && isIn(q, obj)) seen.set(q.name, q); }
      const ds = [...seen.values()].map((q) => { const c = centreOf(q); return [q, Math.hypot((c.x - e.pointer.x) * (size.width / size.height), c.y - e.pointer.y)] as const; });
      const best = Math.min(...ds.map((x) => x[1])); n = ds.find((x) => x[1] === best)?.[0] ?? n;
    }
    if (!n) return;
    const name = n.name;
    setPicks((p) => (p.length === 1 ? (p[0] === name ? [] : [p[0], name]) : [name]));
  };
  const clear = () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); setPicks([]); }; // a click on a copy clears the way Esc does, so the room's camera goes back too
  useEffect(() => { setComparing(compare); return () => setComparing(false); }, [compare]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector(".reader, .drawing-full")) setPicks([]); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, []);
  // glow on the user's model follows the first pick
  useEffect(() => {
    const n = picks.length === 1 ? obj?.getObjectByName(picks[0]) : null;
    obj?.traverse((m) => { const mm = (m as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined; if (mm?.emissive) mm.emissive.set(n && isIn(m, n) ? GLOW : "#000000"); });
  }, [picks, obj]);
  useEffect(() => {
    // v2 rule: own copies of the materials (so a pick can glow), coloured by each region's lean verdict and never by the file's own colours;
    // see-through parts get one fixed opacity, so no colour or opacity can encode a number
    // test hook (read-only): the colour and opacity actually on each region's drawn materials
    if (obj) { const shades = shadesOf(model.regions); paintByVerdict(obj as never, model.regions, (r) => hexOfRegion(shades, r));
      (window as unknown as { __tfColours?: () => unknown }).__tfColours = () => { const drawn: Record<string, { hex: string; opacity: number; map: boolean }[]> = {};
        obj.traverse((m) => { const mesh = m as THREE.Mesh; if (!mesh.isMesh || Array.isArray(mesh.material)) return; const q = regionOf(m); if (!q) return; const mm = mesh.material as THREE.MeshStandardMaterial; (drawn[q.name] ??= []).push({ hex: "#" + mm.color.getHexString(), opacity: mm.opacity, map: !!mm.map }); });
        return { drawn }; }; }
    const q = new URLSearchParams(location.search), want = q.get("pick"), want2 = q.get("pick2"); if (obj && want) { const n = obj.getObjectByName(want); if (n) { const n2 = want2 ? obj.getObjectByName(want2) : null; setPicks(n2 ? [want, want2!] : [want]); } }
  }, [obj]);
  const infoA = picks[0] ? model.regions[picks[0]] : null, infoB = picks[1] ? model.regions[picks[1]] : null;
  const CH = 3.0, CX = 2.45, CARD_H = 4.6; // compare copies: smaller, side by side; CARD_H is the room reserved for a card
  // on opening the compare view the camera comes to it, so the cards read from the seat
  useEffect(() => {
    if (!compare || !root.current) return; const g = root.current; g.updateWorldMatrix(true, true); const box = new THREE.Box3();
    for (const x of [-CX - CARD_WORLD / 2, CX + CARD_WORLD / 2]) for (const y of [-0.1, CH + 0.3 + CARD_H]) box.expandByPoint(g.localToWorld(new THREE.Vector3(x, y, 0.5)));
    onFly(shrink(box, 0.72));
  }, [compare]);
  // one region picked alone shows its card above the model; when the camera is too close for the card to fit, it comes back just far enough
  // that the model and the card are both on screen (the card was drawn above the top of the view)
  useEffect(() => {
    if (picks.length !== 1 || !root.current) return; const g = root.current; g.updateWorldMatrix(true, true);
    const top = g.localToWorld(new THREE.Vector3(0, h + 0.5 + CARD_H, 0.5)).project(camera), bot = g.localToWorld(new THREE.Vector3(0, -0.1, 0.5)).project(camera);
    if (top.y < 0.92 && bot.y > -0.98) return;
    const box = new THREE.Box3(); for (const x of [-CARD_WORLD / 2, CARD_WORLD / 2]) for (const y of [-0.1, h + 0.5 + CARD_H]) box.expandByPoint(g.localToWorld(new THREE.Vector3(x, y, 0.5)));
    onFly(shrink(box, 0.8));
  }, [picks.length === 1 ? picks[0] : ""]);
  // test hooks (read-only): where regions and compare parts are on screen; nothing leaves the page
  const hooks = useRef<() => unknown>(() => null); hooks.current = () => {
    const proj = (v: THREE.Vector3) => { const p = v.clone().project(camera); return { x: Math.round(((p.x + 1) / 2) * size.width), y: Math.round(((1 - p.y) / 2) * size.height) }; };
    const cp = (window as unknown as { __tfCopies?: Record<string, THREE.Object3D | null> }).__tfCopies ?? {};
    const parts = compare ? (["A", "B"] as const).map((k, i) => { const g = cp[k]; const nm = picks[i]; const n = g?.getObjectByName(nm); g?.updateWorldMatrix(true, true);
      return { tag: k, node: nm, name: model.regions[nm]?.name, region: n ? proj(new THREE.Box3().setFromObject(n).getCenter(new THREE.Vector3())) : null, card: model.regions[nm] ? model.regions[nm].verdict ?? "none" : null }; }) : [];
    const cardAt = (x: number) => (root.current ? proj(root.current.localToWorld(new THREE.Vector3(x, CH + 0.3 + 0.9, 0.5))) : null);
    // on-screen width of one card, and what that makes of the 37 px italic body text of its 1300 px canvas
    const cw = root.current ? Math.abs(proj(root.current.localToWorld(new THREE.Vector3(-CX + CARD_WORLD / 2, CH + 0.3, 0.5))).x - proj(root.current.localToWorld(new THREE.Vector3(-CX - CARD_WORLD / 2, CH + 0.3, 0.5))).x) : 0;
    const pc = infoA ? { node: picks[0], verdict: infoA.verdict ?? null, trust: infoA.trust ?? null } : null;
    const one = picks.length === 1 && root.current && infoA ? { ...proj(root.current.localToWorld(new THREE.Vector3(0, h + 0.5 + 0.9, 0.5))), verdict: infoA.verdict ?? null, trust: infoA.trust ?? null, trustLevel: infoA.trustLevel ?? null } : null;
    return { picks, compare, parts, one, pickCard: pc, cardTrust: [infoA, infoB].map((i) => (i ? { verdict: i.verdict ?? null, trust: i.trust ?? null } : null)), cards: compare ? [cardAt(-CX), cardAt(CX)] : [], cardPx: cw, bodyPx: Math.round((cw / 1300) * 44 * 10) / 10, size: { w: size.width, h: size.height } };
  };
  useEffect(() => {
    const W = window as unknown as { __tfCompare?: () => unknown; __tfPickables?: () => unknown };
    W.__tfCompare = () => hooks.current();
    W.__tfPickables = () => {
      // regions a click at their own middle reaches: the middle projects inside the view and the ray through it passes through the region
      if (!obj) return [];
      const rc = new THREE.Raycaster(), out: { node: string; x: number; y: number }[] = []; obj.updateMatrixWorld(true);
      const targets: THREE.Object3D[] = []; obj.traverse((m) => { if ((m as THREE.Mesh).isMesh) targets.push(m); });
      for (const node of Object.keys(model.regions)) { const n = obj.getObjectByName(node); if (!n) continue; const c = centreOf(n); if (Math.abs(c.x) > 1 || Math.abs(c.y) > 1) continue;
        rc.setFromCamera(new THREE.Vector2(c.x, c.y), camera); if (rc.intersectObjects(targets, false).some((h) => regionOf(h.object)?.name === node)) out.push({ node, x: Math.round(((c.x + 1) / 2) * size.width), y: Math.round(((1 - c.y) / 2) * size.height) }); }
      return out;
    };
    return () => { delete W.__tfCompare; delete W.__tfPickables; };
  }, [obj, model, camera, size, scene]);
  return (
    <group ref={root}>
      {!compare && <mesh position={[0, -0.12, 0]} receiveShadow castShadow><cylinderGeometry args={[w * 0.56, w * 0.6, 0.24, 64]} /><meshStandardMaterial color={SHELF} roughness={0.85} /></mesh>}
      {!compare && <Turnable onFly={onFly} width={w} onPick={pick} spin={picks.length || new URLSearchParams(location.search).get("still") ? 0 : 0.18}>{obj && <primitive object={obj} />}</Turnable>}
      {picks.length === 1 && infoA && <group position={[0, h + 0.5, 0.5]}><RegionCard r={infoA} /></group>}
      {compare && infoA && infoB && (<>
        <CompareCopy model={model} node={picks[0]} h={CH} x={-CX} onClear={clear} tag="A" />
        <CompareCopy model={model} node={picks[1]} h={CH} x={CX} onClear={clear} tag="B" />
        <group position={[-CX, CH + 0.3, 0.5]}><RegionCard r={infoA} /></group>
        <group position={[CX, CH + 0.3, 0.5]}><RegionCard r={infoB} /></group>
      </>)}
      <group position={compare ? [-CX, -0.35, 0.8] : [-1.9, -0.45, w * 0.66 + 0.1]} scale={0.32}><Caption row={{ id: "m", room: "", kind: "model", file: "", title: compare ? "Two regions side by side" : "Region by region", source: "", licence: `from ${model.from.split("/").pop()}`, author: compare ? "Esc or a click clears" : picks.length === 1 ? "click a second region to compare" : "click a region, then another, to compare", cost_usd: 0, how: "found" }} width={12} y={0} /></group>
    </group>
  );
}
// every file in the room; ?minis=N shows fewer
const MINIS_DEFAULT = 99;
// a warm paper pedestal for the room's centre object
const PED_H = 2.2;
function Pedestal() {
  return (
    <mesh position={[6.5, PED_H / 2, 0]} castShadow receiveShadow>
      <cylinderGeometry args={[2.6, 2.8, PED_H, 64]} />
      <meshStandardMaterial color={SHELF} roughness={0.85} />
    </mesh>
  );
}
function RoomFromFiles({ room, data, width, onFly, shelfRow, extras = [] }: { room: string; data: RoomFiles; width: number; onFly: (b: THREE.Box3) => void; shelfRow?: ObjRow; extras?: ObjRow[] }) {
  // the shelf fallback is used only when the room has no model or picture of the user's; every other row stands in the front row
  const shelfUsed = !data.model && !data.minis.some((m) => m.kind === "pic") ? shelfRow : undefined;
  const front = extras.filter((r) => r !== shelfUsed);
  const limit = Number(new URLSearchParams(location.search).get("minis") ?? MINIS_DEFAULT);
  const minis = useMemo(() => data.minis.slice(0, limit).map((m) => (room === REGION_ROOM ? neutralMini(m) : m)), [data, limit, room]);
  const keep = new Set(minis.map((_, i) => i));
  // test hook (read-only): the table header each file card draws
  useEffect(() => { (window as unknown as { __tfMiniHeads?: string[][] }).__tfMiniHeads = minis.map((m) => m.table[0] ?? []); }, [minis]);
  // Box: origin is floor level, x 0..width, everything under y 14 above it. Designed at width 13, scaled by u.
  // Rings: near ring at most 4 things, large and readable from the seat; middle ring the files
  // linked to those; far ring everything else, small, fading toward white. Links show only for the card being looked at.
  // These three arcs live inside this box.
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
  const cmp = useComparing();
  const lines = useMemo(() => {
    const pts: number[] = [];
    if (focus !== null) for (const [p, q] of data.links) if ((p === focus || q === focus) && keep.has(p) && keep.has(q)) pts.push(...pos[p], ...pos[q]);
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3)); return g;
  }, [data, minis.length, width, focus]);
  return (
    <group scale={u}>
      {!cmp && <lineSegments geometry={lines}><lineBasicMaterial color="#cbbfa8" /></lineSegments>}
      {!cmp && minis.map((m, i) => { const r = ring.get(i)!; const h = (r.w * CARD_H) / CARD_W; return (
        <group key={m.from} position={r.p} rotation={[0, face(r.p), 0]} onPointerOver={() => setFocus(i)} onPointerOut={() => setFocus((f) => (f === i ? null : f))}>
          {m.kind === "pic" ? <PicCard m={m} w={r.w} pos={[0, 0, 0]} onFly={onFly} /> : <MiniCard m={m} w={r.w} pos={[0, 0, 0]} onFly={onFly} />}
          {r.fade > 0 && focus !== i && <mesh position={[0, 0, 0.02]} raycast={() => null} renderOrder={4}><planeGeometry args={[r.w + 0.32, h + 0.32]} /><meshBasicMaterial color="#f7f5f0" transparent opacity={r.fade} depthWrite={false} toneMapped={false} /></mesh>}
        </group>); })}
      {!cmp && <Pedestal />}
      {front.map((r, i) => { const slot = 13 / Math.max(front.length, 4), s = Math.min(1, slot / 3.2); return (
        <group key={r.id} position={[(i + 0.5) * slot, 0, 3.2]} scale={s}>
          {r.kind === "image"
            ? <group position={[0, 1.6, 0]}><PicCard m={{ kind: "pic", from: r.from ?? r.source, md: r.from, file: r.file, title: r.title, tells: `${r.from ? "from " + r.from.split("/").pop() + " · " : ""}${r.how === "ai" ? "AI-made $" + r.cost_usd.toFixed(3) : r.licence + " · " + r.author}`, terms: [], table: [], x: 0, y: 0 }} w={2.4} pos={[0, 0, 0]} onFly={onFly} /></group>
            : r.kind === "model" ? <group scale={0.25}><Model row={r} onFly={onFly} /></group>
            : <group scale={0.25}><Shape row={r} onFly={onFly} /></group>}
        </group>); })}
      {data.model ? <group position={[6.5, PED_H, 0]}><HisModel model={data.model} onFly={onFly} h={4.6} /></group>
        : (() => { const first = data.minis.find((m) => m.kind === "pic"); if (first) return <group position={[6.5, PED_H + 2.1, 0]} rotation={[-0.06, 0, 0]}><PicCard m={first} w={5.4} pos={[0, 0, 0]} onFly={onFly} /></group>;
          // no model or picture of the user's: a found or AI-made picture made from one of the user's files, captioned with that file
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
      {files && <RoomFromFiles room={room} data={files} width={width} onFly={onFly} shelfRow={rows.find((r) => r.kind === "image")} extras={rows} />}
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
