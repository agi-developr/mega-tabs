// Open-a-thing preview card. After the first click focuses a thing, a small card
// stands beside it in the room (never a DOM popover): its title, 3-5 lines from its own words, and two pills, Go in and Read. This file is the pure
// part: the flag, the words, and where the card sits beside the thing's box in view px. previewcard3d.tsx draws it; the camera is never moved for it.

/** Flag preview-card (page address flags=preview-card, or data-preview-card="on" on the host page); off, nothing here runs and a click behaves as on main. */
export const previewOn = () => typeof location !== "undefined" && (/(^|,)preview-card(,|$)/.test(new URLSearchParams(location.search).get("flags") ?? "") || document.documentElement.dataset.previewCard === "on");

export type Box = [number, number, number, number];   // left, top, right, bottom, in view px
export type Fitted = Placed & { compact: boolean; minimal: boolean; tight?: boolean; slim?: boolean; stack?: boolean; narrow?: boolean; three?: boolean; covered: number };
export type Placed = { x: number; y: number; side: "right" | "left" | "below" | "above" | "front" };

/** Where a card of size [w, h] stands beside a thing's box in a view [W, H]: right of it, else left, else below, else above; its top lines up with the box's
 *  top, pulled down/up (or across) to stay inside the view by `margin`. It never overlaps the box and is always wholly inside the view; when the box fills the view and no side has room, side "front": inside the view, over the box's lower right (never null). */
export function layoutCard(box: Box, view: [number, number], card: [number, number], gap = 28, margin = 16, avoid: Box[] = []): Placed | null {
  const [l, t, r, b] = box, [W, H] = view, [w, h] = card;
  const clampY = (y: number) => Math.max(margin, Math.min(H - margin - h, y)), clampX = (x: number) => Math.max(margin, Math.min(W - margin - w, x));
  const hits = (x: number, y: number) => avoid.some((a) => x < a[2] && x + w > a[0] && y < a[3] && y + h > a[1]);
  const covered = (x: number, y: number) => coverage(x, y, w, h, avoid);
  const tries: Placed[] = [
    { x: r + gap, y: clampY(t), side: "right" }, { x: l - gap - w, y: clampY(t), side: "left" },
    { x: clampX(l), y: b + gap, side: "below" }, { x: clampX(l), y: t - gap - h, side: "above" },
  ];
  for (const p of tries) {
    if (p.x < margin || p.y < margin || p.x + w > W - margin || p.y + h > H - margin) continue;
    if (p.x < r && p.x + w > l && p.y < b && p.y + h > t) continue;   // overlaps the box
    if (hits(p.x, p.y)) continue;
    return p;
  }
  // no side has room (the thing fills the view): the card stands in front of the thing, where it covers the fewest part words (none when free space of its
  // size exists: the gap below the title, a corner), nearest the box's lower right among equals; the caller draws it nearer than the thing
  let best: Placed = { x: clampX(r - w - gap), y: clampY(b - h - gap), side: "front" }, bc = covered(best.x, best.y), bd = 0;
  const ax = r - w, ay = b - h;
  for (let y = margin; y <= H - margin - h; y += 16) for (let x = margin; x <= W - margin - w; x += 16) {
    const c = covered(x, y), d = Math.hypot(x - ax, y - ay);
    if (c < bc || (c === bc && (bd === 0 || d < bd))) { best = { x, y, side: "front" }; bc = c; bd = d; }
  }
  return best;
}

/** The area (px squared) of the avoid boxes that a card at (x, y) of size w x h covers. */
export const coverage = (x: number, y: number, w: number, h: number, avoid: Box[]) => avoid.reduce((s, a) => s + Math.max(0, Math.min(x + w, a[2]) - Math.max(x, a[0])) * Math.max(0, Math.min(y + h, a[3]) - Math.max(y, a[1])), 0);

/** The full card where it covers no word or pill; else (leg 3) the tight card (compact with padding 28 -> 18, the same text) where that covers none, before the minimal one; else the compact card (title + the two pills, no lines) where that covers less; else, when the caller gives a
 *  `minimal` size (the two pills alone, one row), that where it covers least. A card never covers a word while a spot free of words exists for any size it may take;
 *  when none exists it is the one that covers least (`covered` says how much; ties keep the larger card). */
