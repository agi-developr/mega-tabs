// OWNED BY MT-Forms. Typed spec -> deterministic layout -> list of draw ops.
// The browser paints the ops on a canvas (paintCanvas); forms-specs/validate.ts paints the same ops to SVG (toSVG),
// so every spec is checked and rendered by the same code. An agent writes only the spec (meaning); never coordinates.
export const W = 1200, H = 900;
export const INK = "#2b2a27", MUTED = "#7d776c", ACCENT = "#b8744c", PAPER = "#fbf9f4", TINT = "#efe9dd", ACCENT_TINT = "#f3e3d6";
export const MIN_FONT = 26;
const FONT = "-apple-system, 'Helvetica Neue', Helvetica, Arial, sans-serif";

// ---------- spec types (the schema; forms-specs/SCHEMA.md documents the same) ----------
type Base = { id: string; title?: string; from?: string; room?: string };
export type TreeNode = { l: string; e?: string; k?: TreeNode[] };
export type Spec = Base & (
  | { kind: "matrix2x2"; x: [string, string]; y: [string, string]; q: [string, string, string, string]; pts?: { l: string; x: number; y: number }[] }
  | { kind: "wardley"; anchor: string; nodes: { id: string; l: string; ev: number; vis: number }[]; links: [string, string][] }
  | { kind: "fishbone"; effect: string; bones: { l: string; causes: string[] }[] }
  | { kind: "loop"; nodes: string[]; links: { a: number; b: number; s: "+" | "-" }[]; loops?: { l: string; name?: string }[] }
  | { kind: "tree"; root: TreeNode }
  | { kind: "cycle"; steps: string[]; center?: string }
  | { kind: "flow"; steps: string[]; gates?: boolean }
  | { kind: "timeline"; events: { t: string; l: string }[] }
  | { kind: "layers"; layers: string[]; pyramid?: boolean }
  | { kind: "venn"; sets: string[]; mid?: string }
  | { kind: "axis"; left: string; right: string; pts: { l: string; x: number }[] }
  | { kind: "grid"; cols: string[]; rows: string[]; cells?: string[][] }
  | { kind: "funnel"; stages: string[] }
  | { kind: "rings"; rings: string[]; square?: boolean }
  | { kind: "network"; nodes: string[]; links: [number, number][]; hub?: number }
  | { kind: "curve"; x: string; y: string; shape: "s" | "bell" | "exp" | "u" | "decay" | "hump"; marks?: { l: string; x: number }[] }
  | { kind: "radar"; axes: string[]; v: number[] }
  | { kind: "swim"; lanes: string[]; steps: { lane: number; l: string }[] }
  | { kind: "bars"; unit?: string; items: { l: string; v: number; tag?: string; weak?: boolean }[] }
  | { kind: "links"; left: string[]; right: string[]; links: { a: number; b: number; weak?: boolean }[]; note?: string }
  | { kind: "treemap"; unit?: string; items: { l: string; v: number }[] }
  | { kind: "gantt"; start: string; end: string; rows: { l: string; from: string; to: string; n?: string }[] }
  | { kind: "board"; cols: { l: string; cards: string[] }[] }
  | { kind: "mindmap"; center: string; branches: { l: string; k?: string[] }[] }
);
export const KINDS = ["matrix2x2", "wardley", "fishbone", "loop", "tree", "cycle", "flow", "timeline", "layers", "venn", "axis", "grid", "funnel", "rings", "network", "curve", "radar", "swim", "bars", "links", "treemap", "gantt", "board", "mindmap"] as const;

// ---------- draw ops ----------
export type Op =
  | { t: "line"; pts: [number, number][]; c: string; w: number; dash?: boolean; arrow?: boolean; close?: boolean; fill?: string }
  | { t: "rect"; x: number; y: number; w: number; h: number; r?: number; stroke?: string; fill?: string; lw?: number }
  | { t: "circle"; x: number; y: number; r: number; stroke?: string; fill?: string; lw?: number }
  | { t: "text"; x: number; y: number; s: number; c: string; text: string; align: "left" | "center" | "right"; bold?: boolean };

export type Drawn = { ops: Op[]; problems: string[] };
const charW = (s: number) => s * 0.54; // conservative width estimate per char for the validator
export const textWidth = (text: string, s: number) => text.length * charW(s);

class Pen {
  ops: Op[] = []; problems: string[] = [];
  line(pts: [number, number][], c = INK, w = 3, o: { dash?: boolean; arrow?: boolean; close?: boolean; fill?: string } = {}) { this.ops.push({ t: "line", pts, c, w, ...o }); }
  rect(x: number, y: number, w: number, h: number, o: { r?: number; stroke?: string; fill?: string; lw?: number } = {}) { this.ops.push({ t: "rect", x, y, w, h, ...o }); }
  circle(x: number, y: number, r: number, o: { stroke?: string; fill?: string; lw?: number } = {}) { this.ops.push({ t: "circle", x, y, r, ...o }); }
  // Text that fits maxW: shrinks to MIN_FONT, then wraps to 2 lines; anything still too wide is a validation problem.
  text(text: string, x: number, y: number, maxW: number, o: { s?: number; c?: string; align?: "left" | "center" | "right"; bold?: boolean } = {}) {
    const align = o.align ?? "center", c = o.c ?? INK; let s = o.s ?? 32;
    while (s > MIN_FONT && textWidth(text, s) > maxW) s -= 2;
    if (textWidth(text, s) <= maxW) { this.ops.push({ t: "text", x, y, s, c, text, align, bold: o.bold }); return; }
    const words = text.split(" "); let a = "", i = 0;
    while (i < words.length && textWidth((a + " " + words[i]).trim(), s) <= maxW) a = (a + " " + words[i++]).trim();
    const b = words.slice(i).join(" ");
    if (!a || textWidth(b, s) > maxW) this.problems.push(`label too long for its space: "${text}" (max ~${Math.floor(maxW / charW(MIN_FONT))} chars here)`);
    this.ops.push({ t: "text", x, y: y - s * 0.55, s, c, text: a || text, align, bold: o.bold }, { t: "text", x, y: y + s * 0.6, s, c, text: b, align, bold: o.bold });
  }
}

const L = 70, R = W - 70, T = 140, B = H - 50; // drawing area under the title
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** The heading a drawing is painted with (row 14 P4): the title given, else the one written, else the id read as words; never a file slug. */
export const headingOf = (spec: Spec, title?: string) => title ?? spec.title ?? spec.id.replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase());
export function drawForm(spec: Spec, title?: string): Drawn {
  const p = new Pen();
  p.rect(0, 0, W, H, { fill: PAPER });
  const cap = spec.from ? `from ${spec.from}` : "", capW = cap ? textWidth(cap, 28) + 30 : 0;
  // row 14 P4 (manager ruling on MT-Check10): never a file slug as the heading; with no title given or written, the id read as words
  p.text(headingOf(spec, title), L, 74, R - L - capW, { s: 46, align: "left", bold: true });
  if (cap) p.text(cap, R, 72, capW, { s: 28, c: ACCENT, align: "right" });
  try { DRAW[spec.kind](p, spec as never); } catch (e) { p.problems.push(`draw failed: ${(e as Error).message}`); }
  return { ops: p.ops, problems: p.problems };
}

