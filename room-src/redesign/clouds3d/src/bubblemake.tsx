// MT-Make (briefs/MT-Make.md K1-K5; ISA C96): he asks for a thing from inside the room, in his own words.
// M (or "Make", shown beside "Note" only when the pointer nears the top-right corner) opens one ask line at the bottom. Enter sends his
// words to the door (POST /ask), which keeps them beside the room document; a maker or an AI session answers (aidoor/make.ts) and the
// thing stands beside what he was looking at, his view unmoved (the door places it; bubblethings pulls it; an off-screen one gets
// MT-AIBubble's chip). One small line shows the ask while it is open, with the time measured for whoever answers it; it is gone once
// the ask is done. A price shows before any paid rung, and Y is his yes. No maker connected: one quiet line, his words kept.
// Draws nothing at rest and makes no call at rest: it reads /asks only while an ask of this page is open.
import { useEffect } from "react";
import { whereFrom } from "../aidoor/bubblegeom";

// N4 (MT-Make2): his words go only to a door on this machine; any other ?door= is ignored. In the extension the door is the page's own
// mtdoor: (bubble-boot.js answers /ask, /asks, /ask-drop in the page and hands them to the Make helper; MT-Narrow5 row 11)
const DOOR = ((d) => (d === "mtdoor:" || (d && /^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}$/.test(d)) ? d : "http://127.0.0.1:5183"))(new URLSearchParams(location.search).get("door"));
const bubbleKey = (room: string) => room.replace(/\/[^/]+$/, "") + "/Bubble";
const INK = "#2b2a27";
/** One unit that never breaks across lines (MT-Check5 walk: "…take / it out" at 1080, "press / I to take it out" at 920): non-breaking spaces. */
const TAKE = "press I to take it out".replace(/ /g, "\u00a0");
type Made = { rung: string; source: string; licence: string; author: string; cost_usd: number };
type Ask = { id: string; words: string; kind: string; query: string; status: string; by?: string; ends_at?: number; eta_s?: number | null; why?: string; usd?: number; yes?: boolean; price_token?: string; paying?: boolean; again?: boolean; claimed_at?: number; expired?: number; title?: string; made?: Made; wait?: string; thing?: string; src?: string; shape?: boolean };
type Page = { connected: string[]; count: number; cap: number; asks: Ask[] };
const WHAT: Record<string, string> = { picture: "a picture", model: "a 3D model", diagram: "a drawing", other: "it" };
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } };
/** One line naming where a made thing came from, its licence, author and cost (also used by the focus caption in bubble.tsx). */
export const madeLine = (m: Made) => `${m.rung[0].toUpperCase()}${m.rung.slice(1)} · ${/^https?:/.test(m.source) ? host(m.source) : m.source} · ${m.licence} · ${m.author.slice(0, 40)} · ${m.cost_usd ? "$" + m.cost_usd.toFixed(3) : "free"}`;

