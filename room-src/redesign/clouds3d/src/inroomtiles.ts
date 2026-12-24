// The faces of the bubble's tiles: one tight paper square per kind, each naming its file
// in one muted line.
// Every face is a canvas texture 1024 px wide drawn on a tile TILE_W world units wide; text never under 26 px on the canvas.
import * as THREE from "three";
import { noteFaceH, titleBands, footBandOf, pileBands, linkBands, soundBands, pictureBands, gateBands, headingBand, rowsBand, footRow, type Band } from "./facebands";
import { drawForm, paintCanvas, W as FW, H as FH, SURFACE_W, type Spec } from "./formdraw";
import { roomSpecFor } from "../aidoor/roomspec";
import ROOMS from "./gen/forms-rooms.json"; // room drawings made from the user's files (gitignored, written by forms-specs/validate.ts)

export const TILE_W = 3, INK = "#2b2a27", MUTED = "#7d776c", PAPER = "#fbf9f4", EDGE = "#e6dfd2";
const CW = 1024, F = "\"Avenir Next\", Avenir, -apple-system, Helvetica, sans-serif", PAD = 60, FOOT = 56;
/** min: the smallest text drawn on the face, in canvas px (1024 = the tile's width); the probe turns it into screen px. */
/** One drawn text on a face, as fractions of the face: x0, y0, x1, y1, bold (1) or not (0), the text, its size in canvas px (rows-bands: the probe's own record of where the words really are, whatever the face reports as bands). */
export type FaceText = [number, number, number, number, 0 | 1, string, number];
export type Face = { t: THREE.Texture; h: number; bands?: Band[]; footBand?: Band; words?: [number, number, number, number][]; texts?: FaceText[]; min?: number; head?: number; state?: number; cut?: string; foot?: string };   // foot: the footer words drawn (probe)   // cut: the whole title when it was cut (S6 probe)
type Tracked = HTMLCanvasElement & { __min?: number; __txt?: [number, number, number, number, 0 | 1, string, number][] };
/** Records the smallest font each fillText on this canvas uses (k: how much the canvas is scaled when drawn onto a face). */
const track = (c: CanvasRenderingContext2D, into: Tracked, k = 1) => { const fill = c.fillText.bind(c);
  c.fillText = (text: string, x: number, y: number, mw?: number) => { const px = Number(/(\d+(?:\.\d+)?)px/.exec(c.font)?.[1] ?? 0) * k; if (text.trim() && px) { into.__min = Math.min(into.__min ?? Infinity, px);
      const w = Math.min(c.measureText(text).width, mw ?? Infinity) * k, X = x * k, Y = y * k, ax = c.textAlign, ab = c.textBaseline, x0 = ax === "center" ? X - w / 2 : ax === "right" || ax === "end" ? X - w : X, top = ab === "top" || ab === "hanging" ? Y : ab === "middle" ? Y - px * 0.6 : ab === "bottom" ? Y - px * 1.2 : Y - px * 0.9;
      (into.__txt ??= []).push([x0, top, x0 + w, top + px * 1.2, /(^|\s)(6\d\d|[7-9]\d\d|bold)\s/.test(c.font) ? 1 : 0, text, px]); }
    fill(text, x, y, mw); }; return c; };