const box = (p: Pen, x: number, y: number, w: number, h: number, label: string, o: { fill?: string; stroke?: string; s?: number } = {}) => {
  p.rect(x - w / 2, y - h / 2, w, h, { r: 14, fill: o.fill ?? TINT, stroke: o.stroke, lw: 3 });
  p.text(label, x, y + (o.s ?? 30) * 0.35, w - 24, { s: o.s ?? 30 });
};
const arrowTo = (p: Pen, x1: number, y1: number, x2: number, y2: number, c = MUTED, w = 3) => p.line([[x1, y1], [x2, y2]], c, w, { arrow: true });

const DRAW: { [K in Spec["kind"]]: (p: Pen, s: Extract<Spec, { kind: K }>) => void } = {
  matrix2x2(p, s) {
    const x0 = L + 90, x1 = R, y0 = T + 10, y1 = B - 70, mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    p.rect(mx, y0, x1 - mx, my - y0, { fill: ACCENT_TINT });
    p.rect(x0, y0, x1 - x0, y1 - y0, { stroke: INK, lw: 3 });
    p.line([[mx, y0], [mx, y1]], INK, 3); p.line([[x0, my], [x1, my]], INK, 3);
    const qw = (x1 - x0) / 2 - 40;
    [[(x0 + mx) / 2, y0 + 56], [(mx + x1) / 2, y0 + 56], [(x0 + mx) / 2, y1 - 30], [(mx + x1) / 2, y1 - 30]].forEach(([x, y], i) => p.text(s.q[i], x, y, qw, { s: 36, bold: true, c: i === 1 ? ACCENT : INK }));
    p.text(`${s.x[0]}  →  ${s.x[1]}`, mx, y1 + 44, x1 - x0, { s: 30, c: MUTED });
    p.text(s.y[1], x0 - 14, y0 + 30, 150, { s: 28, c: MUTED, align: "right" }); p.text(s.y[0], x0 - 14, y1 - 6, 150, { s: 28, c: MUTED, align: "right" });
    for (const q of s.pts ?? []) { const qx = Math.abs(q.x - 0.5) < 0.07 ? 0.5 + Math.sign(q.x - 0.5 || 1) * 0.07 : q.x, qy = Math.abs(q.y - 0.5) < 0.07 ? 0.5 + Math.sign(q.y - 0.5 || 1) * 0.07 : q.y, x = lerp(x0 + 30, x1 - 30, qx), y = lerp(y1 - 70, y0 + 100, qy), right = qx < 0.78; p.circle(x, y, 12, { fill: ACCENT }); p.text(q.l, right ? x + 22 : x - 22, y + 10, right ? x1 - x - 30 : x - x0 - 30, { s: 28, align: right ? "left" : "right" }); }
  },
  wardley(p, s) {
    const x0 = L + 90, x1 = R, y0 = T + 10, y1 = B - 70;
    p.line([[x0, y1], [x0, y0]], INK, 3, { arrow: true }); p.line([[x0, y1], [x1, y1]], INK, 3, { arrow: true });
    ["Genesis", "Custom", "Product", "Commodity"].forEach((st, i) => { const xa = lerp(x0, x1, i / 4); if (i) p.line([[xa, y0 + 60], [xa, y1]], MUTED, 2, { dash: true }); p.text(st, xa + (x1 - x0) / 8, y1 + 40, (x1 - x0) / 4 - 10, { s: 28, c: MUTED }); });
    p.text("Visible", x0 - 12, y0 + 30, 150, { s: 26, c: MUTED, align: "right" }); p.text("Hidden", x0 - 12, y1 - 6, 150, { s: 26, c: MUTED, align: "right" });
    const pos: Record<string, [number, number]> = {};
    for (const n of s.nodes) pos[n.id] = [lerp(x0 + 40, x1 - 60, n.ev), lerp(y1 - 40, y0 + 100, n.vis)];
    const ax = x0 + 60; p.circle(ax, y0 + 22, 16, { stroke: INK, lw: 3, fill: PAPER }); p.text(s.anchor, ax + 30, y0 + 32, 500, { s: 30, align: "left", bold: true });
    for (const [a, b] of s.links) { if (!pos[a] || !pos[b]) { p.problems.push(`wardley link to unknown node ${a}->${b}`); continue; } p.line([pos[a], pos[b]], MUTED, 3); }
    for (const n of s.nodes) { const [x, y] = pos[n.id]; p.circle(x, y, 13, { fill: PAPER, stroke: INK, lw: 4 }); const right = x < x1 - 260; p.text(n.l, right ? x + 24 : x - 24, y - 16, 250, { s: 28, align: right ? "left" : "right" }); }
  },
  fishbone(p, s) {
    const spineY = (T + B) / 2 + 10, x0 = L, hx = R - 240;
    p.line([[x0, spineY], [hx, spineY]], INK, 5, { arrow: true });
    box(p, hx + 125, spineY, 230, 130, s.effect, { fill: ACCENT_TINT, stroke: ACCENT, s: 32 });
    const top = Math.ceil(s.bones.length / 2), step = (hx - x0 - 60) / Math.max(top, 1);
    s.bones.forEach((b, i) => {
      const up = i % 2 === 0, col = Math.floor(i / 2), tipX = x0 + 60 + step * (col + 1) - 10, bx = tipX - 150, by = up ? T + 50 : B - 30;
      p.line([[bx, by], [tipX, spineY]], INK, 3);
      p.text(b.l, bx, up ? by - 14 : by + 34, step + 40, { s: 32, bold: true });
      b.causes.slice(0, 3).forEach((c, j) => { const t = (j + 1) / 4, cx = lerp(bx, tipX, t), cy = lerp(by, spineY, t); p.line([[cx - 26, cy], [cx, cy]], MUTED, 2); p.text(c, cx - 32, cy + 9, step - 60, { s: 26, c: MUTED, align: "right" }); });
    });
  },
  loop(p, s) {
    const cx = W / 2, cy = (T + B) / 2 + 10, rx = 390, ry = 280, n = s.nodes.length;
    const pos = s.nodes.map((_, i) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)] as [number, number]; });
    for (const k of s.links) {
      const A = pos[k.a], Bp = pos[k.b]; if (!A || !Bp) { p.problems.push("loop link index out of range"); continue; }
      const mx = (A[0] + Bp[0]) / 2, my = (A[1] + Bp[1]) / 2, dx = Bp[0] - A[0], dy = Bp[1] - A[1], dl = Math.hypot(dx, dy) || 1, chord = Math.hypot(mx - cx, my - cy) < 120, ox = chord ? (-dy / dl) * 150 : (mx - cx) * 0.3, oy = chord ? (dx / dl) * 150 : (my - cy) * 0.3, c: [number, number] = [mx + ox, my + oy];
      const pts: [number, number][] = []; for (let t = 0.2; t <= 0.8001; t += 0.04) pts.push([(1 - t) ** 2 * A[0] + 2 * (1 - t) * t * c[0] + t * t * Bp[0], (1 - t) ** 2 * A[1] + 2 * (1 - t) * t * c[1] + t * t * Bp[1]]);
      const col = k.s === "-" ? ACCENT : MUTED; p.line(pts, col, 3, { arrow: true });
      const m = pts[Math.floor(pts.length / 2)]; p.circle(m[0], m[1], 20, { fill: PAPER, stroke: col, lw: 2 }); p.text(k.s === "-" ? "–" : "+", m[0], m[1] + 11, 30, { s: 32, c: k.s === "-" ? ACCENT : INK, bold: true });
    }
    s.nodes.forEach((l, i) => { p.rect(pos[i][0] - 140, pos[i][1] - 28, 280, 56, { r: 28, fill: PAPER }); p.text(l, pos[i][0], pos[i][1] + 11, 280, { s: 32, bold: true }); });
    const LP: [number, number][] = s.loops?.length === 1 ? [[cx - 200, cy + 110]] : [[cx - 200, cy + 110], [cx + 200, cy + 110]]; // lower quadrants: chords bend up and right, so these stay clear
    (s.loops ?? []).forEach((lp, i) => { const [x, y] = LP[i]; p.circle(x, y, 46, { stroke: INK, lw: 3, fill: PAPER }); p.text(lp.l, x, y + 12, 80, { s: 34, bold: true }); if (lp.name) p.text(lp.name, x, y - 62, 210, { s: 26, c: MUTED }); });
  },
  tree(p, s) {
    type N = TreeNode & { x?: number; d?: number };
    const levels: N[][] = []; const leaves: N[] = [];
    const walk = (n: N, d: number) => { n.d = d; (levels[d] ??= []).push(n); if (!n.k?.length) leaves.push(n); else n.k.forEach((c) => walk(c as N, d + 1)); };
    walk(s.root as N, 0);
    const depth = levels.length, gap = (R - L) / Math.max(leaves.length, 1);
    leaves.forEach((n, i) => (n.x = L + gap * (i + 0.5)));
    for (let d = depth - 1; d >= 0; d--) for (const n of levels[d]) if (n.k?.length) n.x = ((n.k[0] as N).x! + (n.k[n.k.length - 1] as N).x!) / 2;
    const yAt = (d: number) => T + 50 + d * ((B - T - 100) / Math.max(depth - 1, 1));
    const bw = Math.min(280, gap - 16);
    const edges = (n: N) => { for (const c of (n.k ?? []) as N[]) { const ym = (yAt(n.d!) + yAt(c.d!)) / 2; p.line([[n.x!, yAt(n.d!) + 34], [n.x!, ym], [c.x!, ym], [c.x!, yAt(c.d!) - 34]], MUTED, 3); if (c.e) p.text(c.e, c.x! + 10, ym + 34, bw, { s: 26, c: ACCENT, align: "left", bold: true }); edges(c); } };
    edges(s.root as N);
    for (const lv of levels) for (const n of lv) box(p, n.x!, yAt(n.d!), n.d === 0 ? Math.max(bw, 320) : bw, 68, n.l, { fill: n.d === 0 ? ACCENT_TINT : n.k?.length ? TINT : PAPER, stroke: n.k?.length ? undefined : INK, s: 30 });
  },
  cycle(p, s) {
    const cx = W / 2, cy = (T + B) / 2 + 10, rx = 380, ry = 270, n = s.steps.length;
    const pos = s.steps.map((_, i) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)] as [number, number]; });
    for (let i = 0; i < n; i++) { const a0 = -Math.PI / 2 + ((i + 0.25) * 2 * Math.PI) / n, a1 = -Math.PI / 2 + ((i + 0.75) * 2 * Math.PI) / n; const pts: [number, number][] = []; for (let t = 0; t <= 1.001; t += 0.1) { const a = lerp(a0, a1, t); pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]); } p.line(pts, MUTED, 4, { arrow: true }); }
    s.steps.forEach((l, i) => box(p, pos[i][0], pos[i][1], 260, 78, l, { fill: i === 0 ? ACCENT_TINT : TINT }));
    if (s.center) p.text(s.center, cx, cy + 12, 320, { s: 34, c: MUTED, bold: true });
  },
  flow(p, s) {
    const n = s.steps.length, perRow = n > 4 ? Math.ceil(n / 2) : n, rows = Math.ceil(n / perRow), gw = (R - L) / perRow, bw = gw - 60;
    const yOf = (row: number) => rows === 1 ? (T + B) / 2 : T + 170 + row * 330;
    s.steps.forEach((l, i) => {
      const row = Math.floor(i / perRow), col = row % 2 ? perRow - 1 - (i % perRow) : i % perRow, x = L + gw * (col + 0.5), y = yOf(row);
      if (s.gates) { p.line([[x, y - 90], [x + bw / 2, y], [x, y + 90], [x - bw / 2, y]], INK, 3, { close: true, fill: i === n - 1 ? ACCENT_TINT : TINT }); p.text(l, x, y + 10, bw * 0.6, { s: 28 }); }
      else box(p, x, y, bw, 120, l, { fill: i === n - 1 ? ACCENT_TINT : TINT });
      if (i < n - 1) { const nr = Math.floor((i + 1) / perRow); if (nr === row) { const dir = row % 2 ? -1 : 1; arrowTo(p, x + dir * (bw / 2 + 6), y, x + dir * (gw - bw / 2 - 6), y, MUTED, 4); } else p.line([[x, y + (s.gates ? 94 : 64)], [x, yOf(nr) - (s.gates ? 94 : 64)]], MUTED, 4, { arrow: true }); }
    });
  },
  timeline(p, s) {
    const y = (T + B) / 2 + 20, n = s.events.length, gw = (R - L) / n, yrs = s.events.map((e) => Number(e.t)), byYear = yrs.every((v) => Number.isInteger(v) && v > 1000 && v < 3000);
    const xAt = (i: number) => byYear ? lerp(L + gw * 0.5, R - gw * 0.5, (yrs[i] - yrs[0]) / Math.max(yrs[n - 1] - yrs[0], 1)) : L + gw * (i + 0.5);
    p.line([[L, y], [R, y]], INK, 4, { arrow: true });
    s.events.forEach((e, i) => { const x = xAt(i), up = i % 2 === 0; p.circle(x, y, 12, { fill: i === n - 1 ? ACCENT : INK }); p.line([[x, y + (up ? -16 : 16)], [x, y + (up ? -110 : 110)]], MUTED, 2); p.text(e.t, x, y + (up ? 50 : -30), gw * 1.6, { s: 28, c: MUTED }); p.text(e.l, x, y + (up ? -130 : 150), gw * 1.8 - 10, { s: 30, bold: true }); });
  },
  layers(p, s) {
    const n = s.layers.length, h = Math.min(120, (B - T - 20) / n), top = T + (B - T - h * n) / 2;
    s.layers.forEach((l, i) => { const y = top + i * h; if (s.pyramid) { const w0 = lerp(200, R - L, i / n), w1 = lerp(200, R - L, (i + 1) / n), cx = W / 2; p.line([[cx - w0 / 2, y], [cx + w0 / 2, y], [cx + w1 / 2, y + h - 6], [cx - w1 / 2, y + h - 6]], INK, 2, { close: true, fill: i === 0 ? ACCENT_TINT : TINT }); p.text(l, cx, y + h / 2 + 8, Math.max(w0, 360) - 30, { s: 30 }); } else box(p, W / 2, y + h / 2, R - L - i * 40, h - 12, l, { fill: i === 0 ? ACCENT_TINT : TINT }); });
  },
  venn(p, s) {
    const cy = (T + B) / 2 + 10, three = s.sets.length === 3, r = three ? 210 : 240;
    const C: [number, number][] = three ? [[W / 2 - 150, cy - 90], [W / 2 + 150, cy - 90], [W / 2, cy + 140]] : [[W / 2 - 160, cy], [W / 2 + 160, cy]];
    C.forEach(([x, y]) => p.circle(x, y, r, { stroke: INK, lw: 4 }));
    const lab: [number, number][] = three ? [[W / 2 - 250, cy - 170], [W / 2 + 250, cy - 170], [W / 2, cy + 270]] : [[W / 2 - 270, cy + 10], [W / 2 + 270, cy + 10]];
    s.sets.forEach((l, i) => p.text(l, lab[i][0], lab[i][1], 220, { s: 32, bold: true }));
    if (s.mid) { const my = three ? cy - 10 : cy; p.rect(W / 2 - 80, my - 26, 160, 50, { r: 25, fill: PAPER, stroke: ACCENT, lw: 2 }); p.text(s.mid, W / 2, my + 10, 150, { s: 28, c: ACCENT, bold: true }); }
  },
  axis(p, s) {
    const y = (T + B) / 2 + 80;
    p.line([[L + 20, y], [R - 20, y]], INK, 5, { arrow: true }); p.line([[R - 20, y], [L + 20, y]], INK, 5, { arrow: true });
    p.text(s.left, L + 20, y + 60, 420, { s: 32, c: MUTED, align: "left" }); p.text(s.right, R - 20, y + 60, 420, { s: 32, c: MUTED, align: "right" });
    s.pts.forEach((q, i) => { const x = lerp(L + 120, R - 120, q.x), up = i % 2 === 0; p.circle(x, y, 14, { fill: ACCENT }); p.line([[x, y - 18], [x, y - (up ? 110 : 200)]], MUTED, 2); p.text(q.l, x, y - (up ? 128 : 218), 280, { s: 30, bold: true }); });
  },
  grid(p, s) {
    const nc = s.cols.length, nr = s.rows.length, hx = L + 230, cw = (R - hx) / nc, rh = Math.min(nr <= 3 ? 190 : 130, (B - T - 70) / nr), y0 = T + 70 + Math.max(0, (B - T - 90 - rh * nr) / 2);
    s.cols.forEach((c, j) => p.text(c, hx + cw * (j + 0.5), y0 - 30, cw - 16, { s: 30, bold: true }));
    s.rows.forEach((r, i) => { const y = y0 + i * rh; p.text(r, hx - 16, y + rh / 2 + 10, 220, { s: 30, bold: true, align: "right" }); s.cols.forEach((_, j) => { const c = s.cells?.[i]?.[j] ?? ""; p.rect(hx + cw * j + 4, y + 4, cw - 8, rh - 8, { r: 10, fill: PAPER, stroke: TINT, lw: 3 }); if (c) p.text(c, hx + cw * (j + 0.5), y + rh / 2 + 10, cw - 24, { s: 28 }); }); });
  },
  funnel(p, s) {
    const n = s.stages.length, h = (B - T - 20) / n;
    s.stages.forEach((l, i) => { const w0 = lerp(R - L, 280, i / n), w1 = lerp(R - L, 280, (i + 1) / n), y = T + 10 + i * h, cx = W / 2; p.line([[cx - w0 / 2, y], [cx + w0 / 2, y], [cx + w1 / 2, y + h - 8], [cx - w1 / 2, y + h - 8]], INK, 2, { close: true, fill: i === n - 1 ? ACCENT_TINT : TINT }); p.text(l, cx, y + h / 2 + 8, Math.max(w1, 260) - 30, { s: 30 }); });
  },
  rings(p, s) {
    const n = s.rings.length, cx = W / 2, cy = (T + B) / 2 + 10, rmax = (B - T) / 2 - 10, step = rmax / n;
    for (let i = n - 1; i >= 0; i--) { const r = step * (i + 1); if (s.square) p.rect(cx - r * 1.5, cy - r, r * 3, r * 2, { r: 18, fill: i === 0 ? ACCENT_TINT : i % 2 ? TINT : PAPER, stroke: INK, lw: 2 }); else p.circle(cx, cy, r, { fill: i === 0 ? ACCENT_TINT : i % 2 ? TINT : PAPER, stroke: INK, lw: 2 }); }
    s.rings.forEach((l, i) => p.text(l, cx, i === 0 ? cy + 10 : cy - step * i - step / 2 + 10, i === 0 ? step * 1.8 : s.square ? step * 3 * (i + 1) * 0.5 : step * 1.6 * Math.sqrt(i + 1), { s: 30, bold: i === 0 }));
  },
  network(p, s) {
    const n = s.nodes.length, cx = W / 2, cy = (T + B) / 2 + 10, hub = s.hub;
    const pos = s.nodes.map((_, i) => { if (i === hub) return [cx, cy] as [number, number]; const k = hub === undefined || i < hub ? i : i - 1, m = hub === undefined ? n : n - 1, a = -Math.PI / 2 + (k * 2 * Math.PI) / m; return [cx + 400 * Math.cos(a), cy + 270 * Math.sin(a)] as [number, number]; });
    for (const [a, b] of s.links) { if (!pos[a] || !pos[b]) { p.problems.push("network link index out of range"); continue; } p.line([pos[a], pos[b]], MUTED, 3); }
    s.nodes.forEach((l, i) => box(p, pos[i][0], pos[i][1], i === hub ? 260 : 230, 70, l, { fill: i === hub ? ACCENT_TINT : TINT, s: 28 }));
  },
  curve(p, s) {
    const x0 = L + 30, x1 = R - 20, y0 = T + 20, y1 = B - 70;
    p.line([[x0, y1], [x0, y0]], INK, 3, { arrow: true }); p.line([[x0, y1], [x1, y1]], INK, 3, { arrow: true });
    p.text(s.x, x1, y1 + 46, 600, { s: 28, c: MUTED, align: "right" }); p.text(s.y, x0 + 20, y0 + 14, 600, { s: 28, c: MUTED, align: "left" });
    const f = (t: number) => ({ s: 1 / (1 + Math.exp(-12 * (t - 0.5))), bell: Math.exp(-((t - 0.5) ** 2) / 0.03), exp: (Math.exp(4 * t) - 1) / (Math.exp(4) - 1), u: 4 * (t - 0.5) ** 2, decay: Math.exp(-4 * t), hump: Math.exp(-((t - 0.3) ** 2) / 0.02) * 0.9 + 0.05 })[s.shape];
    const pts: [number, number][] = []; for (let t = 0; t <= 1.0001; t += 0.02) pts.push([lerp(x0 + 10, x1 - 30, t), lerp(y1 - 10, y0 + 80, f(t))]);
    p.line(pts, ACCENT, 6);
    (s.marks ?? []).forEach((m) => { const x = lerp(x0 + 10, x1 - 30, m.x), y = lerp(y1 - 10, y0 + 80, f(m.x)); p.circle(x, y, 12, { fill: INK }); const right = m.x < 0.15; p.text(m.l, right ? x + 22 : x - 22, y - 24, 300, { s: 28, align: right ? "left" : "right", bold: true }); });
  },
  radar(p, s) {
    const n = s.axes.length, cx = W / 2, cy = (T + B) / 2 + 20, r = 280;
    const at = (i: number, k: number) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; return [cx + r * k * Math.cos(a), cy + r * k * Math.sin(a)] as [number, number]; };
    for (const k of [0.33, 0.66, 1]) p.line(s.axes.map((_, i) => at(i, k)), TINT, 3, { close: true });
    s.axes.forEach((l, i) => { p.line([[cx, cy], at(i, 1)], MUTED, 2); const [x, y] = at(i, 1.2); p.text(l, x, y + 10, 240, { s: 28, bold: true }); });
    p.line(s.v.map((v, i) => at(i, Math.max(0.05, Math.min(1, v)))), ACCENT, 4, { close: true, fill: "rgba(184,116,76,0.18)" });
  },
  swim(p, s) {
    const n = s.lanes.length, lh = (B - T - 10) / n, hx = L + 180, m = s.steps.length, gw = (R - hx) / m;
    s.lanes.forEach((l, i) => { const y = T + i * lh; p.rect(L, y, R - L, lh - 6, { fill: i % 2 ? PAPER : TINT, r: 10 }); p.text(l, L + 88, y + lh / 2 + 10, 160, { s: 28, bold: true }); });
    s.steps.forEach((st, i) => { const x = hx + gw * (i + 0.5), y = T + st.lane * lh + lh / 2 - 3, bw = gw - 30; box(p, x, y, bw, Math.min(80, lh - 30), st.l, { fill: PAPER, stroke: i === m - 1 ? ACCENT : INK, s: 26 }); if (i < m - 1) { const nx = hx + gw * (i + 1.5), ny = T + s.steps[i + 1].lane * lh + lh / 2 - 3; p.line([[x + bw / 2, y], [(x + nx) / 2, y], [(x + nx) / 2, ny], [nx - bw / 2, ny]], MUTED, 3, { arrow: true }); } });
  },
  bars(p, s) {
    // labels in a left column, one zero line, one scale for both sides; values and tags always sit right of the zero line or bar end
    const n = s.items.length, rh = Math.min(150, (B - T - 40) / n), lab = L + 280, end = R - 250;
    const maxP = Math.max(0, ...s.items.map((i) => i.v)), maxN = Math.max(0, ...s.items.map((i) => -i.v));
    const k = (end - lab) / Math.max(maxP + maxN, 1), z = lab + maxN * k;
    p.line([[z, T + 10], [z, T + 30 + rh * n]], INK, 3);
    s.items.forEach((it, i) => { const y = T + 30 + i * rh + rh / 2, w = Math.abs(it.v) * k, x = it.v < 0 ? z - w : z, tx = it.v < 0 ? x + 16 : z + w + 16;
      p.rect(x, y - rh * 0.28, w, rh * 0.56, { r: 8, fill: it.weak ? TINT : ACCENT_TINT, stroke: it.weak ? MUTED : ACCENT, lw: 2 });
      p.text(it.l, L, y + 10, lab - L - 20, { s: 30, bold: true, align: "left" });
      p.text(`${it.v > 0 && maxN > 0 ? "+" : ""}${it.v}${s.unit ?? ""}`, tx, y + (it.tag ? 0 : 10), 200, { s: 32, align: "left", c: it.weak ? MUTED : INK, bold: true });
      if (it.tag) p.text(it.tag, it.v < 0 ? z + 16 : tx, it.v < 0 ? y + 10 : y + 34, R - tx, { s: 26, c: MUTED, align: "left" }); });
  },
  links(p, s) {
    // Bipartite "what rests on what". More than 4 crossing arrows reads badly (manager review 07:03), so it becomes a dot matrix.
    let cross = 0; for (const x of s.links) for (const y of s.links) if ((x.a - y.a) * (x.b - y.b) < 0) cross++;
    if (cross / 2 > 4) {
      const lab = L + 250, cw = (R - lab) / s.right.length, rh = Math.min(130, (B - T - 160) / s.left.length), y0 = T + 120;
      s.right.forEach((r, j) => p.text(r, lab + cw * (j + 0.5), T + 56, cw - 4, { s: 28, bold: true }));
      s.left.forEach((l, i) => { const y = y0 + i * rh + rh / 2; p.rect(L, y - rh / 2 + 4, R - L, rh - 8, { r: 12, fill: i % 2 ? PAPER : TINT }); p.text(l, lab - 20, y + 10, lab - L - 24, { s: 28, bold: true, align: "right" }); });
      for (const k of s.links) { const x = lab + cw * (k.b + 0.5), y = y0 + k.a * rh + rh / 2; p.circle(x, y, 20, k.weak ? { stroke: MUTED, lw: 3, fill: PAPER } : { fill: ACCENT }); }
      if (s.note) p.text(s.note, W / 2, B + 20, R - L, { s: 28, c: ACCENT, bold: true });
      return;
    }
    const lx = L + 170, rx = R - 190, yl = (i: number, n: number) => T + 60 + (i + 0.5) * ((B - T - 100) / n);
    for (const k of s.links) { const a = [lx + 160, yl(k.a, s.left.length)] as [number, number], b = [rx - 160, yl(k.b, s.right.length)] as [number, number]; p.line([a, b], k.weak ? MUTED : INK, k.weak ? 2 : 3, { dash: k.weak, arrow: true }); }
    s.left.forEach((l, i) => box(p, lx, yl(i, s.left.length), 320, 76, l, { fill: TINT, s: 28 }));
    s.right.forEach((l, i) => box(p, rx, yl(i, s.right.length), 320, 70, l, { fill: PAPER, stroke: INK, s: 28 }));
    if (s.note) p.text(s.note, W / 2, B + 20, R - L, { s: 28, c: ACCENT, bold: true });
  },
  treemap(p, s) {
    // slice-and-dice: alternate splitting direction, largest first
    const items = [...s.items].sort((a, b) => b.v - a.v), total = items.reduce((t, i) => t + i.v, 0);
    let x = L, y = T, w = R - L, h = B - T - 10, rest = total;
    items.forEach((it, i) => { const last = i === items.length - 1, horiz = i % 2 === 0, frac = last ? 1 : it.v / rest;
      const rw = horiz ? w * frac : w, rh = horiz ? h : h * frac;
      p.rect(x + 4, y + 4, rw - 8, rh - 8, { r: 12, fill: i === 0 ? ACCENT_TINT : i % 2 ? TINT : PAPER, stroke: i === 0 ? ACCENT : INK, lw: 2 });
      if (rw > 150 && rh > 90) { p.text(it.l, x + rw / 2, y + rh / 2 - 6, rw - 30, { s: 30, bold: true }); p.text(`${it.v}${s.unit ?? ""}`, x + rw / 2, y + rh / 2 + 34, rw - 30, { s: 28, c: MUTED }); }
      else p.text(`${it.l} ${it.v}`, x + rw / 2, y + rh / 2 + 10, Math.max(rw, rh) - 20, { s: 26 });
      if (horiz) { x += rw; w -= rw; } else { y += rh; h -= rh; } rest -= it.v; });
  },
  gantt(p, s) {
    const day = (d: string) => { const [m, dd] = d.split("-").map(Number); return m * 31 + dd; };
    const d0 = day(s.start), d1 = day(s.end), lab = L + 380, n = s.rows.length, rh = Math.min(110, (B - T - 60) / n);
    const X = (d: string) => lerp(lab, R - 20, (day(d) - d0) / Math.max(d1 - d0, 1));
    p.line([[lab, T + 20 + rh * n], [R - 20, T + 20 + rh * n]], MUTED, 2);
    p.text(s.start, lab, T + 60 + rh * n, 150, { s: 26, c: MUTED, align: "left" }); p.text(s.end, R - 20, T + 60 + rh * n, 150, { s: 26, c: MUTED, align: "right" });
    s.rows.forEach((r, i) => { const y = T + 20 + i * rh + rh / 2, xa = X(r.from), xb = Math.max(X(r.to), xa + 14);
      p.text(r.l, lab - 20, y + 10, lab - L - 20, { s: 28, bold: i === 0, align: "right" });
      p.rect(xa, y - rh * 0.25, xb - xa, rh * 0.5, { r: rh * 0.25, fill: i === 0 ? ACCENT_TINT : TINT, stroke: i === 0 ? ACCENT : MUTED, lw: 2 });
      if (r.n) p.text(r.n, xb - xa > 90 ? (xa + xb) / 2 : xb + 14, y + 10, 120, { s: 26, bold: true, align: xb - xa > 90 ? "center" : "left" }); });
  },
  board(p, s) {
    const n = s.cols.length, cw = (R - L) / n;
    s.cols.forEach((c, j) => { const x = L + j * cw; p.rect(x + 8, T, cw - 16, B - T - 10, { r: 16, fill: TINT });
      p.text(`${c.l} · ${c.cards.length}`, x + cw / 2, T + 50, cw - 40, { s: 30, bold: true, c: j === n - 1 ? ACCENT : INK });
      c.cards.forEach((card, k) => box(p, x + cw / 2, T + 130 + k * 108, cw - 60, 84, card, { fill: PAPER, stroke: j === n - 1 ? ACCENT : undefined, s: 28 })); });
  },
  mindmap(p, s) {
    // centre topic, branches split left and right on curves, each branch's items fan out beyond it (not a symmetric star)
    const cx = W / 2, cy = (T + B) / 2 + 10, n = s.branches.length, right = s.branches.slice(0, Math.ceil(n / 2)), left = s.branches.slice(Math.ceil(n / 2));
    const side = (list: typeof s.branches, dir: 1 | -1) => list.forEach((b, i) => {
      const y = T + 30 + (i + 0.5) * ((B - T - 60) / list.length), bx = cx + dir * 200, items = b.k ?? [], top = y - items.length * 17;
      const pts: [number, number][] = []; for (let t = 0; t <= 1.001; t += 0.1) pts.push([lerp(cx + dir * 110, bx - dir * 14, t), lerp(cy, top, t * t * (3 - 2 * t))]);
      p.line(pts, i % 2 ? MUTED : ACCENT, 5);
      p.text(b.l, bx, top + 10, R - 200 - cx, { s: 30, bold: true, align: dir > 0 ? "left" : "right" });
      items.forEach((it, j) => { const iy = top + 48 + j * 36; p.line([[bx + dir * 6, top + 22], [bx + dir * 6, iy - 8], [bx + dir * 18, iy - 8]], MUTED, 2); p.text(it, bx + dir * 28, iy, R - 230 - cx, { s: 26, c: MUTED, align: dir > 0 ? "left" : "right" }); });
    });
    side(right, 1); side(left, -1);
    p.rect(cx - 120, cy - 44, 240, 88, { r: 44, fill: ACCENT_TINT, stroke: ACCENT, lw: 3 }); p.text(s.center, cx, cy + 11, 220, { s: 32, bold: true });
  },
};

