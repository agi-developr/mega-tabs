// the page side of the AI working in the bubble with the user, live.
// It draws nothing: tiles, lines and the AI's mark are (src/bubblethings.tsx). This part only:
//   - tells the door the user's pose, the thing the user went into and whether the user is busy (POST /pose, only on change, at most twice a second, 3 s heartbeat);
//   - checks the room's rev every 250 ms and asks bubblethings to pull at once when it moves ("megatabs:bubble-pull"): an AI add shows within 2 s;
//   - glides the user's view when the AI asks (room_glide): never a jump, never while the user drags, draws, reads or has gone into a thing
//     (from one stop of a topic's path to another it may: the same glide as the user's own Next), never within 1.5 s of the user's last input; any pointer, wheel or key input of the user's stops it;
//   - an AI thing placed off the user's screen (no free spot on it) gets one small edge chip on its side, `1 new ›`; the user's click glides the user there;
//   - I undoes the AI's last act (U is the user's restore in bubblethings) (POST /ai-undo; archived by the door, never the user's things).
// No per-frame work at rest: the glide runs its own animation frames and stops with it.: at rest the page wakes about 1.3 times a second
// (the door tick each 1 s, 250 ms for 10 s after the user's input or during a glide; the pose heartbeat each 3 s); the pose goes out from the 3D frames,
// when they stop, and on the user's input. Door: ?door= (default 127.0.0.1:5183).
import { bubbleKey } from "./bubblekey";
import { useEffect, useLayoutEffect, useRef } from "react";
import { walkWait } from "./walkauto";
import { useFrame, useThree, addTail } from "@react-three/fiber";
import { clearChipTop } from "./chipclear";
import { systemGlidePose } from "../aidoor/sysframe";
import { posePair, whereFrom, drawnBox, overlap, EDGE, KEEP_IN, MODEL_R, REFUSE_NO_VIEW, REFUSE_NO_POSE, type Thing, type Pose } from "../aidoor/bubblegeom";

type NavPose = { pos: [number, number, number]; yaw: number; pitch: number };
type Nav = { pose: () => NavPose; set: (p: NavPose) => void; focus: () => string | null; locked: () => boolean; gliding: () => boolean; back?: () => void; toStop: (id: string) => NavPose | null; landed: () => NavPose | null; halt: () => void };
type TaskView = { id: string; title: string; status: string; idleMs?: number };
const TASK_IDLE_MS = (() => { const p = new URLSearchParams(location.search); return p.get("shot") === "1" && Number(p.get("taskidle")) > 0 ? Number(p.get("taskidle")) : 10 * 60_000; })();   // test pages (shot=1) may shorten the 10 minutes
const quiet = (t: TaskView) => (t.idleMs ?? 0) >= TASK_IDLE_MS;
type Ask = { id: string; to: string; ids?: string[]; stop?: boolean; pose?: NavPose; show?: { title: string; md: string }; go?: string; walk?: boolean };
const nav = () => (window as unknown as { __bubbleNav?: Nav }).__bubbleNav;
const DOOR = new URLSearchParams(location.search).get("door") || "http://127.0.0.1:5183";
const GLIDE_S = 1.4, QUIET_MS = 1500, WALK_QUIET_MS = 3000, WALK_POLL_MS = 10000;
/** the buttons and caption lines a framed view must keep clear of, as boxes in window fractions (the same set the fill view keeps clear of, bubble.tsx fillLids). */
const LID_SEL = ".homebtn:not(.bubble-slice *), .bubble-draw, .crumbs b, .caption, .make-line, .made-line, .bubble-ai-say, .bubble-ai-chip, .seatchip, .pathbar";
function lidBoxes(W: number, H: number): number[][] {
  const out: number[][] = [], pad = 6;
  for (const e of document.querySelectorAll<HTMLElement>(LID_SEL)) {
    const cs = getComputedStyle(e); if (cs.display === "none" || cs.visibility === "hidden" || !e.textContent) continue;
    const q = e.getBoundingClientRect(); if (q.width < 1 || q.height < 1) continue;
    out.push([(q.left - pad) / W, (q.top - pad) / H, (q.right + pad) / W, (q.bottom + pad) / H]);
  }
  return out;
}
/** the view that shows every named thing whole, clear of the buttons and caption lines and of each other, chosen from the
 *  things as the page draws them (__placeThings: scale, height, a drawing beside its note, a model's outline). Stand points: on the user's side of their middle and
 *  swung up to 60° either way, 5 to 26 away, at three eye heights; the one that fills the window best for the least travel, among those where each box reads (6% of the window wide at least), wins; failing that the best whole and clear at all. Null when no stand point inside the room shows them all. */