export const plain = (s: string) => s.replace(/\*\*|__|`|^#+\s*|^[-*]\s+|\|/gm, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\s+/g, " ").trim();
/** Lines that fit; text that does not fit ends with "…" after a whole word, never on a small word. */
export function wrap(c: CanvasRenderingContext2D, text: string, maxW: number, maxLines: number) {
  const out: string[] = [], words = text.split(/\s+/).filter(Boolean); let cur = "", cut = false;
  for (let i = 0; i < words.length; i++) { const w = words[i], t = cur ? cur + " " + w : w;
    if (c.measureText(t).width > maxW && cur) { out.push(cur); cur = w; if (out.length >= maxLines) { cut = true; break; } } else cur = t; }
  if (!cut && cur) out.push(cur);
  if (cut && out.length) { const last = out[out.length - 1].split(" ");
    while (last.length > 1 && c.measureText(last.join(" ") + " …").width > maxW) last.pop();
    while (last.length > 1 && /^(by|and|or|of|the|a|an|to|in|on|for|your|with|from|vs)$/i.test(last[last.length - 1])) last.pop();
    out[out.length - 1] = last.join(" ").replace(/[,;:·—-]+$/, "") + " …"; }
  return out;
}
const sheet = (h: number, w = CW) => { const cv = document.createElement("canvas"); cv.width = w; cv.height = Math.round(h); const c = cv.getContext("2d")!;
  c.fillStyle = PAPER; c.fillRect(0, 0, w, cv.height); c.textBaseline = "top"; track(c, cv); return { cv, c }; };
const frame = (c: CanvasRenderingContext2D, h: number, w = CW) => { c.strokeStyle = EDGE; c.lineWidth = 3; c.strokeRect(1.5, 1.5, w - 3, h - 3); };
const done = (cv: HTMLCanvasElement): Face => { const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; const W = cv.width, H = cv.height;
  return { t, h: (TILE_W * cv.height) / cv.width, min: (cv as Tracked).__min, texts: ((cv as Tracked).__txt ?? []).map(([a, b, c, d, e, f, g]) => [a / W, b / H, c / W, d / H, e, f, g] as FaceText) }; };
/** The one muted footer line; an AI-placed thing ends it with a quiet "AI" (ask 2). */
const footer = (c: CanvasRenderingContext2D, text: string, y: number, ai = false, size = FOOT, w = CW) => {
  c.font = `${size}px ${F}`; c.fillStyle = MUTED; const tail = ai ? (text.trim() ? "  ·  AI" : "AI") : "";   // never a separator with nothing before it
  const line = (wrap(c, text, w - 2 * PAD - c.measureText(tail).width, 1)[0] ?? "") + tail; c.fillText(line, PAD, y);
  return line;   // the line as drawn (row 20 probe: a footer never starts or ends with a separator)
};

const cache = new Map<string, Face>();
const memo = (key: string, make: () => Face) => { const hit = cache.get(key); if (hit) return hit; const f = make(); cache.set(key, f); return f; };

/** A note: its words large, and the footer line only when asked (in focus). `caret` = while the user types (never cached). */
/** min: the smallest canvas size that still reads 20 px at the seat; a title cut at size is tried smaller, down to min, and
 *  is cut (at a word) only when it does not fit its lines even there. */
/** tag: the thing's category, quiet in the footer ("#research", muted, beside the folder line and "· AI"); untagged, unchanged. */
export function noteFace(title: string, sub: string, o: { lines?: number; ai?: boolean; caret?: boolean; dot?: boolean; size?: number; min?: number; tag?: string; preview?: string } = {}): Face {
  const make = () => {
    const probe = document.createElement("canvas").getContext("2d")!, maxL = o.lines ?? 3, words = plain(title) + (o.caret ? " ▍" : "");
    let fs = o.size ?? 104; probe.font = `650 ${fs}px ${F}`; let lines = wrap(probe, words, CW - 2 * PAD, maxL);
    if (!o.size && lines.length >= 3) { fs = 88; probe.font = `650 ${fs}px ${F}`; lines = wrap(probe, words, CW - 2 * PAD, maxL); }
    const isCut = (ls: string[]) => !!ls.length && ls[ls.length - 1].endsWith(" …");
    if (o.size && o.min && isCut(lines)) for (let s = fs - 4; s >= o.min; s -= 4) { probe.font = `650 ${s}px ${F}`; const ls = wrap(probe, words, CW - 2 * PAD, maxL); if (!isCut(ls)) { fs = s; lines = ls; break; } }
    // a title still cut at its smallest size, the title takes one more line there before any word is dropped
    if (isCut(lines)) { const s2 = o.size ? Math.min(fs, o.min ?? fs) : 76; probe.font = `650 ${s2}px ${F}`; const ls = wrap(probe, words, CW - 2 * PAD, maxL + 1); if (!isCut(ls)) { fs = s2; lines = ls; } }
    if (!lines.length) lines = [""];
    const cutTitle = isCut(lines) ? words : undefined;
    // going into a thing shows its first lines in place, under the title (3 lines of 54 px, muted ink)
    const PV = 54; probe.font = `${PV}px ${F}`; const pv = o.preview ? wrap(probe, plain(o.preview.replace(/[#*_`>|]/g, " ")).replace(/\s+/g, " "), CW - 2 * PAD, 3) : [];
    const foot = o.tag ? [`#${o.tag}`, sub].filter(Boolean).join("  ·  ") : sub;
    const H = noteFaceH(lines.length, fs, pv.length, !!(foot || o.ai)), { cv, c } = sheet(H); frame(c, cv.height);
    c.font = `650 ${fs}px ${F}`; c.fillStyle = INK; let y = PAD; for (const l of lines) { c.fillText(l, PAD, y); y += fs * 1.16; }
    if (pv.length) { y += 22; c.font = `${PV}px ${F}`; c.fillStyle = "#5c584f"; for (const l of pv) { c.fillText(l, PAD, y); y += PV * 1.35; } y += 8; }
    const drawn = foot || o.ai ? footer(c, foot || "", y + 26, o.ai) : "", bands = titleBands(lines.length, fs, H);   // the title lines as fractions of the face height; the footer is left out so a card may stand over it
    if (o.dot) { c.fillStyle = MUTED; c.beginPath(); c.arc(CW - 34, 34, 12, 0, Math.PI * 2); c.fill(); }
    c.font = `${FOOT}px ${F}`; const footBand: [number, number, number, number] | undefined = drawn ? footBandOf(lines.length, fs, pv.length, H, c.measureText(drawn).width, CW) : undefined;   // the subtitle line: rows and columns it covers as fractions of the face (the card keeps clear of it when it has no preview lines to give up)
    return { ...done(cv), bands, ...(footBand ? { footBand } : {}), cut: cutTitle, ...(drawn ? { foot: drawn } : {}) };
  };
  return o.caret ? make() : memo(`note\0${title}\0${sub}\0${o.lines}\0${o.ai}\0${o.dot}\0${o.size}\0${o.min}` + (o.tag ? `\0#${o.tag}` : "") + (o.preview ? `\0pv${o.preview}` : ""), make);
}

