// MT-Bubble (briefs/MT-Bubble.md B1 B2 B3 B6): one calm room he is inside of. ?v=bubble#room=Thinking/Brain
// A closed cloud bubble around the seat, a floor with the three faint rings from aidoor/rings.ts, free but safe movement
// (drag looks, two-finger scroll walks, pinch goes toward the cursor, W A S D / arrows, H home), a left-edge drawer of the
// room's notes, a click on a note opens the full-window reader. Things inside come from MT-AIDoor's BubbleThings.
import { createRoot } from "react-dom/client";
import { Canvas, useFrame, useThree, addTail } from "@react-three/fiber";
import { ContactShadows } from "@react-three/drei";
import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import * as THREE from "three";
import DATA from "./gen/spaces.json";
import { RINGS } from "../aidoor/rings";
import { buildRooms, roomKeyFromHash, tileTitleOf, type Room } from "./rooms";
import { Reader, TextReader } from "./reader";
import { BubbleThings, edgeStrengths } from "./bubblethings";
import { BubbleAI } from "./bubbleai";
import { BubbleMake, madeLine } from "./bubblemake"; // MT-Make (C96): his asks for a thing, from inside the room
import { wake, keep as keepFrame, clockTick, frameDt } from "./wake";

const ROOMS = buildRooms((DATA as { spaces: never[] }).spaces);
const q = new URLSearchParams(location.search);
/** row 16 (manager 04:38): OB-12's fill-the-view (ec15d47) is parked behind this page setting, OFF by default (no UI; a probe or a trial turns it on
 *  with ?fill=1). Off: going in is the single glide it was on 586671c (poseFor's framing, no re-measure, keep() pushes as before). On: ec15d47 as it was.
 *  Why parked: decide/FILL-VIEW-PARKED-*.md (it lands at about 0.9 s against the 0.75 s rule, because the focused size is only known after focus). */
const FILL_ON = q.get("fill") === "1";
export const R = 36; // bubble radius; the seat is its centre (0, 0, 0), he faces -z
const EYE = 5, WALK = R * 0.72; // how far from the centre he may walk: at the limit the floor edge, its far ring and the dome are still in view
const SEAT: [number, number, number] = [0, 0, 0];

class Safe extends Component<{ children: ReactNode }, { bad: boolean }> {
  state = { bad: false };
  static getDerivedStateFromError() { return { bad: true }; }
  componentDidCatch(e: unknown) { console.warn("bubble part failed and was left out:", e); }
  render() { return this.state.bad ? null : this.props.children; }
}

const LINES = { value: 0 };
// His 09:46 words: "my brain has started processing the floor too ... if we can hide as much stuff as possible, the better it is".
// At rest there is no pattern at all: rings, spokes, dots and the dish show faintly only while he moves (a motion cue) and fade out after he stops.
// ?floor=on keeps the old always-on pattern, for a side-by-side look.
const FLOOR_ON = q.get("floor") === "on";
// HIS_AT: his own movement only, never a glide; SET_MOVE: a pose set by code (an AI or chip glide) (MT-Room2 S5)
let MOTION = FLOOR_ON ? 1 : 0, WALK_AT = -1e9, HIS_AT = -1e9, SET_MOVE = false; const LASTPOS = new THREE.Vector3(0, 5, 0);
// ---------------------------------------------------------------- B1: the shell, a soft cloud wall that dissolves, no seam, no corner
const NOISE = `
float h(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float n(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h(i), h(i + vec3(1,0,0)), f.x), mix(h(i + vec3(0,1,0)), h(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h(i + vec3(0,0,1)), h(i + vec3(1,0,1)), f.x), mix(h(i + vec3(0,1,1)), h(i + vec3(1,1,1)), f.x), f.y), f.z); }
float fbm(vec3 p){ float a = 0.5, s = 0.0; for (int k = 0; k < 5; k++) { s += a * n(p); p *= 2.03; a *= 0.5; } return s; }`;
function Shell() {
  const mat = useMemo(() => new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { uLines: LINES },
    vertexShader: "varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: `varying vec3 vP; uniform float uLines; ${NOISE}
      void main(){
        vec3 d = normalize(vP);
        // MT-Narrow5 row 4 (C87, his 09:46 "the border, it's basically like gradually becoming into the nothingness ... you're barely noticing it"):
        // bigger, softer cloud shapes at half the strength (no blotches behind his tiles to process), and a wider soft mist where floor meets wall:
        // the oval's edge, there if he looks, fading into nothing above it
        float c = fbm(d * 1.8 + vec3(0.0, 0.0, 1.7));               // big soft cloud shapes (3.2 before: blotches behind the tiles)
        float band = smoothstep(-0.05, 0.25, d.y) * (1.0 - smoothstep(0.25, 0.85, d.y)); // cloud thickest near eye level, thinning upward
        float puff = smoothstep(0.35, 0.85, c);                       // soft cloud puffs you can see the wall by
        // Look lane line 2 (C79, C87): no horizon band. The mist is cloud itself (a second fbm, all round, a little denser low), never a flat stripe at eye level
        float c2 = fbm(d * 2.6 + vec3(5.0, 0.0, 0.0));
        float low = 1.0 - smoothstep(-0.35, 0.45, d.y);                // a touch more cloud toward the floor, a slow gradient with no edge
        float t = puff * (0.25 + 0.75 * band) * 0.20 + (0.05 + 0.10 * low) * smoothstep(0.30, 0.80, c2) + 0.025 * low;
        vec3 white = vec3(1.0), warm = vec3(0.88, 0.85, 0.80);
        vec3 col = mix(white, warm, clamp(t, 0.0, 1.0));
        // the dish: 24 meridians and a band every 12 degrees, thin, warm grey; cloud puffs swallow them so the shell dissolves
        float lon = atan(d.x, d.z) / 6.2831853 * 24.0, lat = asin(clamp(d.y, -1.0, 1.0)) / 1.5707963 * 7.5;
        vec2 dd = abs(fract(vec2(lon, lat) + 0.5) - 0.5), fw = fwidth(vec2(lon, lat));
        vec2 gw = 1.0 - smoothstep(vec2(0.0015), vec2(0.0015) + fw * 1.2, dd);    // a line with a real width on the dome, so it still shows when he stands at the wall
        float grid = max(gw.x, gw.y);
        float show = (1.0 - smoothstep(0.22, 0.50, c)) * smoothstep(-0.02, 0.03, d.y) * (1.0 - smoothstep(0.02, 0.14, d.y));
        col = mix(col, vec3(0.72, 0.68, 0.62), grid * show * 0.32 * uLines);
        gl_FragColor = vec4(col, 1.0);
      }`,
  }), []);
  return <mesh material={mat} renderOrder={-1} scale={[1, 0.62, 1]}><sphereGeometry args={[R, 64, 32]} /></mesh>;   // squashed: an oval cloud around him, not a ball
}

/** The floor: warm white, the three rings faint around the seat, fading into the cloud at the rim. */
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
        vec3 col = base - (vec3(0.17, 0.17, 0.155) * line * 0.75 - vec3(0.08) * dots * 0.5 * (1.0 - smoothstep(14.0, R * 0.85, r)) * -1.0) * uLines;
        float cloud = fbm(vec3(vXZ * 0.08, 3.0));
        float edge = smoothstep(R * 0.80, R * 0.99, r + cloud * 4.0);           // the floor dissolves into the wall: no seam
        gl_FragColor = vec4(mix(col, vec3(1.0, 0.995, 0.985), edge), 1.0 - edge * 0.85);
      }`,
  }), []);
  return <mesh material={mat} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.001, 0]}><circleGeometry args={[R, 96]} /></mesh>;
}

// ---------------------------------------------------------------- B2: free but safe movement
type Nav = { pos: THREE.Vector3; yaw: number; pitch: number; locked: boolean; keys: Set<string> };
const NAV: Nav = { pos: new THREE.Vector3(0, EYE, 0), yaw: 0, pitch: -0.12, locked: false, keys: new Set() };
const seat = () => { NAV.pos.set(0, EYE, 0); NAV.yaw = Number(q.get("yaw") ?? 0) * Math.PI / 180; NAV.pitch = -0.12; };
seat();
const FLOOR_Y = 1.6, DOME = R * 0.9, TOP = 6.5; // eye never under 1.6, never closer than 10% of R to the cloud wall
function keep(p: THREE.Vector3, skip: string | null = FILL_ON ? FOCUS.id : null) { // inside the bubble, never under the floor, never through the cloud wall or the dome; never pushed out of the thing he has gone into (OB-12: it fills his view)
  const h = Math.hypot(p.x, p.z); if (h > WALK) { p.x *= WALK / h; p.z *= WALK / h; }
  const hh = Math.min(Math.hypot(p.x, p.z), WALK), roof = Math.min(TOP, Math.sqrt(Math.max(DOME * DOME - hh * hh, 0)));
  p.y = THREE.MathUtils.clamp(p.y, FLOOR_Y, Math.max(roof, FLOOR_Y));
  for (const t of SPHERES) { if (t.id === skip) continue; const dx = p.x - t.c[0], dy = p.y - t.c[1], dz = p.z - t.c[2], d = Math.hypot(dx, dy, dz), min = t.r + 1.2;
    if (d < min) { const k = d < 1e-4 ? 0 : min / d; if (k) { p.x = t.c[0] + dx * k; p.y = Math.max(FLOOR_Y, t.c[1] + dy * k); p.z = t.c[2] + dz * k; } } }
}
/** Each thing's bounding sphere (from BubbleThings' own window.__bubbleThings() when it gives pos and r, else measured here every 0.7 s). */
let SPHERES: { id: string; c: [number, number, number]; r: number }[] = [];
const STEP_MAX = R * 0.08; // no jump over 8% of the bubble per event
let MOVED = false; const moved = () => { if (GLIDE?.home) GLIDE = null;   /* MT-Narrow4: his own move stops a Home glide where it is (free movement, never locked for 1.4 s) */ if (!MOVED) { MOVED = true; dispatchEvent(new Event("bubble:moved")); } };
(window as unknown as { __bubble: () => object }).__bubble = () => ({ pos: NAV.pos.toArray().map((v) => Math.round(v * 100) / 100), yaw: Math.round(NAV.yaw * 180 / Math.PI * 10) / 10, pitch: Math.round(NAV.pitch * 180 / Math.PI * 10) / 10, fromCentre: Math.round(Math.hypot(NAV.pos.x, NAV.pos.z) * 100) / 100, fromCentre3: Math.round(NAV.pos.length() * 100) / 100, R, focus: FOCUS.id, stack: STACK.length, gliding: !!GLIDE, locked: NAV.locked, lines: Math.round(LINES.value * 1000) / 1000, fov: Math.round(FOV * 10) / 10 });   /* MT-Room3 T6 (manager 12:19): the floor pattern uniform, for the probe */