// ---------- painters ----------
export function paintCanvas(ctx: CanvasRenderingContext2D, ops: Op[]) {
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  for (const o of ops) {
    if (o.t === "rect") { ctx.beginPath(); ctx.roundRect(o.x, o.y, o.w, o.h, o.r ?? 0); if (o.fill) { ctx.fillStyle = o.fill; ctx.fill(); } if (o.stroke) { ctx.strokeStyle = o.stroke; ctx.lineWidth = o.lw ?? 2; ctx.stroke(); } }
    else if (o.t === "circle") { ctx.beginPath(); ctx.arc(o.x, o.y, o.r, 0, Math.PI * 2); if (o.fill) { ctx.fillStyle = o.fill; ctx.fill(); } if (o.stroke) { ctx.strokeStyle = o.stroke; ctx.lineWidth = o.lw ?? 2; ctx.stroke(); } }
    else if (o.t === "text") { ctx.fillStyle = o.c; ctx.textAlign = o.align; ctx.font = `${o.bold ? 600 : 400} ${o.s}px ${FONT}`; ctx.fillText(o.text, o.x, o.y); }
    else {
      ctx.beginPath(); ctx.setLineDash(o.dash ? [10, 10] : []); o.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); if (o.close) ctx.closePath(); if (o.fill) { ctx.fillStyle = o.fill; ctx.fill(); } ctx.strokeStyle = o.c; ctx.lineWidth = o.w; ctx.stroke(); ctx.setLineDash([]);
      if (o.arrow && o.pts.length > 1) { const [a, b] = [o.pts[o.pts.length - 2], o.pts[o.pts.length - 1]], ang = Math.atan2(b[1] - a[1], b[0] - a[0]), h = 10 + o.w * 3; ctx.beginPath(); ctx.moveTo(b[0], b[1]); ctx.lineTo(b[0] - h * Math.cos(ang - 0.45), b[1] - h * Math.sin(ang - 0.45)); ctx.lineTo(b[0] - h * Math.cos(ang + 0.45), b[1] - h * Math.sin(ang + 0.45)); ctx.closePath(); ctx.fillStyle = o.c; ctx.fill(); }
    }
  }
}

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export function toSVG(ops: Op[]): string {
  const out: string[] = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Helvetica, Arial, sans-serif">`];
  for (const o of ops) {
    if (o.t === "rect") out.push(`<rect x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" rx="${o.r ?? 0}" fill="${o.fill ?? "none"}" stroke="${o.stroke ?? "none"}" stroke-width="${o.lw ?? 2}"/>`);
    else if (o.t === "circle") out.push(`<circle cx="${o.x}" cy="${o.y}" r="${o.r}" fill="${o.fill ?? "none"}" stroke="${o.stroke ?? "none"}" stroke-width="${o.lw ?? 2}"/>`);
    else if (o.t === "text") out.push(`<text x="${o.x}" y="${o.y}" font-size="${o.s}" fill="${o.c}" font-weight="${o.bold ? 600 : 400}" text-anchor="${o.align === "left" ? "start" : o.align === "right" ? "end" : "middle"}">${esc(o.text)}</text>`);
    else {
      const d = o.pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ") + (o.close ? " Z" : "");
      out.push(`<path d="${d}" fill="${o.fill ?? "none"}" stroke="${o.c}" stroke-width="${o.w}" stroke-linecap="round" stroke-linejoin="round"${o.dash ? ' stroke-dasharray="10 10"' : ""}/>`);
      if (o.arrow && o.pts.length > 1) { const [a, b] = [o.pts[o.pts.length - 2], o.pts[o.pts.length - 1]], ang = Math.atan2(b[1] - a[1], b[0] - a[0]), h = 10 + o.w * 3; out.push(`<path d="M${b[0]} ${b[1]} L${b[0] - h * Math.cos(ang - 0.45)} ${b[1] - h * Math.sin(ang - 0.45)} L${b[0] - h * Math.cos(ang + 0.45)} ${b[1] - h * Math.sin(ang + 0.45)} Z" fill="${o.c}"/>`); }
    }
  }
  out.push("</svg>"); return out.join("\n");
}