/** a pile of md files is ONE tile: its name large, how many notes it holds under it, and the edges of the sheets under the top one drawn
 *  along its foot, so it reads as one stack, never as many cards. */
export function pileFace(title: string, count: number, ai = false): Face {
  return memo(`pile\0${title}\0${count}\0${ai}`, () => {
    const probe = document.createElement("canvas").getContext("2d")!, fs = 104, EDGES = 4, STEP = 16; probe.font = `650 ${fs}px ${F}`;
    const tl = wrap(probe, plain(title), CW - 2 * PAD, 2), words = `${count} ${count === 1 ? "note" : "notes"}  ·  a pile`;
    const body = PAD + tl.length * fs * 1.16 + 26 + FOOT + PAD * 0.8, H = body + EDGES * STEP + 6, { cv, c } = sheet(H);
    c.clearRect(0, 0, CW, cv.height); c.fillStyle = "#f1ede4"; c.fillRect(0, 0, CW, cv.height);
    for (let i = EDGES; i >= 1; i--) { const inset = i * 10, y = body + (i - 1) * STEP; c.fillStyle = i % 2 ? "#f6f2ea" : PAPER; c.fillRect(inset, y - 10, CW - 2 * inset, STEP + 10); c.strokeStyle = EDGE; c.lineWidth = 3; c.strokeRect(inset + 1.5, y - 10, CW - 2 * inset - 3, STEP + 10); }
    c.fillStyle = PAPER; c.fillRect(0, 0, CW, body); frame(c, body);
    c.font = `650 ${fs}px ${F}`; c.fillStyle = INK; let y = PAD; for (const l of tl) { c.fillText(l, PAD, y); y += fs * 1.16; }
    const foot = footer(c, words, y + 26, ai);
    return { ...done(cv), foot, ...pileBands(tl.length, fs, cv.height, c.measureText(foot).width, CW) };   // rows-bands: the name's lines, and the count line under them
  });
}

/** a link card. Its title large, the link's domain muted under it, then the agent-action text (written by an AI, so untrusted) as plain words: the
 *  string is only ever drawn with fillText on this canvas, never parsed as markup or markdown (no plain here: the characters stay as written). */
export function linkFace(title: string, host: string, action: string, ai = false): Face {
  return memo(`link\0${title}\0${host}\0${action}\0${ai}`, () => {
    const probe = document.createElement("canvas").getContext("2d")!, fs = 96, AS = 68; probe.font = `650 ${fs}px ${F}`; const tl = wrap(probe, title.replace(/\s+/g, " ").trim(), CW - 2 * PAD, 2);
    probe.font = `${AS}px ${F}`; const al = action ? wrap(probe, action, CW - 2 * PAD - 8, 4) : [];
    const H = PAD + tl.length * fs * 1.16 + 14 + FOOT * 1.3 + (al.length ? 36 + al.length * AS * 1.3 + 8 : 0) + PAD * 0.8, { cv, c } = sheet(H); frame(c, cv.height);
    c.font = `650 ${fs}px ${F}`; c.fillStyle = INK; let y = PAD; for (const l of tl) { c.fillText(l, PAD, y); y += fs * 1.16; }
    y += 14; const dom = footer(c, host + "  ↗", y, ai), domW = c.measureText(dom).width; y += FOOT * 1.3;
    if (al.length) { y += 22; c.fillStyle = EDGE; c.fillRect(PAD, y, CW - 2 * PAD, 3); y += 14; c.font = `${AS}px ${F}`; c.fillStyle = "#5c584f"; for (const l of al) { c.fillText(l, PAD + 8, y); y += AS * 1.3; } }
    return { ...done(cv), foot: dom + (al.length ? " | " + al.join(" ") : ""), ...linkBands(tl.length, fs, cv.height, domW, CW) };   // rows-bands: the title's lines, and the domain line under them
  });
}