(window as unknown as { __bubbleFocus: () => string | null }).__bubbleFocus = () => FOCUS.id;
(window as unknown as { __bubbleWake: () => void }).__bubbleWake = () => wake();   /* MT-Rest probe surface: one forced redraw, for the stale check */

/** MT-Narrow W1 (ISA C89): the room keeps the width of view a 1080 × 757 window has (81.3° across) at any narrower window shape, so the side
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
// MT-Narrow5 row 8 (his 07:17 "If I can try number one, number two"): two ways of moving, keys 1 and 2. 1 (the default, as before): a drag turns him
// where he stands. 2: a drag swings him around the point 12 units ahead of him (fixed when the drag starts), still facing it, like walking round a
// table; up and down tilts as in 1. Wheel and keys walk the same in both. Nothing is drawn for the mode.
let MOVE_MODE: 1 | 2 = 1; const ORBIT_D = 12;
(window as unknown as { __bubbleMoveMode: () => number }).__bubbleMoveMode = () => MOVE_MODE;
let CAM: THREE.Camera | null = null;   // MT-Narrow4 R20: Home tries its landing pose on the real camera before it glides
function Mover() {
  const { camera, gl } = useThree();
  useEffect(() => { CAM = camera; }, [camera]);
  // MT-Rest: the canvas buffer is cleared by a resize, and a tab shown again may have missed frames: draw once
  const size = useThree((st) => st.size), dpr = useThree((st) => st.viewport.dpr);
  useEffect(() => { wake(); }, [size.width, size.height, dpr]);
  useEffect(() => { const v = () => { if (!document.hidden) wake(); }; document.addEventListener("visibilitychange", v); return () => document.removeEventListener("visibilitychange", v); }, []);
  useEffect(() => {
    const el = gl.domElement; let drag: { x: number; y: number; pivot?: THREE.Vector3 } | null = null;
    const down = (e: PointerEvent) => { if (e.button === 0) drag = { x: e.clientX, y: e.clientY, pivot: new THREE.Vector3(NAV.pos.x - Math.sin(NAV.yaw) * ORBIT_D, NAV.pos.y, NAV.pos.z - Math.cos(NAV.yaw) * ORBIT_D) }; };
    const move = (e: PointerEvent) => {
      if (!drag || NAV.locked) { if (drag) drag = { ...drag, x: e.clientX, y: e.clientY }; return; }
      if (Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > 0) moved();
      const turn = (e.clientX - drag.x) * 0.0042;                  // 600 px ≈ 144°: a full turn is one long drag
      if (MOVE_MODE === 2 && drag.pivot) { const p = drag.pivot, dx = NAV.pos.x - p.x, dz = NAV.pos.z - p.z, c = Math.cos(turn), sn = Math.sin(turn);   // mode 2: swing around the point ahead, still facing it
        NAV.pos.x = p.x + dx * c + dz * sn; NAV.pos.z = p.z - dx * sn + dz * c; keep(NAV.pos);
        let d = Math.atan2(-(p.x - NAV.pos.x), -(p.z - NAV.pos.z)) - NAV.yaw; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; NAV.yaw += d; }   // the guard may push him off a thing: he still faces the point
      else NAV.yaw += turn;
      NAV.pitch = THREE.MathUtils.clamp(NAV.pitch + (e.clientY - drag.y) * 0.0035, -Math.PI / 3, Math.PI / 3);
      drag = { ...drag, x: e.clientX, y: e.clientY }; wake();
    };
    const up = () => { drag = null; };
    const fwd = new THREE.Vector3(), side = new THREE.Vector3(), ray = new THREE.Vector3();
    const wheel = (e: WheelEvent) => {
      e.preventDefault(); if (document.querySelector(".reader") || NAV.locked) return; moved();
      const px = e.deltaMode === 1 ? 16 : 1, dx = e.deltaX * px, dy = e.deltaY * px;
      const clamp = (v: number) => THREE.MathUtils.clamp(v, -STEP_MAX, STEP_MAX);
      if (e.ctrlKey) { // pinch: toward the point under the cursor
        const r = el.getBoundingClientRect();
        ray.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1, 0.5).unproject(camera).sub(camera.position).normalize();
        NAV.pos.addScaledVector(ray, clamp(-dy * 0.18));
      } else { // two fingers: walk along the floor where he looks (up/down = forward/back, sideways = step aside)
        fly(fwd, NAV.pitch); side.set(Math.cos(NAV.yaw), 0, -Math.sin(NAV.yaw));
        NAV.pos.addScaledVector(fwd, clamp(-dy * 0.03)).addScaledVector(side, clamp(dx * 0.03));
      }
      keep(NAV.pos); wake();
    };
    const key = (e: KeyboardEvent, on: boolean) => {
      const k = e.key.toLowerCase(); if (!on) NAV.keys.delete(k);   // a key that went down here and came up in an input never stays held (C93)
      if (document.querySelector(".reader") || (e.target as HTMLElement)?.tagName === "INPUT" || document.body.classList.contains("writing")) return;
      if (on && (k === "h" || e.key === "Home")) { home(); return; }
      if (on && (e.key === "1" || e.key === "2")) { MOVE_MODE = e.key === "2" ? 2 : 1; dispatchEvent(new Event("bubble:move-mode")); return; }   // MT-Narrow5 row 8: his two ways of moving
      if (on && (e.key === "Escape" || e.key === "Backspace") && !drawingOn()) { e.preventDefault(); back(); return; }
      if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright", "q", "e", "r", "f"].includes(k)) { e.preventDefault(); if (on) { NAV.keys.add(k); wake(); } else NAV.keys.delete(k); }
    };
    const kd = (e: KeyboardEvent) => key(e, true), ku = (e: KeyboardEvent) => key(e, false), blur = () => NAV.keys.clear();
    el.addEventListener("pointerdown", down); addEventListener("pointermove", move); addEventListener("pointerup", up);
    el.addEventListener("wheel", wheel, { passive: false }); addEventListener("keydown", kd); addEventListener("keyup", ku); addEventListener("blur", blur);
    return () => { el.removeEventListener("pointerdown", down); removeEventListener("pointermove", move); removeEventListener("pointerup", up); el.removeEventListener("wheel", wheel); removeEventListener("keydown", kd); removeEventListener("keyup", ku); removeEventListener("blur", blur); };
  }, [camera, gl]);
  const f = useMemo(() => new THREE.Vector3(), []), s = useMemo(() => new THREE.Vector3(), []), veil = useRef<HTMLDivElement | null>(null);
  useFrame((_, dt) => clockTick(dt), -1);   // first in every frame: the wake-aware dt (src/wake.ts)
  useFrame(() => {
    const K = NAV.keys, sp = Math.min(frameDt(), 0.25) * 12;   // 0.25: walking keeps half its speed at 2 frames a second (was 0.05: ten times slower); a paused tab cannot jump him, blur clears the keys
    if (K.size) { moved();
      fly(f, NAV.pitch); s.set(Math.cos(NAV.yaw), 0, -Math.sin(NAV.yaw));
      if (K.has("w") || K.has("arrowup")) NAV.pos.addScaledVector(f, sp);
      if (K.has("s") || K.has("arrowdown")) NAV.pos.addScaledVector(f, -sp);
      if (K.has("d") || K.has("arrowright")) NAV.pos.addScaledVector(s, sp);
      if (K.has("a") || K.has("arrowleft")) NAV.pos.addScaledVector(s, -sp);
      if (K.has("e")) NAV.yaw -= sp * 0.08; if (K.has("q")) NAV.yaw += sp * 0.08;
      if (K.has("r")) NAV.pos.y += sp * 0.6; if (K.has("f")) NAV.pos.y -= sp * 0.6;   // R rises, F sinks
      keep(NAV.pos); keepFrame();   // a held key walks on: the next frame
    }
    camera.position.copy(NAV.pos);
    camera.rotation.set(NAV.pitch, NAV.yaw, 0, "YXZ"); // no roll
    const near = Math.max(THREE.MathUtils.smoothstep(Math.hypot(NAV.pos.x, NAV.pos.z) / WALK, 0.78, 1.0), THREE.MathUtils.smoothstep(NAV.pos.y / TOP, 0.75, 1.0));
    if (!veil.current) veil.current = document.querySelector<HTMLDivElement>(".veil"); if (veil.current) veil.current.style.opacity = (near * 0.6).toFixed(3);
  });
  return null;
}

// ---------------------------------------------------------------- forward that follows the view: flat until he looks clearly up or down
const DEAD = 15 * Math.PI / 180;
function fly(v: THREE.Vector3, pitch: number) {
  const p = Math.abs(pitch) < DEAD ? 0 : pitch - Math.sign(pitch) * DEAD;   // a dead zone, so walking with a slight downward look never sinks him
  v.set(-Math.sin(NAV.yaw) * Math.cos(p), Math.sin(p), -Math.cos(NAV.yaw) * Math.cos(p));
}

// ---------------------------------------------------------------- go-in focus and an exact-pose back stack (his 07:17 words: focus on one thing)
type Pose = { pos: [number, number, number]; yaw: number; pitch: number };
type Entry = { pose: Pose; id: string | null; obj: THREE.Object3D | null };
const FOCUS: { id: string | null; obj: THREE.Object3D | null } = { id: null, obj: null };
const STACK: Entry[] = [];
let GLIDE: { from: Pose; to: Pose; t0: number; dur: number; home?: boolean } | null = null;   // t0 = wall clock at the start: a glide lands in dur seconds at any frame rate (C93)
let SLOW = false, SLOW_FR = false, SLOW_DT = 0.016, LONG_AT = -1e9;   // body.slow while frames come slower than about 8 a second: no slide on the drawer then, so it is never seen half out (C93)
// MT-Rest: at rest the 3D canvas draws no frames, so its frame time cannot tell a busy main thread; a main-thread task of 120 ms or more
// (the browser's own longtask report, no timer at rest) also means slow, for 1.5 s after the last one
const setSlow = () => { const v = SLOW_FR || performance.now() - LONG_AT < 1500; if (v !== SLOW) { SLOW = v; document.body.classList.toggle("slow", v); } };
addTail(() => { SLOW_FR = false; SLOW_DT = 1 / 60; setSlow(); });   // the loop stopped: frame time no longer speaks, only long tasks do
try { new PerformanceObserver((l) => { if (l.getEntries().some((e) => e.duration >= 120)) { LONG_AT = performance.now(); setSlow(); setTimeout(setSlow, 1600); } }).observe({ type: "longtask" }); } catch { /* no longtask support: frames only */ }
const poseNow = (): Pose => ({ pos: NAV.pos.toArray() as [number, number, number], yaw: NAV.yaw, pitch: NAV.pitch });
const drawingOn = () => document.querySelector(".bubble-draw")?.textContent === "Drawing: on";
let LANDED_AT = 0;   // wall clock of the frame the last glide landed in
let LANDED_DUE = 0;   // row 16: when the last glide was timed to land (its t0 + dur), for the probe's timing row: a slow frame on a loaded box lands it later
const glideTo = (to: Pose) => { GLIDE = { from: poseNow(), to, t0: performance.now(), dur: 0.7 }; wake(); };
function back() {
  if (document.querySelector(".reader")) return;
  const e = STACK.pop(); if (!e) return;
  FOCUS.id = e.id; FOCUS.obj = e.obj; glideTo(e.pose); bump();
}
// MT-Narrow4 Home (manager 21:18, MT-Check7 R15): Home is the start seat, one fixed place; it glides there like every other move, never a cut, in about
// the time Enter-goes-there takes (bubbleai GLIDE_S 1.4 s), turning the shorter way; a second press while that glide runs changes nothing. On arrival
// "bubble:home-landed" (bubblemake says how many of his things are outside the view and which way).
const HOME_S = 1.4;
// R20 (manager 21:48, MT-Check7): when Home lands no thing is cut by the view's edge if a turn of at most 6° from the seat avoids it: each thing ends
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
function home() { STACK.length = 0; FOCUS.id = null; FOCUS.obj = null;
  if (!GLIDE?.home) { const y0 = Number(q.get("yaw") ?? 0) * Math.PI / 180; let yaw = y0; while (yaw - NAV.yaw > Math.PI) yaw -= 2 * Math.PI; while (yaw - NAV.yaw < -Math.PI) yaw += 2 * Math.PI;
    GLIDE = { from: poseNow(), to: { pos: [0, EYE, 0], yaw: homeYaw(yaw), pitch: -0.12 }, t0: performance.now(), dur: HOME_S, home: true }; }
  MOVED = false; dispatchEvent(new Event("bubble:home")); bump(); wake(); }
