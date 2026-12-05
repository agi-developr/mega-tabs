// MT-AIBubble (briefs/MT-AIBubble.md A1 A2 A4 A5; ISA C84 C89): the page side of the AI working in the bubble with him, live.
// It draws nothing: tiles, lines and the AI's mark are MT-InRoom's (src/bubblethings.tsx). This part only:
//   - tells the door his pose, the thing he went into and whether he is busy (POST /pose, only on change, at most twice a second, 3 s heartbeat);
//   - checks the room's rev every 250 ms and asks bubblethings to pull at once when it moves ("megatabs:bubble-pull"): an AI add shows within 2 s;
//   - glides his view when the AI asks (room_glide): never a jump, never while he drags, draws, reads or has gone into a thing,
//     never within 1.5 s of his last input; any pointer, wheel or key input of his stops it;
//   - an AI thing placed off his screen (no free spot on it) gets one small edge chip on its side, "1 new ›"; his click glides him there;
//   - I undoes the AI's last act (U is his restore in bubblethings) (POST /ai-undo; archived by the door, never his things).
// No per-frame work at rest: the glide runs its own animation frames and stops with it. MT-Rest: at rest the page wakes about 1.3 times a second
// (the door tick each 1 s, 250 ms for 10 s after his input or during a glide; the pose heartbeat each 3 s); the pose goes out from the 3D frames,
// when they stop, and on his input. Door: ?door= (default 127.0.0.1:5183).
import { useEffect, useRef } from "react";
import { useFrame, useThree, addTail } from "@react-three/fiber";
import { posePair, whereFrom, type Thing } from "../aidoor/bubblegeom";

type NavPose = { pos: [number, number, number]; yaw: number; pitch: number };
type Nav = { pose: () => NavPose; set: (p: NavPose) => void; focus: () => string | null; locked: () => boolean; back?: () => void };
type Ask = { id: string; to: string; pose: NavPose; show?: { title: string; md: string }; go?: string };
const nav = () => (window as unknown as { __bubbleNav?: Nav }).__bubbleNav;
const DOOR = new URLSearchParams(location.search).get("door") || "http://127.0.0.1:5183";
const bubbleKey = (room: string) => room.replace(/\/[^/]+$/, "") + "/Bubble";
const GLIDE_S = 1.4, QUIET_MS = 1500;
const PID = "p-" + Math.random().toString(36).slice(2, 10); // this page's own id: with several pages open the door follows the one he touched last