// A tile whose markdown holds a big table (8 rows or more and 6 columns or more) stands as a miniature of it: its title, "rows × columns",
// and the table's shape (the header row darker, each cell a bar as long as its words), no small words. A click opens it full size (TextReader wide).
/** The first GFM table in some markdown: its rows of cells, the header row first (the |---| line dropped), or null. */
export function tableOf(md: string): string[][] | null {
  const ls = md.split("\n"), cells = (l: string) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((x) => x.trim());
  for (let i = 0; i + 1 < ls.length; i++) { if (!/^\s*\|.*\|\s*$/.test(ls[i]) || !/^\s*\|?\s*:?-{3,}/.test(ls[i + 1])) continue;
    const rows = [cells(ls[i])]; for (let j = i + 2; j < ls.length && /^\s*\|.*\|\s*$/.test(ls[j]); j++) rows.push(cells(ls[j])); return rows; }
  return null; }
export const bigTable = (rows: string[][] | null): rows is string[][] => !!rows && rows.length - 1 >= 8 && rows[0].length >= 6;   // big both ways: a long list of few columns keeps its own face
export function tableFace(title: string, rows: string[][]): Face {
  return memo(`tbl\0${title}\0${JSON.stringify(rows).length}\0${rows.length}`, () => {
    const probe = document.createElement("canvas").getContext("2d")!, fs = 88; probe.font = `650 ${fs}px ${F}`; const lines = wrap(probe, plain(title), CW - 2 * PAD, 2);
    const nc = Math.max(...rows.map((r) => r.length)), nr = rows.length, gw = CW - 2 * PAD, gh = Math.min(620, Math.max(240, (gw / nc) * nr * 0.45)), cw = gw / nc, rh = gh / nr;
    const H = PAD + lines.length * fs * 1.16 + 10 + 56 * 1.3 + 20 + gh + PAD * 0.8, { cv, c } = sheet(H); frame(c, cv.height);
    c.font = `650 ${fs}px ${F}`; c.fillStyle = INK; let y = PAD; for (const l of lines) { c.fillText(l, PAD, y); y += fs * 1.16; }
    c.font = `56px ${F}`; c.fillStyle = MUTED; y += 10; c.fillText(`${nr - 1} rows × ${nc} columns`, PAD, y); y += 56 * 1.3 + 20;
    const most = Array.from({ length: nc }, (_, j) => Math.max(1, ...rows.map((r) => (r[j] ?? "").length)));
    c.fillStyle = "#f1ede4"; c.fillRect(PAD, y, gw, rh);
    for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) { const w = ((rows[i][j] ?? "").length / most[j]) * (cw - Math.min(8, cw * 0.3)); if (w <= 0) continue;
      c.fillStyle = i === 0 ? "#8f887b" : "#cfc8ba"; c.fillRect(PAD + j * cw + Math.min(4, cw * 0.15), y + i * rh + rh * 0.3, Math.max(1, w), Math.max(1, rh * 0.4)); }
    c.strokeStyle = EDGE; c.lineWidth = 2; c.strokeRect(PAD, y, gw, gh);
    (cv as Tracked).__min = 56; return { ...done(cv), bands: [[0, (PAD + lines.length * fs * 1.16 + 10 + 56 * 1.3) / H]] };   // the title and subtitle block, as fractions of the face height
  });
}

/** Co-work slice 2 (flag big-table): the miniature of a big sheet, painted once per rev: its title, "rows × columns", and the whole grid, one small block per
 *  cell (filled cells darker, a `tone` as its heat tint), no small words. The same square the cube of slice 1 stands in (TILE_W × 1.05). NOT memoised: the sheet
 *  changes under the AI's patches, so the caller disposes the old texture. cellAt(r, c): null for an empty cell, else {tone?, num?: 0..1 for a number's place in the column's range}. */
export const SHEET_TONES = ["#cdbfa8", "#7fa77a", "#d9c46a", "#d49a5a", "#c96b5c"];
export function gridFace(title: string, nr: number, nc: number, cellAt: (r: number, c: number) => { tone?: number; num?: number } | null): Face {
  const probe = document.createElement("canvas").getContext("2d")!, fs = 88; probe.font = `650 ${fs}px ${F}`; const lines = wrap(probe, plain(title), CW - 2 * PAD, 1);
  const H = Math.round(CW * 1.05), { cv, c } = sheet(H); frame(c, cv.height);
  c.font = `650 ${fs}px ${F}`; c.fillStyle = INK; let y = PAD; for (const l of lines) { c.fillText(l, PAD, y); y += fs * 1.16; }
  c.font = `56px ${F}`; c.fillStyle = MUTED; y += 10; c.fillText(`${nr} rows × ${nc} columns`, PAD, y); y += 56 * 1.3 + 20;
  const gw = CW - 2 * PAD, gh = H - y - PAD * 0.8, cw = gw / Math.max(nc, 1), rh = gh / Math.max(nr, 1);
  c.fillStyle = "#f4f0e7"; c.fillRect(PAD, y, gw, gh);
  const gx = Math.min(1, cw * 0.12), gy = Math.min(1, rh * 0.12);
  for (let r = 0; r < nr; r++) for (let j = 0; j < nc; j++) { const k = cellAt(r, j); if (!k) continue;
    c.fillStyle = k.tone !== undefined && k.tone > 0 ? SHEET_TONES[k.tone] : k.num !== undefined ? `rgb(${Math.round(207 - 40 * k.num)},${Math.round(200 - 80 * k.num)},${Math.round(186 - 90 * k.num)})` : "#cfc8ba";
    c.fillRect(PAD + j * cw + gx, y + r * rh + gy, Math.max(1, cw - 2 * gx), Math.max(1, rh - 2 * gy)); }
  c.strokeStyle = EDGE; c.lineWidth = 2; c.strokeRect(PAD, y, gw, gh);
  (cv as Tracked).__min = 56; return { ...done(cv), bands: [[0, (PAD + lines.length * fs * 1.16 + 10 + 56 * 1.3) / H]] };
}

