// OWNED BY MT-Forms. Contract (do not change the signature; MT-Rooms mounts it on a room's wall):
// draws the thinking forms for `topic` on a wall panel whose top-left corner is `origin`, `width` x `height` units, facing +z.
// Drawings come from typed specs in ../forms-specs/*.json drawn by ./formdraw.ts; a form without a spec is labelled "not drawn yet".
// Top: up to 16 large drawings for the topic (one per drawing kind first, so no two look alike). Bottom: one stack per family;
// click a stack to fly to it and fill the wall with that family's forms; click a drawing to fly to it.
import { useMemo, useState } from "react";
import * as THREE from "three";
import type { ThreeEvent } from "@react-three/fiber";
import FORMS from "./gen/forms.json";
import DRAWN from "../forms-specs/drawn.gen.json";
import ROOMS from "./gen/forms-rooms.json"; // room specs filled with the words of his files; written by forms-specs/validate.ts, gitignored
import { drawForm, paintCanvas, W, H, INK, MUTED, PAPER, ACCENT, type Spec } from "./formdraw";

type Form = { id: string; name: string; family: string; shape: string };
const ALL = FORMS as Form[];
// library specs: public (committed) plus his own 12 (private, delivered inside the gitignored rooms file under room "_library")
const SPECS = new Map([...(DRAWN as Spec[]), ...(ROOMS as Spec[]).filter((s) => s.room === "_library")].map((s) => [s.id, s]));
const FAMILY_NAMES: Record<string, string> = {
  "own-forms": "Your own forms", "visual-form": "Visual forms", "mental-model": "Mental models", "strategy-market": "Strategy and markets", "planning-execution": "Planning and doing",
  reasoning: "Reasoning", creativity: "Creativity", decision: "Decisions", "learning-memory": "Learning and memory", communication: "Communication",
  diagnosis: "Diagnosis", systems: "Systems", "science-method": "Science method", forecasting: "Forecasting",
};
const FAMILIES = Object.keys(FAMILY_NAMES).filter((f) => ALL.some((x) => x.family === f));
const FONT = "-apple-system, 'Helvetica Neue', Helvetica, Arial, sans-serif";
const SCALE = 0.8; // texture is 960 x 720 px

const texCache = new Map<string, THREE.CanvasTexture>();
function tex(key: string, paint: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const hit = texCache.get(key); if (hit) return hit;
  const cv = document.createElement("canvas"); cv.width = W * SCALE; cv.height = H * SCALE;
  const ctx = cv.getContext("2d")!; ctx.scale(SCALE, SCALE); paint(ctx);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; texCache.set(key, t); return t;
}
const ROOM_SPECS = (ROOMS as Spec[]).filter((s) => s.room !== "_library");
function roomTexture(s: Spec): THREE.CanvasTexture { return tex(`room:${s.room}:${s.id}`, (ctx) => paintCanvas(ctx, drawForm(s).ops)); }
function formTexture(f: Form): THREE.CanvasTexture {
  const s = SPECS.get(f.id);
  return tex(f.id, (ctx) => {
    if (s) { paintCanvas(ctx, drawForm(s, s.title ?? f.name).ops); return; }
    ctx.fillStyle = PAPER; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = INK; ctx.font = `600 64px ${FONT}`; ctx.textAlign = "center"; ctx.fillText(f.name.length > 30 ? f.name.slice(0, 29) + "…" : f.name, W / 2, H / 2 - 20);
    ctx.fillStyle = MUTED; ctx.font = `40px ${FONT}`; ctx.fillText("not drawn yet", W / 2, H / 2 + 60);
  });
}
function stackTexture(family: string, drawn: number, total: number): THREE.CanvasTexture {
  // a stack is read from across the room: the family name only, large, on two lines, and the honest drawn count
  return tex(`stack:${family}:${drawn}`, (ctx) => {
    ctx.fillStyle = PAPER; ctx.fillRect(0, 0, W, H); ctx.textAlign = "center";
    const words = (FAMILY_NAMES[family] ?? family).split(" "), half = Math.ceil(words.length / 2), lines = words.length > 2 ? [words.slice(0, half).join(" "), words.slice(half).join(" ")] : [words.join(" ")];
    ctx.fillStyle = INK; ctx.font = `600 150px ${FONT}`;
    lines.forEach((l, i) => ctx.fillText(l, W / 2, H / 2 - (lines.length - 1) * 85 + i * 170, W - 80));
    ctx.fillStyle = drawn ? ACCENT : MUTED; ctx.font = `96px ${FONT}`; ctx.fillText(`${drawn} / ${total}`, W / 2, H - 110);
  });
}

// Grid that makes n tiles of aspect 4:3 as large as possible inside w x h.
function fit(n: number, w: number, h: number, gap: number) {
  let best = { cols: 1, rows: n, tw: 0 };
  for (let cols = 1; cols <= n; cols++) { const rows = Math.ceil(n / cols); const tw = Math.min((w - gap * (cols - 1)) / cols, ((h - gap * (rows - 1)) / rows) * (W / H)); if (tw > best.tw) best = { cols, rows, tw }; }
  return { ...best, th: best.tw * (H / W) };
}

function Tile({ texture, pos, w, h, onPick, lift = 0.02 }: { texture: THREE.Texture; pos: [number, number, number]; w: number; h: number; onPick?: (e: ThreeEvent<MouseEvent>) => void; lift?: number }) {
  return (
    <group position={pos}>
      <mesh position={[0, -h * 0.012, -0.004]}><planeGeometry args={[w * 1.01, h * 1.02]} /><meshBasicMaterial color="#d9d2c4" transparent opacity={0.55} toneMapped={false} /></mesh>
      <mesh position={[0, 0, lift]} onClick={onPick} onPointerOver={(e) => { e.stopPropagation(); document.body.style.cursor = onPick ? "pointer" : ""; }} onPointerOut={() => (document.body.style.cursor = "")}>
        <planeGeometry args={[w, h]} /><meshBasicMaterial map={texture} toneMapped={false} />
      </mesh>
    </group>
  );
}

