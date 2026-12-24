// Co-work engine slice 1 (flag vol-table): an XYZ volumetric table as one thing in the bubble room.
// The table's cells live in a side file the door serves (aidoor/table.ts, GET /table); this draws them as ONE InstancedMesh (up to 32 per axis,
// 32,768 blocks, one draw call): blocks coloured by `tone` or by value, small and pale at rest, and with the thing in focus ONE slice plane solid and the
// other layers faded to about a tenth. A cursor cell is outlined and its words stand beside it. Keys while in it: arrows move the cursor on the slice,
// [ and ] move one layer. The AI's `view` (cursor, slice) arrives with the same poll as the cells.
// Slice 3 (image-cells): with the thing in focus, cells with a picture on the solid slice show it as a small square (at most 16, the cursor's cell always); at rest none (calm room).
// Not drawn here (other slices): the 2D grid and the 2 / 3 flatten keys.
export const tableImgUrl = (room: string, tid: string, f: string) => `${DOOR}/tableimg?${new URLSearchParams({ room, id: tid, f })}`;
function PicPlane({ url, at, size }: { url: string; at: [number, number, number]; size: number }) {
  const [tex, setTex] = useState<THREE.Texture | null>(null);
  useEffect(() => { let live = true, t: THREE.Texture | null = null; const ld = new THREE.TextureLoader(); ld.setCrossOrigin("anonymous");
    ld.load(url, (x) => { if (!live) { x.dispose(); return; } x.colorSpace = THREE.SRGBColorSpace; t = x; PIC_LOADED.add(url); setTex(x); }, undefined, () => {});
    return () => { live = false; t?.dispose(); PIC_LOADED.delete(url); }; }, [url]);   // a plane that goes away (a re-made table) no longer counts as loaded
  if (!tex) return null;
  return <mesh position={at} renderOrder={5} userData={{ pic: url }}><planeGeometry args={[size, size * 0.75]} /><meshBasicMaterial map={tex} toneMapped={false} depthTest={false} transparent /></mesh>;
}
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { Label } from "./xyz3d";
import { INK, MUTED, PAPER } from "./formdraw";
import { rangeOf, logT, rampRGB, human, wrapLines, fitText, shortPlace, planLabels, gridUnit, legendNote, legendLayout, EMPTY_REST, cellLook, FACE, faceDims, faceAxes, faceHint } from "./volread";
import { useFrame } from "@react-three/fiber";

const DOOR = (typeof location !== "undefined" && new URLSearchParams(location.search).get("door")) || "http://127.0.0.1:5183";
/** The flag, page side: the page's address says flags=vol-table (the test page), or the host page set data-vol-table="on" (the extension, with the native-host slice). Off: nothing here runs. */
export const volFlagOn = () => typeof location !== "undefined" && (/(^|,)vol-table(,|$)/.test(new URLSearchParams(location.search).get("flags") ?? "") || document.documentElement.dataset.volTable === "on");

type Tick = { id: number; name: string; hidden?: boolean };
export type CellImg = { q: string; status?: string; src?: string; source?: string; cost_usd?: number };   // slice 3 (flag image-cells): src is a file name the door serves at GET /tableimg
type Cell = { v?: string | number; md?: string; tone?: number; img?: CellImg; by?: string; rev?: number; pinned?: boolean };
export type VolTable = { id: string; title: string; dims?: number; rev: number; axes: { name: string; ticks: Tick[] }[]; cells: Record<string, Cell>; unit?: string; scale?: number };   // unit and scale: a cube filled from a file reads in its own words: log colour, names, short numbers
export type VolView = { focus?: number[]; slice?: { axis: number; at: number }; seq?: string };
type View = VolView;

