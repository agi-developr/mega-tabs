// a topic's table with depth, standing in the room as a stack of sheets (rows x columns, one sheet per step of depth). From the seat it is an object:
// the first sheet's grid with its cells as blocks, the deeper sheets peeking out behind, its name under it. When the user goes in, the front sheet's words are
// there to read; one step deeper takes that sheet away and the next one stands in front. The cells are the door's volumetric table (aidoor/table.ts).
// [ and ] move one sheet, as in any volumetric table; the path bar's Deeper and Back up do the same (src/pathbar.tsx).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useVolTable, type VolTable } from "./vol3d";
import { INK, MUTED, PAPER } from "./formdraw";
import { nameBig } from "./topicline";
import { NAME_DROP, PEEK, PLATE_H, SHEET, TABLE_K, TILE, fitWords, leastPx, sheetBoxes, sheetH, type Words } from "./tablesheet";

const W = SHEET.w, PAD = SHEET.pad, HEAD = SHEET.head, COLS = SHEET.cols, F = '"Avenir Next", Avenir, -apple-system, Helvetica, sans-serif', BACKS = ["#ebe2d0", "#ddd1ba", "#cfc1a6", "#c1b193"];
const isUnknown = (v: string) => /^unknown\b/i.test(v);
type Sheet = { tx: THREE.CanvasTexture; letters: number; whole: boolean };
/** One sheet of the table: at rest its cells are blocks, in focus they are words. letters: its smallest words, as a share of the sheet's width; whole: every word fits its box. */
function paint(t: VolTable, at: number, read: boolean, shown: number): Sheet {
  const [all, cols, depth] = t.axes.map((a) => a.ticks), rows = all.slice(0, shown), box = sheetBoxes(rows.length, cols.length), { H, first, cw, top, rh } = box, least = leastPx(rows.length, depth.length);
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H; const c = cv.getContext("2d")!; let small = SHEET.tab, whole = true;
  c.fillStyle = PAPER; c.fillRect(0, 0, W, H); c.strokeStyle = "#d8ccb6"; c.lineWidth = 6; c.strokeRect(3, 3, W - 6, H - 6);
  c.textBaseline = "middle"; c.textAlign = "left";
  const words = (s: string, x: number, y: number, b: Words, color: string, style = "") => {
    const font = (px: number) => { c.font = `${style}${b.weight} ${px}px ${F}`; }, { px, lines, fits } = fitWords(s, b, least, (l, p) => { font(p); return c.measureText(l).width; });
    small = Math.min(small, px); whole &&= fits; font(px); c.fillStyle = color; lines.forEach((l, i) => c.fillText(l, x, y + (i - (lines.length - 1) / 2) * px * 1.2)); };
  if (read) {
    words(t.title, PAD, PAD * 0.6 + HEAD / 2, box.title, INK);
    c.textAlign = "right"; let x = W - PAD; for (let k = depth.length - 1; k >= 0; k--) { const on = k === at; c.font = `${on ? 700 : 500} ${SHEET.tab}px ${F}`; c.fillStyle = on ? INK : MUTED; const w = c.measureText(depth[k].name).width; c.fillText(depth[k].name, x, PAD * 0.6 + HEAD / 2);
      if (on) { c.fillStyle = "#b8744c"; c.fillRect(x - w, PAD * 0.6 + HEAD / 2 + 32, w, 6); } x -= w + SHEET.tabGap; } c.textAlign = "left";
  } else { c.fillStyle = "#cbbd9f"; c.fillRect(PAD, PAD * 0.6 + HEAD * 0.32, W * 0.34, HEAD * 0.36); }
  c.fillStyle = "#efe7d8"; c.fillRect(PAD / 2, top - COLS, W - PAD, COLS);
  cols.forEach((n, j) => { const x = PAD + first + j * cw; if (read) words(n.name, x + 18, top - COLS / 2, box.column, INK); else { c.fillStyle = "#a8997c"; c.fillRect(x + 20, top - COLS * 0.64, cw * 0.62, COLS * 0.28); } });
  rows.forEach((r, i) => { const y = top + i * rh;
    if (i) { c.fillStyle = "#e4dac8"; c.fillRect(PAD / 2, y - 1.5, W - PAD, 3); }
    if (read) words(r.name, PAD, y + rh / 2, box.row, INK); else { c.fillStyle = "#a8997c"; c.fillRect(PAD, y + rh * 0.36, first * 0.66, rh * 0.28); }
    cols.forEach((n, j) => { const v = String(t.cells[[r.id, n.id, depth[at].id].join(",")]?.v ?? ""), x = PAD + first + j * cw, un = isUnknown(v);
      if (read) words(v, x + 18, y + rh / 2, box.cell, un ? "#7a5a3c" : INK, un ? "italic " : "");
      else if (un) { c.strokeStyle = "#b8a889"; c.lineWidth = 5; c.setLineDash([16, 12]); c.strokeRect(x + 18, y + rh * 0.2, cw - 40, rh * 0.6); c.setLineDash([]); }
      else { c.fillStyle = "#dccdb0"; c.fillRect(x + 18, y + rh * 0.2, cw - 40, rh * 0.6); } }); });
  const tx = new THREE.CanvasTexture(cv); tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = 8; return { tx, letters: small / W, whole };
}

