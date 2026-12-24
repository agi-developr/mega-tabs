// Mounted by src/bubble.tsx inside its Canvas.
// What is in the bubble: the room file's things, each a tight paper tile of its own kind (src/inroomtiles.ts), the user's drawing, and lines between things.
// B4 press on a thing and drag: it slides over the floor; release saves it (by:him, pinned) through the door's /move.
// B5 the Draw button or P: a drag draws a line in 3D; Z removes the last line; Esc leaves drawing. Saved through /strokes.
// N1 N (or the Note button) starts a note at the spot in front of the user: the user types, Enter keeps it as a tile, Esc drops it. Saved through /his.
// N2 a click on the user's own note while it is in focus edits it; X removes the focused thing the user made (archived by the door), U puts it back.
// N3 kinds: note/file/text, picture (image), sound (voice: plays on a click in focus, stops on Back), diagram (drawing), model (stands on nothing: no pedestal since).
// N4 G in focus on a note that has a room drawing stands that drawing beside it; G again takes it away (saved: x3d.drawing).
// Room file: aidoor/rooms/<Space>/Bubble.room.json (gitignored). Door: aidoor/serve-door.ts on 127.0.0.1:5183 (?door= overrides).
import { bubbleKey } from "./bubblekey";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import * as THREE from "three";
import { edgeK, inArrival, inFitView } from "./edgefade";
import { Line } from "@react-three/drei";
import { useFrame, useThree, flushSync, type ThreeEvent } from "@react-three/fiber";
import { StageScenery, type SceneryPiece } from "./stagescenery";
import { bodyOf, isFit, liftOf, modelLoader, standModel, shortName, MODEL_LIFT, MODEL_SIDE, NAME_Y, NAME_H } from "./modelfit";
import { clipTime, reducedMotion, restart } from "./liftclock";
import { ringSlot, type Ring } from "../aidoor/rings";
import { pathOf } from "./pathbar";
import { TopicLights, TopicLine, litForTopic, routeOf, standName, topicSeen, type TopicRoute } from "./topicroom3d";   // what a topic's room draws its own way
import { lookDown } from "./topicline";
import { WordTable } from "./wordtable";
import { sheetH, TABLE_K } from "./tablesheet";
import { keepWithin, placeInView, MODEL_PTS, WALL, layoutOf, type Thing as PlaceThing } from "../aidoor/bubblegeom";
import { Xyz3D } from "./xyz3d";
import { FormVol, standsVol, volFront, sysGo } from "./formvol3d";
import { formFoot, type Foot } from "./formfoot";
import { previewOn, firstInside } from "./previewcard";   // flag preview-card: the open-a-thing card beside the focused thing
import { PreviewCard } from "./previewcard3d";
import { BACK_ID } from "./systemvol";
import { VolCube, volRow, volFlagOn, useVolTable } from "./vol3d";
import { bigFlagOn, sheetRow, setSheetSeen, miniature } from "./sheet2d";   // Co-work slice 2 (flag big-table): a big 2D table; flag off, a dims 2 table draws as a plain titled tile and none of this runs   // Co-work slice 1 (flag vol-table): a volumetric table; flag off, a table thing draws as a plain titled tile and none of this runs
import { gridFace, tableOf, bigTable, tableFace, noteFace, pileFace, linkFace, gateFace, pictureFace, pictureFaceNow, pendingFace, soundFace, videoFace, drawingFace, drawnTitle, specFor, TILE_W, INK, PAPER, type Face } from "./inroomtiles";
import { drawForm, headingOf, paintCanvas, W as FW, H as FH, type Spec } from "./formdraw";
import { keep } from "./wake";
import { isLiveModel, sliderRow, SLIDER_ROOM } from "./modellive";
import { faceMark, lineOpacity } from "./bubblemark";
import { PID } from "./bubbleai";
import { wordsOnScreen } from "./wordscreen";

const DOOR = new URLSearchParams(location.search).get("door") || "http://127.0.0.1:5183";
/** A tile's height from how far it stands from the seat: nearer is lower, further is higher (2.6 at 7, 3.2 at 9, 4.0 at 11.5, 5.1 at 15).
 *  Things brought or written near the user sit in the free band under the seeded tiles. */
export const cardY = (a: [number, number]) => 4.0 + Math.min(Math.max((Math.hypot(a[0], a[1]) - 11.5) * 0.32, -1.45), 1.6);
/** A tile near the user is drawn smaller, so on screen it is at most ~1.3× a seeded inner tile; 1 from 8.85 out. */
export const tileScale = (a: [number, number]) => Math.min(1, Math.max(0.55, Math.hypot(a[0], a[1]) / 8.85));
/** a tile faces the user's view direction, not the user's eye point, so its baseline
 *  lies along the view's right axis and reads level on screen at any width, pitch and distance; it stays upright. One rule for the tile, the draft,
 *  the free-spot boxes and the probe boxes. yaw: the tile group's rotation.y; x: the tile's own right axis on the floor [x, z]. */
/**  a tile stands parallel to the user's screen. It copies the view's pitch as well as its yaw (YXZ, no roll), turned about its own centre (cardY), so its
 *  face lies in a plane parallel to the image plane and projects as an exact rectangle with level words anywhere in view. up: the tile's up axis in
 *  the world (the camera's up); every corner the free-spot boxes, the seat boosts and the probe build comes from facePt, the same rule as the drawn tile. */
const FACE_DIR = new THREE.Vector3(), FACE_E = new THREE.Euler(0, 0, 0, "YXZ");
export const faceOf = (cam: THREE.Camera) => { cam.getWorldDirection(FACE_DIR); let dx = FACE_DIR.x, dz = FACE_DIR.z; const l = Math.hypot(dx, dz);
  const pitch = Math.asin(THREE.MathUtils.clamp(FACE_DIR.y, -1, 1));
  if (l < 1e-6) { dx = 0; dz = -1; } else { dx /= l; dz /= l; } const yaw = Math.atan2(-dx, -dz), q = new THREE.Quaternion().setFromEuler(FACE_E.set(pitch, yaw, 0, "YXZ"));
  return { yaw, pitch, q, x: [-dz, dx] as [number, number], up: new THREE.Vector3(0, 1, 0).applyQuaternion(q) }; };
/** A point on a tile's face: the tile at a on the floor, centre height cy; dx along its right axis, dy along its up axis (both world units). */
export const facePt = (f: ReturnType<typeof faceOf>, a: [number, number], cy: number, dx: number, dy: number, out = new THREE.Vector3()) =>
  out.set(a[0] + f.x[0] * dx + f.up.x * dy, cy + f.up.y * dy, a[1] + f.x[1] * dx + f.up.z * dy);
/** L1: every tile face is turned in scene.onBeforeRender, after every useFrame (the walk, the focus glide), from the very camera
 *  of that render; never in a frame of its own. FACES holds the face groups; the scene hook is set once by BubbleThings. */
const FACES = new Set<THREE.Object3D>();
const FACE_BY_ID = new Map<string, THREE.Object3D>();   // probe only: the drawn face group of a tile, to measure its title on screen
const useFace3 = (ref: RefObject<THREE.Object3D | null>, id?: string) => useEffect(() => { const g = ref.current; if (!g) return; FACES.add(g); if (id) FACE_BY_ID.set(id, g);
  return () => { FACES.delete(g); if (id && FACE_BY_ID.get(id) === g) FACE_BY_ID.delete(id); }; });
// the face group sits at its thing's floor point; it turns about (0, pivot, 0), the tile's centre, so the tile's centre (and the lines drawn to it) never move
const PIV = new THREE.Vector3();
export const turnFaces = (cam: THREE.Camera) => { const f = faceOf(cam);
  for (const g of FACES) { if (g.userData.reach) { standName(g, cam, f); continue; } if (g.rotation.y === f.yaw && g.rotation.x === f.pitch) continue; const cy = (g.userData.pivot as number) ?? 0;
    g.rotation.set(f.pitch, f.yaw, 0, "YXZ"); PIV.set(0, cy, 0).applyQuaternion(f.q); g.position.set(-PIV.x, cy - PIV.y, -PIV.z); g.updateMatrixWorld(true); } };
/** a topic's table, drawn as a stack of sheets (src/wordtable.tsx) at its own size. */
const isWords = (n: { x3d?: { table?: { words?: boolean } } }) => !!n.x3d?.table?.words && volFlagOn();
/** R6: one place for a tile's scale by node. */
const scaleOf = (n: { id?: string; x3d?: { face?: string; table?: { words?: boolean } } }, a: [number, number]) => (isWords(n) ? TABLE_K : n.x3d?.face === "gate" ? 1 : tileScale(a) * ((n.id && SEAT_BOOST.get(n.id)) || 1));
/** C: at the seat a note's words read at least 16 px tall on screen at every room width;
 *  where they would not, that tile draws larger until they do; nothing changes where they already read 16 or more. Measured from the seat pose
 *  (eye 5 up, pitch -0.12, the room's yaw) with the live fov and window, by the smallest font on the face as drawn up the tile at its middle. */
const SEAT_BOOST = new Map<string, number>(), WORD_MIN = 16.2, BOOST_MAX = 1.6;
const seatBoosts = (things: { id: string; x3d?: { kind?: string; face?: string } }[], atOf: (n: any) => [number, number], fov: number, W: number, H: number) => {
  const cam = new THREE.PerspectiveCamera(fov, W / Math.max(H, 1), 0.1, 400); cam.position.set(0, 5, 0);
  cam.rotation.set(-0.12, (Number(new URLSearchParams(location.search).get("yaw") ?? 0) * Math.PI) / 180, 0, "YXZ"); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
  const q = faceOf(cam).q, out = new Map<string, number>();   // the seat tile as drawn, leaning with the seat's pitch
  const px = (p: THREE.Vector3) => { const v = p.clone().project(cam); return v.z < 1 && Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1 ? [((v.x + 1) / 2) * W, ((1 - v.y) / 2) * H] : null; };
  for (const n of things) { if (n.x3d?.kind === "model" || n.x3d?.face === "gate") continue;   /* every tile with words the user reads; gates keep their own size */ const min = FACE_MIN.get(n.id); if (!min) continue;
    const a = atOf(n), fw = (min / 1024) * CARD_W * tileScale(a), y = cardY(a), c = new THREE.Vector3(a[0], y, a[1]);
    const p0 = px(c), p1 = px(c.clone().add(new THREE.Vector3(0, fw, 0).applyQuaternion(q))); if (!p0 || !p1) continue;   // only what the user sees from the seat
    const h = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]); if (h > 0 && h < WORD_MIN) out.set(n.id, Math.min(BOOST_MAX, Math.round((WORD_MIN / h) * 1000) / 1000)); }
  return out; };
const KEEP_IN = 31, MAX_Y = 14, CARD_W = TILE_W, CARD_H = 3, CARD_Y = 4.3, MODEL_H = MODEL_SIDE, BESIDE = CARD_W + 0.4;

type X3D = { table?: { id: string; file: string; dims: number; size: number[]; title: string; words?: boolean; first?: number; more?: string }; lift?: number; play?: boolean; frame?: "line" | string[]; nameAt?: number; stage?: boolean; nameMove?: [number, number]; bright?: string[]; kind: string; at?: [number, number]; ring?: Ring; slot?: number; src?: string; turn?: number; fit?: [number, number, number]; title?: string; sub?: string; preview?: string; strokes?: number[][]; by?: string; pinned?: boolean; act?: number; body?: string; url?: string; host?: string; action?: string; spec?: Spec; drawing?: boolean; labelAt?: "under" | "beside"; label?: string; face?: string; gate?: string; gateName?: string; state?: string; made?: { rung: string; source: string; licence: string; author: string; cost_usd: number; full?: Record<string, string> } };
type BNode = { id: string; type: string; file?: string; text?: string; label?: string; x3d?: X3D };
type BEdge = { id: string; fromNode: string; toNode: string; label?: string; x3d?: { by?: string; path?: number[][]; flow?: boolean } };
type BDoc = { nodes: BNode[]; edges?: BEdge[]; "x-aidoor": { rev: number; path?: unknown; topic?: { title?: unknown; scenery?: SceneryPiece[] } } };
type Props = { room: string; seat: [number, number, number]; radius: number; navLock: (locked: boolean) => void; onOpen: (path: string) => boolean };
type Writer = { id?: string; was?: string; at: [number, number]; text: string; save?: [number, number]; side?: "left" | "right" };
const W_ = window as unknown as Record<string, unknown>;
/** each pile's note count as its folder holds it now (the door reads the folder); a file added to the folder later shows here within 10 s. */
const PILE_COUNT = new Map<string, number>();
const pileUrl = (key: string, id: string, count: boolean) => `${DOOR}/pile?room=${encodeURIComponent(key)}&id=${encodeURIComponent(id)}${count ? "&count=1" : ""}&t=${Date.now()}`;
/** R4: a click on a drawing already in focus shows it fitted to the whole window (no scrolling; its 26 px floor is about
 *  22 px at 1440×757); a click on it zooms to 1:1 (26 px, scrolls), again fits. Esc or a click closes it; nothing else moves,
 *  the user's view stays exactly where it was (keys are swallowed while it is open). */
/** The system part id (systemvol.ts) on the clicked mesh or one of its parents, if any. */
function sysPartOf(o: THREE.Object3D | null | undefined): string | undefined { for (let x = o; x; x = x.parent) if (typeof x.userData?.sysPart === "string") return x.userData.sysPart; return undefined; }
function openDrawingFull(spec: Spec, title?: string, full?: Record<string, string>) {
  if (document.querySelector(".drawing-full")) return;
  const wrap = document.createElement("div"); wrap.className = "drawing-full"; wrap.setAttribute("role", "dialog"); wrap.setAttribute("aria-label", (spec.title ?? "Drawing") + ". Esc closes.");
  Object.assign(wrap.style, { position: "fixed", inset: "0", zIndex: "30", background: "#fbf9f4", overflow: "hidden", display: "grid", placeItems: "center", cursor: "zoom-out" });
  const live = isLiveModel(spec as { kind?: string; live?: unknown });   // B-min: a live model with the models switch on gets its slider row under the drawing
  if (live) wrap.style.paddingBottom = SLIDER_ROOM + "px";
  // a note drawn as a system: each section's whole heading beside its pill, as real text in a column at the right (the canvas fits what is left)
  const rows: { pill: string; head: string; sub: boolean }[] = [];
  if (full && (spec as { kind?: string }).kind === "system") { const walk = (layers: { parts: { id: string; l: string; inside?: { layers: unknown[] } }[] }[], sub: boolean) => { for (const ly of layers) for (const p of ly.parts) { if (full[p.id]) rows.push({ pill: p.l, head: full[p.id], sub }); if (p.inside) walk(p.inside.layers as never, true); } }; walk((spec as unknown as { layers: never[] }).layers, false); }
  const sideW = rows.length ? Math.round(Math.min(560, Math.max(340, innerWidth * 0.26))) : 0;
  if (sideW) wrap.style.gridTemplateColumns = `1fr ${sideW}px`;
  const fit = Math.min((innerWidth - 16 - sideW) / FW, (innerHeight - 16 - (live ? SLIDER_ROOM : 0)) / FH), k = fit, dpr = Math.min(devicePixelRatio || 1, 2), cv = document.createElement("canvas");
  cv.width = Math.round(FW * k * dpr); cv.height = Math.round(FH * k * dpr); Object.assign(cv.style, { width: FW * k + "px", height: FH * k + "px", margin: "8px", background: PAPER });
  const c = cv.getContext("2d")!; c.scale(k * dpr, k * dpr); paintCanvas(c, drawForm(spec, drawnTitle(spec, title ?? "")).ops); wrap.appendChild(cv);
  if (sideW) { const col = document.createElement("div"); col.className = "drawing-headings"; Object.assign(col.style, { height: "100%", boxSizing: "border-box", overflowY: "auto", padding: "56px 20px 20px 12px", font: "20px/1.35 system-ui, sans-serif", color: "#1d1a14", cursor: "default", textAlign: "left", alignSelf: "stretch" });
    for (const r of rows) { const row = document.createElement("div"); Object.assign(row.style, { margin: r.sub ? "0 0 6px 18px" : "10px 0 6px", fontSize: r.sub ? "17px" : "20px", overflowWrap: "anywhere" });
      const head = document.createElement("span"); head.textContent = r.head;
      if (r.pill.trim().toLowerCase() === r.head.trim().toLowerCase()) { Object.assign(head.style, { fontWeight: "600" }); row.append(head); }   // the pill's short label is the whole heading: print it once, not "Goal Goal"
      else { const pill = document.createElement("span"); pill.textContent = r.pill; Object.assign(pill.style, { display: "inline-block", background: "#e9e2d2", borderRadius: "10px", padding: "0 8px", marginRight: "8px", fontWeight: "600", fontSize: "0.85em" }); row.append(pill, head); }
      col.appendChild(row); }
    col.addEventListener("click", (e) => e.stopPropagation()); wrap.appendChild(col); } (wrap as unknown as { scale: number }).scale = k;
  if (live) { cv.dataset.live = "1"; wrap.appendChild(sliderRow(spec as Parameters<typeof sliderRow>[0], (next) => {
    c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, cv.width, cv.height); c.restore(); paintCanvas(c, drawForm(next as Spec, drawnTitle(next as Spec, title ?? "")).ops); })); }
  const close = () => { wrap.remove(); removeEventListener("keydown", key, true); };
  const key = (e: KeyboardEvent) => { e.stopImmediatePropagation(); if (e.key !== "Escape" && (e.target as HTMLElement)?.tagName === "INPUT") return; e.preventDefault(); if (e.key === "Escape") close(); };   // a slider keeps its arrow keys
  // a click on the drawing zooms it to 1:1 (26 px text, scrolls); again fits it; a click beside it closes
  cv.style.cursor = "zoom-in"; cv.addEventListener("click", (e) => { e.stopPropagation(); const one = (wrap as unknown as { scale: number }).scale !== 1, z = one ? 1 : fit;
    (wrap as unknown as { scale: number }).scale = z; cv.style.width = FW * z + "px"; cv.style.height = FH * z + "px"; wrap.style.overflow = one ? "auto" : "hidden"; wrap.style.placeItems = one ? "start center" : "center"; cv.style.cursor = one ? "zoom-out" : "zoom-in"; });
  const bk = document.createElement("button"); bk.className = "homebtn"; bk.textContent = "‹ Back"; bk.title = "Back to the room (Esc)"; bk.style.opacity = "1"; bk.style.zIndex = "31"; wrap.appendChild(bk);   // the way back is on screen; its click closes through the wrap
  wrap.addEventListener("click", close); wrap.addEventListener("wheel", (e) => e.stopPropagation(), { passive: true }); wrap.addEventListener("pointerdown", (e) => e.stopPropagation());
  addEventListener("keydown", key, true); document.body.appendChild(wrap);
}
const FOOT = new Map<string, Foot>();   // a form with a board: its drawn width and bottom and top (world units from cardY), for placement and the link foot
const TILE_H = new Map<string, number>(); // each tile face's world height, for the probe's screen boxes
let TILE_SEEN = () => {};   // BubbleThings re-reads its lines when a tile height arrives (set below)
/** where a note the user writes may stand, tried in this order at each turn from straight ahead (the smallest turn wins).
 *  7-12 as before; then nearer 6 and 5.5 and further 14-20 before any place out of view. Nearest 5.5: below about 4.9 a tile stops shrinking
 *  with nearness (tileScale floor 0.55) and grows on screen; from 5.5 to 8.85 it draws the same size as at 7, only lower. Every place must still
 *  be whole in view and overlap no box on screen (so it never stands in front of a thing the user sees) and keep 4.2 on the floor from every thing. */
