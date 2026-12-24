// How a model stands in the bubble. One the door brought from this machine (room_add by path, room_build) carries a mark, x3d.fit: its drawn width, height
// and depth. It is scaled by its longest side and lifted so its name fits under it. Every other model stands as it always did: by its height, with no name.
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { plateW } from "./tablesheet";

/** The longest side of a model in the room, in world units, whichever way it lies: a long arm is no bigger than a tall chair. */
export const MODEL_SIDE = 4.6;
/** The longest side a topic file may ask for one of its models (thing.size). */
export const FIT_MAX = 14;
/** The longest side a piece of scenery may have (layout "stage"): a floor or a beam runs under the whole picture. */
export const SCENERY_LONG = 45;
/** The model's lowest point above its floor spot; its name stands in the gap under it, centred at NAME_Y. */
export const MODEL_LIFT = 0.68;
export const NAME_Y = 0.34, NAME_H = 0.6, NAME_MAX = 24;

/** The page's policy forbids WebAssembly, so it carries no meshopt decoder: the door unpacks a packed GLB as it takes it in (aidoor/unpack.ts). */
export const modelLoader = () => new GLTFLoader();

/** Scale `o` so its longest side is `long`, centred on its floor spot with its bottom at MODEL_LIFT, `up` higher (a topic's rows; below the floor when negative). */
export function fitModel(o: THREE.Object3D, long = MODEL_SIDE, up = 0) {
  const size = new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3());
  o.scale.multiplyScalar(long / Math.max(size.x, size.y, size.z, 1e-6));
  const box = new THREE.Box3().setFromObject(o), c = box.getCenter(new THREE.Vector3());
  o.position.add(new THREE.Vector3(-c.x, MODEL_LIFT + up - box.min.y, -c.z));
}
/** A thing's extra height (x3d.lift) as stored: nothing for anything but a sane number. */
export const liftOf = (v: unknown): number => (typeof v === "number" && Math.abs(v) <= 30 ? v : 0);

/** How a model with no mark has always stood: scaled to this height, however wide that makes it, its bottom this far up. */
const TALL = 4.6, TALL_LIFT = 0.25;
/** Stands a freshly loaded model by its thing's mark. */
export function standModel(o: THREE.Object3D, fit: unknown, up = 0) {
  if (isFit(fit)) return fitModel(o, Math.max(...fit), up);
  const size = new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3()); o.scale.setScalar(TALL / Math.max(size.y, 1e-6));
  o.position.set(0, 0, 0); const box = new THREE.Box3().setFromObject(o), c = box.getCenter(new THREE.Vector3()); o.position.set(-c.x, TALL_LIFT - box.min.y, -c.z);
}
export type Fit = [number, number, number];
export const isFit = (f: unknown): f is Fit => Array.isArray(f) && f.length === 3 && f.every((x) => typeof x === "number" && x >= 0 && x <= FIT_MAX + 0.01);
/** What the place rules (aidoor/bubblegeom.ts) read of a marked model: the corners of its box as it stands turned (degrees) and of its name's plate, and how far it reaches and how high. */
export type Body = { pts: number[]; solid: { r: number; top: number } };
export function fitBody([w, h, d]: Fit, turn: number, title: string, up = 0): Body {
  const a = (turn * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), foot = MODEL_LIFT + up, top = foot + h, name = plateW(shortName(title)) / 2;
  const box = [-1, 1].flatMap((x) => [-1, 1].flatMap((z) => [foot, top].flatMap((y) => [(x * w * c + z * d * s) / 2, y, (-x * w * s + z * d * c) / 2])));
  const wide = Math.hypot(w, d) / 2, plate = (name > wide ? [[1, 0], [-1, 0], [0, 1], [0, -1]] : [[0, 0]]).flatMap(([x, z]) => [NAME_Y + up - NAME_H / 2, NAME_Y + up + NAME_H / 2].flatMap((y) => [x * name, y, z * name]));   // it turns to the user, so a wide one reaches to every side; one narrower than its model adds only its height
  return { pts: [...box, ...plate], solid: { r: Math.max(wide, name), top } };
}
/** The same from a thing as stored; nothing for one with no mark. */
export const bodyOf = (x: { kind?: string; fit?: unknown; turn?: unknown; title?: unknown; lift?: unknown }): Partial<Body> => (x.kind === "model" && isFit(x.fit) ? fitBody(x.fit, Number(x.turn) || 0, String(x.title ?? ""), liftOf(x.lift)) : {});

/** The short name under a model: its title, cut at a word end. */
export function shortName(title: string): string {
  const t = title.replace(/\s+/g, " ").trim();
  if (t.length <= NAME_MAX) return t;
  const cut = t.slice(0, NAME_MAX), at = cut.lastIndexOf(" ");
  return (at > NAME_MAX / 2 ? cut.slice(0, at) : cut).trimEnd() + "…";
}
