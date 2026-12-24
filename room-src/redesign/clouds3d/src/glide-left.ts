// glide-left.ts: the seconds a glide still has to run when it starts `nowMs`, given the event time `began` it is due `dur` after.
// `began` reaches glideTo raw from window.__bubbleNav.back (a caller can pass a string or an object): a non-finite `began` means "no start",
// the full `dur`, never NaN (a NaN duration is a glide that never lands).
export const cleanBegan = (began: unknown): number | undefined => (typeof began === "number" && Number.isFinite(began) ? began : undefined);
export const glideLeft = (dur: number, began: unknown, nowMs: number): number => { const b = cleanBegan(began); return b === undefined ? dur : Math.max(0.3, dur - (nowMs - b) / 1000); };
