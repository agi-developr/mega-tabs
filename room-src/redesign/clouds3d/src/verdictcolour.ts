// Never by the model file's own colours, and never as "strength", "talent", "better" or "proven".
// Three verdict colours plus a neutral for regions with no lean. The palette is calm and deliberately not a red-to-blue ramp, and none of the
// three reads as "good": the colour says which verdict a region carries, and its trust label travels with it: beside the colour in the legend every time the model is on screen, in full on the region card.
export const NEUTRAL_COLOUR = "#d4cfc4";
export const VERDICT_COLOUR: Record<string, string> = { holds: "#3f6f8a", mixed: "#c2a35a", "method-likely": "#8c7aa6" };
/** Legend wording; no strength words. */
export const VERDICT_LEGEND: { verdict: string; hex: string }[] = [
  { verdict: "holds", hex: VERDICT_COLOUR.holds },
  { verdict: "mixed", hex: VERDICT_COLOUR.mixed },
  { verdict: "method-likely", hex: VERDICT_COLOUR["method-likely"] },
];
export const LEGEND_NOTE = "Lean verdict and its trust label beside each colour: a lead, never proven. Click a region for its full label.";
/** One fixed opacity for every see-through part (the outer shell and what lies under it): a constant, so opacity can never carry a number. */
export const SEE_THROUGH_OPACITY = 0.55;
export const verdictHex = (verdict?: string) => (verdict && VERDICT_COLOUR[verdict]) || NEUTRAL_COLOUR;
/**
 * The shades of each verdict colour, first = the verdict colour itself. A verdict whose regions carry more than one trust label
 * gives each label its own shade (regionwords.ts shadesOf), so one colour on the model always means one trust label.
 */
export const VERDICT_SHADES: Record<string, string[]> = { holds: [VERDICT_COLOUR.holds, "#5f8fab"], mixed: [VERDICT_COLOUR.mixed, "#8f7433"], "method-likely": [VERDICT_COLOUR["method-likely"], "#6d5c8a"] };

type Obj = { name: string; parent: Obj | null; traverse: (f: (o: Obj) => void) => void } & Record<string, any>;
/**
 * Paint every mesh under `root` from the verdict of its region (the nearest ancestor named in `regions`), on a private clone of its material.
 * Texture, vertex colours and the file's own colour are dropped; transparency is kept as structure (the file marks its shell see-through) at one fixed opacity.
 * Returns region node name -> hex actually applied, for the probe.
 */
export function paintByVerdict<R extends { verdict?: string }>(root: Obj, regions: Record<string, R>, hexOf: (r: R | undefined) => string = (r) => verdictHex(r?.verdict)): Record<string, string> {
  const out: Record<string, string> = {};
  root.traverse((m) => {
    if (!m.isMesh || Array.isArray(m.material)) return;
    let n: Obj | null = m; while (n && !regions[n.name]) n = n.parent;
    const hex = hexOf(n ? regions[n.name] : undefined);
    const mm = m.material.clone(); mm.color?.set(hex); mm.map = null; mm.vertexColors = false;
    if (mm.transparent) mm.opacity = SEE_THROUGH_OPACITY; else mm.opacity = 1;
    mm.needsUpdate = true; m.material = mm; if (n) out[n.name] = hex;
  });
  return out;
}
