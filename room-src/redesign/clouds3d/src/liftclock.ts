// the one clock every playing model of a topic's room runs on (x3d.play), so a source and its results move in step. It plays LOOPS times from
// the moment the room opens or the user goes to a thing, then rests on the file's own first pose, so a resting room costs nothing. With reduced
// motion asked for, it stays at that pose. Pure but for restart's time.
export const LOOPS = 3;
let started: number | null = null;
export const restart = (now = performance.now() / 1000): void => { started = now; };
export const reducedMotion = (): boolean => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
/** Where in a clip of `length` seconds to stand at `now`, and whether it is still playing. */
export function clipTime(now: number, length: number, reduced: boolean, from: number | null = started): { t: number; playing: boolean } {
  const since = from === null ? Infinity : Math.max(0, now - from);
  return reduced || !(length > 0) || since >= LOOPS * length ? { t: 0, playing: false } : { t: since % length, playing: true };
}
