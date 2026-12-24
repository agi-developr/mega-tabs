// The placement footprint of a volumetric form that carries a board: the whole drawn form in world units (the clear plane, VolForm.size, stays smaller).
// Pure (no react, no three), so the page's placement and the door's both read it.
import { volForm, seatUnit } from "./formvol";
import type { Spec } from "./formdraw";
import { cardY } from "../aidoor/bubblegeom";

export type Foot = { w: number; y0: number; y1: number };   // width centred on `at`; y0 and y1 are the drawn bottom and top, in world units from cardY(at)
/** A 2x2, loop or layers form with a board as drawn at floor point `at` (the seat unit of that distance); null for a form without a board and for a system or table, which place by their own rule. */
export function formFoot(spec: Spec, title: string | undefined, at: [number, number]): Foot | null {
  if (spec.kind === "system" || spec.kind === "table") return null;
  const f = volForm(spec, title); if (!f?.foot) return null;
  const u = seatUnit(Math.hypot(at[0], cardY(at) - 5, at[1]));   // formvol3d volPose: EYE = [0, 5, 0]
  return { w: f.foot.w * u, y0: f.foot.y0 * u, y1: f.foot.y1 * u };
}