// ---------- schema check (shared by validate.ts and the wall) ----------
const str = (v: unknown, max = 40) => typeof v === "string" && v.trim().length > 0 && v.length <= max;
const arr = (v: unknown, lo: number, hi: number) => Array.isArray(v) && v.length >= lo && v.length <= hi;
const unit = (v: unknown) => typeof v === "number" && v >= 0 && v <= 1;
export function checkSpec(s: any): string[] {
  const e: string[] = [], need = (ok: boolean, msg: string) => { if (!ok) e.push(msg); };
  need(str(s?.id, 80), "id missing"); need((KINDS as readonly string[]).includes(s?.kind), `unknown kind "${s?.kind}" (one of ${KINDS.join(", ")})`);
  if (s?.title !== undefined) need(str(s.title, 40), "title over 40 chars");
  if (s?.from !== undefined) need(str(s.from, 30), "from: file name ≤30");
  switch (s?.kind) {
    case "matrix2x2": need(arr(s.x, 2, 2) && s.x.every((v: unknown) => str(v, 26)), "x: 2 labels ≤26"); need(arr(s.y, 2, 2) && s.y.every((v: unknown) => str(v, 9)), "y: 2 labels ≤9"); need(arr(s.q, 4, 4) && s.q.every((v: unknown) => str(v, 24)), "q: 4 labels ≤24"); if (s.pts) need(arr(s.pts, 0, 6) && s.pts.every((q: any) => str(q.l, 18) && unit(q.x) && unit(q.y)), "pts: ≤6 {l≤18,x,y in 0..1}"); break;
    case "wardley": need(str(s.anchor, 24), "anchor ≤24"); need(arr(s.nodes, 3, 9) && s.nodes.every((n: any) => str(n.id, 20) && str(n.l, 16) && unit(n.ev) && unit(n.vis)), "nodes: 3-9 {id,l≤16,ev,vis 0..1}"); need(arr(s.links, 1, 14), "links: 1-14 pairs"); break;
    case "fishbone": need(str(s.effect, 20), "effect ≤20"); need(arr(s.bones, 2, 6) && s.bones.every((b: any) => str(b.l, 14) && arr(b.causes, 1, 3) && b.causes.every((c: unknown) => str(c, 14))), "bones: 2-6 {l≤14, causes 1-3 ≤14}"); break;
    case "loop": need(arr(s.nodes, 3, 7) && s.nodes.every((v: unknown) => str(v, 16)), "nodes: 3-7 ≤16"); need(arr(s.links, 2, 12) && s.links.every((k: any) => Number.isInteger(k.a) && Number.isInteger(k.b) && (k.s === "+" || k.s === "-")), "links: {a,b,s:+|-}"); if (s.loops) need(arr(s.loops, 1, 2) && s.loops.every((l: any) => str(l.l, 4) && (l.name === undefined || str(l.name, 14))), "loops: 1-2 {l≤4 like R1/B1, name≤14}"); break;
    case "tree": { let count = 0, leaves = 0, depth = 0; const w = (n: any, d: number) => { count++; depth = Math.max(depth, d); if (!str(n?.l, 16)) e.push(`tree label "${n?.l}" missing or over 16`); if (n?.e !== undefined && !str(n.e, 10)) e.push("edge label over 10"); if (n?.k?.length) n.k.forEach((c: any) => w(c, d + 1)); else leaves++; }; w(s.root, 0); need(count >= 3 && leaves <= 6 && depth <= 3, "tree: ≥3 nodes, ≤6 leaves, ≤4 levels"); break; }
    case "cycle": need(arr(s.steps, 3, 8) && s.steps.every((v: unknown) => str(v, 14)), "steps: 3-8 ≤14"); if (s.center !== undefined) need(str(s.center, 16), "center ≤16"); break;
    case "flow": need(arr(s.steps, 2, 8) && s.steps.every((v: unknown) => str(v, 18)), "steps: 2-8 ≤18"); break;
    case "timeline": need(arr(s.events, 2, 7) && s.events.every((v: any) => str(v.t, 12) && str(v.l, 16)), "events: 2-7 {t≤12,l≤16}"); break;
    case "layers": need(arr(s.layers, 2, 7) && s.layers.every((v: unknown) => str(v, 24)), "layers: 2-7 ≤24"); break;
    case "venn": need(arr(s.sets, 2, 3) && s.sets.every((v: unknown) => str(v, 12)), "sets: 2-3 ≤12"); if (s.mid !== undefined) need(str(s.mid, 9), "mid ≤9"); break;
    case "axis": need(str(s.left, 20) && str(s.right, 20), "left/right ≤20"); need(arr(s.pts, 1, 6) && s.pts.every((q: any) => str(q.l, 16) && unit(q.x)), "pts: 1-6 {l≤16,x 0..1}"); break;
    case "grid": need(arr(s.cols, 2, 5) && s.cols.every((v: unknown) => str(v, 14)), "cols: 2-5 ≤14"); need(arr(s.rows, 2, 6) && s.rows.every((v: unknown) => str(v, 12)), "rows: 2-6 ≤12"); if (s.cells) need(Array.isArray(s.cells) && s.cells.every((r: any) => Array.isArray(r) && r.every((c: unknown) => c === "" || str(c, 14))), "cells ≤14 chars"); break;
    case "funnel": need(arr(s.stages, 3, 6) && s.stages.every((v: unknown) => str(v, 16)), "stages: 3-6 ≤16"); break;
    case "rings": need(arr(s.rings, 2, 5) && s.rings.every((v: unknown) => str(v, 14)), "rings: 2-5 ≤14 (inner first)"); break;
    case "network": need(arr(s.nodes, 3, 9) && s.nodes.every((v: unknown) => str(v, 14)), "nodes: 3-9 ≤14"); need(arr(s.links, 2, 18), "links: 2-18 index pairs"); break;
    case "curve": need(str(s.x, 30) && str(s.y, 30), "x/y ≤30"); need(["s", "bell", "exp", "u", "decay", "hump"].includes(s.shape), "shape: s|bell|exp|u|decay|hump"); if (s.marks) need(arr(s.marks, 0, 4) && s.marks.every((m: any) => str(m.l, 16) && unit(m.x)), "marks ≤4 {l≤16,x}"); break;
    case "radar": need(arr(s.axes, 3, 8) && s.axes.every((v: unknown) => str(v, 14)), "axes: 3-8 ≤14"); need(arr(s.v, s.axes?.length ?? 0, s.axes?.length ?? 0) && s.v.every(unit), "v: one 0..1 value per axis"); break;
    case "swim": need(arr(s.lanes, 2, 5) && s.lanes.every((v: unknown) => str(v, 10)), "lanes: 2-5 ≤10"); need(arr(s.steps, 2, 7) && s.steps.every((q: any) => str(q.l, 14) && Number.isInteger(q.lane) && q.lane >= 0 && q.lane < (s.lanes?.length ?? 0)), "steps: 2-7 {lane,l≤14}"); break;
    case "bars": need(arr(s.items, 2, 6) && s.items.every((i: any) => str(i.l, 18) && typeof i.v === "number" && (i.tag === undefined || str(i.tag, 18))), "items: 2-6 {l≤18, v number, tag≤18}"); break;
    case "links": need(arr(s.left, 1, 5) && s.left.every((v: unknown) => str(v, 18)) && arr(s.right, 1, 6) && s.right.every((v: unknown) => str(v, 18)), "left 1-5, right 1-6, labels ≤18"); need(arr(s.links, 1, 20) && s.links.every((k: any) => Number.isInteger(k.a) && Number.isInteger(k.b) && k.a < s.left.length && k.b < s.right.length), "links {a,b} in range"); if (s.note !== undefined) need(str(s.note, 60), "note ≤60"); break;
    case "treemap": need(arr(s.items, 2, 7) && s.items.every((i: any) => str(i.l, 18) && typeof i.v === "number" && i.v > 0), "items: 2-7 {l≤18, v>0}"); break;
    case "gantt": { const md = (v: unknown) => typeof v === "string" && /^\d\d-\d\d$/.test(v); need(md(s.start) && md(s.end), "start/end as MM-DD"); need(arr(s.rows, 2, 7) && s.rows.every((r: any) => str(r.l, 22) && md(r.from) && md(r.to) && (r.n === undefined || str(r.n, 8))), "rows: 2-7 {l≤22, from/to MM-DD, n≤8}"); break; }
    case "mindmap": need(str(s.center, 16), "center ≤16"); need(arr(s.branches, 2, 8) && s.branches.every((b: any) => str(b.l, 14) && (b.k === undefined || (arr(b.k, 0, 3) && b.k.every((x: unknown) => str(x, 16))))), "branches: 2-8 {l≤14, k: 0-3 items ≤16}"); break;
    case "board": need(arr(s.cols, 2, 4) && s.cols.every((c: any) => str(c.l, 14) && arr(c.cards, 0, 6) && c.cards.every((x: unknown) => str(x, 18))), "cols: 2-4 {l≤14, cards 0-6 ≤18}"); break;
  }
  if (!e.length) {
    const d = drawForm(s as Spec); e.push(...d.problems);
    for (const o of d.ops) { if (o.t === "text") { if (o.s < MIN_FONT) e.push(`text under ${MIN_FONT}px: "${o.text}"`); const w = textWidth(o.text, o.s), x0 = o.align === "left" ? o.x : o.align === "right" ? o.x - w : o.x - w / 2; if (x0 < -2 || x0 + w > W + 2 || o.y < o.s * 0.7 || o.y > H) e.push(`text off the drawing: "${o.text}"`); } }
  }
  return e;
}
