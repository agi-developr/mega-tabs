// F3 pick your forms: the page's code (extension/picks.html). Built by ext/build-picks.ts into extension/picks/app.js.
// It holds no form and no fit number: each pair comes from the Board helper (op picksnext), the user's tap goes back through picksput.
// Off unless this extension copy holds picks.json { "on": true }; off, the page says so and asks the helper nothing.
import { drawForm, paintCanvas, W, H, type Spec } from "../src/formdraw";

const HOST = "com.megatabs.board";
type Form = { id: string; name: string; spec: Spec };
type Next = { pair: { a: Form; b: Form } | null; picked: number; skipped: number; left: number; total: number };
const $ = (id: string) => document.getElementById(id)!;
const ask = (m: object): Promise<any> => chrome.runtime.sendNativeMessage(HOST, m).then((r: any) => { if (!r || r.error) throw new Error(r?.message || "the helper did not answer"); return r; });
const say = (t: string) => { $("main").replaceChildren(Object.assign(document.createElement("p"), { id: "say", textContent: t })); $("count").textContent = ""; $("skip").hidden = true; };

let cur: Next["pair"] = null, busy = false;
function card(f: Form, side: "a" | "b") {
  const b = document.createElement("button"); b.type = "button"; b.className = "card"; b.dataset.side = side; b.dataset.id = f.id;
  const c = document.createElement("canvas"); c.width = W; c.height = H; c.setAttribute("aria-label", f.name);
  paintCanvas(c.getContext("2d")!, drawForm(f.spec).ops);
  const n = document.createElement("span"); n.className = "name"; n.textContent = f.name;
  b.append(c, n); b.addEventListener("click", () => choose(f.id)); return b;
}
function show(n: Next) {
  cur = n.pair; $("count").textContent = `${n.picked} picked, ${n.left} pairs left`;
  if (!n.pair) { say(n.total ? "That was the last pair. Thank you." : "No pairs yet. Run: bun aidoor/picks.ts pairs"); return; }
  $("skip").hidden = false; $("main").replaceChildren(card(n.pair.a, "a"), card(n.pair.b, "b"));
  document.documentElement.dataset.pair = `${n.pair.a.id}|${n.pair.b.id}`;
}
async function choose(win: string) {
  if (!cur || busy) return; busy = true;
  try { await ask({ type: "picksput", a: cur.a.id, b: cur.b.id, win }); show(await ask({ type: "picksnext" })); }
  catch (e) { say("Could not save that: " + (e as Error).message); }
  busy = false;
}
addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || !cur) return;
  if (e.key === "ArrowLeft") choose(cur.a.id); else if (e.key === "ArrowRight") choose(cur.b.id); else if (e.key.toLowerCase() === "s") choose("skip");
});
$("skip").addEventListener("click", () => choose("skip"));

(async () => {
  const on = await fetch(chrome.runtime.getURL("picks.json"), { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((j) => j?.on === true).catch(() => false);
  if (!on) { say("Pick your forms is off in this copy."); return; }
  try { show(await ask({ type: "picksnext" })); } catch (e) { say("The Board helper is needed to pick forms: " + (e as Error).message); }
})();
