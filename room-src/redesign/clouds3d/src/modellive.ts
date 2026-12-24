// a live model block. When the models switch is on, a model spec with
// live: true opens full window with its sliders (at most 2, the fields marked slider in src/models.ts); moving one recomputes the numbers
// in typed code and repaints the drawing. Nothing is saved: the room keeps the numbers the AI filled.
// The switch is a file beside the page, models.json { "on": true }: the extension folder in a test copy, dist/ on the dev page. No file: off,
// and a live block opens as the still drawing. The store export refuses the file (scripts/store-build.ts).
import { MODELS, checkModel, type ModelKind } from "./models";

let on = false;
const ready: Promise<boolean> = typeof location === "undefined" ? Promise.resolve(false)
  : fetch(new URL("models.json", location.href), { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((j) => (on = j?.on === true)).catch(() => (on = false));
/** The switch as read at load (false until the file answers; it answers long before a click). */
export const modelsOn = (): boolean => on;
export const modelsReady = (): Promise<boolean> => ready;

type ModelSpec = { kind: "model"; model: ModelKind; p: Record<string, number>; live?: boolean };
// a room file edited by hand can hold a bad model: it never gets sliders (the same check the door runs on every write)
export const isLiveModel = (s: { kind?: string; live?: unknown }): s is ModelSpec => s?.kind === "model" && s.live === true && on && checkModel(s).length === 0;
export const SLIDER_ROOM = 112;   // px the slider row takes under the drawing

/** The slider row for one live model. repaint gets the new spec after every move; the spec passed in is never changed. */
export function sliderRow(spec: ModelSpec, repaint: (s: ModelSpec) => void): HTMLElement {
  const row = document.createElement("div"); row.className = "model-sliders"; row.setAttribute("role", "group"); row.setAttribute("aria-label", "Model numbers");
  Object.assign(row.style, { position: "fixed", left: "50%", bottom: "16px", transform: "translateX(-50%)", display: "flex", gap: "40px", zIndex: "31",
    font: "16px/1.3 -apple-system, Helvetica, sans-serif", color: "#2b2a27", background: "#efe9dd", padding: "14px 24px", borderRadius: "10px", cursor: "default" });
  for (const ev of ["click", "pointerdown", "wheel"]) row.addEventListener(ev, (e) => e.stopPropagation());
  let cur: ModelSpec = { ...spec, p: { ...spec.p } };
  for (const f of MODELS[spec.model].fields.filter((x) => x.slider).slice(0, 2)) {
    const lab = document.createElement("label"); Object.assign(lab.style, { display: "grid", gap: "6px", minWidth: "260px" });
    const head = document.createElement("span"), input = document.createElement("input");
    const say = (v: number) => (head.textContent = `${f.label}: ${v}${f.unit ? " " + f.unit : ""}`);
    input.type = "range"; input.min = String(f.min); input.max = String(f.max); input.step = String(f.step); input.value = String(cur.p[f.k]); input.dataset.k = f.k;
    input.setAttribute("aria-label", f.label); input.style.accentColor = "#b8744c"; say(cur.p[f.k]);
    input.addEventListener("input", () => {
      const v = Number(input.value), next: ModelSpec = { ...cur, p: { ...cur.p, [f.k]: v } };
      if (checkModel(next).length) return;   // the range input cannot leave its bounds; the check is the same one the door runs
      cur = next; say(v); repaint(cur);
    });
    lab.append(head, input); row.appendChild(lab);
  }
  return row;
}
