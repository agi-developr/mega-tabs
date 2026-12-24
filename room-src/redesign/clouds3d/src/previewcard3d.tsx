// The open-a-thing preview card, drawn in the room (flag preview-card; previewcard.ts holds the layout and the words). While a thing is in focus, a small
// card stands beside it: its title, 3-5 lines, and two pills. It is placed from the thing's box as it is on screen (layoutCard), at the thing's depth, turned
// to the camera, and sized so its words are PX screen px; it only follows the camera, it never moves it. Go in and Read send "megatabs:preview-act"
// (bubblethings.tsx acts on it with the same code a click on a focused thing runs); Esc or a press anywhere off the card closes it.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import { labelTex, labelAspect } from "./xyz3d";
import { layoutCardFit, previewText, screenAvoid, bandAvoid, type Box } from "./previewcard";
import { meshBoxes as pbMeshBoxes, renderables as pbRenderables } from "./probebox";

const PX = 28, LINE = 40, PAD = 28, PAD_C = 18, W = 560, WS = 320, WK = 170, WN = 340, PILL_H = 64, TITLE_PX = 32;   // (HM below: the minimal card, the two pills alone)   // screen px: words 28 (title 32), over the 26 px floor
const INK = "#2b2a28", MUTED = "#5a564f", ACCENT = "#c2410c", PAPER = "#fbf9f4", EDGE = "#d9d0c0";

// a flat rounded rectangle centred on its own origin (a ShapeGeometry: no depth, so perspective cannot spread a front and a back face; drei's RoundedBox is 2 x radius thick when depth < 2 x radius)
function Flat({ w, h, r, color, z, body }: { w: number; h: number; r: number; color: string; z: number; body: string }) {
  const geo = useMemo(() => { const s = new THREE.Shape(), x = -w / 2, y = -h / 2, q = Math.min(r, w / 2, h / 2);
    s.moveTo(x + q, y); s.lineTo(x + w - q, y); s.absarc(x + w - q, y + q, q, -Math.PI / 2, 0, false); s.lineTo(x + w, y + h - q); s.absarc(x + w - q, y + h - q, q, 0, Math.PI / 2, false);
    s.lineTo(x + q, y + h); s.absarc(x + q, y + h - q, q, Math.PI / 2, Math.PI, false); s.lineTo(x, y + q); s.absarc(x + q, y + q, q, Math.PI, Math.PI * 1.5, false);
    return new THREE.ShapeGeometry(s, 12); }, [w, h, r]);
  useEffect(() => () => geo.dispose(), [geo]);
  return <mesh geometry={geo} position={[0, 0, z]} userData={{ cardBody: body }}><meshBasicMaterial color={color} fog={false} toneMapped={false} /></mesh>;
}

function Words({ text, x, y, px, color, bold = false, centred = false, z = 0.4 }: { text: string; x: number; y: number; px: number; color: string; bold?: boolean; centred?: boolean; z?: number }) {
  const { t, aspect } = labelTex(text, color, bold), h = px * 1.3, wd = h * aspect, c = centred ? 0 : wd / 2 - h * 0.1;   // labelTex pads each side by about a tenth of its height
  return <mesh position={[x + c, y, z]} renderOrder={6} userData={{ previewWord: text, px }}><planeGeometry args={[wd, h]} /><meshBasicMaterial map={t} transparent toneMapped={false} depthWrite={false} /></mesh>;
}

// probe surface (test and shot pages only): where the card stands on screen, its pills and its word size, for aidoor/probe-preview.ts
// z of an object in the card group's space (the card's parts are never turned, only moved)
const zIn = (o: THREE.Object3D, grp: THREE.Object3D): number => { let z = 0; for (let c: THREE.Object3D | null = o; c && c !== grp; c = c.parent) z += c.position.z; return z; };
// the body a word is printed on: the pill's own body mesh (same parent) or, for a word straight in the card, the paper
const bodyOf = (w: THREE.Object3D, grp: THREE.Object3D): THREE.Object3D => { const want = w.parent && w.parent !== grp ? "pill" : "paper"; let hit: THREE.Object3D = new THREE.Object3D(); hit.position.z = 1e6;   // no body found: the word cannot count as in front
  (w.parent ?? grp).children.forEach((c) => { if (c.userData?.cardBody === want) hit = c; }); return hit; };
