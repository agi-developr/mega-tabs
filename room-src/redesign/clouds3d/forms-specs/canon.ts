// the forms whose framework IS a shape (never moved by assign-variants.ts), and the layouts that add a meaning of their own. Shared by the
// assigner and forms-specs/formdraw.test.ts (the assigner runs on import, so the lists live here).
import { NAMED_LAY } from "../src/formvariants.ts";
/** forms whose own meaning picks the layout (working-backwards: the chevrons, lay 4, a chain of arrow plates; it parts it from the ABC model, which was its last twin in the reasoning sheet) */
export const PINNED: Record<string, number> = { "pdca-cycle": 1, "five-whys": 1, "monroes-motivated-sequence": 2, "value-proposition-canvas": 1, "user-story-map": 2, "pareto-chart": NAMED_LAY.pareto, "pareto-principle": NAMED_LAY.pareto, "power-law-thinking": 2, "congruence-model": 3, "value-chain": NAMED_LAY.valueChain, "soft-systems-modelling": NAMED_LAY.splitLoop, "kano-model": NAMED_LAY.kano, "working-backwards": 4 };
/** kinds whose frameworks are their shape (a network of forces, a funnel, a treemap, swim lanes, a fishbone, a Wardley map, a Venn, concentric rings...): never moved */
export const CANON_KINDS = new Set(["network", "funnel", "treemap", "swim", "fishbone", "wardley", "xyz", "venn", "radar", "model", "gantt", "links", "rings"]);
/** single forms that are their shape: the 2x2 tables, the scoring table */
export const CANON_IDS = new Set(["swot-analysis", "tows-matrix", "ansoff-matrix", "comparative-advantage", "rice-scoring", "diverging-bar-chart", "force-field-diagram", "soap-note", "core-competence", "organization-chart", "chain-of-command"]);
/** a layout that adds a meaning (a running total, log axes, a release cut, steps run in parallel): only a PINNED form may wear it */
export const meaningLay = (kind: string, lay: number): boolean => !!lay && (kind === "bars" || (kind === "board" && lay === NAMED_LAY.slice) || (kind === "flow" && lay === NAMED_LAY.fork));
/** the door refusal (aidoor/forms.ts fillSpec, aidoor/make.ts drawn spec): null when the spec may wear its layout, else one plain line */
export const meaningRefused = (s: any): string | null => meaningLay(String(s?.kind ?? ""), Number(s?.lay ?? 0)) && PINNED[String(s?.id ?? "")] !== s?.lay ? `refused: lay ${s?.lay} is a meaning layout of ${s?.kind} (a running total, log axes, a release cut or a parallel fork); only the form whose framework means it wears it (forms-specs/canon.ts PINNED)` : null;
