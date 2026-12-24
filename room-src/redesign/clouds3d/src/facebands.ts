// A note face's height and its title band, pure (inroomtiles.ts draws with them; the preview card keeps clear of the band)..
const PAD = 60, FOOT = 56;   // the same numbers as inroomtiles.ts PAD and FOOT
/** A note face's height (canvas px) from its title line count and size, preview line count and whether a footer is drawn. */
export const noteFaceH = (titleLines: number, fs: number, pvLines: number, foot: boolean) => PAD + titleLines * fs * 1.16 + (pvLines ? 30 + pvLines * 54 * 1.35 : 0) + (foot ? 26 + FOOT : 0) + PAD * 0.8;
/** The title lines of a face as a band, in fractions of its height. */
export const titleBands = (titleLines: number, fs: number, H: number): [number, number][] => [[0, (PAD + titleLines * fs * 1.16) / H]];
/** The subtitle line of a note face as rows and columns (fractions of the face): rows from just above the footer to its foot, columns from the left to the end of its text (textW canvas px). */
export const footBandOf = (titleLines: number, fs: number, pvLines: number, H: number, textW: number, W = 1024): [number, number, number, number] => {
  const y = PAD + titleLines * fs * 1.16 + (pvLines ? 30 + pvLines * 54 * 1.35 : 0) + 26;
  return [(y - 4) / H, Math.min(1, (y + FOOT * 1.3) / H), 0, Math.min(1, (PAD + textW + 12) / W)];
};

// (rows-bands): every face reports where its own title (and subtitle) is drawn, the way a note does. All pure: fractions of the face
// (rows of its height, with columns of its width where the text does not span the paper), from the same numbers the face is drawn with.
export type Band = [number, number] | [number, number, number, number];
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const COLS = (x: number, w: number, W: number): [number, number] => [clamp((x - 6) / W), clamp((x + w + 12) / W)];   // the columns a text from x, w wide covers, with a little air either side
/** A subtitle or footer line drawn with its top at y (canvas px), `textW` wide: rows from just above to the foot of the line, columns from the left to the end of its text. */
export const footRow = (y: number, H: number, textW: number, W = 1024): [number, number, number, number] => [clamp((y - 4) / H), clamp((y + FOOT * 1.3) / H), 0, Math.min(1, (PAD + textW + 12) / W)];
/** One line of text drawn with its top at y, `px` tall, from x, `textW` wide: its rows and columns (a title that is not at the top of its face: a sound's name, a gate's state). */
export const textBand = (y: number, px: number, H: number, x: number, textW: number, W = 1024): [number, number, number, number] => { const [c0, c1] = COLS(x, textW, W); return [clamp((y - 2) / H), clamp((y + px * 1.2 + 2) / H), c0, c1]; };
/** A pile: its name's lines are the title; "N notes · a pile" under them is the subtitle. */
export const pileBands = (titleLines: number, fs: number, H: number, textW: number, W = 1024): { bands: Band[]; footBand: Band } =>
  ({ bands: titleBands(titleLines, fs, H), footBand: footRow(PAD + titleLines * fs * 1.16 + 26, H, textW, W) });
/** A link: its title's lines are the title; its domain line under them (14 px below) is the subtitle. */
export const linkBands = (titleLines: number, fs: number, H: number, hostW: number, W = 1024): { bands: Band[]; footBand: Band } =>
  ({ bands: titleBands(titleLines, fs, H), footBand: footRow(PAD + titleLines * fs * 1.16 + 14, H, hostW, W) });
/** A sound: its name beside the play mark (top at 92, 104 px, from x 270: the mark's centre PAD + 90, plus 120) is the title; the name again in the footer (top 268), when drawn, is the subtitle. */
export const soundBands = (H: number, nameW: number, footW: number, foot: boolean, W = 1024): { bands: Band[]; footBand?: Band } =>
  ({ bands: [textBand(92, 104, H, 270, nameW, W)], ...(foot ? { footBand: footRow(268, H, footW, W) } : {}) });
/** A picture: the file name drawn under it (top at y) is the only text on its face, so it is the title. */
export const pictureBands = (y: number, H: number, nameW: number, W = 1024): Band[] => [footRow(y, H, nameW, W)];
/** A gate: the "Gate N" label with its name under it, and the headline, are the title; the state word is the subtitle. Rows and sizes are canvas px of the face's own drawing. */
export const gateBands = (o: { top: number; label: number; nameSize: number; hasName: boolean; headTop?: number; headLines?: number; headFs?: number; stateTop?: number; stateFs?: number; stateW?: number }, H: number, W = 1024): { bands: Band[]; footBand?: Band } => {
  const bands: Band[] = [[clamp((o.top - 2) / H), clamp((o.top + (o.hasName ? o.label * 1.12 + o.nameSize * 1.2 : o.label * 1.2) + 2) / H)]];
  if (o.headLines) bands.push([clamp(((o.headTop ?? 0) - 2) / H), clamp(((o.headTop ?? 0) + (o.headLines - 1) * (o.headFs ?? 0) * 1.14 + (o.headFs ?? 0) * 1.2 + 2) / H)]);
  return { bands, ...(o.stateTop !== undefined ? { footBand: textBand(o.stateTop, o.stateFs ?? 96, H, PAD, o.stateW ?? 0, W) } : {}) };
};
/** Rows y0 to y1 (canvas px) across the whole face. */
export const rowsBand = (y0: number, y1: number, H: number): Band => [clamp(y0 / H), clamp(y1 / H)];
/** A drawing's heading, as rows across its face: the lines of the heading are drawn on an alphabetic baseline y at size s (glyphs reach about 1.0 s above it and 0.35 s below), H the face's height in canvas px. */
export const headingBand = (lines: { y: number; s: number }[], H: number): Band => rowsBand(Math.min(...lines.map((l) => l.y - l.s * 1.0)) - 2, Math.max(...lines.map((l) => l.y + l.s * 0.35)) + 2, H);
