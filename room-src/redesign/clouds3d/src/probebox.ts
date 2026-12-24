// Probe-only: a thing's screen box is the union of EVERY visible renderable under its own root group, read from the live scene, never from a list of
// part kinds. Renderables = meshes, lines, points, sprites and every instance of an instanced mesh. `renderables` is a second, UNFILTERED walk the probe
// compares with what `meshBoxes` covered (count and kinds per kind), so a filter added to the helper is caught. Used inside `if (PROBE)` of
// formvol3d.tsx; aidoor/probe-box.ts is the caller probes import.
import * as THREE from "three";
type R = THREE.Object3D & { geometry?: THREE.BufferGeometry; material?: THREE.Material | THREE.Material[]; isMesh?: boolean; isLine?: boolean; isPoints?: boolean; isSprite?: boolean; isInstancedMesh?: boolean; count?: number; instanceMatrix?: THREE.InstancedBufferAttribute };
const isRenderable = (o: R) => !!(o.isMesh || o.isLine || o.isPoints || o.isSprite);
const kindOf = (o: R) => (o.isSprite ? "Sprite" : o.geometry?.type ?? o.type) + (o.isLine ? "/line" : o.isPoints ? "/points" : "");
const visibleChain = (o: THREE.Object3D, root: THREE.Object3D) => { for (let p: THREE.Object3D | null = o; p; p = p.parent) { if (!p.visible) return false; if (p === root) break; } return true; };
/** drawn at all: not hidden by a flag, and not a fully see-through material (opacity 0 counts only on a transparent material) */
const drawn = (m: THREE.Material | THREE.Material[] | undefined) => { const ms = Array.isArray(m) ? m : m ? [m] : []; return ms.length === 0 || ms.some((x) => x.visible && !(x.transparent && x.opacity === 0)); };
const live = (o: R, root: THREE.Object3D) => isRenderable(o) && visibleChain(o, root) && drawn(o.material);
const instances = (o: R) => (o.isInstancedMesh ? Math.max(o.count ?? 0, 0) : 1);
/** the unfiltered count per kind of everything that renders (hidden by flag or opacity 0 counted apart): the probe's yardstick */
export function renderables(root: THREE.Object3D): { drawn: Record<string, number>; hidden: Record<string, number> } {
  const out = { drawn: {} as Record<string, number>, hidden: {} as Record<string, number> };
  root.traverse((o) => { const r = o as R; if (!isRenderable(r)) return; const k = kindOf(r), side = live(r, root) ? out.drawn : out.hidden; side[k] = (side[k] ?? 0) + instances(r); });
  return out;
}
const EMPTY = [1e9, 1e9, -1e9, -1e9];   // no part of the renderable is in front of the eye: it covers no pixel, so it misses every window
export type MBox = { kind: string; box: number[]; crossesEye: boolean };
/** one screen box [x0, y0, x1, y1] per drawn renderable instance under root. The box is the part of the renderable IN FRONT of the camera's near plane, clipped there (triangle, segment and point edges that
 *  cross the plane are cut at it), so a mesh that reaches behind the eye still has a finite box: where it lands in the window. `crossesEye` is true when any vertex is behind the near plane (it straddles
 *  the eye, or lies wholly behind it with box EMPTY): such a mesh is never "whole". A mesh wholly behind the eye has the empty box, which misses the window: wholly outside. */
export function meshBoxes(root: THREE.Object3D, camera: THREE.Camera, size: { width: number; height: number }): MBox[] {
  const out: MBox[] = [], v = new THREE.Vector3(), c = new THREE.Vector4(), world = new THREE.Matrix4(), inst = new THREE.Matrix4(), SPRITE = [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]];
  root.updateMatrixWorld(true); camera.updateMatrixWorld(true);
  const near = (camera as THREE.PerspectiveCamera).near ?? 0.1, view = new THREE.Matrix4().multiplyMatrices((camera as THREE.PerspectiveCamera).projectionMatrix, camera.matrixWorldInverse);
  root.traverse((o) => { const r = o as R; if (!live(r, root)) return; const pos = r.geometry?.attributes.position, n = instances(r); if (!pos && !r.isSprite) return;
    const idx = r.geometry?.index, tri = !!r.isMesh && !r.isLine, seg = !!r.isLine && !(r as THREE.Object3D & { isLineLoop?: boolean }).isLineLoop && !(r as THREE.Object3D & { isLineSegments?: boolean }).isLineSegments ? "strip" : (r as THREE.Object3D & { isLineSegments?: boolean }).isLineSegments ? "pairs" : (r as THREE.Object3D & { isLineLoop?: boolean }).isLineLoop ? "loop" : "";
    for (let k = 0; k < n; k++) { world.copy(r.matrixWorld); if (r.isInstancedMesh && r.instanceMatrix) { inst.fromArray(r.instanceMatrix.array as ArrayLike<number> as number[], k * 16); world.multiply(inst); }
      const m = new THREE.Matrix4().multiplyMatrices(view, world), q = [1e9, 1e9, -1e9, -1e9]; let behind = 0;
      const put = (cx: number, cy: number, cw: number) => { const sx = ((cx / cw + 1) / 2) * size.width, sy = ((1 - cy / cw) / 2) * size.height; q[0] = Math.min(q[0], sx); q[1] = Math.min(q[1], sy); q[2] = Math.max(q[2], sx); q[3] = Math.max(q[3], sy); };
      const pts: number[] = [];   // clip x, y, w per vertex
      const count = pos ? pos.count : 4;
      for (let i = 0; i < count; i++) { if (pos) v.fromBufferAttribute(pos, i); else v.set(SPRITE[i][0], SPRITE[i][1], 0); c.set(v.x, v.y, v.z, 1).applyMatrix4(m); pts.push(c.x, c.y, c.w); if (c.w < near) behind++; else put(c.x, c.y, c.w); }
      if (behind > 0 && behind < count) {   // straddles the near plane: the edges that cross it add their cut points
        const edge = (a: number, b: number) => { const wa = pts[a * 3 + 2], wb = pts[b * 3 + 2]; if ((wa < near) === (wb < near)) return; const t = (near - wa) / (wb - wa); put(pts[a * 3] + t * (pts[b * 3] - pts[a * 3]), pts[a * 3 + 1] + t * (pts[b * 3 + 1] - pts[a * 3 + 1]), near); };
        const at = (i: number) => (idx ? idx.getX(i) : i), len = idx ? idx.count : count;
        if (tri) for (let i = 0; i + 2 < len; i += 3) { edge(at(i), at(i + 1)); edge(at(i + 1), at(i + 2)); edge(at(i + 2), at(i)); }
        else if (seg === "pairs") for (let i = 0; i + 1 < len; i += 2) edge(at(i), at(i + 1));
        else if (seg) { for (let i = 0; i + 1 < len; i++) edge(at(i), at(i + 1)); if (seg === "loop" && len > 1) edge(at(len - 1), at(0)); }
        else if (r.isSprite) for (let i = 0; i < 4; i++) edge(i, (i + 1) % 4);   // a sprite is a quad
      }
      out.push({ kind: kindOf(r), crossesEye: behind > 0, box: q[0] > q[2] ? EMPTY : q.map(Math.round) }); } });
  return out;
}