export function layoutCardFit(box: Box, view: [number, number], full: [number, number], compact: [number, number], gap = 28, margin = 28, avoid: Box[] = [], minimal?: [number, number], tight?: [number, number], slim?: [number, number], stack?: [number, number], nfull?: [number, number], ncompact?: [number, number], nthree?: [number, number]): Fitted {
  // a card that stands clean beside the thing, at any size it may take (slim is the two pills alone, narrower), is chosen before any card in front of it, so it never lies over the thing itself
  const side = (sz: [number, number]): Placed | null => { const q = layoutCard(box, view, sz, gap, margin, avoid); if (q && q.side !== "front" && coverage(q.x, q.y, sz[0], sz[1], avoid) === 0) return q;
    // beside the box, slid down the window (nearest the box's top first) past a control or chip that stands in the way
    for (const [x, sd] of [[box[2] + gap, "right"], [box[0] - gap - sz[0], "left"]] as [number, Placed["side"]][]) {
      if (x < margin || x + sz[0] > view[0] - margin) continue;
      for (let y = Math.max(margin, Math.min(view[1] - margin - sz[1], box[1])), n = 0; n < 200; n++) { const yy = y + Math.ceil(n / 2) * 16 * (n % 2 ? 1 : -1); if (yy < margin || yy + sz[1] > view[1] - margin) continue; if (coverage(x, yy, sz[0], sz[1], avoid) === 0) return { x, y: yy, side: sd }; }
    }
    return null; };
  { const q = side(full); if (q) return { ...q, compact: false, minimal: false, covered: 0 }; }
  // the narrow card with its preview lines comes before the cards of title and pills (compact, tight): the first click shows the note's words wherever a text card fits beside it
  if (nfull) { const q = side(nfull); if (q) return { ...q, compact: false, minimal: false, narrow: true, covered: 0 }; }
  const frontText = (sz: [number, number]): Placed | null => {   // in front of a note that fills the window, at the spot free of words, title and controls where it lies over the least of the note: still a text card, before any card of title and pills; over the note's preview lines or footer if need be (the card repeats the preview, and the footer gives way to it)
    let best: Placed | null = null, bo = Infinity;
    for (let y = margin; y <= view[1] - margin - sz[1]; y += 8) for (let x = margin; x <= view[0] - margin - sz[0]; x += 8) {
      if (coverage(x, y, sz[0], sz[1], avoid) !== 0) continue;
      const ov = coverage(x, y, sz[0], sz[1], [box]); if (ov < bo) { bo = ov; best = { x, y, side: "front" }; } }
    return best; };
  if (nfull) { const q = frontText(nfull); if (q) return { ...q, compact: false, minimal: false, narrow: true, covered: 0 }; }
  // three preview lines (a card about 80 px shorter) before dropping the lines: beside the note, then in front
  if (nthree) { const q = side(nthree) ?? frontText(nthree); if (q) return { ...q, compact: false, minimal: false, narrow: true, three: true, covered: 0 }; }
  { const q = side(compact); if (q) return { ...q, compact: true, minimal: false, covered: 0 }; }
  if (tight) { const q = side(tight); if (q) return { ...q, compact: true, minimal: false, tight: true, covered: 0 }; }
  if (ncompact) { const q = side(ncompact); if (q) return { ...q, compact: true, minimal: false, narrow: true, covered: 0 }; }
  // a text card that stands in front of a thing that fills the view, over almost none of it (the empty corner of its box) and over no word or control, still comes before a card of pills alone
  { const light = (sz: [number, number]): Placed | null => { let best: Placed | null = null, bo = Infinity;   // the spot free of words and controls where the card lies over least of the thing's box
      for (let y = margin; y <= view[1] - margin - sz[1]; y += 8) for (let x = margin; x <= view[0] - margin - sz[0]; x += 8) {
        if (coverage(x, y, sz[0], sz[1], avoid) !== 0) continue;
        const ov = Math.max(0, Math.min(x + sz[0], box[2]) - Math.max(x, box[0])) * Math.max(0, Math.min(y + sz[1], box[3]) - Math.max(y, box[1])); if (ov < bo) { bo = ov; best = { x, y, side: "front" }; } }
      return best && bo <= 0.03 * sz[0] * sz[1] ? best : null; };
    const tiers: [[number, number] | undefined, Partial<Fitted>][] = [[full, { compact: false }], [compact, { compact: true }], [tight, { compact: true, tight: true }], [nfull, { compact: false, narrow: true }], [ncompact, { compact: true, narrow: true }]];
    for (const [sz, fl] of tiers) { if (!sz) continue; const q = light(sz); if (q) return { ...q, compact: false, minimal: false, ...fl, covered: 0 }; } }
  // where no text card stands clean beside the thing (under about 1700 px a note's sides leave 180-320 px), the narrow text card still comes before any card of pills alone:
  // in front, at the spot free of words and controls where it lies over the least of the thing's box, over at most half of its own area (so it stands mostly beside the thing, over its nearest edge)
  for (const [sz, cp] of [[nfull, false], [ncompact, true]] as [[number, number] | undefined, boolean][]) { if (!sz) continue;
    let best: Placed | null = null, bo = Infinity;
    for (let y = margin; y <= view[1] - margin - sz[1]; y += 8) for (let x = margin; x <= view[0] - margin - sz[0]; x += 8) {
      if (coverage(x, y, sz[0], sz[1], avoid) !== 0) continue;
      const ov = coverage(x, y, sz[0], sz[1], [box]); if (ov < bo) { bo = ov; best = { x, y, side: "front" }; } }
    if (best && bo <= 0.5 * sz[0] * sz[1]) return { ...best, compact: cp, minimal: false, narrow: true, covered: 0 }; }
  if (minimal) { const q = side(minimal); if (q) return { ...q, compact: true, minimal: true, covered: 0 }; }
  if (slim) { const q = side(slim); if (q) return { ...q, compact: true, minimal: true, slim: true, covered: 0 }; }
  if (stack) { const q = side(stack); if (q) return { ...q, compact: true, minimal: true, slim: true, stack: true, covered: 0 }; }
  const a = layoutCard(box, view, full, gap, margin, avoid)!, ca = coverage(a.x, a.y, full[0], full[1], avoid);
  if (ca === 0) return { ...a, compact: false, minimal: false, covered: 0 };
  const b = layoutCard(box, view, compact, gap, margin, avoid)!, cb = coverage(b.x, b.y, compact[0], compact[1], avoid);
  if (cb === 0) return { ...b, compact: true, minimal: false, covered: 0 };
  if (tight) { const d = layoutCard(box, view, tight, gap, margin, avoid)!, cd = coverage(d.x, d.y, tight[0], tight[1], avoid); if (cd === 0) return { ...d, compact: true, minimal: false, tight: true, covered: 0 }; }   // leg 3: the compact layout with less padding (title + pills kept), tried before the minimal one
  for (const [sz, cp] of [[nfull, false], [ncompact, true]] as [[number, number] | undefined, boolean][]) { if (!sz) continue; const q = layoutCard(box, view, sz, gap, margin, avoid)!; if (coverage(q.x, q.y, sz[0], sz[1], avoid) === 0) return { ...q, compact: cp, minimal: false, narrow: true, covered: 0 }; }   // a narrow text card in front where it covers no word or control, before a card of pills alone
  // the same in front of a thing that fills the window: the minimal, slim and stack cards where one covers no word or control (before any card that covers some)
  for (const [sz, tag] of [[minimal, "minimal"], [slim, "slim"], [stack, "stack"]] as [[number, number] | undefined, string][]) { if (!sz) continue; const q = layoutCard(box, view, sz, gap, margin, avoid)!; if (coverage(q.x, q.y, sz[0], sz[1], avoid) === 0) return { ...q, compact: true, minimal: true, ...(tag === "slim" ? { slim: true } : tag === "stack" ? { slim: true, stack: true } : {}), covered: 0 }; }
  if (!minimal) return cb < ca ? { ...b, compact: true, minimal: false, covered: cb } : { ...a, compact: false, minimal: false, covered: ca };
  const c = layoutCard(box, view, minimal, gap, margin, avoid)!, cc = coverage(c.x, c.y, minimal[0], minimal[1], avoid);
  if (cc < Math.min(ca, cb)) return { ...c, compact: true, minimal: true, covered: cc };
  return cb < ca ? { ...b, compact: true, minimal: false, covered: cb } : { ...a, compact: false, minimal: false, covered: ca };
}

