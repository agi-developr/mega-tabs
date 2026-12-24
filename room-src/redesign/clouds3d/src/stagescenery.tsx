// layout "stage": what joins the pieces of a stage, a floor, a beam or a path. Seen, never a stop: no name, and no click, drag or hover meets
// it. It lies in the room file beside the things (x-aidoor.topic.scenery), not among them. The fade pass (bubble.tsx) reads each mesh's userData.scenery: the stops at which it stays bright.
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { fitModel, liftOf, modelLoader, SCENERY_LONG } from "./modelfit";
import { litForTopic } from "./topicroom3d";
import { clipTime, reducedMotion, restart } from "./liftclock";
import { keep } from "./wake";

export type SceneryPiece = { src: string; at: [number, number]; lift?: number; fit: [number, number, number]; turn?: number; play?: boolean; bright?: string[] };
const NO_HIT = () => null;
/** Is this a piece as the door writes it: the room's own file, sane numbers? The room file could be doctored. */
export const isScenery = (x: unknown): x is SceneryPiece => { const p = x as SceneryPiece | null, nums = (v: unknown, n: number, most: number) => Array.isArray(v) && v.length === n && v.every((y) => typeof y === "number" && Math.abs(y) <= most);
  return !!p && typeof p.src === "string" && /^(aidoor\/|objects\/|blob:)(?!.*\.\.\/)/.test(p.src) && nums(p.at, 2, 60) && nums(p.fit, 3, SCENERY_LONG + 0.01) && Math.max(...p.fit) > 0; };

/** Readies a loaded model as scenery: scaled and set down as the door laid it, lit as the things are, and out of reach of every pointer. */
export function sceneryOf(o: THREE.Object3D, piece: SceneryPiece): THREE.Object3D {
  fitModel(o, Math.max(...piece.fit), liftOf(piece.lift));
  o.traverse((x) => { const m = x as THREE.Mesh; m.raycast = NO_HIT; if (!m.isMesh) return; m.userData.scenery = piece.bright ?? []; m.castShadow = true;
    if (!Array.isArray(m.material)) { const mat = (m.material as THREE.MeshStandardMaterial).clone(); mat.transparent = false; mat.opacity = 1; mat.depthWrite = true; mat.alphaTest = 0; m.material = mat; } });
  litForTopic(o); return o;
}
export function StageScenery({ piece, index }: { piece: SceneryPiece; index: number }) {
  const [o, setO] = useState<THREE.Object3D | null>(null), ok = isScenery(piece), key = JSON.stringify(piece);
  useEffect(() => { if (!ok) return; let live = true;
    modelLoader().load(piece.src, (g) => { if (!live) return; const made = sceneryOf(g.scene, piece); made.animations = g.animations; setO(made); keep(); dispatchEvent(new Event("bubble:newface")); }, undefined, (e) => console.warn("[stage] scenery failed", piece.src, e));
    return () => { live = false; }; }, [key]);
  const clip = o && piece.play ? o.animations[0] : undefined, posed = useRef(0);
  const mixer = useMemo(() => { if (!clip || !o) return null; const m = new THREE.AnimationMixer(o); m.clipAction(clip).play(); m.setTime(0); return m; }, [o, clip]);
  useEffect(() => { if (mixer) { restart(); keep(); } }, [mixer]);
  useFrame(() => { if (!mixer || !clip) return; const { t, playing } = clipTime(performance.now() / 1000, clip.duration, reducedMotion()); if (t !== posed.current) { posed.current = t; mixer.setTime(t); } if (playing) keep(); });
  return o && <group position={[piece.at[0], 0, piece.at[1]]} rotation={[0, ((piece.turn ?? 0) * Math.PI) / 180, 0]} userData={{ sceneryAt: index }}><primitive object={o} /></group>;
}
