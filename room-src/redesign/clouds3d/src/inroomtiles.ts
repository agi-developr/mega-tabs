// OWNED BY MT-InRoom (briefs/MT-InRoom.md N1-N4). The faces of the bubble's tiles: one tight paper square per kind, each naming its file
// in one muted line (his 11-28 words: "minimalistic square with the tight boundaries"; 09:46: "if we can hide as much stuff as possible, the better it is").
// Every face is a canvas texture 1024 px wide drawn on a tile TILE_W world units wide; text never under 26 px on the canvas.
import * as THREE from "three";
import { drawForm, paintCanvas, W as FW, H as FH, type Spec } from "./formdraw";
import ROOMS from "./gen/forms-rooms.json"; // room drawings made from his files (gitignored, written by forms-specs/validate.ts)

export const TILE_W = 3, INK = "#2b2a27", MUTED = "#7d776c", PAPER = "#fbf9f4", EDGE = "#e6dfd2";
const CW = 1024, F = "\"Avenir Next\", Avenir, -apple-system, Helvetica, sans-serif", PAD = 60, FOOT = 56;
/** min: the smallest text drawn on the face, in canvas px (1024 = the tile's width); the probe turns it into screen px (R1). */
export type Face = { t: THREE.Texture; h: number; min?: number; head?: number; state?: number; cut?: string; foot?: string };   // foot (row 19): the footer words drawn (probe)   // cut: the whole title when it was cut (S6 probe)
type Tracked = HTMLCanvasElement & { __min?: number };
/** Records the smallest font each fillText on this canvas uses (k: how much the canvas is scaled when drawn onto a face). */
const track = (c: CanvasRenderingContext2D, into: Tracked, k = 1) => { const fill = c.fillText.bind(c);
  c.fillText = (text: string, x: number, y: number, mw?: number) => { const px = Number(/(\d+(?:\.\d+)?)px/.exec(c.font)?.[1] ?? 0) * k; if (text.trim() && px) into.__min = Math.min(into.__min ?? Infinity, px); fill(text, x, y, mw); }; return c; };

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
const sheet = (h: number) => { const cv = document.createElement("canvas"); cv.width = CW; cv.height = Math.round(h); const c = cv.getContext("2d")!;
  c.fillStyle = PAPER; c.fillRect(0, 0, CW, cv.height); c.textBaseline = "top"; track(c, cv); return { cv, c }; };
const frame = (c: CanvasRenderingContext2D, h: number) => { c.strokeStyle = EDGE; c.lineWidth = 3; c.strokeRect(1.5, 1.5, CW - 3, h - 3); };
const done = (cv: HTMLCanvasElement): Face => { const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return { t, h: (TILE_W * cv.height) / CW, min: (cv as Tracked).__min }; };
/** The one muted footer line; an AI-placed thing ends it with a quiet "AI" (MT-AIBubble's ask 2). */
const footer = (c: CanvasRenderingContext2D, text: string, y: number, ai = false, size = FOOT) => {
  c.font = `${size}px ${F}`; c.fillStyle = MUTED; const tail = ai ? (text.trim() ? "  ·  AI" : "AI") : "";   // row 20: never a separator with nothing before it
  const line = (wrap(c, text, CW - 2 * PAD - c.measureText(tail).width, 1)[0] ?? "") + tail; c.fillText(line, PAD, y);
  return line;   // the line as drawn (row 20 probe: a footer never starts or ends with a separator)
};

const cache = new Map<string, Face>();
const memo = (key: string, make: () => Face) => { const hit = cache.get(key); if (hit) return hit; const f = make(); cache.set(key, f); return f; };

/** A note: its words large (size: the canvas font; manager 10:16: ≥ 20 px at the seat for the nearer tiles, ≥ 16 px further), and the footer line only when asked (in focus). `caret` = while he types (never cached). */
/** min (MT-Room2 S6): the smallest canvas size that still reads 20 px at the seat; a title cut at size is tried smaller, down to min, and
 *  is cut (at a word) only when it does not fit its lines even there. */