export function framePose(ids: string[], from: NavPose, fov: number, W: number, H: number, aspect: number, drawn: Thing[], lids: number[][]): NavPose | null {
  const base = (id: string) => id.replace(/:drawing$/, ""), rows = ids.map((i) => drawn.filter((t) => base(t.id) === i));
  if (rows.some((r) => !r.length)) return null;
  const mine = rows.flat(), mx = mine.reduce((a, t) => a + t.at[0], 0) / mine.length, mz = mine.reduce((a, t) => a + t.at[1], 0) / mine.length;
  const cy = 4.2, eyes = [...new Set([Math.min(Math.max(from.pos[1], 1.6), 6.5), 4.2, 6.5])];
  let vx = from.pos[0] - mx, vz = from.pos[2] - mz; const l = Math.hypot(vx, vz); if (l < 1e-3) { vx = Math.sin(from.yaw); vz = Math.cos(from.yaw); } else { vx /= l; vz /= l; }
  const lim = 36 * 0.72, all: Thing[] = drawn, good: { p: NavPose; cost: number }[] = [], any: { p: NavPose; cost: number }[] = [];   // cost: how far the user travels, plus how far the set is from filling about 72% of the window (too small to read, or crowding the edge)
  for (const deg of [0, 12, -12, 24, -24, 36, -36, 48, -48, 60, -60]) {
    const a = (deg * Math.PI) / 180, dx = vx * Math.cos(a) - vz * Math.sin(a), dz = vx * Math.sin(a) + vz * Math.cos(a);
    for (let d = 5; d <= 26; d += 1.5) for (const y of eyes) {
      const px = mx + dx * d, pz = mz + dz * d; if (Math.hypot(px, pz) > Math.min(lim, KEEP_IN)) continue;
      if (all.some((t) => Math.hypot(t.at[0] - px, t.at[1] - pz) < (t.kind === "model" ? MODEL_R + 1.2 : 1.8))) continue;   // never stand in a thing
      let yaw = Math.atan2(-(mx - px), -(mz - pz)); while (yaw - from.yaw > Math.PI) yaw -= 2 * Math.PI; while (yaw - from.yaw < -Math.PI) yaw += 2 * Math.PI;
      const pitch = Math.max(-Math.PI / 3, Math.min(Math.PI / 3, Math.atan2(cy - y, Math.hypot(mx - px, mz - pz))));
      const v: Pose = { pos: [px, y, pz], yaw, pitch, fov, aspect };
      const boxes: number[][] = []; let okAll = true;
      for (const r of rows) {
        const bs = r.map((t) => drawnBox(t, v)); if (!bs.every((b) => b.whole)) { okAll = false; break; }
        boxes.push([Math.min(...bs.map((b) => b.box[0])), Math.min(...bs.map((b) => b.box[1])), Math.max(...bs.map((b) => b.box[2])), Math.max(...bs.map((b) => b.box[3]))]);
      }
      if (!okAll) continue;
      if (boxes.some((b) => b[0] < EDGE || b[1] < EDGE || b[2] > 1 - EDGE || b[3] > 1 - EDGE)) continue;
      if (boxes.some((b) => lids.some((o) => overlap(b as [number, number, number, number], o as [number, number, number, number], 0)))) continue;
      if (boxes.some((b, i) => boxes.some((c, j) => j > i && overlap(b as [number, number, number, number], c as [number, number, number, number])))) continue;
      const span = Math.max(Math.max(...boxes.map((b) => b[2])) - Math.min(...boxes.map((b) => b[0])), Math.max(...boxes.map((b) => b[3])) - Math.min(...boxes.map((b) => b[1]))),
        cost = Math.hypot(px - from.pos[0], y - from.pos[1], pz - from.pos[2]) * 0.15 + Math.abs(yaw - from.yaw) * 0.6 + Math.abs(0.72 - span) * 40, e = { p: { pos: [px, y, pz] as [number, number, number], yaw, pitch }, cost };
      any.push(e); if (boxes.every((b) => b[2] - b[0] >= 0.06)) good.push(e);
    }
  }
  const pick = (g: { p: NavPose; cost: number }[]) => g.sort((p, q) => p.cost - q.cost)[0]?.p ?? null;
  return pick(good) ?? pick(any);
}
export const PID = "p-" + Math.random().toString(36).slice(2, 10); // this page's own id: with several pages open the door follows the one the user touched last (and answers G from this page's own list, door-pid)