/** C91 stage C: a room change (a gate's #room= link, Back, any hash change). Going in, he lands at the new room's seat with nothing in focus;
 *  the room he left keeps his exact view on ROOM_BACK, so Back (the hash returning to that room) puts him back exactly there. The in-room
 *  focus stack belongs to one room and is cleared. A pose set by code, as __bubbleNav.set does (SET_MOVE), so no motion cue is raised. */
const ROOM_BACK: { key: string; pose: Pose }[] = [];
function roomChanged(from: string, to: string) {
  const prev = ROOM_BACK[ROOM_BACK.length - 1];
  const pose = prev && prev.key === to ? ROOM_BACK.pop()!.pose : (ROOM_BACK.push({ key: from, pose: poseNow() }), null);
  STACK.length = 0; FOCUS.id = null; FOCUS.obj = null; GLIDE = null; SET_MOVE = true;
  if (pose) { NAV.pos.fromArray(pose.pos); NAV.yaw = pose.yaw; NAV.pitch = pose.pitch; } else seat();
  bump(); wake();
}
/** MT-AIBubble (briefs/MT-AIBubble.md A4): the AI page part reads his pose and focus, and glides through set() frame by frame (it stops on any input of his). */
(window as unknown as { __bubbleNav: object }).__bubbleNav = { pose: poseNow, set: (p: Pose) => { GLIDE = null; SET_MOVE = true; NAV.pos.fromArray(p.pos); keep(NAV.pos); NAV.yaw = p.yaw; NAV.pitch = p.pitch; wake(); }, focus: () => FOCUS.id, locked: () => NAV.locked, gliding: () => !!GLIDE, back };   // back: row 14 P3, I on the thing he is in
/** A note card carries a canvas texture with its words; a model has nothing to read. */
const isNote = (o: THREE.Object3D | null) => { let yes = false; o?.traverse((x) => { const m = (x as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined; if (m && !Array.isArray(m) && (m.map as THREE.CanvasTexture | null)?.isCanvasTexture) yes = true; }); return yes; };
let bump = () => {};
const thingOf = (o: THREE.Object3D | null) => { for (let x = o; x; x = x.parent) if (x.userData?.thing) return x; return null; };

/** MT-Narrow5 row 9: the notes the AI gathered beside the thing in focus (ids); drawn at full strength with it while he is there. */
let GATHERED = new Set<string>();
/** MT-Narrow5 row 9: the pose that frames several things whole, side by side (upper three quarters, as poseFor; wide enough across), facing them
 *  from where he stands now. */
function poseForGroup(objs: THREE.Object3D[], fovDeg: number, aspect: number): Pose {
  const box = new THREE.Box3(); for (const o of objs) box.expandByObject(o);
  const c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3()), h = Math.max(size.y * 0.75, 1.5), cy = box.max.y - h / 2;
  const v = new THREE.Vector2(NAV.pos.x - c.x, NAV.pos.z - c.z); if (v.lengthSq() < 1e-4) v.set(Math.sin(NAV.yaw), Math.cos(NAV.yaw)); v.normalize();
  const across = Math.abs(size.x * v.y) + Math.abs(size.z * v.x), depth = Math.abs(size.x * v.x) + Math.abs(size.z * v.y), t = Math.tan((fovDeg * Math.PI) / 360);
  const d = Math.max(h / 0.7 / 2 / t, across / 0.86 / 2 / (t * aspect)) + depth / 2;
  const p = new THREE.Vector3(c.x + v.x * d, cy, c.z + v.y * d); keep(p);
  let yaw = Math.atan2(-(c.x - p.x), -(c.z - p.z)); while (yaw - NAV.yaw > Math.PI) yaw -= 2 * Math.PI; while (yaw - NAV.yaw < -Math.PI) yaw += 2 * Math.PI;
  const pitch = THREE.MathUtils.clamp(Math.atan2(cy - p.y, Math.hypot(c.x - p.x, c.z - p.z)), -Math.PI / 3, Math.PI / 3);
  return { pos: p.toArray() as [number, number, number], yaw, pitch };
}
// OB-12 (his 11-24 08:17: "some of the objects I want to be in my field view ... a big representation of this object"; overnight row 7): a tile he
// goes into takes as much of the window as it can while staying whole and clear of the buttons and any standing line: the largest box of the
// tile's own shape (its paper slabs, a drawing beside it included) that keeps 14 px from the window edge and from every lid (fillLids), placed
// nearest the window's centre. Tiles always
// face the view plane (turnFaces), so a level view at distance D shows the tile at its world size / D. A model keeps poseFor's framing.
const FILL_M = 14;
/** Every box on screen a tile he goes into must stay clear of: the buttons (Home, ‹ Back, a chip, Draw), the caption, a standing line, the
 *  "where you are" words; ‹ Back is not drawn yet when he goes in, so its place beside Home is held; a made thing's made line holds the top. */