// ---------------------------------------------------------------- the one place the page's state about each table lives (probe reads it)
type State = { size: number[]; count: number; rev: number; cursor: number[]; slice: { axis: number; at: number }; shown: string; layers: number[]; vis: number[][]; cells: Record<string, Cell>; names: string[][] };
const TESTRUN = typeof location !== "undefined" && new URLSearchParams(location.search).has("test");   // debug globals of a test run only
const VOL = new Map<string, State>();
const PIC_ASKED = new Map<string, number>(), PIC_LOADED = new Set<string>();   // how many pictures the cube means to draw, and which of them have loaded (the probe reads both)
export const volRow = (tid?: string) => { const v = tid ? VOL.get(tid) : undefined; return v ? { vol: v.size, instances: v.count, volRev: v.rev, cursor: v.cursor, slice: v.slice, shown: v.shown, solid: v.layers[0] } : { vol: null }; };
if (typeof window !== "undefined") (window as any).__volTable = (tid?: string) => {
  const v = tid ? VOL.get(tid) : [...VOL.values()][0]; if (!v) return null;
  return { size: v.size, instances: v.count, rev: v.rev, cursor: v.cursor, slice: v.slice, shown: v.shown, solidLayer: v.layers[0], faded: v.layers[1],
    cell: (a: number[]) => { const c = v.cells[a.map((p, i) => v.vis[i][p]).join(",")]; return c?.v ?? null; }, tickNames: v.names, pictures: { asked: PIC_ASKED.get(tid ?? [...VOL.keys()][0]) ?? 0, loaded: PIC_LOADED.size } };
};

/** The one poll of GET /table (the sheet of slice 2 reads through it too). reload asks again now (after the user's own edit), forgetting the rev it holds. */
export function useVolTable(room: string, tid: string, on: boolean): { table: VolTable | null; view: View | null; reload: () => void } {
  const [data, setData] = useState<{ table: VolTable | null; view: View | null }>({ table: null, view: null });
  const have = useRef<{ rev?: number; seq?: string }>({}), again = useRef<() => void>(() => {});
  useEffect(() => {
    if (!on || !tid) return; let live = true, busy = false;
    const tick = async () => {
      if (busy) return; busy = true;
      try {
        const q = new URLSearchParams({ room, id: tid, t: String(Date.now()) }); if (have.current.rev !== undefined) { q.set("rev", String(have.current.rev)); q.set("seq", have.current.seq ?? ""); }
        const r = await fetch(`${DOOR}/table?${q}`, { cache: "no-store" }); if (!r.ok) return;
        const j = await r.json(); if (!live || j.same) return;
        have.current = { rev: j.table?.rev, seq: j.view?.seq ?? "" }; setData({ table: j.table ?? null, view: j.view ?? null });
      } catch { /* the door blinked: the next tick tries again */ } finally { busy = false; }
    };
    again.current = () => { have.current = {}; void tick(); };
    void tick(); const h = setInterval(tick, 1000);
    return () => { live = false; clearInterval(h); };
  }, [room, tid, on]);
  return { ...data, reload: () => again.current() };
}

// ---------------------------------------------------------------- colours
const TONES = ["#cdbfa8", "#7fa77a", "#d9c46a", "#d49a5a", "#c96b5c"];   // tone 0 (plain) .. 4, the room's own colour family
const EMPTY = new THREE.Color("#ece5d8"), FILLED = new THREE.Color("#c9bba3"), HOT = new THREE.Color("#b8744c"), BG = new THREE.Color("#f3eee4");
const tc = TONES.map((c) => new THREE.Color(c));

