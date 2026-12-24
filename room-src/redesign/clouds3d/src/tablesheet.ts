// The sizes of a topic's table as it stands in the room: a stack of sheets, one per step of depth. Pure numbers, shared by the page
// (wordtable.tsx) and the door's layout (aidoor/topiclayout.ts), so the place kept for it is the place it takes.
/** A topic table is drawn this many times the plain 3-wide tile, so it stands beside the models as their equal. */
export const TABLE_K = 1.5;
export const TILE = 3;
/** Each deeper sheet peeks out this far up and to the right of the one before it (tile units). */
export const PEEK = 0.09;
export const MAX_ROWS = 8, MAX_COLUMNS = 4, MAX_DEPTH = 5;
/** A sheet's height for its rows (tile units, 3 wide). */
export const sheetH = (rows: number) => TILE * Math.min(0.8, 0.13 + 0.075 * (rows + 1));

// The words on a sheet: the page paints them (wordtable.tsx) and the door checks them (aidoor/topicroom.ts) with the same boxes and the same fitting.
/** A sheet's picture, in its own pixels: its width, its side space, the title row, the column row, and the share of the width the row names take. */
export const SHEET = { w: 2048, pad: 48, head: 128, cols: 96, first: 0.23, title: 0.42, tab: 44, tabGap: 56 };
/** What is left for the table at its stop in a 1728 x 992 window, between the top controls and the path bar at its tallest, a little short; and the smallest letters there. */
const STOP = { w: 1690, h: 704 }, READ_PX = 14;
/** The smallest letters a sheet may carry, in its own pixels: READ_PX or more on screen at the table's stop. */
export function leastPx(rows: number, depth: number): number {
  const peek = (depth - 1) * PEEK, unit = Math.min(STOP.h / (sheetH(rows) + peek), STOP.w / (TILE + peek));
  return 2 * Math.ceil((READ_PX * SHEET.w) / (TILE * unit) / 2);
}
export type Words = { w: number; tall: number; size: number; weight: number };
/** The boxes of a sheet's words and the size each starts from. */
export function sheetBoxes(rows: number, columns: number) {
  const { w, pad, head, cols } = SHEET, H = Math.round((w * sheetH(rows)) / TILE), first = (w - 2 * pad) * SHEET.first, cw = (w - 2 * pad - first) / columns, top = pad * 0.6 + head + cols, rh = (H - top - pad * 0.7) / rows;
  return { H, first, cw, top, rh, title: { w: w * SHEET.title, tall: head, size: 62, weight: 650 } as Words, column: { w: cw - 30, tall: cols - 14, size: 42, weight: 650 } as Words,
    row: { w: first - 26, tall: rh - 10, size: 44, weight: 650 } as Words, cell: { w: cw - 34, tall: rh - 24, size: 42, weight: 450 } as Words };
}
/** Whole words in lines, as large as fits the box and never under `least`; fits is false when even that is too large. `wide`: a line's width at a size. */
export function fitWords(s: string, b: Words, least: number, wide: (line: string, px: number) => number): { px: number; lines: string[]; fits: boolean } {
  for (let px = b.size; ; px -= 2) {
    const lines: string[] = [];
    for (const w of s.split(/\s+/).filter(Boolean)) { const last = lines[lines.length - 1]; if (last !== undefined && wide(last + " " + w, px) <= b.w) lines[lines.length - 1] = last + " " + w; else lines.push(w); }
    const fits = lines.length * px * 1.2 <= b.tall && lines.every((l) => wide(l, px) <= b.w);
    if (fits || px - 2 < least) return { px, lines, fits };
  }
}
/** A line's width where there is no canvas to measure it (Avenir Next), a little generous. */
export const guessWide = (weight: number) => (line: string, px: number) => [...line].reduce((s, c) => s + (/[ iljtfrI.,;:'|!()]/.test(c) ? 0.33 : /[mwMW@%]/.test(c) ? 0.92 : /[A-Z0-9$&]/.test(c) ? 0.68 : 0.57), 0) * px * (weight > 500 ? 1.06 : 1);
/** The name's plate under it: its centre below the sheet's foot, in world units, and its height (as under a model). */
export const NAME_DROP = 0.45, PLATE_H = 0.6;
/** A name plate's width in world units (bubblethings labelOf: 64 px letters on a 112 px plate, 24 px of space each side), a little generous. */
export const plateW = (name: string) => ((name.length * 37 + 48) / 112) * PLATE_H;
/** The table as drawn, from the tile's centre: whole width, bottom (its name included) and top. */
export const tableBox = (rows: number, depth: number): { w: number; y0: number; y1: number } => {
  const h = sheetH(rows) * TABLE_K, peek = (depth - 1) * PEEK * TABLE_K;
  return { w: TILE * TABLE_K + 2 * peek, y0: -h / 2 - NAME_DROP - PLATE_H / 2, y1: h / 2 + peek };
};
