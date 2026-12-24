// the idle shader prewarm (bubble.tsx Focus) never links shaders while the user is moving. It waits until the user's last move (a walk key held, a drag, a pinch or
// wheel) is more than PREWARM_QUIET_MS old, so its 100-600 ms compile cannot freeze a frame mid-walk. Pure, so a test can run it without a browser.
export const PREWARM_QUIET_MS = 300;
/** 0 = warm now; otherwise the ms to wait before asking again (a focus or a glide waits 800, a recent move waits out the rest of the quiet time). */
export function prewarmWait(o: { now: number; lastMove: number; focused: boolean; gliding: boolean }): number {
  if (o.focused || o.gliding) return 800;
  const age = o.now - o.lastMove;
  return age > PREWARM_QUIET_MS ? 0 : PREWARM_QUIET_MS - age + 1;
}