/** What the path bar shows while the user is at the table: which sheet is in front, of how many, and the names of the steps. letters and whole: the sheet's own (Sheet), for the probe. */
export type DepthNow = { thing: string; at: number; names: string[]; letters: number; whole: boolean; rows?: { open: boolean; more: string } };
/** depth: how far before the seat it stands. name: the plate under it (texture, width and height in world units), made by the room as under a model, and larger in a far row by the same rule. Drawn inside the thing's turning face group. */
export function WordTable({ room, thing, tid, rows: all, first, more, y, depth: far, focused, name }: { room: string; thing: string; tid: string; rows: number; first?: number; more?: string; y: number; depth: number; focused: boolean; name: { t: THREE.Texture; w: number; h: number; text: string } }) {
  // a table that opens with its first rows (first) shows the rest on one button of the path bar (more)
  const [open, setOpen] = useState(false), rows = first && !open ? first : all;
  useEffect(() => { if (!focused) setOpen(false); }, [focused]);
  useEffect(() => { if (!focused || !first) return; const h = () => setOpen((o) => !o); addEventListener("megatabs:table-rows", h); return () => removeEventListener("megatabs:table-rows", h); }, [focused, first]);
  const opened = useRef(false); useEffect(() => { if (opened.current === open) return; opened.current = open; dispatchEvent(new Event("megatabs:table-sized")); }, [open]);
  const { table, view } = useVolTable(room, tid, true), h = sheetH(rows), depth = table?.axes[2]?.ticks ?? [];
  const [at, setAt] = useState(0), last = useRef(0); last.current = Math.max(depth.length - 1, 0);
  const step = (d: number) => setAt((a) => Math.max(0, Math.min(last.current, a + d)));
  useEffect(() => { if (!focused) setAt(0); }, [focused]);   // out of it, the stack is whole again: the first sheet in front
  const seq = useRef(""); useEffect(() => { const s = view?.slice; if (!view?.seq || seq.current === view.seq) return; seq.current = view.seq; if (s?.axis === 2) { const i = depth.findIndex((x) => x.id === s.at); if (i >= 0) setAt(i); } }, [view?.seq]);
  useLayoutEffect(() => { if (!focused) return;
    const k = (e: KeyboardEvent) => { if ((e.key !== "[" && e.key !== "]") || e.metaKey || e.ctrlKey || e.altKey || document.querySelector(".reader, .drawing-full") || (e.target as HTMLElement | null)?.closest?.("input,textarea,select,[contenteditable]")) return; e.preventDefault(); e.stopImmediatePropagation(); step(e.key === "]" ? 1 : -1); };
    const s = (e: Event) => step((e as CustomEvent<number>).detail);
    addEventListener("keydown", k, true); addEventListener("megatabs:depth-step", s); return () => { removeEventListener("keydown", k, true); removeEventListener("megatabs:depth-step", s); }; }, [focused]);
  const names = depth.map((d) => d.name).join("\n");
  const sheet = useMemo(() => (table && table.axes.length === 3 ? paint(table, Math.min(at, table.axes[2].ticks.length - 1), focused, rows) : null), [table, at, focused, rows]), tex = sheet?.tx ?? null;
  useEffect(() => { const say = (d: DepthNow | null) => { (window as unknown as { __tableDepth?: DepthNow | null }).__tableDepth = d; dispatchEvent(new Event("megatabs:depth")); }; if (!focused || !names || !sheet) return; say({ thing, at, names: names.split("\n"), letters: sheet.letters, whole: sheet.whole, ...(first ? { rows: { open, more: more ?? "More" } } : {}) }); return () => say(null); }, [focused, at, names, thing, sheet, open, first, more]);
  useEffect(() => () => tex?.dispose(), [tex]);
  const behind = Math.max(0, depth.length - 1 - at), big = nameBig(far, PLATE_H), foot = -(h * TABLE_K) / 2 - NAME_DROP - (PLATE_H * (big - 1)) / 2;   // the plate grows down: its top edge stays under the sheet's foot
  return (
    <group position={[0, y, 0]}>
      <group scale={TABLE_K}>
        {Array.from({ length: behind }, (_, i) => behind - i).map((k) => <mesh key={k} userData={{ sheet: true }} position={[k * PEEK, k * PEEK, -0.02 - k * 0.06]}><boxGeometry args={[TILE, h, 0.03]} /><meshBasicMaterial color={BACKS[Math.min(k - 1, BACKS.length - 1)]} toneMapped={false} /></mesh>)}
        <mesh userData={{ sheet: true }} position={[0, 0, -0.02]}><boxGeometry args={[TILE, h, 0.03]} /><meshBasicMaterial color={PAPER} toneMapped={false} /></mesh>
        <mesh userData={{ slabFace: true }}><planeGeometry args={[TILE, h]} />{tex ? <meshBasicMaterial key="sheet" map={tex} toneMapped={false} /> : <meshBasicMaterial key="blank" color={PAPER} toneMapped={false} />}</mesh>
      </group>
      <mesh position={[0, foot, 0]} scale={big} visible={!focused} userData={{ modelName: name.text }}><planeGeometry args={[(name.w * PLATE_H) / name.h, PLATE_H]} /><meshBasicMaterial map={name.t} alphaTest={0.5} toneMapped={false} /></mesh>
    </group>
  );
}
