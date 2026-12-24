// one calm room the user is inside of. Things inside come from BubbleThings.
import { prewarmWait } from "./prewarm";
import { fillBox as fillBoxGeom } from "../aidoor/bubblegeom";
import { createRoot } from "react-dom/client";
import { Canvas, useFrame, useThree, addTail, addEffect } from "@react-three/fiber";
import { ContactShadows } from "@react-three/drei";
import { Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import * as THREE from "three";
import { SliceScene, SliceControl } from "./slice";
import DATA from "./gen/spaces.json";
import { RINGS } from "../aidoor/rings";
import { buildRooms, roomKeyFromHash, tileTitleOf, type Room } from "./rooms";
import { Reader, TextReader, WalkReader, walkTotal, type WalkView } from "./reader";
import { BubbleThings, edgeStrengths, safeLink, turnFaces } from "./bubblethings";
import { Sheet2D } from "./sheet2d";   // Co-work slice 2 (flag big-table): the second click on a sheet opens its windowed grid
import { BubbleAI } from "./bubbleai";
import { BubbleMake, madeLine } from "./bubblemake"; // the user's asks for a thing, from inside the room
import { PathBar } from "./pathbar";   // the bar that walks the user through a topic's room
import { createRest } from "./drawerrest";
import { glideLeft, cleanBegan } from "./glide-left";
import { hintAfter, hintShown, type HintEvent } from "./starthint";
import { OVERLAY_TEXT_PX } from "./previewcard";
import { stepStates, fitRooms, hardStates, limitBeforeObstacle, NEAR_Y, NEAR_DWELL } from "./controlstep";   // one top line, and a control that would stand on a word steps back
import { clearChipTop } from "./chipclear";
import type { Box as WBox } from "./wordrects";
import { atStart, seatSide, inViewNdc, awayFromSeat, onSeatView, seatPoints } from "./seatoff";
import { drawnK } from "./edgefade";
import { ON_PATH, R, WALK, fogFar, hearPath } from "./pathroom";
import { wake, keep as keepFrame, clockTick, frameDt } from "./wake";
import { findMatches, firstRow, type Found } from "./findmatches";
import { sphereHit, walkStep, WalkCarry } from "./walkstop";
import { pullStop, slideOff, type PullCtx } from "./pullback";   // a walk stops short of a note and stays stopped

const ROOMS = buildRooms((DATA as { spaces: never[] }).spaces);
const q = new URLSearchParams(location.search);
/** a tile the user goes into fills the user's view, ON by default; ?fill=0 keeps the older single glide (poseFor's framing, keep pushes as before)
 *  for a side-by-side. It was parked (it re-measured after focus and moved twice); focusNow now draws the focused tile first, so it is one glide. */
const FILL_ON = q.get("fill") !== "0";
const EYE = 5;
const SEAT: [number, number, number] = [0, 0, 0];

class Safe extends Component<{ children: ReactNode }, { bad: boolean }> {
  state = { bad: false };
  static getDerivedStateFromError() { return { bad: true }; }
  componentDidCatch(e: unknown) { console.warn("bubble part failed and was left out:", e); }
  render() { return this.state.bad ? null : this.props.children; }
}

const LINES = { value: 0 };
// no floor is drawn (no plane, no floor shadows), at rest or while the user moves: LINES.value stays 0 and the floor mesh stays hidden through every kind of the user's own movement.
// the grey ring arc across the lower screen while walking read as a floor, so the old motion cue is gone.
// ?floor=on keeps the old always-on pattern, for a side-by-side look.
const FLOOR_ON = q.get("floor") === "on";
// HIS_AT: the user's own movement only, never a glide; SET_MOVE: a pose set by code (an AI or chip glide)
let MOTION = FLOOR_ON ? 1 : 0, WALK_AT = -1e9, HIS_AT = -1e9, SET_MOVE = false; const LASTPOS = new THREE.Vector3(0, 5, 0);
// ---------------------------------------------------------------- the shell, a soft cloud wall that dissolves, no seam, no corner
const NOISE = `
float h(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float n(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h(i), h(i + vec3(1,0,0)), f.x), mix(h(i + vec3(0,1,0)), h(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h(i + vec3(0,0,1)), h(i + vec3(1,0,1)), f.x), mix(h(i + vec3(0,1,1)), h(i + vec3(1,1,1)), f.x), f.y), f.z); }
float fbm(vec3 p){ float a = 0.5, s = 0.0; for (int k = 0; k < 5; k++) { s += a * n(p); p *= 2.03; a *= 0.5; } return s; }`;
function Shell() {
  const mat = useMemo(() => new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms: {},
    vertexShader: "varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: `varying vec3 vP; ${NOISE}
      void main(){
        vec3 d = normalize(vP);
        // (the border fades softly):
        // bigger, softer cloud shapes at half the strength (no blotches behind the user's tiles to process), and a wider soft mist where floor meets wall:
        // the oval's edge, there if the user looks, fading into nothing above it
        float c = fbm(d * 1.8 + vec3(0.0, 0.0, 1.7));               // big soft cloud shapes (3.2 before: blotches behind the tiles)
        float band = smoothstep(-0.05, 0.25, d.y) * (1.0 - smoothstep(0.25, 0.85, d.y)); // cloud thickest near eye level, thinning upward
        float puff = smoothstep(0.35, 0.85, c);                       // soft cloud puffs you can see the wall by
        // no horizon band. The mist is cloud itself (a second fbm, all round, a little denser low), never a flat stripe at eye level
        float c2 = fbm(d * 2.6 + vec3(5.0, 0.0, 0.0));
        float low = 1.0 - smoothstep(-0.35, 0.45, d.y);                // a touch more cloud toward the floor, a slow gradient with no edge
        float t = puff * (0.25 + 0.75 * band) * 0.20 + (0.05 + 0.10 * low) * smoothstep(0.30, 0.80, c2) + 0.025 * low;
        vec3 white = vec3(1.0), warm = vec3(0.88, 0.85, 0.80);
        vec3 col = mix(white, warm, clamp(t, 0.0, 1.0));
        // Room look: nothing is drawn on the wall, moving or at rest. The dish lines (24 meridians, a band every 12 degrees) are gone; the only
        // moving cue is the floor pattern (Floor, uLines), which since is never drawn in the default room, moving or at rest (?floor=on only).
        gl_FragColor = vec4(col, 1.0);
      }`,
  }), []);
  return <mesh material={mat} renderOrder={-1} scale={[1, 0.62, 1]}><sphereGeometry args={[R, 64, 32]} /></mesh>;   // squashed: an oval cloud around the user, not a ball
}

/** The floor: warm white, the three rings faint around the seat, fading into the cloud at the rim. Room look:
 *  in the default room it is never drawn, at rest or while the user moves, so the mesh stays hidden and nothing is drawn but the cloud; only ?floor=on draws it. */
let FLOOR_MESH: THREE.Mesh | null = null;
function Floor() {
  const mat = useMemo(() => new THREE.ShaderMaterial({
    transparent: true, depthWrite: true,
    uniforms: { rings: { value: new THREE.Vector3(RINGS.near.radius, RINGS.middle.radius, RINGS.far.radius) }, R: { value: R }, uLines: LINES },
    vertexShader: "varying vec2 vXZ; void main(){ vXZ = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: `varying vec2 vXZ; uniform vec3 rings; uniform float R; uniform float uLines; ${NOISE}
      float ring(float r, float at, float w){ return 1.0 - smoothstep(0.0, w, abs(r - at)); }
      void main(){
        float r = length(vXZ);
        float line = max(max(ring(r, rings.x, 0.12), ring(r, rings.y, 0.12)), ring(r, rings.z, 0.12));
        float sd = abs(sin(atan(vXZ.x, vXZ.y) * 6.0)) * r / 6.0;                          // distance to the nearest of 12 spokes; sin has no seam where atan wraps
        float front = abs(atan(vXZ.x, vXZ.y));                                             // angle from straight ahead of the seat (-z is +y on the rotated floor)
        float spoke = (1.0 - smoothstep(0.012, 0.012 + fwidth(sd) * 1.2, sd)) * smoothstep(2.5, 6.0, r) * smoothstep(0.70, 0.95, front);
        line = max(line, spoke * 0.3);
        float dots = 0.0; vec2 g = fract(vXZ / 3.0) - 0.5; dots = 1.0 - smoothstep(0.03, 0.07, length(g));   // a faint dot grid: a sense of scale
        vec3 base = vec3(0.992, 0.988, 0.980);   // the ground is nearly the cloud itself: nothing to read at rest
        vec3 col = base - (vec3(0.17, 0.17, 0.155) * line * 0.75 - vec3(0.08) * dots * 0.5 * (1.0 - smoothstep(14.0, R * 0.85, r)) * -1.0) * uLines * (1.0 - smoothstep(R * 0.42, R * 0.7, r));   // Room look: the pattern is gone well before the rim, so no ring or edge line meets the wall
        float cloud = fbm(vec3(vXZ * 0.08, 3.0));
        float edge = smoothstep(R * 0.80, R * 0.99, r + cloud * 4.0);           // the floor dissolves into the wall: no seam
        gl_FragColor = vec4(mix(col, vec3(1.0, 0.995, 0.985), edge), (1.0 - smoothstep(R * 0.55, R * 0.92, r + cloud * 4.0)));   // nothing left at the rim: no seam line where floor meets wall
      }`,
  }), []);
  return <mesh ref={(m) => { FLOOR_MESH = m; if (m) m.visible = FLOOR_ON || LINES.value > 0.004; }} material={mat} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.001, 0]}><circleGeometry args={[R, 96]} /></mesh>;
}

// ---------------------------------------------------------------- free but safe movement
type Nav = { pos: THREE.Vector3; yaw: number; pitch: number; locked: boolean; keys: Set<string> };
const NAV: Nav = { pos: new THREE.Vector3(0, EYE, 0), yaw: 0, pitch: -0.12, locked: false, keys: new Set() };
const seat = () => { NAV.pos.set(0, EYE, 0); NAV.yaw = Number(q.get("yaw") ?? 0) * Math.PI / 180; NAV.pitch = -0.12; };
seat();
const FLOOR_Y = 1.6, DOME = R * 0.9, TOP = 6.5; let LOW = FLOOR_Y, HIGH = TOP; // LOW, HIGH: the same two limits, wider in a stage, where things hang above and below: the user may be level with each. eye never under 1.6, never closer than 10% of R to the cloud wall
/** fill: the pose that fills the user's view with a tile is inside that tile's keep-out sphere. While the user is in it, that tile keeps the user out of a box in
 *  front of its paper instead: the paper's own rectangle (plus NEAR_M each side), from NEAR_BACK behind it to as far in front as the user landed. Inside that
 *  box the user is pushed out the shortest way (a slide), so a wheel, walk, drag or the AI's set never carries the user nearer the paper than the user landed or through
 *  it, and at the landing itself nothing is pushed (no jump on the user's first input). Every other thing keeps its sphere. Set by fillPose, per thing. */
type Near = { c: THREE.Vector3; ux: THREE.Vector3; uy: THREE.Vector3; n: THREE.Vector3; hx: number; hy: number; d: number };
const NEAR = new Map<string, Near>(), NEAR_M = 0.3, NEAR_BACK = 0.5;
function outOfNear(p: THREE.Vector3, k: Near) {
  const r = p.clone().sub(k.c), sN = r.dot(k.n), u = r.dot(k.ux), v = r.dot(k.uy);
  if (sN >= k.d || sN <= -NEAR_BACK || Math.abs(u) >= k.hx + NEAR_M || Math.abs(v) >= k.hy + NEAR_M) return;
  const ways: [number, THREE.Vector3][] = [[k.d - sN, k.n], [sN + NEAR_BACK, k.n.clone().negate()], [k.hx + NEAR_M - Math.abs(u), k.ux.clone().multiplyScalar(Math.sign(u) || 1)], [k.hy + NEAR_M - Math.abs(v), k.uy.clone().multiplyScalar(Math.sign(v) || 1)]];
  const [by, dir] = ways.reduce((a, b) => (b[0] < a[0] ? b : a)); p.addScaledVector(dir, by + 1e-4);
}
function keep(p: THREE.Vector3, skip: string | null = null) { // inside the bubble, never under the floor, never through the cloud wall or the dome, never into a thing (skip: one thing's sphere left out)
  const h = Math.hypot(p.x, p.z); if (h > WALK) { p.x *= WALK / h; p.z *= WALK / h; }
  const hh = Math.min(Math.hypot(p.x, p.z), WALK), roof = Math.min(HIGH, Math.sqrt(Math.max(DOME * DOME - hh * hh, 0)));
  p.y = THREE.MathUtils.clamp(p.y, LOW, Math.max(roof, LOW));
  for (const t of SPHERES) { if (t.id === skip || (t.stage && FOCUS.id && t.id !== FOCUS.id)) continue;   // a stage's pieces stand side by side: at one's stop the others, faded or framed with it, push nobody
    const near = t.id === FOCUS.id ? NEAR.get(t.id) : undefined;
    if (near) { outOfNear(p, near); p.y = Math.max(LOW, p.y); continue; }
    const dx = p.x - t.c[0], dy = p.y - t.c[1], dz = p.z - t.c[2], d = Math.hypot(dx, dy, dz), min = t.r + 1.2;
    if (d < min) { const k = d < 1e-4 ? 0 : min / d; if (k) { p.x = t.c[0] + dx * k; p.y = Math.max(LOW, t.c[1] + dy * k); p.z = t.c[2] + dz * k; } } }
}
/** Each thing's keep-out sphere, measured here every 0.7 s from its drawn meshes (soft shadows and loading pictures left out); the walk stops at r + 1.2. Probes read it through __bubbleNav.spheres(). */
let SPHERES: { id: string; c: [number, number, number]; r: number; stage?: boolean }[] = [];
const STEP_MAX = R * 0.08; // no jump over 8% of the bubble per event (the old ?zoom=line pinch); a two-finger walk: per frame, the rest carried (CARRY_*)
// a two-finger walk moves at most STEP_MAX per frame along each of its two axes and carries the rest into the next frames, so a
// flick goes its whole distance however Chrome groups the events; any press, key, glide, set, focus or Home drops what is still queued (carryClear)
const CARRY_F = new WalkCarry(STEP_MAX), CARRY_S = new WalkCarry(STEP_MAX);
const carryClear = () => { CARRY_F.clear(); CARRY_S.clear(); };
let MOVED = false, LAST_MOVE = -Infinity; const moved = () => { LAST_MOVE = performance.now(); /* the idle prewarm waits for the user's last move */ if (GLIDE?.home || GLIDE?.path) GLIDE = null;   /* the user's own move stops a Home glide where it is (free movement, never locked for 1.4 s) */ if (!MOVED) { MOVED = true; dispatchEvent(new Event("bubble:moved")); } };
(window as unknown as { __bubble: () => object }).__bubble = () => ({ pos: NAV.pos.toArray().map((v) => Math.round(v * 100) / 100), yaw: Math.round(NAV.yaw * 180 / Math.PI * 10) / 10, pitch: Math.round(NAV.pitch * 180 / Math.PI * 10) / 10, fromCentre: Math.round(Math.hypot(NAV.pos.x, NAV.pos.z) * 100) / 100, fromCentre3: Math.round(NAV.pos.length() * 100) / 100, R, focus: FOCUS.id, stack: STACK.length, gliding: !!GLIDE, locked: NAV.locked, lines: Math.round(LINES.value * 1000) / 1000, fov: Math.round(FOV * 10) / 10 });   /* the floor pattern uniform, for the probe */

(window as unknown as { __bubbleFocus: () => string | null }).__bubbleFocus = () => FOCUS.id;
(window as unknown as { __bubbleWake: () => void }).__bubbleWake = () => wake();   /* probe surface: one forced redraw, for the stale check */

/** the room keeps the width of view a 1080 × 757 window has (81.3° across) at any narrower window shape, so the side
 *  panel docked beside it never cuts what stands at the seat. 1080 px and wider (aspect ≥ 1080/757) keep 62° up and down, unchanged to the pixel;
 *  below that the view widens up and down instead (920 × 757: 70.4°). Every chosen view (going in, Back, the reader, a landing) reads camera.fov. */
const FOV_BASE = 62, ASPECT_MIN = 1080 / 757;
export const fovFor = (aspect: number) => (aspect >= ASPECT_MIN ? FOV_BASE : (2 * Math.atan((Math.tan((FOV_BASE * Math.PI) / 360) * ASPECT_MIN) / aspect) * 180) / Math.PI);
let FOV = FOV_BASE;
/** Set before each frame is drawn (no frame of its own: at rest nothing is drawn, and a resize already draws one frame per step). */
function FovFit() {
  const { camera, size } = useThree();
  useFrame(() => { const c = camera as THREE.PerspectiveCamera, f = fovFor(size.width / Math.max(size.height, 1)); if (Math.abs(c.fov - f) > 1e-3) { c.fov = f; c.updateProjectionMatrix(); } FOV = c.fov; }, -2);
  return null;
}
// (a choice between two ways, tried by pressing 1 or 2): two ways of moving, keys 1 and 2. 1 (the default, as before): a drag turns the user
// where the user stands. 2: a drag swings the user around the point 12 units ahead of the user (fixed when the drag starts), still facing it, like walking round a
// table; up and down tilts as in 1. Wheel and keys walk the same in both. Nothing is drawn for the mode.
let MOVE_MODE: 1 | 2 = 1; const ORBIT_D = 12;
(window as unknown as { __bubbleMoveMode: () => number }).__bubbleMoveMode = () => MOVE_MODE;
let CAM: THREE.Camera | null = null;   // Home tries its landing pose on the real camera before it glides
/** (pinch zoom as smooth as a Mac trackpad's). Chrome hands a Mac pinch of scale s
 *  to the page as ctrl+wheel events whose deltaY sums to -100·ln s. Each event moves the user along the ray under the cursor so that the user's distance to the
 *  surface there (a thing as drawn, the floor, the cloud wall) becomes exp(deltaY/100) of what it was: a 2x pinch makes what is under the user's fingers 2x
 *  bigger, near or far; the result does not depend on how Chrome chunks the stream; the point under the cursor stays under it. The move stops short
 *  of where keep would push the user (a thing's keep-out, floor, roof, walk limit), so a pinch against a limit stops the user and never slides the user sideways.
 *  ?zoom=line keeps the old pinch (0.18 units per deltaY, at most 8% of the bubble per event) for a side-by-side. */
const ZOOM_LINE = q.get("zoom") === "line";
const PINCH_DY_MAX = 60;   // one event's |deltaY| at most (1.8x): a ctrl + mouse-wheel notch (100) stays one step; a slow frame's coalesced pinch passes whole
const OUT_K = 1.25;        // zooming out of a thing past this many times where the user landed is Back
let OUT_HOLD = -Infinity, OUT_PINCH = true;   // ZOOMOUT z3: when a pinch-out or a scroll back last stepped back from a thing (or was absorbed after it), by the event's own time, and which of the two it was
let OUT_GLIDE: typeof GLIDE = null;   // the glide that step back started: only while that one runs is the rest absorbed whatever the frames do, never in a later click-in glide
/** the way straight back out of the thing the user is in: the direction, how far off the user is and how far off the user landed (the last glide's landing: a click-in, a re-fit, notes gathered
 *  beside it). A tile goes by its paper (NEAR) while the user stands before it; else, and for a thing with no paper box (a model), by its middle, as it was at the landing when the thing
 *  itself is gone. "far": the user faces it from past twice where the user landed (walked off with S), so zooming out is Back at once. Undefined when the user has turned or walked away from it */
function outOf(): { n: THREE.Vector3; at: number; land: number; far?: boolean } | undefined {
  const id = FOCUS.id; if (!id) return undefined;
  const nb = NEAR.get(id), L = LAND_POSE && LAND_ID === id && !GLIDE ? new THREE.Vector3(...LAND_POSE.pos) : null;
  if (nb) { const r = NAV.pos.clone().sub(nb.c), at = r.dot(nb.n), land = Math.max(nb.d + 1e-3, L ? L.clone().sub(nb.c).dot(nb.n) : 0);
    if (at > 0 && at <= 2 * land && Math.abs(r.dot(nb.ux)) < nb.hx + NEAR_M && Math.abs(r.dot(nb.uy)) < nb.hy + NEAR_M) return { n: nb.n, at, land }; }
  if (!L) return GLIDE ? undefined : { n: new THREE.Vector3(0, 0, 1), at: 1, land: 1, far: true };   // the user stopped the glide to it on its way (a stop of the path): the user never landed, so it is Back to where the user left
  const c = SPHERES.find((x) => x.id === id)?.c ?? LAND_MID; if (!c) return undefined;
  const mid = new THREE.Vector3(...c), r = NAV.pos.clone().sub(mid), l = L.sub(mid), at = r.length(), land = l.length(); if (at < 1e-3) return undefined;
  const before = r.dot(l) > 0.5 * at * land, cp = Math.cos(NAV.pitch), n = r.divideScalar(at), faces = Math.sin(NAV.yaw) * cp * n.x - Math.sin(NAV.pitch) * n.y + Math.cos(NAV.yaw) * cp * n.z > 0.5;
  return at <= 2 * land ? (before || faces ? { n, at, land } : undefined) : faces ? { n, at, land, far: true } : undefined;
}
const SHELL_Y = 0.62;      // the cloud wall's squash (Shell's mesh scale)
/** How far along the unit ray d from p the user can go before keep would move the user: the floor and roof, the walk limit, the dome, a thing's keep-out. */
function stopDist(p: THREE.Vector3, d: THREE.Vector3, limits = true): number {   // limits false: only the things (the floor, roof and walk limit still slide the user as keep does)
  let t = Infinity;
  if (limits) {
    if (d.y < -1e-6) t = Math.min(t, (LOW - p.y) / d.y);
    if (d.y > 1e-6) t = Math.min(t, (HIGH - p.y) / d.y);
    const a = d.x * d.x + d.z * d.z, b = p.x * d.x + p.z * d.z, c = p.x * p.x + p.z * p.z - WALK * WALK;
    if (a > 1e-9) t = Math.min(t, (-b + Math.sqrt(Math.max(b * b - a * c, 0))) / a);
    const bd = p.dot(d), cd = p.lengthSq() - DOME * DOME; t = Math.min(t, -bd + Math.sqrt(Math.max(bd * bd - cd, 0)));
  }
  const near = FOCUS.id ? NEAR.get(FOCUS.id) : undefined;
  if (near) { // the tile the user is in keeps the user out of a box in front of its paper (outOfNear): the ray stops where it enters that box, so a pinch never slides the user
    const o = p.clone().sub(near.c), lo = [-(near.hx + NEAR_M), -(near.hy + NEAR_M), -NEAR_BACK], hi = [near.hx + NEAR_M, near.hy + NEAR_M, near.d];
    const os = [o.dot(near.ux), o.dot(near.uy), o.dot(near.n)], ds = [d.dot(near.ux), d.dot(near.uy), d.dot(near.n)];
    let t0 = -Infinity, t1 = Infinity;
    for (let i = 0; i < 3; i++) { if (Math.abs(ds[i]) < 1e-9) { if (os[i] < lo[i] || os[i] > hi[i]) { t0 = Infinity; break; } continue; }
      const a = (lo[i] - os[i]) / ds[i], b = (hi[i] - os[i]) / ds[i]; t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b)); }
    if (t0 <= t1 && t1 >= 0) t = Math.min(t, Math.max(t0, 0)); }
  for (const s of SPHERES) { if ((near && s.id === FOCUS.id) || (s.stage && FOCUS.id && s.id !== FOCUS.id)) continue;   // the box above stands for this thing's sphere
    t = Math.min(t, sphereHit(p, d, s.c, s.r + 1.2)); }
  return Math.max(t, 0);
}
const PULLCTX: PullCtx = { spheres: () => SPHERES, skip: (id) => id === FOCUS.id && NEAR.has(id), stopDist };   // pullback.ts decides where a stopped pull-back goes (tested without the page: pullback.test.ts)
const PICK = new THREE.Raycaster();
/** How far along the unit ray d from p the first thing the user sees is: a thing as drawn (its own meshes, not its soft shadow), else the floor, else the cloud wall. */
const stopThings = (p: THREE.Vector3, d: THREE.Vector3) => stopDist(p, d, false);
function surfaceDist(p: THREE.Vector3, d: THREE.Vector3, scene: THREE.Object3D): number {
  const shown = (o: THREE.Object3D | null) => { for (let x = o; x; x = x.parent) if (!x.visible) return false; return true; };
  const things: THREE.Object3D[] = []; scene.traverse((o) => { if (o.userData?.thing && !thingOf(o.parent)) things.push(o); });
  PICK.set(p, d); PICK.far = R * 2;
  const hit = PICK.intersectObjects(things, true).find((h) => (h.object as THREE.Mesh).isMesh && h.object.userData?.look !== "shadow" && shown(h.object));
  let t = hit ? hit.distance : Infinity;
  if (d.y < -1e-6) t = Math.min(t, -p.y / d.y);
  const ey = d.y / SHELL_Y, py = p.y / SHELL_Y, a = d.x * d.x + ey * ey + d.z * d.z, b = p.x * d.x + py * ey + p.z * d.z, c = p.x * p.x + py * py + p.z * p.z - R * R;
  return Math.min(t, (-b + Math.sqrt(Math.max(b * b - a * c, 0))) / a);
}
function Mover() {
  const { camera, gl, scene } = useThree();
  useEffect(() => { CAM = camera; }, [camera]);
  // the canvas buffer is cleared by a resize, and a tab shown again may have missed frames: draw once
  const size = useThree((st) => st.size), dpr = useThree((st) => st.viewport.dpr);
  useEffect(() => { wake(); }, [size.width, size.height, dpr]);
  useEffect(() => { const v = () => { if (!document.hidden) wake(); }; document.addEventListener("visibilitychange", v); return () => document.removeEventListener("visibilitychange", v); }, []);
  useEffect(() => {
    const el = gl.domElement; let drag: { x: number; y: number; pivot?: THREE.Vector3; off: number } | null = null;
    // F5 (the feel of Google Earth zooming, with the point of attraction movable too): in move 2 the point the user swings
    // around is the floor point under the user's pointer when the drag starts (as Google Earth turns round the ground the user grabs); the sky, a point too near
    // (under 3) or past the walk limit keeps the point 12 ahead. That point stays where it was on the user's screen through the swing (off: its bearing
    // from the user's view at the start, kept), so nothing jumps.
    const floorAt = (cx: number, cy: number): THREE.Vector3 | null => { const r = el.getBoundingClientRect(), v = new THREE.Vector3(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1, 0.5).unproject(camera).sub(camera.position).normalize();
      if (v.y > -0.02) return null; const t = -camera.position.y / v.y, p = camera.position.clone().addScaledVector(v, t), d = Math.hypot(p.x - NAV.pos.x, p.z - NAV.pos.z);
      return d >= 3 && Math.hypot(p.x, p.z) <= WALK ? p : null; };
    const bearing = (p: THREE.Vector3) => Math.atan2(-(p.x - NAV.pos.x), -(p.z - NAV.pos.z));
    const down = (e: PointerEvent) => { if (e.button !== 0) return; carryClear(); if (GLIDE?.path) GLIDE = null;   /* a press stops the path's glide */ const ground = MOVE_MODE === 2 ? floorAt(e.clientX, e.clientY) : null;
      const pivot = ground ? new THREE.Vector3(ground.x, NAV.pos.y, ground.z) : new THREE.Vector3(NAV.pos.x - Math.sin(NAV.yaw) * ORBIT_D, NAV.pos.y, NAV.pos.z - Math.cos(NAV.yaw) * ORBIT_D);
      drag = { x: e.clientX, y: e.clientY, pivot, off: bearing(pivot) - NAV.yaw }; };
    const move = (e: PointerEvent) => {
      if (!drag || NAV.locked) { if (drag) drag = { ...drag, x: e.clientX, y: e.clientY }; return; }
      if (Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > 0) moved();
      const turn = (e.clientX - drag.x) * 0.0042;                  // 600 px ≈ 144°: a full turn is one long drag
      if (MOVE_MODE === 2 && drag.pivot) { const p = drag.pivot, dx = NAV.pos.x - p.x, dz = NAV.pos.z - p.z, c = Math.cos(turn), sn = Math.sin(turn);   // mode 2: swing around the point ahead, still facing it
        NAV.pos.x = p.x + dx * c + dz * sn; NAV.pos.z = p.z - dx * sn + dz * c; keep(NAV.pos);
        let d = bearing(p) - drag.off - NAV.yaw; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; NAV.yaw += d; }   // the guard may push the user off a thing: the user still faces the point
      else NAV.yaw += turn;
      NAV.pitch = THREE.MathUtils.clamp(NAV.pitch + (e.clientY - drag.y) * 0.0035, -Math.PI / 3, Math.PI / 3);
      drag = { ...drag, x: e.clientX, y: e.clientY }; wake();
    };
    const up = () => { drag = null; };
    const fwd = new THREE.Vector3(), side = new THREE.Vector3(), ray = new THREE.Vector3();
    const wheel = (e: WheelEvent) => {
      e.preventDefault(); if (document.querySelector(".reader") || NAV.locked) { carryClear(); return; } moved();
      const px = e.deltaMode === 1 ? 16 : 1, dx = e.deltaX * px, dy = e.deltaY * px;
      if (e.ctrlKey !== OUT_PINCH || dy < 0 || (Math.abs(dx) > dy && Math.abs(dx) >= 4) || (GLIDE && GLIDE !== OUT_GLIDE)) OUT_HOLD = -Infinity;   // the other gesture, going in, a walk sideways or a new glide (the user clicked a thing) ends the absorb window, so a deliberate new move is never eaten
      if (OUT_HOLD > 0 && ((GLIDE && GLIDE === OUT_GLIDE) || e.timeStamp - OUT_HOLD < 250)) { OUT_HOLD = e.timeStamp; return; }   // ZOOMOUT z3: the rest of a zoom out that already stepped back (a scroll's momentum too) is absorbed, so the user never flies on from there; while the way back still glides too, so a slow frame opens no gap
      /** One step straight back out of the thing the user is in, or, past OUT_K times where the user landed or with something right behind the user, Back to the view the user came from. */
      const stepOut = (o: NonNullable<ReturnType<typeof outOf>>, k: number) => {
        const want = Math.max(o.at, 0.1) * (k - 1), room = Math.max(stopDist(NAV.pos, o.n) - 0.02, 0);
        if ((o.far || o.at * k > o.land * OUT_K || room < want * 0.5) && STACK.length) { carryClear(); if (drawingOn()) return;   // with Drawing on the user stays in the thing, as Esc leaves the user there
          OUT_HOLD = e.timeStamp; OUT_PINCH = e.ctrlKey; back(e.timeStamp); OUT_GLIDE = GLIDE; return; }
        NAV.pos.addScaledVector(o.n, Math.min(want, room)); keep(NAV.pos); wake(); };
      const clamp = (v: number) => THREE.MathUtils.clamp(v, -STEP_MAX, STEP_MAX);
      if (e.ctrlKey) { carryClear(); // pinch: toward the point under the cursor (a pinch drops a walk still carrying)
        const r = el.getBoundingClientRect();
        if (!ZOOM_LINE) { camera.position.copy(NAV.pos); camera.rotation.set(NAV.pitch, NAV.yaw, 0, "YXZ"); camera.updateMatrixWorld(); }   // several events can come between two frames: aim from where the user is now
        ray.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1, 0.5).unproject(camera).sub(camera.position).normalize();
        const near = dy > 0 ? outOf() : undefined;
        if (ZOOM_LINE) NAV.pos.addScaledVector(ray, clamp(-dy * 0.18));
        else if (dy > 0 && !near && GLIDE && FOCUS.id) return;   // still gliding into a thing: the glide sets where the user is, a step back here would only show as a jump
        else if (near) { stepOut(near, Math.exp(Math.min(dy, PINCH_DY_MAX) / 100)); return; }   // ZOOMOUT z1: out from a thing is straight back from it, by its distance, never by the wall's
        else { const k = Math.exp(THREE.MathUtils.clamp(dy, -PINCH_DY_MAX, PINCH_DY_MAX) / 100), D = surfaceDist(NAV.pos, ray, scene);
          if (k < 1) NAV.pos.addScaledVector(ray, Math.min(D * (1 - k), Math.max(stopDist(NAV.pos, ray) - 0.02, 0)));
          else { const back = ray.clone().negate(), want = D * (k - 1), { go, byNote } = pullStop(NAV.pos, back, want, PULLCTX); NAV.pos.addScaledVector(back, go);   // byNote: a thing's keep-out, not a wall, is what cuts the pull-back short
            // at the roof or the floor the rest of the pull-back slides along it: the reversed ray's level part only (never sideways on the user's screen), to keep's limits
            const flat = new THREE.Vector3(back.x, 0, back.z), fl = flat.length(), atPlane = (back.y > 0 && NAV.pos.y >= HIGH - 0.05) || (back.y < 0 && NAV.pos.y <= LOW + 0.05);
            if (want - go > 1e-4 && atPlane && fl > 1e-3) { flat.divideScalar(fl); NAV.pos.addScaledVector(flat, Math.min((want - go) * fl, Math.max(stopDist(NAV.pos, flat) - 0.02, 0))); }
            else if (want - go > 1e-4 && byNote) slideOff(NAV.pos, back, want - go, PULLCTX); } }   // a thing's keep-out right behind the user: the rest of the pull-back slides round it
      } else { // two fingers: walk along the floor where the user looks (up/down = forward/back, sideways = step aside)
        fly(fwd, NAV.pitch); side.set(Math.cos(NAV.yaw), 0, -Math.sin(NAV.yaw));
        // a scroll back out of the thing the user is in and faces is a zoom out too (it used to walk the user to the far wall, still "in" the thing), by its distance: at 9 units off as fast as the walk, nearer slower
        const near = dy > Math.abs(dx) && !GLIDE && STACK.length ? outOf() : undefined;   // mostly sideways is a walk, drift and all
        if (near && (near.far || -fwd.dot(near.n) > 0.5)) { stepOut(near, 1 + dy / 300); return; }
        // each step goes only as far as stopDist allows, so a walk at a note stops short of it and stays stopped (keep alone slid the user up and over it)
        // up to STEP_MAX per frame on each axis now, the rest carried into the next frames (CARRY_*), never dropped
        CARRY_F.push(NAV.pos, fwd.multiplyScalar(-dy * 0.03), stopThings); CARRY_S.push(NAV.pos, side.multiplyScalar(dx * 0.03), stopThings);
      }
      keep(NAV.pos); wake();
    };
    const key = (e: KeyboardEvent, on: boolean) => {
      const k = e.key.toLowerCase(); if (!on) NAV.keys.delete(k); else carryClear();   // a key that went down here and came up in an input never stays held
      if (document.querySelector(".reader") || (e.target as HTMLElement)?.closest?.("input,textarea,select,[contenteditable]") || document.body.classList.contains("writing")) return;   // any field the user types in (Backspace in a textarea must never step rooms back)
      if (on && (k === "h" || e.key === "Home")) { home(); return; }
      if (on && (e.key === "1" || e.key === "2")) { MOVE_MODE = e.key === "2" ? 2 : 1; dispatchEvent(new Event("bubble:move-mode")); return; }   // the user's two ways of moving
      // with nothing in focus, Backspace steps back to the room the user came from (as browser Back does); with no such room it does nothing
      if (on && e.key === "Backspace" && !drawingOn() && !STACK.length && roomBehind()) { e.preventDefault(); history.back(); return; }
      if (on && (e.key === "Escape" || e.key === "Backspace") && !drawingOn()) { e.preventDefault(); back(e.timeStamp); return; }
      if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright", "q", "e", "r", "f"].includes(k)) { e.preventDefault(); if (on) { NAV.keys.add(k); wake(); } else NAV.keys.delete(k); }
    };
    const kd = (e: KeyboardEvent) => key(e, true), ku = (e: KeyboardEvent) => key(e, false), blur = () => NAV.keys.clear();
    el.addEventListener("pointerdown", down); addEventListener("pointermove", move); addEventListener("pointerup", up);
    // a pinch over a button, the crumbs or a line (not the canvas) zoomed the whole page 2x in Chrome (probe-zoom, Chrome's own pinch gesture);
    // outside the reader a pinch is the room's, never the page's. ?zoom=line keeps the old page zoom with the old pinch.
    const pagePinch = (e: WheelEvent) => { if (e.ctrlKey && !ZOOM_LINE && !(e.target as Element | null)?.closest?.(".reader")) e.preventDefault(); };
    el.addEventListener("wheel", wheel, { passive: false }); addEventListener("wheel", pagePinch, { passive: false }); addEventListener("keydown", kd); addEventListener("keyup", ku); addEventListener("blur", blur);
    return () => { el.removeEventListener("pointerdown", down); removeEventListener("pointermove", move); removeEventListener("pointerup", up); el.removeEventListener("wheel", wheel); removeEventListener("wheel", pagePinch); removeEventListener("keydown", kd); removeEventListener("keyup", ku); removeEventListener("blur", blur); };
  }, [camera, gl, scene]);
  const f = useMemo(() => new THREE.Vector3(), []), s = useMemo(() => new THREE.Vector3(), []), wv = useMemo(() => new THREE.Vector3(), []), veil = useRef<HTMLDivElement | null>(null), clear = useRef(0);
  useFrame((_, dt) => clockTick(dt), -1);   // first in every frame: the wake-aware dt (src/wake.ts)
  useFrame(() => {
    // a two-finger walk still carrying moves on here, at most STEP_MAX per frame per axis, through the same thing stop; frames keep coming until it is spent
    if (CARRY_F.queued || CARRY_S.queued) { if (document.querySelector(".reader") || NAV.locked || GLIDE) carryClear(); else { CARRY_F.frame(NAV.pos, stopThings); CARRY_S.frame(NAV.pos, stopThings); keep(NAV.pos); moved(); wake(); } }
    else { CARRY_F.budget = STEP_MAX; CARRY_S.budget = STEP_MAX; }
    const K = NAV.keys, sp = Math.min(frameDt(), 0.25) * 12;   // 0.25: walking keeps half its speed at 2 frames a second (was 0.05: ten times slower); a paused tab cannot jump the user, blur clears the keys
    if (K.size) { moved();
      fly(f, NAV.pitch); s.set(Math.cos(NAV.yaw), 0, -Math.sin(NAV.yaw));
      // held-key walking stops short of a note the same way (walkStep with stopDist)
      if (K.has("w") || K.has("arrowup")) walkStep(NAV.pos, wv.copy(f).multiplyScalar(sp), stopThings);
      if (K.has("s") || K.has("arrowdown")) walkStep(NAV.pos, wv.copy(f).multiplyScalar(-sp), stopThings);
      if (K.has("d") || K.has("arrowright")) walkStep(NAV.pos, wv.copy(s).multiplyScalar(sp), stopThings);
      if (K.has("a") || K.has("arrowleft")) walkStep(NAV.pos, wv.copy(s).multiplyScalar(-sp), stopThings);
      if (K.has("e")) NAV.yaw -= sp * 0.08; if (K.has("q")) NAV.yaw += sp * 0.08;
      if (K.has("r")) NAV.pos.y += sp * 0.6; if (K.has("f")) NAV.pos.y -= sp * 0.6;   // R rises, F sinks
      keep(NAV.pos); keepFrame();   // a held key walks on: the next frame
    }
    camera.position.copy(NAV.pos);
    camera.rotation.set(NAV.pitch, NAV.yaw, 0, "YXZ"); // no roll
    // in a topic's room no haze lies over the thing the user is in: the ends of its row stand near the walk limit, where the haze made a table's outer words pale. Eased, so it never pops on the way in or out
    { const want = ON_PATH && FOCUS.id ? 1 : 0, d = want - clear.current; if (d) { clear.current = !ON_PATH || Math.abs(d) < 0.01 ? want : clear.current + d * Math.min(1, frameDt() * 6); keepFrame(); } }
    const near = (1 - clear.current) * Math.max(THREE.MathUtils.smoothstep(Math.hypot(NAV.pos.x, NAV.pos.z) / WALK, 0.78, 1.0), THREE.MathUtils.smoothstep(NAV.pos.y / HIGH, 0.75, 1.0));
    if (!veil.current) veil.current = document.querySelector<HTMLDivElement>(".veil"); if (veil.current) veil.current.style.opacity = (near * 0.6).toFixed(3); document.body.classList.toggle("hazy", near * 0.6 >= 0.03);   // rest: the controls stand above the haze once it is there (style.css)
  });
  return null;
}

// ---------------------------------------------------------------- forward that follows the view: flat until the user looks clearly up or down
const DEAD = 15 * Math.PI / 180;
function fly(v: THREE.Vector3, pitch: number) {
  const p = Math.abs(pitch) < DEAD ? 0 : pitch - Math.sign(pitch) * DEAD;   // a dead zone, so walking with a slight downward look never sinks the user
  v.set(-Math.sin(NAV.yaw) * Math.cos(p), Math.sin(p), -Math.cos(NAV.yaw) * Math.cos(p));
}

// ---------------------------------------------------------------- go-in focus and an exact-pose back stack
type Pose = { pos: [number, number, number]; yaw: number; pitch: number };
type Entry = { pose: Pose; id: string | null; obj: THREE.Object3D | null };
const FOCUS: { id: string | null; obj: THREE.Object3D | null } = { id: null, obj: null };
const STACK: Entry[] = [];
let GLIDE: { from: Pose; to: Pose; t0: number; dur: number; home?: boolean; path?: boolean } | null = null;   // t0 = wall clock at the start: a glide lands in dur seconds at any frame rate
let SLOW = false, SLOW_FR = false, SLOW_DT = 0.016, LONG_AT = -1e9;   // body.slow while frames come slower than about 8 a second: no slide on the drawer then, so it is never seen half out
// at rest the 3D canvas draws no frames, so its frame time cannot tell a busy main thread; a main-thread task of 120 ms or more
// (the browser's own longtask report, no timer at rest) also means slow, for 1.5 s after the last one
const setSlow = () => { const v = SLOW_FR || performance.now() - LONG_AT < 1500; if (v !== SLOW) { SLOW = v; document.body.classList.toggle("slow", v); } };
addTail(() => { SLOW_FR = false; SLOW_DT = 1 / 60; setSlow(); });   // the loop stopped: frame time no longer speaks, only long tasks do
try { new PerformanceObserver((l) => { if (l.getEntries().some((e) => e.duration >= 120 && !WARM_SPANS.some(([a, b]) => e.startTime < b + 20 && e.startTime + e.duration > a - 20))) { LONG_AT = performance.now(); setSlow(); setTimeout(setSlow, 1600); } }).observe({ type: "longtask" }); } catch { /* no longtask support: frames only */ }
const WARMED = new WeakSet<THREE.Material>(), WARM_SPANS: [number, number][] = [];   // materials whose transparent shader variant is already linked; the time spans of those compiles
const poseNow = (): Pose => ({ pos: NAV.pos.toArray() as [number, number, number], yaw: NAV.yaw, pitch: NAV.pitch });
const drawingOn = () => document.querySelector(".bubble-draw")?.textContent === "Drawing: on";
let LANDED_AT = 0;   // wall clock of the frame the last glide landed in
let LAND_ID: string | null = null, LAND_MID: [number, number, number] | null = null;   // what the user was in when that glide landed, and its middle then
let LAND_POSE: Pose | null = null;   // the pose the last glide landed on: a re-fit for a line acts only while the user is still there (the user has not moved since)
let LANDED_FRAME_TS = 0;   // the rAF time of the frame the last glide landed in (every callback of that frame sees the same value), for the probe
let FRAME_TS = 0; addEffect((t: number) => { FRAME_TS = t; return false; });   // r3f hands the loop's rAF time to each frame's effects before the frame draws
let LANDED_DUE = 0;   // when the last glide was timed to land (its t0 + dur), for the probe's timing row: a slow frame on a loaded box lands it later
let GO_TRACE: { focusMs: number; poseMs: number; lagMs: number } | null = null;   // the last click-in: ms drawing the focus state, ms in poseFor, ms the glide is due past the click plus 0.7 s (probe)
// `began` = when the click began: drawing the focused tile and sizing the pose (focusNow, poseFor) cost 250-400 ms on a busy machine. The glide starts NOW (a back-dated start put the first drawn frame 36-57% down the path: a jump) and runs the time that is left of `dur`, at least 0.3 s, so it still lands `dur` after the click
const glideTo = (to: Pose, dur = 0.7, began?: unknown, path = false) => { carryClear(); const t0 = performance.now(), left = glideLeft(dur, began, t0); GLIDE = { from: poseNow(), to, t0, dur: left, path }; wake(); };
// `began` = the triggering event's timeStamp (the Esc/Backspace keydown), so the glide is due 700 ms after the key, not after this handler ran (a clock read in the handler is due Esc + 700 + eps)
function back(began?: unknown) {
  began = cleanBegan(began);   // window.__bubbleNav.back is exposed raw: a non-finite began is "no start" (a NaN glide never lands)
  if (document.querySelector(".reader")) return;
  const e = STACK.pop(); if (!e) return;
  FOCUS.id = e.id; FOCUS.obj = e.obj; GATHERED = brightWith(e.obj); glideTo(e.pose, 0.7, began); bump();
}
// Home: Home is the start seat, one fixed place; it glides there like every other move, never a cut, in about
// the time Enter-goes-there takes (bubbleai GLIDE_S 1.4 s), turning the shorter way; a second press while that glide runs changes nothing. On arrival
// "bubble:home-landed" (bubblemake says how many of the user's things are outside the view and which way).
const HOME_S = 1.4;
// R20: when Home lands no thing is cut by the view's edge if a turn of at most 6° from the seat avoids it: each thing ends
// whole or fully outside. The page's own measure (__bubbleThingsProbe: seen and not whole = cut) is read with the camera set to each candidate for
// an instant, then put back; the smallest turn wins (0.5° steps, left then right), else the seat itself.
function homeYaw(yaw: number): number {
  const probe = (window as unknown as { __bubbleThingsProbe?: () => { things: { seen?: boolean; whole?: boolean }[] } }).__bubbleThingsProbe, c = CAM;
  if (!probe || !c) return yaw;
  const keepP = c.position.clone(), keepR = c.rotation.clone();
  const cuts = (y: number) => { c.position.set(0, EYE, 0); c.rotation.set(-0.12, y, 0, "YXZ"); c.updateMatrixWorld(); return probe().things.filter((t) => t.seen && !t.whole).length; };
  try { if (!cuts(yaw)) return yaw;
    for (let d = 0.5; d <= 6.001; d += 0.5) for (const sgn of [-1, 1]) { const y = yaw + (sgn * d * Math.PI) / 180; if (!cuts(y)) return y; }
    return yaw;
  } finally { c.position.copy(keepP); c.rotation.copy(keepR); c.updateMatrixWorld(); }
}
function home() { carryClear(); STACK.length = 0; FOCUS.id = null; FOCUS.obj = null;
  if (!GLIDE?.home) { const y0 = Number(q.get("yaw") ?? 0) * Math.PI / 180; let yaw = y0; while (yaw - NAV.yaw > Math.PI) yaw -= 2 * Math.PI; while (yaw - NAV.yaw < -Math.PI) yaw += 2 * Math.PI;
    GLIDE = { from: poseNow(), to: { pos: [0, EYE, 0], yaw: homeYaw(yaw), pitch: -0.12 }, t0: performance.now(), dur: HOME_S, home: true }; }
  MOVED = false; dispatchEvent(new Event("bubble:home")); bump(); wake(); }
/** the view the user first stands in is the view Home lands on. Once the room's things are drawn, a view still exactly
 *  on the seat (nothing of the user's touched, nothing in focus or gliding) takes Home's small turn (homeYaw, at most 6 degrees) when that leaves no thing cut by a
 *  window edge; a resize while it stands on that turned view measures again. Set like a pose set by code (SET_MOVE: no motion cue). A thing landing later
 *  (a made thing's chip) never turns the view: only a room's first things and a resize run it. */
let SETTLED_YAW: number | null = null;
function settleSeat(): boolean {
  if (FOCUS.id || GLIDE || MOVED || !CAM) return false;
  const y0 = Number(q.get("yaw") ?? 0) * Math.PI / 180;
  if (!onSeatView({ x: NAV.pos.x, y: NAV.pos.y, z: NAV.pos.z, yaw: NAV.yaw, pitch: NAV.pitch }, { y: EYE, yaw: y0, pitch: -0.12 }, SETTLED_YAW)) return false;
  const y = homeYaw(y0); if (y === NAV.yaw) return false;
  SET_MOVE = true; NAV.yaw = y; SETTLED_YAW = y; syncCam(); wake(); return true;
}
function syncCam() { if (CAM) { CAM.position.copy(NAV.pos); CAM.rotation.set(NAV.pitch, NAV.yaw, 0, "YXZ"); CAM.updateMatrixWorld(); } }
/** a room change (a gate's #room= link, Back, any hash change). Going in, the user lands at the new room's seat with nothing in focus;
 *  the room the user left keeps the user's exact view on ROOM_BACK, so Back (the hash returning to that room) puts the user back exactly there. The in-room
 *  focus stack belongs to one room and is cleared. A pose set by code, as __bubbleNav.set does (SET_MOVE), so no motion cue is raised. */
const ROOM_BACK: { key: string; pose: Pose }[] = [];
/** is the history entry behind this one a room of this same page? Then Backspace may step back to it as browser Back does, and never
 *  off the page. Read from the browser's own history list (Navigation API); without it, from ROOM_BACK (which pops when the user walks back into the room
 *  the user just left, so it can say no where history has a room: Backspace then does nothing, never too much). */
function roomBehind(): boolean {
  const nav = (window as unknown as { navigation?: { currentEntry?: { index: number }; entries: () => { url: string | null }[] } }).navigation;
  if (!nav?.currentEntry) return ROOM_BACK.length > 0;
  const prev = nav.entries()[nav.currentEntry.index - 1];
  if (!prev?.url) return false;
  const u = new URL(prev.url);
  return u.origin === location.origin && u.pathname === location.pathname && u.search === location.search && u.hash.startsWith("#room=");
}
function roomChanged(from: string, to: string) {
  const prev = ROOM_BACK[ROOM_BACK.length - 1];
  const pose = prev && prev.key === to ? ROOM_BACK.pop()!.pose : (ROOM_BACK.push({ key: from, pose: poseNow() }), null);
  carryClear(); STACK.length = 0; FOCUS.id = null; FOCUS.obj = null; GLIDE = null; SET_MOVE = true; NEAR.clear();
  if (pose) { NAV.pos.fromArray(pose.pos); NAV.yaw = pose.yaw; NAV.pitch = pose.pitch; } else seat();
  bump(); wake();
}
/** the AI page part reads the user's pose and focus, and glides through set frame by frame (it stops on any input of the user's). */
(window as unknown as { __bubbleNav: object }).__bubbleNav = { pose: poseNow, spheres: () => SPHERES.map((s) => ({ id: s.id, c: [...s.c], r: s.r })), set: (p: Pose) => { carryClear(); GLIDE = null; SET_MOVE = true; NAV.pos.fromArray(p.pos); keep(NAV.pos); NAV.yaw = p.yaw; NAV.pitch = p.pitch; wake(); }, focus: () => FOCUS.id, locked: () => NAV.locked, gliding: () => !!GLIDE, back,
  toStop: (id: string) => GO_IN(id, undefined, true, true), landed: () => LAND_POSE, halt: () => { carryClear(); GLIDE = null; } };   // the AI takes the user to a stop as the user's own Next does (the view it glides to, or null); landed: the view the last glide ended on, that very object; halt: the glide ends where the user is   // back: row 14 P3, I on the thing the user is in
/** A note card carries a canvas texture with its words; a model has nothing to read. */
const isNote = (o: THREE.Object3D | null) => { let yes = false; o?.traverse((x) => { const m = (x as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined; if (m && !Array.isArray(m) && (m.map as THREE.CanvasTexture | null)?.isCanvasTexture) yes = true; }); return yes; };
let bump = () => {};
const thingOf = (o: THREE.Object3D | null) => { for (let x = o; x; x = x.parent) if (x.userData?.thing) return x; return null; };

/** the notes the AI gathered beside the thing in focus (ids); drawn at full strength with it while the user is there. */
let GATHERED = new Set<string>();
/** What stays bright at a topic thing's stop beside itself: what is framed with it, and in a stage what it names besides. */
const brightWith = (o: THREE.Object3D | null) => new Set([...((o?.userData.partners as string[] | undefined) ?? []), ...((o?.userData.bright as string[] | undefined) ?? [])]);
/** the pose that frames several things whole, side by side (upper three quarters, as poseFor; wide enough across), facing them
 *  from where the user stands now. `whole`: their full height, for things that stand on no pole (a topic's source and row). */
function poseForGroup(objs: THREE.Object3D[], fovDeg: number, aspect: number, whole = false, front = false): Pose {   // front: from straight before the picture, not from where the user stands (a stage)
  const box = new THREE.Box3(); for (const o of objs) box.expandByObject(o);
  const c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3()), h = whole ? size.y : Math.max(size.y * 0.75, 1.5), cy = whole ? c.y - h * (front ? 0.08 : 0.05) : box.max.y - h / 2;
  const v = front ? new THREE.Vector2(0, 1) : new THREE.Vector2(NAV.pos.x - c.x, NAV.pos.z - c.z); if (v.lengthSq() < 1e-4) v.set(Math.sin(NAV.yaw), Math.cos(NAV.yaw)); v.normalize();
  const across = Math.abs(size.x * v.y) + Math.abs(size.z * v.x), depth = Math.abs(size.x * v.x) + Math.abs(size.z * v.y), t = Math.tan((fovDeg * Math.PI) / 360);
  const d = Math.max(h / (whole && !front ? 0.78 : 0.7) / 2 / t, across / 0.86 / 2 / (t * aspect)) + depth / 2;
  const p = new THREE.Vector3(c.x + v.x * d, cy, c.z + v.y * d); keep(p);
  let yaw = Math.atan2(-(c.x - p.x), -(c.z - p.z)); while (yaw - NAV.yaw > Math.PI) yaw -= 2 * Math.PI; while (yaw - NAV.yaw < -Math.PI) yaw += 2 * Math.PI;
  const pitch = THREE.MathUtils.clamp(Math.atan2(cy - p.y, Math.hypot(c.x - p.x, c.z - p.z)), -Math.PI / 3, Math.PI / 3);
  return { pos: p.toArray() as [number, number, number], yaw, pitch };
}
// A tile the user
// goes into takes as much of the window as it can while staying whole and clear of the buttons and any standing line: the largest box of the
// tile's own shape (its paper slabs, a drawing beside it included) that keeps 14 px from the window edge and from every lid (fillLids), shrinking in steps to 4 px and 2 px only when the 0.80 floor needs it (fillBox), placed
// nearest the window's centre. Tiles always
// face the view plane (turnFaces), so a level view at distance D shows the tile at its world size / D. A model keeps poseFor's framing.
/** Every box on screen a tile the user goes into must stay clear of: the buttons (Home, ‹ Back, a chip, Draw), the caption, a standing line, the
 *  the `where you are` words; ‹ Back is not drawn yet when the user goes in, so its place beside Home is held; a made thing's made line holds the top. */
// the seat chip (shows when the user is off the seat, also inside a thing) is not a lid: it comes 80 ms after landing, and counting it re-fit the go-in twice (second move)
const PATHBAR_MAX = 180, PATH_AIR = 10;
function fillLids(made: boolean): number[][] {
  const out: number[][] = [], path = !!document.querySelector(".pathbar");
  // in a topic's room the whole top line is kept clear, Find a room, Remove and Make with it (Remove comes only once the user is there, on the same line)
  if (path) out.push([0, 0, innerWidth, Math.max(52, ...[...document.querySelectorAll(TOP_CONTROLS)].map((e) => e.getBoundingClientRect()).filter((r) => r.top < 60 && r.height < 60).map((r) => r.bottom)) + PATH_AIR]);
  for (const e of document.querySelectorAll<HTMLElement>(".homebtn:not(.seatchip):not(.bubble-slice *), .bubble-draw, .crumbs b, .caption, .make-line, .made-line, .bubble-ai-say, .pathbar")) {
    if (path && e.matches(".slice-lid")) continue;   // an unseen stand-in for where Slice once stood; the top line above holds the real one, and this pushed a table off the left edge at 1368
    const cs = getComputedStyle(e); if (cs.display === "none" || !e.textContent || (!e.matches(".caption, .homebtn, .bubble-draw, .crumbs b") && Number(cs.opacity) < 0.05) || (path && e.matches(".caption") && Number(cs.opacity) < 0.05)) continue;
    const q = e.getBoundingClientRect(); if (q.width < 1 || q.height < 1) continue;
    out.push([q.left, e.matches(".pathbar") ? Math.min(q.top, q.bottom - PATHBAR_MAX) - PATH_AIR : q.top, q.right, q.bottom]);   // the path bar is one row taller at a table, once the user is there: its tallest form is kept clear from the start, so the glide is one move
    if (e.matches(".homebtn:not(.bubble-ai-chip):not(.seatchip)") && q.left < 60 && !document.querySelector('.homebtn[title^="Back to where you were"]')) out.push([q.left + 90, q.top, q.left + 200, q.bottom]);
  }
  if (made) out.push([innerWidth * 0.15, 0, innerWidth * 0.85, 50]);
  return out;
}
/** The largest box of the tile's shape that fits the window and clears every lid: aidoor/bubblegeom.ts fillBox (its margins give way before the 0.80 floor,
 *  because a standing make line takes the bottom of the window and the old fixed 14 px at the edge and 14 px from the line cost the fill its last 1-2%). */
function fillBox(aspect: number, lids: number[][]): { h: number; cx: number; cy: number } | null { return fillBoxGeom(innerWidth, innerHeight, aspect, lids); }
const FILLWHY = (w: string): null => { (window as unknown as { __fillWhy?: string }).__fillWhy = w; return null; };   // probe aid: why the fill gave way to poseFor's framing
/** A tile's paper (its 0.03-deep boxes) in its face's own frame: the face, the local box, or a reason it has none. */
function paperOf(obj: THREE.Object3D): { fg: THREE.Object3D; lb: THREE.Box3 } | string {
  let face: THREE.Object3D | null = null; obj.traverse((o) => { if (!face && o.userData?.pivot !== undefined) face = o; }); if (!face) return "no face";
  const fg = face as THREE.Object3D; fg.updateWorldMatrix(true, true); const inv = fg.matrixWorld.clone().invert(), lb = new THREE.Box3(), mb = new THREE.Box3();
  fg.traverse((o) => { const m = o as THREE.Mesh, g = m.geometry as THREE.BoxGeometry | undefined; if (!m.isMesh || g?.type !== "BoxGeometry" || g.parameters.depth !== 0.03) return;
    if (!g.boundingBox) g.computeBoundingBox(); lb.union(mb.copy(g.boundingBox!).applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld))); });
  return lb.isEmpty() ? "no paper" : { fg, lb };
}
/** The paper's box on screen now, px [left, top, right, bottom] (its eight corners projected), or null when any corner is behind the user. */
function paperRect(obj: THREE.Object3D, cam: THREE.Camera): number[] | null {
  const pp = paperOf(obj); if (typeof pp === "string") return null; const { fg, lb } = pp, v = new THREE.Vector3(), r = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < 8; i++) { v.set(i & 1 ? lb.max.x : lb.min.x, i & 2 ? lb.max.y : lb.min.y, i & 4 ? lb.max.z : lb.min.z); fg.localToWorld(v).project(cam); if (v.z >= 1) return null;
    const x = ((v.x + 1) / 2) * innerWidth, y = ((1 - v.y) / 2) * innerHeight; r[0] = Math.min(r[0], x); r[1] = Math.min(r[1], y); r[2] = Math.max(r[2], x); r[3] = Math.max(r[3], y); }
  return r;
}
const SETTLE_S = 0.35; let FITS = 0, FIT_LIDS: number[][] = [];   // FIT_LIDS: the lines the last fill was sized clear of   // a re-fit for a line that came after landing: a short settle, and how many there were (probe)
const PULL = 1.06, PULLS = 16;   // a fill pose inside a neighbour's sphere (or past a wall) steps back by 6% at a time, the box's centre held, at most 16 times (x2.5)
let FILL_LAST: { lids: number; D0: number; D: number; steps: number } | null = null;   // the last fill's distance before and after stepping back for neighbours, and its overlay boxes (probe)
function fillPose(obj: THREE.Object3D, fovDeg: number): Pose | null {
  (window as unknown as { __fillWhy?: string }).__fillWhy = "";
  const pp = paperOf(obj); if (typeof pp === "string") return FILLWHY(pp); const { fg, lb } = pp;
  const P = fg.localToWorld(lb.getCenter(new THREE.Vector3())), sz = lb.getSize(new THREE.Vector3()), W = innerWidth, H = innerHeight, asp = W / Math.max(H, 1), tn = Math.tan((fovDeg * Math.PI) / 360);
  const lids = fillLids(!!obj.userData?.made); FIT_LIDS = lids;
  const fb = fillBox(sz.x / sz.y, lids); if (!fb) return FILLWHY("no box fits " + (sz.x / sz.y).toFixed(2));
  const D0 = (sz.y * H) / (2 * fb.h * tn) + (ON_PATH ? sz.z / 2 : 0), xc = (2 * fb.cx) / W - 1, yc = 1 - (2 * fb.cy) / H;   // the box's centre in NDC; in a topic's room D0 is to the front sheet of its stack, which is drawn largest
  const v = new THREE.Vector2(NAV.pos.x - P.x, NAV.pos.z - P.z); if (v.lengthSq() < 1e-4) v.set(Math.sin(NAV.yaw), Math.cos(NAV.yaw)); v.normalize();
  const fwd = new THREE.Vector3(-v.x, 0, -v.y), right = new THREE.Vector3(v.y, 0, -v.x);   // the view's right at this yaw
  const at = (D: number) => { const p = P.clone().addScaledVector(fwd, -D).addScaledVector(right, -xc * D * tn * asp); p.y -= yc * D * tn; return p; };
  // the landing respects every neighbour's keep-out sphere, the walls, the floor and the dome (only this tile's own sphere is left out): where keep() would
  // move the pose, it steps back along the view, the box's centre held, so the tile lands smaller but still inside its box; never a pose keep() then moves
  const id: string | null = obj.userData?.thing ?? null; let D = D0, p = at(D), n = 0;
  for (;; n++, D *= PULL, p = at(D)) { const kept = p.clone(); keep(kept, id); if (kept.distanceToSquared(p) < 1e-8) break; if (n >= PULLS) return FILLWHY("keep moves it at every step to D " + D.toFixed(2)); }
  FILL_LAST = { lids: lids.length, D0: Math.round(D0 * 1000) / 1000, D: Math.round(D * 1000) / 1000, steps: n };
  if (n) FILLWHY(`stepped back ${n}x for a neighbour or wall (fill x${(1 / PULL ** n).toFixed(3)})`);
  if (id) { const e = fg.matrixWorld.elements, ux = new THREE.Vector3(e[0], e[1], e[2]), uy = new THREE.Vector3(e[4], e[5], e[6]), sx = ux.length(), sy = uy.length();
    ux.normalize(); uy.normalize(); const n = new THREE.Vector3().crossVectors(ux, uy).normalize(); if (n.dot(p.clone().sub(P)) < 0) n.negate();
    NEAR.set(id, { c: P, ux, uy, n, hx: (sz.x * sx) / 2, hy: (sz.y * sy) / 2, d: p.clone().sub(P).dot(n) - 1e-3 }); }
  let yaw = Math.atan2(v.x, v.y); while (yaw - NAV.yaw > Math.PI) yaw -= 2 * Math.PI; while (yaw - NAV.yaw < -Math.PI) yaw += 2 * Math.PI;
  return { pos: p.toArray() as [number, number, number], yaw, pitch: 0 };
}
// The tile the user goes into changes size once it is in focus (its focused face, the seat word boost). So it is drawn that way FIRST: focusNow has the
// things page draw the focus state, the focused face and the seat boost synchronously, and only then is the glide sized from the tile as it will land.
// One glide, no re-measure, no second move.
const focusNow = () => (window as unknown as { __bubbleFocusNow?: () => void }).__bubbleFocusNow?.();
/** The pose that puts the thing at about 70% of the view height, facing it from where the user stands now (a model; a tile when fill cannot). */
function poseFor(obj: THREE.Object3D, fovDeg: number): Pose {
  if (FILL_ON && obj.userData?.kind !== "model") { const f = fillPose(obj, fovDeg); if (f) return f; }
  // row 16: a thing Make drew (a diagram, a picture) has no pole to leave out: its box is everything it draws (its paper, the face
  // drawn beside it included) and it is framed whole like a model, so its foot stays clear of Home, ‹ Back and the Esc line
  let paper: THREE.Box3 | null = null;
  if (obj.userData?.made && obj.userData?.kind !== "model") { obj.updateWorldMatrix(true, true); const pb = new THREE.Box3();
    obj.traverse((o) => { const m = o as THREE.Mesh, g = m.geometry as THREE.BoxGeometry | undefined; if (m.isMesh && m.visible && g?.type === "BoxGeometry" && g.parameters.depth === 0.03) pb.expandByObject(m); });
    if (!pb.isEmpty()) paper = pb; }
  const box = paper ?? new THREE.Box3().setFromObject(obj), c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
  const whole = obj.userData?.kind === "model" || !!paper;                    // a model is framed whole with its base, clear of the bottom pill
  const top = box.max.y, h = whole ? size.y : Math.max(size.y * 0.75, 1.5);   // a card stands on a pole: frame its upper three quarters
  const down = (obj.userData?.down as number | undefined) ?? 0, broad = Math.max(size.x, size.z);   // a low model in a topic's room is seen from a little above (topicline.ts lookDown), its top face counted in its height on screen and given more of the window for it; 0 everywhere else
  const cy = whole ? c.y - h * 0.05 : top - h / 2, d = ((h * Math.cos(down) + broad * Math.sin(down)) / (whole ? 0.6 + 0.3 * Math.sin(down) : 0.7)) / 2 / Math.tan((fovDeg * Math.PI) / 360) + broad / 2;
  const v = new THREE.Vector2(NAV.pos.x - c.x, NAV.pos.z - c.z); if (v.lengthSq() < 1e-4) v.set(Math.sin(NAV.yaw), Math.cos(NAV.yaw)); v.normalize();
  const p = new THREE.Vector3(c.x + v.x * d * Math.cos(down), cy + d * Math.sin(down), c.z + v.y * d * Math.cos(down)); keep(p);
  let yaw = Math.atan2(-(c.x - p.x), -(c.z - p.z)); while (yaw - NAV.yaw > Math.PI) yaw -= 2 * Math.PI; while (yaw - NAV.yaw < -Math.PI) yaw += 2 * Math.PI;
  const pitch = THREE.MathUtils.clamp(Math.atan2(cy - p.y, Math.hypot(c.x - p.x, c.z - p.z)), -Math.PI / 3, Math.PI / 3);
  return { pos: p.toArray() as [number, number, number], yaw, pitch };
}

function Focus({ things, onFade, onMoved }: { things: React.RefObject<THREE.Group | null>; onFade: (focused: boolean) => void; onMoved: () => void }) {
  const { camera, gl, scene } = useThree();
  const [, setN] = useState(0);
  useEffect(() => { bump = () => { setN((n) => n + 1); onFade(!!FOCUS.id); wake(); dispatchEvent(new Event("bubble:focus")); }; return () => { bump = () => {}; }; }, [onFade]);
  // going in fades every other thing, which flips its material to transparent, and three then links a second shader program per material kind at that frame
  // (a 100-600 ms stall right after the click, past the glide's landing time). The transparent variants are linked once here, at rest, a moment after the room is up.
  // Every material not yet linked this way is, whenever a face arrives (the event is the things page's) and 2.5 s after mount; at idle, never during a glide; the long task it makes is not counted as a busy machine (WARM_SPANS).
  useEffect(() => { let t = 0; const warm = (force = false) => { t = 0; const wait = force ? 0 : prewarmWait({ now: performance.now(), lastMove: LAST_MOVE, focused: !!FOCUS.id, gliding: !!GLIDE }); if (wait) { t = window.setTimeout(warm, wait); return; }   // also not while the user walks, drags, pinches or wheels (the user's last move more than 300 ms old)
    const ms: THREE.Material[] = []; scene.traverseVisible((o) => { const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined; if (m) for (const x of Array.isArray(m) ? m : [m]) if (!x.transparent && !WARMED.has(x)) { WARMED.add(x); ms.push(x); } });
    if (!ms.length) return; const t0 = performance.now();
    for (const m of ms) { m.transparent = true; m.needsUpdate = true; } try { gl.compile(scene, camera); } finally { for (const m of ms) { m.transparent = false; m.needsUpdate = true; } WARM_SPANS.push([t0, performance.now()]); if (WARM_SPANS.length > 20) WARM_SPANS.shift(); } };
    const soon = (ms: number) => { if (t) window.clearTimeout(t); t = window.setTimeout(() => { const ric = (window as unknown as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => void }).requestIdleCallback; if (ric) ric(() => warm(), { timeout: 1500 }); else warm(); }, ms); };
    const onFace = () => soon(400); addEventListener("bubble:newface", onFace); soon(2500); (window as unknown as { __warmNow?: () => number }).__warmNow = () => { warm(true); return WARM_SPANS.length; };
    (window as unknown as { __bubbleScene?: () => unknown }).__bubbleScene = () => scene;   /* probe aid: the page's own scene, read-only, for the no-pedestal row */
    return () => { removeEventListener("bubble:newface", onFace); if (t) window.clearTimeout(t); delete (window as unknown as { __bubbleScene?: unknown }).__bubbleScene; }; }, [gl, scene, camera]);
  useEffect(() => {
    const el = gl.domElement, rc = new THREE.Raycaster(), ndc = new THREE.Vector2(), fov = () => (camera as THREE.PerspectiveCamera).fov;
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || drawingOn() || (window as unknown as { __bubbleLinking?: () => string | null }).__bubbleLinking?.()) { CLICK = null; return; }   // F5: while the user links, a click links and never goes in
      const r = el.getBoundingClientRect(); ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); rc.setFromCamera(ndc, camera);
      const hit = things.current ? rc.intersectObject(things.current, true)[0] : undefined;
      const wall = rc.intersectObjects(scene.children.filter((c) => c !== things.current), true)[0];
      const met = hit ? thingOf(hit.object) : null, obj = met && (!wall || hit!.distance <= wall.distance || met.userData.stage) ? met : null;   // a stage's picture hangs partly under the floor's plane, which hides nothing of it
      CLICK = { x: e.clientX, y: e.clientY, obj, was: !!obj && obj.userData.thing === FOCUS.id };
    };
    const up = (e: PointerEvent) => {
      const c = CLICK; if (!c || !c.obj || c.was || Math.hypot(e.clientX - c.x, e.clientY - c.y) >= 5 || drawingOn()) return;
      const T0 = e.timeStamp, H = performance.now();   // the pointerup's own time, not the handler's: the glide is due 700 ms after the click. H: when this handler began (the click-in cost is measured from it)
      STACK.push({ pose: poseNow(), id: FOCUS.id, obj: FOCUS.obj });
      FOCUS.id = c.obj.userData.thing; FOCUS.obj = c.obj; focusNow(); const T1 = performance.now(); const pz = framed(c.obj); const T2 = performance.now(); glideTo(pz, 0.7, T0); bump();
      GO_TRACE = { focusMs: T1 - H, poseMs: T2 - T1, lagMs: GLIDE!.t0 + GLIDE!.dur * 1000 - (H + 700) };   // lagMs: the glide's due against the handler's start + 700; <= 0 now (due runs from the click's timeStamp); a clock started after the focus state was drawn would read +focusMs
    };
    // a thing whose stop frames its line (userData.partners) is met with the things at the line's other end: they stay at full strength with it
    const framed = (obj: THREE.Object3D): Pose => { const ids = (obj.userData?.partners as string[] | undefined) ?? [], c = camera as THREE.PerspectiveCamera;
      const front = !!obj.userData?.stage; GATHERED = brightWith(obj); if (!ids.length && !front) return poseFor(obj, c.fov);
      const objs: THREE.Object3D[] = [obj]; things.current?.traverse((o) => { if (ids.includes(o.userData?.thing)) objs.push(o); });
      return poseForGroup(objs, c.fov, c.aspect, true, front); };
    GO_IN = (id: string, began?: number, path = false, again = false) => { const T0 = began ?? performance.now(); let obj: THREE.Object3D | null = null; things.current?.traverse((o) => { if (!obj && o.userData?.thing === id) obj = o; }); if (!obj || (FOCUS.id === id && !again)) return null;
      if (FOCUS.id !== id) STACK.push({ pose: poseNow(), id: FOCUS.id, obj: FOCUS.obj }); FOCUS.id = id; FOCUS.obj = obj; focusNow();
      // a stop of the path is met from the seat's side, whichever stop the user comes from, so it faces the user and nothing stands between; one slow glide
      const was = NAV.pos.clone(); if (path) NAV.pos.set(0, EYE, 0); let to: Pose; try { to = framed(obj); } finally { NAV.pos.copy(was); }
      glideTo(to, path ? HOME_S : 0.7, T0, path); bump(); return to; };
    // a drawing stood beside (or taken from) the thing in focus; frame the thing again so both stay whole
    const reframe = () => { if (FOCUS.obj) glideTo(framed(FOCUS.obj)); };
    // the AI gathered notes beside the thing in focus: they stay at full strength with it, and one glide frames them all whole
    const gathered = (e: Event) => { const ids = (e as CustomEvent<{ ids: string[] }>).detail?.ids ?? []; GATHERED = new Set(ids); if (!ids.length || !FOCUS.obj) return;
      const objs: THREE.Object3D[] = [FOCUS.obj]; things.current?.traverse((o) => { if (o.userData?.thing && ids.includes(o.userData.thing)) objs.push(o); });
      const c = camera as THREE.PerspectiveCamera; glideTo(poseForGroup(objs, c.fov, c.aspect)); };
    // fill: the lines are measured at the click. A line that appears or grows while the user is in a tile that fills the user's view (a make line, a kept ask,
    // the AI's line, a caption that wraps to two lines) is checked on the DOM change itself (no poll at rest): only a line that was not there
    // when the fill was sized (or grew past its box then) and now shares pixels with the paper re-fits, and only while the user still stands on the pose the user
    // landed on: once the user turns, wheels or walks, nothing moves the user back. The user settles in SETTLE_S; it never grows back when the line goes. Reserving the room up front was the other way: it costs the fill on every go-in for a
    // line that is mostly not there (a standing make line used to take 0.80 down to 0.79; fillBox now gives up margin first).
    let fitT = 0;
    const fitCheck = () => { fitT = 0; const o = FOCUS.obj, id = FOCUS.id; if (!FILL_ON || !o || !id || !NEAR.has(id) || o.userData?.kind === "model") return;
      if (GLIDE) { fitT = window.setTimeout(fitCheck, 120); return; }   // a line that came during the glide is checked once it lands
      const L = LAND_POSE; if (!L || Math.hypot(NAV.pos.x - L.pos[0], NAV.pos.y - L.pos[1], NAV.pos.z - L.pos[2]) > 1e-3 || Math.abs(NAV.yaw - L.yaw) > 1e-4 || Math.abs(NAV.pitch - L.pitch) > 1e-4) return;   // the user moved since landing
      const b = paperRect(o, camera); if (!b) return;
      const within = (l: number[], k: number[]) => l[0] >= k[0] - 1 && l[1] >= k[1] - 1 && l[2] <= k[2] + 1 && l[3] <= k[3] + 1;
      const fresh = fillLids(!!o.userData?.made).filter((l) => !FIT_LIDS.some((k) => within(l, k)));   // new since the fill was sized, or grown past its box
      if (!fresh.some((l) => l[0] < b[2] && l[2] > b[0] && l[1] < b[3] && l[3] > b[1])) return; const was = NEAR.get(id)!, p = fillPose(o, fov()); if (!p) { NEAR.set(id, was); return; }
      const now = NEAR.get(id)!; NEAR.set(id, { ...now, d: Math.min(now.d, was.d) });   // the nearer of the two stays allowed: a wheel during the settle never jumps
      FITS++; glideTo(p, SETTLE_S); };
    const soon = () => { if (!fitT && FOCUS.obj && FILL_ON) fitT = window.setTimeout(fitCheck, 40); };
    const mo = new MutationObserver(soon); mo.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class", "style"] });
    addEventListener("transitionend", soon, true);
    el.addEventListener("pointerdown", down, { capture: true }); addEventListener("pointerup", up); addEventListener("bubble:reframe", reframe); addEventListener("megatabs:table-sized", reframe); addEventListener("bubble:gathered", gathered);
    return () => { mo.disconnect(); clearTimeout(fitT); removeEventListener("transitionend", soon, true);
      el.removeEventListener("pointerdown", down, { capture: true }); removeEventListener("pointerup", up); removeEventListener("bubble:reframe", reframe); removeEventListener("megatabs:table-sized", reframe); removeEventListener("bubble:gathered", gathered); };
  }, [camera, gl, scene]);
  // no polls at rest. What used to run on timers (each thing's sphere and the shadow signature every 700 ms, the seat side every 150 ms)
  // runs on frames while something moves, and once more when the loop stops (r3f addTail), so its last state is never missed.
  // shadows are drawn again only when a thing appears, loads or moves
  const fade = useRef(1), still = useRef(false), sp = useMemo(() => new THREE.Sphere(), []);
  const scanAt = useRef({ sph: -1e9, seat: -1e9, sig: "" });
  const scan = (all: boolean) => {
    const now = performance.now(), at = scanAt.current;
    if (all || now - at.sph >= 700) { at.sph = now;
      const g = things.current; if (g) { const parts: string[] = []; let meshes = 0;
        g.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes++; if (o.userData?.thing) parts.push(o.userData.thing + ":" + o.position.x.toFixed(1) + "," + o.position.z.toFixed(1)); });
        const sig = parts.join("|") + "#" + meshes; if (sig !== at.sig) { at.sig = sig; onMoved(); }
        const out: typeof SPHERES = []; const box = new THREE.Box3(), one = new THREE.Box3(), sph = new THREE.Sphere();
        // a soft shadow (userData.look "shadow", the card's is a 1.9x plane) is a look, not the thing: it is left out of the keep-out sphere, as __bubbleDrawn leaves it out
        g.traverse((o) => { if (!o.userData?.thing) return; box.makeEmpty(); o.updateWorldMatrix(true, true);
          o.traverse((m) => { const geo = (m as THREE.Mesh).geometry as THREE.BufferGeometry | undefined; if (!geo || m.userData?.look === "shadow" || m.userData?.pending) return;   // a picture still loading is a place to click, not yet a thing others keep out of
            if (!geo.boundingBox) geo.computeBoundingBox(); if (geo.boundingBox) box.union(one.copy(geo.boundingBox).applyMatrix4(m.matrixWorld)); }); if (box.isEmpty()) return; box.getBoundingSphere(sph); out.push({ id: o.userData.thing, c: sph.center.toArray() as [number, number, number], r: Math.min(sph.radius, 6), ...(o.userData.stage ? { stage: true } : {}) }); });
        SPHERES = out; const ys = out.filter((s) => s.stage).map((s) => s.c[1]); LOW = Math.min(FLOOR_Y, ...ys.map((y) => y - 1.5)); HIGH = Math.max(TOP, ...ys.map((y) => y + 1.5)); } }
    if (all || now - at.seat >= 120) { at.seat = now;
      const seen = SPHERES.some((t) => { const v = sp.center.set(t.c[0], t.c[1], t.c[2]).project(camera); return inViewNdc(v.x, v.y, v.z, DRAWN.get(t.id) ?? 1); });   // and drawn at half strength or more (a card cut and faded at the edge reads as nothing; DRAWN is settled by the tail scan after the last fade pass)   //: the center must be on screen, not just the sphere grazing the frame
      const right = -NAV.pos.x * Math.cos(NAV.yaw) + NAV.pos.z * Math.sin(NAV.yaw) > 0;   // seat vector · the user's right vector
      SEAT_SIDE = seatSide({ x: NAV.pos.x, y: NAV.pos.y, z: NAV.pos.z, seatY: EYE, seen, glide: !!GLIDE, right });   // height off the seat counts
      dispatchEvent(new Event("bubble:ui"));   // the ring map and the seat chip read their state now
    }
  };
  const scanRef = useRef(scan); scanRef.current = scan;
  useEffect(() => { scanRef.current(true); return addTail(() => scanRef.current(true)); }, []);
  useFrame(() => {
    const dt = frameDt();   // a wake frame after a rest counts as 1/60 s: no snap, and no false slow (src/wake.ts)
    SLOW_DT += (Math.min(dt, 1) - SLOW_DT) * 0.25; SLOW_FR = SLOW_FR ? SLOW_DT > 0.07 : SLOW_DT > 0.12; setSlow();
    const gliding = !!GLIDE;
    if (GLIDE) {
      const t = Math.min((performance.now() - GLIDE.t0) / (GLIDE.dur * 1000), 1);
      const k = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2, a = GLIDE.from, b = GLIDE.to;
      if (t >= 1) { const wasHome = GLIDE.home; LAND_POSE = b; LAND_ID = FOCUS.id; LAND_MID = SPHERES.find((x) => x.id === LAND_ID)?.c ?? null; NAV.pos.fromArray(b.pos); NAV.yaw = b.yaw; NAV.pitch = b.pitch; LANDED_DUE = GLIDE.t0 + GLIDE.dur * 1000; GLIDE = null; LANDED_AT = performance.now(); LANDED_FRAME_TS = FRAME_TS; if (wasHome) setTimeout(() => dispatchEvent(new Event("bubble:home-landed")), 0); }   // land on the exact pose; the time is read by the probes
      else { NAV.pos.set(a.pos[0] + (b.pos[0] - a.pos[0]) * k, a.pos[1] + (b.pos[1] - a.pos[1]) * k, a.pos[2] + (b.pos[2] - a.pos[2]) * k); NAV.yaw = a.yaw + (b.yaw - a.yaw) * k; NAV.pitch = a.pitch + (b.pitch - a.pitch) * k; }
      camera.position.copy(NAV.pos); camera.rotation.set(NAV.pitch, NAV.yaw, 0, "YXZ");
      if (GLIDE) keepFrame();   // on its way: the next frame; the landing frame is the last one
    }
    // everything but the focused thing whitens into the cloud; it all comes back on Back
    const goal = FOCUS.id ? 0.08 : 1; fade.current += (goal - fade.current) * Math.min(1, dt * 6); if (Math.abs(goal - fade.current) < 0.002) fade.current = goal; else keepFrame();
    // away from the seat the fog's far end moves out (edgefade.fogFarK), eased; the seat view and the focus view keep the room's own fog
    { const fg = scene.fog as THREE.Fog | null; if (fg && "far" in fg) { const want = fogFar(Math.hypot(NAV.pos.x, NAV.pos.z), !!FOCUS.id), d = want - fg.far; if (Math.abs(d) > 1e-3) { fg.far = Math.abs(d) < 0.05 ? want : fg.far + d * Math.min(1, dt * 6); keepFrame(); } } }
    // the note the user was in stays at full strength while the rest comes back; it used to drop to the faded 8% the instant Esc cleared the focus and rise with the others
    if (FOCUS.id) { LEFT_ID = FOCUS.id; LEFT_WITH = FOCUS.obj?.userData?.stage ? GATHERED : null; } else if (fade.current === 1) LEFT_ID = null;
    if (NAV.pos.distanceToSquared(LASTPOS) > 1e-8) { WALK_AT = performance.now(); if (!gliding && !SET_MOVE) HIS_AT = WALK_AT; LASTPOS.copy(NAV.pos); } SET_MOVE = false;
    const mg = FLOOR_ON || performance.now() - HIS_AT < 350 ? 1 : 0;   /* the user's own movement only: a chip or AI glide shows no floor pattern */ MOTION += (mg - MOTION) * Math.min(1, dt * (mg ? 5 : 1.6)); if (!mg && MOTION < 0.003) MOTION = 0;
    if (MOTION !== mg || (mg && !FLOOR_ON)) keepFrame();   // the floor pattern fades in and out to its end, and the 350 ms after the user's last move are watched
    // the pattern is never drawn in the default room, whatever the visitor does (MOTION still drives the ring map below)
    LINES.value = FLOOR_ON ? fade.current * MOTION : 0;
    if (FLOOR_MESH) FLOOR_MESH.visible = FLOOR_ON;   // hidden unless ?floor=on
    scanRef.current(false);
    // quiet after Home ends the moment the pose leaves the landing (drag, turn, walk, wheel, a glide, going to a thing):
    // full strength in this same frame; while the user rests there, the quiet things ease to QUIET_K in about 250 ms
    const left = (p: Pose) => !!FOCUS.id || !!GLIDE || Math.abs(NAV.yaw - p.yaw) > 1e-5 || Math.abs(NAV.pitch - p.pitch) > 1e-5 || NAV.pos.distanceToSquared(new THREE.Vector3(...p.pos)) > 1e-8;
    if (HOME_REST && left(HOME_REST)) HOME_REST = null;   // the user no longer rests at the Home seat (a resize no longer re-settles anything)
    if (QUIET) {
      if (left(QUIET.pose)) { QUIET = null; QK = 1; }
      else { QK += (QUIET_K - QK) * Math.min(1, dt * 12); if (Math.abs(QK - QUIET_K) < 0.003) QK = QUIET_K; else keepFrame(); } }
    const g = things.current; if (!g) return;
    const qsig = QUIET ? QK : -1; if (qsig !== QSIG) { QSIG = qsig; still.current = false; }
    // a card cut by the screen edge eases out (see edgeStrengths); never for the thing the user is in, nor during a glide
    // the faces are turned for THIS frame's camera before the edge rule reads them. They are otherwise turned only in
    // scene.onBeforeRender, after this pass, so a pose set in one step (__bubbleNav.set, the AI's walk) read every face still turned for the old
    // pose; walked 35 degrees, a system's front then projected 3x wider than drawn, scored 0 and stayed faded (the room draws on demand: no next frame)
    camera.updateMatrixWorld(); turnFaces(camera); const EDGE = FOCUS.id || GLIDE ? new Map<string, number>() : edgeStrengths(camera, document.documentElement.clientWidth, document.documentElement.clientHeight, (id) => { const s = SPHERES.find((x) => x.id === id); return s ? { c: s.c, keepR: s.r + 1.2 } : undefined; }); let esig = 0; for (const [, v] of EDGE) esig = (esig * 131 + Math.round(v * 50) + 1) % 2147483629;   /* a hash, not a sum: two cards changing strength in opposite ways must not cancel out and skip the redraw */
    if (esig !== ESIG) { ESIG = esig; still.current = false; }
    if (fade.current === 1 && !FOCUS.id) { if (still.current) return; still.current = true; } else still.current = false;   // idle: no pass per frame
    let lo = 1, hi = 0; const drawn = new Map<string, number>();
    g.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined; if (!m) return;
      const th = thingOf(o), id = th?.userData.thing as string | undefined, mine = !!id && (FOCUS.id ? (id === FOCUS.id || GATHERED.has(id)) : id === LEFT_ID || !!LEFT_WITH?.has(id)), scene3 = o.userData.scenery as string[] | undefined, held = !!scene3?.includes(FOCUS.id ?? LEFT_ID ?? ""), tl = o.parent?.userData.lineFrame as string | undefined, f = mine || held || tl === "with" ? 1 : tl === "away" ? fade.current ** 3 : fade.current, qk = drawnK(QUIET && id && QUIET.ids.has(id) ? QK : 1, !mine && id ? EDGE.get(id) ?? 1 : 1);   // rest: the floor applies to the strength actually drawn, after quiet mode
      for (const mm of Array.isArray(m) ? m : [m]) {
        const u = mm.userData as { o0?: number; t0?: boolean; d0?: boolean }; if (u.o0 === undefined) { u.o0 = mm.opacity; u.t0 = mm.transparent; u.d0 = mm.depthWrite; }
        const want = f < 0.999 || qk < 0.999 ? true : !!u.t0; if (mm.transparent !== want) { mm.transparent = want; mm.needsUpdate = true; }
        const k = o.userData.sheet || scene3 || (mm as THREE.MeshBasicMaterial).map || th?.userData.kind === "model" ? f * f * f : f;   /* a model is dozens of overlapping translucent shells, so a linear 8% stacked into a smoky blob; it fades like a picture (cubed), to 0.001: so do the sheets of a topic's table, a pale box otherwise */ mm.opacity = u.o0 * k * qk; mm.depthWrite = k * qk < 0.5 ? false : !!u.d0;   // a mostly faded mesh keeps writing depth, and then hides the words of the thing in focus that are drawn behind it; faded past half it writes none
        if (!mine && !held) { lo = Math.min(lo, u.o0 * k); hi = Math.max(hi, u.o0 * k); }
        if (id && u.o0 > 0) drawn.set(id, Math.max(drawn.get(id) ?? 0, k * qk));
      }
    });
    DRAWN = drawn;
    FADE_SEEN = { lo: Math.round(lo * 1000) / 1000, hi: Math.round(hi * 1000) / 1000 };
  });
  useEffect(() => {
    (window as unknown as { __inFrame: () => object }).__inFrame = () => {   // how many ring points and things are inside the frame right now
      const v = new THREE.Vector3(), inside = (x: number, y: number, z: number) => { v.set(x, y, z).project(camera); return v.z < 1 && Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1; };
      let ring = 0; for (const rr of [RINGS.near.radius, RINGS.middle.radius, RINGS.far.radius]) for (let k = 0; k < 72; k++) { const a = (k / 72) * Math.PI * 2; if (inside(Math.sin(a) * rr, 0, Math.cos(a) * rr)) ring++; }
      return { ringPoints: ring, things: SPHERES.filter((t) => inside(...t.c)).map((t) => t.id) };
    };
    (window as unknown as { __fadeDepth: () => object }).__fadeDepth = () => {   // per thing kind, the meshes of the others that are faded past half and still write depth (0 expected in focus)
      const out: Record<string, { meshes: number; faded: number; writing: number }> = {};
      things.current?.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined; if (!m) return; const t = thingOf(o), id = t?.userData.thing as string | undefined; if (!t || !id || id === FOCUS.id || GATHERED.has(id)) return;
        for (const mm of Array.isArray(m) ? m : [m]) { const e = (out[String(t.userData.kind)] ??= { meshes: 0, faded: 0, writing: 0 }); e.meshes++; if (mm.opacity < 0.5) { e.faded++; if (mm.depthWrite) e.writing++; } } });
      return out;
    };
    (window as unknown as { __focus: () => object }).__focus = () => {
      const o = FOCUS.obj; let frac = 0;
      if (o) { const b = new THREE.Box3().setFromObject(o), ys: number[] = [];
        for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y + (b.max.y - b.min.y) * 0.25, b.max.y]) for (const z of [b.min.z, b.max.z]) ys.push(new THREE.Vector3(x, y, z).project(camera).y);
        frac = Math.round(((Math.max(...ys) - Math.min(...ys)) / 2) * 100) / 100; }
      return { id: FOCUS.id, stack: STACK.length, gliding: !!GLIDE, fits: FITS, landedAt: LANDED_AT, landedFrameTs: LANDED_FRAME_TS, landedDue: LANDED_DUE, goIn: GO_TRACE, fill: FILL_LAST, paperH: (() => { const o2 = FOCUS.obj; const b = o2 ? paperRect(o2, camera) : null; return b ? Math.round(((b[3] - b[1]) / Math.max(innerHeight, 1)) * 1000) / 1000 : 0; })(), paper: (() => { const o2 = FOCUS.obj; if (!o2) return null; const pp = paperOf(o2); if (typeof pp === "string") return pp; const sz = pp.lb.getSize(new THREE.Vector3()), e = pp.fg.matrixWorld.elements; return [sz.x, sz.y, new THREE.Vector3(e[0], e[1], e[2]).length()].map((v) => Math.round(v * 1000) / 1000); })(), others: FADE_SEEN, focusedHeightOfView: frac, pose: poseNow() };
    };
    // on a Home landing, the things the page's own measure finds not whole are kept as the quiet set with the landing pose
    const landed = () => {
      const probe = (window as unknown as { __bubbleThingsProbe?: () => { things: { id: string; owner?: string; whole?: boolean; free?: boolean }[] } }).__bubbleThingsProbe;
      if (!probe || FOCUS.id || GLIDE) return; camera.updateMatrixWorld();
      const ids = new Set<string>(); for (const t of probe().things) if (!(t.free ?? t.whole)) ids.add(t.owner ?? t.id);   // whole in the free view (Home button, standing line)
      HOME_REST = poseNow(); QUIET = ids.size ? { ids, pose: HOME_REST } : null; QK = 1; wake();
    };
    // D7 a: a resize while the user rests at the Home seat re-settles both for the new size, once the camera has taken it:
    // bubblemake recounts its "N more" line, then the quiet set is measured again with the line standing (as on a landing). Until then the old
    // quiet stays; away from the seat a resize changes nothing here (the user's drag, turn, walk or focus already ended the quiet).
    let resizeT = 0;
    const resized = () => { if (!HOME_REST) return; clearTimeout(resizeT);
      resizeT = window.setTimeout(() => { if (!HOME_REST || FOCUS.id || GLIDE) return; dispatchEvent(new Event("bubble:home-resettle")); setTimeout(landed, 0); }, 300); };
    (window as unknown as { __bubbleQuiet: () => object }).__bubbleQuiet = () => ({ on: !!QUIET, k: Math.round(QK * 1000) / 1000, quiet: QUIET ? [...QUIET.ids] : [], drawn: Object.fromEntries([...DRAWN].map(([k, v]) => [k, Math.round(v * 1000) / 1000])) });
    (window as unknown as { __bubbleFog: () => object }).__bubbleFog = () => { const f = scene.fog as THREE.Fog | null; return f ? { near: f.near, far: f.far, R } : null; };   // probe: the room's fog now
    const landedLater = () => setTimeout(landed, 0);   // after bubblemake has put its count line up (its box is part of the free view)
    addEventListener("bubble:home-landed", landedLater); addEventListener("resize", resized);
    return () => { clearTimeout(resizeT); removeEventListener("bubble:home-landed", landedLater); removeEventListener("resize", resized); };
  }, [camera]);
  return null;
}
let CLICK: { x: number; y: number; obj: THREE.Object3D | null; was: boolean } | null = null;
let GO_IN: (id: string, began?: number, path?: boolean, again?: boolean) => Pose | null = () => null;   // began = the triggering event's timeStamp; again: also to the thing the user is at (a glide there was halted, or the user turned away); returns where it glides
const focusedId = () => FOCUS.id, goPath = (id: string, began?: number) => GO_IN(id, began, true);
const awayFromStart = () => !atStart(GLIDE ? GLIDE.to : poseNow(), { y: EYE, yaw: (Number(q.get("yaw") ?? 0) * Math.PI) / 180, pitch: -0.12 });
let SEAT_SIDE: "left" | "right" | null = null;
/** When nothing is in view, a chip on the side where the seat lies; a click glides the user there (the user's click, never an automatic turn). */
function SeatChip() {
  const [side, setSide] = useState<typeof SEAT_SIDE>(null), [top, setTop] = useState<number | null>(null), chip = useRef<HTMLButtonElement>(null);
  useEffect(() => { const h = () => setSide(SEAT_SIDE); h(); addEventListener("bubble:ui", h); return () => removeEventListener("bubble:ui", h); }, []);   // on the scan, not a 150 ms poll
  // the way home is never hidden, so it moves instead: up or down its edge to the nearest place that shares no pixel with a word of the user's things (10 px clear); judged when the view settles
  useLayoutEffect(() => {
    const place = () => { const e = chip.current, words = (window as unknown as { __bubbleWords?: () => WBox[] }).__bubbleWords?.(); if (!e || !words) { setTop(null); return; }
      const q = e.getBoundingClientRect(), mid = innerHeight / 2, t = clearChipTop(mid - q.height / 2, q.height, q.left, q.width, words, innerHeight); setTop(Math.abs(t - (mid - q.height / 2)) < 1 ? null : t); };
    place(); addEventListener("ctl:settled", place); return () => removeEventListener("ctl:settled", place); }, [side]);
  if (!side) return null;
  const go = () => { STACK.length = 0; FOCUS.id = null; FOCUS.obj = null; const y0 = Number(q.get("yaw") ?? 0) * Math.PI / 180; let yaw = y0; while (yaw - NAV.yaw > Math.PI) yaw -= 2 * Math.PI; while (yaw - NAV.yaw < -Math.PI) yaw += 2 * Math.PI; glideTo({ pos: [0, EYE, 0], yaw, pitch: -0.12 }); bump(); };
  return <button ref={chip} className="homebtn seatchip" data-side={side} onClick={go} title="Back to where you started"
    style={{ top: top === null ? "50%" : top, bottom: "auto", transform: top === null ? "translateY(-50%)" : "none", ...(side === "left" ? { left: 18 } : { left: "auto", right: 18 }) }}>{side === "left" ? "‹ seat" : "seat ›"}</button>;
}

// ---------------------------------------------------------------- 2. never an empty screen: a soft beacon over the seat, seen from anywhere
function Beacon() {
  const mat = useMemo(() => new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: false, side: THREE.FrontSide,
    vertexShader: "varying float vY; void main(){ vY = position.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: "varying float vY; void main(){ float k = 1.0 - smoothstep(-9.0, 9.0, vY); gl_FragColor = vec4(0.80, 0.55, 0.30, 0.10 + 0.32 * k); }",
  }), []);
  return (
    <group position={[0, 0, 0]}>
      <mesh material={mat} position={[0, 9, 0]} renderOrder={2}><cylinderGeometry args={[0.28, 0.5, 18, 24, 1, true]} /></mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}><ringGeometry args={[1.0, 1.35, 48]} /><meshBasicMaterial color="#c9a27a" transparent opacity={0.55} fog={false} /></mesh>
    </group>
  );
}

// ---------------------------------------------------------------- 2. the ring map: where the user is, where the user looks, where things are; a dot goes in
function RingMap() {
  const [, tick] = useState(0);
  useEffect(() => { const h = () => tick((n) => n + 1); addEventListener("bubble:ui", h); return () => removeEventListener("bubble:ui", h); }, []);   // on the scan (frames + loop stop), not a 100 ms poll
  const S = 156, C = S / 2, k = (C - 8) / R, X = (x: number) => C + x * k, Y = (z: number) => C + z * k;
  const px = X(NAV.pos.x), py = Y(NAV.pos.z), fx = -Math.sin(NAV.yaw), fz = -Math.cos(NAV.yaw), half = 31 * Math.PI / 180, L = 26;
  const ray = (a: number) => { const c = Math.cos(a), s2 = Math.sin(a); return [px + (fx * c - fz * s2) * L, py + (fz * c + fx * s2) * L]; };
  const [l1, l2] = [ray(half), ray(-half)];
  // shown only while the user moves or when nothing is in view, never in focus; at rest and in focus exactly 0
  // a glide is not the user's movement, so the map shows for the user's own moves only and is gone within 1 s of a glide ending
  const show = !FOCUS.id && ((MOTION > 0.05 && performance.now() - HIS_AT < 2500) || !!SEAT_SIDE);
  (window as unknown as { __ringMap: () => object }).__ringMap = () => ({ you: [Math.round(px), Math.round(py)], dots: SPHERES.length, wedge: [l1.map(Math.round), l2.map(Math.round)] });
  return (
    <svg className="ringmap" width={S} height={S} viewBox={`0 0 ${S} ${S}`} aria-label="Map of the bubble"
      data-shown={show ? "1" : "0"}
      style={{ position: "fixed", right: 18, bottom: 18, zIndex: 15, opacity: show ? 1 : 0, pointerEvents: show ? "auto" : "none", transition: "opacity .7s", background: "rgba(255,253,249,.86)", borderRadius: "50%", boxShadow: "0 4px 16px rgba(60,50,30,.12)" }}>
      <circle cx={C} cy={C} r={R * k} fill="none" stroke="#d9d0c1" strokeWidth={1.5} />
      {[RINGS.near.radius, RINGS.middle.radius, RINGS.far.radius].map((r) => <circle key={r} cx={C} cy={C} r={r * k} fill="none" stroke="#e6dfd3" strokeWidth={1} />)}
      <circle cx={C} cy={C} r={3} fill="#c9a27a" />
      <path d={`M${px},${py} L${l1[0]},${l1[1]} L${l2[0]},${l2[1]} Z`} fill="rgba(201,162,122,.35)" />
      {SPHERES.map((t) => <circle key={t.id} cx={X(t.c[0])} cy={Y(t.c[2])} r={5} fill={t.id === FOCUS.id ? "#2b2a27" : "#8a857b"} style={{ cursor: "pointer" }} onClick={(e) => GO_IN(t.id, e.timeStamp)}><title>{t.id}</title></circle>)}
      <circle cx={px} cy={py} r={4.5} fill="#ffffff" stroke="#2b2a27" strokeWidth={2} />
    </svg>
  );
}
let FADE_SEEN = { lo: 1, hi: 1 };
// after Home lands at the seat and the user rests there, every thing not whole in view is
// drawn quiet, about a quarter strength, so it reads as `more this way`, never as a cut tile; whole things are untouched. The user's drag, turn, walk,
// wheel, any glide or going to a thing puts everything back to full strength at once; a resize while the user rests there measures the set again .
// No new element; a quiet thing still takes a click.
const QUIET_K = 0.25;
let ESIG = -1;   // the edge strengths as of the last fade pass (a change re-runs the pass)
let QUIET: { ids: Set<string>; pose: Pose } | null = null, QK = 1, QSIG = -1;
let HOME_REST: Pose | null = null;   // the Home landing pose while the user rests there (set on every landing, quiet or not)
let LEFT_WITH: Set<string> | null = null;   // a stage: what stood bright with LEFT_ID, held with it
let LEFT_ID: string | null = null;   // the thing the user just came out of: held at full strength until the rest has come back
let DRAWN = new Map<string, number>();   // each thing's drawn strength (0-1) as of the last fade pass, for the probes

// ---------------------------------------------------------------- B3 drawer + B6 reader
const roomHash = (key: string) => "#room=" + key.split("/").filter(Boolean).map(encodeURIComponent).join("/");
/** The header: a Spaces room by its path; a room key that is not a Spaces folder in its own words.
 *  F5 (from inside one white room you can go into other white rooms, or back out): the header's parts.
 *  A part that is a room of the user's (a Spaces folder above the one the user is in) is a link back up to it; the room the user is in, and any part that is not a
 *  room, stays plain words. The words read as they always did: the path, parts joined by " › ". */
function crumbParts(room: Room): { label: string; key: string | null }[] {
  const k = roomKeyFromHash(), path = k && !ROOMS.index.has(k) ? k.split("/") : room.path;
  if (!path.length) return [{ label: "All spaces", key: null }];
  return path.map((s, i) => { const key = path.slice(0, i + 1).join("/"); return { label: s.replace(/-/g, " "), key: i < path.length - 1 && ROOMS.index.has(key) ? key : null }; });
}
// F5 (a search by name jumps to whatever the thing is): "/" (or ⌘K) opens one
// find line at the top. With nothing typed it lists all the user's other rooms, one click goes there, Enter goes nowhere (findmatches.ts). With words it lists the things of this room (a pick goes into the thing) and then the user's other rooms (a pick goes
// to that room); up and down choose, Enter takes the first or the chosen one, Esc or a click outside closes it. Nothing is drawn at rest.
function Finder({ roomKey }: { roomKey: string }) {
  const [open, setOpen] = useState(false), [query, setQuery] = useState(""), [sel, setSel] = useState(-1);
  const names = useRef<{ id: string; text: string }[]>([]), box = useRef<HTMLInputElement | null>(null);
  useEffect(() => { const h = (e: Event) => { names.current = (e as CustomEvent<{ things: { id: string; text: string }[] }>).detail?.things ?? []; };
    addEventListener("megatabs:room-names", h); return () => removeEventListener("megatabs:room-names", h); }, []);
  useLayoutEffect(() => { const k = (e: KeyboardEvent) => { const t = (e.target as HTMLElement)?.tagName;   // layout effect (see bubbleai.tsx): "/" right after the find box closed by blur was lost
      if (open || t === "INPUT" || t === "TEXTAREA" || document.querySelector(".reader") || document.body.classList.contains("writing")) return;
      if (e.key === "/" || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k")) { e.preventDefault(); e.stopImmediatePropagation(); setQuery(""); setSel(firstRow("")); setOpen(true); } };
    addEventListener("keydown", k, true); return () => removeEventListener("keydown", k, true); }, [open]);
  useEffect(() => { const h = () => { setQuery(""); setSel(firstRow("")); setOpen(true); }; addEventListener("megatabs:find-open", h); return () => removeEventListener("megatabs:find-open", h); }, []);   // the visible "Find a room" button
  useEffect(() => { if (open) requestAnimationFrame(() => box.current?.focus()); }, [open]);
  const list = useRef<HTMLDivElement | null>(null);
  useEffect(() => { list.current?.querySelector(".find-row.on")?.scrollIntoView({ block: "nearest" }); }, [sel, query]);   // the list scrolls: the chosen row stays in sight
  const rooms = useMemo(() => [...ROOMS.index.values()].filter((r) => r.key).map((r) => ({ key: r.key, text: r.path.map((s) => s.replace(/-/g, " ")).join(" › ") })), []);
  const found = open ? findMatches(query, names.current, rooms, roomKey) : [];
  (window as unknown as { __bubbleFind: () => object }).__bubbleFind = () => ({ open, query, sel, found });
  const pick = (f: Found | undefined, began?: number) => { setOpen(false); if (!f) return; if (f.kind === "thing") GO_IN(f.id, began); else location.hash = roomHash(f.id); };
  if (!open) return null;
  return (
    <div className="bubble-find" onPointerDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
      <div className="find-box" role="dialog" aria-label="Find a thing or a room">
        <input ref={box} value={query} placeholder="Find a thing or a room" aria-label="Find a thing or a room"
          onChange={(e) => { setQuery(e.target.value); setSel(firstRow(e.target.value)); }} onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => { e.stopPropagation();
            if (e.key === "Escape") { e.preventDefault(); setOpen(false); }
            else if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(s + 1, Math.max(found.length - 1, 0))); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(s - 1, firstRow(query))); }
            else if (e.key === "Enter") { e.preventDefault(); pick(found[sel], e.timeStamp); } }} />
        {found.length > 0 && <div ref={list} className="find-list" onMouseDown={(e) => e.preventDefault()}>{/* a press on its scroll bar keeps the words in focus: the line stays open */}{found.map((f, i) => (
          <button key={f.kind + f.id} className={"find-row" + (i === sel ? " on" : "")} onMouseDown={(e) => { e.preventDefault(); pick(f, e.timeStamp); }}>
            <span>{f.text}</span><i>{f.kind === "thing" ? "here" : "room"}</i></button>))}</div>}
        {query.trim() !== "" && found.length === 0 && <div className="find-none">Nothing by that name</div>}
      </div>
    </div>
  );
}
function roomNow(): Room { let k = roomKeyFromHash(); if (k === null) k = "Example/Home"; const r = ROOMS.index.get(k); if (r) return r;
  const path = k.split("/").filter(Boolean); return { key: k, path, name: path[path.length - 1] ?? k, files: [], children: [], parent: null, origin: new THREE.Vector3(), home: { pos: new THREE.Vector3(), target: new THREE.Vector3() } }; }
/** The room the things layers stand in; src/bubblekey.ts makes its key. */
const thingsKey = (room: Room) => room.key;   // the things layers turn it into the room key with the one shared rule (src/bubblekey.ts)
/** A written note's row reads as its tile: its words (the tile shows the start of them), on one line. */
const hisTitle = (t: string) => t.replace(/\s+/g, " ").trim().slice(0, 90) || "(empty note)";
function Drawer({ room, onOpen }: { room: Room; onOpen: (i: number) => void }) {
  const [open, setOpen] = useState(q.has("drawer"));
  // it opens only when the pointer RESTS at the right edge (140 ms), never when it passes the edge on its way out of the window;
  // it shuts when the pointer leaves it, leaves the window, moves on in the room, or the window loses focus: it can never rest open unasked
  useEffect(() => { if (q.has("drawer")) return;
    const rest = createRest({ setTimer: (f, ms) => window.setTimeout(f, ms), clearTimer: (i) => clearTimeout(i), nextFrame: (f) => requestAnimationFrame(f), cancelFrame: (i) => cancelAnimationFrame(i), open: () => setOpen(true) });
    const cancel = rest.cancel, shut = () => { cancel(); setOpen(false); };
    // rest = no move for 140 ms inside the strip (every move restarts it); not during a drag, not under the reader or a full drawing
    const m = (e: MouseEvent) => { if (e.clientX >= innerWidth - 8 && !e.buttons && !document.querySelector(".reader, .drawing-full")) rest.inStrip(); else { cancel(); if (e.clientX < innerWidth - 344) setOpen(false); } };
    addEventListener("mousemove", m); document.documentElement.addEventListener("mouseleave", shut); addEventListener("blur", shut);
    return () => { cancel(); removeEventListener("mousemove", m); document.documentElement.removeEventListener("mouseleave", shut); removeEventListener("blur", shut); }; }, []);
  const bring = (f: Room["files"][number]) => dispatchEvent(new CustomEvent("megatabs:bubble-add", { detail: { room: room.key, path: `${room.key}/${f.name}` } }));
  // they are counted and listed too, each row
  // in the words its tile shows, and a click goes to that note as a click on the thing does (the drawer shuts so it lands whole). The reader is unchanged.
  const [his, setHis] = useState<{ id: string; text: string }[]>([]);
  useEffect(() => { const h = (e: Event) => { const n = (e as CustomEvent<{ notes: { id: string; text: string }[] }>).detail?.notes ?? [];
      setHis((p) => (p.length === n.length && p.every((x, i) => x.id === n[i].id && x.text === n[i].text) ? p : n)); };
    addEventListener("megatabs:his-notes", h); return () => removeEventListener("megatabs:his-notes", h); }, []);
  const goTo = (id: string, began?: number) => { setOpen(false); GO_IN(id, began); };
  // row 19: the room's category tags; a tag shows the things that carry it (rows in the words their tiles show), a click on one goes into it.
  // No tags in the room: the drawer is as it was. The tag picked is cleared by clicking it again or when it is gone.
  const [tagged, setTagged] = useState<{ id: string; tag: string; text: string }[]>([]), [tagOn, setTagOn] = useState<string | null>(null);
  useEffect(() => { const h = (e: Event) => { const t = (e as CustomEvent<{ things: { id: string; tag: string; text: string }[] }>).detail?.things ?? []; setTagged(t); setTagOn((o) => (o && t.some((x) => x.tag === o) ? o : null)); };
    addEventListener("megatabs:room-tags", h); return () => removeEventListener("megatabs:room-tags", h); }, []);
  const tags = [...new Set(tagged.map((t) => t.tag))].sort();
  // (target: a minimal in-space control, deeper or back): the crumb line is the one control.
  // A part above the room the user is in is a quiet link back up to it; under it, one quiet line of the rooms one step in. A click on either shuts the
  // drawer and changes the address, so browser Back and Backspace return. Nothing else is added.
  const parts = crumbParts(room), deeper = ROOMS.index.has(room.key) ? room.children : [];
  const go = (key: string) => { setOpen(false); location.hash = roomHash(key); };
  // the rooms line keeps to two rows: the first rooms that fit, then a quiet "+N" that shows the rest (fit = how many are shown; null = all)
  const [fit, setFit] = useState<number | null>(null), [allRooms, setAllRooms] = useState(false), deepEl = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => { setFit(null); setAllRooms(false); }, [room.key]);
  useLayoutEffect(() => { const el = deepEl.current; if (!el || allRooms) return;
    const tops = [...el.querySelectorAll("button")].map((b) => b.getBoundingClientRect().top).sort((a, b) => a - b).filter((t, i, a) => i === 0 || t - a[i - 1] > 8);
    if (tops.length > 2) setFit((f) => Math.max(1, (f ?? deeper.length) - 1)); });
  const shown = fit === null || allRooms ? deeper : deeper.slice(0, fit);
  return (
    <>
      <div className="edge rt" aria-hidden />
      <aside className={"drawer rt" + (open ? " open" : "")} aria-label="Notes of this room" onMouseLeave={() => { if (!q.has("drawer")) setOpen(false); }}>
        {parts.length > 1 && parts[parts.length - 2].key !== null && <button className="drawer-up" title={`Go up to ${parts[parts.length - 2].label}`} onClick={() => go(parts[parts.length - 2].key!)}>‹ {parts[parts.length - 2].label}</button>}{/* the way up to the space: its own control, apart from the title */}
        <div className="drawer-top"><div className="drawer-where">
          <nav className="drawer-crumbs" aria-label="Where you are">{parts.map((p, i) => <span key={i}>{i > 0 && <i>›</i>}{p.key
            ? <button title={`Back up to ${p.label}`} onClick={() => go(p.key!)}>{p.label}</button> : i === parts.length - 1 ? <b>{p.label}</b> : <span>{p.label}</span>}</span>)}</nav>
          {deeper.length > 0 && <nav ref={deepEl} className="drawer-deeper" aria-label="Rooms in here"><i>›</i>{shown.map((c) =>
            <button key={c.key} title={`Go into ${c.name}`} onClick={() => go(c.key)}>{c.name.replace(/-/g, " ")}</button>)}
            {shown.length < deeper.length && <button className="more" title="Show all the rooms in here" onClick={() => setAllRooms(true)}>+{deeper.length - shown.length}</button>}</nav>}
        </div></div>
        {tags.length > 0 && <section className="tags">
          <h3>Tags</h3>
          <div className="tag-list">{tags.map((t) => <button key={t} className={"tag" + (tagOn === t ? " on" : "")} onClick={() => setTagOn(tagOn === t ? null : t)}>{t} <span>{tagged.filter((x) => x.tag === t).length}</span></button>)}</div>
          {tagOn && <div className="notes tagged">{tagged.filter((x) => x.tag === tagOn).map((x) => (
            <div key={x.id} className="note-row"><button onClick={(e) => goTo(x.id, e.timeStamp)} title="Go to this thing">{hisTitle(x.text)}</button></div>))}</div>}
        </section>}
        <section>
          <h3>Notes in this room <span>{room.files.length + his.length}</span></h3>
          <p className="none">Click a note to bring it into the bubble. The arrow opens it to read.</p>
          <div className="notes">{room.files.map((f, i) => (
            <div key={f.id} className="note-row">
              <button onClick={() => bring(f)} title={`Bring ${f.name} into the bubble`}>{tileTitleOf(f)}</button>{/* a row reads as its tile and the reader list do; the tooltip keeps the file name */}
              <button className="read" onClick={() => onOpen(i)} aria-label={`Read ${f.name}`}>↗</button>
            </div>))}{his.map((n) => (
            <div key={n.id} className="note-row his">
              <button onClick={(e) => goTo(n.id, e.timeStamp)} title="Go to this note">{hisTitle(n.text)}</button>
            </div>))}</div>
        </section>
      </aside>
    </>
  );
}

/** every control on the top line, as the page stands them over the canvas. */
const TOP_CONTROLS = ".crumbs, .findbtn, .roomsin, .bubble-slice, .bubble-draw, .bubble-make, .bubble-remove, .bubble-putback";
const controlActive = (e: Element): boolean => (e.matches(".bubble-draw") && /^Drawing/.test(e.textContent ?? "")) || (e.matches(".bubble-slice") && !!e.querySelector("[aria-pressed=true]")) || (e.matches(".bubble-make") && !!document.querySelector(".make-box"));
/** The rooms inside that fit the top line (the rest stand for one "+N" button), then the controls that stand on a word step back. Reads the page's own list of drawn words; no words list, no change. */
/** The made line stands between the left group and the controls on the right, centred when it fits there; when it does not fit (a narrow window), it drops to a second row under the line. Whole, never shortened or faded, and
 *  Remove and Put back keep their place. */
function placeMadeLine() {
  const el = document.querySelector<HTMLElement>(".made-line"); if (!el) return;
  const set = (top: string, left: string, tx: string) => { el.style.setProperty("--made-top", top); el.style.setProperty("--made-left", left); el.style.setProperty("--made-tx", tx); };
  set("16px", "50%", "-50%");
  const w = el.getBoundingClientRect().width, vis = (e: Element) => getComputedStyle(e).display !== "none" && e.getBoundingClientRect().width > 0;
  const lo = Math.max(0, ...[...document.querySelectorAll(".crumbs, .findbtn")].filter(vis).map((e) => e.getBoundingClientRect().right)) + 12;
  const hi = Math.min(innerWidth, ...[...document.querySelectorAll(".bubble-slice, .bubble-draw, .bubble-make, .bubble-note, .bubble-remove, .bubble-putback")].filter(vis).filter((e) => e.getBoundingClientRect().top < 60).map((e) => e.getBoundingClientRect().left)) - 12;
  if (w <= hi - lo) set("16px", Math.round(Math.min(Math.max(innerWidth / 2, lo + w / 2), hi - w / 2)) + "px", "-50%"); else set("58px", "50%", "-50%");
}
const TOP_TEXTS = ".made-line, .bubble-ai-say, .make-line, .caption, .bubble-ai-chip, .task-chip";
/** The page's own text and chips standing in the top band now (boxes in px). */
function topObstacles(): WBox[] {
  return [...document.querySelectorAll<HTMLElement>(TOP_TEXTS)].filter((e) => { const cs = getComputedStyle(e); return cs.display !== "none" && cs.visibility !== "hidden" && Number(cs.opacity) > 0.05 && Number((e.style.opacity || "1")) > 0.05 && !!e.textContent; })
    .map((e) => { const q = e.getBoundingClientRect(); return [q.left, q.top, q.right, q.bottom] as WBox; }).filter((b) => b[2] > b[0] && b[3] > b[1] && b[1] < 60);
}
function topControls() {
  const words = (window as unknown as { __bubbleWords?: () => WBox[] }).__bubbleWords?.(); if (!words) return;
  const nav = document.querySelector<HTMLElement>(".roomsin");
  placeMadeLine();
  const obst = topObstacles();
  if (nav) {   // the room name, Find a room and the links stand on one line: how many links fit before the nearest control on the right
    const links = [...nav.querySelectorAll<HTMLElement>(".roomin:not(.roomin-more)")], more = nav.querySelector<HTMLElement>(".roomin-more");
    nav.style.display = ""; for (const l of links) l.hidden = false; if (more) { more.hidden = false; more.textContent = "+99"; }
    const left = nav.getBoundingClientRect().left, right = Math.min(innerWidth, ...[...document.querySelectorAll<HTMLElement>(".bubble-slice, .bubble-draw, .bubble-make, .bubble-note, .bubble-remove, .bubble-putback")].filter((e) => getComputedStyle(e).display !== "none" && e.getBoundingClientRect().width > 0).map((e) => e.getBoundingClientRect().left)) - 16;
    const stop = limitBeforeObstacle(left, obst);
    const labelW = nav.querySelector("i")?.getBoundingClientRect().width ?? 0, n = fitRooms(left + labelW + 8, Math.min(right, stop), links.map((l) => l.getBoundingClientRect().width), more?.getBoundingClientRect().width ?? 0);
    links.forEach((l, i) => { l.hidden = i >= n; }); if (more) { more.hidden = n >= links.length; more.textContent = `+${links.length - n}`; }
    if (n === 0 && links.length && left + labelW + 8 + (more?.getBoundingClientRect().width ?? 0) > Math.min(right, stop)) nav.style.display = "none";   // not even the "+N" fits: the group stands down (out of the tab order too)
  }
  const els = [...document.querySelectorAll<HTMLElement>(TOP_CONTROLS)].filter((e) => !e.hidden);
  const next = stepStates(els.map((e) => { const q = e.getBoundingClientRect(); return { rect: [q.left, q.top, q.right, q.bottom] as WBox, active: controlActive(e), stepped: e.classList.contains("ctl-back") }; }), words);
  els.forEach((e, i) => e.classList.toggle("ctl-back", next[i]));
  const hard = hardStates(els.map((e) => { const q = e.getBoundingClientRect(); return { rect: [q.left, q.top, q.right, q.bottom] as WBox, active: controlActive(e) || e.matches(".bubble-remove, .bubble-putback") }; }), obst);   // Remove and Put back are never hidden by page text
  els.forEach((e, i) => e.classList.toggle("ctl-hard", hard[i]));
  dispatchEvent(new Event("ctl:settled"));   // the seat chip stands clear of the same words
}

function BubbleApp() {
  const [room, setRoom] = useState<Room>(roomNow);
  const [reading, setReading] = useState<number | null>(null);
  // stable references: BubbleThings re-subscribes its window pointerup when these change, and a re-render between
  // pointerdown and pointerup (going in on a thing re-renders this app) would drop its release and leave navigation locked
  const navLock = useCallback((l: boolean) => { NAV.locked = l; }, []);
  const things = useRef<THREE.Group>(null);
  const [focused, setFocused] = useState(false);
  const [, setLinkRev] = useState(0);   // a link card's address changed under its caption: redraw the caption (the caption lives here, not in Focus)
  useEffect(() => { const again = () => setLinkRev((v) => v + 1); addEventListener("megatabs:link-changed", again); return () => removeEventListener("megatabs:link-changed", again); }, []);
  const [hint, setHint] = useState(true);
  // H: an empty room's hint offers only what works there (N for a note); a room with a thing keeps today's two lines
  const [empty, setEmpty] = useState(false), [onPath, setOnPath] = useState(false);   // onPath: this room has a path bar, which says what the caption says
  // Nothing new at rest. Only when the user has turned so that no
  // thing of the room is in view (at 90 degrees the room looks empty with no cue), the Home button the user already has shows which way the user's
  // things are, by the shorter turn home takes (‹ Home or Home ›); in view again, plain Home. Checked 350 ms after the user's input ends, never on a timer.
  const [homeSide, setHomeSide] = useState<null | "left" | "right">(null);
  // (rule that the room shows only what it must): one rule for every control on the top line (the room name, Find a room, the rooms inside, Slice, Draw, Make, Remove,
  // Put back): one that would stand on a WORD or title of the user's things, as drawn now (window.__bubbleWords), steps back (.ctl-back: not drawn, no clicks) and comes back when the pointer rests near the top line,
  // when the view changes so that it is clear, or on keyboard focus. Checked after the user's input ends (never while the user turns), with a margin to return (controlstep.ts). Replaces the old whole-box fade of the room name.
  const [away, setAway] = useState(false), [seatDir, setSeatDir] = useState<null | "left" | "right">(null);   // off the seat, Home stands at full strength (seatoff.awayFromSeat)
  useEffect(() => { let t = 0; const check = () => { clearTimeout(t); t = window.setTimeout(() => {
      const p = (window as unknown as { __bubbleThingsProbe?: () => { count: number; things: { seen?: boolean; whole?: boolean; box?: number[] }[] } }).__bubbleThingsProbe?.();
      const aw = awayFromSeat({ x: NAV.pos.x, y: NAV.pos.y, z: NAV.pos.z, seatY: EYE, focus: !!FOCUS.id }); setAway(aw); setSeatDir(aw ? seatPoints({ x: NAV.pos.x, z: NAV.pos.z, yaw: NAV.yaw }) : null);   // rest: away from the seat, the Seat button also says which way it lies
      topControls();
      if (!p || !p.count || FOCUS.id || p.things.some((x) => x.seen || x.whole)) { setHomeSide(null); return; }
      let d = Number(q.get("yaw") ?? 0) * Math.PI / 180 - NAV.yaw; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
      setHomeSide(d > 0 ? "left" : "right"); }, 350); };   // three.js yaw grows to the left
    const evs = ["pointerup", "wheel", "keyup", "bubble:moved", "bubble:home", "bubble:home-landed", "resize", "megatabs:room-things", "megatabs:landed"]; for (const e of evs) addEventListener(e, check, { passive: true });
    // a control the page adds or takes away (Remove in focus, Put back) is judged like the others; its own change is no input, so the check waits the same 350 ms
    const mo = new MutationObserver((ms) => { if (ms.some((m) => [...m.addedNodes, ...m.removedNodes].some((n) => n instanceof HTMLElement && /bubble-(remove|putback|make|draw|note)/.test(n.className)))) check(); }); mo.observe(document.body, { childList: true });
    return () => { clearTimeout(t); mo.disconnect(); for (const e of evs) removeEventListener(e, check); }; }, []);
  // near the top line (the pointer rests there NEAR_DWELL ms): every control is drawn and takes clicks; a press right after arriving still reaches the thing under a stepped-back control.
  // A layout effect, so a press in the gap after paint is not lost (test/late-listener.test.js)
  useLayoutEffect(() => {
    let dwell = 0, nearNow = false; const setNear = (v: boolean) => { if (v !== nearNow) { nearNow = v; document.body.classList.toggle("ctl-near", v); } };
    const move = (e: PointerEvent) => { if (e.clientY >= NEAR_Y) { clearTimeout(dwell); dwell = 0; setNear(false); return; } if (nearNow || dwell) return; dwell = window.setTimeout(() => { dwell = 0; setNear(true); }, NEAR_DWELL); };
    const press = () => { clearTimeout(dwell); dwell = 0; }, leave = () => { clearTimeout(dwell); dwell = 0; setNear(false); };
    addEventListener("pointermove", move, { passive: true }); addEventListener("pointerdown", press, { capture: true, passive: true }); document.documentElement.addEventListener("pointerleave", leave);
    return () => { clearTimeout(dwell); removeEventListener("pointermove", move); removeEventListener("pointerdown", press, { capture: true }); document.documentElement.removeEventListener("pointerleave", leave); document.body.classList.remove("ctl-near"); }; }, []);
  // a room's first things, and a resize, settle the seat view on Home's small turn (settleSeat); retried while the page's own measure has no things yet
  useEffect(() => { let t = 0; const seen = new Set<string>();
    const run = (tries: number) => { clearTimeout(t); t = window.setTimeout(() => { const p = (window as unknown as { __bubbleThingsProbe?: () => { count: number } }).__bubbleThingsProbe?.(); if (!p?.count && tries < 12) { run(tries + 1); return; } settleSeat(); }, 250); };
    const things = (e: Event) => { const d = (e as CustomEvent<{ room?: string; count: number }>).detail; const k = d?.room ?? ""; if (!(d?.count > 0) || seen.has(k)) return; seen.add(k); run(0); };
    const resize = () => run(0);
    addEventListener("megatabs:room-things", things); addEventListener("resize", resize);
    return () => { clearTimeout(t); removeEventListener("megatabs:room-things", things); removeEventListener("resize", resize); }; }, []);
  const [bare, setBare] = useState(false);   // no thing and no ink, so the start line stays
  useEffect(() => { const h = (e: Event) => { const d = (e as CustomEvent<{ count: number; strokes: number }>).detail; setEmpty((d?.count ?? 1) === 0); setBare(d?.count === 0 && d.strokes === 0); }; addEventListener("megatabs:room-things", h); return () => removeEventListener("megatabs:room-things", h); }, []);
  useEffect(() => { return hearPath((on) => { setOnPath(on); wake(); }); }, []);
  // (keep the room quiet at rest): the start hint
  // shows until the user's first input in a load (drag, move, click, wheel, key), then never again at rest; H and Home no longer bring it back (starthint.ts)
  useEffect(() => { const off = (e: Event) => setHint((h) => hintAfter(h, e.type as HintEvent));
    for (const t of ["bubble:moved", "bubble:glide", "pointerdown", "wheel", "keydown"]) addEventListener(t, off, { capture: true, passive: true });
    return () => { for (const t of ["bubble:moved", "bubble:glide", "pointerdown", "wheel", "keydown"]) removeEventListener(t, off, { capture: true }); }; }, []);
  // row 1b: a standing make line (out of view, made, AI; bubblemake's .make-line, body.making) keeps
  // its place at the bottom and the start hint stacks above it, so the two never share pixels; the AI's line already takes the hint's place alone
  const [lineH, setLineH] = useState(0);
  useEffect(() => {
    let ro: ResizeObserver | null = null, el: Element | null = null;
    const read = () => { const l = document.querySelector(".make-line"); if (l !== el) { ro?.disconnect(); el = l; if (l) { ro = new ResizeObserver(read); ro.observe(l); } }
      setLineH(l && document.body.classList.contains("making") && l.textContent ? Math.round(l.getBoundingClientRect().height) : 0); };
    const mo = new MutationObserver(read); mo.observe(document.body, { attributes: true, attributeFilter: ["class"], childList: true }); read();
    return () => { mo.disconnect(); ro?.disconnect(); }; }, []);
  // on a switch of the way of moving, one quiet line for 3 s in the hint's place (the caption, no new element); a
  // standing line wins: while one shows, this line is not drawn
  const [modeSay, setModeSay] = useState<string | null>(null);
  useEffect(() => { let t = 0; const h = () => { clearTimeout(t); setModeSay(MOVE_MODE === 2 ? "Move 2 · a drag walks you round what is ahead" : "Move 1 · a drag turns you where you stand"); t = window.setTimeout(() => setModeSay(null), 3000); };
    addEventListener("bubble:move-mode", h); return () => { clearTimeout(t); removeEventListener("bubble:move-mode", h); }; }, []);
  const onFade = useMemo(() => (f: boolean) => setFocused(f), []);
  // a thing moved or loaded: ContactShadows renders again with a new prop (drei resets its frame count on each render, so it casts once
  // more into the same two targets); remounting it (key) made two new 1024² targets every move and never freed the old ones
  const [shadowKey, setShadowKey] = useState(0);
  const onMoved = useMemo(() => () => setShadowKey((k) => k + 1), []);
  // on a room change no reader from the room the user left stays open, and the view goes to the new room's seat or, on Back, to where the user left it
  useEffect(() => { document.title = `${room.path.length ? room.path[room.path.length - 1].replace(/-/g, " ") : "All spaces"} · Mega Tabs`; }, [room]);   // the tab names the room the user is in
  const roomKeyRef = useRef(room.key);
  const [walk, setWalk] = useState<{ key: string; w: WalkView; i: number } | null>(null);   // the room's walk, open at stop i
  useEffect(() => { const h = () => { const next = roomNow(); if (next.key !== roomKeyRef.current) { roomChanged(roomKeyRef.current, next.key); roomKeyRef.current = next.key; setReading(null); setText(null); setWalk(null); setPile(null); setSheet(null); } setRoom(next); };
    addEventListener("hashchange", h); return () => removeEventListener("hashchange", h); }, []);
  const openPath = (path: string) => { const name = path.replace(/^.*?\/Spaces\//, "").replace(room.key + "/", ""); const i = room.files.findIndex((f) => f.name === name || `${room.key}/${f.name}` === path); if (i >= 0) setReading(i); return i >= 0; };   // true when the room holds the file (its reader, with the rail)
  useEffect(() => { (window as unknown as { __openMd: (p: string) => boolean }).__openMd = openPath; }, [room]);
  // for: a tile's own markdown (x3d.body) in the same reader, no rail; Esc closes and the view stays where it was
  const [text, setText] = useState<{ title: string; md: string; wide?: boolean } | null>(null);
  // a pile's files in the one reader with its rail (left and right step, Esc closes; the view stays on the pile the user went into)
  const [pile, setPile] = useState<{ title: string; files: Room["files"]; i: number } | null>(null);
  useEffect(() => { (window as unknown as { __openPile: (t: string, f: Room["files"]) => void }).__openPile = (title, files) => { setText(null); setReading(null); setWalk(null); setPile({ title, files, i: 0 }); }; }, []);
  const stepPile = useCallback((i: number) => setPile((p) => (p ? { ...p, i } : p)), []);
  const closePile = useCallback(() => setPile(null), []);
  const closeText = useCallback(() => setText(null), []);
  const [sheet, setSheet] = useState<{ room: string; tid: string; title: string } | null>(null);   // Co-work slice 2: a sheet open full window (Esc closes; the view stays where it was)
  const closeSheet = useCallback(() => setSheet(null), []);
  useEffect(() => { (window as unknown as { __openSheet: (room: string, tid: string, title: string) => void }).__openSheet = (room, tid, title) => { setText(null); setReading(null); setWalk(null); setPile(null); setSheet({ room, tid, title }); }; }, []);
  useEffect(() => { (window as unknown as { __openText: (t: string, md: string, wide?: boolean) => void }).__openText = (title, md, wide) => setText({ title, md, wide }); }, []);
  // BubbleAI opens the walk (the AI's room_walk, or a reload while it was open); the stop the user is at is kept for a reload, Esc forgets it
  const walkAt = (key: string, id: string, i: number | null) => { try { if (i === null) localStorage.removeItem("mt-walk:" + key); else localStorage.setItem("mt-walk:" + key, JSON.stringify({ id, i })); } catch { /* storage blocked: the walk still plays */ } };
  useEffect(() => { (window as unknown as { __openWalk: (key: string, w: WalkView, i: number) => void }).__openWalk = (key, w, i) => { setText(null); setReading(null); const j = Math.min(Math.max(0, i), walkTotal(w) - 1); walkAt(key, w.id, j); setWalk({ key, w, i: j }); }; }, []);
  const stepWalk = useCallback((i: number) => setWalk((x) => { if (!x) return x; walkAt(x.key, x.w.id, i); return { ...x, i }; }), []);
  const closeWalk = useCallback(() => setWalk((x) => { if (x) { walkAt(x.key, x.w.id, null); void fetch(`${new URLSearchParams(location.search).get("door") || "http://127.0.0.1:5183"}/walk-seen`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ room: x.key, id: x.w.id }) }).catch(() => {}); } return null; }), []);
  // BubbleThings calls onOpen on a click without a drag: the first click on a thing only goes in (Focus), a click on the thing already in focus reads it
  const openRef = useRef(openPath); openRef.current = openPath;
  const openThing = useCallback((path: string): boolean => { if (CLICK?.obj && !CLICK.was) return false; return openRef.current(path); }, []);
  return (
    <>
      <Canvas frameloop="demand" camera={{ fov: 62, near: 0.1, far: 400, position: [0, EYE, 0] }} gl={{ antialias: true, preserveDrawingBuffer: q.has("shot") }} dpr={[1, 2]}
        onCreated={({ gl }) => { gl.toneMapping = THREE.NeutralToneMapping; }}>
        <color attach="background" args={["#ffffff"]} />
        <fog attach="fog" args={["#fdfcfa", R * 0.35, R * 1.05]} />
        <hemisphereLight args={["#ffffff", "#ebe5da", 1.3]} />
        <directionalLight position={[14, 30, 10]} intensity={0.7} />
        <Shell />
        <Floor />{/* the floor is never drawn in the default room, moving or at rest, and has no shadows; ?floor=on keeps the old always-on floor */}
        {FLOOR_ON && <ContactShadows userData={{ cast: shadowKey }} position={[0, 0.02, 0]} scale={R * 1.6} resolution={1024} blur={2.4} opacity={focused ? 0.1 : 0.28} far={1.2} frames={1} color="#4d4436" />}{/* far 1.2: only what rests on the floor casts (the pedestal, the model base); floating tiles (lowest edge ≈ 1.8 up) cast no detached floor mark at any pose */}
        <FovFit />
        <Mover />
        <group ref={things}><Safe><BubbleThings room={thingsKey(room)} seat={SEAT} radius={R} navLock={navLock} onOpen={openThing} /></Safe><Safe><BubbleAI room={thingsKey(room)} /></Safe><Safe><BubbleMake room={thingsKey(room)} /></Safe></group>
        <Focus things={things} onFade={onFade} onMoved={onMoved} />
        <SliceScene things={things} focusObj={() => FOCUS.obj} />
      </Canvas>
      <style>{".homebtn,.bubble-draw,.bubble-slice{opacity:.38;transition:opacity .3s}.crumbs,.roomnav{opacity:1;transition:opacity .3s}.bubble-slice:hover,.bubble-slice:has([aria-pressed=true]){opacity:1}.crumbs:hover,.roomnav:hover,.homebtn:hover,.bubble-draw:hover,.seatchip{opacity:1}.topleft{position:fixed;top:14px;left:22px;height:38px;display:flex;align-items:center;gap:14px;flex-wrap:nowrap;z-index:15;pointer-events:none}.topleft>*{pointer-events:auto}body .topleft>.crumbs,body .topleft>.roomnav{position:static;margin:0;padding:0;background:none;max-width:none;flex-wrap:nowrap;white-space:nowrap;flex:none}.topleft .crumbs b{display:block;max-width:34vw;overflow:hidden;text-overflow:ellipsis}body .topleft>.crumbs{margin:-4px 0 0 0}.topleft .roomsin{flex-wrap:nowrap;white-space:nowrap}.topleft .roomnav{gap:10px}.topleft .roomin[hidden],.topleft .roomin-more[hidden]{display:none}.ctl-back{opacity:0!important;pointer-events:none!important;transition:opacity .3s}.ctl-hard{visibility:hidden!important;pointer-events:none!important}body.ctl-near .ctl-back:not(.ctl-hard),.ctl-back:focus-visible,.ctl-back:focus-within{opacity:.85!important;pointer-events:auto!important}body.writing .caption:not(.bubble-writer-hint){opacity:0!important}"}</style>
      <style>{".seatbtn .sx{display:inline-block;vertical-align:top;max-width:0;overflow:hidden;white-space:pre;transition:max-width .16s}.seatbtn .sk{display:inline-block;vertical-align:top}.seatbtn:not(:hover):not(:focus-visible) .sk::first-letter{text-transform:uppercase}.seatbtn[data-home=seat]:not(:hover):not(:focus-visible)::before{content:'\\21A9\\A0'}.seatbtn:hover .sx,.seatbtn:focus-visible .sx{max-width:9em}.seatbtn[data-away]{opacity:1}"}</style>   {/* the seat control rests as an arrow plus "Seat" and widens to "Back to your seat" when pointed at, in the same place, so it never stands over a word of a framed system */}
      <div className="topleft">{/* the room name, Find a room and the rooms inside stand on the one top line */}
      <nav className="crumbs" aria-label="Where you are"><b>{crumbParts(room).map((p, i, all) => <span key={i} className={i === all.length - 1 ? "crumb-here" : undefined}>{i > 0 && " › "}{p.key ? <button className="crumb-up" title={`Back up to ${p.label}`} onClick={() => { location.hash = roomHash(p.key!); }}>{p.label}</button> : p.label}</span>)}</b></nav>
      {/* Room look: a room is never a dead end. "Find a room" opens the find box that already exists; the rooms inside this one stand as links, so the way into a room from the one around it is in view */}
      <nav className="roomnav" aria-label="Rooms"><button className="findbtn" onClick={() => dispatchEvent(new Event("megatabs:find-open"))} title="Find a room or a thing by name (/ or ⌘K)">Find a room</button>{room.children.length > 0 && <span className="roomsin"><i>Rooms inside</i>{room.children.map((c) => <button key={c.key} className="roomin" onClick={() => { location.hash = roomHash(c.key); }} title={`Go into ${c.name}`}>{c.name.replace(/-/g, " ")}</button>)}<button className="roomin roomin-more" hidden onClick={() => dispatchEvent(new Event("megatabs:find-open"))} title="More rooms inside: find one by name (/ or ⌘K)">+</button></span>}</nav>
      </div>
      <Finder roomKey={room.key} />
      <SliceControl />
      {/* in a topic's room the path bar is the one way back on screen (its Back and Whole room); Esc, Backspace and H work as everywhere */}
      {!onPath && <button className="homebtn seatbtn" data-home={homeSide ?? seatDir ?? "seat"} data-away={away ? "1" : undefined} onClick={home} title={homeSide ? "Nothing of yours is in view: this glides you back to your seat in this room (H)" : "Glide back to your seat in this room (H)"} aria-label="Back to your seat">{(homeSide ?? seatDir) === "left" && "‹ "}<span className="sx">Back to your </span><span className="sk">seat</span>{(homeSide ?? seatDir) === "right" && " ›"}</button>}
      {focused && !onPath && <button className="homebtn" style={{ left: 232 }} onClick={(e) => back(e.timeStamp)} title="Back to where you were (Esc or Backspace)">‹ Back</button>}
      {(() => { // at most two short lines; at rest it fades after the user's first move and H brings it back
        const k = FOCUS.obj?.userData?.kind as string | undefined, readable = k === "file" || k === "pile" || !!FOCUS.obj?.userData?.body;   // the caption says what a second click does
        const made = FOCUS.obj?.userData?.made;
        const lines = focused && made ? ["Esc or ‹ Back returns"] : focused ? (k === "voice" || k === "video" ? ["Click it again to play or stop it", "Esc or ‹ Back returns"] : k === "attachment" ? ["Click it again to open the file", "Esc or ‹ Back returns"] : k === "link" ? [(() => { const u = safeLink(((window as unknown as { __linkOf?: (id: string) => string | undefined }).__linkOf)?.(String(FOCUS.id))); return u ? `Click it again to open ${u.hostname.replace(/^www\./, "")}` : "This link is not a plain https address: it will not open"; })(), "Esc or ‹ Back returns"] : k === "image" || k === "model" ? [...(FOCUS.obj?.userData?.name ? [String(FOCUS.obj.userData.name)] : []), "Esc or ‹ Back returns"] : FOCUS.id?.startsWith("his-") ? ["Click it again to edit it", "Esc or ‹ Back returns"] : (k ? readable : isNote(FOCUS.obj)) ? ["Click it again to read it", "Esc or ‹ Back returns"] : [...(FOCUS.obj?.userData?.name ? [String(FOCUS.obj.userData.name)] : []), "Esc or ‹ Back returns"]) : empty ? ["Drag to look · two fingers to move", "N writes a note"] : ["Drag to look · two fingers to move", "Click a thing to go in · N writes a note"];
        const show = modeSay ? !lineH : !onPath && (focused || hintShown(hint, bare, lineH));   // while a standing line shows, the start hint is not shown at all
        return <>{focused && made && <div className="made-line" style={{ position: "fixed", top: "var(--made-top, 16px)", left: "var(--made-left, 50%)", transform: "translateX(var(--made-tx, -50%))", maxWidth: "70vw", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", font: `${OVERLAY_TEXT_PX}px -apple-system, Helvetica, sans-serif`, color: "#4a463f", background: "rgba(255,255,255,.82)", padding: "6px 14px", borderRadius: 10, pointerEvents: "none" }}>{madeLine(made)}</div>}<div className="caption" aria-hidden={!show} style={{ opacity: show ? 1 : 0, transition: "opacity .6s", pointerEvents: "none", ...(lineH ? { bottom: 20 + lineH + 8 } : onPath ? { bottom: "calc(var(--path-h, 120px) + 32px)" } : {}) }}>{(modeSay ? [modeSay] : lines).map((l) => <div key={l}>{l}</div>)}</div></>;
      })()}
      <div className="veil" aria-hidden style={{ position: "fixed", inset: 0, pointerEvents: "none", opacity: 0, zIndex: 5, background: "radial-gradient(ellipse at center, rgba(253,251,247,0) 38%, rgba(253,251,247,.55) 70%, rgba(253,251,247,.97) 100%)" }} />
      <RingMap />
      <PathBar focus={focusedId} away={awayFromStart} goIn={goPath} whole={home} />
      {!onPath && <SeatChip />}
      <Drawer room={room} onOpen={setReading} />
      {reading !== null && room.files[reading] && <Reader files={room.files} index={reading} where={room.path.join(" › ")} onIndex={setReading} onClose={() => setReading(null)} />}
      {walk && <WalkReader walk={walk.w} index={walk.i} onIndex={stepWalk} onClose={closeWalk} onAnswer={(item, answer, right) => (window as unknown as { __recordCheck?: (w: string, i: string, a: string, r: boolean) => void }).__recordCheck?.(walk.w.id, item, answer, right)} />}
      {pile && pile.files[pile.i] && <Reader files={pile.files} index={pile.i} where={pile.title} onIndex={stepPile} onClose={closePile} />}
      {sheet && <Sheet2D room={sheet.room} tid={sheet.tid} title={sheet.title} onClose={closeSheet} />}
      {text && <TextReader title={text.title} text={text.md} wide={text.wide} onClose={closeText} />}
    </>
  );
}

export function mountBubble() { createRoot(document.getElementById("root")!).render(<BubbleApp />); }