export function BubbleAI({ room }: { room: string }): null {
  const key = new URLSearchParams(location.search).get("bubbleroom") || bubbleKey(room);
  const { camera, size, get } = useThree();   // get(): the window size now; the tick effect lives across renders, so its chip must not read the render-time size (MT-Narrow4, R13)
  const st = useRef({ base: -1, pre: new Set<string>(), seen: new Set<string>(), rev: -1, lastInput: 0, inputAt: 0, pressed: false, glide: null as null | { ask: Ask; from: NavPose; t0: number; raf: number }, sent: "", sentAt: 0, log: [] as string[], gsig: "", bsig: undefined as string | undefined });
  const post = (path: string, body: object) => fetch(DOOR + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ room: key, pid: PID, ...body }) }).then((r) => r.json()).catch(() => null);
  const note = (s: string) => { const l = st.current.log; l.push(`${Math.round(performance.now())} ${s}`); if (l.length > 30) l.shift(); };

  // ---- why he is busy right now (null = free)
  const busy = (): string | null => {
    const n = nav(), s = st.current;
    if (s.pressed) return "dragging";
    if (n?.locked()) return "dragging";
    if (document.querySelector(".bubble-draw")?.textContent === "Drawing: on") return "drawing";
    if (document.querySelector(".reader, .drawing-full")) return "reading";
    return null;
  };

  // ---- his input: marks the time, and stops a glide at once
  useEffect(() => {
    const s = st.current;
    const stop = (why: string) => { const g = s.glide; if (!g) return; cancelAnimationFrame(g.raf); s.glide = null; note("glide stopped: " + why); if (!g.ask.id.startsWith("his-")) void post("/ask-done", { id: g.ask.id, status: "cancelled", why }); };
    const input = (why: string) => () => { s.lastInput = performance.now(); s.inputAt = Date.now(); stop(why); };
    const down = () => { s.pressed = true; s.lastInput = performance.now(); s.inputAt = Date.now(); stop("pointer"); };
    const up = () => { s.pressed = false; s.lastInput = performance.now(); s.inputAt = Date.now(); };
    const onKey = (e: KeyboardEvent) => { if (e.repeat) return; s.lastInput = performance.now(); s.inputAt = Date.now(); stop("key"); if ((e.key === "i" || e.key === "I") && !e.metaKey && !e.ctrlKey && !document.querySelector(".reader") && (e.target as HTMLElement)?.tagName !== "INPUT" && (e.target as HTMLElement)?.tagName !== "TEXTAREA") void undo(); };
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
  // MT-Narrow5 row 2 (manager ruling on MT-Check8 A6, C96): I takes out the thing the standing line names; else the thing in focus when the AI or a
  // maker made it; else nothing happens (no call, no words). Never the AI's last act in general, never a thing he wrote himself: the door refuses
  // anything not the AI's or a maker's (aidoor/bubble.ts bubbleUndo), and that refusal stays silent here too.
  const undo = async () => {
    const named = (window as unknown as { __bubbleMake?: () => { thing?: string | null } }).__bubbleMake?.().thing;   // MT-Make2 F10: the thing the make line names
    const focus = nav()?.focus() ?? null, id = named || (focus && !focus.startsWith("his-") ? focus.replace(/:drawing$/, "") : null);
    if (!id) { note("I: nothing named, nothing in focus"); return; }
    let r = await post("/ai-undo", { rev: st.current.rev, id });
    if (r?.stale) { const t = await fetch(`${DOOR}/tick?room=${encodeURIComponent(key)}&pid=${PID}`, { cache: "no-store" }).then((x) => x.json()).catch(() => null);   // the room moved since the last tick: read its rev, once
      if (typeof t?.rev === "number") r = await post("/ai-undo", { rev: t.rev, id }); }
    // row 14 P2/P3 (manager ruling on MT-Check10): the moment a thing is taken out its make line goes ("megatabs:taken-out", bubblemake), and when it
    // is the thing he is in he goes back as Back would, at once, so he is never left on empty air with its source line and "‹ seat"
    if (r && r.rev !== undefined) { if (focus && focus.replace(/:drawing$/, "") === id) nav()?.back?.(); dispatchEvent(new CustomEvent("megatabs:taken-out", { detail: { id } })); }
    if (r && r.rev !== undefined) { st.current.rev = r.rev; note("undo " + r.undone); say(`${r.title ?? "It"} taken out · in the archive`); dispatchEvent(new Event("megatabs:bubble-pull")); }
    else if (!r) say("Could not take it out: door down");
    else note("I refused: " + r.error);   // his own thing, or one nobody made: nothing happens
  };

  // ---- pose out: only when it changed (or a 3 s heartbeat), at most 5 times a second (an add right after he moves uses where he is now)
  const sendPose = useRef<(force?: boolean) => void>(() => {});
  sendPose.current = (force = false) => {
    const n = nav(); if (!n) return; const p = n.pose(), s = st.current;
    if (!force && performance.now() - s.sentAt < 200) return;
    const pose = { pos: p.pos.map((v) => Math.round(v * 100) / 100), yaw: Math.round(p.yaw * 1000) / 1000, pitch: Math.round(p.pitch * 1000) / 1000, fov: (camera as unknown as { fov: number }).fov ?? 62, aspect: Math.round((size.width / Math.max(size.height, 1)) * 1000) / 1000 };
    // MT-Make6 M2: the door places a made thing by placeInView, so it needs the window height in px and every thing as the page draws it
    const drawn = (window as unknown as { __placeThings?: () => unknown[] }).__placeThings?.();
    const body = { pose, h: size.height, ...(Array.isArray(drawn) ? { drawn } : {}), focus: n.focus(), busy: busy(), input: s.inputAt, hidden: document.hidden }, sig = JSON.stringify(body);
    if (sig === s.sent && performance.now() - s.sentAt < 3000) return;
    s.sent = sig; s.sentAt = performance.now(); void post("/pose", body);
  };
  useFrame(() => sendPose.current());   // while the view moves (throttled to 200 ms)
  useEffect(() => {
    const now = () => sendPose.current(true), later = () => setTimeout(now, 60);   // after his input the reader or drawing state has settled
    const off = addTail(now);   // the last pose when the 3D frames stop
    const t = setInterval(now, 3000);   // heartbeat: this page is open (the door follows the page he touched last)
    for (const e of ["pointerup", "keyup"]) addEventListener(e, later, true); document.addEventListener("visibilitychange", now); now();
    return () => { off(); clearInterval(t); for (const e of ["pointerup", "keyup"]) removeEventListener(e, later, true); document.removeEventListener("visibilitychange", now); };
  }, [key]);

  // ---- MT-Narrow5 row 18: Enter on a batch's line ("megatabs:glide-pose" from bubblemake) glides him to the view that frames the whole batch
  useEffect(() => { const h = (e: Event) => { const d = (e as CustomEvent<{ to: string; pose: NavPose }>).detail; if (d?.pose && Array.isArray(d.pose.pos)) start({ id: "batch-" + Date.now().toString(36), to: d.to, pose: d.pose }, true); };
    addEventListener("megatabs:glide-pose", h); return () => removeEventListener("megatabs:glide-pose", h); }, [key]);

  // ---- rev and asks in: a cheap read every 250 ms while he is active, every 1 s at rest (MT-Rest)
  useEffect(() => {
    let live = true, t = 0;
    const next = () => { if (live) t = window.setTimeout(tick, performance.now() - st.current.lastInput < 10_000 || st.current.glide ? 250 : 1000); };   // MT-Rest: 1 s at rest
    const tick = async () => {
      try {
        const r = await fetch(`${DOOR}/tick?room=${encodeURIComponent(key)}&pid=${PID}`, { cache: "no-store" }).then((x) => x.json());
        if (!live || !r) return; const s = st.current;
        if (typeof r.rev === "number" && r.rev !== s.rev) { if (s.rev !== -1) dispatchEvent(new Event("megatabs:bubble-pull")); s.rev = r.rev; }
        if (r.ask && (!s.glide || s.glide.ask.id !== r.ask.id)) start(r.ask as Ask);
        if (Array.isArray(r.ai)) chip(r.ai);
        // MT-Narrow5 row 18: a batch the AI put down since this page opened gets one line (bubblemake says it); one at a time, never one that stood before
        const bs = r.batch ? `${r.batch.id}:${r.batch.n}:${r.batch.waiting}` : ""; if (s.bsig === undefined) s.bsig = bs; else if (bs !== s.bsig) { s.bsig = bs; if (r.batch?.n || r.batch?.waiting) dispatchEvent(new CustomEvent("megatabs:batch", { detail: r.batch })); }
        const gs = JSON.stringify(r.gather ?? null); if (gs !== s.gsig) { s.gsig = gs; dispatchEvent(new CustomEvent("megatabs:gather", { detail: r.gather ?? null })); }   // MT-Narrow5 row 9: the AI gathered notes beside his thing (or put them back)
      } catch { /* door down: bubblethings shows that */ } finally { next(); }
    };
    void tick();
    return () => { live = false; clearTimeout(t); };
  }, [key]);

  // ---- the edge chips, one per side: things saved off his screen that he has not had whole on screen yet. Two sources: the AI's adds
  // since this page opened (from the tick), and his own notes MT-InRoom saved out of view ("megatabs:new-out-of-view" {id, side, at}).
  // A count per side ("2 new ›"); a click glides him to the newest on that side; a thing drops out once it was whole on his screen.
  const extra = useRef(new Map<string, { at: [number, number]; n: number }>());
  useEffect(() => {
    const h = (e: Event) => { const d = (e as CustomEvent<{ id: string; at: [number, number] }>).detail; if (d?.id && Array.isArray(d.at)) extra.current.set(d.id, { at: d.at, n: Date.now() }); };
    addEventListener("megatabs:new-out-of-view", h); return () => removeEventListener("megatabs:new-out-of-view", h);
  }, []);
  const chip = (ai: (Thing & { act: number; shown?: boolean; near?: string | null })[]) => {
    const s = st.current, n = nav(), size = get().size;
    // the AI things already there when the page opened get no chip. By id, not by act number: the door numbers acts from the highest one left,
    // so after an undo a new thing can carry an act number at or below the opening one (MT-Make 14:5x: probe-aibubble 20/23 on a reused room)
    if (s.base < 0) { s.base = 0; for (const t of ai) s.pre.add(t.id); return; }
    const rows = ((window as unknown as { __bubbleThingsProbe?: () => { things: { id: string; whole: boolean }[] } }).__bubbleThingsProbe?.()?.things) ?? [];
    const fresh: (Thing & { n: number; near?: string | null })[] = [...ai.filter((t) => !s.pre.has(t.id) && !t.shown).map((t) => ({ ...t, n: t.act })), ...[...extra.current].map(([id, x]) => ({ id, kind: "file", at: x.at, n: 1e6 + x.n }))]
      .filter((t) => { if (rows.find((x) => x.id === t.id)?.whole) s.seen.add(t.id); return !s.seen.has(t.id) && (rows.some((x) => x.id === t.id) || !extra.current.has(t.id) || Date.now() - extra.current.get(t.id)!.n < 5000); })
      .sort((p, q) => q.n - p.n);
    const p = n?.pose(), v = p && { ...p, fov: (camera as unknown as { fov: number }).fov ?? 62, aspect: size.width / Math.max(size.height, 1) };
    const sideOf = (t: Thing) => whereFrom(t.at, p!).side;   // P2: the same rule as the line's words
    for (const side of ["left", "right"] as const) {
      const mine = n && v && !document.querySelector(".reader") ? fresh.filter((t) => sideOf(t) === side) : [];
      let el = document.querySelector<HTMLButtonElement>(`.bubble-ai-chip[data-side="${side}"]`);
      if (!mine.length) { if (el) el.style.display = "none"; continue; }
      if (!el) { el = document.createElement("button"); el.className = "homebtn bubble-ai-chip"; el.dataset.side = side; el.title = "Something new stands here, off your screen: click to go and see it"; document.body.appendChild(el); }
      el.textContent = side === "right" ? `${mine.length} new ›` : `‹ ${mine.length} new`;
      Object.assign(el.style, { display: "", position: "fixed", top: "calc(50% + 48px)", bottom: "auto", transform: "translateY(-50%)", ...(side === "right" ? { left: "auto", right: "18px" } : { left: "18px", right: "auto" }) });
      // MT-Narrow5 row 22 (checker H2: inside a note at 920 the chip sat on its right edge): while he is inside a thing, the chip shares no pixel with
      // it and keeps 10 px clear: its usual place if that is clear, else just above the thing, else just below; the thing is never made smaller
      const fid = n?.focus()?.replace(/:drawing$/, "") ?? null;
      const fb = fid ? (rows as { id: string; owner?: string; box?: number[] }[]).filter((x) => (x.id === fid || x.owner === fid) && Array.isArray(x.box)).map((x) => x.box!)
        .reduce<number[] | null>((u, b) => (u ? [Math.min(u[0], b[0]), Math.min(u[1], b[1]), Math.max(u[2], b[2]), Math.max(u[3], b[3])] : b), null) : null;
      if (fb) { const r = el.getBoundingClientRect(), ch = r.height || 36, cw = r.width || 90, x0 = side === "right" ? innerWidth - 18 - cw : 18;
        const apart = x0 >= fb[2] + 10 || x0 + cw <= fb[0] - 10, y0 = innerHeight / 2 + 48 - ch / 2;
        const free = (y: number) => y >= 8 && y + ch <= innerHeight - 8 && (apart || y + ch <= fb[1] - 10 || y >= fb[3] + 10);
        const y = [y0, fb[1] - 10 - ch, fb[3] + 10].find(free);
        if (y !== undefined && y !== y0) Object.assign(el.style, { top: `${Math.round(y)}px`, transform: "none" }); }
      const t = mine[0];
      el.onclick = () => { const m = nav(); if (!m) return; s.seen.add(t.id); extra.current.delete(t.id); el!.style.display = "none"; note("chip → " + t.id); const size = get().size;   // the size at the click, never the one from the render the tick effect started in
        const all = ((window as unknown as { __bubbleThingsProbe?: () => { things: (Thing & { owner?: string })[] } }).__bubbleThingsProbe?.()?.things) ?? [];
        // MT-Narrow3 L5: the new thing as drawn (scale, height, its smallest words), so the landing judges what he will see
        const me = { ...t, ...(all.find((x) => x.id === t.id) ?? {}) } as typeof t, H = Math.max(size.height, 1);
        const room = all.filter((x) => x.kind !== "drawing-of" && x.id !== t.id), fov = (camera as unknown as { fov: number }).fov ?? 62, asp = size.width / Math.max(size.height, 1);
        // its relative: what the AI named, else (his own notes) the thing nearest it on the floor (R2, MT-Room)
        const pal = room.find((x) => x.id === t.near) ?? [...room].sort((p, q) => Math.hypot(p.at[0] - t.at[0], p.at[1] - t.at[1]) - Math.hypot(q.at[0] - t.at[0], q.at[1] - t.at[1]))[0] ?? null;
        // the new thing together with what it relates to, so he sees the relation (audit 10:31), in a view that cuts nothing at the window edge
        // T4 (MT-Room3): a drawing shown beside a note is in the check too (its box shifted to the side); T3: boxes keep 12 px apart on screen
        const others = all.filter((x) => x.id !== t.id && x.id !== pal?.id);
        let pose = posePair(me, pal ?? me, m.pose(), fov, asp, others, [12 / Math.max(size.width, 1), 12 / Math.max(size.height, 1)], H);
        // a view we choose for him cuts nothing at the window edge (manager 15:05, WEEK-COMMON "never loose parts"): when the pair only fits
        // with something cut (level 2 and up), the new thing alone in a view that cuts nothing wins; the pair view stays only when nothing better exists
        if (pose.level >= 2 && pal) { const solo = posePair(me, me, m.pose(), fov, asp, all.filter((x) => x.id !== t.id), [12 / Math.max(size.width, 1), 12 / Math.max(size.height, 1)], H); if (solo.level < 2) pose = { ...solo, level: 10 + solo.level }; }
        (window as unknown as { __chipArgs?: object }).__chipArgs = { t: me, u: pal ?? me, from: m.pose(), fov, asp, others, gap: [12 / Math.max(size.width, 1), 12 / Math.max(size.height, 1)], H }; /* probes replay the landing (read only) */ note("chip landing level " + pose.level); (window as unknown as { __chipLevel?: number }).__chipLevel = pose.level;   // MT-Room2 S3: a fallback is never silent
        start({ id: "his-" + t.id, to: t.id, pose }, true); };
    }
  };

  const start = (ask: Ask, his = false) => {
    const s = st.current, n = nav();
    if (!n) { void post("/ask-done", { id: ask.id, status: "busy", why: "page not ready" }); return; }
    // door-show (room_show): open words full window, or go to another room. Refused only while he drags, draws or reads; being inside a thing does not refuse it.
    if (!his && (ask.show || ask.go)) {
      const why = busy(); if (why) { note("show refused: " + why); void post("/ask-done", { id: ask.id, status: "busy", why }); return; }
      void post("/ask-done", { id: ask.id, status: "done" });
      if (ask.go) { note("go " + ask.go); location.hash = "#room=" + ask.go.split("/").filter(Boolean).map(encodeURIComponent).join("/"); }
      else (window as unknown as { __openText?: (t: string, md: string) => void }).__openText?.(ask.show!.title, ask.show!.md);
      return;
    }
    const why = his ? null : busy() ?? (n.focus() ? "he has gone into a thing" : performance.now() - s.lastInput < QUIET_MS ? "he moved in the last 1.5 s" : null);
    if (why) { note("glide refused: " + why); void post("/ask-done", { id: ask.id, status: "busy", why }); return; }
    const from = n.pose(); note("glide to " + ask.to);
    s.glide = { ask, from, t0: performance.now(), raf: 0 };
    if (!his) void post("/ask-done", { id: ask.id, status: "gliding" });
    const step = () => {
      const g = s.glide; if (!g || g.ask.id !== ask.id) return;
      const t = Math.min((performance.now() - g.t0) / (GLIDE_S * 1000), 1), k = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2, a = g.from, b = g.ask.pose;
      n.set({ pos: [a.pos[0] + (b.pos[0] - a.pos[0]) * k, a.pos[1] + (b.pos[1] - a.pos[1]) * k, a.pos[2] + (b.pos[2] - a.pos[2]) * k], yaw: a.yaw + (b.yaw - a.yaw) * k, pitch: a.pitch + (b.pitch - a.pitch) * k });
      if (t >= 1) { s.glide = null; note("glide done"); if (!his) void post("/ask-done", { id: ask.id, status: "done" }); dispatchEvent(new CustomEvent("megatabs:landed", { detail: { id: ask.to } })); return; }   // T2: bubblethings marks the new thing briefly
      g.raf = requestAnimationFrame(step);
    };
    s.glide.raf = requestAnimationFrame(step);
  };

  // ---- probe surface (read only)
  useEffect(() => { (window as unknown as { __bubbleAI: () => object }).__bubbleAI = () => ({ room: key, pid: PID, door: DOOR, rev: st.current.rev, gliding: !!st.current.glide, chip: (() => { const c = [...document.querySelectorAll<HTMLButtonElement>(".bubble-ai-chip")].find((x) => x.style.display !== "none"); return c ? { text: c.textContent, side: c.style.right === "18px" ? "right" : "left", box: (() => { const b = c.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom].map(Math.round); })() } : null; })(), busy: busy(), log: [...st.current.log] }); });
  return null;
}
