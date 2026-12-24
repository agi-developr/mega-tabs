// a thing or line the AI placed looks exactly like the user's, on every face.
// Design reason: the person who owns the room remembers the places, so a mark on the AI's things adds nothing to see.
// x3d.by ("ai" | "him") stays in the data, in room_look and in undo/history; it just no longer reaches the drawing.
type Marked = { x3d?: { by?: string; act?: number; made?: { rung?: string } } };
/** The `ai` flag every face is drawn with (the "· AI" footer, the note dot, the "AI picture" label): never set, whoever placed the thing. */
export const faceMark = (_n: Marked): boolean => false;
/** The opacity of a line between two things: one value, whoever drew it (it was 0.45 for the AI's, 0.7 for the user's). */
export const lineOpacity = (_e: { x3d?: { by?: string } }): number => 0.7;