function fillLids(made: boolean): number[][] {
  const out: number[][] = [];
  for (const e of document.querySelectorAll<HTMLElement>(".homebtn, .bubble-draw, .crumbs b, .caption, .make-line, .made-line, .bubble-ai-say")) {
    const cs = getComputedStyle(e); if (cs.display === "none" || !e.textContent || (!e.matches(".caption, .homebtn, .bubble-draw, .crumbs b") && Number(cs.opacity) < 0.05)) continue;
    const q = e.getBoundingClientRect(); if (q.width < 1 || q.height < 1) continue;
    out.push([q.left, q.top, q.right, q.bottom]);
    if (e.matches(".homebtn:not(.bubble-ai-chip):not(.seatchip)") && q.left < 60 && !document.querySelector('.homebtn[title^="Back to where you were"]')) out.push([q.left + 90, q.top, q.left + 200, q.bottom]);
  }
  if (made) out.push([innerWidth * 0.15, 0, innerWidth * 0.85, 50]);
  return out;
}
/** The largest box of the tile's shape (aspect = width / height) that fits the window less FILL_M and keeps FILL_M from every lid; of the places
 *  it fits, the one nearest the window's centre. Height in px and centre, or null. */
function fillBox(aspect: number, lids: number[][]): { h: number; cx: number; cy: number } | null {
  const W = innerWidth, H = innerHeight, M = FILL_M;
  const at = (h: number) => { const w = h * aspect; if (w > W - 2 * M || h > H - 2 * M) return null; let best: { h: number; cx: number; cy: number; d: number } | null = null;
    for (let cy = M + h / 2; cy <= H - M - h / 2 + 0.01; cy += 6) for (let cx = M + w / 2; cx <= W - M - w / 2 + 0.01; cx += 6) {
      const l = cx - w / 2 - M, t = cy - h / 2 - M, r = cx + w / 2 + M, b = cy + h / 2 + M;
      if (lids.some((o) => o[0] < r && o[2] > l && o[1] < b && o[3] > t)) continue;
      const d = Math.hypot(cx - W / 2, cy - H / 2); if (!best || d < best.d) best = { h, cx, cy, d }; }
    return best; };
  let lo = 40, hi = Math.min(H - 2 * M, (W - 2 * M) / aspect), got = at(lo); if (!got) return null;
  for (let k = 0; k < 9; k++) { const mid = (lo + hi) / 2, g = at(mid); if (g) { lo = mid; got = g; } else hi = mid; }
  return got;
}
function fillPose(obj: THREE.Object3D, fovDeg: number): Pose | null {
  let face: THREE.Object3D | null = null; obj.traverse((o) => { if (!face && o.userData?.pivot !== undefined) face = o; }); if (!face) return null;
  const fg = face as THREE.Object3D; fg.updateWorldMatrix(true, true); const inv = fg.matrixWorld.clone().invert(), lb = new THREE.Box3(), mb = new THREE.Box3();
  fg.traverse((o) => { const m = o as THREE.Mesh, g = m.geometry as THREE.BoxGeometry | undefined; if (!m.isMesh || g?.type !== "BoxGeometry" || g.parameters.depth !== 0.03) return;
    if (!g.boundingBox) g.computeBoundingBox(); lb.union(mb.copy(g.boundingBox!).applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld))); });
  if (lb.isEmpty()) return null;
  const P = fg.localToWorld(lb.getCenter(new THREE.Vector3())), sz = lb.getSize(new THREE.Vector3()), W = innerWidth, H = innerHeight, asp = W / Math.max(H, 1), tn = Math.tan((fovDeg * Math.PI) / 360);
  const fb = fillBox(sz.x / sz.y, fillLids(!!obj.userData?.made)); if (!fb) return null;
  const D = (sz.y * H) / (2 * fb.h * tn), xc = (2 * fb.cx) / W - 1, yc = 1 - (2 * fb.cy) / H;   // the box's centre in NDC
  const v = new THREE.Vector2(NAV.pos.x - P.x, NAV.pos.z - P.z); if (v.lengthSq() < 1e-4) v.set(Math.sin(NAV.yaw), Math.cos(NAV.yaw)); v.normalize();
  const fwd = new THREE.Vector3(-v.x, 0, -v.y), right = new THREE.Vector3(v.y, 0, -v.x);   // the view's right at this yaw
  const p = P.clone().addScaledVector(fwd, -D).addScaledVector(right, -xc * D * tn * asp); p.y -= yc * D * tn;
  const kept = p.clone(); keep(kept, obj.userData?.thing ?? null); if (kept.distanceToSquared(p) > 1e-4) return null;
  let yaw = Math.atan2(v.x, v.y); while (yaw - NAV.yaw > Math.PI) yaw -= 2 * Math.PI; while (yaw - NAV.yaw < -Math.PI) yaw += 2 * Math.PI;
  return { pos: p.toArray() as [number, number, number], yaw, pitch: 0 };
}
// The tile he goes into can change size once it is in focus (its focused face, the seat word boost, the caption): the fit is measured again
// 150 ms, 700 ms and 1.5 s after going in and the glide re-aimed when it moved, so it lands filling the view as it is then drawn.
let FILL_T: number[] = [];
function refit(fovOf: () => number) { for (const t of FILL_T) clearTimeout(t);
  FILL_T = [150, 700, 1500].map((ms) => window.setTimeout(() => { const o = FOCUS.obj, id = FOCUS.id; if (!o || o.userData?.kind === "model") return;
    const p = fillPose(o, fovOf()), to = GLIDE?.to ?? poseNow(); if (!p || FOCUS.id !== id) return;
    if (Math.hypot(p.pos[0] - to.pos[0], p.pos[1] - to.pos[1], p.pos[2] - to.pos[2]) > 0.05 || Math.abs(p.yaw - to.yaw) > 0.004) glideTo(p); }, ms)); }
/** The pose that puts the thing at about 70% of the view height, facing it from where he stands now (a model; a tile when OB-12's fill cannot). */
function poseFor(obj: THREE.Object3D, fovDeg: number): Pose {
  if (FILL_ON && obj.userData?.kind !== "model") { const f = fillPose(obj, fovDeg); if (f) return f; }
  // row 16 (manager 04:38): a thing Make drew (a diagram, a picture) has no pole to leave out: its box is everything it draws (its paper, the face
  // drawn beside it included) and it is framed whole like a model, so its foot stays clear of Home, ‹ Back and the Esc line
  let paper: THREE.Box3 | null = null;
  if (obj.userData?.made && obj.userData?.kind !== "model") { obj.updateWorldMatrix(true, true); const pb = new THREE.Box3();
    obj.traverse((o) => { const m = o as THREE.Mesh, g = m.geometry as THREE.BoxGeometry | undefined; if (m.isMesh && m.visible && g?.type === "BoxGeometry" && g.parameters.depth === 0.03) pb.expandByObject(m); });
    if (!pb.isEmpty()) paper = pb; }
  const box = paper ?? new THREE.Box3().setFromObject(obj), c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
  const whole = obj.userData?.kind === "model" || !!paper;                    // a model is framed whole with its base, clear of the bottom pill (outside look 11:48)
  const top = box.max.y, h = whole ? size.y : Math.max(size.y * 0.75, 1.5);   // a card stands on a pole: frame its upper three quarters
  const cy = whole ? c.y - h * 0.05 : top - h / 2, d = (h / (whole ? 0.6 : 0.7)) / 2 / Math.tan((fovDeg * Math.PI) / 360) + Math.max(size.x, size.z) / 2;
  const v = new THREE.Vector2(NAV.pos.x - c.x, NAV.pos.z - c.z); if (v.lengthSq() < 1e-4) v.set(Math.sin(NAV.yaw), Math.cos(NAV.yaw)); v.normalize();
  const p = new THREE.Vector3(c.x + v.x * d, cy, c.z + v.y * d); keep(p);
  let yaw = Math.atan2(-(c.x - p.x), -(c.z - p.z)); while (yaw - NAV.yaw > Math.PI) yaw -= 2 * Math.PI; while (yaw - NAV.yaw < -Math.PI) yaw += 2 * Math.PI;
  const pitch = THREE.MathUtils.clamp(Math.atan2(cy - p.y, Math.hypot(c.x - p.x, c.z - p.z)), -Math.PI / 3, Math.PI / 3);
  return { pos: p.toArray() as [number, number, number], yaw, pitch };
}

