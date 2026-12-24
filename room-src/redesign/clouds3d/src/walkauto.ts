// a walk the door stored while the user was busy, or while the user's page was hidden or closed, starts by itself once the user is free and the page is visible.
// The decision is pure so a probe can run it without a browser (aidoor/walkauto.test.ts). The page (bubbleai.tsx) asks it every 2 s and on visibilitychange.
export const WALK_STALE_MS = 6 * 3600 * 1000;   // an older walk is never started by itself
export const WALK_FRESH_MS = 7000;              // a walk younger than this is the door's own ask in flight (its ask times out at 6 s); the page leaves it alone
export type WalkLike = { id?: unknown; at?: unknown; stops?: unknown; seen?: unknown };
/** null = start it now; otherwise the reason it waits (or never starts). */
export function walkWait(w: WalkLike | null | undefined, o: { now: number; busy: string | null; hidden: boolean; seenId: string | null }): string | null {
  if (!w || typeof w.id !== "string" || !Array.isArray(w.stops) || !w.stops.length) return "no walk";
  if (o.seenId === w.id || w.seen === true) return "already offered";   // seen: the door keeps the finished or dismissed mark with the walk
  const t = typeof w.at === "string" ? Date.parse(w.at) : NaN;
  if (!Number.isFinite(t)) return "no time on the walk";
  if (o.now - t > WALK_STALE_MS) return "stale";
  if (o.now - t < WALK_FRESH_MS) return "the door's ask is in flight";
  if (o.hidden) return "page hidden";
  if (o.busy) return "busy: " + o.busy;
  return null;
}
