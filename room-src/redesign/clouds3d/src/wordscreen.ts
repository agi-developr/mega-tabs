// every word and title of the user's things as drawn on screen now, boxes in window px: the label planes of a volumetric system or form (userData.volLabel),
// and the text rows of every paper face (userData.texts, the rows each face recorded when it was drawn: inroomtiles.ts track, shared with the bands row). Only what is visible and wholly in front of the eye.
import * as THREE from "three";
import { wordsInPaper, type Box } from "./wordrects";

const V = new THREE.Vector3();
/** A word faded out by the room (edge fade, quiet, the walk's fade: material opacity below this share of its own) is not drawn, so no control needs to keep clear of it. */
export const DRAWN_MIN = 0.12;
const drawnEnough = (m: THREE.Mesh): boolean => { const mat = m.material as THREE.Material | THREE.Material[] | undefined, one = Array.isArray(mat) ? mat[0] : mat; if (!one) return true; const o0 = (one.userData as { o0?: number }).o0 ?? 1; return o0 <= 0 || one.opacity / o0 >= DRAWN_MIN; };
/** A plane mesh's corners on screen as a straight box (null when any corner is behind the eye). */
function planeBox(m: THREE.Mesh, cam: THREE.Camera, r: DOMRect): Box | null {
  const p = (m.geometry as THREE.PlaneGeometry).parameters; if (!p || !(p.width > 0)) return null;
  m.updateWorldMatrix(true, false);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    V.set((sx * p.width) / 2, (sy * p.height) / 2, 0).applyMatrix4(m.matrixWorld).project(cam); if (V.z >= 1) return null;
    const x = r.left + ((V.x + 1) / 2) * r.width, y = r.top + ((1 - V.y) / 2) * r.height; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  return [x0, y0, x1, y1];
}
export function wordsOnScreen(root: THREE.Object3D, cam: THREE.Camera, r: DOMRect): Box[] {
  const out: Box[] = []; cam.updateMatrixWorld();
  const walk = (o: THREE.Object3D) => {
    if (!o.visible) return;
    const m = o as THREE.Mesh, u = o.userData;
    if (m.isMesh && u?.volLabel && drawnEnough(m)) { const b = planeBox(m, cam, r); if (b) out.push(b); }
    else if (m.isMesh && u?.slabFace && Array.isArray(u.texts) && u.texts.length && drawnEnough(m)) { const b = planeBox(m, cam, r); if (b) out.push(...wordsInPaper(b, (u.texts as number[][]).map((t) => [t[0], t[1], t[2], t[3]] as Box))); }
    for (const c of o.children) walk(c);
  };
  walk(root); return out;
}