function Focus({ things, onFade, onMoved }: { things: React.RefObject<THREE.Group | null>; onFade: (focused: boolean) => void; onMoved: () => void }) {
  const { camera, gl, scene } = useThree();
  const [, setN] = useState(0);
  useEffect(() => { bump = () => { setN((n) => n + 1); onFade(!!FOCUS.id); wake(); }; return () => { bump = () => {}; }; }, [onFade]);
  useEffect(() => {
    const el = gl.domElement, rc = new THREE.Raycaster(), ndc = new THREE.Vector2(), fov = () => (camera as THREE.PerspectiveCamera).fov;
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || drawingOn()) { CLICK = null; return; }
      const r = el.getBoundingClientRect(); ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); rc.setFromCamera(ndc, camera);
      const hit = things.current ? rc.intersectObject(things.current, true)[0] : undefined;
      const wall = rc.intersectObjects(scene.children.filter((c) => c !== things.current), true)[0];
      const obj = hit && (!wall || hit.distance <= wall.distance) ? thingOf(hit.object) : null;
      CLICK = { x: e.clientX, y: e.clientY, obj, was: !!obj && obj.userData.thing === FOCUS.id };
    };
    const up = (e: PointerEvent) => {
      const c = CLICK; if (!c || !c.obj || c.was || Math.hypot(e.clientX - c.x, e.clientY - c.y) >= 5 || drawingOn()) return;
      STACK.push({ pose: poseNow(), id: FOCUS.id, obj: FOCUS.obj });
      FOCUS.id = c.obj.userData.thing; FOCUS.obj = c.obj; glideTo(poseFor(c.obj, (camera as THREE.PerspectiveCamera).fov)); if (FILL_ON) refit(fov); bump();
    };
    GO_IN = (id: string) => { let obj: THREE.Object3D | null = null; things.current?.traverse((o) => { if (!obj && o.userData?.thing === id) obj = o; }); if (!obj || FOCUS.id === id) return;
      STACK.push({ pose: poseNow(), id: FOCUS.id, obj: FOCUS.obj }); FOCUS.id = id; FOCUS.obj = obj; glideTo(poseFor(obj, (camera as THREE.PerspectiveCamera).fov)); if (FILL_ON) refit(fov); bump(); };
    // MT-InRoom N4: a drawing stood beside (or taken from) the thing in focus; frame the thing again so both stay whole
    const reframe = () => { if (FOCUS.obj) glideTo(poseFor(FOCUS.obj, (camera as THREE.PerspectiveCamera).fov)); };
    // MT-Narrow5 row 9: the AI gathered notes beside the thing in focus: they stay at full strength with it, and one glide frames them all whole
    const gathered = (e: Event) => { const ids = (e as CustomEvent<{ ids: string[] }>).detail?.ids ?? []; GATHERED = new Set(ids); if (!ids.length || !FOCUS.obj) return;
      const objs: THREE.Object3D[] = [FOCUS.obj]; things.current?.traverse((o) => { if (o.userData?.thing && ids.includes(o.userData.thing)) objs.push(o); });
      const c = camera as THREE.PerspectiveCamera; glideTo(poseForGroup(objs, c.fov, c.aspect)); };
    el.addEventListener("pointerdown", down, { capture: true }); addEventListener("pointerup", up); addEventListener("bubble:reframe", reframe); addEventListener("bubble:gathered", gathered);
    return () => { el.removeEventListener("pointerdown", down, { capture: true }); removeEventListener("pointerup", up); removeEventListener("bubble:reframe", reframe); removeEventListener("bubble:gathered", gathered); };
  }, [camera, gl, scene]);
  // MT-Rest: no polls at rest. What used to run on timers (each thing's sphere and the shadow signature every 700 ms, the seat side every 150 ms)
  // runs on frames while something moves, and once more when the loop stops (r3f addTail), so its last state is never missed.
  // shadows are drawn again only when a thing appears, loads or moves (a full scene pass per frame made the 6 MB brain model crawl)
  const fade = useRef(1), still = useRef(false), fr = useMemo(() => new THREE.Frustum(), []), pm = useMemo(() => new THREE.Matrix4(), []), sp = useMemo(() => new THREE.Sphere(), []);
  const scanAt = useRef({ sph: -1e9, seat: -1e9, sig: "" });
  const scan = (all: boolean) => {
    const now = performance.now(), at = scanAt.current;
    if (all || now - at.sph >= 700) { at.sph = now;
      const g = things.current; if (g) { const parts: string[] = []; let meshes = 0;
        g.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes++; if (o.userData?.thing) parts.push(o.userData.thing + ":" + o.position.x.toFixed(1) + "," + o.position.z.toFixed(1)); });
        const sig = parts.join("|") + "#" + meshes; if (sig !== at.sig) { at.sig = sig; onMoved(); }
        const out: typeof SPHERES = []; const box = new THREE.Box3(), sph = new THREE.Sphere();
        g.traverse((o) => { if (!o.userData?.thing) return; box.setFromObject(o); if (box.isEmpty()) return; box.getBoundingSphere(sph); out.push({ id: o.userData.thing, c: sph.center.toArray() as [number, number, number], r: Math.min(sph.radius, 6) }); });
        SPHERES = out; } }
    if (all || now - at.seat >= 120) { at.seat = now;
      pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); fr.setFromProjectionMatrix(pm);
      const seen = SPHERES.some((t) => fr.intersectsSphere(sp.set(new THREE.Vector3(...t.c), t.r))), atSeat = Math.hypot(NAV.pos.x, NAV.pos.z) < 3;
      const right = -NAV.pos.x * Math.cos(NAV.yaw) + NAV.pos.z * Math.sin(NAV.yaw) > 0;   // seat vector · his right vector
      SEAT_SIDE = seen || atSeat || GLIDE ? null : right ? "right" : "left";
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
      if (t >= 1) { const wasHome = GLIDE.home; NAV.pos.fromArray(b.pos); NAV.yaw = b.yaw; NAV.pitch = b.pitch; LANDED_DUE = GLIDE.t0 + GLIDE.dur * 1000; GLIDE = null; LANDED_AT = performance.now(); if (wasHome) setTimeout(() => dispatchEvent(new Event("bubble:home-landed")), 0); }   // land on the exact pose; the time is read by the probes (C93)
      else { NAV.pos.set(a.pos[0] + (b.pos[0] - a.pos[0]) * k, a.pos[1] + (b.pos[1] - a.pos[1]) * k, a.pos[2] + (b.pos[2] - a.pos[2]) * k); NAV.yaw = a.yaw + (b.yaw - a.yaw) * k; NAV.pitch = a.pitch + (b.pitch - a.pitch) * k; }
      camera.position.copy(NAV.pos); camera.rotation.set(NAV.pitch, NAV.yaw, 0, "YXZ");
      if (GLIDE) keepFrame();   // on its way: the next frame; the landing frame is the last one
    }
    // everything but the focused thing whitens into the cloud; it all comes back on Back
    const goal = FOCUS.id ? 0.08 : 1; fade.current += (goal - fade.current) * Math.min(1, dt * 6); if (Math.abs(goal - fade.current) < 0.002) fade.current = goal; else keepFrame();
    // Stage A (his first minute, 12-04): the note he was in stays at full strength while the rest comes back; it used to drop to the faded 8% the instant Esc cleared the focus and rise with the others
    if (FOCUS.id) LEFT_ID = FOCUS.id; else if (fade.current === 1) LEFT_ID = null;
    if (NAV.pos.distanceToSquared(LASTPOS) > 1e-8) { WALK_AT = performance.now(); if (!gliding && !SET_MOVE) HIS_AT = WALK_AT; LASTPOS.copy(NAV.pos); } SET_MOVE = false;
    const mg = FLOOR_ON || performance.now() - HIS_AT < 350 ? 1 : 0;   /* his own movement only: a chip or AI glide shows no floor pattern (manager 12:19) */ MOTION += (mg - MOTION) * Math.min(1, dt * (mg ? 5 : 1.6)); if (!mg && MOTION < 0.003) MOTION = 0;
    if (MOTION !== mg || (mg && !FLOOR_ON)) keepFrame();   // the floor pattern fades in and out to its end, and the 350 ms after his last move are watched
    LINES.value = fade.current * MOTION * (FLOOR_ON ? 1 : 0.7);
    scanRef.current(false);
    // MT-Narrow5 row 1 (C95): quiet after Home ends the moment the pose leaves the landing (drag, turn, walk, wheel, a glide, going to a thing):
    // full strength in this same frame; while he rests there, the quiet things ease to QUIET_K in about 250 ms
    const left = (p: Pose) => !!FOCUS.id || !!GLIDE || Math.abs(NAV.yaw - p.yaw) > 1e-5 || Math.abs(NAV.pitch - p.pitch) > 1e-5 || NAV.pos.distanceToSquared(new THREE.Vector3(...p.pos)) > 1e-8;
    if (HOME_REST && left(HOME_REST)) HOME_REST = null;   // D7 a: he no longer rests at the Home seat (a resize no longer re-settles anything)
    if (QUIET) {
      if (left(QUIET.pose)) { QUIET = null; QK = 1; }
      else { QK += (QUIET_K - QK) * Math.min(1, dt * 12); if (Math.abs(QK - QUIET_K) < 0.003) QK = QUIET_K; else keepFrame(); } }
    const g = things.current; if (!g) return;
    const qsig = QUIET ? QK : -1; if (qsig !== QSIG) { QSIG = qsig; still.current = false; }
    // Look lane line 6: a card cut by the screen edge eases out (see edgeStrengths); never for the thing he is in, nor during a glide
    camera.updateMatrixWorld(); const EDGE = FOCUS.id || GLIDE ? new Map<string, number>() : edgeStrengths(camera, document.documentElement.clientWidth, document.documentElement.clientHeight); let esig = 0; for (const [, v] of EDGE) esig += Math.round(v * 50);
    if (esig !== ESIG) { ESIG = esig; still.current = false; }
    if (fade.current === 1 && !FOCUS.id) { if (still.current) return; still.current = true; } else still.current = false;   // idle: no pass per frame
    let lo = 1, hi = 0; const drawn = new Map<string, number>();
    g.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined; if (!m) return;
      const id = thingOf(o)?.userData.thing as string | undefined, mine = !!id && (FOCUS.id ? (id === FOCUS.id || GATHERED.has(id)) : id === LEFT_ID), f = mine ? 1 : fade.current, qk = (QUIET && id && QUIET.ids.has(id) ? QK : 1) * (!mine && id ? EDGE.get(id) ?? 1 : 1);
      for (const mm of Array.isArray(m) ? m : [m]) {
        const u = mm.userData as { o0?: number; t0?: boolean }; if (u.o0 === undefined) { u.o0 = mm.opacity; u.t0 = mm.transparent; }
        const want = f < 0.999 || qk < 0.999 ? true : !!u.t0; if (mm.transparent !== want) { mm.transparent = want; mm.needsUpdate = true; }
        const k = (mm as THREE.MeshBasicMaterial).map ? f * f * f : f; mm.opacity = u.o0 * k * qk; if (!mine) { lo = Math.min(lo, u.o0 * k); hi = Math.max(hi, u.o0 * k); }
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
    (window as unknown as { __focus: () => object }).__focus = () => {
      const o = FOCUS.obj; let frac = 0;
      if (o) { const b = new THREE.Box3().setFromObject(o), ys: number[] = [];
        for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y + (b.max.y - b.min.y) * 0.25, b.max.y]) for (const z of [b.min.z, b.max.z]) ys.push(new THREE.Vector3(x, y, z).project(camera).y);
        frac = Math.round(((Math.max(...ys) - Math.min(...ys)) / 2) * 100) / 100; }
      return { id: FOCUS.id, stack: STACK.length, gliding: !!GLIDE, landedAt: LANDED_AT, landedDue: LANDED_DUE, others: FADE_SEEN, focusedHeightOfView: frac, pose: poseNow() };
    };
    // MT-Narrow5 row 1: on a Home landing, the things the page's own measure finds not whole are kept as the quiet set with the landing pose
    const landed = () => {
      const probe = (window as unknown as { __bubbleThingsProbe?: () => { things: { id: string; owner?: string; whole?: boolean; free?: boolean }[] } }).__bubbleThingsProbe;
      if (!probe || FOCUS.id || GLIDE) return; camera.updateMatrixWorld();
      const ids = new Set<string>(); for (const t of probe().things) if (!(t.free ?? t.whole)) ids.add(t.owner ?? t.id);   // row 3: whole in the free view (Home button, standing line)
      HOME_REST = poseNow(); QUIET = ids.size ? { ids, pose: HOME_REST } : null; QK = 1; wake();
    };
    // D7 a (manager ruling on MT-Check10): a resize while he rests at the Home seat re-settles both for the new size, once the camera has taken it:
    // bubblemake recounts its "N more" line, then the quiet set is measured again with the line standing (as on a landing). Until then the old
    // quiet stays; away from the seat a resize changes nothing here (his drag, turn, walk or focus already ended the quiet).
    let resizeT = 0;
    const resized = () => { if (!HOME_REST) return; clearTimeout(resizeT);
      resizeT = window.setTimeout(() => { if (!HOME_REST || FOCUS.id || GLIDE) return; dispatchEvent(new Event("bubble:home-resettle")); setTimeout(landed, 0); }, 300); };
    (window as unknown as { __bubbleQuiet: () => object }).__bubbleQuiet = () => ({ on: !!QUIET, k: Math.round(QK * 1000) / 1000, quiet: QUIET ? [...QUIET.ids] : [], drawn: Object.fromEntries([...DRAWN].map(([k, v]) => [k, Math.round(v * 1000) / 1000])) });
    const landedLater = () => setTimeout(landed, 0);   // after bubblemake has put its count line up (its box is part of the free view)
    addEventListener("bubble:home-landed", landedLater); addEventListener("resize", resized);
    return () => { clearTimeout(resizeT); removeEventListener("bubble:home-landed", landedLater); removeEventListener("resize", resized); };
  }, [camera]);
  return null;
}
let CLICK: { x: number; y: number; obj: THREE.Object3D | null; was: boolean } | null = null;
let GO_IN: (id: string) => void = () => {};
let SEAT_SIDE: "left" | "right" | null = null;
/** When nothing is in view, a chip on the side where the seat lies; a click glides him there (his click, never an automatic turn). */
function SeatChip() {
  const [side, setSide] = useState<typeof SEAT_SIDE>(null);
  useEffect(() => { const h = () => setSide(SEAT_SIDE); h(); addEventListener("bubble:ui", h); return () => removeEventListener("bubble:ui", h); }, []);   // MT-Rest: on the scan, not a 150 ms poll
  if (!side) return null;
  const go = () => { STACK.length = 0; FOCUS.id = null; FOCUS.obj = null; const y0 = Number(q.get("yaw") ?? 0) * Math.PI / 180; let yaw = y0; while (yaw - NAV.yaw > Math.PI) yaw -= 2 * Math.PI; while (yaw - NAV.yaw < -Math.PI) yaw += 2 * Math.PI; glideTo({ pos: [0, EYE, 0], yaw, pitch: -0.12 }); bump(); };
  return <button className="homebtn seatchip" data-side={side} onClick={go} title="Back to where you started"
    style={{ top: "50%", bottom: "auto", transform: "translateY(-50%)", ...(side === "left" ? { left: 18 } : { left: "auto", right: 18 }) }}>{side === "left" ? "‹ seat" : "seat ›"}</button>;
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

// ---------------------------------------------------------------- 2. the ring map: where he is, where he looks, where things are; a dot goes in
function RingMap() {
  const [, tick] = useState(0);
  useEffect(() => { const h = () => tick((n) => n + 1); addEventListener("bubble:ui", h); return () => removeEventListener("bubble:ui", h); }, []);   // MT-Rest: on the scan (frames + loop stop), not a 100 ms poll
  const S = 156, C = S / 2, k = (C - 8) / R, X = (x: number) => C + x * k, Y = (z: number) => C + z * k;
  const px = X(NAV.pos.x), py = Y(NAV.pos.z), fx = -Math.sin(NAV.yaw), fz = -Math.cos(NAV.yaw), half = 31 * Math.PI / 180, L = 26;
  const ray = (a: number) => { const c = Math.cos(a), s2 = Math.sin(a); return [px + (fx * c - fz * s2) * L, py + (fz * c + fx * s2) * L]; };
  const [l1, l2] = [ray(half), ray(-half)];
  // MT-InRoom (audit 10:25, manager 10:27): shown only while he moves or when nothing is in view, never in focus; at rest and in focus exactly 0
  // MT-Room2 S5: a glide is not his movement, so the map shows for his own moves only and is gone within 1 s of a glide ending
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
      {SPHERES.map((t) => <circle key={t.id} cx={X(t.c[0])} cy={Y(t.c[2])} r={5} fill={t.id === FOCUS.id ? "#2b2a27" : "#8a857b"} style={{ cursor: "pointer" }} onClick={() => GO_IN(t.id)}><title>{t.id}</title></circle>)}
      <circle cx={px} cy={py} r={4.5} fill="#ffffff" stroke="#2b2a27" strokeWidth={2} />
    </svg>
  );
}
let FADE_SEEN = { lo: 1, hi: 1 };
// MT-Narrow5 row 1 (manager 22:2x ruling on MT-Check8 b2, C95): after Home lands at the seat and he rests there, every thing not whole in view is
// drawn quiet, about a quarter strength, so it reads as "more this way", never as a cut tile; whole things are untouched. His drag, turn, walk,
// wheel, any glide or going to a thing puts everything back to full strength at once; a resize while he rests there measures the set again (D7 a).
// No new element; a quiet thing still takes a click.
const QUIET_K = 0.25;
let ESIG = -1;   // the edge strengths as of the last fade pass (a change re-runs the pass)
let QUIET: { ids: Set<string>; pose: Pose } | null = null, QK = 1, QSIG = -1;
let HOME_REST: Pose | null = null;   // D7 a: the Home landing pose while he rests there (set on every landing, quiet or not)
let LEFT_ID: string | null = null;   // the thing he just came out of: held at full strength until the rest has come back
let DRAWN = new Map<string, number>();   // each thing's drawn strength (0-1) as of the last fade pass, for the probes