/** One calm cube: `focused` shows one solid slice and the other layers at about a tenth; at rest every block is small and pale unless it holds something. */
export function VolCube({ room, tid, w, h, y, s, yaw, focused }: { room: string; tid: string; w: number; h: number; y: number; s: number; yaw: number; focused: boolean }) {
  const { table, view } = useVolTable(room, tid, volFlagOn());
  const vis = useMemo(() => (table?.axes ?? []).map((a) => a.ticks.map((t, i) => (t.hidden ? -1 : i)).filter((i) => i >= 0)), [table]);   // visible tick positions per axis (a hidden one is out of view, never deleted)
  const size = vis.map((v) => v.length), count = size.length === 3 ? size[0] * size[1] * size[2] : 0;
  const [cursor, setCursor] = useState<number[]>([0, 0, 0]), [slice, setSlice] = useState<{ axis: number; at: number }>({ axis: 2, at: 0 });
  const applied = useRef("");   // the AI's view seq already applied: each view moves the user's cursor once
  const cur = useRef(cursor), sl = useRef(slice); cur.current = cursor; sl.current = slice;
  const S = Math.min(w, h) * 0.9, step = size.length === 3 ? S / Math.max(...size, 1) : 0.1;
  const pos = (i: number, j: number, k: number): [number, number, number] => [(i - (size[0] - 1) / 2) * step, (j - (size[1] - 1) / 2) * step, (k - (size[2] - 1) / 2) * step];
  // the AI's view, once per seq: where the user's cursor and the solid layer go (positions among the visible ticks; a hidden target is ignored)
  useEffect(() => {
    if (!table || !view?.seq || applied.current === view.seq) return;
    applied.current = view.seq;
    const idsToPos = (axis: number, id: number) => { const at = table.axes[axis].ticks.findIndex((t) => t.id === id); return vis[axis].indexOf(at); };
    const f = (view as any).focus as number[] | undefined, sv = (view as any).slice as { axis: number; at: number } | undefined;
    if (f && f.length === 3) { const p = f.map((id, a) => idsToPos(a, id)); if (p.every((x) => x >= 0)) { setCursor(p); if (!sv) setSlice((o) => ({ axis: o.axis, at: p[o.axis] })); } }
    if (sv) { const p = idsToPos(sv.axis, sv.at); if (p >= 0) setSlice({ axis: sv.axis, at: p }); }
  }, [view?.seq, table?.rev]);
  const latest = useRef("");   // read mode: with no view from the AI, the solid layer starts on the last tick of the third axis (the newest year), once per table
  useEffect(() => { if (!table || table.scale === undefined || view?.seq || latest.current === table.id || size.length !== 3) return; latest.current = table.id; setSlice({ axis: 2, at: size[2] - 1 }); }, [table?.id, size.join("x")]);
  const geo = useMemo(() => new THREE.BoxGeometry(1, 1, 1), []);
  const mat = useMemo(() => new THREE.MeshLambertMaterial({ color: "#ffffff" }), []);
  const edges = useMemo(() => new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), []);
  const edgeMat = useMemo(() => new THREE.LineBasicMaterial({ color: INK, depthTest: false, transparent: true }), []);
  useEffect(() => () => { geo.dispose(); mat.dispose(); edges.dispose(); edgeMat.dispose(); }, []);
  const mesh = useRef<THREE.InstancedMesh>(null);
  const nums = useMemo(() => { const v = Object.values(table?.cells ?? {}).map((c) => c.v).filter((x): x is number => typeof x === "number"); return table?.scale !== undefined ? rangeOf(v) : v.length ? [Math.min(...v), Math.max(...v)] : [0, 1]; }, [table?.rev]);
  const read = table?.scale !== undefined;   // a cube made by fill (the door stamps its scale and unit) is drawn to be read; any other cube is drawn as before
  const fmt = (v: number) => (read ? human(v * (table!.scale ?? 1)) : String(v));
  // keep the cursor and slice inside the table when it shrinks (a hide)
  useEffect(() => { if (size.length !== 3) return; setCursor((c) => c.map((p, a) => Math.min(p, size[a] - 1)).map((p) => Math.max(0, p))); setSlice((o) => ({ axis: o.axis, at: Math.max(0, Math.min(o.at, size[o.axis] - 1)) })); }, [size.join("x")]);
  // matrices and colours: when the cells, the slice, or focus change; never per frame
  useLayoutEffect(() => {
    const m = mesh.current; if (!m || !table || count === 0) return;
    const D = new THREE.Object3D(), col = new THREE.Color(); let n = 0;
    for (let i = 0; i < size[0]; i++) for (let j = 0; j < size[1]; j++) for (let k = 0; k < size[2]; k++) {
      const c = table.cells[[vis[0][i], vis[1][j], vis[2][k]].map((p, a) => table.axes[a].ticks[p].id).join(",")], idx = [i, j, k];
      if (read) {   // log ramp by value, a faint small block for a position that holds nothing
        const onS = idx[slice.axis] === slice.at, look = cellLook(!!c, focused, onS), num = typeof c?.v === "number" ? c.v : undefined;
        if (!c && !focused) col.set(EMPTY_REST); else if (c && c.tone !== undefined && c.tone > 0) col.copy(tc[c.tone]); else if (num !== undefined) { const [r, g, b] = rampRGB(logT(num, nums[0], nums[1])); col.set(`rgb(${r},${g},${b})`); } else col.copy(c ? FILLED : BG);
        col.lerp(BG, look.fade); D.position.set(...pos(i, j, k)); D.scale.setScalar(step * look.scale); D.updateMatrix(); m.setMatrixAt(n, D.matrix); m.setColorAt(n, col); n++; continue;
      }
      const base = c ? (c.tone !== undefined && c.tone > 0 ? tc[c.tone] : typeof c.v === "number" ? FILLED.clone().lerp(HOT, nums[1] > nums[0] ? (c.v - nums[0]) / (nums[1] - nums[0]) : 0.5) : c.tone === 0 ? tc[0] : FILLED) : EMPTY;
      const onSlice = idx[slice.axis] === slice.at;
      const sc = focused ? (onSlice ? 0.9 : 0.3) : c ? 0.82 : 0.46;   // in: the solid layer big, the rest small (a tenth of the weight); at rest: what holds something stands out a little
      col.copy(base); if (focused && !onSlice) col.lerp(BG, 0.7); else if (!focused && !c) col.lerp(BG, 0.35);
      D.position.set(...pos(i, j, k)); D.scale.setScalar(step * sc); D.updateMatrix(); m.setMatrixAt(n, D.matrix); m.setColorAt(n, col); n++;
    }
    m.count = n; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; m.computeBoundingSphere();
  }, [table, count, focused, slice.axis, slice.at, nums[0], nums[1], step]);
  const cellAt = (c: number[]) => table && table.cells[[0, 1, 2].map((a) => table.axes[a].ticks[vis[a][c[a]]].id).join(",")];
  const shown = (() => { if (!table || count === 0) return ""; const c = cellAt(cursor); return typeof c?.v === "number" ? fmt(c.v) : c?.v !== undefined ? String(c.v) : c?.md ? "note" : c?.img?.src ? "picture" : "·"; })();
  // the cells with a picture on the solid slice (cursor first, at most 16); drawn only when the user is in it
  const pics = (() => { if (!focused || !table || count === 0) return [] as { key: string; url: string; at: [number, number, number] }[];
    const a = slice.axis, others = [0, 1, 2].filter((x) => x !== a), out: { key: string; url: string; at: [number, number, number]; cur: boolean }[] = [];
    for (let p = 0; p < size[others[0]]; p++) for (let q = 0; q < size[others[1]]; q++) { const idx = [0, 0, 0]; idx[a] = slice.at; idx[others[0]] = p; idx[others[1]] = q;
      const c = cellAt(idx); if (c?.img?.src) out.push({ key: idx.join(","), url: tableImgUrl(room, tid, c.img.src), at: pos(idx[0], idx[1], idx[2]), cur: idx.join(",") === cursor.join(",") }); }
    return out.sort((x, y) => Number(y.cur) - Number(x.cur)).slice(0, 16); })();
  PIC_ASKED.set(tid, pics.length);
  // the page's state for the probe and the keys
  if (table && count > 0) VOL.set(tid, { size, count, rev: table.rev, cursor, slice, shown, layers: [size[slice.axis] ? 1 : 0, count - count / Math.max(size[slice.axis], 1)], vis, cells: table.cells, names: table.axes.map((a) => a.ticks.filter((t) => !t.hidden).map((t) => t.name)) });
  useEffect(() => () => { VOL.delete(tid); PIC_ASKED.delete(tid); }, [tid]);
  // keys, only while the user is in it: arrows move the cursor on the slice, [ and ] move one layer. A layout effect: a key right after going in is not lost.
  useLayoutEffect(() => {
    if (!focused || count === 0) return;
    const k = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector(".reader, .drawing-full") || /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement | null)?.tagName ?? "")) return;
      const a = sl.current.axis, others = [0, 1, 2].filter((x) => x !== a), c = cur.current.slice(), mv = (axis: number, d: number) => { c[axis] = Math.max(0, Math.min(size[axis] - 1, c[axis] + d)); };
      if (e.key === "ArrowLeft") mv(others[0], -1); else if (e.key === "ArrowRight") mv(others[0], 1); else if (e.key === "ArrowUp") mv(others[1], 1); else if (e.key === "ArrowDown") mv(others[1], -1);
      else if (e.key === "[" || e.key === "]") { const at = Math.max(0, Math.min(size[a] - 1, sl.current.at + (e.key === "]" ? 1 : -1))); c[a] = at; setSlice({ axis: a, at }); }
      else return;
      e.preventDefault(); e.stopImmediatePropagation(); setCursor(c);
    };
    addEventListener("keydown", k, true); return () => removeEventListener("keydown", k, true);
  }, [focused, count, size.join("x")]);
  if (!table || count === 0) return null;
  const c = pos(cursor[0], cursor[1], cursor[2]), A = table.axes, here = [0, 1, 2].map((a) => A[a].ticks[vis[a][cursor[a]]].name), lh = step * 0.55;
  const near = (a: number) => [-2, -1, 0, 1, 2].map((d) => cursor[a] + d).filter((p) => p >= 0 && p < size[a]);
  return (
    <group position={[0, y, 0]} scale={s} rotation={[0, read && focused ? yaw - 0.6 : yaw, 0]} userData={{ vol: tid }}>{/* read mode, in it: turned square to the user and larger, so the face can be read */}
      <instancedMesh key={count} ref={mesh} args={[geo, mat, count]} frustumCulled={false} visible={!(read && focused)} />
      <lineSegments geometry={edges} material={edgeMat} position={c} scale={step * 1.08} renderOrder={4} visible={focused && !read} />
      {read ? (focused ? <Face table={table} vis={vis} size={size} step={step} slice={slice} cursor={cursor} nums={nums} here={here} shown={shown} /> : <Label text={table.title} at={[0, (size[1] / 2 + 5) * step, 0]} h={step * 6} color={INK} anchor="center" tag={{ volTitle: table.title }} />) : <>
      <Label text={table.title} at={[0, -(size[1] / 2 + 1.1) * step, 0]} h={lh * 1.15} color={INK} anchor="center" tag={{ volTitle: table.title }} />
      <Label text={A[0].name} at={[(size[0] / 2 + 0.6) * step, -(size[1] / 2) * step, -(size[2] / 2) * step]} h={lh} color={MUTED} anchor="center" />
      <Label text={A[1].name} at={[-(size[0] / 2) * step, (size[1] / 2 + 0.7) * step, -(size[2] / 2) * step]} h={lh} color={MUTED} />
      <Label text={A[2].name} at={[-(size[0] / 2) * step, -(size[1] / 2) * step, (size[2] / 2 + 0.6) * step]} h={lh} color={MUTED} anchor="center" />
      <Label text={`${here.join(" · ")}: ${shown}`} at={[c[0], c[1] + step * 0.95, c[2]]} h={lh} color={INK} anchor="center" />
      {pics.map((p) => <PicPlane key={p.key + p.url} url={p.url} at={p.at} size={step * 0.9} />)}
      {focused && ([0, 1, 2] as const).flatMap((a) => near(a).map((p) => {   // tick names only near the cursor, at most 5 per axis, so they never clutter
        const q: [number, number, number] = [c[0], c[1], c[2]]; q[a] = pos(a === 0 ? p : 0, a === 1 ? p : 0, a === 2 ? p : 0)[a]; q[(a + 1) % 3] -= step * 0.9 * (a === 1 ? -1 : 1);
        return <Label key={`${a}:${p}`} text={A[a].ticks[vis[a][p]].name} at={q} h={lh * 0.8} color={p === cursor[a] ? INK : MUTED} anchor="center" />; }))}
      </>}
    </group>
  );
}
void PAPER;