/** tag (MT-Narrow5 row 19, OB-14): the thing's category, quiet in the footer ("#research", muted, beside the folder line and "· AI"); untagged, unchanged. */
export function noteFace(title: string, sub: string, o: { lines?: number; ai?: boolean; caret?: boolean; dot?: boolean; size?: number; min?: number; tag?: string; preview?: string } = {}): Face {
  const make = () => {
    const probe = document.createElement("canvas").getContext("2d")!, maxL = o.lines ?? 3, words = plain(title) + (o.caret ? " ▍" : "");
    let fs = o.size ?? 104; probe.font = `650 ${fs}px ${F}`; let lines = wrap(probe, words, CW - 2 * PAD, maxL);
    if (!o.size && lines.length >= 3) { fs = 88; probe.font = `650 ${fs}px ${F}`; lines = wrap(probe, words, CW - 2 * PAD, maxL); }
    const isCut = (ls: string[]) => !!ls.length && ls[ls.length - 1].endsWith(" …");
    if (o.size && o.min && isCut(lines)) for (let s = fs - 4; s >= o.min; s -= 4) { probe.font = `650 ${s}px ${F}`; const ls = wrap(probe, words, CW - 2 * PAD, maxL); if (!isCut(ls)) { fs = s; lines = ls; break; } }
    // Look lane plain fault ("Label cost …", "labelling-only …" cut): still cut at its smallest size, the title takes one more line there before any word is dropped
    if (isCut(lines)) { const s2 = o.size ? Math.min(fs, o.min ?? fs) : 76; probe.font = `650 ${s2}px ${F}`; const ls = wrap(probe, words, CW - 2 * PAD, maxL + 1); if (!isCut(ls)) { fs = s2; lines = ls; } }
    if (!lines.length) lines = [""];
    const cutTitle = isCut(lines) ? words : undefined;
    // Look lane line 5: going into a thing shows its first lines in place, under the title (3 lines of 54 px, muted ink)
    const PV = 54; probe.font = `${PV}px ${F}`; const pv = o.preview ? wrap(probe, plain(o.preview.replace(/[#*_`>|]/g, " ")).replace(/\s+/g, " "), CW - 2 * PAD, 3) : [];
    const foot = o.tag ? [`#${o.tag}`, sub].filter(Boolean).join("  ·  ") : sub;
    const H = PAD + lines.length * fs * 1.16 + (pv.length ? 30 + pv.length * PV * 1.35 : 0) + (foot || o.ai ? 26 + FOOT : 0) + PAD * 0.8, { cv, c } = sheet(H); frame(c, cv.height);
    c.font = `650 ${fs}px ${F}`; c.fillStyle = INK; let y = PAD; for (const l of lines) { c.fillText(l, PAD, y); y += fs * 1.16; }
    if (pv.length) { y += 22; c.font = `${PV}px ${F}`; c.fillStyle = "#5c584f"; for (const l of pv) { c.fillText(l, PAD, y); y += PV * 1.35; } y += 8; }
    const drawn = foot || o.ai ? footer(c, foot || "", y + 26, o.ai) : "";
    if (o.dot) { c.fillStyle = MUTED; c.beginPath(); c.arc(CW - 34, 34, 12, 0, Math.PI * 2); c.fill(); }
    return { ...done(cv), cut: cutTitle, ...(drawn ? { foot: drawn } : {}) };
  };
  return o.caret ? make() : memo(`note\0${title}\0${sub}\0${o.lines}\0${o.ai}\0${o.dot}\0${o.size}\0${o.min}` + (o.tag ? `\0#${o.tag}` : "") + (o.preview ? `\0pv${o.preview}` : ""), make);
}

// TF-16 (his 11-24 08:17: "a 70 by 70 type of like a table ... create miniature representation so you can click and go inside deeper"; overnight
// row 9): a tile whose markdown holds a big table (8 rows or more and 6 columns or more) stands as a miniature of it: its title, "rows × columns",
// and the table's shape (the header row darker, each cell a bar as long as its words), no small words. A click opens it full size (TextReader wide).
/** The first GFM table in some markdown: its rows of cells, the header row first (the |---| line dropped), or null. */
export function tableOf(md: string): string[][] | null {
  const ls = md.split("\n"), cells = (l: string) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((x) => x.trim());
  for (let i = 0; i + 1 < ls.length; i++) { if (!/^\s*\|.*\|\s*$/.test(ls[i]) || !/^\s*\|?\s*:?-{3,}/.test(ls[i + 1])) continue;
    const rows = [cells(ls[i])]; for (let j = i + 2; j < ls.length && /^\s*\|.*\|\s*$/.test(ls[j]); j++) rows.push(cells(ls[j])); return rows; }
  return null; }
export const bigTable = (rows: string[][] | null): rows is string[][] => !!rows && rows.length - 1 >= 8 && rows[0].length >= 6;   // big both ways: a long list (the market map, 23 × 3) keeps its own face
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
    (cv as Tracked).__min = 56; return done(cv);
  });
}

/** A market gate (MT-Market, manager 10:12): "Gate 10 · Who already does it" small, the headline large (≤ 6 words), the state as its own plain word.
 *  Every gate tile is one size: the headline slot holds 3 lines at 88 px; a headline that fits 2 lines at 104 px is drawn at 104 and centred in the slot.
 *  On screen at 1440×757 a canvas font F at distance d is about 1.85·F/d px: 104 → 22 px at 8.7, state 96 → 18 px at 9.8. */
/** Look lane line 4 (C87/C89, "unknown" repeated across the room): the colour of a gate's status edge. Quiet for unknown, a hue only where there is a verdict. */
const STATE_EDGE: Record<string, string> = { unknown: "#d3cbbb", "in view": "#7fa3b8", passes: "#7fae8a", clear: "#7fae8a", fails: "#c98a7a", cuts: "#c98a7a" };
const stateEdge = (c: CanvasRenderingContext2D, h: number, state: string) => { c.fillStyle = STATE_EDGE[state] ?? STATE_EDGE.unknown; c.fillRect(0, 0, 22, h); };
/** The gate card as it reads when it is not the one he is looking at: its number and name, a coloured status edge, nothing else. */
function gateFaceQuiet(gate: string, gateName: string, state: string, ai: boolean): Face {
  return memo(`gateq\0${gate}\0${gateName}\0${state}\0${ai}`, () => {
    const LABEL = 84, top = 52, H = top + 2 * LABEL * 1.12 + 52, { cv, c } = sheet(H); frame(c, cv.height);
    const num = gate.match(/^([GX])(\d+)$/i), label = num ? `${num[1].toUpperCase() === "X" ? "Cut-off" : "Gate"} ${num[2]}` : gate;
    c.font = `${LABEL}px ${F}`; c.fillStyle = MUTED; c.fillText(label, PAD, top);
    let ls = LABEL; c.font = `${ls}px ${F}`; const tail = ai ? "  ·  AI" : "";
    while (ls > 80 && c.measureText(gateName + tail).width > CW - 2 * PAD) { ls -= 2; c.font = `${ls}px ${F}`; }
    if (gateName || ai) footer(c, gateName, top + LABEL * 1.12, ai, ls);
    stateEdge(c, cv.height, state);
    return { ...done(cv), head: ls, state: 0 };
  });
}
export function gateFace(gate: string, gateName: string, title: string, state: string, ai = false, quiet = false): Face {
  if (quiet) return gateFaceQuiet(gate, gateName, state, ai);
  return memo(`gate\0${gate}\0${gateName}\0${title}\0${state}\0${ai}`, () => {
    const probe = document.createElement("canvas").getContext("2d")!, words = plain(title), maxW = CW - 2 * PAD;
    let fs = 104; probe.font = `650 ${fs}px ${F}`; let lines = wrap(probe, words, maxW, 2);
    if (lines.length === 2 && probe.measureText(words).width > maxW * 2 - 40) { fs = 88; probe.font = `650 ${fs}px ${F}`; lines = wrap(probe, words, maxW, 3); }
    // Look lane plain fault (two titles cut, "Label cost …"): a headline still cut at three lines goes to four at a size that fits, and its slot grows with it
    if (lines.length && lines[lines.length - 1].endsWith(" …")) { fs = 80; probe.font = `650 ${fs}px ${F}`; lines = wrap(probe, words, maxW, 4); }
    // T1 (MT-Room3): the label is two lines, "Gate 2" over its name, at LABEL. One line at 72 filled the tile and read 14.7 px on G2
    // (dead ahead at 8.5, 209 px wide at 1280×720); LABEL 84 reads ≥ 16 px there. A name too long for one line at 84 is drawn smaller, never under 80.
    const LABEL = 84, top = 52, gateH = 2 * LABEL * 1.12, slot = Math.max(3 * 88 * 1.14, lines.length * fs * 1.14), stateFs = 96, H = top + gateH + 18 + slot + 22 + stateFs * 1.15 + 44, { cv, c } = sheet(H); frame(c, cv.height);
    const num = gate.match(/^([GX])(\d+)$/i), label = num ? `${num[1].toUpperCase() === "X" ? "Cut-off" : "Gate"} ${num[2]}` : gate;
    c.font = `${LABEL}px ${F}`; c.fillStyle = MUTED; c.fillText(label, PAD, top);
    let ls = LABEL; c.font = `${ls}px ${F}`; const tail = ai ? "  ·  AI" : "";
    while (ls > 80 && c.measureText(gateName + tail).width > CW - 2 * PAD) { ls -= 2; c.font = `${ls}px ${F}`; }
    if (gateName || ai) footer(c, gateName, top + LABEL * 1.12, ai, ls);
    c.font = `650 ${fs}px ${F}`; c.fillStyle = INK; let y = top + gateH + 18 + (slot - lines.length * fs * 1.14) / 2;
    for (const l of lines) { c.fillText(l, PAD, y); y += fs * 1.14; }
    c.font = `500 ${stateFs}px ${F}`; c.fillStyle = INK; c.fillText(state, PAD, top + gateH + 18 + slot + 22);
    stateEdge(c, cv.height, state);
    return { ...done(cv), head: fs, state: stateFs };
  });
}

/** A picture: the picture itself, fit inside the square, with its file name under it. Loads async; null until it has loaded. */
const pics = new Map<string, Promise<HTMLImageElement>>();
export function pictureFace(src: string, name: string, ai = false): Promise<Face> { // name "" = at rest: no file-name line (R1)
  if (!pics.has(src)) pics.set(src, new Promise((res, rej) => { const im = new Image(); im.crossOrigin = "anonymous"; im.onload = () => res(im); im.onerror = rej; im.src = src; }));
  return pics.get(src)!.then((im) => memo(`pic\0${src}\0${name}\0${ai}`, () => {
    const box = CW - 2 * 24, s = Math.min(box / im.naturalWidth, box / im.naturalHeight), w = im.naturalWidth * s, h = im.naturalHeight * s;
    const foot = !!name || ai, H = 24 + h + (foot ? 30 + FOOT + 34 : 24), { cv, c } = sheet(H);
    c.drawImage(im, (CW - w) / 2, 24, w, h); frame(c, cv.height); if (foot) footer(c, name, 24 + h + 30, ai); return done(cv);
  }));
}

/** A sound: a round play mark (two bars while it plays) and the clip's name. */
export function soundFace(name: string, playing: boolean, ai = false, focused = false): Face {
  return memo(`snd\0${name}\0${playing}\0${ai}\0${focused}`, () => {
    const foot = focused || ai, H = foot ? 360 : 300, { cv, c } = sheet(H); frame(c, H);
    const cx = PAD + 90, cy = 150; c.strokeStyle = INK; c.lineWidth = 8; c.beginPath(); c.arc(cx, cy, 86, 0, Math.PI * 2); c.stroke(); c.fillStyle = INK;
    if (playing) { c.fillRect(cx - 34, cy - 40, 22, 80); c.fillRect(cx + 12, cy - 40, 22, 80); }
    else { c.beginPath(); c.moveTo(cx - 26, cy - 44); c.lineTo(cx + 46, cy); c.lineTo(cx - 26, cy + 44); c.closePath(); c.fill(); }
    c.font = `650 104px ${F}`; c.fillText(wrap(c, plain(name.replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ")), CW - (cx + 120) - PAD, 1)[0] ?? "", cx + 120, cy - 58);
    if (foot) footer(c, focused ? name : "", 268, ai); return done(cv);
  });
}

/** R5 (MT-Room): how a drawing tile looks at rest. Its own labels are 8-10 px at the seat, so at rest they are not drawn.
 *  "alone": the drawing's lines and shapes only; "title": that plus its title in large words under it. ?drawrest= overrides (for shots). */
export const DRAW_REST: "alone" | "title" = (new URLSearchParams(location.search).get("drawrest") as "alone" | "title") || "title";
/** A typed drawing (formdraw.ts) on the square. In focus: the whole drawing with its labels and "from <file>" (or its title) under it.
 *  At rest (focused false): no small text at all (R1 R5), see DRAW_REST. */
/** row 14 P4: a drawing is headed as its tile is named (spec.title, else the tile name; never "from <file>"). */
export const drawnTitle = (spec: Spec, name: string) => spec.title || (/^from\s/.test(name) ? undefined : name);
export function drawingFace(spec: Spec, name: string, ai = false, focused = true): Face {
  const mode = focused ? "full" : DRAW_REST;
  return memo(`drw\0${JSON.stringify(spec)}\0${name}\0${ai}\0${mode}`, () => {
    const ops = drawForm(spec, drawnTitle(spec, name)).ops.filter((o) => mode === "full" || o.t !== "text");   // P4: headed as the tile is named
    const d = document.createElement("canvas"); d.width = FW; d.height = FH; const dm = d as Tracked; paintCanvas(track(d.getContext("2d")!, dm, CW / FW), ops);
    const h = (CW * FH) / FW, carry = (cv: HTMLCanvasElement) => { if (dm.__min) (cv as Tracked).__min = Math.min((cv as Tracked).__min ?? Infinity, dm.__min); };
    // row 15 (manager ruling on MT-Check10 G4): a drawing in focus shows its title once: the heading drawn at its top already names it, so the
    // caption under it goes and the card ends with the drawing (a drawing beside a note keeps its "from <file>" line, which is not its title)
    if (mode === "full") { const again = drawnTitle(spec, name) !== name, H = again ? h + 26 + FOOT + 34 : h + 26, { cv, c } = sheet(H); c.drawImage(d, 0, 0, CW, h); frame(c, cv.height);
      if (again) footer(c, name, h + 26, ai); carry(cv);
      ((window as unknown as { __drawnTitles?: Record<string, number> }).__drawnTitles ??= {})[name] = 1;   // probe: the times the card paints its title (the heading only; the caption never repeats it)
      return done(cv); }
    const probe = document.createElement("canvas").getContext("2d")!; probe.font = `650 104px ${F}`;
    const lines = mode === "title" ? wrap(probe, plain(spec.title || name.replace(/^from\s+/, "")), CW - 2 * PAD, 2) : [];
    const H = h + (lines.length ? 20 + lines.length * 104 * 1.16 + PAD * 0.6 : 0), { cv, c } = sheet(H);
    c.drawImage(d, 0, 0, CW, h); c.font = `650 104px ${F}`; c.fillStyle = INK; let y = h + 20; for (const l of lines) { c.fillText(l, PAD, y); y += 104 * 1.16; }
    frame(c, cv.height); carry(cv); return done(cv);
  });
}

/** The room drawing made from this note's own file (forms-specs/rooms/<Space>-<Room>.json), or null when there is none. */
export function specFor(file?: string): (Spec & { from?: string }) | null {
  if (!file) return null; const i = file.lastIndexOf("/"), room = file.slice(0, i), base = file.slice(i + 1);
  const same = (from: string) => { if (from === base) return true; const k = from.indexOf("…"); return k > 0 && base.startsWith(from.slice(0, k)) && base.endsWith(from.slice(k + 1)); };
  return ((ROOMS as (Spec & { room?: string; from?: string })[]).find((s) => s.room === room && !!s.from && same(s.from))) ?? null;
}