let TRUTH: { text: string; bold: boolean; px: number; box: number[] }[] = [];
const PROBE = typeof location !== "undefined" && /[?&](test|shot)(=|&|$)/.test(location.search);
let SEEN: { bands?: number[][]; truth?: { text: string; bold: boolean; px: number; box: number[] }[]; compact: boolean; minimal: boolean; tight: boolean; covered: number; words: { text: string; px: number; onTop: boolean }[]; side: string; id: string; rect: number[]; thing: number[]; pills: { label: string; x: number; y: number }[]; wordPx: number } | null = null;
if (PROBE) (window as unknown as { __previewCard: () => object | null }).__previewCard = () => SEEN;
type Cover = { cardBoxes: { kind: string; box: number[] }[]; cardRenderables: { drawn: Record<string, number>; hidden: Record<string, number> }; cardPills: { label: string; rect: number[] }[]; card: number[]; words: { text: string; rect: number[] }[]; pills: { id: string; rect: number[] }[]; vw: number; vh: number };
let COVER: Cover | null = null;
if (PROBE) (window as unknown as { __previewCover: () => Cover | null }).__previewCover = () => COVER;
// the screen rect of an object's meshes as rendered now (null when any corner is behind the camera); words skipped when `skipWords`
const rectOf = (o: THREE.Object3D, cam: THREE.PerspectiveCamera, vw: number, vh: number, skipWords: boolean): number[] | null => {
  const f = new THREE.Vector3(), v = new THREE.Vector3(); cam.getWorldDirection(f);   // matrices as last rendered
  let l = 1e9, t = 1e9, r = -1e9, bt = -1e9, any = false, behind = false;
  o.traverse((m) => { const me = m as THREE.Mesh; if (behind || !me.isMesh || !me.visible || (skipWords && (me.userData?.volLabel || me.userData?.previewWord))) return;
    const g = me.geometry; if (!g.boundingBox) g.computeBoundingBox(); const bb = g.boundingBox!;   // the mesh's own box corners, through its own matrix: exact for a turned plane (a world box of a turned plane reaches past it)
    for (let i = 0; i < 8; i++) { v.set(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z).applyMatrix4(me.matrixWorld);
      if (v.clone().sub(cam.position).dot(f) <= 0.2) { behind = true; return; } v.project(cam);
      const sx = ((v.x + 1) / 2) * vw, sy = ((1 - v.y) / 2) * vh; l = Math.min(l, sx); r = Math.max(r, sx); t = Math.min(t, sy); bt = Math.max(bt, sy); any = true; } });
  return any && !behind ? [Math.round(l), Math.round(t), Math.round(r), Math.round(bt)] : null;
};