export function FormsWall(props: { topic: string; origin: [number, number, number]; width: number; height: number; onFly: (box: THREE.Box3) => void }): JSX.Element | null {
  const { topic, origin, width, height, onFly } = props;
  const [family, setFamily] = useState<string | null>(null);
  const gap = Math.min(width, height) * 0.025;
  const topH = height * 0.74, stackH = height - topH - gap;
  // Top: only drawings made from the files of this room (his rule: a drawing is here because it shows what a file here holds).
  // A picked family stack swaps in that family's library forms instead.
  const room = useMemo(() => ROOM_SPECS.filter((s) => s.room === topic || s.room?.split("/").pop() === topic).slice(0, 16), [topic]);
  const forms = useMemo(() => family ? ALL.filter((f) => f.family === family).sort((a, b) => Number(SPECS.has(b.id)) - Number(SPECS.has(a.id))).slice(0, 16) : [], [family]);
  const tiles: { key: string; t: THREE.Texture }[] = family ? forms.map((f) => ({ key: f.id, t: formTexture(f) })) : room.map((s) => ({ key: `${s.room}:${s.id}`, t: roomTexture(s) }));
  const g = fit(Math.max(tiles.length, 1), width, topH, gap);
  const gridW = g.cols * g.tw + (g.cols - 1) * gap, x0 = (width - gridW) / 2;
  const fly = (e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); onFly(new THREE.Box3().setFromObject(e.object)); };
  const fams = FAMILIES.map((f) => { const list = ALL.filter((x) => x.family === f); return { f, total: list.length, drawn: list.filter((x) => SPECS.has(x.id)).length, top: list.find((x) => SPECS.has(x.id)) }; });
  const sw = Math.min((width - gap * (fams.length - 1)) / fams.length, stackH * 0.8 * (W / H)), sh = sw * (H / W), sx0 = (width - (fams.length * sw + (fams.length - 1) * gap)) / 2;
  return (
    <group position={origin}>
      {tiles.map((tl, i) => {
        const c = i % g.cols, r = Math.floor(i / g.cols);
        return <Tile key={tl.key} texture={tl.t} w={g.tw} h={g.th} pos={[x0 + c * (g.tw + gap) + g.tw / 2, -(r * (g.th + gap) + g.th / 2), 0]} onPick={fly} />;
      })}
      {fams.map((s, i) => {
        const x = sx0 + i * (sw + gap) + sw / 2, y = -(topH + gap + stackH / 2), active = s.f === family;
        return (
          <group key={s.f} position={[x, y + (active ? sh * 0.08 : 0), 0]}>
            {[2, 1].map((k) => <mesh key={k} position={[k * sw * 0.035, k * sh * 0.05, -0.01 * k]}><planeGeometry args={[sw, sh]} /><meshBasicMaterial color={k === 1 ? "#eee8dc" : "#e4ddcf"} toneMapped={false} /></mesh>)}
            <Tile texture={stackTexture(s.f, s.drawn, s.total)} w={sw} h={sh} pos={[0, 0, 0]} onPick={(e) => { setFamily(active ? null : s.f); fly(e); }} />
          </group>
        );
      })}
    </group>
  );
}

// ---------- Free-standing sheets (manager 07:09: "there is no wall" in some rooms; drawings stand anywhere in depth) ----------
// Keys: a room drawing is "<room>::<library id>" (e.g. "Thinking/Brain::treemap"); a library form is its plain id.
const ROOM_BY_KEY = new Map(ROOM_SPECS.map((s) => [`${s.room}::${s.id}`, s]));
/** Keys of the drawings made from the files of the room `topic` ("Brain" or "Thinking/Brain"), in spec order. */
export function roomFormIds(topic: string): string[] {
  return ROOM_SPECS.filter((s) => s.room === topic || s.room?.split("/").pop() === topic).map((s) => `${s.room}::${s.id}`);
}
function sheetTexture(id: string): THREE.CanvasTexture | null {
  const r = ROOM_BY_KEY.get(id); if (r) return roomTexture(r);
  const f = ALL.find((x) => x.id === id); return f ? formTexture(f) : null;
}
const EDGE = new THREE.MeshStandardMaterial({ color: "#e7e0d2", roughness: 0.9 });
/** One drawing as a thick paper board, centred on `position`, turned `rotationY` radians, `width` units wide (height = width * 3/4).
 *  Front face carries the drawing; the board has real depth so it reads as an object in the room, not a decal. */
export function FormSheet(props: { id: string; position: [number, number, number]; rotationY?: number; width: number; onFly: (box: THREE.Box3) => void }): JSX.Element | null {
  const { id, position, rotationY = 0, width, onFly } = props;
  const t = useMemo(() => sheetTexture(id), [id]);
  const mats = useMemo(() => t ? [EDGE, EDGE, EDGE, EDGE, new THREE.MeshBasicMaterial({ map: t, toneMapped: false }), EDGE] : null, [t]);
  if (!mats) return null;
  const h = width * (H / W), d = Math.max(width * 0.025, 0.02);
  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      <mesh material={mats} castShadow receiveShadow
        onClick={(e) => { e.stopPropagation(); onFly(new THREE.Box3().setFromObject(e.object)); }}
        onPointerOver={(e) => { e.stopPropagation(); document.body.style.cursor = "pointer"; }} onPointerOut={() => (document.body.style.cursor = "")}>
        <boxGeometry args={[width, h, d]} />
      </mesh>
    </group>
  );
}