const WRITE_AT = [7, 8.5, 10, 12, 6, 14, 5.5, 16, 18, 20];
const focusId = () => ((W_.__bubbleFocus as (() => string | null) | undefined)?.() ?? null);   // read every frame, so no allocation

const base = (p?: string) => (p ?? "").split("/").pop() ?? "";
const isAI = (n: BNode) => faceMark(n); // the AI's marks live in the data only (x3d.by, act, made); every face is drawn as the user's (src/bubblemark.ts)
const placeOf = (n: BNode): [number, number] | null => {
  if (n.x3d?.at) return n.x3d.at;
  if (n.x3d?.ring && Number.isInteger(n.x3d.slot)) { const s = ringSlot(n.x3d.ring, n.x3d.slot!); return [Math.round(s.x * 100) / 100, Math.round(s.z * 100) / 100]; }
  return null;
};

// ---------------------------------------------------------------- the door
function useDoor(key: string, from: string) {
  const [doc, setDoc] = useState<BDoc | null>(null);
  const [down, setDown] = useState(false);
  const docRef = useRef<BDoc | null>(null), docFor = useRef(""), hold = useRef(false), last = useRef("");
  // force: a write's own read after it lands, taken even while the next write holds (else that write would send a stale rev)
  const pull = async (force = false) => {
    try {
      const r = await fetch(`${DOOR}/doc?room=${encodeURIComponent(key)}&from=${encodeURIComponent(from)}&t=${Date.now()}`, { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      const t = await r.text(); setDown(false);
      if (t !== last.current && (force || !hold.current)) { last.current = t; docRef.current = JSON.parse(t); docFor.current = key; setDoc(docRef.current); }
    } catch { setDown(true); }
  };
  useEffect(() => {
    last.current = ""; void pull(); const h = setInterval(() => { if (!hold.current) void pull(); }, 5000);   // a fallback only; the AI part's door tick pulls at once when the rev moves (was 1.5 s)
    const now = () => { if (!hold.current) void pull(); }; addEventListener("megatabs:bubble-pull", now); // fires this when the rev moves
    return () => { clearInterval(h); removeEventListener("megatabs:bubble-pull", now); };
  }, [key]);
  /** One rev-checked write; body may be a function of the current doc, so a retry after a stale rev rebuilds it from what is on disk now. */
  // Writes go one at a time: two notes kept quickly in a row both sent the same rev, the door refused the second (409) and its retry raced
  // the next one, so from the 3rd note on the user's notes were lost (probe-notes12, fast typing: 2 of 12 saved). Each write now waits for the last one
  // and its read, so it always sends the rev on disk.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const writeNow = async (path: string, body: Record<string, unknown> | ((d: BDoc | null) => Record<string, unknown>), onFail?: (why?: string) => void) => {
    for (let i = 0; i < 3; i++) {
      const rev = docRef.current?.["x-aidoor"].rev ?? 0, b = typeof body === "function" ? body(docRef.current) : body;
      const r = await fetch(DOOR + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ room: key, rev, ...b }) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) { hold.current = false; await pull(true); return j; }
      if (r.status !== 409) { console.warn("[bubblethings] door refused", path, j); onFail?.(typeof j?.error === "string" ? j.error : undefined); hold.current = false; await pull(true); return null; }   // the door's own reason reaches the caller
      hold.current = false; await pull(true);
    }
    onFail?.(); hold.current = false; await pull(true); return null;
  };
  const write = (path: string, body: Record<string, unknown> | ((d: BDoc | null) => Record<string, unknown>), onFail?: (why?: string) => void) => {
    const run = queue.current.then(() => writeNow(path, body, onFail));
    queue.current = run.catch(() => {});
    return run;
  };
  return { doc, down, write, hold };
}

/** a write the room refused says so in one calm line for 4 s, in the hint's place (drops, ink, notes, X and U alike). */
function sayLine(t: string) {
  let el = document.querySelector<HTMLDivElement>(".bubble-drop-say");
  if (!el) { el = document.createElement("div"); el.className = "bubble-drop-say caption"; Object.assign(el.style, { zIndex: "20", pointerEvents: "none" }); document.body.appendChild(el); }
  el.textContent = t; el.style.display = ""; clearTimeout(Number(el.dataset.t)); el.dataset.t = String(window.setTimeout(() => { el!.style.display = "none"; }, 4000));
}
const refused = (what: string) => (why?: string) => sayLine(why && /^(nothing|not taken out|this room is full)/i.test(why) ? why[0].toUpperCase() + why.slice(1) : `${what}: ${why ?? "the room did not answer"}`);

// ---------------------------------------------------------------- what a thing looks like
const gltf = new Map<string, Promise<{ scene: THREE.Object3D; animations: THREE.AnimationClip[] }>>();
// which srcs loaded and which failed, so the make line never says a thing landed when it shows nothing
const LOADS = ((window as unknown as { __bubbleLoads?: { ok: Set<string>; bad: Set<string> } }).__bubbleLoads ??= { ok: new Set(), bad: new Set() });
/** a model as drawn, as outline points [x, y, z, …] from its group origin (its pedestal ring and the
 *  outermost points of its meshes in 82 directions), by src. Every box, whole, free and place rule reads a model by these (bubblegeom pts). */
const MODEL_OUTLINE = new Map<string, number[]>();
const DIRS = [[0, 1, 0], [0, -1, 0], ...[-60, -30, 0, 30, 60].flatMap((el) => Array.from({ length: 16 }, (_, i) => { const a = (i * Math.PI) / 8, e = (el * Math.PI) / 180; return [Math.cos(e) * Math.cos(a), Math.sin(e), Math.cos(e) * Math.sin(a)]; }))];
/** ring: with the footprint ring; a stage's thing has none, it is as big as it is drawn. */
function outlineOf(o: THREE.Object3D, up = 0, ringed = true): number[] {
  o.updateMatrixWorld(true); const best = DIRS.map(() => ({ d: -Infinity, p: [0, 0, 0] })), v = new THREE.Vector3();
  o.traverse((m) => { const mesh = m as THREE.Mesh, pos = mesh.isMesh ? (mesh.geometry.getAttribute("position") as THREE.BufferAttribute | undefined) : undefined; if (!pos) return;
    const step = Math.max(1, Math.floor(pos.count / 60000));
    for (let i = 0; i < pos.count; i += step) { v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      for (let k = 0; k < DIRS.length; k++) { const d = v.x * DIRS[k][0] + v.y * DIRS[k][1] + v.z * DIRS[k][2]; if (d > best[k].d) best[k] = { d, p: [v.x, v.y, v.z] }; } } });
  const ring = Array.from({ length: 24 }, (_, i) => [Math.cos((i * Math.PI) / 12) * 2.45, Math.sin((i * Math.PI) / 12) * 2.45]).flatMap(([x, z]) => [x, up, z, x, up + 0.24, z]);   // the model's footprint ring for placing and framing (r 2.45, floor to 0.24): invisible since, no pedestal is drawn
  return [...(ringed ? ring : []), ...best.filter((b) => b.d > -Infinity).flatMap((b) => b.p)];
}
/** A model thing as drawn: its outline once loaded; the pedestal cylinder (bubblegeom MODEL_PTS) before. */
export const modelPts = (n: BNode) => { const src = n.x3d?.src ?? "", pts = MODEL_OUTLINE.get(src), deg = n.x3d?.turn; if (!pts || !deg) return pts ?? MODEL_PTS;
  const key = src + "@" + deg; let q = MODEL_OUTLINE.get(key); if (q) return q;   // a topic's model stands turned to the seat, its outline with it
  const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180); q = pts.map((v, i) => (i % 3 === 0 ? v * c + pts[i + 2] * s : i % 3 === 2 ? v * c - pts[i - 2] * s : v)); MODEL_OUTLINE.set(key, q); return q; };
/** A loaded model's width and depth as it stands unturned. */
const modelBase = (o: THREE.Object3D): { w: number; h: number; d: number } => { const s = new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3()); return { w: s.x, h: s.y, d: s.z }; };
/** fit: the thing's mark (src/modelfit.ts); topic: it is also lit and named as a topic's room does. */
function useModel(src?: string, fit?: unknown, topic = false, up = 0, stage = false) {
  const marked = isFit(fit);
  const [obj, setObj] = useState<THREE.Object3D | null>(null);
  useEffect(() => {
    if (!src) return; let live = true;
    if (!gltf.has(src)) gltf.set(src, new Promise((res, rej) => modelLoader().load(src, (g) => res({ scene: g.scene, animations: g.animations }), undefined, rej)));
    gltf.get(src)!.then((s) => {
      if (!live) return; const o = s.scene.clone(true); o.animations = s.animations;
      standModel(o, fit, up);
      MODEL_OUTLINE.set(src, outlineOf(o, up, !stage));
      o.traverse((m) => { const mesh = m as THREE.Mesh; if (mesh.isMesh) { mesh.castShadow = true; if (!Array.isArray(mesh.material)) { const mm = (mesh.material as THREE.MeshStandardMaterial).clone(); mm.transparent = false; mm.opacity = 1; mm.depthWrite = true; mm.alphaTest = 0; mesh.material = mm; /* solid regions: see-through ones sorted wrong against the fog */ } } });
      if (topic) { litForTopic(o); o.userData.base = modelBase(o); }
      setObj(o); LOADS.ok.add(src);
    }, (e) => { LOADS.bad.add(src); console.warn("[bubblethings] model failed", src, e); });
    return () => { live = false; };
  }, [src, marked, topic, up, stage]);
  return obj;
}
/** the address of a link card, only when it is https with no login (checked again at click time: the room file is written by an AI and could be doctored). */
export const safeLink = (v: unknown): URL | null => { if (typeof v !== "string" || v.length > 2000) return null; try { const u = new URL(v); return u.protocol === "https:" && !u.username && !u.password && !!u.hostname ? u : null; } catch { return null; } };
/** A new tab with no opener: the extension's tab API in the extension (a refusal or a throw is reported by `fail`), window.open (noopener, noreferrer: it returns null by design) in the dev page. */
const openLink = (href: string, fail: () => void) => { const c = (globalThis as unknown as { chrome?: { tabs?: { create?: (o: { url: string; active: boolean }) => unknown } } }).chrome;
  if (c?.tabs?.create) { try { const r = c.tabs.create({ url: href, active: true }); if (!r) fail(); else if (typeof (r as Promise<unknown>).then === "function") (r as Promise<unknown>).then((t) => { if (!t) fail(); }, fail); } catch { fail(); } }
  else window.open(href, "_blank", "noopener,noreferrer"); };