export function PreviewCard({ node, boxOf }: { node: { id: string; text?: string; x3d?: Parameters<typeof previewText>[0]["x3d"] }; boxOf: () => THREE.Object3D | null }) {
  const { camera, gl, invalidate } = useThree(), wake = () => { invalidate(); requestAnimationFrame(() => invalidate()); };
  const g = useRef<THREE.Group>(null), shut = useRef(false);
  const txt = useMemo(() => previewText(node), [node.id, node.text, node.x3d]), txtN = useMemo(() => previewText(node, 19), [node.id, node.text, node.x3d]);   // txtN: the same words wrapped for the narrow card (WN), which keeps its title and preview lines where the full width does not fit
  const HF = PAD * 2 + TITLE_PX * 1.4 + 12 + txt.lines.length * LINE + 20 + PILL_H, HC = PAD * 2 + TITLE_PX * 1.4 + 12 + 20 + PILL_H, HT = PAD_C * 2 + TITLE_PX * 1.4 + 8 + PILL_H, HNF = PAD_C * 2 + TITLE_PX * 1.4 + 12 + txtN.lines.length * LINE + 20 + PILL_H, HM = PAD * 2 + PILL_H, HS = PAD_C * 2 + PILL_H, HK = PAD_C * 3 + PILL_H * 2, HN3 = PAD_C * 2 + TITLE_PX * 1.4 + 12 + 3 * LINE + 20 + PILL_H;   // slim (the two pills alone, narrower) and stack (the two pills one above the other): for a thing that leaves only a narrow side of the window   // card height in screen px: full, compact (title and the two pills), tight (compact with padding 28 -> 18, the same text px; tried before minimal), and minimal (the two pills alone: where nothing bigger covers no word)
  const [compact, setCompact] = useState(false), cmp = useRef(false), [minimal, setMinimal] = useState(false), mnl = useRef(false), [tight, setTight] = useState(false), tgt = useRef(false), [slim, setSlim] = useState(false), slm = useRef(false), [stack, setStack] = useState(false), stk = useRef(false), [narrow, setNarrow] = useState(false), nrw = useRef(false), [three, setThree] = useState(false), thr = useRef(false), H = stack ? HK : slim ? HS : minimal ? HM : narrow ? (compact ? HT : three ? HN3 : HNF) : tight ? HT : compact ? HC : HF, PD = tight || slim || stack || narrow ? PAD_C : PAD, Wc = stack ? WK : slim ? WS : narrow ? WN : W;   // PD: the padding of the layout in use
  // a card with no preview lines shows the whole title when it fits the card on one line, else cut to the width (tried from 80 characters down: a typed note's title is its whole text)
  const shownTitle = useMemo(() => { const lim = narrow ? 16 : 24, old = txt.title.length > lim ? txt.title.slice(0, lim - 1) + "…" : txt.title; if (txt.lines.length > 0 || minimal) return old;
    const avail = Wc - PD * 2, fits = (s: string) => (labelAspect(s, true) - 0.2) * TITLE_PX * 1.3 <= avail; for (let n = Math.min(txt.title.length, 80); n > 0; n--) { const s = n === txt.title.length ? txt.title : txt.title.slice(0, n - 1) + "…"; if (fits(s)) return s; } return old; }, [txt, narrow, minimal, Wc, PD]);
  const act = (read: boolean) => dispatchEvent(new CustomEvent("megatabs:preview-act", { detail: { id: node.id, read } }));
  const inside = useRef(false);
  useEffect(() => {   // inside a part the card is hidden; coming back out (the thing is still focused) it stands again, even if the press on Back had closed it
    const sv = (e: Event) => { const d = (e as CustomEvent<{ thing: string; part: string | null }>).detail; if (!d || d.thing !== node.id) return; inside.current = !!d.part; if (!d.part) shut.current = false; };
    addEventListener("sysvol", sv); return () => removeEventListener("sysvol", sv);
  }, [node.id]);
  useLayoutEffect(() => {   // Esc and the outside press must be on in the commit that draws the card, never after paint
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { shut.current = true; SEEN = null; COVER = null; if (g.current) g.current.visible = false; wake(); } };   // frameloop is "demand": without a wake the hidden card is never redrawn
    const down = (e: PointerEvent) => {   // a press that does not land on the card closes it (the room still handles the press itself)
      if (!g.current || !g.current.visible) return;
      const r = gl.domElement.getBoundingClientRect(), rc = new THREE.Raycaster(); rc.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
      if (rc.intersectObject(g.current, true).length === 0) { shut.current = true; SEEN = null; COVER = null; g.current.visible = false; wake(); }
    };
    addEventListener("keydown", esc); gl.domElement.addEventListener("pointerdown", down, { capture: true });
    return () => { removeEventListener("keydown", esc); gl.domElement.removeEventListener("pointerdown", down, { capture: true }); SEEN = null; COVER = null; };
  }, [camera, gl]);
  const tmp = useMemo(() => ({ b: new THREE.Box3(), v: new THREE.Vector3(), f: new THREE.Vector3(), c: new THREE.Vector3(), d: new THREE.Vector3() }), []);
  useFrame(() => {
    const grp = g.current, obj = boxOf(); if (!grp) return;
    if (!obj || shut.current || inside.current) { grp.visible = false; SEEN = null; COVER = null; return; }
    const cam = camera as THREE.PerspectiveCamera, vw = gl.domElement.clientWidth, vh = gl.domElement.clientHeight;
    cam.getWorldDirection(tmp.f); tmp.b.makeEmpty(); obj.updateWorldMatrix(true, true);
    const paper: THREE.Object3D[] = [], all: THREE.Object3D[] = [], labels: THREE.Mesh[] = []; obj.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.visible && !m.userData?.volLabel) { all.push(m); if (m.userData?.slabFace) paper.push(m); } else if (m.isMesh && m.visible && m.userData?.volLabel) labels.push(m); });
    for (const m of paper.length ? paper : all) tmp.b.expandByObject(m);   // the thing's paper (its clear front) when it has one: the object's tubes and rims reach past it
    if (tmp.b.isEmpty()) { grp.visible = false; return; }
    let l = 1e9, t = 1e9, r = -1e9, bt = -1e9, ok = false;
    for (let i = 0; i < 8; i++) {   // the box's corners on screen
      tmp.v.set(i & 1 ? tmp.b.max.x : tmp.b.min.x, i & 2 ? tmp.b.max.y : tmp.b.min.y, i & 4 ? tmp.b.max.z : tmp.b.min.z);
      if (tmp.c.copy(tmp.v).sub(cam.position).dot(tmp.f) <= 0.2) continue;   // a corner behind the camera is left out (the box reaches past the view there)
      ok = true;
      tmp.v.project(cam); const sx = ((tmp.v.x + 1) / 2) * vw, sy = ((1 - tmp.v.y) / 2) * vh; l = Math.min(l, sx); r = Math.max(r, sx); t = Math.min(t, sy); bt = Math.max(bt, sy);
    }
    const avoid: Box[] = [], pad = (q: number[]): Box => [q[0] - 6, q[1] - 6, q[2] + 6, q[3] + 6];   // every word and every pill body (parts, loop steps, title, back pill) of the thing, as on screen now
    obj.traverse((o) => { const m = o as THREE.Mesh;
      if (m.isMesh && m.visible && m.userData?.volLabel) { const q = rectOf(m, cam, vw, vh, false); if (q) avoid.push(pad(q)); }
      else if (o.userData?.volPill === true || typeof o.userData?.sysPart === "string" || typeof o.userData?.sysHot === "string") { const q = rectOf(o, cam, vw, vh, true); if (q) avoid.push(pad(q)); } });
    const bandBoxes: Box[] = [];
    for (const m of paper) { const bands = [...((m.userData?.bands as [number, number][] | undefined) ?? []), ...(txt.lines.length === 0 && m.userData?.footBand ? [m.userData.footBand as [number, number, number, number]] : []), ...((m.userData?.words as [number, number, number, number][] | undefined) ?? [])]; if (!bands.length) continue; const q = rectOf(m, cam, vw, vh, false); if (q) { const bb = bandAvoid(q as Box, bands); avoid.push(...bb); bandBoxes.push(...bb); } }   // the thing's own title and subtitle, drawn in its face, are words too; a card with no preview lines has nothing to give up, so it keeps clear of the subtitle as well
    obj.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.visible && ((m.userData?.label && !m.userData?.volLabel) || m.userData?.volTitle)) { const q = rectOf(m, cam, vw, vh, false); if (q) { const bb = [pad(q)]; avoid.push(...bb); bandBoxes.push(...bb); } } });   // rest: and a table cube's title, drawn under its cube, outside its paper; rows-bands: a name drawn outside the paper (the label under or beside a thing) stands where it really is, and the card keeps clear of it
    avoid.push(...screenAvoid(document));   // the room's own controls, chips and lines (Find a room, Remove, Make, Draw, Seat, Back, the made line, the caption, the Pick your forms link: page elements over the canvas) are kept clear of the card like a word of the thing
    if (PROBE) { const cm = cam, words: Cover["words"] = [], pills: Cover["pills"] = [], cardPills: Cover["cardPills"] = [];
      obj.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.visible && m.userData?.volLabel) { const q = rectOf(m, cm, vw, vh, false); if (q) words.push({ text: m.userData.volLabel, rect: q }); }
        else if (o.userData?.volPill === true || typeof o.userData?.sysPart === "string" || typeof o.userData?.sysHot === "string") { const q = rectOf(o, cm, vw, vh, true); if (q) pills.push({ id: String(o.userData.sysPart ?? o.userData.sysHot ?? "loop"), rect: q }); } });
      grp.traverse((o) => { if (typeof o.userData?.previewPill === "string") { const q = rectOf(o, cm, vw, vh, true); if (q) cardPills.push({ label: o.userData.previewPill, rect: q }); } });
      const truth: { text: string; bold: boolean; px: number; box: number[] }[] = [];   // probe only: every text the faces really drew, from their own canvases (aidoor/probe-look.ts compares the card with these, whatever the faces report as bands)
      for (const m of paper) { const tx = m.userData?.texts as [number, number, number, number, 0 | 1, string, number][] | undefined; const q = tx?.length ? rectOf(m, cm, vw, vh, false) : null; if (!q || !tx) continue; const w = q[2] - q[0], h = q[3] - q[1];
        for (const [x0, y0, x1, y1, bd, s, px] of tx) truth.push({ text: s, bold: !!bd, px, box: [q[0] + x0 * w, q[1] + y0 * h, q[0] + x1 * w, q[1] + y1 * h] }); }
      obj.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.visible && m.userData?.label && !m.userData?.volLabel) { const q = rectOf(m, cm, vw, vh, false); if (q) truth.push({ text: "label:" + m.userData.label, bold: true, px: 99, box: q }); } });
      obj.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.visible && m.userData?.volTitle) { const q = rectOf(m, cm, vw, vh, false); if (q) truth.push({ text: "title:" + m.userData.volTitle, bold: true, px: 99, box: q }); } });   // rest: a table cube's title is drawn outside its paper
      TRUTH = truth;
      COVER = { card: grp.visible ? rectOf(grp, cm, vw, vh, false) ?? [] : [], cardBoxes: pbMeshBoxes(grp, cm, { width: vw, height: vh }), cardRenderables: pbRenderables(grp), cardPills, words, pills, vw, vh }; }
    const p = ok ? layoutCardFit([l, t, r, bt] as Box, [vw, vh], [W, HF], [W, HC], 28, 28, avoid, [W, HM], [W, HT], [WS, HS], [WK, HK], [WN, HNF], [WN, HT], [WN, HN3]) : null;
    if (!p) { grp.visible = false; SEEN = null; return; }
    const Hh = p.stack ? HK : p.slim ? HS : p.minimal ? HM : p.narrow ? (p.compact ? HT : p.three ? HN3 : HNF) : p.tight ? HT : p.compact ? HC : HF, Wc = p.stack ? WK : p.slim ? WS : p.narrow ? WN : W; if (thr.current !== !!p.three) { thr.current = !!p.three; setThree(!!p.three); } if (nrw.current !== !!p.narrow) { nrw.current = !!p.narrow; setNarrow(!!p.narrow); } if (stk.current !== !!p.stack) { stk.current = !!p.stack; setStack(!!p.stack); } if (slm.current !== !!p.slim) { slm.current = !!p.slim; setSlim(!!p.slim); } if (tgt.current !== !!p.tight) { tgt.current = !!p.tight; setTight(!!p.tight); } if (cmp.current !== p.compact) { cmp.current = p.compact; setCompact(p.compact); } if (mnl.current !== p.minimal) { mnl.current = p.minimal; setMinimal(p.minimal); }
    if (PROBE) { const PDp = p.tight || p.slim || p.stack || p.narrow ? PAD_C : PAD, pw = p.stack ? Wc - PDp * 2 : (Wc - PDp * 3) / 2, py = p.y + Hh - PDp - PILL_H / 2; const words: { text: string; px: number; onTop: boolean }[] = []; grp.traverse((o) => { const u = o.userData as { previewWord?: string; px?: number }; if (u.previewWord) words.push({ text: u.previewWord, px: u.px ?? 0, onTop: zIn(o, grp) > zIn(bodyOf(o, grp), grp) }); });
      SEEN = { truth: TRUTH, bands: bandBoxes, words, side: p.side, id: node.id, rect: [p.x, p.y, p.x + Wc, p.y + Hh], compact: p.compact, minimal: p.minimal, tight: !!p.tight, covered: p.covered, thing: [l, t, r, bt], wordPx: PX, pills: p.stack ? [{ label: "Go in", x: p.x + Wc / 2, y: p.y + PDp + PILL_H / 2 }, { label: "Read", x: p.x + Wc / 2, y: py }] : [{ label: "Go in", x: p.x + PDp + pw / 2, y: py }, { label: "Read", x: p.x + PDp * 2 + pw * 1.5, y: py }] }; }
    tmp.b.getCenter(tmp.c);
    const depth = Math.max(0.5, tmp.c.sub(cam.position).dot(tmp.f)) * (p.side === "front" ? 0.8 : 1), per = (2 * depth * Math.tan((cam.fov * Math.PI) / 360)) / vh;   // world units per screen px at the thing's depth
    tmp.d.set(((p.x + Wc / 2) / vw) * 2 - 1, -(((p.y + Hh / 2) / vh) * 2 - 1), 0.5).unproject(cam).sub(cam.position).normalize();
    const k = depth / Math.max(0.2, tmp.d.dot(tmp.f));   // along the ray to the thing's depth plane
    grp.position.copy(cam.position).addScaledVector(tmp.d, k); grp.quaternion.copy(cam.quaternion); grp.scale.setScalar(per); grp.visible = true;
  });
  const pill = (x: number, label: string, read: boolean, hot: boolean, y = -H / 2 + PD + PILL_H / 2, pw = (Wc - PD * 3) / 2) => (
    <group position={[x, y, 0.3]} onPointerDown={(e) => { if (g.current?.visible) e.stopPropagation(); }} onClick={(e) => { if (!g.current?.visible) return; e.stopPropagation(); act(read); }}   /* three's raycaster ignores .visible: a card hidden inside a part still lay over the Back pill and took its click (Go in again); the hidden card lets the press through */
      onPointerOver={(e) => { if (!g.current?.visible) return; e.stopPropagation(); document.body.style.cursor = "pointer"; }} onPointerOut={() => { document.body.style.cursor = ""; }} userData={{ previewPill: label }}>
      <Flat w={pw} h={PILL_H} r={PILL_H / 2} color={hot ? ACCENT : "#f3efe6"} z={0} body="pill" />
      <Words text={label} x={0} y={0} px={PX} color={hot ? "#ffffff" : INK} bold centred z={0.3} />   {/* the pill is flat at the group's z: its word stands 0.3 in front of it */}
    </group>);
  return (
    <group ref={g} visible={false} userData={{ previewCard: node.id, thing: node.id }}>
      <Flat w={Wc} h={H} r={22} color={PAPER} z={-1} body="paper" />
      <Flat w={Wc + 6} h={H + 6} r={25} color={EDGE} z={-2} body="rim" />
      {!minimal && <Words text={shownTitle} x={-Wc / 2 + PD} y={H / 2 - PD - TITLE_PX * 0.7} px={TITLE_PX} color={INK} bold />}
      {!compact && (narrow ? (three ? txtN.lines.slice(0, 3).map((s, i) => i === 2 && txtN.lines.length > 3 && !s.endsWith("…") ? s.replace(/[\s,.;:]+$/, "") + "…" : s) : txtN.lines) : txt.lines).map((s, i) => <Words key={i} text={s} x={-Wc / 2 + PD} y={H / 2 - PD - TITLE_PX * 1.4 - 12 - LINE * (i + 0.5)} px={PX} color={MUTED} />)}
      {stack ? <>{pill(0, "Go in", false, true, H / 2 - PD - PILL_H / 2, Wc - PD * 2)}{pill(0, "Read", true, false, -H / 2 + PD + PILL_H / 2, Wc - PD * 2)}</> : <>{pill(-(Wc - PD * 3) / 4 - PD / 2, "Go in", false, true)}{pill((Wc - PD * 3) / 4 + PD / 2, "Read", true, false)}</>}
    </group>
  );
}