// ---------------------------------------------------------------- the readable face
const FONT = "-apple-system, 'Helvetica Neue', Helvetica, Arial, sans-serif", NUMFONT = "Arial, 'Helvetica Neue', Helvetica, sans-serif";   // cell numbers in Arial Bold: digits 0.556 em wide, so three fit a cell
function Face({ table, vis, size, step, slice, cursor, nums, here, shown }: { table: VolTable; vis: number[][]; size: number[]; step: number; slice: { axis: number; at: number }; cursor: number[]; nums: number[]; here: string[]; shown: string }) {
  const { LEG, cw, ch, L, T } = FACE, [iu, iv] = faceAxes(slice.axis), n0 = size[iu], n1 = size[iv], sc0 = table.scale ?? 1;
  const cellAt = (i: number, j: number) => { const q = [0, 0, 0]; q[iu] = i; q[iv] = j; q[slice.axis] = slice.at; return table.cells[q.map((p, a) => table.axes[a].ticks[vis[a][p]].id).join(",")]; };
  const grid = useMemo(() => Array.from({ length: n0 }, (_, i) => Array.from({ length: n1 }, (_, j) => { const c = cellAt(i, j); return typeof c?.v === "number" ? c.v : undefined; })), [table.rev, slice.axis, slice.at, n0, n1]);
  const unit = useMemo(() => gridUnit(grid, sc0), [grid, sc0]);   // the unit the cell numbers use (this face's own max), named in the legend
  const lay = legendLayout(table.title, `${table.axes[slice.axis].name}: ${table.axes[slice.axis].ticks[vis[slice.axis][slice.at]].name}`, faceHint(slice.at + 1, size[slice.axis], table.axes[slice.axis].name), legendNote(table.unit, unit.word));
  const { W, H } = faceDims(n0, n1, lay.bottom), k = (step * FACE.steps) / W;
  const g = useRef<THREE.Group>(null), [flip, setFlip] = useState(false), zl = slice.axis === 2 ? (slice.at - (size[2] - 1) / 2) * step : 0;
  useFrame(({ camera }) => { const o = g.current?.parent; if (!o) return; const v = o.worldToLocal(camera.position.clone()); const f = v.z < zl; if (f !== flip) setFlip(f); });
  const tex = useMemo(() => {
    const cv = document.createElement("canvas"); cv.width = W; cv.height = H; const x = cv.getContext("2d")!;
    x.fillStyle = "#f6f2ea"; x.fillRect(0, 0, W, H);
    const A = table.axes, tick = (a: number, p: number) => A[a].ticks[vis[a][p]], sc = table.scale ?? 1, [lo, hi] = nums;
    const col = (i: number) => (flip ? n0 - 1 - i : i);
    const cell = cellAt;
    x.textBaseline = "middle";
    for (let i = 0; i < n0; i++) for (let j = 0; j < n1; j++) {
      const c = cell(i, j), px = L + col(i) * cw, py = T + (n1 - 1 - j) * ch, num = typeof c?.v === "number" ? c.v : undefined;
      if (num === undefined && !c) { x.fillStyle = "#d8d3cb"; x.fillRect(px + 2, py + 2, cw - 4, ch - 4); x.strokeStyle = "#a9a399"; x.lineWidth = 3; x.beginPath(); x.moveTo(px + 14, py + ch - 8); x.lineTo(px + cw - 14, py + 8); x.stroke(); continue; }
      const t = num !== undefined ? logT(num, lo, hi) : 0, [r, gg, b] = rampRGB(t); x.fillStyle = `rgb(${r},${gg},${b})`; x.fillRect(px + 2, py + 2, cw - 4, ch - 4);   // a 4 px gap of paper between cells, so the numbers do not run together
    }
    // numbers: top 3 of each column and row plus every cell in the top band, no unit letter (the legend names the unit), each centred and measured to fit inside its own cell
    x.font = `700 ${FACE.num}px ${NUMFONT}`; x.textAlign = "center"; x.lineJoin = "round"; x.lineWidth = 5;
    const plan = planLabels(grid, { sc, W, col, measure: (t, p) => { x.font = `700 ${p}px ${NUMFONT}`; return x.measureText(t).width; } });
    for (const lb of plan.labels) { const num = grid[lb.i][lb.j]!, t = logT(num, lo, hi), light = t > 0.4, px = L + col(lb.i) * cw + cw / 2, py = T + (n1 - 1 - lb.j) * ch + ch / 2 + 2; x.font = `700 ${lb.px}px ${NUMFONT}`;
      x.strokeStyle = light ? "rgba(30,15,40,0.85)" : "rgba(255,255,255,0.9)"; x.strokeText(lb.txt, px, py); x.fillStyle = light ? "#fff" : "#1d160c"; x.fillText(lb.txt, px, py); }
    if (TESTRUN) (window as any).__volLabels = { W, cw, ch, L, T, n0, n1, shown: plan.labels.length, dropped: plan.dropped.length, minPx: Math.min(...plan.labels.map((l) => l.px)), digitPx1080: plan.digitPx1080(Math.min(...plan.labels.map((l) => l.px))), widest: Math.max(...plan.labels.map((l) => l.w)), unit: plan.unit.word };
    const meas = (px: number, w: number) => (t: string) => { x.font = `${w} ${px}px ${FONT}`; return x.measureText(t).width; };
    x.textAlign = "right"; for (let j = 0; j < n1; j++) { x.fillStyle = j === cursor[iv] ? "#000" : "#4a443b"; x.font = `${j === cursor[iv] ? 800 : 600} ${FACE.name}px ${FONT}`; x.fillText(fitText(meas(FACE.name, j === cursor[iv] ? 800 : 600), tick(iv, j).name, L - 24), L - 12, T + (n1 - 1 - j) * ch + ch / 2); }
    for (let i = 0; i < n0; i++) { x.save(); x.translate(L + col(i) * cw + cw / 2, T - 12); x.rotate(-Math.PI / 2); x.textAlign = "left"; x.fillStyle = i === cursor[iu] ? "#000" : "#4a443b"; x.font = `${i === cursor[iu] ? 800 : 600} ${FACE.name}px ${FONT}`; x.fillText(fitText(meas(FACE.name, i === cursor[iu] ? 800 : 600), shortPlace(tick(iu, i).name), T - 30), 0, 0); x.restore(); }
    x.textAlign = "left"; const rx = L + n0 * cw + 26;
    for (const r of lay.rows.slice(0, lay.rows.length)) { if (r.y > lay.barY) continue; x.font = `${r.weight} ${r.size}px ${FONT}`; x.fillStyle = r.weight >= 700 ? "#000" : "#4a443b"; x.fillText(r.text, rx, T + r.y + r.size / 2); }
    // log legend: a bar, ticks at powers of ten of the real value
    const bx = rx, by = T + lay.barY, bh = lay.bh, bw = 40; for (let q = 0; q < bh; q++) { const [r, gg, b] = rampRGB(1 - q / bh); x.fillStyle = `rgb(${r},${gg},${b})`; x.fillRect(bx, by + q, bw, 1); }
    const realLo = lo * sc, realHi = hi * sc; x.font = `600 22px ${FONT}`; x.fillStyle = "#000"; x.textAlign = "left";
    x.fillText(human(realHi), bx + bw + 12, by + 8); x.fillText(human(realLo), bx + bw + 12, by + bh - 8);
    for (let e = Math.ceil(Math.log10(realLo)); e <= Math.floor(Math.log10(realHi)); e++) { const t = logT(10 ** e / sc, lo, hi), yy = by + (1 - t) * bh; if (yy < by + 26 || yy > by + bh - 26) continue; x.fillRect(bx - 6, yy - 1, bw + 12, 3); x.fillText(human(10 ** e), bx + bw + 12, yy); }
    x.fillStyle = "#4a443b"; for (const r of lay.rows) { if (r.y <= lay.barY) continue; x.font = `${r.weight} ${r.size}px ${FONT}`; x.fillText(r.text, rx, T + r.y + r.size / 2); }
    x.fillStyle = "#000"; x.textAlign = "left"; x.font = `700 28px ${FONT}`; x.fillText(`${here.join(" · ")}: ${shown}`, L, T + n1 * ch + 44);
    // the cursor cell
    x.strokeStyle = "#000"; x.lineWidth = 4; x.strokeRect(L + col(cursor[iu]) * cw + 2, T + (n1 - 1 - cursor[iv]) * ch + 2, cw - 4, ch - 4);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
  }, [table.rev, slice.axis, slice.at, cursor.join(), flip, nums[0], nums[1]]);
  useEffect(() => () => tex.dispose(), [tex]);
  const pg = useMemo(() => { const g = new THREE.PlaneGeometry(W * k, H * k); g.boundingBox = new THREE.Box3(); return g; }, [W, H, k]);   // an empty box: the room frames a thing by what it draws, and this face is larger than the cube
  useEffect(() => () => pg.dispose(), [pg]);
  const gx = (L + (n0 * cw) / 2 - W / 2) * k, gy = -(T + (n1 * ch) / 2 - H / 2) * k;
  return (
    <group ref={g}>
      <mesh position={[flip ? gx : -gx, -gy, zl + (flip ? -1 : 1) * step * 0.52]} rotation={[0, flip ? Math.PI : 0, 0]} renderOrder={6}>
        <primitive object={pg} attach="geometry" /><meshBasicMaterial map={tex} toneMapped={false} depthTest={false} transparent />
      </mesh>
    </group>
  );
}
