// F5: what the find line lists: with nothing typed every other room of the user's, all of them; with words the things of this room and then the
// other rooms that hold every word, at most `max`. In its own file so it is tested without the page (bubble.tsx reads location as it loads).
export type Found = { kind: "thing" | "room"; id: string; text: string };
export function findMatches(q: string, things: { id: string; text: string }[], rooms: { key: string; text: string }[], here: string, max = 8): Found[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean), others = rooms.filter((r) => r.key !== here).map((r) => ({ kind: "room" as const, id: r.key, text: r.text }));
  if (!words.length) return others;
  const hit = (t: { text: string }) => { const l = t.text.toLowerCase(); return words.every((w) => l.includes(w)); };
  return [...things.filter(hit).map((t) => ({ kind: "thing" as const, id: t.id, text: t.text })), ...others.filter(hit)].slice(0, max);
}
/** none while nothing is typed, so Enter then goes nowhere. */
export const firstRow = (q: string) => (q.trim() ? 0 : -1);
