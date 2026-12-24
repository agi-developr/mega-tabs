/** One bubble room per folder, the ONE rule every layer uses (BubbleThings, BubbleAI, BubbleMake): "Work/Plans" → "Work/Plans/Bubble"; "Example/Home" keeps "Example/Bubble",
 *  the room file it has always had, so the user's placed things stay where they are. */
export const bubbleKey = (room: string) => (room === "Example/Home" ? "Example/Bubble" : room + "/Bubble");