/** A gate tile: its number and name small, the headline large (≤ 6 words), the state as its own plain word.
 *  Every gate tile is one size: the headline slot holds 3 lines at 88 px; a headline that fits 2 lines at 104 px is drawn at 104 and centred in the slot.
 *  On screen at 1440×757 a canvas font F at distance d is about 1.85·F/d px: 104 → 22 px at 8.7, state 96 → 18 px at 9.8. */
/** ("unknown" repeated across the room): the colour of a gate's status edge. Quiet for unknown, a hue only where there is a verdict. */
const STATE_EDGE: Record<string, string> = { unknown: "#d3cbbb", "in view": "#7fa3b8", passes: "#7fae8a", clear: "#7fae8a", fails: "#c98a7a", cuts: "#c98a7a" };
const stateEdge = (c: CanvasRenderingContext2D, h: number, state: string) => { c.fillStyle = STATE_EDGE[state] ?? STATE_EDGE.unknown; c.fillRect(0, 0, 22, h); };
/** The gate card as it reads when it is not the one the user is looking at: its number and name, a coloured status edge, nothing else. */
function gateFaceQuiet(gate: string, gateName: string, state: string, ai: boolean): Face {
  return memo(`gateq\0${gate}\0${gateName}\0${state}\0${ai}`, () => {
    const LABEL = 84, top = 52, H = top + 2 * LABEL * 1.12 + 52, { cv, c } = sheet(H); frame(c, cv.height);
    const num = gate.match(/^([GX])(\d+)$/i), label = num ? `${num[1].toUpperCase() === "X" ? "Cut-off" : "Gate"} ${num[2]}` : gate;
    c.font = `${LABEL}px ${F}`; c.fillStyle = MUTED; c.fillText(label, PAD, top);
    let ls = LABEL; c.font = `${ls}px ${F}`; const tail = ai ? "  ·  AI" : "";
    while (ls > 80 && c.measureText(gateName + tail).width > CW - 2 * PAD) { ls -= 2; c.font = `${ls}px ${F}`; }
    if (gateName || ai) footer(c, gateName, top + LABEL * 1.12, ai, ls);
    stateEdge(c, cv.height, state);
    return { ...done(cv), head: ls, state: 0, bands: gateBands({ top, label: LABEL, nameSize: ls, hasName: !!(gateName || ai) }, cv.height, CW).bands };   // rows-bands: the label and the name
  });
}
export function gateFace(gate: string, gateName: string, title: string, state: string, ai = false, quiet = false): Face {
  if (quiet) return gateFaceQuiet(gate, gateName, state, ai);
  return memo(`gate\0${gate}\0${gateName}\0${title}\0${state}\0${ai}`, () => {
    const probe = document.createElement("canvas").getContext("2d")!, words = plain(title), maxW = CW - 2 * PAD;
    let fs = 104; probe.font = `650 ${fs}px ${F}`; let lines = wrap(probe, words, maxW, 2);
    if (lines.length === 2 && probe.measureText(words).width > maxW * 2 - 40) { fs = 88; probe.font = `650 ${fs}px ${F}`; lines = wrap(probe, words, maxW, 3); }
    // a headline still cut at three lines goes to four at a size that fits, and its slot grows with it
    if (lines.length && lines[lines.length - 1].endsWith(" …")) { fs = 80; probe.font = `650 ${fs}px ${F}`; lines = wrap(probe, words, maxW, 4); }
    // T1: the label is two lines, "Gate 2" over its name, at LABEL. One line at 72 filled the tile and read 14.7 px on G2
    // (dead ahead at 8.5, 209 px wide at 1280×720); LABEL 84 reads ≥ 16 px there. A name too long for one line at 84 is drawn smaller, never under 80.
    const LABEL = 84, top = 52, gateH = 2 * LABEL * 1.12, slot = Math.max(3 * 88 * 1.14, lines.length * fs * 1.14), stateFs = 96, H = top + gateH + 18 + slot + 22 + stateFs * 1.15 + 44, { cv, c } = sheet(H); frame(c, cv.height);
    const num = gate.match(/^([GX])(\d+)$/i), label = num ? `${num[1].toUpperCase() === "X" ? "Cut-off" : "Gate"} ${num[2]}` : gate;
    c.font = `${LABEL}px ${F}`; c.fillStyle = MUTED; c.fillText(label, PAD, top);
    let ls = LABEL; c.font = `${ls}px ${F}`; const tail = ai ? "  ·  AI" : "";
    while (ls > 80 && c.measureText(gateName + tail).width > CW - 2 * PAD) { ls -= 2; c.font = `${ls}px ${F}`; }
    if (gateName || ai) footer(c, gateName, top + LABEL * 1.12, ai, ls);
    c.font = `650 ${fs}px ${F}`; c.fillStyle = INK; let y = top + gateH + 18 + (slot - lines.length * fs * 1.14) / 2;
    for (const l of lines) { c.fillText(l, PAD, y); y += fs * 1.14; }
    c.font = `500 ${stateFs}px ${F}`; c.fillStyle = INK; c.fillText(state, PAD, top + gateH + 18 + slot + 22); const stateW = c.measureText(state).width;
    stateEdge(c, cv.height, state);
    return { ...done(cv), head: fs, state: stateFs, ...gateBands({ top, label: LABEL, nameSize: ls, hasName: !!(gateName || ai), headTop: top + gateH + 18 + (slot - lines.length * fs * 1.14) / 2, headLines: lines.length, headFs: fs, stateTop: top + gateH + 18 + slot + 22, stateFs, stateW }, cv.height, CW) };   // rows-bands: label, name and headline are the title; the state word is the subtitle
  });
}

