// the words are `lean verdict` and `trust`.
import { NEUTRAL_COLOUR, VERDICT_LEGEND, VERDICT_SHADES } from "./verdictcolour";

export const REGION_ROOM = "Example/Home";

export type RegionWords = { name: string; role: string; verdict?: string; trust?: string; trustLevel?: string };

/** `never proven` and `not proven` say the opposite, so they are allowed. */
const NEVER_AS = /\b(strengths?|talents?|talented|better|proven)\b/gi;
export function wordedAsStrength(text: string): boolean {
  return (text.replace(/\b(never|not)\s+proven\b/gi, "").match(NEVER_AS) ?? []).length > 0;
}

/** The short trust label of a region, without its verdict repeated: "mixed: some label" -> "some label". */
export function trustWord(verdict: string, trustLevel?: string): string {
  const t = String(trustLevel ?? "").trim();
  const v = verdict.toLowerCase();
  const rest = t.toLowerCase().startsWith(v) ? t.slice(v.length).replace(/^[\s:·,-]+/, "") : t;
  return rest || "a lead, never proven";
}

export type LegendRow = { verdict: string; hex: string; trust: string[] };
type Lean = { verdict?: string; trustLevel?: string };
/**
 * One shade per (verdict, trust label) pair in this model: the verdict colour for its most common label, the next shade of that
 * verdict for the next (VERDICT_SHADES). Colour and label are then one to one, so the label beside a colour in the legend is
 * exactly the label of every region drawn in it. Labels beyond the shades a verdict has share its last shade (legendRows then
 * shows them on one row, and the probe flags it).
 */
export function shadesOf(regions: Record<string, Lean>): Map<string, string> {
  const out = new Map<string, string>();
  for (const { verdict } of VERDICT_LEGEND) {
    const count = new Map<string, number>();
    for (const r of Object.values(regions)) if (r.verdict === verdict) { const w = trustWord(verdict, r.trustLevel); count.set(w, (count.get(w) ?? 0) + 1); }
    const shades = VERDICT_SHADES[verdict];
    [...count.entries()].sort((a, c) => c[1] - a[1] || a[0].localeCompare(c[0])).forEach(([w], i) => out.set(`${verdict}\0${w}`, shades[Math.min(i, shades.length - 1)]));
  }
  return out;
}
/** The colour a region is drawn in: its (verdict, trust label) shade, neutral when it has no verdict. */
export function hexOfRegion(shades: Map<string, string>, r?: Lean): string {
  if (!r?.verdict) return NEUTRAL_COLOUR;
  return shades.get(`${r.verdict}\0${trustWord(r.verdict, r.trustLevel)}`) ?? VERDICT_SHADES[r.verdict]?.[0] ?? NEUTRAL_COLOUR;
}
/**
 * The legend rows in the contract's verdict order: one row per colour drawn, each with the trust label(s) of that colour (one,
 * unless a verdict ran out of shades). A verdict no region carries keeps one row with no label.
 */
export function legendRows(regions: Record<string, Lean>): LegendRow[] {
  const shades = shadesOf(regions), rows: LegendRow[] = [];
  for (const { verdict, hex } of VERDICT_LEGEND) {
    const mine = [...shades.entries()].filter(([k]) => k.startsWith(`${verdict}\0`));
    if (!mine.length) { rows.push({ verdict, hex, trust: [] }); continue; }
    for (const [k, h] of mine) { const w = k.slice(verdict.length + 1); const row = rows.find((x) => x.verdict === verdict && x.hex === h); if (row) row.trust.push(w); else rows.push({ verdict, hex: h, trust: [w] }); }
  }
  return rows;
}

/** Is this coloured region's trust label shown beside the very colour it is drawn in, and alone on that row? */
export function legendShows(rows: LegendRow[], r: Lean, drawnHex: string): boolean {
  if (!r.verdict) return true;   // neutral, not coloured by a verdict: nothing to label
  const row = rows.find((x) => x.verdict === r.verdict && x.hex === drawnHex);
  return !!row && row.trust.length === 1 && row.trust[0] === trustWord(r.verdict, r.trustLevel);
}

/** The lines of a region card: neutral words only. A region with no lean says so */
export type CardLine = { text: string; kind: "name" | "role" | "verdict" | "trust" | "label" | "from" };
export function regionCardLines(r: RegionWords): CardLine[] {
  const out: CardLine[] = [{ text: r.name, kind: "name" }];
  if (r.role) out.push({ text: r.role, kind: "role" });
  if (r.verdict) {
    out.push({ text: `Lean verdict: ${r.verdict}`, kind: "verdict" });
    out.push({ text: `Trust: ${trustWord(r.verdict, r.trustLevel)}`, kind: "trust" });
    if (r.trust) out.push({ text: r.trust, kind: "label" });
    out.push({ text: "from your notes", kind: "from" });
  } else {
    out.push({ text: "Lean verdict: none", kind: "verdict" });
    out.push({ text: "Trust: no lead on record for this region", kind: "trust" });
    out.push({ text: "from regions.json", kind: "from" });
  }
  return out;
}

/**
 * A table header that says strength says trust instead. Plural "Strengths" (a SWOT grid) is a different word and is left alone.
 **/
export function neutralHeader(cell: string): string {
  return cell.replace(/^(\s*)(strength|how strong)\b/i, (_m, sp: string, w: string) => `${sp}Trust (was ${w})`);
}
/** Only the header is reworded: the card's own body text is the user's file, untouched. */
export function neutralMini<T extends { table: string[][] }>(m: T): T {
  if (!m.table.length || !m.table[0].some((c) => neutralHeader(c) !== c)) return m;
  return { ...m, table: [m.table[0].map(neutralHeader), ...m.table.slice(1)] };
}