/** the address each link card's caption last named (the caption and the click must agree on it). */
const SHOWN = new Map<string, string>();
/** files: the line under a file square's name: its type word and its size ("PDF · 1.2 MB", "file · 640 B"). */
export const fileLine = (ext?: string, size?: number) => { const n = Number(size) || 0, sz = n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`; return `${ext ? ext.toUpperCase() : "file"} · ${sz}`; };
/** The face of a tile for any kind but the model; a picture is null until it has loaded. */
/** TITLE: the words of every note tile at rest, 112 px on the 1024 px face. */
const TITLE = 112, HIS = 112;
const FACE_FOOT = new Map<string, string>(), FACE_CUT = new Map<string, string>(), FACE_MIN = new Map<string, number>(), FACE_HEAD = new Map<string, [number, number]>();   // R1: each tile's smallest text in canvas px, for the probe's screen-px read
function useFace(n: BNode, playing: boolean, focused: boolean, at: [number, number], quiet = false): Face | null {
  const k = n.x3d?.kind ?? "text", ai = isAI(n), src = n.x3d?.src ?? "";
  const sync = useMemo(() => {
    if (k === "image" || k === "model" || k === "video") return null;
    if (k === "voice") return soundFace(n.x3d?.title || base(src), playing, ai, focused);
    if (k === "pile") return pileFace(n.x3d?.title || n.text || "a pile", PILE_COUNT.get(n.id) ?? Number(n.x3d?.count ?? 0), ai);   // one stack, its count read from the folder now
    if (k === "link") return linkFace(n.x3d?.title || n.text || "link", n.x3d?.host || "", n.x3d?.action || "", ai);   // title, domain, the agent-action line under it, all as plain canvas text
    if (k === "attachment") { const a = at, d = Math.hypot(a[0], cardY(a) - 5, a[1]), min = Math.min(TITLE, Math.ceil((20 * d) / (1.755 * scaleOf(n, a))));   // files: name, then its type and size, always (the same word-size rule as a note)
      return noteFace(n.x3d?.title || n.x3d?.name || "file", fileLine(n.x3d?.ext, n.x3d?.size), { size: TITLE, min, lines: 3 }); }
    if (k === "table" && n.x3d?.table && (n.x3d.table.dims === 2 ? bigFlagOn() : volFlagOn())) return { ...noteFace(n.x3d.title || n.x3d.table.title || "table", "", { lines: 1 }), ...(isWords(n) ? { min: 0 } : {}), h: isWords(n) ? sheetH(n.x3d.table.size[0]) : TILE_W * 1.05 };   // Co-work slice 1: a volumetric table's box is a square the cube stands in (its title is drawn by the cube)
    if (k === "drawing" && n.x3d?.spec) return drawingFace(n.x3d.spec, n.x3d.title || n.x3d.spec.title || "a drawing", ai, focused);
    const tg = n.x3d?.tag ? { tag: String(n.x3d.tag).slice(0, 24) } : {};   // its category, quiet on the tile (note faces)
    if (k === "note" && n.x3d?.by === "him") return noteFace(n.text ?? "", "", { lines: 4, size: HIS, ...tg });
    if (n.x3d?.face === "gate") return gateFace(n.x3d.gate ?? "", n.x3d.gateName ?? "", n.x3d.title ?? n.text ?? "", n.x3d.state ?? "unknown", ai, quiet); // gate tiles (line 4: quiet = name and status edge only)
    const words = n.x3d?.title ?? (n.file ? base(n.file) : n.text ?? n.label ?? "");
    const tb = n.x3d?.body ? tableOf(n.x3d.body) : null; if (bigTable(tb)) { TABLE_DIMS.set(n.id, [tb.length - 1, Math.max(...tb.map((r) => r.length))]); return tableFace(words, tb); }   // the miniature
    TABLE_DIMS.delete(n.id);
    // the footer (folder · date) only while the tile is in focus: at rest the header already says where the user is
    // S6: the size that still reads 20 px from the seat at 1280×720 (px ≈ 1.755·F·scale/d), so a title that fits 3 lines there is whole
    const a = at, d = Math.hypot(a[0], cardY(a) - 5, a[1]), min = Math.min(TITLE, Math.ceil((20 * d) / (1.755 * scaleOf(n, a))));
    const nf = (lines?: number) => noteFace(words, focused ? n.x3d?.sub ?? "" : "", { ai, dot: ai && !n.file, size: TITLE, min, ...tg, ...(lines ? { lines } : focused && n.x3d?.preview ? { lines: 4 } : {}), ...(focused && n.x3d?.preview ? { preview: n.x3d.preview } : {}) });
    // Room look (cards): a title still cut at its smallest size takes more lines (a taller card), never an ellipsis: every title at rest is whole
    const first = nf(); return first.cut ? nf(8) : first;
  }, [PILE_COUNT.get(n.id), n.x3d?.count, n.x3d?.ext, n.x3d?.size, n.x3d?.tag, n.x3d?.host, n.x3d?.action, focused, at[0], at[1], k, n.text, n.label, n.x3d?.title, n.x3d?.sub, src, playing, ai, n.x3d?.spec, n.x3d?.face, n.x3d?.gate, n.x3d?.gateName, n.x3d?.state, quiet, n.x3d?.preview]);
  const [pic, setPic] = useState<Face | null>(null), [, setBad] = useState(0);   // setBad: a failed load re-draws the thing, so its stand-in is dropped
  useEffect(() => { if (k !== "image" || !src) return; let live = true; pictureFace(src, focused ? n.x3d?.title || base(src) : "", ai).then((f) => { LOADS.ok.add(src); if (live) setPic(f); }, (e) => { LOADS.bad.add(src); console.warn("[bubblethings] picture failed", src, e); if (live) setBad((n) => n + 1); }); return () => { live = false; }; }, [k, src, ai, focused]);
  // F5: a video square, its first frame at rest (the play state redraws the same face: see the sound/video effect)
  useEffect(() => { if (k !== "video" || !src) return; let live = true; videoFace(src).then((v) => { LOADS.ok.add(src); if (live) setPic(v.face); }, (e) => { LOADS.bad.add(src); console.warn("[bubblethings] video failed", src, e); if (live) setBad((n) => n + 1); }); return () => { live = false; }; }, [k, src]);
  const now = k === "image" && src ? pictureFaceNow(src, focused ? n.x3d?.title || base(src) : "", ai) : null;   // loaded already: this render's face, not the next one's
  return k === "image" ? now ?? pic : k === "video" ? pic : sync;
}
/** S7: a standing card casts almost nothing into the top-down contact shadow, so each tile gets one faint soft blob on the floor
 *  under it, the width of the tile. OFF by default; One texture for all tiles. */
const TILE_SHADOW = new URLSearchParams(location.search).get("tileshadow") === "1";
let BLOB: THREE.Texture | null = null;
const blob = () => { if (BLOB) return BLOB; const cv = document.createElement("canvas"); cv.width = cv.height = 128; const c = cv.getContext("2d")!, g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(77,68,54,1)"); g.addColorStop(0.45, "rgba(77,68,54,.45)"); g.addColorStop(1, "rgba(77,68,54,0)"); c.fillStyle = g; c.fillRect(0, 0, 128, 128); BLOB = new THREE.CanvasTexture(cv); return BLOB; };
function TileShadow({ s }: { s: number }) {
  return <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={s} renderOrder={1} raycast={NO_HIT} userData={{ look: "shadow" }}><planeGeometry args={[CARD_W * 1.15, 1.1]} /><meshBasicMaterial map={blob()} transparent opacity={0.13} depthWrite={false} toneMapped={false} /></mesh>;
}
// A thing whose room file says
// x3d.labelAt "under" or "beside" carries its name (x3d.label, else its title) as a small label outside its box, under it or beside it on the right,
// turning with the tile. The label never stands over another thing or a button: after the user's input ends (and when the room or the window changes) the
// page measures it on screen and keeps the asked side, else the other side, else hides it. With no labelAt nothing changes (the default).
const TABLE_DIMS = new Map<string, [number, number]>();   // rows and columns of a thing drawn as a table miniature (for the probe)
const LABEL_SIDE = new Map<string, "under" | "beside" | "none">(), LABEL_GAP = 0.16, LABEL_PX = 64, LABEL_CH = 112;
const LABELS = new Map<string, { t: THREE.CanvasTexture; w: number; h: number }>();
const labelOf = (text: string) => { let l = LABELS.get(text); if (l) return l;
  const c = document.createElement("canvas"), g = c.getContext("2d")!, font = `600 ${LABEL_PX}px "Avenir Next", Avenir, -apple-system, Helvetica, sans-serif`; g.font = font;
  c.width = Math.min(Math.ceil(g.measureText(text).width) + 48, 2400); c.height = LABEL_CH;
  g.font = font; g.fillStyle = "rgba(255,255,255,.9)"; g.beginPath(); g.roundRect(0, 0, c.width, c.height, 28); g.fill(); g.fillStyle = INK; g.textBaseline = "middle"; g.fillText(text, 24, LABEL_CH / 2 + 2);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; l = { t, w: (TILE_W * c.width) / 1024, h: (TILE_W * LABEL_CH) / 1024 }; LABELS.set(text, l); return l; };
const labelText = (n: BNode) => (n.x3d?.labelAt ? (n.x3d.label ?? n.x3d.title ?? n.label ?? (n.file ? base(n.file) : "")).trim().slice(0, 60) : "");
/** The label's centre in the tile's face frame for a side: under = centred below the box; beside = right of the box, tops level. */
const labelPos = (side: "under" | "beside", tileH: number, y: number, s: number, l: { w: number; h: number }): [number, number] =>
  side === "under" ? [0, y - (s * tileH) / 2 - s * LABEL_GAP - (s * l.h) / 2] : [(s * CARD_W) / 2 + s * LABEL_GAP + (s * l.w) / 2, y + (s * tileH) / 2 - (s * l.h) / 2];
function Label({ n, tileH, y, s }: { n: BNode; tileH: number; y: number; s: number }) {
  const text = labelText(n); if (!text) return null; const l = labelOf(text), side = LABEL_SIDE.get(n.id) ?? n.x3d!.labelAt!;
  // drawn with the opaque cards (a cut-out plate, alphaTest), not blended: a blended label was washed over by the cloud puffs sorted after it
  const [x, ly] = labelPos(side === "none" ? n.x3d!.labelAt! : side, tileH, y, s, l);
  return <mesh position={[x, ly, 0.01]} scale={s} visible={side !== "none"} raycast={side === "none" ? NO_HIT : undefined} userData={{ label: n.id }}><planeGeometry args={[l.w, l.h]} /><meshBasicMaterial map={l.t} alphaTest={0.5} toneMapped={false} /></mesh>;
}
/** a marked model's short name, on a plate under it, always there at rest. A cut-out plate like the labels above, turned to the user with the tiles (its own face group). */
/** reach (a topic's room): the model's width, depth and turn; its name then stands in front of it (standName), not under its middle. */
function ModelName({ title, group, reach }: { title: string; group: RefObject<THREE.Group | null>; reach?: { w: number; d: number; yaw: number; up: number; along: number; move?: [number, number] } }) {
  const text = shortName(title); if (!text) return null; const l = labelOf(text), k = NAME_H / l.h;
  return <group ref={group} userData={{ pivot: NAME_Y, ...(reach ? { reach } : {}) }}><mesh position={[0, reach ? 0 : NAME_Y, 0]} userData={{ modelName: text }}><planeGeometry args={[l.w * k, NAME_H]} /><meshBasicMaterial map={l.t} alphaTest={0.5} toneMapped={false} /></mesh></group>;
}
/** (no card cut at the screen edge): for each tile, how much of its face is on screen (0 to 1) and the strength it should be drawn at.
 *  A card whole on screen is 1; one cut by the edge eases down as more of it is lost, and under about half it is gone, so no sliver of words is left at the edge
 *  (`more this way` is the cloud's job). Read from the drawn face itself, so any width, pose and tile scale gives the same rule. */
const EDGE_V = new THREE.Vector3();
export function edgeStrengths(cam: THREE.Camera, W = 1440, H = 757, keepOf?: (id: string) => { c: ArrayLike<number>; keepR: number } | undefined): Map<string, number> {
  // nearfade: keepOf(id) is the thing's bounding-sphere centre and walk-stop distance (sphere radius + 1.2, what keep and stopDist use; the sphere includes the label and side slab, so its centre is not the face centre); a card in its arrival zone is not faded for being cut (edgefade.ts)
  const out = new Map<string, number>();
  for (const [id, g] of FACE_BY_ID) { let face: THREE.Mesh | null = null; g.traverse((o) => { if (!face && o.userData.slabFace) face = o as THREE.Mesh; }); if (!face) continue;
    const m = face as THREE.Mesh, p = (m.geometry as THREE.PlaneGeometry).parameters; m.updateWorldMatrix(true, false);
    let x0 = 9, x1 = -9, y0 = 9, y1 = -9, behind = false;
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { EDGE_V.set(sx * p.width / 2, sy * p.height / 2, 0).applyMatrix4(m.matrixWorld).project(cam); if (EDGE_V.z > 1) behind = true; x0 = Math.min(x0, EDGE_V.x); x1 = Math.max(x1, EDGE_V.x); y0 = Math.min(y0, EDGE_V.y); y1 = Math.max(y1, EDGE_V.y); }
    if (behind) { out.set(id, 1); continue; }
    const ko = keepOf?.(id);
    out.set(id, edgeK(x0, x1, y0, y1, W, H, !!ko && inArrival(EDGE_V.set(ko.c[0], ko.c[1], ko.c[2]).distanceTo(cam.position), ko.keepR), !(m.userData.volSys && inFitView(cam.position.toArray(), cam.rotation.x, (x0 + x1) / 2)))); }
  return out;
}
/** One face as a thin-edged square floating at its height (no post, no frame); its soft shadow falls on the floor. */
/** ("their soft shadows"): every card carries one soft shadow just behind and below it (a blurred rounded rectangle), so a
 *  card reads as a thing hanging in the cloud and not a flat sticker. Built once; part of the card's own group, so it turns and moves with it. */
/** A shadow is a look, never a place to grab: its mesh takes no pointer hit. */
const NO_HIT = () => null;
let CARD_SHADOW: THREE.Texture | null = null;
const cardShadow = () => { if (CARD_SHADOW) return CARD_SHADOW; const cv = document.createElement("canvas"); cv.width = cv.height = 128; const c = cv.getContext("2d")!;
  c.filter = "blur(9px)"; c.fillStyle = "rgba(70,60,45,1)"; c.beginPath(); c.roundRect(30, 30, 68, 68, 8); c.fill();
  CARD_SHADOW = new THREE.CanvasTexture(cv); CARD_SHADOW.colorSpace = THREE.SRGBColorSpace; return CARD_SHADOW; };
function Slab({ face, x = 0, y, tag, s = 1 }: { face: Face; x?: number; y: number; tag?: string; s?: number }) {
  return (
    <group position={[x, y, 0]} scale={s} userData={tag ? { companion: tag } : undefined}>
      <mesh position={[0.04, -0.14, -0.06]} renderOrder={-1} raycast={NO_HIT} userData={{ look: "shadow" }}><planeGeometry args={[CARD_W * 1.9, face.h * 1.9 + CARD_W * 0.0]} /><meshBasicMaterial map={cardShadow()} transparent opacity={0.34} depthWrite={false} toneMapped={false} /></mesh>
      <mesh position={[0, 0, -0.02]} castShadow><boxGeometry args={[CARD_W, face.h, 0.03]} /><meshBasicMaterial color={PAPER} /></mesh>
      <mesh userData={{ slabFace: true, bands: face.bands, footBand: face.footBand, texts: face.texts, words: face.words }}><planeGeometry args={[CARD_W, face.h]} /><meshBasicMaterial map={face.t} toneMapped={false} /></mesh>
    </group>
  );
}

/** a picture or video still loading has no face yet, so its group had no mesh and a click went through it. This is its place until the face arrives: two meshes
 *  nothing draws (visible off, raycast on), sized as the face will be, so the click focuses it and the go-in sizes the glide on it. No new look. */
function PendingSlab({ h, y, s = 1 }: { h: number; y: number; s?: number }) {
  return (
    <group position={[0, y, 0]} scale={s}>
      <mesh position={[0, 0, -0.02]} visible={false} userData={{ pending: true }}><boxGeometry args={[CARD_W, h, 0.03]} /></mesh>
      <mesh visible={false} userData={{ slabFace: true, pending: true }}><planeGeometry args={[CARD_W, h]} /></mesh>
    </group>
  );
}

/** an X-Y-Z drawing stands as a real 3D object in the tile's own box; a clear face plane keeps the box every placement, edge and
 *  click rule reads. The flat drawing (formdraw) is still what opens full window and what exports. */
function XyzSlab({ spec, h, y, s = 1 }: { spec: Extract<Spec, { kind: "xyz" }>; h: number; y: number; s?: number }) {
  return (
    <group position={[0, y, 0]} scale={s}>
      <mesh userData={{ slabFace: true }}><planeGeometry args={[CARD_W, h]} /><meshBasicMaterial transparent opacity={0} depthWrite={false} /></mesh>
      <Xyz3D spec={spec} w={CARD_W} h={h} />
    </group>
  );
}

/** T2: after the "N new" chip lands the user, a thin warm frame around the new thing says which one is new; it fades out by
 *  itself and is gone 1.8 s after the landing, so nothing is left on screen to process. */
const MARK_S = 1.8, MARK_C = "#c08a3e";
function Mark({ h, y, s, t0, done }: { h: number; y: number; s: number; t0: number; done: () => void }) {
  const mat = useMemo(() => new THREE.MeshBasicMaterial({ color: MARK_C, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }), []);
  useFrame(() => { const a = (performance.now() - t0) / 1000; mat.opacity = a < 0.15 ? a / 0.15 : a < 0.8 ? 1 : Math.max(0, 1 - (a - 0.8) / (MARK_S - 0.8)); if (a >= MARK_S) done(); else keep(); });   // the mark fades to its end on its own frames
  const w = CARD_W + 0.28, hh = h + 0.28, t = 0.07;   // R10: the bars lie wholly outside the tile, so they stand in its plane (a step behind it shifted the frame 1-1.5 px off centre on close landings)
  return (
    <group position={[0, y, 0]} scale={s} renderOrder={2} userData={{ mark: [w, hh] }}>
      {([[0, hh / 2, w, t], [0, -hh / 2, w, t], [-w / 2, 0, t, hh], [w / 2, 0, t, hh]] as const).map(([x, yy, ww, h2], i) => <mesh key={i} position={[x, yy, 0]} material={mat}><planeGeometry args={[ww, h2]} /></mesh>)}
    </group>
  );
}

/** Where a topic's line meets a thing: its middle's height (a fan's row stands lifted) and its longest side. */
const routeEnd = (n: BNode, at: [number, number]) => { const fit = n.x3d?.fit; return { at, y: n.x3d?.kind === "model" ? MODEL_H * 0.6 + liftOf(n.x3d?.lift) : cardY(at), long: isFit(fit) ? Math.max(...fit) : 0 }; };
/** Is the pointer on a row's clear plate only, between its figures? A click there goes into the row; a drag there turns the room and moves nothing. */
const onPlate = (e: ThreeEvent<PointerEvent>) => !!e.object.userData.clickOnly && !e.intersections.some((i) => i.eventObject === e.eventObject && !i.object.userData.clickOnly);
/** The things at the other end of this thing's lines. In a topic's room, everything but these and the stop itself is faded out while the user is at a stop: a drag that starts on it turns the room and never moves it. */
const lineMates = (doc: { edges?: { fromNode: string; toNode: string }[] } | null | undefined, id: string): string[] => (doc?.edges ?? []).flatMap((e) => (e.fromNode === id ? [e.toNode] : e.toNode === id ? [e.fromNode] : []));
/** The things framed with this one at its stop (x3d.frame), and those that stay bright there without being framed (x3d.bright, a stage's). */
const framedWith = (doc: BDoc | null | undefined, n: BNode): string[] | undefined => (n.x3d?.frame === "line" ? lineMates(doc, n.id) : Array.isArray(n.x3d?.frame) ? n.x3d.frame : undefined);
const brightAt = (doc: BDoc | null | undefined, id: string): string[] => { const n = doc?.nodes.find((x) => x.id === id); return n ? [id, ...(framedWith(doc, n) ?? []), ...(n.x3d?.bright ?? [])] : [id]; };
function Thing({ n, at, onGrab, playing, hidden, focused, mark, unmark, quiet = false, room = "", topic = false, partners, bright, away = false }: { partners?: string[]; bright?: string[]; away?: boolean; room?: string; topic?: boolean; quiet?: boolean; n: BNode; at: [number, number]; onGrab: (e: ThreeEvent<PointerEvent>, n: BNode) => void; playing: boolean; hidden: boolean; focused: boolean; mark?: number; unmark?: () => void }) {
  const face = useRef<THREE.Group>(null);
  const isModel = n.x3d?.kind === "model";
  const stage = !!n.x3d?.stage, fit = isModel ? n.x3d?.fit : undefined, up = isModel && topic ? liftOf(n.x3d?.lift) : 0, model = useModel(isModel ? n.x3d?.src : undefined, fit, topic && isFit(fit), up, stage), yaw = ((n.x3d?.turn ?? 0) * Math.PI) / 180, base3 = model?.userData.base as { w: number; h: number; d: number } | undefined;
  const f = useFace(n, playing, focused, at, quiet), pend = !f && (n.x3d?.kind === "image" || n.x3d?.kind === "video") && !LOADS.bad.has(n.x3d?.src ?? "") ? pendingFace(n.x3d?.src ?? "", focused ? n.x3d?.title || base(n.x3d?.src ?? "") : "", isAI(n)) : null; FACE_MIN.set(n.id, f?.min ?? pend?.min ?? 0); if (f?.cut) FACE_CUT.set(n.id, f.cut); else FACE_CUT.delete(n.id); if (f?.foot) FACE_FOOT.set(n.id, f.foot); else FACE_FOOT.delete(n.id); if (f?.head) FACE_HEAD.set(n.id, [f.head, f.state ?? 0]);
  const vol = n.x3d?.kind === "table" && n.x3d.table?.dims === 3 && volFlagOn() ? String(n.x3d.table.id) : "";   // Co-work slice 1: flag on and a volumetric table
  const fv = n.x3d?.kind === "drawing" && standsVol(n.x3d.spec) ? n.x3d.spec : null;   // (flag forms-vol): a drawing whose kind has a volumetric builder stands as an object
  const fvTitle = fv ? n.x3d?.title || fv.title : undefined, fvFront = fv ? volFront(fv, fvTitle, at, cardY(at)) : null, fvFoot = fv ? formFoot(fv, fvTitle, at) : null;
  const big = n.x3d?.kind === "table" && n.x3d.table?.dims === 2 && bigFlagOn() ? String(n.x3d.table.id) : "";   // Co-work slice 2: flag on and a sheet
  const sheetT = useVolTable(room, big, !!big).table;   // the sheet's cells (one poll of GET /table, shared with the volume); nothing is fetched with the flag off
  const gface = useMemo(() => { if (!big || !sheetT || sheetT.axes?.length !== 2) return null; const m = miniature(sheetT); return m.nr && m.nc ? gridFace(n.x3d?.title || sheetT.title || "table", m.nr, m.nc, m.cellAt) : null; }, [big, sheetT?.rev, sheetT?.axes?.[0]?.ticks?.length, sheetT?.axes?.[1]?.ticks?.length]);   // painted once per rev: the whole grid, one block per cell
  useEffect(() => () => { gface?.t.dispose(); }, [gface]);   // each rev paints a new texture; the old one goes
  useEffect(() => { if (big && sheetT?.axes?.length === 2) { const m = miniature(sheetT); setSheetSeen(big, { size: [m.nr, m.nc], rev: sheetT.rev, painted: !!gface }); } return () => { if (big) setSheetSeen(big, null); }; }, [big, sheetT?.rev, !!gface]);
  const spec = n.x3d?.drawing ? specFor(n.file) : null;
  if (f) TILE_H.set(n.id, f.h);
  if (fvFoot) FOOT.set(n.id, fvFoot); else FOOT.delete(n.id);   // a form with a board is placed by its whole drawn footprint; the clear plane (fvFront) stays the smaller size
  useEffect(() => { if (f) TILE_SEEN(); }, [f?.h]);   // a tile height known or changed: the user's straight lines meet the drawn foot
  const side = useMemo(() => (spec ? drawingFace(spec, `from ${base(n.file)}`, false, focused) : null), [spec, focused]); if (side) { TILE_H.set(n.id + ":drawing", side.h); FACE_MIN.set(n.id + ":drawing", side.min ?? 0); }
  useFace3(face, n.id);
  useEffect(() => { if (f) dispatchEvent(new Event("bubble:newface")); }, [f?.t]);   // a face arrived: the room links the shader variants of what is new (bubble.tsx Focus)
  const over = (e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); if (document.body.style.cursor !== "grabbing") document.body.style.cursor = away || onPlate(e) ? "pointer" : "grab"; };
  const out = () => { document.body.style.cursor = ""; };
  // motion (x3d.motion): the model plays its calm idle only while the user is at its stop, so each stop shows its part happening and the whole room rests still. The inner group holds only the
  // model, never its name, and returns to its rest pose the moment the user leaves. Amplitudes are a small share of MODEL_SIDE (4.6), so the thing stays whole as drawn.
  const motionKind = isModel ? (n.x3d?.motion as string | undefined) : undefined, motion = useRef<THREE.Group>(null);
  useFrame(({ clock }) => { const g = motion.current; if (!g) return;
    if (!motionKind || !focused) { if (g.position.y !== 0 || g.rotation.y !== 0 || g.rotation.z !== 0 || g.scale.x !== 1) { g.position.set(0, 0, 0); g.rotation.set(0, 0, 0); g.scale.setScalar(1); } return; }
    const t = clock.elapsedTime;
    if (motionKind === "bob") g.position.y = 0.25 * Math.sin(t * 2.1);
    else if (motionKind === "sway") g.rotation.z = 0.06 * Math.sin(t * 1.5);
    else if (motionKind === "spin") g.rotation.y = (t * 0.5) % (Math.PI * 2);
    else if (motionKind === "pulse") g.scale.setScalar(1 + 0.03 * Math.sin(t * 1.9));
    keep(); });
  // play (x3d.play): the model's own animation, on the room's one clock (liftclock.ts), so every playing model is at the same moment of it.
  const clip = model && n.x3d?.play ? model.animations[0] : undefined;
  const mixer = useMemo(() => { if (!clip || !model) return null; const m = new THREE.AnimationMixer(model); m.clipAction(clip).play(); m.setTime(0); return m; }, [model, clip]);
  const posed = useRef(0);
  useEffect(() => { if (mixer) { restart(); keep(); } }, [mixer]);
  useFrame(() => { if (!mixer || !clip) return; const { t, playing } = clipTime(performance.now() / 1000, clip.duration, reducedMotion());
    if (t !== posed.current) { posed.current = t; mixer.setTime(t); }
    if (playing) keep(); });
  return (
    <group position={[at[0], 0, at[1]]} visible={!hidden} userData={{ thing: n.id, kind: n.x3d?.kind, body: !!n.x3d?.body, name: isModel ? n.x3d?.title : undefined, made: n.x3d?.made, down: topic && base3 && !up && !stage ? lookDown(base3.w, base3.h, base3.d) : 0, partners, bright, stage, stands: !!up }} onPointerDown={(e) => { if (!away && !onPlate(e)) onGrab(e, n); }} onPointerOver={over} onPointerMove={n.x3d?.frame === "line" && !stage ? over : undefined} onPointerOut={out}>
      {isModel ? (
        <>
          {/* a model stands on nothing, no pedestal disc, plate or ground mark. The model keeps its height (it still sits 0.25 above the origin, where the disc top was), its click (the group's pointer handlers, on the model's own meshes) and the invisible r 2.45 footprint ring (outlineOf / modelPts) still serves placing and framing. The walking keep-out is built from drawn mesh boxes (bubble.tsx SPHERES), so without the disc a narrow model's keep-out is smaller: the user can walk closer to it, still not into it (accepted on purpose) */}
          {model ? <group rotation={[0, yaw, 0]}><group ref={motion}><primitive object={model} /></group>
            {/* a row is several figures with air between them; the clear plate over its left part and lower two thirds, where every row's figures stand at rest, makes a click on that air a click on the row; the air above and beside it stays free to drag */}
            {n.x3d?.frame === "line" && !stage && base3 && <mesh position={[0, MODEL_LIFT + up + base3.h * 0.4, 0]} userData={{ clickOnly: true }}><boxGeometry args={[base3.w * 0.92, base3.h * 0.7, 0.05]} /><meshBasicMaterial transparent opacity={0} depthWrite={false} /></mesh>}</group> : <mesh position={[0, MODEL_H / 2, 0]}><sphereGeometry args={[1.6, 32, 16]} /><meshStandardMaterial color="#e9e2d6" /></mesh>}
          {isFit(fit) && <ModelName title={String(n.x3d?.title ?? (n.file ? base(n.file).replace(/\.(glb|gltf)$/i, "") : n.text ?? ""))} group={face} reach={topic && base3 ? { ...base3, yaw, up, along: n.x3d?.nameAt ?? 0.5, move: n.x3d?.nameMove } : undefined} />}
        </>
      ) : (
        <group ref={face} userData={{ pivot: cardY(at) }}>
          {f && TILE_SHADOW && <TileShadow s={scaleOf(n, at)} />}
          {f && (big && gface ? <Slab face={gface} y={cardY(at)} s={scaleOf(n, at)} /> : isWords(n) ? <WordTable room={room} thing={n.id} tid={vol} rows={n.x3d!.table!.size[0]} first={n.x3d!.table!.first} more={n.x3d!.table!.more} y={cardY(at)} depth={-at[1]} focused={focused} name={{ ...labelOf(shortName(n.x3d?.title ?? "")), text: shortName(n.x3d?.title ?? "") }} /> : vol ? <group position={[0, cardY(at), 0]} scale={scaleOf(n, at)}><mesh userData={{ slabFace: true }}><planeGeometry args={[CARD_W, f.h]} /><meshBasicMaterial transparent opacity={0} depthWrite={false} /></mesh></group>   /* the clear plane keeps the box every placement, edge and click rule reads; the cube itself stands outside the turning face */
            : fvFront ? <group position={[0, cardY(at), 0]}><mesh userData={{ slabFace: true, volSys: fv?.kind === "system" }}>{fv?.kind === "system" || fv?.kind === "table" ? <boxGeometry args={[fvFront[0], fvFront[1], 0.03]} /> : <planeGeometry args={fvFront} />}<meshBasicMaterial transparent opacity={0} depthWrite={false} /></mesh></group>   /* the clear plane is the object's front, for the placement, edge and click rules; the object stands outside the turning face.
               A system's front is a clear 0.03-deep paper box: the go-in's fill (bubble.tsx fillPose) frames a thing by its paper, and with
               none it fell back to poseFor, which frames the whole object box and adds half its WIDTH as depth: the camera landed about 2x the seat
               distance, so the room's fog (from R*0.35) whitened the object and its inside drew at half size */
            : n.x3d?.kind === "drawing" && n.x3d.spec?.kind === "xyz" ? <XyzSlab spec={n.x3d.spec} h={f.h} y={cardY(at)} s={scaleOf(n, at)} /> : <Slab face={f} y={cardY(at)} s={scaleOf(n, at)} />)}
          {f && mark !== undefined && unmark && <Mark h={f.h} y={cardY(at)} s={scaleOf(n, at)} t0={mark} done={unmark} />}
          {side && <Slab face={side} x={BESIDE * scaleOf(n, at)} y={cardY(at)} s={scaleOf(n, at)} tag={n.id + ":drawing"} />}
          {pend && <PendingSlab h={pend.h} y={cardY(at)} s={scaleOf(n, at)} />}
          {f && !side && <Label n={n} tileH={f.h} y={cardY(at)} s={scaleOf(n, at)} />}
        </group>
      )}
      {fv && f && <FormVol spec={fv} title={fvTitle} id={n.id} at={at} y={cardY(at)} />}
      {vol && f && !isWords(n) && <VolCube room={room} tid={vol} w={CARD_W} h={f.h} y={cardY(at)} s={scaleOf(n, at)} yaw={Math.atan2(at[0], at[1]) + 0.6} focused={focused} />}
    </group>
  );
}

// ---------------------------------------------------------------- the bubble's things
/** the wall's soft edges (made once, on first use; no hook, so it sits safely after early returns). */
let WALL_FADE: THREE.CanvasTexture | null = null;
const wallFade = () => WALL_FADE ?? (WALL_FADE = (() => { const c = document.createElement("canvas"); c.width = 256; c.height = 64; const g = c.getContext("2d")!;
    const h = g.createLinearGradient(0, 0, 256, 0); h.addColorStop(0, "#000"); h.addColorStop(0.18, "#fff"); h.addColorStop(0.82, "#fff"); h.addColorStop(1, "#000"); g.fillStyle = h; g.fillRect(0, 0, 256, 64);
    g.globalCompositeOperation = "multiply"; const v = g.createLinearGradient(0, 0, 0, 64); v.addColorStop(0, "#000"); v.addColorStop(0.35, "#fff"); v.addColorStop(1, "#fff"); g.fillStyle = v; g.fillRect(0, 0, 256, 64);
    return new THREE.CanvasTexture(c); })());
export function BubbleThings({ room, radius, navLock, onOpen }: Props): JSX.Element | null {
  const key = new URLSearchParams(location.search).get("bubbleroom") || bubbleKey(room); // probes use their own room (Test/…/Bubble)
  const { doc, docFor, down, write, hold } = useDoor(key, room);
  const { camera, gl, scene } = useThree();
  useEffect(() => { const prev = scene.onBeforeRender; scene.onBeforeRender = function (r, sc, cam, rt) { prev.call(this, r, sc, cam, rt); if (cam === camera) turnFaces(cam); }; return () => { scene.onBeforeRender = prev; }; }, [scene, camera]);
  const [spots, setSpots] = useState<Record<string, [number, number]>>({});
  const [draft, setDraft] = useState<number[] | null>(null);
  const [drawOn, setDrawOn] = useState(false);
  const [writer, setWriter] = useState<Writer | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(null);   // which thing the shell has gone in on (its footer shows)
  const [mark, setMark] = useState<{ id: string; t0: number } | null>(null);   // T2: the thing the chip just landed the user on, framed for 1.8 s
  const markRef = useRef(mark); markRef.current = mark;
  useEffect(() => { const h = (e: Event) => { const id = (e as CustomEvent<{ id: string }>).detail?.id; if (id) setMark({ id, t0: performance.now() }); }; addEventListener("megatabs:landed", h); return () => removeEventListener("megatabs:landed", h); }, []);
  useFrame(() => { const f = focusId(); if (f !== focus) setFocus(f); });
  const drawRef = useRef(false); drawRef.current = drawOn;
  const takeKeptRef = useRef<(id?: string) => string | null>(() => null);
  const writerRef = useRef<Writer | null>(null); writerRef.current = writer;
  const things = (doc?.nodes ?? []).filter((n) => n.x3d && n.x3d.kind !== "sketch" && placeOf(n));
  const stage = !!doc?.nodes.some((n) => n.x3d?.stage), lit = stage && focus ? brightAt(doc, focus) : [], scenery = doc?.["x-aidoor"].topic?.scenery;   // a stage: what stays bright at this stop
  const fan = !stage && !!doc?.nodes.some((n) => n.x3d?.frame === "line"), gathers = useMemo(() => (doc?.nodes ?? []).flatMap((n) => ((n.x3d as { gather?: [number, number, number][][] } | undefined)?.gather ?? []).map((pts, i) => ({ id: `${n.id}:gather-${i}`, pts }) as unknown as TopicRoute)), [doc]);   // a fan's stop shows no line but its own
  const framing = !!focus && doc?.nodes.find((n) => n.id === focus)?.x3d?.frame === "line";   // at such a stop the other lines fade with the things they reach
  // a playing room's loop starts again each time the user goes to a thing
  useEffect(() => { if (focus) { restart(); keep(); } }, [focus]);
  const topic = !!doc?.["x-aidoor"].topic;   // a room built from a topic file has its own light, names and lines
  const ink = doc?.nodes.find((n) => n.x3d?.kind === "sketch");
  // the piles' counts, read from their folders on each room change and every 10 s (piles only: a room without one reads nothing)
  const pileIds = things.filter((n) => n.x3d?.kind === "pile").map((n) => n.id).join(",");
  const [, setPileTick] = useState(0);
  useEffect(() => { if (!pileIds) return; let live = true;
    const read = async () => { let moved = false; for (const id of pileIds.split(",")) { try { const r = await fetch(pileUrl(key, id, true), { cache: "no-store" }); const j = r.ok ? await r.json() : null; if (typeof j?.count === "number" && PILE_COUNT.get(id) !== j.count) { PILE_COUNT.set(id, j.count); moved = true; } } catch { /* the door is away: the count stays as placed */ } } if (live && moved) setPileTick((t) => t + 1); };
    void read(); const h = setInterval(read, 10_000); return () => { live = false; clearInterval(h); }; }, [pileIds, key, doc]);
  const strokes = ink?.x3d?.strokes ?? [];
  // H: the room says how many things it holds, so the at-rest hint offers only what works (no "Click a thing" in an empty room)
  useEffect(() => { if (doc) dispatchEvent(new CustomEvent("megatabs:room-things", { detail: { room: key, count: things.length, strokes: strokes.length } })); }, [doc, things.length, strokes.length, key]);
  // D7 c: the user's written notes live in the room file, not as .md files; the drawer counts and lists them too (id + words)
  // row 19: the things that carry a category tag, for the drawer's tag list (id, the words its tile shows, the tag)
  const tagSig = things.filter((n) => n.x3d?.tag).map((n) => `${n.id}\0${n.x3d!.tag}\0${n.x3d!.title ?? n.text ?? ""}`).join("\n");
  useEffect(() => { if (doc) dispatchEvent(new CustomEvent("megatabs:room-tags", { detail: { room: key, things: things.filter((n) => n.x3d?.tag).map((n) => ({ id: n.id, tag: String(n.x3d!.tag), text: String(n.x3d!.title ?? (n.file ? base(n.file) : n.text ?? n.label ?? n.id)) })) } })); }, [doc, key, tagSig]);
  useEffect(() => { if (doc) dispatchEvent(new CustomEvent("megatabs:his-notes", { detail: { room: key, notes: things.filter((n) => n.x3d?.by === "him" && n.x3d?.kind === "note").map((n) => ({ id: n.id, text: n.text ?? "" })) } })); }, [doc, key]);
  // F5 (a search by name jumps to whatever the thing is): every thing's name, for the
  // room's find box (bubble.tsx Finder): the words its tile shows, a gate with its gate id in front
  const nameSig = things.map((n) => `${n.id}\0${thingName(n)}`).join("\n");
  useEffect(() => { if (doc) dispatchEvent(new CustomEvent("megatabs:room-names", { detail: { room: key, things: things.map((n) => ({ id: n.id, text: thingName(n) })) } })); }, [doc, key, nameSig]);
  // a topic's room carries its path; the bar (src/pathbar.tsx) hears it, and hears none when the room has none
  const pathSig = JSON.stringify(pathOf(doc));
  useEffect(() => { if (doc) dispatchEvent(new CustomEvent("megatabs:room-path", { detail: JSON.parse(pathSig) })); }, [!!doc, key, pathSig]);
  useEffect(() => () => { dispatchEvent(new CustomEvent("megatabs:room-path", { detail: null })); }, [key]);
  const keepIn = Math.min(KEEP_IN, radius - 5);
  useEffect(() => { if (!hold.current) setSpots({}); }, [doc]);
  // (map): what the AI gathered beside the thing the user went into stands there for a while. Places are laid
  // beside it across the user's view (the camera's right), alternating sides, one card width and a gap apart; nothing in the room file moves (doc and spots
  // untouched). They return when the user leaves the thing (the door is told) or when the AI puts them back.
  const [gathered, setGathered] = useState<{ focus: string; at: Record<string, [number, number]> } | null>(null);
  const gatherRef = useRef(gathered); gatherRef.current = gathered;
  const atOf = (n: BNode) => gathered?.at[n.id] ?? spots[n.id] ?? placeOf(n)!;
  // of the gate cards, only the one nearest the middle of the user's view shows in full (headline, state); the rest are name + status edge.
  // The nearest within 24 degrees of the user's view direction, held until another is 4 degrees nearer; going into a thing makes it the centred one.
  const [centre, setCentre] = useState<string | null>(null); const centreRef = useRef<{ id: string | null; ang: number }>({ id: null, ang: 99 });
  const gatesRef = useRef<{ id: string; p: THREE.Vector3 }[]>([]);
  gatesRef.current = (doc?.nodes ?? []).filter((n) => n.x3d?.face === "gate" && placeOf(n)).map((n) => { const a = atOf(n); return { id: n.id, p: new THREE.Vector3(a[0], cardY(a), a[1]) }; });
  useFrame(() => { const gs = gatesRef.current; if (!gs.length) return; const f = focusId(); let next: string | null = null;
    if (f && gs.some((g) => g.id === f)) next = f;
    else { const dir = camera.getWorldDirection(new THREE.Vector3()), v = new THREE.Vector3(); let best = 99, cur = 99;
      for (const g of gs) { v.copy(g.p).sub(camera.position).normalize(); const ang = Math.acos(THREE.MathUtils.clamp(dir.dot(v), -1, 1)) * 180 / Math.PI; if (g.id === centreRef.current.id) cur = ang; if (ang < best) { best = ang; next = g.id; } }
      const keepCur = centreRef.current.id && cur < 24 && cur - best < 4; if (keepCur) next = centreRef.current.id; else if (best >= 24) next = null; }
    if (next !== centreRef.current.id) { centreRef.current = { id: next, ang: 0 }; setCentre(next); } });
  const latest = useRef({ things: [] as BNode[], base: atOf });
  latest.current = { things: (doc?.nodes ?? []).filter((n) => n.x3d && n.x3d.kind !== "sketch" && placeOf(n)), base: (n: BNode) => spots[n.id] ?? placeOf(n)! };
  useEffect(() => {
    const h = (e: Event) => {
      const g = (e as CustomEvent<{ focus: string; ids: string[] } | null>).detail;
      if (!g || focusId() !== g.focus) { if (gatherRef.current) setGathered(null); return; }
      const { things: ts, base } = latest.current, f = ts.find((n) => n.id === g.focus); if (!f) return;
      const a = base(f), sc = scaleOf(f, a), fwd = new THREE.Vector2(a[0] - camera.position.x, a[1] - camera.position.z).normalize(), right = new THREE.Vector2(-fwd.y, fwd.x);
      const gap = CARD_W * sc * 1.15, at: Record<string, [number, number]> = {};
      g.ids.filter((id) => id !== g.focus && ts.some((n) => n.id === id)).forEach((id, i) => { const side = i % 2 ? -1 : 1, k = 1 + Math.floor(i / 2); at[id] = [a[0] + right.x * side * k * gap, a[1] + right.y * side * k * gap]; });
      setGathered({ focus: g.focus, at });
    };
    addEventListener("megatabs:gather", h); return () => removeEventListener("megatabs:gather", h);
  }, [camera]);
  useEffect(() => { if (gathered && focus !== gathered.focus) { setGathered(null); void write("/gather-done", {}); } }, [focus]);   // the user left the thing: all return
  useEffect(() => { const t = setTimeout(() => dispatchEvent(new CustomEvent("bubble:gathered", { detail: { ids: Object.keys(gathered?.at ?? {}) } })), 60); return () => clearTimeout(t); }, [gathered]);
  (W_ as unknown as { __bubbleGathered: () => object }).__bubbleGathered = () => ({ focus: gathered?.focus ?? null, ids: Object.keys(gathered?.at ?? {}) });
  // C: the seat word rule, recomputed only when the window, the fov, the things or their faces change (after FovFit, priority -2); a change re-renders
  const [, setBoostRev] = useState(0); const boostKey = useRef("");
  // fill-glide: going into a tile, bubble.tsx calls __bubbleFocusNow BEFORE it sizes the glide: the focus state, the focused face (its footer,
  // its taller drawing) and the seat boost are drawn now, in this call, so the glide is aimed at the size the tile will have when it lands (no second move)
  const boostNow = (c: THREE.Camera, sz: { width: number; height: number }) => {
    const fov = (c as THREE.PerspectiveCamera).fov, key = `${sz.width}x${sz.height}:${fov.toFixed(3)}:${things.map((n) => `${n.id}@${atOf(n).join(",")}#${FACE_MIN.get(n.id) ?? 0}`).join(";")}`;
    if (key === boostKey.current) return; boostKey.current = key;
    const next = seatBoosts(things, atOf, fov, sz.width, sz.height), same = next.size === SEAT_BOOST.size && [...next].every(([k, v]) => Math.abs((SEAT_BOOST.get(k) ?? 0) - v) < 0.005);
    if (!same) { SEAT_BOOST.clear(); for (const [k, v] of next) SEAT_BOOST.set(k, v); setBoostRev((r) => r + 1); keep(); return true; }
    return false;
  };
  useFrame(({ camera: c, size: sz }) => { boostNow(c, sz); });
  const sizeRef = useRef({ width: 0, height: 0 }); sizeRef.current = useThree((st) => st.size);
  W_.__bubbleFocusNow = () => { flushSync(() => setFocus(focusId())); if (boostNow(camera, sizeRef.current)) flushSync(() => setBoostRev((r) => r + 1)); };
  const thingsRef = useRef(things); thingsRef.current = things;
  const byId = (id: string | null) => thingsRef.current.find((n) => n.id === id);

  // ---- F5 (draw in 3D, fly and look around, and make connections): L on the thing the user is in, then a click on
  // another thing draws a line between them by the user's hand (the door's /his link; the same pair again takes the user's line back). Linking lasts while the user
  // turns, walks or steps back with ‹ Back to find the other thing; the shell does not go into what the user clicks meanwhile (bubble.tsx reads
  // __bubbleLinking at pointerdown); one quiet line in the hint's place says so; the line made, L or Esc ends it (Esc then is not Back).
  const [linkFrom, setLinkFrom] = useState<string | null>(null); const linkRef = useRef<string | null>(null);
  const setLink = (id: string | null) => { linkRef.current = id; setLinkFrom(id); };
  W_.__bubbleLinking = () => linkRef.current;
  useEffect(() => { if (linkFrom && doc && !doc.nodes.some((n) => n.id === linkFrom)) setLink(null); }, [doc]);   // the thing the user linked from is gone: linking ends
  useEffect(() => {
    const hint = document.createElement("div"); hint.className = "bubble-link-hint caption"; hint.textContent = "Click a thing to link it · L or Esc stops";
    Object.assign(hint.style, { display: "none", zIndex: "20", pointerEvents: "none" });
    const css = document.createElement("style"); css.textContent = "body.linking .caption:not(.bubble-link-hint){opacity:0!important}body.linking canvas{cursor:alias}";
    document.body.appendChild(hint); document.head.appendChild(css);
    const esc = (e: KeyboardEvent) => { if (linkRef.current && e.key === "Escape" && !document.querySelector(".bubble-find")) {   /* the find box takes its own Esc */ e.preventDefault(); e.stopImmediatePropagation(); setLink(null); } };   // Esc stops linking only, the user stays in the thing
    addEventListener("keydown", esc, true);
    return () => { removeEventListener("keydown", esc, true); hint.remove(); css.remove(); document.body.classList.remove("linking"); };
  }, []);
  useEffect(() => { const h = document.querySelector<HTMLDivElement>(".bubble-link-hint"); if (h) h.style.display = linkFrom ? "" : "none"; document.body.classList.toggle("linking", !!linkFrom); }, [linkFrom]);

  // ---- pointer → world
  const rc = useMemo(() => new THREE.Raycaster(), []), ndc = useMemo(() => new THREE.Vector2(), []);
  const rayAt = (cx: number, cy: number) => { const r = gl.domElement.getBoundingClientRect(); ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1); rc.setFromCamera(ndc, camera); return rc.ray; };
  const hit = new THREE.Vector3();
  const clampXZ = (x: number, z: number, from?: [number, number]): [number, number] => keepWithin([x, z], from, keepIn);

  // ---- press, drag over the floor, release saves; a click with no drag goes in, or acts on the thing already in focus
  // in a topic's room the point is the thing's foot: its row stands past the distance where a card's middle is drawn highest, so by the middle a drag of 6 px found the near side of that height and threw a thing from 32 out to 15
  const midPx = (a: [number, number]): [number, number] => { const r = gl.domElement.getBoundingClientRect(), v = new THREE.Vector3(a[0], topic ? 0 : cardY(a), a[1]).project(camera); return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height]; };
  const grab = useRef<{ id: string; from: [number, number]; sx: number; sy: number; c0: [number, number]; moved: boolean; n: BNode; wasFocused: boolean; at: [number, number]; sys?: string } | null>(null);
  const onGrab = (e: ThreeEvent<PointerEvent>, n: BNode) => {
    if (drawRef.current || writerRef.current || e.button !== 0) return;
    e.stopPropagation(); navLock(true); hold.current = true; document.body.style.cursor = "grabbing";
    // the move follows the pointer on screen: c0 is where the card's middle is drawn at the press, and the move keeps that middle under the pointer's own travel
    const at = atOf(n);
    grab.current = { id: n.id, from: at, sx: e.clientX, sy: e.clientY, c0: midPx(at), moved: false, n, wasFocused: focusId() === n.id, at, sys: sysPartOf(e.object) ?? (e as { intersections?: { object: THREE.Object3D }[] }).intersections?.slice(0, 6).map((i) => sysPartOf(i.object)).find(Boolean) };   // a part's printed words sit in front of its pill and carry no sysPart: the pill is the next hit along the ray
  };
  useLayoutEffect(() => {   // layout effect: a release in the gap after a re-render was lost and left the grab held
    const move = (e: PointerEvent) => {
      const g = grab.current; if (!g) return;
      if (!g.moved && Math.hypot(e.clientX - g.sx, e.clientY - g.sy) < 5) return;
      g.moved = true;
      // the card slides over the floor so its middle, as drawn, stays under the pointer's own travel
      const want: [number, number] = [g.c0[0] + e.clientX - g.sx, g.c0[1] + e.clientY - g.sy];
      // follow-up: the card's drawn middle is highest not at the room's edge but where its height over the floor meets the camera's (further out it sinks back toward the horizon).
      // So along the pointer's own line the drawn middle climbs with distance up to that highest point (or the room's edge, if that comes first): a pointer at or below it puts the
      // middle under the pointer (found by bisection on the near side, so it cannot overshoot), a pointer above it moves the card out to the room's edge over a short run of the pointer's travel (RAMP), and a pointer coming back
      // brings it under the pointer again with no jump; sideways the middle keeps following the pointer, found by correcting the line's direction
      const RAMP = 40, edge = Math.max(keepIn, Math.hypot(g.from[0], g.from[1])); let q: [number, number] = [0, 0], ax = want[0];   // edge: the room's, or where the thing stood when it stands further out (clampXZ)
      for (let k = 0; k < 6; k++) {
        const d = rayAt(ax, g.c0[1]).direction, h = Math.hypot(d.x, d.z) || 1, ux = d.x / h, uz = d.z / h, cx = camera.position.x, cz = camera.position.z, bb = cx * ux + cz * uz;
        const far = Math.max(4, -bb + Math.sqrt(Math.max(0, bb * bb - (cx * cx + cz * cz - edge * edge))));   // where the line meets the room's edge
        const at = (t: number): [number, number] => [cx + ux * t, cz + uz * t], hi = (t: number) => midPx(at(t))[1];
        let top = 4, topY = Infinity; const N = 64;
        for (let i = 0; i <= N; i++) { const t = 4 + ((far - 4) * i) / N, y = hi(t); if (y < topY) { topY = y; top = t; } }
        const lo = Math.max(4, top - (far - 4) / N), up = Math.min(far, top + (far - 4) / N);
        for (let i = 0; i <= 16; i++) { const t = lo + ((up - lo) * i) / 16, y = hi(t); if (y < topY) { topY = y; top = t; } }
        let t = top;   // above the highest point the card goes on out to the room's edge over RAMP px of the pointer's travel, so nothing jumps and the card still ends at the edge
        if (want[1] <= topY) t = top + (far - top) * Math.min(1, (topY - want[1]) / RAMP);
        else { let a = 4, b = top; if (hi(a) <= want[1]) t = a; else { for (let i = 0; i < 24; i++) { const m = (a + b) / 2; if (hi(m) > want[1]) a = m; else b = m; } t = (a + b) / 2; } }
        q = at(t); ax += want[0] - midPx(q)[0];
      }
      let at = clampXZ(q[0], q[1], g.from);
      const cx = at[0] - camera.position.x, cz = at[1] - camera.position.z, d = Math.hypot(cx, cz);
      if (d < 4) at = clampXZ(camera.position.x + (cx / (d || 1)) * 4, camera.position.z + (cz / (d || 1)) * 4, g.from); /* never put down in the user's face */
      g.at = at;
      setSpots((s) => ({ ...s, [g.id]: g.at }));
    };
    const up = () => {
      const g = grab.current; if (!g) return; grab.current = null; navLock(false); document.body.style.cursor = "";
      if (!g.moved && linkRef.current) {   // F5: linking: a click on another thing draws the user's line (on a pair the user linked, takes it back)
        hold.current = false; const from = linkRef.current; if (g.id === from) return;
        setLink(null); const e = (doc?.edges ?? []).find((x) => (x.fromNode === from && x.toNode === g.id) || (x.fromNode === g.id && x.toNode === from));
        if (!e) void write("/his", { op: "link", a: from, b: g.id }); else if (e.x3d?.by === "him") void write("/his", { op: "unlink", id: e.id });
        return;
      }
      if (!g.moved) {
        hold.current = false; const k = g.n.x3d?.kind;
        if (g.wasFocused && k === "attachment") { const nm = g.n.x3d?.title || "the file"; void write("/open", { id: g.id }, (why) => sayLine(`${nm} was not opened: ${why ?? "the room did not answer"}`)).then((j) => { if (j) sayLine(j.revealed ? `${nm} is kept, but its type is never opened by a click (it could run code): shown in Finder instead` : `${nm} is opening ${j.inBrowser ? "in a tab here" : "in its own app"}`); }); return; }   // files: a second click opens the kept file through the helper, in its default app (a PDF in a tab of this browser)
        if (g.wasFocused && k === "link") { const u = safeLink(g.n.x3d?.url); if (!u) { sayLine("This link is not opened: it is not a plain https address"); return; } const host = u.hostname.replace(/^www\./, ""), shown = SHOWN.get(g.id);
          if (shown !== u.href) { SHOWN.set(g.id, u.href); dispatchEvent(new Event("megatabs:link-changed")); sayLine(`The link now points to ${host}: click again to open it`); return; }   // the address changed after the caption was drawn: nothing opens, the caption is redrawn
          sayLine(`Opening ${host} in a new tab`); openLink(u.href, () => sayLine(`${host} could not be opened in a new tab`)); return; }   // a second click opens the card's address, re-checked now (an AI wrote it)
        if (g.wasFocused && (k === "voice" || k === "video")) { setPlaying((p) => (p === g.id ? null : g.id)); return; }   // a video plays and stops like a sound
        if (g.wasFocused && k === "drawing" && g.n.x3d?.spec?.kind === "system" && g.sys) { sysGo(g.id, g.sys === BACK_ID ? null : g.sys); return; }   // volumetric engine: a click on a part with an inside goes into it, Back comes out; never the flat full window
        if (g.wasFocused && k === "drawing" && g.n.x3d?.spec) { openDrawingFull(g.n.x3d.spec, g.n.x3d.title || g.n.text, g.n.x3d.made?.full); return; }   // the drawing full window at its own scale          // N3: a sound plays on a click in focus
        if (g.wasFocused && k === "note" && g.n.x3d?.by === "him") { openWriter({ id: g.id, was: g.n.text ?? "", at: atOf(g.n), text: takeKeptRef.current(g.id) ?? g.n.text ?? "" }); return; } // edit the user's note
        if (g.wasFocused && k === "table" && g.n.x3d?.table?.dims === 2 && bigFlagOn()) { (W_.__openSheet as ((room: string, tid: string, title: string) => void) | undefined)?.(key, String(g.n.x3d.table.id), g.n.x3d.title ?? g.n.text ?? "table"); return; }   // Co-work slice 2: the second click on a sheet opens the windowed grid
        if (g.wasFocused && g.n.x3d?.body && TABLE_DIMS.has(g.id)) {   /* like every thing, the first click goes in, the second opens it */ (W_.__openText as ((title: string, md: string, wide?: boolean) => void) | undefined)?.(g.n.x3d.title ?? g.n.text ?? "", g.n.x3d.body, true); return; }   // one click from the room opens the big table full size
        if (g.wasFocused && k === "file" && g.n.file && g.n.x3d?.body && onOpen(g.n.file)) return;   // a note that is one of this room's md files (a table note carries its words too) reads in the room's reader: its rail, ← and → step, Esc back; its own words only when the room does not hold the file
        if (g.wasFocused && g.n.x3d?.body) { (W_.__openText as ((title: string, md: string) => void) | undefined)?.(g.n.x3d.title ?? g.n.text ?? "", g.n.x3d.body); return; } // a text tile reads its own markdown one step in
        if (g.wasFocused && k === "pile") { const title = String(g.n.x3d?.title ?? g.n.text ?? "a pile");   // the second click opens the reader on the pile's files as the folder holds them now
          void fetch(pileUrl(key, g.id, false), { cache: "no-store" }).then((r) => r.json()).then((j) => { const files = Array.isArray(j?.files) ? j.files : []; if (!files.length) { sayLine(`${title} holds no notes it can show`); return; } PILE_COUNT.set(g.id, files.length); (W_.__openPile as ((t: string, f: unknown[]) => void) | undefined)?.(title, files); }, () => sayLine(`${title} was not opened: the room did not answer`)); return; }
        if (g.n.file && k !== "model" && k !== "image") onOpen(g.n.file);   // the shell goes in on the first click and reads on the second
        return;
      }
      void write("/move", { id: g.id, at: g.at.map((v) => Math.round(v * 100) / 100) }, () => setSpots({}));
    };
    // flag preview-card: Go in / Read on the card act as a second click on the focused thing (the same cascade above); Read on a system opens its full readout, Go in on a system goes into its first inside part, or the readout when it has none
    const pv = (e: Event) => {
      const d = (e as CustomEvent<{ id: string; read: boolean }>).detail; if (!d || focusId() !== d.id || grab.current) return;
      const n = latest.current.things.find((t) => t.id === d.id); if (!n) return;
      const spec = n.x3d?.spec, sysSpec = n.x3d?.kind === "drawing" && spec?.kind === "system", inside = sysSpec ? firstInside(spec) : null;
      if (sysSpec && (d.read || !inside)) { openDrawingFull(spec as Spec, n.x3d?.title || n.text, n.x3d?.made?.full); return; }   // same full headings as the normal Read path (:591)
      grab.current = { id: n.id, from: atOf(n), sx: 0, sy: 0, c0: [0, 0], moved: false, n, wasFocused: true, at: atOf(n), sys: inside ?? undefined }; up();
    };
    addEventListener("megatabs:preview-act", pv);
    addEventListener("pointermove", move); addEventListener("pointerup", up); addEventListener("pointercancel", up);
    return () => { removeEventListener("megatabs:preview-act", pv); removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", up); };
  }, [camera, gl, onOpen, navLock, keepIn, doc, spots]);

  // ---- draw in 3D
  const pen = useRef<{ plane: THREE.Plane; pts: number[] } | null>(null);
  useLayoutEffect(() => {   // layout effect: a press right after the last stroke was kept (strokes.length changes) or after P was lost
    const el = gl.domElement;
    const down = (e: PointerEvent) => {
      if (!drawRef.current || e.button !== 0) return;
      e.stopPropagation(); navLock(true); hold.current = true;
      const dir = camera.getWorldDirection(new THREE.Vector3());
      let plane: THREE.Plane;
      if (dir.y < -0.42) plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.03); // looking down: draw on the floor
      else { const f = new THREE.Vector3(dir.x, 0, dir.z).normalize(); plane = new THREE.Plane().setFromNormalAndCoplanarPoint(f.clone().negate(), camera.position.clone().addScaledVector(f, 8)); }
      pen.current = { plane, pts: [] }; add(e);
    };
    const add = (e: PointerEvent) => {
      const p = pen.current; if (!p) return;
      const q = rayAt(e.clientX, e.clientY).intersectPlane(p.plane, hit); if (!q) return;
      const [x, z] = clampXZ(q.x, q.z), y = THREE.MathUtils.clamp(q.y, 0.03, MAX_Y), n = p.pts.length;
      if (n >= 3 && Math.hypot(x - p.pts[n - 3], y - p.pts[n - 2], z - p.pts[n - 1]) < 0.05) return;
      if (n >= 3 * 1300) return;
      p.pts.push(x, y, z); setDraft([...p.pts]);
    };
    const up = () => {
      const p = pen.current; if (!p) return; pen.current = null; navLock(false); setDraft(null);
      if (p.pts.length < 6 || !ink) { hold.current = false; return; }
      const pts = p.pts; void write("/strokes", (d) => ({ id: ink.id, strokes: [...inkOf(d), pts] }), refused("That line was not kept"));
    };
    el.addEventListener("pointerdown", down, { capture: true }); addEventListener("pointermove", add); addEventListener("pointerup", up); addEventListener("pointercancel", up);
    return () => { el.removeEventListener("pointerdown", down, { capture: true }); removeEventListener("pointermove", add); removeEventListener("pointerup", up); removeEventListener("pointercancel", up); };
  }, [camera, gl, ink?.id, strokes.length, navLock, keepIn]);

  // ---- writing a note. A plain <input> takes the keys (the shell ignores keys aimed at an INPUT, so W A S D type letters and never move the user);
  // the words show live on the tile at its spot in the room, large. Enter keeps, Esc drops; a click elsewhere keeps what is written.
  const box = useRef<HTMLInputElement | null>(null);
  // the input takes the keys at once, not a frame later: on a slow machine a letter typed in between walked the user (and the key stuck down) or was lost
  // The writer is open from this call on (writerRef now, not at the next render), so an Enter typed before React draws still keeps the note;
  // the second take (next frame) acts only while this same writer is open: after a quick Enter it would bring back a closed, empty writer
  // that keeps the focus and swallows the next N key and typed words (the stuck writer).
  const writerGen = useRef(0);
  const openWriter = (w: Writer) => { writerRef.current = w; const gen = ++writerGen.current; setWriter(w); document.body.classList.add("writing"); const take = () => { const b = box.current; if (b && writerRef.current && writerGen.current === gen && document.activeElement !== b) { b.value = w.text; b.style.display = "block"; b.focus(); b.setSelectionRange(b.value.length, b.value.length); } }; take(); requestAnimationFrame(take); };
  const startNote = () => { if (drawRef.current || writerRef.current || document.querySelector(".reader")) return; const p = freeSpot(WRITE_AT, 0.8, 1);
    // no free place in view: the user still types in front of the user; the note is kept at the free place out of view and the edge chip points to it
    const text = takeKept() ?? "";
    openWriter(p.out ? { at: freeAhead(), text, save: p.at, side: p.side } : { at: p.at, text }); };
  // The room changes while the user writes: nothing half-written is saved, here or in the next room. The words wait for this room: N, or the same note opened again.
  // One slot per note, one for a new note. An edit whose note is gone (this room's doc is loaded and does not hold it) comes back as a new note.
  const NOTE_KEEP = "megatabs-note-kept:" + key + ":";
  const takeKept = (id?: string): string | null => { try {
    const gone = () => docFor.current !== key ? undefined : Object.keys(localStorage).find((k) => k.startsWith(NOTE_KEEP) && k !== NOTE_KEEP + "new" && !byId(k.slice(NOTE_KEEP.length)));
    const slot = id ? NOTE_KEEP + id : localStorage.getItem(NOTE_KEEP + "new") !== null ? NOTE_KEEP + "new" : gone(); if (!slot) return null;
    const words = localStorage.getItem(slot); localStorage.removeItem(slot); return words; } catch { return null; } };
  takeKeptRef.current = takeKept;
  useLayoutEffect(() => {
    const keepWords = () => { const w = writerRef.current; if (!w) return; const text = box.current?.value ?? w.text;
      if (text.trim() && text !== w.was) try { localStorage.setItem(NOTE_KEEP + (w.id ?? "new"), text); } catch { /* storage blocked */ } };
    addEventListener("pagehide", keepWords);   // the tab closed or reloaded under an open note
    return () => { removeEventListener("pagehide", keepWords); if (!writerRef.current) return; keepWords();
      const b = box.current; writerRef.current = null; setWriter(null); if (b) { b.blur(); b.style.display = "none"; b.value = ""; } };
  }, [key]);
  const freeAhead = (): [number, number] => { const d = camera.getWorldDirection(new THREE.Vector3()), g = new THREE.Vector2(d.x, d.z); if (g.lengthSq() < 1e-6) g.set(0, -1); g.normalize(); return clampXZ(camera.position.x + g.x * 7, camera.position.z + g.y * 7); };
  const chip = (id: string, side: "left" | "right", at: [number, number], text?: string) => dispatchEvent(new CustomEvent("megatabs:new-out-of-view", { detail: { id, side, at, text } })); // text: the user's note (the bottom line names it) // edge chip
  const startRef = useRef(startNote); startRef.current = startNote;
  // (12 notes typed fast all landed on one spot): a note the user kept is a taken place from the moment the user keeps it, not from
  // when its write comes back and the room doc is pulled; until a thing of the doc stands there, placeThings counts it (at its full tile size)
  const pendingRef = useRef<{ at: [number, number]; t: number }[]>([]);
  const finish = (keep: boolean) => {
    const w = writerRef.current, b = box.current; if (!w) return;
    const text = (b?.value ?? w.text).replace(/\s+/g, " ").trim();
    writerRef.current = null; setWriter(null); if (b) { b.blur(); b.style.display = "none"; b.value = ""; }
    if (!keep || !text || (w.id && text === byId(w.id)?.text)) return;
    if (!w.id) pendingRef.current.push({ at: w.save ?? w.at, t: performance.now() });
    hold.current = true; void write("/his", w.id ? { op: "edit", id: w.id, text } : { op: "add", text, at: w.save ?? w.at }, refused(w.id ? "The note was not changed" : "The note was not kept")).then((j) => { if (j?.id && w.save) chip(j.id, w.side ?? "right", w.save, text); });
  };
  const finishRef = useRef(finish); finishRef.current = finish;
  useEffect(() => {
    const b = document.createElement("input");
    b.className = "bubble-writer"; b.maxLength = 280; b.setAttribute("aria-label", "Write a note. Enter keeps it, Esc drops it.");
    Object.assign(b.style, { position: "fixed", left: "50%", bottom: "-60px", width: "1px", height: "1px", opacity: "0", display: "none", zIndex: "1" });
    b.oninput = () => { const w = writerRef.current; if (w) setWriter({ ...w, text: b.value }); };
    b.onkeydown = (e) => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); finishRef.current(true); } else if (e.key === "Escape") { e.preventDefault(); finishRef.current(false); } };
    b.onblur = () => { if (document.activeElement !== b && writerRef.current) finishRef.current(true); };
    document.body.appendChild(b); box.current = b;
    const hint = document.createElement("div"); hint.className = "bubble-writer-hint caption"; hint.textContent = "Enter keeps the note · Esc drops it";
    Object.assign(hint.style, { display: "none", zIndex: "20", pointerEvents: "none" });   // same place and size as every other hint
    document.body.appendChild(hint);
    return () => { b.remove(); hint.remove(); box.current = null; };
  }, []);
  useEffect(() => { const h = document.querySelector<HTMLDivElement>(".bubble-writer-hint"); if (h) h.style.display = writer ? "" : "none"; document.body.classList.toggle("writing", !!writer); navLock(!!writer); }, [!!writer]);
  const draftFace = useMemo(() => (writer ? noteFace(writer.text, "", { lines: 4, caret: true, size: HIS }) : null), [writer?.text, !!writer]);
  useEffect(() => () => { draftFace?.t.dispose(); }, [draftFace]);
  const draftFaceGroup = useRef<THREE.Group>(null);
  useFace3(draftFaceGroup);

  // ---- a sound plays on a click in focus and stops on Back (any way the focus leaves it)
  const audio = useRef<HTMLMediaElement | null>(null);
  useEffect(() => {
    audio.current?.pause(); audio.current = null; if (!playing) return;
    const n = byId(playing), src = n?.x3d?.src; if (!src) { setPlaying(null); return; }
    if (n?.x3d?.kind === "video") {   // F5: the square plays its video in place; Back (focus leaves it) or a second click stops it at that frame
      let live = true, raf = 0; const stopAt = setInterval(() => { if (focusId() !== playing) setPlaying(null); }, 200);
      void videoFace(src).then((vf) => { if (!live) return; const v = vf.video; audio.current = v; v.onended = () => setPlaying(null);
        const tick = () => { if (!live) return; vf.draw(true); keep(); raf = requestAnimationFrame(tick); };
        void v.play().then(() => { if (live) tick(); }, (e) => { console.warn("[bubblethings] video did not play", e); setPlaying(null); }); });
      return () => { live = false; cancelAnimationFrame(raf); clearInterval(stopAt); void videoFace(src).then((vf) => { vf.video.pause(); vf.draw(false); keep(); }); };
    }
    const a = new Audio(src); a.onended = () => setPlaying(null); audio.current = a; void a.play().catch((e) => { console.warn("[bubblethings] sound did not play", e); });
    const h = setInterval(() => { if (focusId() !== playing) setPlaying(null); }, 200);
    return () => { clearInterval(h); a.pause(); };
  }, [playing]);

  // ---- keys + the Draw and Note buttons (plain DOM; this component lives inside the Canvas)
  useEffect(() => {
    const mk = (cls: string, title: string, right: string, onClick: () => void) => {
      const b = document.createElement("button"); b.className = cls; b.title = title;
      Object.assign(b.style, { position: "fixed", top: "14px", right, zIndex: "20", padding: "8px 16px", borderRadius: "18px", border: "1px solid #ddd5c6", background: "#fffdf9", color: INK, font: "500 15px \"Avenir Next\", Avenir, -apple-system, sans-serif", cursor: "pointer" });
      b.onclick = onClick; document.body.appendChild(b); return b;
    };
    const drawGrow = () => (Number(document.documentElement.style.getPropertyValue("--draw-grow").replace("px", "")) || 0) + (Number(document.documentElement.style.getPropertyValue("--slice-w").replace("px", "")) || 0);   // what stands right of Note: Draw's growth and Slice
    const d = mk("bubble-draw", "Draw a line in the room (P). Z removes the last line. Esc stops drawing.", "14px", () => setDrawOn((v) => !v));
    const n = mk("bubble-note", "Write a note where you stand (N). Enter keeps it, Esc drops it.", "calc(100px + var(--draw-grow, 0px) + var(--slice-w, 0px))", () => startRef.current());
    n.textContent = "Note";
    const near = (e: PointerEvent) => n.classList.toggle("near", e.clientY < 70 && e.clientX > innerWidth - 260 - drawGrow()); addEventListener("pointermove", near); // at rest the Note button is not drawn
    // never over the reader's close corner: CSS, not a 150 ms poll
    const css = document.createElement("style"); css.textContent = ".bubble-note{opacity:0;transition:opacity .3s}.bubble-note.near{opacity:.38}.bubble-note:hover{opacity:1}body:has(.reader) .bubble-draw,body:has(.reader) .bubble-note{display:none!important}"; document.head.appendChild(css);
    return () => { removeEventListener("pointermove", near); d.remove(); n.remove(); css.remove(); };
  }, []);
  useEffect(() => {
    const b = document.querySelector<HTMLButtonElement>(".bubble-draw");
    if (b) { b.textContent = "Draw"; const off = b.offsetWidth; b.textContent = drawOn ? "Drawing: on" : "Draw";   // the wider words push what sits left of Draw by the width they add, so nothing is covered
      document.documentElement.style.setProperty("--draw-grow", Math.max(0, b.offsetWidth - off) + "px"); b.style.background = drawOn ? INK : "#fffdf9"; b.style.color = drawOn ? "#fff" : INK; }
    gl.domElement.style.cursor = drawOn ? "crosshair" : "";
  }, [drawOn]);
  const lastRemoved = useRef(0);
  // the same remove and put-back writes as X and U, also behind a visible button; the room keeps what was taken out in its archive
  const removable = (f: NonNullable<ReturnType<typeof byId>>) => !!f.x3d && f.x3d.kind !== "sketch" && (f.x3d?.kind !== "model" || !!f.x3d?.made);
  const takeOut = (f: NonNullable<ReturnType<typeof byId>>) => {
    hold.current = true; lastRemoved.current = Date.now();
    void write("/his", { op: "remove", id: f.id }, refused("Not taken out")).then((ok) => { if (ok) { dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); offerPutBack(); } }); // back to where the user was
  };
  const putBack = () => { hold.current = true; void write("/his", { op: "restore" }, refused("Nothing put back")); };
  const act = useRef({ takeOut, putBack, removable }); act.current = { takeOut, putBack, removable };
  // buttons in their own spots, left of Make (which ends 258 px from the right edge): Remove at 272, Put back / Removed (N) left of it; both hide under the reader like Make and Draw
  const [freshAt, setFreshAt] = useState(0), [removedN, setRemovedN] = useState(0), [tk, setTick] = useState(0);
  const offerPutBack = () => setFreshAt(Date.now());
  const BTN = { position: "fixed", top: "14px", zIndex: "20", padding: "8px 16px", borderRadius: "18px", border: "1px solid #ddd5c6", background: "#fffdf9", color: INK, font: "500 15px \"Avenir Next\", Avenir, -apple-system, sans-serif", cursor: "pointer" };
  useEffect(() => {
    const css = document.createElement("style"); css.textContent = "body:has(.reader) .bubble-remove,body:has(.reader) .bubble-putback{display:none!important}"; document.head.appendChild(css);
    return () => css.remove();
  }, []);
  useEffect(() => {   // how many removed things U would put back, read from the room's archive after every change of the room
    let live = true;
    void fetch(`${DOOR}/removed`, { cache: "no-store" }).then((r) => r.json()).then((j) => { if (live) setRemovedN(Number(j?.removed) || 0); }).catch(() => {});
    return () => { live = false; };
  }, [doc]);
  useEffect(() => {   // a Remove button while a thing the user made is in focus (X does the same)
    document.querySelector(".bubble-remove")?.remove();
    const f = byId(focus); if (!f || !act.current.removable(f)) return;
    const b = document.createElement("button"); b.className = "bubble-remove"; b.textContent = "Remove"; b.title = "Take this out of the room. It is kept in the room's archive and Put back (U) brings it back.";
    Object.assign(b.style, BTN, { right: "calc(272px + var(--draw-grow, 0px) + var(--slice-w, 0px))" });
    b.onclick = () => act.current.takeOut(f); document.body.appendChild(b);
    return () => b.remove();
  }, [focus, things]);
  useEffect(() => {   // the way back stays on screen while the room's archive holds a removed thing: "Put back" for the first seconds, then "Removed (N)"
    document.querySelector(".bubble-putback")?.remove();
    if (removedN <= 0) return;
    const ms = Number((window as unknown as { __MT_PUTBACK_MS?: number }).__MT_PUTBACK_MS ?? 30000), left = freshAt + ms - Date.now(), fresh = freshAt > 0 && left > 0;
    const b = document.createElement("button"); b.className = "bubble-putback"; b.textContent = fresh ? "Put back" : `Removed (${removedN})`;
    b.title = `${removedN} thing${removedN === 1 ? "" : "s"} taken out of this room, kept in its archive. Click to put the last one back (U).`;
    Object.assign(b.style, BTN, { right: "calc(366px + var(--draw-grow, 0px) + var(--slice-w, 0px))" });
    b.onclick = () => act.current.putBack(); document.body.appendChild(b);
    const t = fresh ? window.setTimeout(() => setTick((n) => n + 1), left + 20) : 0;
    return () => { clearTimeout(t); b.remove(); };
  }, [removedN, freshAt, tk]);
  useLayoutEffect(() => {   // layout effect: Z, X, U right after a stroke or a thing changed ran the old closure
    const k = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (document.querySelector(".reader") || tag === "INPUT" || tag === "TEXTAREA" || writerRef.current || e.metaKey || e.ctrlKey || e.altKey) return;
      const c = e.key.toLowerCase(), f = byId(focusId());
      if (c === "p") setDrawOn((v) => !v);
      else if (c === "n" && !drawRef.current) { e.preventDefault(); startNote(); }
      else if (e.key === "Escape" && drawRef.current) setDrawOn(false);
      else if (c === "z" && strokes.length && ink && !pen.current) { hold.current = true; void write("/strokes", (d) => ({ id: ink.id, strokes: inkOf(d).slice(0, -1) }), refused("The last line was not taken back")); }
      else if ((c === "x" || e.key === "Delete") && f && removable(f)) takeOut(f);   // remove the thing the user made (or a made thing the user moved, models too) that is in focus
      else if (c === "u") putBack();   // put back the last thing the user removed
      else if (c === "l" && (f || linkRef.current) && !drawRef.current) { e.preventDefault(); setLink(linkRef.current ? null : f!.id); }   // F5: link from the thing the user is in
      else if (c === "g" && f && specFor(f.file)) { hold.current = true; const on = !f.x3d?.drawing;   // the view takes in both
        // (door-pid): the ask names this page and carries its own list, so the door answers for this page only, and the first G works before any pose
        void write("/his", { op: "drawing", id: f.id, on, pid: PID, ...(on ? { canDraw: (W_.__canDraw as () => string[])() } : {}) }, refused("The drawing was not turned on")).then((j) => {
          if (j && on && j.drawing === false) sayLine(`The drawing was not turned on: ${j.why ?? "the room did not answer"}`); else if (j) setTimeout(() => dispatchEvent(new Event("bubble:reframe")), 120); }); }
    };
    addEventListener("keydown", k); return () => removeEventListener("keydown", k);
  }, [strokes.length, ink?.id, doc]);

  /** N6 + P: a place the user can see, in front of the user first, then wider and further, at the given distances, else the nearest free place
   *  out of view on the `prefer` side. The rule itself is placeInView in aidoor/bubblegeom.ts (one rule for the page and every maker); here
   *  the page hands it the user's pose as drawn and every thing as drawn (scale, height, a drawing beside its note as its own row). */
  const freeSpot = (radii: number[], half = 0.9, prefer: -1 | 1 = 1): { at: [number, number]; out: boolean; side: "left" | "right" } => {
    const W = gl.domElement.clientWidth, H = gl.domElement.clientHeight, fc = faceOf(camera);
    const v = { pos: camera.position.toArray() as [number, number, number], yaw: fc.yaw, pitch: fc.pitch, fov: (camera as THREE.PerspectiveCamera).fov, aspect: W / Math.max(H, 1) };
    return placeInView(v, placeThings(), { W, H, radii, half, prefer, ink: strokes, keepIn, words: HIS, wordsMin: 16 });
  };
  // (door-truth): the files of the room's notes whose room drawing this page can draw (specFor); sent with the pose, the door answers G from it.
  // The extension bundle has no room drawings, so there this list is empty and the door says so, never a drawing the page cannot draw.
  W_.__canDraw = () => [...new Set(thingsRef.current.filter((n) => typeof n.file === "string" && !!specFor(n.file)).map((n) => n.file as string))].slice(0, 64);
  W_.__placeThings = () => placeThings();   // the door places made things by placeInView with the things as drawn (seat boosts, drawn heights)
  /** Every thing in the room as drawn, in placeInView's terms (a model upright; a tile at its scale and drawn height; a note's drawing beside it). */
  const placeThings = (): PlaceThing[] => [...pendingThings(), ...thingsRef.current.flatMap((n) => { const a = atOf(n);
    if (n.x3d?.kind === "model") return [{ id: n.id, kind: "model", at: a, pts: modelPts(n), solid: bodyOf(n.x3d).solid }];
    const s = scaleOf(n, a), out: PlaceThing[] = [{ id: n.id, kind: n.x3d?.kind ?? "note", at: a, scale: s, h: (TILE_H.get(n.id) ?? CARD_H) * s, ...(FOOT.has(n.id) ? { fw: FOOT.get(n.id)!.w, fy: [FOOT.get(n.id)!.y0, FOOT.get(n.id)!.y1] as [number, number] } : {}) }];
    if (n.x3d?.drawing) out.push({ id: n.id + ":drawing", kind: "drawing-of", at: a, scale: s, h: 2.6 * s, shift: -BESIDE * s }); return out; })];
  // kept notes not in the doc yet; one goes once a thing of the doc stands at its spot (or after 20 s, a write that never landed)
  const pendingThings = (): PlaceThing[] => { const now = performance.now(), docAts = thingsRef.current.map((n) => atOf(n));
    pendingRef.current = pendingRef.current.filter((p) => now - p.t < 20_000 && !docAts.some((a) => Math.abs(a[0] - p.at[0]) < 0.02 && Math.abs(a[1] - p.at[1]) < 0.02));
    return pendingRef.current.map((p, i) => { const s = tileScale(p.at); return { id: "pending-" + i, kind: "note", at: p.at, scale: s, h: CARD_H * s }; }); };
  // ---- F5: a picture, a .glb model or a video file the user drops on the room
  // is kept in it (the door's /drop; its kind is read from the file's first bytes there), at a free place in view, and stays after a reload. At most
  // 4 files a drop. A file the door will not keep says so in one calm line for 4 s, in the hint's place.
  useEffect(() => {
    const say = sayLine;
    const b64 = (file: File) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).replace(/^data:[^,]*,/, "")); r.onerror = () => rej(r.error); r.readAsDataURL(file); });
    const over = (e: DragEvent) => { if (e.dataTransfer?.types.includes("Files")) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; } };
    const drop = async (e: DragEvent) => { const files = [...(e.dataTransfer?.files ?? [])]; if (!files.length) return; e.preventDefault();
      if (document.querySelector(".reader")) { say("Close the reader (Esc), then drop it on the room"); return; }
      const max = Number((W_ as { __MT_DROP_MAX?: number }).__MT_DROP_MAX) || 12 * 1024 * 1024, kb = (n: number) => (n >= 1048576 ? `${Math.round(n / 1048576)} MB` : `${Math.round(n / 1024)} KB`);   // the extension's room sets its own limit
      for (const file of files.slice(0, 4)) {
        if (file.size > max) { say(`${file.name} is too big to keep here: ${kb(file.size)}, at most ${kb(max)}`); continue; }
        // a model stands further out (it is tall and wide: at a note's 7 it fills the view); each kept place counts as taken for the next file
        const model = /\.(glb|gltf)$/i.test(file.name), p = freeSpot(model ? [14, 16, 18, 20, 12] : WRITE_AT, 0.9, 1), data = await b64(file); hold.current = true;
        pendingRef.current.push({ at: p.at, t: performance.now() });
        const j = await write("/drop", { name: file.name, data, at: p.at }, (why) => say(`${file.name} was not kept: ${why ?? "the room did not answer"}`));
        if (j?.id && p.out) chip(j.id, p.side, p.at); } };
    addEventListener("dragover", over); addEventListener("drop", drop);
    return () => { removeEventListener("dragover", over); removeEventListener("drop", drop); };
  }, [doc, spots, camera]);

  // ---- a note from the drawer comes in at a free place in front of the user that hides nothing on screen
  useEffect(() => {
    const bring = (e: Event) => {
      const d = (e as CustomEvent<{ room: string; path: string }>).detail; if (!d?.path) return;
      const p = freeSpot([9, 10.5, 12, 13.5, 15, 7], 0.9, -1);   // nearer first (≥ 16 px at the seat); out of view on the drawer's side (left) when the view is full   // nearer first: a brought note reaches ≥ 16 px at the seat
      void write("/bring", { path: d.path, at: p.at }).then((j) => { if (j?.id && p.out && !j.already) chip(j.id, p.side, p.at); });
    };
    addEventListener("megatabs:bubble-add", bring); return () => removeEventListener("megatabs:bubble-add", bring);
  }, [doc, spots, camera]);

  // ---- each label's side, measured on screen after the user's input ends (and on a room read, a resize, a landing, the loop stopping)
  const [labelRev, setLabelRev] = useState(0);
  useEffect(() => {
    let t = 0;
    const place = () => { if (!LABEL_SIDE.size && !thingsRef.current.some((n) => n.x3d?.labelAt)) return;   // no label asked in this room: no measuring
      const P = (W_.__bubbleThingsProbe as (() => { things: { id: string; owner?: string; box?: number[]; seen?: boolean }[] }) | undefined)?.(); if (!P) return;
      const r = gl.domElement.getBoundingClientRect(); camera.updateMatrixWorld(); let changed = false;
      const lids = [...document.querySelectorAll<HTMLElement>(".homebtn:not(.bubble-slice *), .bubble-draw, .crumbs b, .caption, .make-line, .made-line, .bubble-ai-say")].filter((e) => { const cs = getComputedStyle(e); return cs.display !== "none" && !!e.textContent && Number(cs.opacity) > 0.05; })
        .map((e) => { const q = e.getBoundingClientRect(); return [q.left, q.top, q.right, q.bottom]; }).filter((b) => b[2] > b[0] && b[3] > b[1]);
      for (const n of thingsRef.current) { const text = labelText(n), fg = FACE_BY_ID.get(n.id); if (!text || !fg || n.x3d?.drawing) { if (LABEL_SIDE.delete(n.id)) changed = true; continue; }
        const a = atOf(n), sc = scaleOf(n, a), th = TILE_H.get(n.id) ?? CARD_H, l = labelOf(text), want = n.x3d!.labelAt!;
        const others = P.things.filter((x) => x.seen && x.box && x.id !== n.id && x.owner !== n.id).map((x) => x.box!);
        const fits = (side: "under" | "beside") => { const [x, y] = labelPos(side, th, cardY(a), sc, l), ps = [-1, 1].flatMap((sx) => [-1, 1].map((sy) => {
            const v = fg.localToWorld(new THREE.Vector3(x + (sx * sc * l.w) / 2, y + (sy * sc * l.h) / 2, 0)).project(camera); return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height, v.z < 1 ? 1 : 0]; }));
          if (!ps.every((p) => p[2])) return false; const b = [Math.min(...ps.map((p) => p[0])), Math.min(...ps.map((p) => p[1])), Math.max(...ps.map((p) => p[0])), Math.max(...ps.map((p) => p[1]))];
          if (b[2] < r.left || b[0] > r.right || b[3] < r.top || b[1] > r.bottom) return true;   // wholly off screen: nothing to cover
          if (b[0] < r.left || b[2] > r.right || b[1] < r.top || b[3] > r.bottom) return false;   // a label cut by the window edge is not a label that fits; it falls back, else hides
          return ![...others, ...lids].some((o) => o[0] < b[2] && o[2] > b[0] && o[1] < b[3] && o[3] > b[1]); };
        const side = fits(want) ? want : fits(want === "under" ? "beside" : "under") ? (want === "under" ? "beside" : "under") : "none";
        if (LABEL_SIDE.get(n.id) !== side) { LABEL_SIDE.set(n.id, side); changed = true; } }
      if (changed) setLabelRev((v) => v + 1); };
    const later = () => { clearTimeout(t); t = window.setTimeout(place, 350); };
    const evs = ["pointerup", "wheel", "keyup", "resize", "bubble:moved", "bubble:home-landed", "megatabs:landed", "bubble:ui"]; for (const e of evs) addEventListener(e, later, { passive: true }); later();
    return () => { clearTimeout(t); for (const e of evs) removeEventListener(e, later); }; }, [doc, camera, gl]);
  // ---- probe surface (read only): what is here, where it sits on screen
  useEffect(() => {
    // keeps the camera out of each sphere {pos, r}; current after every move (spots) and every save
    W_.__linkOf = (id: string) => { const url = thingsRef.current.find((n) => n.id === id)?.x3d?.url, h = safeLink(url)?.href; if (h) SHOWN.set(id, h); else SHOWN.delete(id); return url; };   // a link card's address as the room holds it now (the caption re-checks it)
    W_.__bubbleThings = () => things.map((n) => { const a = atOf(n), m = n.x3d!.kind === "model";
      return { id: n.id, pos: [a[0], m ? MODEL_H / 2 : cardY(a), a[1]], r: m ? 3 : (Math.hypot(CARD_W, CARD_H) / 2 + 0.6 + (n.x3d?.drawing ? BESIDE / 2 : 0)) * scaleOf(n, a) }; });
    // probe truth: a thing as drawn, every vertex of every mesh in its group projected (points behind the user dropped); px. A soft shadow
    // (userData.look "shadow": the card shadow is a 1.9x plane, mostly clear) is a look and not the thing, so it is left out (fill-glide)
    W_.__bubbleDrawn = (id: string) => { const g = scene.getObjectByName("thing:" + id) ?? (() => { let x: THREE.Object3D | undefined; scene.traverse((o) => { if (!x && o.userData?.thing === id) x = o; }); return x; })(); if (!g) return null;
      const r = gl.domElement.getBoundingClientRect(), v = new THREE.Vector3(); g.updateMatrixWorld(true); let n = 0, back = 0; const b = [Infinity, Infinity, -Infinity, -Infinity];
      g.traverse((m) => { const mesh = m as THREE.Mesh, pos = mesh.isMesh && mesh.visible && mesh.userData?.look !== "shadow" ? (mesh.geometry.getAttribute("position") as THREE.BufferAttribute | undefined) : undefined; if (!pos) return;
        for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).project(camera); if (v.z >= 1) { back++; continue; } n++;
          const x = r.left + ((v.x + 1) / 2) * r.width, y = r.top + ((1 - v.y) / 2) * r.height; b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); } });
      return { box: b.map(Math.round), points: n, behind: back }; };
    W_.__topicSeen = () => { turnFaces(camera); return topicSeen(scene, camera, gl.domElement, lines as TopicRoute[]); };   // how much of each name and line the user sees
    W_.__bubbleWords = () => wordsOnScreen(scene, camera, gl.domElement.getBoundingClientRect()).map((b) => b.map(Math.round));   // the words and titles of the user's things as drawn now, px (the controls rule and its probe read this)
    W_.__bubbleThingsProbe = () => {
      const r = gl.domElement.getBoundingClientRect();
      const scr = (x: number, y: number, z: number) => { const v = new THREE.Vector3(x, y, z).project(camera); return [Math.round(r.left + ((v.x + 1) / 2) * r.width), Math.round(r.top + ((1 - v.y) / 2) * r.height), v.z < 1 ? 1 : 0]; };
      const tileH = (n: BNode) => TILE_H.get(n.id) ?? CARD_H;
      // a thing on screen as a box (a tile faces the user; the model as its pedestal width and height): whole = every corner in front and inside the window
      const boxOf = (a: [number, number], hw: number, y0: number, y1: number, shift = 0, upright = false) => {
        const fc = faceOf(camera), [lx, lz] = fc.x, rx = -lx, rz = -lz, cy = (y0 + y1) / 2, pv = new THREE.Vector3();   // the tile's right axis (negated: callers pass the beside shift as -BESIDE)
        // a tile's corners as drawn (facePt about its centre); a model stands upright
        const ps = [-1, 1].flatMap((sx) => [y0, y1].map((y) => upright ? scr(a[0] + rx * (shift + hw * sx), y, a[1] + rz * (shift + hw * sx)) : scr(...(facePt(fc, a, cy, -(shift + hw * sx), y - cy, pv).toArray() as [number, number, number]))));
        const box = [Math.min(...ps.map((p) => p[0])), Math.min(...ps.map((p) => p[1])), Math.max(...ps.map((p) => p[0])), Math.max(...ps.map((p) => p[1]))];
        const inside = (p: number[]) => p[2] && p[0] >= r.left && p[0] <= r.right && p[1] >= r.top && p[1] <= r.bottom;
        // seen: some of it is on screen in front of the user (a box with a corner behind the user is not a screen box; it is judged by its corners in front)
        return { box, whole: ps.every(inside), seen: ps.some(inside) || (ps.every((p) => p[2]) && box[2] > r.left && box[0] < r.right && box[3] > r.top && box[1] < r.bottom) };
      };
      // a model on screen is its outline as drawn (pedestal and meshes), every point projected; whole = every point in front and inside the window
      const modelBox = (n: BNode, a: [number, number]) => { const q = modelPts(n), ps: number[][] = []; for (let i = 0; i + 2 < q.length; i += 3) ps.push(scr(a[0] + q[i], q[i + 1], a[1] + q[i + 2]));
        const box = [Math.min(...ps.map((p) => p[0])), Math.min(...ps.map((p) => p[1])), Math.max(...ps.map((p) => p[0])), Math.max(...ps.map((p) => p[1]))];
        const inside = (p: number[]) => p[2] && p[0] >= r.left && p[0] <= r.right && p[1] >= r.top && p[1] <= r.bottom;
        return { box, whole: ps.every(inside), seen: ps.some(inside) || (ps.every((p) => p[2]) && box[2] > r.left && box[0] < r.right && box[3] > r.top && box[1] < r.bottom), pts: MODEL_OUTLINE.has(n.x3d?.src ?? "") ? q : undefined }; };
      // a model's name plate as drawn: its words, its screen box and its height in px
      const nameOf = (id: string) => { let p: THREE.Mesh | undefined; FACE_BY_ID.get(id)?.traverse((o) => { if (o.userData?.modelName) p = o as THREE.Mesh; }); if (!p) return undefined;
        const { width: w, height: ph } = (p.geometry as THREE.PlaneGeometry).parameters;
        const ps = [-1, 1].flatMap((sx) => [-1, 1].map((sy) => scr(...(p!.localToWorld(new THREE.Vector3((sx * w) / 2, (sy * ph) / 2, 0)).toArray() as [number, number, number]))));
        const box = [Math.min(...ps.map((q) => q[0])), Math.min(...ps.map((q) => q[1])), Math.max(...ps.map((q) => q[0])), Math.max(...ps.map((q) => q[1]))];
        return { text: String(p.userData.modelName), box, px: box[3] - box[1], front: ps.every((q) => q[2]) }; };
      const rows: object[] = [];
      for (const n of things) {
        const a = atOf(n), m = n.x3d!.kind === "model", sc = m ? 1 : scaleOf(n, a), h = tileH(n) * sc;
        // the title baseline as drawn (the face group's own matrix, 0.35 under the tile's top), its angle on screen in degrees
        const fg = m ? null : FACE_BY_ID.get(n.id), tb = fg && [-1, 1].map((sx) => scr(...(fg.localToWorld(new THREE.Vector3(sx * (CARD_W / 2) * sc, cardY(a) + h / 2 - 0.35 * sc, 0)).toArray() as [number, number, number])));
        const tilt = tb && tb.every((p) => p[2]) ? Math.round((Math.atan2(tb[1][1] - tb[0][1], tb[1][0] - tb[0][0]) * 180) / Math.PI * 100) / 100 : null;
        const fw = ((FACE_MIN.get(n.id) ?? 0) / 1024) * CARD_W * sc, yt = cardY(a), wv = fg && fw ? [yt, yt + fw].map((y) => scr(...(fg.localToWorld(new THREE.Vector3(0, y, 0)).toArray() as [number, number, number]))) : null;
        const wordH = wv && wv.every((p) => p[2]) ? Math.round(Math.hypot(wv[1][0] - wv[0][0], wv[1][1] - wv[0][1]) * 10) / 10 : null;
        const sf = (x: number, y: number, z: number) => { const v = new THREE.Vector3(x, y, z).project(camera); return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height, v.z < 1 ? 1 : 0]; };
        const rc = fg ? [[-1, 1], [1, 1], [-1, -1], [1, -1]].map(([sx, sy]) => sf(...(fg.localToWorld(new THREE.Vector3(sx * (CARD_W / 2) * sc, cardY(a) + (sy * h) / 2, 0)).toArray() as [number, number, number]))) : null;
        const rect = rc && rc.every((p) => p[2]) ? Math.round(Math.max(Math.abs(rc[0][0] - rc[2][0]), Math.abs(rc[1][0] - rc[3][0]), Math.abs(rc[0][1] - rc[1][1]), Math.abs(rc[2][1] - rc[3][1])) * 100) / 100 : null;
        let mk: THREE.Object3D | undefined; fg?.traverse((o) => { if (o.userData?.mark) mk = o; });
        const frame = (() => { if (!mk || !fg) return null; const [fw2, fh2] = mk.userData.mark as [number, number], P = (o: THREE.Object3D, x: number, y: number) => scr(...(o.localToWorld(new THREE.Vector3(x, y, 0)).toArray() as [number, number, number]));
          const yc = cardY(a), T = [P(fg, -(CARD_W / 2) * sc, yc + h / 2), P(fg, (CARD_W / 2) * sc, yc + h / 2), P(fg, -(CARD_W / 2) * sc, yc - h / 2), P(fg, (CARD_W / 2) * sc, yc - h / 2)];
          const F = [P(mk, -fw2 / 2, fh2 / 2), P(mk, fw2 / 2, fh2 / 2), P(mk, -fw2 / 2, -fh2 / 2), P(mk, fw2 / 2, -fh2 / 2)];
          const gap = { leftTop: T[0][0] - F[0][0], leftBottom: T[2][0] - F[2][0], rightTop: F[1][0] - T[1][0], rightBottom: F[3][0] - T[3][0], topLeft: T[0][1] - F[0][1], topRight: T[1][1] - F[1][1], bottomLeft: F[2][1] - T[2][1], bottomRight: F[3][1] - T[3][1] };
          const lean = { tileLeft: T[2][0] - T[0][0], frameLeft: F[2][0] - F[0][0], tileRight: T[3][0] - T[1][0], frameRight: F[3][0] - F[1][0] };
          // concentric: the two centres on screen; level: top and bottom edges of frame and tile at the same angle (perspective may still converge the uprights)
          const ctr = (Q: number[][]) => [(Q[0][0] + Q[1][0] + Q[2][0] + Q[3][0]) / 4, (Q[0][1] + Q[1][1] + Q[2][1] + Q[3][1]) / 4], ang = (p: number[], q: number[]) => (Math.atan2(q[1] - p[1], q[0] - p[0]) * 180) / Math.PI;
          const cT = ctr(T), cF = ctr(F), centre = Math.round(Math.hypot(cT[0] - cF[0], cT[1] - cF[1]) * 10) / 10, level = Math.round(Math.max(Math.abs(ang(T[0], T[1]) - ang(F[0], F[1])), Math.abs(ang(T[2], T[3]) - ang(F[2], F[3]))) * 100) / 100;
          return { centre, level, gap, lean, skew: Math.max(Math.abs(gap.leftTop - gap.leftBottom), Math.abs(gap.rightTop - gap.rightBottom), Math.abs(gap.topLeft - gap.topRight), Math.abs(gap.bottomLeft - gap.bottomRight)) }; })();
        let lm: THREE.Object3D | undefined; fg?.traverse((o) => { if (o.userData?.label) lm = o; });   // the label as drawn
        const label = (() => { if (!lm || !n.x3d?.labelAt) return undefined; const g = (lm as THREE.Mesh).geometry as THREE.PlaneGeometry, { width: lw, height: lh } = g.parameters;
          const ps = [-1, 1].flatMap((sx) => [-1, 1].map((sy) => scr(...(lm!.localToWorld(new THREE.Vector3((sx * lw) / 2, (sy * lh) / 2, 0)).toArray() as [number, number, number]))));
          return { want: n.x3d.labelAt, side: LABEL_SIDE.get(n.id) ?? n.x3d.labelAt, shown: lm.visible, text: labelText(n), box: [Math.min(...ps.map((p) => p[0])), Math.min(...ps.map((p) => p[1])), Math.max(...ps.map((p) => p[0])), Math.max(...ps.map((p) => p[1]))] }; })();
        rows.push({ id: n.id, kind: n.x3d!.kind, at: a, by: n.x3d!.by ?? "ai", label, ...(isWords(n) ? { name: nameOf(n.id) } : {}), ...(m ? { name: nameOf(n.id), loaded: MODEL_OUTLINE.has(n.x3d?.src ?? "") } : {}),...(n.x3d?.tag ? { tag: n.x3d.tag } : {}), foot: FACE_FOOT.get(n.id) ?? "", table: TABLE_DIMS.get(n.id), ...(n.x3d?.kind === "table" ? { ...volRow(n.x3d.table?.id), ...sheetRow(n.x3d.table?.id) } : {}), text: n.x3d!.by === "him" && n.x3d!.kind === "note" ? n.text : undefined, screen: scr(a[0], m ? 2.2 : cardY(a), a[1]),   /* the click point on the card itself (it was the fixed CARD_Y: below a card that stands higher) */
          scale: Math.round(sc * 100) / 100, h: m ? undefined : Math.round(h * 100) / 100, cutTitle: FACE_CUT.get(n.id), minFace: m ? 0 : FACE_MIN.get(n.id) ?? 0, face: n.x3d?.face, heading: n.x3d?.kind === "drawing" && n.x3d.spec ? headingOf(n.x3d.spec, drawnTitle(n.x3d.spec, n.x3d.title || n.x3d.spec.title || "a drawing")) : undefined, head: FACE_HEAD.get(n.id), tilt, wordH, frame, rect, ...(m ? modelBox(n, a) : boxOf(a, (CARD_W / 2) * sc, cardY(a) - h / 2, cardY(a) + h / 2)) });
        if (!m && n.x3d?.drawing && specFor(n.file)) { const dh = (TILE_H.get(n.id + ":drawing") ?? 2.6) * sc;   // T4: its drawn height, and scale/h/shift for the chip landing check
          rows.push({ id: n.id + ":drawing", kind: "drawing-of", owner: n.id, at: a, by: "him", scale: Math.round(sc * 100) / 100, h: Math.round(dh * 100) / 100, shift: -BESIDE * sc, minFace: FACE_MIN.get(n.id + ":drawing") ?? 0, ...boxOf(a, (CARD_W / 2) * sc, cardY(a) - dh / 2, cardY(a) + dh / 2, -BESIDE * sc) }); }
      }
      // whole in the free view: whole, and its box meets neither the Home or Back button nor a
      // standing line (the count or make line, the AI's line). Home's count and the quiet after Home read this; "whole" keeps its old meaning.
      const lid = [...document.querySelectorAll<HTMLElement>(".homebtn:not(.bubble-slice *), .make-line, .bubble-ai-say")].filter((e) => getComputedStyle(e).display !== "none" && (!e.matches(".make-line, .bubble-ai-say") || (e.style.opacity !== "0" && !!e.textContent)))
        .map((e) => e.getBoundingClientRect()).filter((b) => b.width && b.height);
      for (const row of rows as { whole?: boolean; box?: number[]; free?: boolean }[]) { const b = row.box; row.free = !!row.whole && !!b && !lid.some((o) => b[0] < o.right && b[2] > o.left && b[1] < o.bottom && b[3] > o.top); }
      const last = strokes[strokes.length - 1] ?? [], lastOnScreen = toPts(last).filter(([x, y, z]) => { const p = scr(x, y, z); return p[2] && p[0] >= r.left && p[0] <= r.right && p[1] >= r.top && p[1] <= r.bottom; }).length;
      return { room: key, mark: markRef.current?.id ?? null, rev: doc?.["x-aidoor"].rev ?? null, lastStrokePoints: last.length / 3, lastStrokeOnScreen: lastOnScreen, door: down ? "down" : "up", count: rows.length, strokes: strokes.length, draw: drawRef.current,
        writer: writer ? { id: writer.id ?? null, at: writer.at, text: writer.text } : null, sound: { id: playing, playing: !!audio.current && !audio.current.paused, t: audio.current ? Math.round(audio.current.currentTime * 100) / 100 : 0 },
        edges: (doc?.edges ?? []).length, lines: lines.map((l) => ({ id: l.id, ends: [scr(...l.pts[0]), scr(...l.pts[l.pts.length - 1])] })), things: rows };
    };
  });

  // lines between things (edges): a thin ink line between the two tiles' centres
  const [tileRev, setTileRev] = useState(0);
  useEffect(() => { TILE_SEEN = () => setTileRev((v) => v + 1); return () => { TILE_SEEN = () => {}; }; }, []);
  const lines = useMemo(() => (doc?.edges ?? []).map((e) => {
    const a = things.find((n) => n.id === e.fromNode), b = things.find((n) => n.id === e.toNode); if (!a || !b) return null;
    // a straight line meets a tile at the middle of its foot, never at its centre, so it never crosses the words on the tile; a model keeps its 60% height
    // a label standing under the box: the line meets the foot of the label, below its words too
    const foot = (n: BNode, p: [number, number]) => { if (n.x3d?.kind === "model") return MODEL_H * 0.6; const s = scaleOf(n, p), th = TILE_H.get(n.id) ?? CARD_H, t = labelText(n);
      return t && (LABEL_SIDE.get(n.id) ?? n.x3d?.labelAt) === "under" ? labelPos("under", th, cardY(p), s, labelOf(t))[1] - (s * labelOf(t).h) / 2 : FOOT.has(n.id) ? cardY(p) + FOOT.get(n.id)!.y0 : cardY(p) - (th * s) / 2; };
    const pa = atOf(a), pb = atOf(b), ya = foot(a, pa), yb = foot(b, pb);
    if (topic) return { id: e.id, op: 1, label: e.label, flow: e.x3d?.flow, a: e.fromNode, b: e.toNode, pts: routeOf(e.x3d?.path, routeEnd(a, pa), routeEnd(b, pb)) };
    // the door's route (x3d.path, lifted over whatever is in the way) as a smooth line; else straight. A tile the user moved since: straight again.
    const path = e.x3d?.path, moved = !!(spots[a.id] || spots[b.id]);
    if (!moved && Array.isArray(path) && path.length >= 2 && path.every((p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite))) {
      const curve = new THREE.CatmullRomCurve3(path.map((p) => new THREE.Vector3(p[0], p[1], p[2])), false, "centripetal");
      return { id: e.id, op: lineOpacity(e), pts: curve.getPoints(Math.max(16, path.length * 8)).map((v) => [v.x, v.y, v.z]) as [number, number, number][] };
    }
    return { id: e.id, op: lineOpacity(e), pts: [[pa[0], ya, pa[1]], [pb[0], yb, pb[1]]] as [number, number, number][] };
  }).filter(Boolean) as { id: string; op: number; label?: string; flow?: boolean; a?: string; b?: string; pts: [number, number, number][] }[], [doc, spots, tileRev, labelRev]);

  if (!doc) return null;
  // A room's layout is
  // its own, read from its own room file: top-level "x-layout": {"wall": true} stands one soft wall across the far side ahead of the seat, its edges
  // fading into the cloud; a room file without it has none (the default, as before).
  const { wall } = layoutOf(doc);
  W_.__bubbleLayout = () => ({ room: key, wall });
  return (
    <group>
      {wall && <mesh position={[0, 6, -radius * 0.72]} renderOrder={-1}><planeGeometry args={[radius * 1.3, 12]} /><meshBasicMaterial color={WALL.color} alphaMap={wallFade()} transparent opacity={WALL.opacity} depthWrite={false} /></mesh>}
      {things.map((n) => <Thing key={n.id} room={key} topic={topic} away={topic && !!focus && focus !== n.id && !(stage ? lit : lineMates(doc, focus)).includes(n.id)} partners={framedWith(doc, n)} bright={n.x3d?.bright} n={n} at={atOf(n)} onGrab={onGrab} playing={playing === n.id} hidden={writer?.id === n.id} focused={focus === n.id} quiet={n.x3d?.face === "gate" && focus !== n.id && centre !== n.id} mark={mark?.id === n.id ? mark.t0 : undefined} unmark={mark?.id === n.id ? () => setMark(null) : undefined} />)}
      {previewOn() && focus && !writer && (() => { const pn = things.find((t) => t.id === focus); return pn ? <PreviewCard key={pn.id} node={pn} boxOf={() => { let o: THREE.Object3D | null = null; scene.traverse((x) => { if (!o && x.userData?.thing === pn.id && x.userData?.previewCard === undefined) o = x; }); return o; }} /> : null; })()}
      {writer && draftFace && (
        <group position={[writer.at[0], 0, writer.at[1]]}><group ref={draftFaceGroup} userData={{ pivot: cardY(writer.at) }}><Slab face={draftFace} y={cardY(writer.at)} s={tileScale(writer.at)} /></group></group>
      )}
      {topic && <TopicLights />}
      {topic && scenery?.map((x, i) => <StageScenery key={`${i} ${x?.src}`} piece={x} index={i} />)}
      {/* a fan's lines into its table: seen with the whole room only */}
      {topic && gathers.map((l) => <TopicLine key={l.id} line={l} plate={null} frame={focus ? "away" : undefined} />)}
      {lines.map((l) => (topic ? <TopicLine key={l.id} line={l} plate={l.label ? labelOf(l.label) : null} live={!!focus && (l.a === focus || l.b === focus)} frame={!focus ? undefined : stage ? (lit.includes(l.a) && lit.includes(l.b) ? "with" : "away") : !framing ? (fan ? "away" : "none") : l.a === focus || l.b === focus ? "with" : "away"} /> : <Line key={l.id} points={l.pts} color={INK} lineWidth={1.2} transparent opacity={l.op} />))}
      {strokes.map((s, i) => s.length >= 6 && <Line key={i} points={toPts(s)} color={INK} lineWidth={3} />)}
      {draft && draft.length >= 6 && <Line points={toPts(draft)} color={INK} lineWidth={3} />}
    </group>
  );
}
const inkOf = (d: BDoc | null) => d?.nodes.find((n) => n.x3d?.kind === "sketch")?.x3d?.strokes ?? [];
/** F5: a thing's name as its tile shows it, on one line; a gate keeps its gate id in front (G3 · the headline). */
export const thingName = (n: BNode): string => {
  const words = String(n.x3d?.title ?? (n.file ? base(n.file).replace(/\.md$/i, "") : n.text ?? n.label ?? n.id)).replace(/\s+/g, " ").trim();
  return (n.x3d?.face === "gate" && n.x3d.gate ? `${n.x3d.gate} · ${words}` : words).slice(0, 120);
};
const toPts = (s: number[]) => { const out: [number, number, number][] = []; for (let i = 0; i + 2 < s.length; i += 3) out.push([s[i], s[i + 1], s[i + 2]]); return out; };