/** A picture: the picture itself, fit inside the square, with its file name under it. Loads async; null until it has loaded. */
const pics = new Map<string, Promise<HTMLImageElement>>(), picsDone = new Map<string, HTMLImageElement>();   // picsDone: the pictures already loaded, so a face can be drawn now
// What a picture still loading stands as: its own size when this browser has seen it before (remembered per file, numbers only), else a 4:3 sheet. The room draws nothing of it;
// it only gives the click and the go-in a place to land, so a held picture goes in like a loaded one.
const DIMS_KEY = "mt3d.picdims";
const picDims = (): Record<string, [number, number]> => { try { return JSON.parse(localStorage.getItem(DIMS_KEY) ?? "{}"); } catch { return {}; } };
const rememberDims = (src: string, w: number, h: number) => { try { const d = picDims(); if (d[src]?.[0] === w && d[src]?.[1] === h) return; delete d[src]; d[src] = [w, h]; const k = Object.keys(d); for (const x of k.slice(0, Math.max(0, k.length - 300))) delete d[x]; localStorage.setItem(DIMS_KEY, JSON.stringify(d)); } catch { /* no storage: the 4:3 sheet stands in */ } };
/** The height (world units) and smallest text (canvas px: the footer's, when the face has one) the face of picture `src` will have once drawn, as pictureFace sizes it;
 *  the seat's word-size boost reads that text, so the stand-in needs it too or the glide is sized on a smaller tile than the one that arrives. */
export function pendingFace(src: string, name: string, ai = false): { h: number; min: number } {
  const box = CW - 2 * 24, d = picDims()[src], s = d ? Math.min(box / d[0], box / d[1]) : 0, h = d ? d[1] * s : box * 0.75, foot = !!name || ai, H = 24 + h + (foot ? 30 + FOOT + 34 : 24);
  return { h: (TILE_W * Math.round(H)) / CW, min: foot ? FOOT : 0 };
}
/** The face of a picture that has already loaded, drawn now (the same face pictureFace gives), or null while it is still loading: the focused face (footer, seat boost) is there in the frame the click is sized on. */
export function pictureFaceNow(src: string, name: string, ai = false): Face | null {
  const im = picsDone.get(src); if (!im) return null;
  return memo(`pic\0${src}\0${name}\0${ai}`, () => drawPicture(im, name, ai));
}
export function pictureFace(src: string, name: string, ai = false): Promise<Face> { // name "" = at rest: no file-name line
  if (!pics.has(src)) pics.set(src, new Promise((res, rej) => { const im = new Image(); im.crossOrigin = "anonymous"; im.onload = () => { rememberDims(src, im.naturalWidth, im.naturalHeight); picsDone.set(src, im); res(im); }; im.onerror = rej; im.src = src; }));
  return pics.get(src)!.then((im) => memo(`pic\0${src}\0${name}\0${ai}`, () => drawPicture(im, name, ai)));
}
function drawPicture(im: HTMLImageElement, name: string, ai: boolean): Face {
  const box = CW - 2 * 24, s = Math.min(box / im.naturalWidth, box / im.naturalHeight), w = im.naturalWidth * s, h = im.naturalHeight * s;
  const foot = !!name || ai, H = 24 + h + (foot ? 30 + FOOT + 34 : 24), { cv, c } = sheet(H);
  c.drawImage(im, (CW - w) / 2, 24, w, h); frame(c, cv.height); const line = foot ? footer(c, name, 24 + h + 30, ai) : "";
  return { ...done(cv), ...(foot ? { bands: pictureBands(24 + h + 30, cv.height, c.measureText(line).width, CW) } : {}) };   // rows-bands: the file name under the picture is its only text, so its title
}

