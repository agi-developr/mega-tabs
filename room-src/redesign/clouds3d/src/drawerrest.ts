// the left drawer opens only when the pointer RESTS at the left edge, never when it passes the edge on its way out.
// A rest is 140 ms in the strip with no later input. On a slowed page the 140 ms timer can come due inside a long frame, before the move that
// left the strip (or the window leave) is handled; so a due timer does not open the drawer itself: it asks again at the next frame, which the
// browser starts by handling the input that is already queued. Any move out, leave or blur in between cancels (and a pass is never a rest).
export type RestDeps = { setTimer: (f: () => void, ms: number) => number; clearTimer: (id: number) => void; nextFrame: (f: () => void) => number; cancelFrame: (id: number) => void; open: () => void };
export const REST_MS = 140;
/** `recheck` false is the old behaviour (the timer opens directly); it exists so a test can show the defect it fixes. */
export function createRest(d: RestDeps, recheck = true) {
  let timer = 0, frame = 0;
  const cancel = () => { if (timer) d.clearTimer(timer); if (frame) d.cancelFrame(frame); timer = 0; frame = 0; };
  /** a move inside the strip: restarts the rest */
  const inStrip = () => { cancel();
    timer = d.setTimer(() => { timer = 0; if (!recheck) { d.open(); return; }
      frame = d.nextFrame(() => { frame = 0; d.open(); }); }, REST_MS); };
  return { inStrip, cancel, pending: () => timer !== 0 || frame !== 0 };
}
