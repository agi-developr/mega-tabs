// The one rule for "which room drawing is made from this file", shared by the page (src/inroomtiles.ts specFor) and the door (serve-door.ts,
// POST /his op drawing), so the door never says a drawing stands beside a note when the page has none to draw.
// specs: the rows of src/gen/forms-rooms.json (forms-specs/validate.ts writes them from the private forms-specs/rooms/), each with room and from.
export type RoomSpecRow = { room?: string; from?: string };

/** The spec whose room is the file's folder and whose `from` is the file's name ("…" inside `from` stands for any middle part), or null. */
export function roomSpecFor<T extends RoomSpecRow>(file: string | undefined, specs: readonly T[]): T | null {
  if (!file) return null;
  const i = file.lastIndexOf("/"), room = file.slice(0, i), base = file.slice(i + 1);
  const same = (from: string) => { if (from === base) return true; const k = from.indexOf("…"); return k > 0 && base.startsWith(from.slice(0, k)) && base.endsWith(from.slice(k + 1)); };
  return specs.find((s) => s.room === room && !!s.from && same(s.from)) ?? null;
}