export function BubbleAI({ room }: { room: string }): null {
  const key = new URLSearchParams(location.search).get("bubbleroom") || bubbleKey(room);
  const { camera, size, get } = useThree();   // get: the window size now; the tick effect lives across renders, so its chip must not read the render-time size
  const st = useRef({ base: -1, pre: new Set<string>(), seen: new Set<string>(), rev: -1, lastInput: 0, inputAt: 0, pressed: false, glide: null as null | { ask: Ask; from: NavPose; t0: number; raf: number }, sent: "", sentAt: 0, log: [] as string[], gsig: "", bsig: undefined as string | undefined, tasks: [] as TaskView[], hid: new Set<string>(), tsig: "" });
  const post = (path: string, body: object) => fetch(DOOR + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ room: key, pid: PID, ...body }) }).then((r) => r.json()).catch(() => null);
  const note = (s: string) => { const l = st.current.log; l.push(`${Math.round(performance.now())} ${s}`); if (l.length > 30) l.shift(); };

  // ---- why the user is busy right now (null = free)
  const busy = (): string | null => {
    const n = nav(), s = st.current;
    if (s.pressed) return "dragging";
    if (n?.locked()) return "dragging";
    if (document.querySelector(".bubble-draw")?.textContent === "Drawing: on") return "drawing";
    if (document.querySelector(".sheet2d .sheet-input")) return "typing";   // the user is typing in a cell: nothing of the AI's moves the user's cursor
    if (document.querySelector<HTMLInputElement>(".make-box input")?.value.trim()) return "typing";   // words in the make box: the AI's move waits (an empty box holds nothing)
    if (document.querySelector(".sheet2d")) return "sheet";   // Co-work slice 2: working in a sheet with the AI; only room_table view may move the user's cursor there, every other move still waits
    if (document.querySelector(".reader, .drawing-full")) return "reading";
    return null;
  };

  // review: a walk (the door's ask or the page's own start) covers the whole window, so it also waits while the user is in focus on a thing, has a task window open,
  // is typing in a field (the note box, the find input) or touched the room in the last 3 s
  const inField = () => { const a = document.activeElement as HTMLElement | null; return !!a && ((a.tagName === "INPUT" && (a as HTMLInputElement).type !== "range") || a.tagName === "TEXTAREA" || a.isContentEditable); };
  const autoBusy = (): string | null => {
    const b = busy(); if (b) return b;
    const n = nav(), s = st.current; if (n?.focus()) return "in focus on a thing";
    if ([...document.querySelectorAll<HTMLElement>(".task-win")].some((e) => e.getClientRects().length > 0 && getComputedStyle(e).display !== "none" && getComputedStyle(e).visibility !== "hidden")) return "a task window is open";
    if (inField()) return "typing";   // a focused field holds the walk however long the user pauses: a half-written note is never covered
    if (performance.now() - s.lastInput < WALK_QUIET_MS) return "the user moved in the last 3 s";
    return null;
  };

  // ---- the user's input: marks the time, and stops a glide at once
  // (late-listener class): a layout effect, so the listener is on in the task that commits the change; a passive effect attaches after paint and a key or press in that gap is lost
  useLayoutEffect(() => {
    const s = st.current;
    const stop = (why: string) => { const g = s.glide; if (!g) return; cancelAnimationFrame(g.raf); s.glide = null; if (g.ask.stop) nav()?.halt(); note("glide stopped: " + why); if (!g.ask.id.startsWith("his-")) void post("/ask-done", { id: g.ask.id, status: "cancelled", why }); };
    const input = (why: string) => () => { s.lastInput = performance.now(); s.inputAt = Date.now(); stop(why); };
    const down = () => { s.pressed = true; s.lastInput = performance.now(); s.inputAt = Date.now(); stop("pointer"); };
    const up = () => { s.pressed = false; s.lastInput = performance.now(); s.inputAt = Date.now(); };
    const onKey = (e: KeyboardEvent) => { s.lastInput = performance.now(); s.inputAt = Date.now(); if (e.repeat) return; stop("key"); if ((e.key === "i" || e.key === "I") && !e.metaKey && !e.ctrlKey && !document.querySelector(".reader") && (e.target as HTMLElement)?.tagName !== "INPUT" && (e.target as HTMLElement)?.tagName !== "TEXTAREA") void undo(); };
    const wheel = input("wheel"), move = (e: PointerEvent) => { if (e.buttons) { s.lastInput = performance.now(); s.inputAt = Date.now(); stop("drag"); } };
    addEventListener("pointerdown", down, true); addEventListener("pointerup", up, true); addEventListener("pointercancel", up, true);
    addEventListener("keydown", onKey, true); addEventListener("wheel", wheel, { capture: true, passive: true }); addEventListener("pointermove", move, true);
    return () => { removeEventListener("pointerdown", down, true); removeEventListener("pointerup", up, true); removeEventListener("pointercancel", up, true);
      removeEventListener("keydown", onKey, true); removeEventListener("wheel", wheel, true); removeEventListener("pointermove", move, true); stop("left"); };
  }, [key]);

  // ---- I: the AI's last act goes (the door archives it); one quiet line in the caption's place, alone, for 2 s (the caption steps aside)
  const say = (text: string) => {
    const cap = document.querySelector<HTMLDivElement>(".caption"), r = cap?.getBoundingClientRect();
    let el = document.querySelector<HTMLDivElement>(".bubble-ai-say");
    if (!el) { el = document.createElement("div"); el.className = "bubble-ai-say"; Object.assign(el.style, { position: "fixed", left: "50%", transform: "translate(-50%, -50%)", zIndex: "20", padding: "6px 14px", borderRadius: "14px", background: "rgba(255,253,249,.92)", color: "#5d574c", font: "14px -apple-system, Helvetica, sans-serif", pointerEvents: "none", transition: "opacity .3s" }); document.body.appendChild(el); }
    el.style.top = r && r.height ? `${r.top + r.height / 2}px` : "calc(100% - 52px)";
    el.textContent = text; el.style.opacity = "1"; if (cap) cap.style.visibility = "hidden";
    const box = el as unknown as { t?: number }; clearTimeout(box.t);
    box.t = window.setTimeout(() => { el!.style.opacity = "0"; window.setTimeout(() => { if (cap) cap.style.visibility = ""; }, 300); }, 2000);
  };
  // I takes out the thing the standing line names; else the thing in focus when the AI or a
  // maker made it; else nothing happens (no call, no words).
  const undo = async () => {
    const named = (window as unknown as { __bubbleMake?: () => { thing?: string | null } }).__bubbleMake?.().thing;   // the thing the make line names
    const focus = nav()?.focus() ?? null, id = named || (focus && !focus.startsWith("his-") ? focus.replace(/:drawing$/, "") : null);
    if (!id) { note("I: nothing named, nothing in focus"); return; }
    let r = await post("/ai-undo", { rev: st.current.rev, id });
    if (r?.stale) { const t = await fetch(`${DOOR}/tick?room=${encodeURIComponent(key)}&pid=${PID}`, { cache: "no-store" }).then((x) => x.json()).catch(() => null);   // the room moved since the last tick: read its rev, once
      if (typeof t?.rev === "number") r = await post("/ai-undo", { rev: t.rev, id }); }
    // row 14 P2/P3: the moment a thing is taken out its make line goes ("megatabs:taken-out", bubblemake), and when it
    // is the thing the user is in the user goes back as Back would, at once, so the user is never left on empty air with its source line and "‹ seat"
    if (r && r.rev !== undefined) { if (focus && focus.replace(/:drawing$/, "") === id) nav()?.back?.(); dispatchEvent(new CustomEvent("megatabs:taken-out", { detail: { id } })); }
    if (r && r.rev !== undefined) { st.current.rev = r.rev; note("undo " + r.undone); say(`${r.title ?? "It"} taken out · U puts it back`); dispatchEvent(new Event("megatabs:bubble-pull")); }
    else if (!r) say("Could not take it out: door down");
    else if (/line the user drew/.test(String(r.error))) { note("I refused: " + r.error); say("It has your line · L on it takes the line back first"); }   // the user's line holds it; say so once, calmly
    else note("I refused: " + r.error);   // the user's own thing, or one nobody made: nothing happens
  };

  // ---- pose out: only when it changed (or a 3 s heartbeat), at most 5 times a second (an add right after the user moves uses where the user is now)
  const sendPose = useRef<(force?: boolean) => void>(() => {});
  sendPose.current = (force = false) => {
    const n = nav(); if (!n) return; const p = n.pose(), s = st.current;
    if (!force && performance.now() - s.sentAt < 200) return;
    const pose = { pos: p.pos.map((v) => Math.round(v * 100) / 100), yaw: Math.round(p.yaw * 1000) / 1000, pitch: Math.round(p.pitch * 1000) / 1000, fov: (camera as unknown as { fov: number }).fov ?? 62, aspect: Math.round((size.width / Math.max(size.height, 1)) * 1000) / 1000 };
    // the door places a made thing by placeInView, so it needs the window height in px and every thing as the page draws it
    const drawn = (window as unknown as { __placeThings?: () => unknown[] }).__placeThings?.();
    const canDraw = (window as unknown as { __canDraw?: () => string[] }).__canDraw?.();   // which notes' drawings this page can draw (door-truth)
    const body = { pose, h: size.height, ...(Array.isArray(drawn) ? { drawn } : {}), ...(Array.isArray(canDraw) ? { canDraw } : {}), focus: n.focus(), busy: busy(), input: s.inputAt, hidden: document.hidden, frames: true }, sig = JSON.stringify(body);
    if (sig === s.sent && performance.now() - s.sentAt < 3000) return;
    s.sent = sig; s.sentAt = performance.now(); void post("/pose", body);
  };
  useFrame(() => sendPose.current());   // while the view moves (throttled to 200 ms)
  useEffect(() => {
    const now = () => sendPose.current(true), later = () => setTimeout(now, 60);   // after the user's input the reader or drawing state has settled
    const off = addTail(now);   // the last pose when the 3D frames stop
    const t = setInterval(now, 3000);   // heartbeat: this page is open (the door follows the page the user touched last)
    for (const e of ["pointerup", "keyup"]) addEventListener(e, later, true); document.addEventListener("visibilitychange", now); now();
    return () => { off(); clearInterval(t); for (const e of ["pointerup", "keyup"]) removeEventListener(e, later, true); document.removeEventListener("visibilitychange", now); };
  }, [key]);

  // ---- Enter on a batch's line ("megatabs:glide-pose" from bubblemake) glides the user to the view that frames the whole batch
  useEffect(() => { const h = (e: Event) => { const d = (e as CustomEvent<{ to: string; pose: NavPose }>).detail; if (d?.pose && Array.isArray(d.pose.pos)) start({ id: "batch-" + Date.now().toString(36), to: d.to, pose: d.pose }, true); };
    addEventListener("megatabs:glide-pose", h); return () => removeEventListener("megatabs:glide-pose", h); }, [key]);

  // ---- rev and asks in: a cheap read every 250 ms while the user is active, every 1 s at rest
  useEffect(() => {
    let live = true, t = 0;
    const next = () => { if (live) t = window.setTimeout(tick, performance.now() - st.current.lastInput < 10_000 || st.current.glide ? 250 : 1000); };   // 1 s at rest
    const tick = async () => {
      try {
        const r = await fetch(`${DOOR}/tick?room=${encodeURIComponent(key)}&pid=${PID}`, { cache: "no-store" }).then((x) => x.json());
        if (!live || !r) return; const s = st.current;
        if (typeof r.rev === "number" && r.rev !== s.rev) { if (s.rev !== -1) dispatchEvent(new Event("megatabs:bubble-pull")); s.rev = r.rev; }
        if (r.ask && (!s.glide || s.glide.ask.id !== r.ask.id)) start(r.ask as Ask);
        if (Array.isArray(r.ai)) chip(r.ai);
        // a batch the AI put down since this page opened gets one line (bubblemake says it); one at a time, never one that stood before
        const bs = r.batch ? `${r.batch.id}:${r.batch.n}:${r.batch.waiting}` : ""; if (s.bsig === undefined) s.bsig = bs; else if (bs !== s.bsig) { s.bsig = bs; if (r.batch?.n || r.batch?.waiting) dispatchEvent(new CustomEvent("megatabs:batch", { detail: r.batch })); }
        if (Array.isArray(r.tasks)) drawTasks(r.tasks as TaskView[]);
        const gs = JSON.stringify(r.gather ?? null); if (gs !== s.gsig) { s.gsig = gs; dispatchEvent(new CustomEvent("megatabs:gather", { detail: r.gather ?? null })); }   // the AI gathered notes beside the user's thing (or put them back)
      } catch { /* door down: bubblethings shows that */ } finally { next(); }
    };
    void tick();
    return () => { live = false; clearTimeout(t); };
  }, [key]);

  // ---- task windows (room_task): each open task is one large flat window over the page (86% by 78% of it: never half, the room still seen around
  // it), a title and one status line the AI keeps current; up to 3 stack, the newest on top, each a little down and right of the one under it. The user's Esc hides
  // the top window and does not cancel the task (a hidden one leaves one small chip at the bottom to bring it back). Nothing is drawn once every task is
  // closed: the layer is removed from the page. Plain DOM, rebuilt only when what is shown changes (no timers or frames of its own).
  const drawTasks = (tasks: TaskView[]) => {
    const s = st.current; s.tasks = tasks;
    for (const id of [...s.hid]) if (!tasks.some((t) => t.id === id)) s.hid.delete(id);
    const sig = JSON.stringify([tasks.map((t) => ({ ...t, idleMs: undefined, q: quiet(t) })), [...s.hid]]); if (sig === s.tsig) return; s.tsig = sig;
    let layer = document.querySelector<HTMLDivElement>(".task-wins");
    if (!tasks.length) { layer?.remove(); return; }
    if (!layer) { layer = document.createElement("div"); layer.className = "task-wins"; Object.assign(layer.style, { position: "fixed", inset: "0", zIndex: "18", pointerEvents: "none" }); document.body.appendChild(layer); }
    layer.textContent = "";
    const font = "-apple-system, Helvetica, Arial, sans-serif", shown = tasks.filter((t) => !s.hid.has(t.id) && !quiet(t));
    shown.forEach((t, i) => {
      const w = document.createElement("section"); w.className = "task-win"; w.dataset.task = t.id; w.setAttribute("role", "status");
      Object.assign(w.style, { position: "absolute", left: `calc(5vw + ${i * 30}px)`, top: `calc(6vh + ${i * 30}px)`, width: "86vw", height: "78vh", boxSizing: "border-box", padding: "5vh 4vw", background: "#faf8f3", color: "#2b2a27", border: "1px solid #ddd6c8", borderRadius: "18px", boxShadow: "0 18px 60px rgba(40,34,20,.28)", font: `26px/1.4 ${font}`, pointerEvents: "auto", display: "flex", flexDirection: "column", gap: "22px" });
      const h = document.createElement("h2"); h.className = "task-title"; h.textContent = t.title; Object.assign(h.style, { margin: "0", font: `600 40px/1.15 ${font}`, letterSpacing: "-.01em" });
      const p = document.createElement("p"); p.className = "task-status"; p.textContent = t.status; Object.assign(p.style, { margin: "0", color: "#5d574c" });
      const e = document.createElement("div"); e.className = "task-hint"; e.textContent = "Esc hides this. The task keeps going."; Object.assign(e.style, { marginTop: "auto", font: `16px ${font}`, color: "#9a9384" });
      w.append(h, p, e); layer!.appendChild(w);
    });
    tasks.filter((t) => s.hid.has(t.id) || quiet(t)).forEach((t, i) => {   // a hidden window, or one nobody has updated for 10 minutes (its AI is probably gone), is only a chip
      const b = document.createElement("button"); b.className = "homebtn task-chip"; b.textContent = quiet(t) ? `${t.title.slice(0, 28)} · stopped answering` : `${t.title.slice(0, 28)} ›`; b.title = quiet(t) ? "Nothing has updated this task for a while; it is dropped when its AI does not come back" : "A task is still running here: click to show it again";
      Object.assign(b.style, { position: "absolute", left: `${18 + i * 12}px`, bottom: `${18 + i * 44}px`, pointerEvents: "auto" });
      if (!quiet(t)) b.onclick = () => { s.hid.delete(t.id); drawTasks(s.tasks); }; layer!.appendChild(b);
    });
  };
  useEffect(() => {   // Esc hides the top visible window, before anything else takes the key (a window that is hidden is not a task that is cancelled)
    // a synthetic Escape is not the user's key press: it never closes a task window
    const onEsc = (e: KeyboardEvent) => { const s = st.current; if (e.key !== "Escape" || !e.isTrusted || document.querySelector(".reader, .drawing-full")) return; const top = [...s.tasks].reverse().find((t) => !s.hid.has(t.id) && !quiet(t)); if (!top) return;   // a quiet task is only a chip: Esc is the user's, not ours
      e.stopPropagation(); e.preventDefault(); s.hid.add(top.id); drawTasks(s.tasks); note("task hidden: " + top.id); };
    addEventListener("keydown", onEsc, true); return () => { removeEventListener("keydown", onEsc, true); document.querySelector(".task-wins")?.remove(); st.current.tsig = ""; };
  }, [key]);

  // ---- the edge chips, one per side: things saved off the user's screen that the user has not had whole on screen yet. Two sources: the AI's adds
  // since this page opened (from the tick), and the user's own notes saved out of view ("megatabs:new-out-of-view" {id, side, at}).
  // A count per side ("2 new ›"); a click glides the user to the newest on that side; a thing drops out once it was whole on the user's screen.
  const extra = useRef(new Map<string, { at: [number, number]; n: number }>());
  useEffect(() => {
    const h = (e: Event) => { const d = (e as CustomEvent<{ id: string; at: [number, number] }>).detail; if (d?.id && Array.isArray(d.at)) extra.current.set(d.id, { at: d.at, n: Date.now() }); };
    addEventListener("megatabs:new-out-of-view", h); return () => removeEventListener("megatabs:new-out-of-view", h);
  }, []);
  const chip = (ai: (Thing & { act: number; shown?: boolean; near?: string | null; sys?: boolean })[]) => {
    const s = st.current, n = nav(), size = get().size;
    // the AI things already there when the page opened get no chip. By id, not by act number: the door numbers acts from the highest one left,
    // so after an undo a new thing can carry an act number at or below the opening one
    if (s.base < 0) { s.base = 0; for (const t of ai) s.pre.add(t.id); return; }
    const rows = ((window as unknown as { __bubbleThingsProbe?: () => { things: { id: string; whole: boolean }[] } }).__bubbleThingsProbe?.()?.things) ?? [];
    const fresh: (Thing & { n: number; near?: string | null; sys?: boolean })[] = [...ai.filter((t) => !s.pre.has(t.id) && !t.shown).map((t) => ({ ...t, n: t.act })), ...[...extra.current].map(([id, x]) => ({ id, kind: "file", at: x.at, n: 1e6 + x.n }))]
      .filter((t) => { if (rows.find((x) => x.id === t.id)?.whole) s.seen.add(t.id); return !s.seen.has(t.id) && (rows.some((x) => x.id === t.id) || !extra.current.has(t.id) || Date.now() - extra.current.get(t.id)!.n < 5000); })
      .sort((p, q) => q.n - p.n);
    const p = n?.pose(), v = p && { ...p, fov: (camera as unknown as { fov: number }).fov ?? 62, aspect: size.width / Math.max(size.height, 1) };
    const sideOf = (t: Thing) => whereFrom(t.at, p!).side;   // the same rule as the line's words
    for (const side of ["left", "right"] as const) {
      const mine = n && v && !document.querySelector(".reader") ? fresh.filter((t) => sideOf(t) === side) : [];
      let el = document.querySelector<HTMLButtonElement>(`.bubble-ai-chip[data-side="${side}"]`);
      if (!mine.length) { if (el) el.style.display = "none"; continue; }
      if (!el) { el = document.createElement("button"); el.className = "homebtn bubble-ai-chip"; el.dataset.side = side; el.title = "Something new stands here, off your screen: click to go and see it"; document.body.appendChild(el); }
      el.textContent = side === "right" ? `${mine.length} new ›` : `‹ ${mine.length} new`;
      Object.assign(el.style, { display: "", position: "fixed", top: "calc(50% + 48px)", bottom: "auto", transform: "translateY(-50%)", ...(side === "right" ? { left: "auto", right: "18px" } : { left: "18px", right: "auto" }) });
      // (inside a note at 920 the chip sat on its right edge): while the user is inside a thing, the chip shares no pixel with
      // it and keeps 10 px clear: its usual place if that is clear, else just above the thing, else just below; the thing is never made smaller
      const fid = n?.focus()?.replace(/:drawing$/, "") ?? null;
      const fb = fid ? (rows as { id: string; owner?: string; box?: number[] }[]).filter((x) => (x.id === fid || x.owner === fid) && Array.isArray(x.box)).map((x) => x.box!)
        .reduce<number[] | null>((u, b) => (u ? [Math.min(u[0], b[0]), Math.min(u[1], b[1]), Math.max(u[2], b[2]), Math.max(u[3], b[3])] : b), null) : null;
      if (fb) { const r = el.getBoundingClientRect(), ch = r.height || 36, cw = r.width || 90, x0 = side === "right" ? innerWidth - 18 - cw : 18;
        const apart = x0 >= fb[2] + 10 || x0 + cw <= fb[0] - 10, y0 = innerHeight / 2 + 48 - ch / 2;
        const free = (y: number) => y >= 8 && y + ch <= innerHeight - 8 && (apart || y + ch <= fb[1] - 10 || y >= fb[3] + 10);
        const y = [y0, fb[1] - 10 - ch, fb[3] + 10].find(free);
        if (y !== undefined && y !== y0) Object.assign(el.style, { top: `${Math.round(y)}px`, transform: "none" }); }
      else {   // not inside a thing either, the chip still never stands on one on screen
        const r = el.getBoundingClientRect(), ch = r.height || 36, cw = r.width || 90, x0 = side === "right" ? innerWidth - 18 - cw : 18, top0 = innerHeight / 2 + 48 - ch / 2;
        const boxes = (rows as { box?: number[] }[]).filter((x) => Array.isArray(x.box) && x.box.length === 4).map((x) => x.box as unknown as [number, number, number, number]);
        const y = clearChipTop(top0, ch, x0, cw, boxes, innerHeight);
        if (y !== top0) Object.assign(el.style, { top: `${Math.round(y)}px`, transform: "none" }); }
      const t = mine[0];
      el.onclick = () => { const m = nav(); if (!m) return; s.seen.add(t.id); extra.current.delete(t.id); el!.style.display = "none"; note("chip → " + t.id); const size = get().size;   // the size at the click, never the one from the render the tick effect started in
        const all = ((window as unknown as { __bubbleThingsProbe?: () => { things: (Thing & { owner?: string })[] } }).__bubbleThingsProbe?.()?.things) ?? [];
        // the new thing as drawn (scale, height, its smallest words), so the landing judges what the user will see
        const me = { ...t, ...(all.find((x) => x.id === t.id) ?? {}) } as typeof t, H = Math.max(size.height, 1);
        const room = all.filter((x) => x.kind !== "drawing-of" && x.id !== t.id), fov = (camera as unknown as { fov: number }).fov ?? 62, asp = size.width / Math.max(size.height, 1);
        // its relative: what the AI named, else (the user's own notes) the thing nearest it on the floor
        const pal = room.find((x) => x.id === t.near) ?? [...room].sort((p, q) => Math.hypot(p.at[0] - t.at[0], p.at[1] - t.at[1]) - Math.hypot(q.at[0] - t.at[0], q.at[1] - t.at[1]))[0] ?? null;
        // the new thing together with what it relates to, so the user sees the relation, in a view that cuts nothing at the window edge
        // T4: a drawing shown beside a note is in the check too (its box shifted to the side); T3: boxes keep 12 px apart on screen
        // the new note's own drawing beside it is framed with it (posePair's withT), never judged as one of the others that may be cut
        const withT = all.filter((x) => x.kind === "drawing-of" && x.owner === t.id);
        const others = all.filter((x) => x.id !== t.id && x.id !== pal?.id && x.owner !== t.id);
        // a volumetric system (flag system-vol; the door marks it sys) is framed by its own seat pose, the one room_glide ends at (aidoor/sysframe.ts systemGlidePose), never as a 3-wide tile
        let pose = t.sys ? { ...systemGlidePose(t.at, m.pose()), level: 0 } : posePair(me, pal ?? me, m.pose(), fov, asp, others, [12 / Math.max(size.width, 1), 12 / Math.max(size.height, 1)], H, withT);
        // a view we choose for the user cuts nothing at the window edge: when the pair only fits
        // with something cut (level 2 and up), the new thing alone in a view that cuts nothing wins; the pair view stays only when nothing better exists
        if (!t.sys && pose.level >= 2 && pal) { const solo = posePair(me, me, m.pose(), fov, asp, all.filter((x) => x.id !== t.id && x.owner !== t.id), [12 / Math.max(size.width, 1), 12 / Math.max(size.height, 1)], H, withT); if (solo.level < 2) pose = { ...solo, level: 10 + solo.level }; }
        (window as unknown as { __chipArgs?: object }).__chipArgs = { t: me, u: pal ?? me, from: m.pose(), fov, asp, others, gap: [12 / Math.max(size.width, 1), 12 / Math.max(size.height, 1)], H, withT }; /* probes replay the landing (read only) */ note("chip landing level " + pose.level); (window as unknown as { __chipLevel?: number }).__chipLevel = pose.level;   // a fallback is never silent
        start({ id: "his-" + t.id, to: t.id, pose }, true); };
    }
  };

  // the room's walk from the door; on open (and on a reload) it comes back at the stop the user was at if the user left it open
  // one check answer, right or missed, to the door's side file beside the room file (the walk's own id and the item's id)
  useEffect(() => { (window as unknown as { __recordCheck?: (w: string, i: string, a: string, r: boolean) => void }).__recordCheck = (walk, item, answer, right) => { void post("/check", { walk, item, answer, right }); }; }, [key]);
  const openWalk = async (i: number) => { const w = await fetch(`${DOOR}/walk?room=${encodeURIComponent(key)}`, { cache: "no-store" }).then((x) => x.json()).catch(() => null);
    if (w && Array.isArray(w.stops) && w.stops.length) { markWalkSeen(w.id); (window as unknown as { __openWalk?: (k: string, w: object, i: number) => void }).__openWalk?.(key, w, i); } };
  // a walk stored while the user was busy, or while the user's page was hidden or closed, starts by itself once the user is free and the page is visible; once per walk id
  // (localStorage per room, like the resume key), never after the user finished or dismissed it, never when older than 6 h, never while the user drags, draws or reads.
  const seenKey = "mt-walk-seen:" + key, memSeen = useRef<string | null>(null);
  const seenWalk = (): string | null => { try { return localStorage.getItem(seenKey) ?? memSeen.current; } catch { return memSeen.current; } };
  const markWalkSeen = (id: string) => { memSeen.current = id; try { localStorage.setItem(seenKey, id); } catch { /* storage blocked: the memory copy still stops a repeat */ } };
  useEffect(() => {
    let live = true, flying = false, lastRev = -2, lastAt = 0;
    const check = async () => {
      if (!live || flying || document.hidden || autoBusy()) return;
      if (st.current.rev === lastRev && Date.now() - lastAt < WALK_POLL_MS) return;   // nothing changed in the room: no read
      flying = true; lastRev = st.current.rev; lastAt = Date.now();
      try { const w = await fetch(`${DOOR}/walk?room=${encodeURIComponent(key)}`, { cache: "no-store" }).then((x) => x.json()).catch(() => null);
        const wait = w ? walkWait(w, { now: Date.now(), busy: autoBusy(), hidden: document.hidden, seenId: seenWalk() }) : "no walk";
        if (wait?.startsWith("the door's ask")) lastRev = -2;   // read again next second: the ask may have been refused
        if (!live || wait) return;
        let at: { id?: string } | null = null; try { at = JSON.parse(localStorage.getItem("mt-walk:" + key) ?? "null"); } catch { /* none */ }
        if (at?.id === w.id) { markWalkSeen(w.id); return; }   // an open walk the resume path brings back at its stop
        note("walk (stored, now free)"); markWalkSeen(w.id); (window as unknown as { __openWalk?: (k: string, w: object, i: number) => void }).__openWalk?.(key, w, 0); }
      finally { flying = false; } };
    const t = setInterval(check, 1000); document.addEventListener("visibilitychange", check); void check();
    return () => { live = false; clearInterval(t); document.removeEventListener("visibilitychange", check); };
  }, [key]);
  useEffect(() => { let at: { id: string; i: number } | null = null; try { at = JSON.parse(localStorage.getItem("mt-walk:" + key) ?? "null"); } catch { /* none */ }
    if (at && typeof at.i === "number") void fetch(`${DOOR}/walk?room=${encodeURIComponent(key)}`, { cache: "no-store" }).then((x) => x.json()).then((w) => { if (w?.id === at!.id) { markWalkSeen(w.id); (window as unknown as { __openWalk?: (k: string, w: object, i: number) => void }).__openWalk?.(key, w, at!.i); } else try { localStorage.removeItem("mt-walk:" + key); } catch { /* */ } }).catch(() => {}); }, [key]);
  const start = (ask: Ask, his = false) => {
    const s = st.current, n = nav();
    if (!n) { void post("/ask-done", { id: ask.id, status: "busy", why: "page not ready" }); return; }
    // (room_show): open words full window, or go to another room. Refused only while the user drags, draws or reads; being inside a thing does not refuse it.
    if (!his && (ask.show || ask.go || ask.walk)) {
      const why = ask.walk ? autoBusy() : busy(); if (why) { note("show refused: " + why); void post("/ask-done", { id: ask.id, status: "busy", why }); return; }
      void post("/ask-done", { id: ask.id, status: "done" });
      if (ask.walk) { note("walk"); void openWalk(0); }
      else if (ask.go) { note("go " + ask.go); location.hash = "#room=" + ask.go.split("/").filter(Boolean).map(encodeURIComponent).join("/"); }
      else (window as unknown as { __openText?: (t: string, md: string) => void }).__openText?.(ask.show!.title, ask.show!.md);
      return;
    }
    const atStop = Number(document.querySelector<HTMLElement>(".pathbar")?.dataset.stop) > 0;   // the path bar says the user stands at a stop; from there another stop is the user's own next step
    const why = his ? null : busy() ?? (ask.stop && inField() ? "typing" : n.focus() && !(ask.stop && atStop) ? "the user has gone into a thing" : performance.now() - s.lastInput < QUIET_MS ? "the user moved in the last 1.5 s" : null);
    if (why) { note("glide refused: " + why); void post("/ask-done", { id: ask.id, status: "busy", why }); return; }
    const from = n.pose();
    if (ask.stop) {   // the room's own glide to a stop, watched here until it lands or something else ends it
      const to = n.toStop(ask.to); if (!to) { note("glide refused: no such stop drawn"); void post("/ask-done", { id: ask.id, status: "refused", why: "the page has not drawn that stop yet" }); return; }
      note("glide to stop " + ask.to); s.glide = { ask, from, t0: performance.now(), raf: 0 }; void post("/ask-done", { id: ask.id, status: "gliding" });
      const watch = () => {
        const g = s.glide; if (!g || g.ask.id !== ask.id) return; const there = n.landed() === to; if (!there && n.gliding()) { g.raf = requestAnimationFrame(watch); return; }
        s.glide = null; note(there ? "glide done" : "glide stopped: another move"); void post("/ask-done", { id: ask.id, status: there ? "done" : "cancelled", ...(there ? {} : { why: "another move" }) }); };
      s.glide.raf = requestAnimationFrame(watch); return;
    }
    if (ask.ids) {   // the page chooses the view for the whole set from the things as it draws them
      const sz = get().size, fp = framePose(ask.ids, from, (camera as unknown as { fov: number }).fov ?? 62, innerWidth, innerHeight, sz.width / Math.max(sz.height, 1), ((window as unknown as { __placeThings?: () => Thing[] }).__placeThings?.() ?? []), lidBoxes(innerWidth, innerHeight));
      if (!fp) { note("frame refused: no view shows them all"); void post("/ask-done", { id: ask.id, status: "refused", why: REFUSE_NO_VIEW }); return; }
      ask = { ...ask, pose: fp };
    }
    if (!ask.pose) { note("glide refused: no pose"); if (!his) void post("/ask-done", { id: ask.id, status: "refused", why: REFUSE_NO_POSE }); return; }   // never start a glide with nowhere to go
    note("glide to " + (ask.ids ? ask.ids.join("+") : ask.to));
    s.glide = { ask, from, t0: performance.now(), raf: 0 };
    dispatchEvent(new Event("bubble:glide"));   // a glide is the view's first move: the start hint ("Drag to look") goes, so it never stands over a word of what the glide frames
    if (!his) void post("/ask-done", { id: ask.id, status: "gliding", pose: ask.pose });
    const step = () => {
      const g = s.glide; if (!g || g.ask.id !== ask.id) return;
      const t = Math.min((performance.now() - g.t0) / (GLIDE_S * 1000), 1), k = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2, a = g.from, b = g.ask.pose ?? a;
      n.set({ pos: [a.pos[0] + (b.pos[0] - a.pos[0]) * k, a.pos[1] + (b.pos[1] - a.pos[1]) * k, a.pos[2] + (b.pos[2] - a.pos[2]) * k], yaw: a.yaw + (b.yaw - a.yaw) * k, pitch: a.pitch + (b.pitch - a.pitch) * k });
      if (t >= 1) { s.glide = null; note("glide done"); if (!his) void post("/ask-done", { id: ask.id, status: "done" }); if (!ask.ids) dispatchEvent(new CustomEvent("megatabs:landed", { detail: { id: ask.to } })); return; }   // bubblethings marks the new thing briefly
      g.raf = requestAnimationFrame(step);
    };
    s.glide.raf = requestAnimationFrame(step);
  };

  // ---- probe surface (read only)
  useEffect(() => { (window as unknown as { __bubbleAI: () => object }).__bubbleAI = () => ({ room: key, pid: PID, door: DOOR, rev: st.current.rev, gliding: !!st.current.glide, chip: (() => { const c = [...document.querySelectorAll<HTMLButtonElement>(".bubble-ai-chip")].find((x) => x.style.display !== "none"); return c ? { text: c.textContent, side: c.style.right === "18px" ? "right" : "left", box: (() => { const b = c.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom].map(Math.round); })() } : null; })(), busy: busy(), log: [...st.current.log] }); });
  return null;
}