// ---------------------------------------------------------------- B3 drawer + B6 reader
/** The header: a Spaces room by its path; a room key that is not a Spaces folder (Markets/Medical-imaging) in its own words (MT-Market). */
const crumbsOf = (room: Room) => { const k = roomKeyFromHash(); return k && !ROOMS.index.has(k) ? k.split("/").map((s) => s.replace(/-/g, " ")).join(" › ") : room.path.map((s) => s.replace(/-/g, " ")).join(" › ") || "All spaces"; };
/** A key that is not a Spaces folder (Markets/Medical-imaging) is its own empty room, never a fall-back to Thinking/Brain:
 *  its things live in <key>/Bubble, so his real Thinking/Bubble is never read or written by mistake (MT-Market, manager 10:23). */
function roomNow(): Room { let k = roomKeyFromHash(); if (k === null) k = "Thinking/Brain"; const r = ROOMS.index.get(k); if (r) return r;
  const path = k.split("/").filter(Boolean); return { key: k, path, name: path[path.length - 1] ?? k, files: [], children: [], parent: null, origin: new THREE.Vector3(), home: { pos: new THREE.Vector3(), target: new THREE.Vector3() } }; }
/** The room key the things layer reads: a Spaces room as before (Thinking/Brain → Thinking/Bubble); any other key → <key>/Bubble. */
const thingsKey = (room: Room) => (ROOMS.index.has(room.key) ? room.key : room.key + "/Bubble");
/** A written note's row reads as its tile: its words (the tile shows the start of them), on one line. */
const hisTitle = (t: string) => t.replace(/\s+/g, " ").trim().slice(0, 90) || "(empty note)";
function Drawer({ room, onOpen }: { room: Room; onOpen: (i: number) => void }) {
  const [open, setOpen] = useState(q.has("drawer"));
  // C93: it opens only when the pointer RESTS at the left edge (140 ms), never when it passes the edge on its way out of the window;
  // it shuts when the pointer leaves it, leaves the window, moves on in the room, or the window loses focus: it can never rest open unasked
  useEffect(() => { if (q.has("drawer")) return; let dwell = 0;
    const cancel = () => { clearTimeout(dwell); dwell = 0; }, shut = () => { cancel(); setOpen(false); };
    // rest = no move for 140 ms inside the strip (every move restarts it); not during a drag, not under the reader or a full drawing (outside read 13:40)
    const m = (e: MouseEvent) => { if (e.clientX <= 8 && !e.buttons && !document.querySelector(".reader, .drawing-full")) { clearTimeout(dwell); dwell = window.setTimeout(() => { dwell = 0; setOpen(true); }, 140); } else { cancel(); if (e.clientX > 344) setOpen(false); } };
    addEventListener("mousemove", m); document.documentElement.addEventListener("mouseleave", shut); addEventListener("blur", shut);
    return () => { cancel(); removeEventListener("mousemove", m); document.documentElement.removeEventListener("mouseleave", shut); removeEventListener("blur", shut); }; }, []);
  const bring = (f: Room["files"][number]) => dispatchEvent(new CustomEvent("megatabs:bubble-add", { detail: { room: room.key, path: `${room.key}/${f.name}` } }));
  // D7 c (manager ruling on MT-Check10): the notes he wrote with N live in the room file, not as .md files; they are counted and listed too, each row
  // in the words its tile shows, and a click goes to that note as a click on the thing does (the drawer shuts so it lands whole). The reader is unchanged.
  const [his, setHis] = useState<{ id: string; text: string }[]>([]);
  useEffect(() => { const h = (e: Event) => { const n = (e as CustomEvent<{ notes: { id: string; text: string }[] }>).detail?.notes ?? [];
      setHis((p) => (p.length === n.length && p.every((x, i) => x.id === n[i].id && x.text === n[i].text) ? p : n)); };
    addEventListener("megatabs:his-notes", h); return () => removeEventListener("megatabs:his-notes", h); }, []);
  const goTo = (id: string) => { setOpen(false); GO_IN(id); };
  // row 19 (OB-14): the room's category tags; a tag shows the things that carry it (rows in the words their tiles show), a click on one goes into it.
  // No tags in the room: the drawer is as it was. The tag picked is cleared by clicking it again or when it is gone.
  const [tagged, setTagged] = useState<{ id: string; tag: string; text: string }[]>([]), [tagOn, setTagOn] = useState<string | null>(null);
  useEffect(() => { const h = (e: Event) => { const t = (e as CustomEvent<{ things: { id: string; tag: string; text: string }[] }>).detail?.things ?? []; setTagged(t); setTagOn((o) => (o && t.some((x) => x.tag === o) ? o : null)); };
    addEventListener("megatabs:room-tags", h); return () => removeEventListener("megatabs:room-tags", h); }, []);
  const tags = [...new Set(tagged.map((t) => t.tag))].sort();
  return (
    <>
      <div className="edge" aria-hidden />
      <aside className={"drawer" + (open ? " open" : "")} aria-label="Notes of this room" onMouseLeave={() => { if (!q.has("drawer")) setOpen(false); }}>
        <div className="drawer-top"><div className="drawer-crumbs"><b>{room.path.join(" › ") || "All spaces"}</b></div></div>
        {tags.length > 0 && <section className="tags">
          <h3>Tags</h3>
          <div className="tag-list">{tags.map((t) => <button key={t} className={"tag" + (tagOn === t ? " on" : "")} onClick={() => setTagOn(tagOn === t ? null : t)}>{t} <span>{tagged.filter((x) => x.tag === t).length}</span></button>)}</div>
          {tagOn && <div className="notes tagged">{tagged.filter((x) => x.tag === tagOn).map((x) => (
            <div key={x.id} className="note-row"><button onClick={() => goTo(x.id)} title="Go to this thing">{hisTitle(x.text)}</button></div>))}</div>}
        </section>}
        <section>
          <h3>Notes in this room <span>{room.files.length + his.length}</span></h3>
          <p className="none">Click a note to bring it into the bubble. The arrow opens it to read.</p>
          <div className="notes">{room.files.map((f, i) => (
            <div key={f.id} className="note-row">
              <button onClick={() => bring(f)} title={`Bring ${f.name} into the bubble`}>{tileTitleOf(f)}</button>{/* MT-Narrow5 row 6: a row reads as its tile and the reader list do; the tooltip keeps the file name */}
              <button className="read" onClick={() => onOpen(i)} aria-label={`Read ${f.name}`}>↗</button>
            </div>))}{his.map((n) => (
            <div key={n.id} className="note-row his">
              <button onClick={() => goTo(n.id)} title="Go to this note">{hisTitle(n.text)}</button>
            </div>))}</div>
        </section>
      </aside>
    </>
  );
}