export function BubbleMake({ room }: { room: string }): null {
  const key = new URLSearchParams(location.search).get("bubbleroom") || bubbleKey(room);
  useEffect(() => {
    const KEEP = "megatabs-make-kept:" + key;   // his words when no door could keep them (an older door without /ask)
    const st = { bview: null as null | { id: string; pose: { pos: number[]; yaw: number; pitch: number } }, mine: new Set<string>(), thing: null as string | null, shown: "", ended: "", timer: 0 as unknown as ReturnType<typeof setTimeout>, poll: 0 as unknown as ReturnType<typeof setTimeout>, since: 0, price: null as Ask | null, where: "", log: [] as string[], follow: 0 };
    const post = (path: string, body: object) => fetch(DOOR + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ room: key, ...body }) }).then((r) => r.json()).catch(() => ({ error: "the door did not answer" }));
    const css = document.createElement("style");
    css.textContent = ".bubble-make{opacity:0;transition:opacity .3s}.bubble-make.near{opacity:.38}.bubble-make:hover{opacity:1}body:has(.reader) .bubble-make,body:has(.reader) .make-box,body:has(.reader) .make-line{display:none!important}body.writing .make-line{opacity:0!important}"
      + ".make-box,.make-line{position:fixed;left:50%;transform:translateX(-50%);z-index:21;background:rgba(255,255,255,.9);backdrop-filter:blur(6px);border-radius:12px;color:#4a463f;font:16px/1.4 -apple-system,Helvetica,sans-serif;text-align:center}"
      + ".make-box{bottom:20px;padding:10px 14px;width:min(620px,80vw)}.make-box input{width:100%;box-sizing:border-box;border:1px solid #ddd5c6;border-radius:8px;padding:8px 10px;font:18px -apple-system,Helvetica,sans-serif;color:" + INK + ";background:#fffdf9;outline:none}"
      + ".make-box .dim{margin-top:6px;font-size:13px;color:#8a857b;text-wrap:pretty}.make-line{bottom:20px;padding:8px 16px;max-width:820px;text-wrap:pretty;pointer-events:none;transition:opacity .4s}";
    document.head.appendChild(css);
    // ---- the Make word, beside Note, only near the top-right corner
    const b = document.createElement("button"); b.className = "bubble-make"; b.textContent = "Make"; b.title = "Ask for a picture, a 3D model or a drawing to stand here (M)";
    Object.assign(b.style, { position: "fixed", top: "14px", right: "186px", zIndex: "20", padding: "8px 16px", borderRadius: "18px", border: "1px solid #ddd5c6", background: "#fffdf9", color: INK, font: "500 14px -apple-system, Helvetica, sans-serif", cursor: "pointer" });
    b.onclick = () => open(); document.body.appendChild(b);
    const near = (e: PointerEvent) => b.classList.toggle("near", e.clientY < 70 && e.clientX > innerWidth - 340); addEventListener("pointermove", near);
    // ---- the status line
    const line = document.createElement("div"); line.className = "make-line"; line.style.opacity = "0"; document.body.appendChild(line);
    css.textContent += ".make-line button{pointer-events:auto;margin-left:10px;padding:2px 10px;border-radius:10px;border:1px solid #ddd5c6;background:#fffdf9;color:" + INK + ";font:14px -apple-system,Helvetica,sans-serif;cursor:pointer}";
    // a finished line (done, nothing found) goes at his next click or key, so it never sits on the caption of the thing he goes into
    const served = (e: Event) => { if ((e.target as HTMLElement)?.closest?.(".make-line")) return; if (!st.price && !st.mine.size && st.shown) { st.where = ""; st.thing = null; say(""); } }; addEventListener("pointerdown", served, true);
    // row 14 P2 (manager ruling on MT-Check10): the line naming a thing goes the moment that thing is taken out, with no fade under the take-out words
    const gone = (e: Event) => { const id = (e as CustomEvent<{ id?: string }>).detail?.id; if (!id || st.thing !== id || st.price) return;
      clearInterval(st.follow); line.style.transition = "none"; st.where = ""; st.thing = null; say(""); void line.offsetWidth; line.style.transition = ""; };
    addEventListener("megatabs:taken-out", gone);
    // N5 (MT-Make2): a line is shown when its words change, never again on every poll, so a fading line stays gone
    let said = "";
    // MT-Make7: a timed line that ran out forgets its words, so the same words said again show again
    const say = (t: string, ms = 0, acts: [string, () => void][] = []) => { if (t && t === said) return; said = t; clearTimeout(st.timer); st.shown = t; line.textContent = t;
      for (const [label, fn] of acts) { const bt = document.createElement("button"); bt.textContent = label; bt.onclick = (e) => { e.stopPropagation(); fn(); }; line.appendChild(bt); }
      line.style.opacity = t ? "1" : "0"; document.body.classList.toggle("making", !!t); if (t && ms) st.timer = setTimeout(() => { said = ""; st.shown = ""; line.textContent = ""; line.style.opacity = "0"; document.body.classList.remove("making"); }, ms); };
    // F1 + F10: he drops an open ask, and leaves a price, with a click on the line; Esc keeps meaning Back everywhere outside the ask line
    const drop = (id: string, words = "Dropped it · nothing was made") => { st.price = null; say(words, 3000); st.mine.add(id); st.since = Date.now(); void post("/ask-drop", { id }).then(() => tick()); };
    const yes = (a: Ask) => { st.price = null; say("Making it with AI"); st.mine.add(a.id); st.since = Date.now(); void post("/ask-yes", { id: a.id, token: a.price_token }).then(() => tick()); };
    // ---- the ask line
    let box: HTMLDivElement | null = null;
    const close = () => { box?.remove(); box = null; document.body.classList.remove("writing"); };
    const open = () => {
      if (box || document.querySelector(".reader") || document.querySelector(".bubble-draw")?.textContent === "Drawing: on") return;
      say(""); box = document.createElement("div"); box.className = "make-box";
      const inp = document.createElement("input"); try { const kept = localStorage.getItem(KEEP); if (kept) { inp.value = kept; localStorage.setItem(KEEP, ""); } } catch {} inp.placeholder = "What should stand here? A picture, a 3D model or a drawing of …"; inp.maxLength = 200;
      const dim = document.createElement("div"); dim.className = "dim"; dim.textContent = "Searches public libraries with only the words you type · Enter asks · Esc closes";
      box.append(inp, dim); document.body.appendChild(box); document.body.classList.add("writing");
      inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === "Escape") { e.preventDefault(); close(); } else if (e.key === "Enter") { e.preventDefault(); const w = inp.value.trim(); close(); if (w) void send(w); } };
      inp.onkeyup = (e) => e.stopPropagation(); setTimeout(() => inp.focus(), 0);
    };
    const send = async (words: string) => {
      if (st.ended && st.shown === st.ended) say("");   // row 26: a next ask clears an ended ask's line
      const a: Ask & { error?: string } = await post("/ask", { words });
      if (a.error) { if (a.error === "the door did not answer" || a.error === "not found") { try { localStorage.setItem(KEEP, words); } catch {} say("No maker is connected · your words are kept", 6000); } else say(a.error, 6000); return; }
      st.mine.add(a.id); st.since = Date.now(); void tick();
    };
    // ---- reading the asks: only while one of his is open (fast for 30 s, then every 5 s)
    const tick = async () => {
      clearTimeout(st.poll); if (!st.mine.size) return;
      const p: Page | null = await fetch(`${DOOR}/asks?room=${encodeURIComponent(key)}&t=${Date.now()}`, { cache: "no-store" }).then((r) => r.json()).catch(() => null);
      const a = p?.asks?.filter((x) => st.mine.has(x.id)).pop();   // a door that answered with an error (no asks) is read as no answer
      if (p && a) show(a, p);
      if (p?.asks) for (const id of [...st.mine]) { const x = p.asks.find((y) => y.id === id); if (!x || ["done", "none", "failed", "dropped"].includes(x.status)) { if (x?.status === "done") dispatchEvent(new Event("megatabs:bubble-pull")); st.mine.delete(id); } }
      // MT-Make9 row 2: the door ends an ask nobody answers when it is next read, so a slow poll (5 s after the first 30 s) showed "it ends in 1 s"
      // and let it end up to 5 s late (dead case: shown 60 s, ended after 64 s); one read is now due just after the time the line shows
      let next = Date.now() - st.since < 30000 ? 600 : 5000;
      for (const x of p?.asks ?? []) if (st.mine.has(x.id) && x.ends_at) next = Math.min(next, Math.max(200, x.ends_at - Date.now() + 300));
      if (st.mine.size) st.poll = setTimeout(tick, next);
    };
    const show = (a: Ask, p: Page) => {
      const what = `“${a.words}”`, about = (s?: number | null) => (s ? ` · about ${s} s` : "");
      st.price = a.status === "price" ? a : null;
      if (a.status === "done") { void landed(a); return; }
      // P1 (MT-Make4): a library that did not answer ends with one line and one action, Ask again (the same words, a new ask); it stays until he acts or clicks away
      // row 14 P5: an ask that ended for want of a shape opens the ask line again with his words in it, to say what it should be (the same words sent again would end the same way)
      // MT-Narrow5 row 26 (re-walk B): an ended ask's line never stays: left alone it goes after 8 s; Esc, Ask again and any next ask clear it at once
      if (a.status === "none" || a.status === "failed") { say(a.why ?? "Nothing was made", 8000, a.again ? [["Ask again", () => { say(""); if (a.shape) { try { localStorage.setItem(KEEP, a.words); } catch {} open(); } else void send(a.words); }]] : []); st.ended = st.shown; return; }
      // MT-Make7: a kept ask's line stays while it is kept (a timed line re-said on every poll went blank at 6 s and never came back); Drop like any open ask
      if (a.status === "full") { say(a.why ?? "The room is full · your ask is kept", 0, [["Drop", () => drop(a.id)]]); return; }
      if (a.status === "price") { say(`${a.why ?? `Make it with AI for about ${(a.usd ?? 0).toFixed(2)}?`} · Y makes it`, 0, [[`Make it · ${(a.usd ?? 0.04).toFixed(2)}`, () => yes(a)], ["Leave it", () => drop(a.id, "Left it · nothing was charged")]]); return; }
      // M3 (MT-Make4): past the seconds shown the line says so once (never a promise left standing); while paying it says an AI picture is being made
      if (a.status === "working") { const over = !!a.eta_s && !!a.claimed_at && Date.now() - a.claimed_at > a.eta_s * 1000;
        // M3 (MT-Check4 R9): the one working on it stopped beating: never "still trying" with nobody at work; it is kept and goes to the next answerer
        if (!p.connected.includes((a.by ?? "").startsWith("ai") ? "ai" : "maker")) { say(`Nobody is working on ${what} now · it is kept and goes to the next one that connects`, 0, [["Drop", () => drop(a.id)]]); return; }
        const verb = a.paying ? "Making an AI picture of" : (a.by ?? "").startsWith("ai") ? "The AI is making" : "Looking for";
        say(`${verb} ${a.paying ? `“${a.query}”` : what}${a.expired ? " again" : ""}${over ? ` · taking longer than the ${a.eta_s} s shown · still trying` : about(a.eta_s)}`, 0, [["Drop", () => drop(a.id)]]); return; }
      // asked: who could answer it, and how long that one takes (the door gives the wait of the one that would take it next)
      const can = p.connected.includes("ai") || (p.connected.includes("maker") && a.kind !== "other" && a.wait !== "ai");
      // note 2 (MT-Make5): an ask nobody can answer says so and when it ends (the door's ends_at), and stays up until it ends; never a thing
      // that appears later from an ask he has forgotten
      const ends = a.ends_at ? ` · it ends in ${Math.max(1, Math.ceil((a.ends_at - Date.now()) / 1000))} s unless one connects` : " · your ask is kept";
      if (!p.connected.length) say(`No maker is connected${ends}`, 0, [["Drop", () => drop(a.id)]]);
      else if (!can) say(`Waiting for an AI to read it${ends}`, 0, [["Drop", () => drop(a.id)]]);
      else say(`${a.why ? a.why + " · " : ""}${a.expired ? "Asked again for" : "Asked for"} ${what}${about(a.eta_s)}`, 0, [["Drop", () => drop(a.id)]]);
    };
    // ---- done: the name, how it was made, and where it stands from where he looks (manager 15:02: at the seat it lands off screen,
    // and "nothing seemed to happen" is the failure). Off screen, Enter takes him there through MT-Aibubble's chip; his view never moves by itself.
    // MT-Make8 (manager 22:03): while a line with a direction word stands, the word follows his view: he turns past the thing and "to your
    // right" becomes "to your left" or "behind you"; while the thing stands whole in view the word goes (a made thing keeps its name and I, for
    // 6 s; the line for his own note goes), and comes back if he turns on past it. Never a side that is wrong now. Reads the page's things and
    // pose every 300 ms, only while that line stands (his click, Enter or the 6 s end it).
    const follow = (id: string, text: (w: string) => string) => {
      clearInterval(st.follow); let cur = st.shown, w = st.where;
      st.follow = window.setInterval(() => {
        if (!cur || st.shown !== cur) { clearInterval(st.follow); return; }
        const row = ((window as unknown as { __bubbleThingsProbe?: () => { things: { id: string; at: [number, number]; whole: boolean }[] } }).__bubbleThingsProbe?.()?.things ?? []).find((t) => t.id === id);
        const p = (window as unknown as { __bubbleNav?: { pose: () => { pos: number[]; yaw: number; pitch?: number } } }).__bubbleNav?.pose(); if (!row || !p) return;
        const nw = row.whole ? "" : whereFrom(row.at, p, { aspect: innerWidth / Math.max(innerHeight, 1) }).words;
        if (nw !== w) { w = nw; st.where = nw; cur = text(nw); say(cur, nw ? 0 : 6000); }
      }, 300);
    };
    const landed = async (a: Ask) => {
      const how = !a.made ? "" : a.made.cost_usd ? "$" + a.made.cost_usd.toFixed(3) : /drawn/.test(a.made.rung) ? "drawn" : "found", name = a.title ?? a.query;
      let row: { id: string; at: [number, number]; whole: boolean } | undefined;
      for (let i = 0; i < 30 && !row; i++) { row = ((window as unknown as { __bubbleThingsProbe?: () => { things: { id: string; at: [number, number]; whole: boolean }[] } }).__bubbleThingsProbe?.()?.things ?? []).find((t) => t.id === (a as Ask & { thing?: string }).thing); if (!row) await new Promise((r) => setTimeout(r, 100)); }
      const p = (window as unknown as { __bubbleNav?: { pose: () => { pos: number[]; yaw: number; pitch?: number } } }).__bubbleNav?.pose();
      let where = "";
      if (row && p && !row.whole) {   // the side is the chip's (MT-AIBubble), so the words and the chip he sees always agree; behind him is said too
        where = whereFrom(row.at, p, { aspect: innerWidth / Math.max(innerHeight, 1) }).words; }   // P2: one rule with the chip (whereFrom), never whichever chip shows first
      st.where = where; st.thing = a.thing ?? null;
      const L = (window as unknown as { __bubbleLoads?: { ok: Set<string>; bad: Set<string> } }).__bubbleLoads, has = (set?: Set<string>) => !!a.src && !!set && [...set].some((x) => x.endsWith(a.src!) || decodeURIComponent(x).endsWith(decodeURIComponent(a.src!)));
      if (a.src) for (let i = 0; i < 60 && !has(L?.ok) && !has(L?.bad); i++) await new Promise((r) => setTimeout(r, 100));
      if (a.src && has(L?.bad)) { st.where = ""; say(`${name} came but could not be shown · ${TAKE}`); return; }
      if (a.src && !has(L?.ok)) { say(`${name} is still loading · ${TAKE}`); return; }
      const text = (w: string) => (w ? `${name} · ${how} · ${w} · Enter goes there · ${TAKE}` : `${name} · ${how} · ${TAKE}`);
      say(text(where), where ? 0 : 6000); if (where && row) follow(row.id, text);
    };
    // ---- MT-Narrow2 L2 (ISA C90): a note he wrote that found no free spot in view never reads as lost. bubblethings says where it went
    // ("megatabs:new-out-of-view" with his words); the same one line a made thing gets: his words, where it stands, Enter goes there (the chip's glide).
    // A Make ask in flight keeps its own line; the chip still shows. Nothing is drawn at rest: the line goes at his next click, like every finished line.
    const outOfView = async (e: Event) => {
      const d = (e as CustomEvent<{ id: string; side: "left" | "right"; at: [number, number]; text?: string }>).detail; if (!d?.text || !Array.isArray(d.at)) return;
      const p = (window as unknown as { __bubbleNav?: { pose: () => { pos: number[]; yaw: number } } }).__bubbleNav?.pose(); if (!p || st.price || st.mine.size || box) return;
      const where = whereFrom(d.at, p, { aspect: innerWidth / Math.max(innerHeight, 1) }).words;   // P2: the same rule as the chip and a made thing's line
      const words = d.text.length > 48 ? d.text.slice(0, 46).trimEnd() + "…" : d.text;
      const text = (w: string) => (w ? `“${words}” · ${w} · Enter goes there` : "");
      st.where = where; st.thing = null; say(text(where)); if (d.id) follow(d.id, text);
    };
    addEventListener("megatabs:new-out-of-view", outOfView);
    // ---- MT-Narrow5 row 18 (AI-06): the AI put a batch down beside a named thing or region: one line, "5 added beside <name> · Enter goes there"
    // (Enter while some of it stands out of his view: the chip's glide), and how many wait when the room was full. The line names the batch, so I takes
    // the whole batch out (the door's undo takes every thing of a batch). Waits up to 3 s for the page to draw the new things.
    const batchIn = async (e: Event) => {
      const b = (e as CustomEvent<{ id: string; n: number; ids: string[]; name: string; waiting: number; view?: { pos: number[]; yaw: number; pitch: number } | null }>).detail; if (!b || (!b.n && !b.waiting)) return;
      type Row = { id: string; at: [number, number]; whole: boolean };
      const rows = () => ((window as unknown as { __bubbleThingsProbe?: () => { things: Row[] } }).__bubbleThingsProbe?.()?.things ?? []).filter((t) => b.ids.includes(t.id));
      for (let i = 0; i < 30 && rows().length < b.ids.length; i++) await new Promise((r) => setTimeout(r, 100));
      const p = (window as unknown as { __bubbleNav?: { pose: () => { pos: number[]; yaw: number; pitch?: number } } }).__bubbleNav?.pose(); if (!p || st.price || st.mine.size || box) return;
      const out = rows().find((t) => !t.whole), where = out ? whereFrom(out.at, p, { aspect: innerWidth / Math.max(innerHeight, 1) }).words : "";
      const text = (w: string) => `${b.n ? b.n + " added" : "nothing added"} beside ${b.name}${w ? " · Enter goes there" : ""}${b.waiting ? ` · ${b.waiting} waiting: the room is full` : ""}`;
      st.bview = b.view && b.ids[0] ? { id: b.ids[0], pose: b.view } : null; st.where = where; st.thing = b.ids[0] ?? null; say(text(where), where ? 0 : 6000); if (out) follow(out.id, text);
    };
    addEventListener("megatabs:batch", batchIn);
    // ---- MT-Narrow4 Home (manager 21:18, MT-Check7 R15): Home is the start seat and never zooms out; arriving there with some of his things outside
    // the view, the one line says how many and which way ("6 more · to your right"). It is recounted after his keys or wheel and goes when all are in
    // view, or at his next click like every finished line. No new element.
    let homeLine = "";
    const homeCount = () => {
      const P = (window as unknown as { __bubbleThingsProbe?: () => { things: { kind?: string; whole?: boolean; free?: boolean; at?: [number, number] }[] } }).__bubbleThingsProbe?.();
      const p = (window as unknown as { __bubbleNav?: { pose: () => { pos: number[]; yaw: number; pitch?: number } } }).__bubbleNav?.pose(); if (!P || !p) return "";
      const out = P.things.filter((t) => t.kind !== "drawing-of" && !(t.free ?? t.whole) && Array.isArray(t.at)); if (!out.length) return "";   // MT-Narrow5 row 3: whole in the free view
      const l = out.filter((t) => whereFrom(t.at!, p, { aspect: innerWidth / Math.max(innerHeight, 1) }).side === "left").length, r = out.length - l;
      return l && r ? `${out.length} more · ${l} to your left, ${r} to your right` : `${out.length} more · to your ${r ? "right" : "left"}`;
    };
    // the line's own box can cover a thing: count, show it, count again with it standing, until the count holds (at most three passes)
    const settle = () => { for (let i = 0; i < 3; i++) { const n = homeCount(); if (n === homeLine && i) break; homeLine = n; say(n); if (!n) break; } };
    const homeLanded = () => { if (st.price || st.mine.size || box || st.where) return; homeLine = ""; settle(); };
    // D7 a: a resize while he rests at the Home seat (bubble.tsx sends this once the camera has the new size): the count is made again for the new
    // size, unless another line has taken its place
    const homeResettle = () => { if (st.price || st.mine.size || box || st.where || (st.shown && st.shown !== homeLine)) return; homeLine = ""; settle(); };
    const homeLeft = () => { if (homeLine && st.shown === homeLine) say(""); homeLine = ""; };   // a new Home press: the old count goes until he arrives
    let recountT = 0; const recount = () => { if (!homeLine) return; clearTimeout(recountT); recountT = window.setTimeout(() => { if (st.shown !== homeLine) { homeLine = ""; return; } settle(); }, 350); };
    addEventListener("bubble:home-landed", homeLanded); addEventListener("bubble:home-resettle", homeResettle); addEventListener("bubble:home", homeLeft); for (const e of ["keyup", "wheel", "megatabs:landed"]) addEventListener(e, recount, { passive: true });
    // ---- keys: M opens the ask line; while a price shows, Y is his yes and Esc leaves it
    const k = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || e.metaKey || e.ctrlKey || e.altKey || e.repeat || document.querySelector(".reader")) return;
      const c = e.key.toLowerCase();
      if (st.price && c === "y") { e.preventDefault(); e.stopImmediatePropagation(); yes(st.price); return; }   // Esc is never taken here (F10): "Leave it" is on the line
      if (e.key === "Enter" && st.where && st.bview && st.thing === st.bview.id) { e.preventDefault(); e.stopImmediatePropagation(); const v = st.bview; st.bview = null; st.where = ""; say("");   // row 18: a batch's line
        dispatchEvent(new CustomEvent("megatabs:glide-pose", { detail: { to: v.id, pose: v.pose } })); return; }
      if (e.key === "Enter" && st.where) { const chip = [...document.querySelectorAll<HTMLButtonElement>(".bubble-ai-chip")].find((x) => x.style.display !== "none");
        if (chip) { e.preventDefault(); e.stopImmediatePropagation(); st.where = ""; say(""); chip.click(); return; } }
      if (e.key === "Escape" && st.ended && st.shown === st.ended) say("");   // row 26: Esc clears an ended ask's line (and still means Back)
      if (c === "m" && !box) { e.preventDefault(); open(); }
    };
    addEventListener("keydown", k, true);
    (window as unknown as { __bubbleMake?: () => object }).__bubbleMake = () => ({ open: !!box, line: st.shown, mine: [...st.mine], price: st.price?.id ?? null, where: st.where, thing: st.shown && st.thing ? st.thing : null });
    // N6 (MT-Make2): one read when the room opens, so an ask of his still open (a price waiting through a reload) shows again
    void fetch(`${DOOR}/asks?room=${encodeURIComponent(key)}&t=${Date.now()}`, { cache: "no-store" }).then((r) => r.json()).then((p: Page) => { for (const a of p.asks ?? []) if (["asked", "working", "price", "full"].includes(a.status)) st.mine.add(a.id); if (st.mine.size) { st.since = Date.now(); void tick(); } }).catch(() => {});
    return () => { st.where = ""; clearInterval(st.follow); removeEventListener("bubble:home-landed", homeLanded); removeEventListener("bubble:home-resettle", homeResettle); removeEventListener("bubble:home", homeLeft); for (const e of ["keyup", "wheel", "megatabs:landed"]) removeEventListener(e, recount); clearTimeout(recountT); removeEventListener("megatabs:new-out-of-view", outOfView); removeEventListener("megatabs:batch", batchIn); removeEventListener("keydown", k, true); removeEventListener("pointermove", near); removeEventListener("pointerdown", served, true); removeEventListener("megatabs:taken-out", gone); clearTimeout(st.timer); clearTimeout(st.poll); b.remove(); line.remove(); close(); css.remove(); };
  }, [key]);
  return null;
}