/** Overlay text px: the largest chip text of the room (the caption, 18 px in bubble.css) */
export const OVERLAY_TEXT_PX = 18;

/** The room's own controls, chips and lines (DOM over the canvas) that a card drawn for a focused thing keeps clear of, like a word of the thing. `root` is the document (a test passes a stand-in). */
export const SCREEN_AVOID_SEL = ".homebtn, .bubble-draw, .bubble-slice, .bubble-make, .bubble-remove, .crumbs b, .roomnav, .caption, .make-line, .made-line, .bubble-ai-say, .bubble-ai-chip, .seatchip, a.picks-link";
type Rc = { left: number; top: number; right: number; bottom: number };
export function screenAvoid(root: { querySelectorAll: (s: string) => ArrayLike<{ getBoundingClientRect: () => Rc }> }, pad = 8): Box[] {
  const out: Box[] = [];
  for (const e of Array.from(root.querySelectorAll(SCREEN_AVOID_SEL))) { const q = e.getBoundingClientRect(); if (q.right - q.left < 1 || q.bottom - q.top < 1) continue; out.push([q.left - pad, q.top - pad, q.right + pad, q.bottom + pad]); }
  return out;
}

/** the screen boxes of a face's own words that stand at the top and foot of its paper (title, subtitle), from the paper's screen box and its `bands`
 *  (fractions of the face height, top first), padded; the card keeps clear of them like any word of the thing. */