function BubbleApp() {
  const [room, setRoom] = useState<Room>(roomNow);
  const [reading, setReading] = useState<number | null>(null);
  // stable references: BubbleThings re-subscribes its window pointerup when these change, and a re-render between
  // pointerdown and pointerup (going in on a thing re-renders this app) would drop its release and leave navigation locked
  const navLock = useCallback((l: boolean) => { NAV.locked = l; }, []);
  const things = useRef<THREE.Group>(null);
  const [focused, setFocused] = useState(false);
  const [hint, setHint] = useState(true);
  // MT-Narrow3 H: an empty room's hint offers only what works there (N for a note); a room with a thing keeps today's two lines
  const [empty, setEmpty] = useState(false);
  // MT-Narrow3 W3 (his 09:46 "if we can hide as much stuff as possible, the better it is"): nothing new at rest. Only when he has turned so that no
  // thing of the room is in view (MT-Check3: "at 90 degrees the room looks empty with no cue"), the Home button he already has shows which way his
  // things are, by the shorter turn home takes (‹ Home or Home ›); in view again, plain Home. Checked 350 ms after his input ends, never on a timer.
  const [homeSide, setHomeSide] = useState<null | "left" | "right">(null);
  // MT-Narrow3 crumbs (manager 20:0x, MT-Check6's look note): the faint "where you are" line fades to nothing while any thing's box reaches under
  // it, and back to its .38 when clear, so a tile is never read through words; checked with the Home cue, after his input ends.
  const [crumbsUnder, setCrumbsUnder] = useState(false);
  useEffect(() => { let t = 0; const check = () => { clearTimeout(t); t = window.setTimeout(() => {
      const p = (window as unknown as { __bubbleThingsProbe?: () => { count: number; things: { seen?: boolean; whole?: boolean; box?: number[] }[] } }).__bubbleThingsProbe?.();
      const c = document.querySelector(".crumbs b")?.getBoundingClientRect();
      setCrumbsUnder(!!p && !!c && p.things.some((x) => x.seen && x.box && x.box[0] < c.right + 6 && x.box[2] > c.left - 6 && x.box[1] < c.bottom + 6 && x.box[3] > c.top - 6));
      if (!p || !p.count || FOCUS.id || p.things.some((x) => x.seen || x.whole)) { setHomeSide(null); return; }
      let d = Number(q.get("yaw") ?? 0) * Math.PI / 180 - NAV.yaw; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
      setHomeSide(d > 0 ? "left" : "right"); }, 350); };   // three.js yaw grows to the left
    const evs = ["pointerup", "wheel", "keyup", "bubble:moved", "bubble:home", "bubble:home-landed", "resize", "megatabs:room-things", "megatabs:landed"]; for (const e of evs) addEventListener(e, check, { passive: true });
    return () => { clearTimeout(t); for (const e of evs) removeEventListener(e, check); }; }, []);
  useEffect(() => { const h = (e: Event) => setEmpty(((e as CustomEvent<{ count: number }>).detail?.count ?? 1) === 0); addEventListener("megatabs:room-things", h); return () => removeEventListener("megatabs:room-things", h); }, []);
  useEffect(() => { const off = () => setHint(false), on = () => setHint(true);
    // MT-Room R3 (manager's yes 10:3x): any input of his but H hides the start hint; H or Home brings it back (bubble:home)
    const any = (e: Event) => { if (e instanceof KeyboardEvent && (e.key === "h" || e.key === "H" || e.key === "Home")) return; setHint(false); };
    addEventListener("bubble:moved", off); addEventListener("bubble:home", on); for (const t of ["pointerdown", "wheel", "keydown"]) addEventListener(t, any, { capture: true, passive: true });
    return () => { removeEventListener("bubble:moved", off); removeEventListener("bubble:home", on); for (const t of ["pointerdown", "wheel", "keydown"]) removeEventListener(t, any, { capture: true }); }; }, []);
  // MT-Narrow5 row 1b (manager 22:34, MT-Check8 B3, C95): a standing make line (out of view, made, AI; bubblemake's .make-line, body.making) keeps
  // its place at the bottom and the start hint stacks above it, so the two never share pixels; the AI's line already takes the hint's place alone
  const [lineH, setLineH] = useState(0);
  useEffect(() => {
    let ro: ResizeObserver | null = null, el: Element | null = null;
    const read = () => { const l = document.querySelector(".make-line"); if (l !== el) { ro?.disconnect(); el = l; if (l) { ro = new ResizeObserver(read); ro.observe(l); } }
      setLineH(l && document.body.classList.contains("making") && l.textContent ? Math.round(l.getBoundingClientRect().height) : 0); };
    const mo = new MutationObserver(read); mo.observe(document.body, { attributes: true, attributeFilter: ["class"], childList: true }); read();
    return () => { mo.disconnect(); ro?.disconnect(); }; }, []);
  // MT-Narrow5 row 8 (manager 23:5x): on a switch of the way of moving, one quiet line for 3 s in the hint's place (the caption, no new element); a
  // standing line wins: while one shows, this line is not drawn
  const [modeSay, setModeSay] = useState<string | null>(null);
  useEffect(() => { let t = 0; const h = () => { clearTimeout(t); setModeSay(MOVE_MODE === 2 ? "Move 2 · a drag walks you round what is ahead" : "Move 1 · a drag turns you where you stand"); t = window.setTimeout(() => setModeSay(null), 3000); };
    addEventListener("bubble:move-mode", h); return () => { clearTimeout(t); removeEventListener("bubble:move-mode", h); }; }, []);
  const onFade = useMemo(() => (f: boolean) => setFocused(f), []);
  // MT-Rest: a thing moved or loaded: ContactShadows renders again with a new prop (drei resets its frame count on each render, so it casts once
  // more into the same two targets); remounting it (key) made two new 1024² targets every move and never freed the old ones
  const [shadowKey, setShadowKey] = useState(0);
  const onMoved = useMemo(() => () => setShadowKey((k) => k + 1), []);
  // C91 stage C: on a room change no reader from the room he left stays open, and the view goes to the new room's seat or, on Back, to where he left it
  const roomKeyRef = useRef(room.key);
  useEffect(() => { const h = () => { const next = roomNow(); if (next.key !== roomKeyRef.current) { roomChanged(roomKeyRef.current, next.key); roomKeyRef.current = next.key; setReading(null); setText(null); } setRoom(next); };
    addEventListener("hashchange", h); return () => removeEventListener("hashchange", h); }, []);
  const openPath = (path: string) => { const name = path.replace(/^.*?\/Spaces\//, "").replace(room.key + "/", ""); const i = room.files.findIndex((f) => f.name === name || `${room.key}/${f.name}` === path); if (i >= 0) setReading(i); };
  useEffect(() => { (window as unknown as { __openMd: (p: string) => void }).__openMd = openPath; }, [room]);
  // MT-InRoom for MT-Market: a tile's own markdown (x3d.body) in the same reader, no rail; Esc closes and the view stays where it was
  const [text, setText] = useState<{ title: string; md: string; wide?: boolean } | null>(null);
  const closeText = useCallback(() => setText(null), []);
  useEffect(() => { (window as unknown as { __openText: (t: string, md: string, wide?: boolean) => void }).__openText = (title, md, wide) => setText({ title, md, wide }); }, []);
  // BubbleThings calls onOpen on a click without a drag: the first click on a thing only goes in (Focus), a click on the thing already in focus reads it
  const openRef = useRef(openPath); openRef.current = openPath;
  const openThing = useCallback((path: string) => { if (CLICK?.obj && !CLICK.was) return; openRef.current(path); }, []);
  return (
    <>
      <Canvas frameloop="demand" camera={{ fov: 62, near: 0.1, far: 400, position: [0, EYE, 0] }} gl={{ antialias: true, preserveDrawingBuffer: q.has("shot") }} dpr={[1, 2]}
        onCreated={({ gl }) => { gl.toneMapping = THREE.NeutralToneMapping; }}>
        <color attach="background" args={["#ffffff"]} />
        <fog attach="fog" args={["#fdfcfa", R * 0.35, R * 1.05]} />
        <hemisphereLight args={["#ffffff", "#ebe5da", 1.3]} />
        <directionalLight position={[14, 30, 10]} intensity={0.7} />
        <Shell />
        <Floor />
        <ContactShadows userData={{ cast: shadowKey }} position={[0, 0.02, 0]} scale={R * 1.6} resolution={1024} blur={2.4} opacity={focused ? 0.1 : 0.28} far={1.2} frames={1} color="#4d4436" />{/* far 1.2 (MT-Room2, manager 11:32): only what rests on the floor casts (the pedestal, the model base); floating tiles (lowest edge ≈ 1.8 up) cast no detached floor mark at any pose */}
        <FovFit />
        <Mover />
        <group ref={things}><Safe><BubbleThings room={thingsKey(room)} seat={SEAT} radius={R} navLock={navLock} onOpen={openThing} /></Safe><Safe><BubbleAI room={thingsKey(room)} /></Safe><Safe><BubbleMake room={thingsKey(room)} /></Safe></group>
        <Focus things={things} onFade={onFade} onMoved={onMoved} />
      </Canvas>
      <style>{".crumbs,.homebtn,.bubble-draw{opacity:.38;transition:opacity .3s}.crumbs:hover,.homebtn:hover,.bubble-draw:hover,.seatchip{opacity:1}.crumbs.under{opacity:0;pointer-events:none}body.writing .caption:not(.bubble-writer-hint){opacity:0!important}"}</style>
      <nav className={crumbsUnder ? "crumbs under" : "crumbs"} aria-label="Where you are"><b>{crumbsOf(room)}</b></nav>
      <button className="homebtn" onClick={home} title={homeSide ? "Nothing of yours is in view: Home turns you back to your things (H)" : "Back to where you started (H)"}>{homeSide === "left" ? "‹ Home" : homeSide === "right" ? "Home ›" : "Home"}</button>
      {focused && <button className="homebtn" style={{ left: 112 }} onClick={back} title="Back to where you were (Esc or Backspace)">‹ Back</button>}
      {(() => { // at most two short lines; at rest it fades after his first move and H brings it back
        const k = FOCUS.obj?.userData?.kind as string | undefined, readable = k === "file" || !!FOCUS.obj?.userData?.body;   // MT-InRoom: the caption says what a second click does
        const made = FOCUS.obj?.userData?.made;   // MT-Make: a thing he asked for says where it came from, its licence and its cost, one step in
        const lines = focused && made ? ["Esc or ‹ Back returns"] : focused ? (FOCUS.id?.startsWith("his-") ? ["Click it again to edit it", "Esc or ‹ Back returns"] : k === "voice" ? ["Click it again to play or stop it", "Esc or ‹ Back returns"] : (k ? readable : isNote(FOCUS.obj)) ? ["Click it again to read it", "Esc or ‹ Back returns"] : [...(FOCUS.obj?.userData?.name ? [String(FOCUS.obj.userData.name)] : []), "Esc or ‹ Back returns"]) : empty ? ["Drag to look · two fingers to move", "N writes a note"] : ["Drag to look · two fingers to move", "Click a thing to go in · N writes a note"];
        const show = modeSay ? !lineH : focused || (hint && !lineH);   // MT-Narrow5 row 3 (manager 23:03): while a standing line shows, the start hint is not shown at all
        return <>{focused && made && <div className="made-line" style={{ position: "fixed", top: 16, left: "50%", transform: "translateX(-50%)", maxWidth: "70vw", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", font: "14px -apple-system, Helvetica, sans-serif", color: "#6b665d", background: "rgba(255,255,255,.82)", padding: "6px 14px", borderRadius: 10, pointerEvents: "none" }}>{madeLine(made)}</div>}<div className="caption" aria-hidden={!show} style={{ opacity: show ? 1 : 0, transition: "opacity .6s", pointerEvents: "none", ...(lineH ? { bottom: 20 + lineH + 8 } : {}) }}>{(modeSay ? [modeSay] : lines).map((l) => <div key={l}>{l}</div>)}</div></>;
      })()}
      <div className="veil" aria-hidden style={{ position: "fixed", inset: 0, pointerEvents: "none", opacity: 0, zIndex: 5, background: "radial-gradient(ellipse at center, rgba(253,251,247,0) 38%, rgba(253,251,247,.55) 70%, rgba(253,251,247,.97) 100%)" }} />
      <RingMap />
      <SeatChip />
      <Drawer room={room} onOpen={setReading} />
      {reading !== null && room.files[reading] && <Reader files={room.files} index={reading} where={room.path.join(" › ")} onIndex={setReading} onClose={() => setReading(null)} />}
      {text && <TextReader title={text.title} text={text.md} wide={text.wide} onClose={closeText} />}
    </>
  );
}

export function mountBubble() { createRoot(document.getElementById("root")!).render(<BubbleApp />); }
