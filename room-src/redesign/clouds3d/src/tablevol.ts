// Volumetric engine: a table (formdraw.ts kind "table") as one walkable object.
// The header is the nearest slab and each row after it is a slab one step further back, so the table reads top down and walking round it shows the steps.
// Cells are pills standing on their row's slab with their words printed on the front. Column widths come from tablePlan (formdraw.ts), the same
// plan the flat tile uses, so the flat fallback and this object agree on what fits. Pure layout, no three.js; units are seat px (formvol.ts header).
// A table faces the seat square like a system (formvol3d volPose), so a word's seat size depends on its depth alone.
import { INK, ACCENT, PAPER, TINT, ACCENT_TINT, tablePlan, type Spec } from "./formdraw";
import type { Part, V3, VolForm } from "./formvol";

type Tbl = Extract<Spec, { kind: "table" }>;
/** Word size for every cell: the deepest row (12 steps back) still reads 26 px or more from the seat (tablevol.test.ts checks it). */
export const TABLE_PX = 30;
export const TABLE_STEP = 8;
const SLAB_D = 14, PILL_D = 12, LIFT = 1.5, GAP = 8, PADX = 16, PADY = 10, SLAB_PAD = 14;
/** Body budget in seat px: 1840 wide, 860 tall (a title adds 100 in volForm, so the whole stays inside 1840 x 960). */
export const TABLE_MAX: [number, number] = [1840, 860];

export function table(s: Tbl): VolForm {
  const parts: Part[] = [], pl = tablePlan(s, TABLE_PX, TABLE_MAX[0] - 2 * SLAB_PAD, TABLE_MAX[1], { padX: PADX, padY: PADY, gap: GAP, minW: 110 });
  const slabW = pl.w + 2 * SLAB_PAD, n = pl.lines.length;
  let y = pl.h / 2;
  pl.lines.forEach((row, i) => {
    const h = pl.rowH[i], cy = y - h / 2, z = -i * TABLE_STEP, head = i === 0;
    parts.push({ t: "box", c: [0, cy, z], s: [slabW, h + 4, SLAB_D], color: head ? ACCENT_TINT : TINT });
    let x = -pl.w / 2;
    row.forEach((ls, j) => {
      const cw = pl.colW[j], cx = x + cw / 2, zc = z + SLAB_D / 2 + PILL_D / 2 - 3, zf = zc + PILL_D / 2;
      parts.push({ t: "pill", c: [cx, cy, zc], w: cw, h: h - 8, d: PILL_D, color: PAPER, rim: head ? ACCENT : undefined });
      const step = TABLE_PX * 1.2;
      ls.forEach((l, k) => parts.push({ t: "label", text: l, c: [cx, cy + ((ls.length - 1) / 2 - k) * step, zf + LIFT], px: TABLE_PX, color: head ? ACCENT : INK, bold: head || j === 0, anchor: "center", printed: true }));
      x += cw + GAP;
    });
    y -= h + GAP;
  });
  return { parts, size: [slabW, pl.h, (n - 1) * TABLE_STEP + SLAB_D + PILL_D] as V3, problems: pl.problems };
}