export function bandAvoid(paper: Box, bands: (readonly [number, number] | readonly [number, number, number, number])[] | undefined, pad = 6): Box[] {   // a band of four numbers also gives the columns it covers, as fractions of the width
  const [l, t, r, b] = paper, h = b - t, w = r - l;
  return (bands ?? []).map((q) => [l + (q[2] ?? 0) * w - pad, t + q[0] * h - pad, q[3] === undefined ? r + pad : l + q[3] * w + pad, t + q[1] * h + pad] as Box);
}

/** Break words into lines of at most `max` characters (a longer word is cut). */
export function wrapLines(text: string, max: number): string[] {
  const out: string[] = []; let cur = "";
  for (const w of text.split(/\s+/).filter(Boolean)) {
    let word = w; while (word.length > max) { if (cur) { out.push(cur); cur = ""; } out.push(word.slice(0, max)); word = word.slice(max); }
    if (!cur) cur = word; else if (cur.length + 1 + word.length <= max) cur += " " + word; else { out.push(cur); cur = word; }
  }
  if (cur) out.push(cur); return out;
}

type SysSpecLike = { kind?: string; title?: string; layers?: { name?: string; parts?: { id: string; l: string; inside?: unknown }[] }[] };
type ThingLike = { text?: string; x3d?: { title?: string; body?: string; preview?: string; sub?: string; spec?: unknown } };
const plain = (md: string) => md.replace(/```[\s\S]*?```/g, " ").replace(/^#{1,6}\s*/gm, "").replace(/[*_`>]+/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^\s*[-+]\s+/gm, "").replace(/\s+/g, " ").trim();

/** The card's words: the title, and 3-5 lines (default 28 characters wide, 26 px words) from the note's body or preview, or a system's layers and parts. */
export function previewText(n: ThingLike, max = 28): { title: string; lines: string[] } {
  const x = n.x3d ?? {}, spec = x.spec as SysSpecLike | undefined;
  const title = (x.title || spec?.title || n.text || "Untitled").trim();
  let src = "";
  if (spec?.kind === "system" && Array.isArray(spec.layers)) src = spec.layers.map((l) => `${l.name ?? ""}: ${(l.parts ?? []).map((p) => p.l).join(", ")}.`).join(" ");
  else {
    const raw = (x.body || x.preview || x.sub || (n.text && n.text !== title ? n.text : "") || "").trimStart(), nl = raw.indexOf("\n");
    // a note that opens with its own title on a line of its own: the card already says it, so the lines start after it
    const rest = nl > 0 && plain(raw.slice(0, nl)) === plain(title) ? plain(raw.slice(nl)) : "";
    src = rest || plain(raw);
  }
  let lines = wrapLines(src, max);
  if (lines.length > 5) { lines = lines.slice(0, 5); const last = lines[4]; lines[4] = (last.length > max - 1 ? last.slice(0, max - 1) : last).replace(/[\s,.;:]+$/, "") + "…"; }
  return { title, lines };
}

/** The first part of a system drawing that has an inside (what "Go in" glides into), or null. */
export function firstInside(spec: unknown): string | null {
  const s = spec as SysSpecLike | undefined; if (s?.kind !== "system") return null;
  for (const l of s.layers ?? []) for (const p of l.parts ?? []) if (p.inside) return p.id;
  return null;
}
