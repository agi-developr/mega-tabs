// One small quiet button, off by default. On: a three.js clipping plane
// perpendicular to the view cuts away everything nearer than its depth, so a model, a cluster or a note stack shows what is inside. The
// slider (or the wheel over the control) moves the depth. In focus the plane cuts only the focused thing and the depth spans that thing;
// at the seat it cuts the room's things; either way the depth spans the bounds of what is cut, not the whole room. Off: no plane, no clipping flag, no material touched.
import { useEffect, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { wake } from "./wake";
import { sliceDepth, depthAlong, viewSphere } from "../aidoor/bubblegeom";

const SLICE = { on: false, s: 0.5 };
const subs = new Set<() => void>();
const set = (p: Partial<typeof SLICE>) => { Object.assign(SLICE, p); subs.forEach((f) => f()); wake(); };
const PLANE = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0), PLANES = [PLANE];

/** Inside the Canvas: owns the plane and the materials it touches. Renders nothing. */
export function SliceScene({ things, focusObj }: { things: React.RefObject<THREE.Group | null>; focusObj: () => THREE.Object3D | null }) {
  const { camera, gl, scene } = useThree();
  const [on, setOn] = useState(SLICE.on);
  useEffect(() => { const f = () => setOn(SLICE.on); subs.add(f); return () => { subs.delete(f); }; }, []);
  const [saved] = useState(() => new Map<THREE.Material, { side: THREE.Side; clip: THREE.Plane[] | null }>());
  const restore = (m: THREE.Material) => { const o = saved.get(m); if (!o) return; m.clippingPlanes = o.clip; m.side = o.side; m.needsUpdate = true; saved.delete(m); };
  useEffect(() => { if (!on) { saved.forEach((_, m) => restore(m)); gl.localClippingEnabled = false; wake(); } /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [on]);
  useEffect(() => () => { saved.forEach((_, m) => restore(m)); gl.localClippingEnabled = false; /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  useEffect(() => {
    // probe surface: counted from the scene's own materials, not from this component's bookkeeping
    (window as unknown as { __bubbleSlice: () => object }).__bubbleSlice = () => {
      let meshes = 0, clipped = 0; const seen = new Set<THREE.Material>();
      scene.traverse((o) => { const ms = (o as THREE.Mesh).material; if (!ms) return; meshes++; for (const m of Array.isArray(ms) ? ms : [ms]) if (!seen.has(m)) { seen.add(m); if (m.clippingPlanes && m.clippingPlanes.length) clipped++; } });
      return { on: SLICE.on, s: SLICE.s, localClipping: gl.localClippingEnabled, globalPlanes: gl.clippingPlanes.length, clippedMaterials: clipped, materials: seen.size, meshes, plane: PLANE.normal.toArray(), constant: PLANE.constant };
    };
  }, [gl, scene]);
  useFrame(() => {
    if (!SLICE.on) return;
    const root = focusObj() ?? things.current; if (!root) return;
    let sph = new THREE.Box3().setFromObject(root).getBoundingSphere(new THREE.Sphere());
    const fwd = camera.getWorldDirection(new THREE.Vector3());
    if (!focusObj() && root.children.length) {   // nothing focused: span the things inside the view cone, not the whole ring around the seat
      const pc = camera as THREE.PerspectiveCamera, half = pc.isPerspectiveCamera ? Math.atan(Math.tan((pc.fov * Math.PI) / 360) * Math.hypot(1, pc.aspect)) : Math.PI;
      const items = root.children.map((o) => { const s = new THREE.Box3().setFromObject(o).getBoundingSphere(new THREE.Sphere()); return { c: s.center.toArray(), r: s.radius }; }).filter((i) => isFinite(i.r) && i.r > 0);
      if (items.length) { const v = viewSphere(items, camera.position.toArray(), fwd.toArray(), half); sph = new THREE.Sphere(new THREE.Vector3(...v.c), v.r); }
    }
    const d = sliceDepth(depthAlong(fwd.toArray(), camera.position.toArray(), sph.center.toArray()), sph.radius, SLICE.s);   // same span focused or not: the bounds of what is in view, never the whole room
    PLANE.normal.copy(fwd); PLANE.constant = -fwd.dot(camera.position) - d;
    gl.localClippingEnabled = true;
    const now = new Set<THREE.Material>();
    root.traverse((o) => { const ms = (o as THREE.Mesh).material; if (!ms || !(o as THREE.Mesh).isMesh) return; for (const m of Array.isArray(ms) ? ms : [ms]) now.add(m); });
    saved.forEach((_, m) => { if (!now.has(m)) restore(m); });
    now.forEach((m) => { if (saved.has(m)) return; saved.set(m, { side: m.side, clip: m.clippingPlanes }); m.clippingPlanes = PLANES; m.side = THREE.DoubleSide; m.needsUpdate = true; });
  });
  return null;
}

/** The quiet control: a button, and while on a slider; the wheel over either moves the depth. */
export function SliceControl() {
  const [, tick] = useState(0);
  useEffect(() => { const f = () => tick((n) => n + 1); subs.add(f); return () => { subs.delete(f); }; }, []);
  // native, non-passive: React's own wheel listener is passive, so a Mac pinch (wheel + ctrlKey) over the control could still zoom the page
  const box = useRef<HTMLDivElement>(null);
  // Slice stands on the top line beside Draw; what stands left of it (Note, Make, Remove, Put back) is shifted by its width (--slice-w, bubblethings.tsx and bubblemake.tsx read it)
  useEffect(() => { const el = box.current; if (!el) return; const put = () => document.documentElement.style.setProperty("--slice-w", Math.round(el.getBoundingClientRect().width + 10) + "px");
    put(); const ro = new ResizeObserver(put); ro.observe(el); return () => { ro.disconnect(); document.documentElement.style.removeProperty("--slice-w"); }; }, []);
  useEffect(() => {
    const el = box.current; if (!el) return;
    const wheel = (e: WheelEvent) => { e.preventDefault(); e.stopPropagation(); if (SLICE.on && !e.ctrlKey) set({ s: Math.min(1, Math.max(0, SLICE.s - Math.sign(e.deltaY) * 0.04)) }); };
    el.addEventListener("wheel", wheel, { passive: false }); return () => el.removeEventListener("wheel", wheel);
  }, []);
  return (
    <>
    {/* Slice moved to the top line, but every fit that keeps clear of the buttons (the go-in fill, the view of named things, the label places) still reads the place it stood: this is that place, drawn as nothing, with the button's own words and size */}
    <span className="homebtn slice-lid" aria-hidden style={{ position: "fixed", left: "auto", bottom: "auto", right: SLICE.on ? 34 : 22, top: SLICE.on ? 70 : 64, fontSize: 14, padding: "7px 12px", opacity: 0.06, color: "transparent", background: "transparent", boxShadow: "none", pointerEvents: "none", zIndex: -1 }}>{SLICE.on ? "Slice: on" : "Slice"}</span>
    <div className="bubble-slice" ref={box} style={{ position: "fixed", right: "calc(96px + var(--draw-grow, 0px))", top: 14, height: 38, boxSizing: "border-box", zIndex: 16, display: "flex", alignItems: "center", gap: 10, padding: SLICE.on ? "0 12px" : 0, borderRadius: 19, background: SLICE.on ? "rgba(255,255,255,.88)" : "transparent" }}>
      {SLICE.on && <input type="range" className="bubble-slice-range" min={0} max={1} step={0.01} value={SLICE.s} aria-label="Slice depth" title="How deep the slice cuts (or scroll over this control)" onChange={(e) => set({ s: Number(e.target.value) })} style={{ width: 120 }} />}
      <button className="homebtn" aria-pressed={SLICE.on} title="Slice: cut a plane through the view to look inside (rare; off by default)" onClick={() => set({ on: !SLICE.on })}
        style={{ position: "static", fontSize: 14, padding: "7px 12px", ...(SLICE.on ? { background: "#2b2a27", color: "#fff" } : {}) }}>{SLICE.on ? "Slice: on" : "Slice"}</button>
    </div>
    </>
  );
}