/** A sound: a round play mark (two bars while it plays) and the clip's name. */
export function soundFace(name: string, playing: boolean, ai = false, focused = false): Face {
  return memo(`snd\0${name}\0${playing}\0${ai}\0${focused}`, () => {
    const foot = focused || ai, H = foot ? 360 : 300, { cv, c } = sheet(H); frame(c, H);
    const cx = PAD + 90, cy = 150; c.strokeStyle = INK; c.lineWidth = 8; c.beginPath(); c.arc(cx, cy, 86, 0, Math.PI * 2); c.stroke(); c.fillStyle = INK;
    if (playing) { c.fillRect(cx - 34, cy - 40, 22, 80); c.fillRect(cx + 12, cy - 40, 22, 80); }
    else { c.beginPath(); c.moveTo(cx - 26, cy - 44); c.lineTo(cx + 46, cy); c.lineTo(cx - 26, cy + 44); c.closePath(); c.fill(); }
    c.font = `650 104px ${F}`; const shown = wrap(c, plain(name.replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ")), CW - (cx + 120) - PAD, 1)[0] ?? ""; c.fillText(shown, cx + 120, cy - 58); const shownW = c.measureText(shown).width;
    const line = foot ? footer(c, focused ? name : "", 268, ai) : ""; return { ...done(cv), ...soundBands(H, shownW, foot ? c.measureText(line).width : 0, foot, CW) };   // rows-bands: the name beside the play mark, and the footer line
  });
}

/** R5: how a drawing tile looks at rest. Its own labels are 8-10 px at the seat, so at rest they are not drawn.
 *  "alone": the drawing's lines and shapes only; "title": that plus its title in large words under it. ?drawrest= overrides (for shots). */
export const DRAW_REST: "alone" | "title" = (new URLSearchParams(location.search).get("drawrest") as "alone" | "title") || "title";
/** A typed drawing (formdraw.ts) on the square. In focus: the whole drawing with its labels and "from <file>" (or its title) under it.
 *  At rest (focused false): no small text at all, see DRAW_REST. */
/** a drawing is headed as its tile is named (spec.title, else the tile name; never "from <file>"). */
export const drawnTitle = (spec: Spec, name: string) => spec.title || (/^from\s/.test(name) ? undefined : name);
export function drawingFace(spec: Spec, name: string, ai = false, focused = true): Face {
  const mode = focused ? "full" : DRAW_REST;
  return memo(`drw\0${JSON.stringify(spec)}\0${name}\0${ai}\0${mode}`, () => {
    const ops = drawForm(spec, drawnTitle(spec, name)).ops.filter((o) => mode === "full" || o.t !== "text");   // headed as the tile is named
    const DW = SURFACE_W.tile, k = DW / FW, DH = Math.round(FH * k);   // the face is SURFACE_W.tile wide (the drawing's own width), so its 26 px text stays 26 px; the test reads this same width
    const d = document.createElement("canvas"); d.width = DW; d.height = DH; const dm = d as Tracked, dc = d.getContext("2d")!; dc.scale(k, k); paintCanvas(track(dc, dm, k), ops);
    const u = DW / CW, h = DH, carry = (cv: HTMLCanvasElement) => { if (dm.__min) (cv as Tracked).__min = Math.min((cv as Tracked).__min ?? Infinity, dm.__min); if (dm.__txt) (cv as Tracked).__txt = [...((cv as Tracked).__txt ?? []), ...dm.__txt]; };
    // row 15: a drawing in focus shows its title once: the heading drawn at its top already names it, so the
    // caption under it goes and the card ends with the drawing (a drawing beside a note keeps its "from <file>" line, which is not its title)
    if (mode === "full") { const again = drawnTitle(spec, name) !== name, H = again ? h + 26 * u + (FOOT + 34) * u : h + 26 * u, { cv, c } = sheet(H, DW); c.drawImage(d, 0, 0, DW, h); frame(c, cv.height, DW);
      const cap = again ? footer(c, name, h + 26 * u, ai, FOOT * u, DW) : ""; carry(cv);
      const heads = ops.filter((o) => o.t === "text" && o.y < 140) as { y: number; s: number }[];   // rows-bands: the heading is drawn above the drawing area (formdraw T = 140), on one or two lines
      ((window as unknown as { __drawnTitles?: Record<string, number> }).__drawnTitles ??= {})[name] = 1;   // probe: the times the card paints its title (the heading only; the caption never repeats it)
      const head = heads.length ? headingBand(heads, cv.height) : null, below = ((cv as Tracked).__txt ?? []).filter((q) => !head || (q[1] + q[3]) / 2 / cv.height > head[1]);   // rest: the rest of a drawing's own words (row labels, values, notes) as rows and columns of its face
      const words = below.map((q) => [Math.max(0, (q[1] - 2) / cv.height), Math.min(1, (q[3] + 2) / cv.height), Math.max(0, (q[0] - 6) / DW), Math.min(1, (q[2] + 12) / DW)] as [number, number, number, number]);
      return { ...done(cv), ...(heads.length ? { bands: [head!] } : {}), ...(words.length ? { words } : {}), ...(again ? { footBand: footRow(h + 26 * u, cv.height, c.measureText(cap).width, DW) } : {}) }; }
    const probe = document.createElement("canvas").getContext("2d")!; probe.font = `650 ${104 * u}px ${F}`;
    const lines = mode === "title" ? wrap(probe, plain(spec.title || name.replace(/^from\s+/, "")), DW - 2 * PAD * u, 2) : [];
    const H = h + (lines.length ? (20 + lines.length * 104 * 1.16 + PAD * 0.6) * u : 0), { cv, c } = sheet(H, DW);
    c.drawImage(d, 0, 0, DW, h); c.font = `650 ${104 * u}px ${F}`; c.fillStyle = INK; let y = h + 20 * u; for (const l of lines) { c.fillText(l, PAD * u, y); y += 104 * 1.16 * u; }
    frame(c, cv.height, DW); carry(cv); return { ...done(cv), ...(lines.length ? { bands: [rowsBand(h + 20 * u, h + (20 + lines.length * 104 * 1.16) * u, cv.height)] } : {}) };   // rows-bands: at rest the title's lines stand under the drawing
  });
}

/** The room drawing made from this note's own file (forms-specs/rooms/<Space>-<Room>.json), or null when there is none. */
export function specFor(file?: string): (Spec & { from?: string }) | null {
  return roomSpecFor(file, ROOMS as (Spec & { room?: string; from?: string })[]);   // the door answers from the same rule (aidoor/roomspec.ts)
}

/** F5: a video square. At rest it shows
 *  the clip's first frame with a round play mark on it; while it plays the face follows the video (draw(true) each frame, the caller keeps
 *  frames coming). One video element and one face per src; the face's texture is the same object while it plays, so nothing re-renders. */
type Vid = { face: Face; video: HTMLVideoElement; draw: (playing: boolean) => void };
const vids = new Map<string, Promise<Vid>>();
export function videoFace(src: string): Promise<Vid> {
  if (!vids.has(src)) vids.set(src, new Promise((res, rej) => {
    const v = document.createElement("video"); v.crossOrigin = "anonymous"; v.muted = false; v.playsInline = true; v.preload = "auto";
    const fail = () => rej(new Error("video did not load: " + src.slice(0, 80)));
    v.onerror = fail; v.onloadeddata = () => { v.onloadeddata = null; v.currentTime = Math.min(0.05, (v.duration || 1) / 2); };
    v.onseeked = () => { v.onseeked = null;
      const box = CW - 2 * 24, s = Math.min(box / (v.videoWidth || 16), box / (v.videoHeight || 9)), w = (v.videoWidth || 16) * s, h = (v.videoHeight || 9) * s;
      const { cv, c } = sheet(24 + h + 24), face = done(cv);
      const draw = (playing: boolean) => {
        c.fillStyle = PAPER; c.fillRect(0, 0, CW, cv.height); c.drawImage(v, (CW - w) / 2, 24, w, h); frame(c, cv.height);
        if (!playing) { const cx = CW / 2, cy = 24 + h / 2, r = Math.min(110, h / 4); c.fillStyle = "rgba(255,253,249,.82)"; c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fill();
          c.fillStyle = INK; c.beginPath(); c.moveTo(cx - r * 0.3, cy - r * 0.5); c.lineTo(cx + r * 0.55, cy); c.lineTo(cx - r * 0.3, cy + r * 0.5); c.closePath(); c.fill(); }
        face.t.needsUpdate = true; };
      draw(false); res({ face, video: v, draw }); };
    v.src = src; v.load();
  }));
  return vids.get(src)!;
}
