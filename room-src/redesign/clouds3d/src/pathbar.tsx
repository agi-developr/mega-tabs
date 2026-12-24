// the path bar of a topic's room, at the foot of the window. It says where the user is and offers one next step: Begin at the start, over the room's goal in one line; at a thing, its one
// sentence with a quiet mark (where it comes from), Back, Next, Whole room and, where the topic brought a note, Read (it opens in the page's own reader); at the last one, the whole room again. It moves the user with the page's own
// go-in and Home glides and follows the user when the user goes to a thing by themselves. It is the one way back on screen: while it shows, the page's Seat, ‹ Back and seat chip
// are not drawn (bubble.tsx), and from anywhere, a view with nothing in it too, Whole room brings the user home. A room with no path never shows it. It binds no keys: Esc, H, [ and ] are as they were.
import { useEffect, useLayoutEffect, useState } from "react";
import type { DepthNow } from "./wordtable";

export type PathStop = { id: string; name: string; say: string; mark: "sourced" | "reading" | "unknown"; source?: string; read?: string };
/** goal: what the room is for; a room built before that has none. */
export type RoomPath = { title: string; goal?: string; stops: PathStop[] };
export const markWords = (s: Pick<PathStop, "mark" | "source">) => (s.mark === "sourced" ? `Source: ${s.source ?? "not named"}` : s.mark === "reading" ? "AI's reading" : `Still unknown${s.source ? ` · Source: ${s.source}` : ""}`);
/** The path as the room's file holds it now (x-aidoor.path): only stops whose thing still stands. */
export function pathOf(doc: { nodes: { id: string; text?: string; x3d?: { title?: string } }[]; "x-aidoor": { path?: unknown; topic?: { title?: unknown; goal?: unknown } } } | null): RoomPath | null {
  const raw = doc?.["x-aidoor"].path; if (!doc || !Array.isArray(raw)) return null;
  const stops = raw.flatMap((p: Partial<PathStop> | null): PathStop[] => { const n = doc.nodes.find((x) => x.id === p?.id); if (!n || typeof p?.say !== "string") return [];
    return [{ id: n.id, name: String(n.x3d?.title ?? n.text ?? ""), say: p.say, mark: p.mark === "sourced" || p.mark === "reading" ? p.mark : "unknown", ...(typeof p.source === "string" ? { source: p.source } : {}), ...(typeof p.read === "string" ? { read: p.read } : {}) }]; });
  const topic = doc["x-aidoor"].topic; return stops.length ? { title: String(topic?.title ?? ""), ...(typeof topic?.goal === "string" ? { goal: topic.goal } : {}), stops } : null;
}

const CSS = `.pathbar{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:16;box-sizing:border-box;width:min(900px,calc(100vw - 460px));min-width:560px;padding:12px 14px;border-radius:14px;background:rgba(255,253,249,.94);box-shadow:0 4px 18px rgba(60,50,30,.12);color:#2b2a27;font:17px/1.4 -apple-system,Helvetica,sans-serif}
.pathbar .row{display:flex;align-items:center;gap:10px}.pathbar .where{flex:1;min-width:0;text-align:center}.pathbar .where i{font-style:normal;color:#6b665c}
.pathbar button{all:unset;box-sizing:border-box;cursor:pointer;white-space:nowrap;padding:8px 16px;border-radius:10px;background:#f1ebdf;color:#2b2a27;font-size:16px}.pathbar button:hover{background:#e8dfce}.pathbar button:focus-visible{outline:2px solid #b8744c;outline-offset:2px}
.pathbar button.go{background:#2b2a27;color:#fff}.pathbar button.go:hover{background:#45423b}.pathbar button:disabled{opacity:.4;cursor:default}
.pathbar :is(.say,.goal){margin:10px 4px 0;text-align:center;text-wrap:pretty}.pathbar .mark{display:inline-block;max-width:100%;color:#6b665c;font-size:15px}.pathbar .deep{justify-content:center;margin-top:10px}
body:has(.reader) .pathbar,body:has(.drawing-full) .pathbar{display:none}body:has(.pathbar) :is(.make-line,.make-box,.bubble-drop-say){bottom:calc(var(--path-h,120px) + 32px)!important}
@media (max-width:1259px){.pathbar{width:calc(100vw - 44px);min-width:0;bottom:74px}}`;

/** away: the user stands or looks elsewhere than the start view, which shows the whole room. */
export function PathBar({ focus, away, goIn, whole }: { focus: () => string | null; away: () => boolean; goIn: (id: string, began?: number) => void; whole: () => void }) {
  const [path, setPath] = useState<RoomPath | null>(null), [at, setAt] = useState<string | null>(null), [off, setOff] = useState(false), [depth, setDepth] = useState<DepthNow | null>(null);
  useEffect(() => { const p = (e: Event) => setPath((e as CustomEvent<RoomPath | null>).detail), f = () => { setAt(focus()); setOff(away()); }, d = () => setDepth((window as unknown as { __tableDepth?: DepthNow | null }).__tableDepth ?? null);
    const on: [string, (e: Event) => void][] = [["megatabs:room-path", p], ["bubble:focus", f], ["bubble:ui", f], ["megatabs:depth", d]]; for (const [n, h] of on) addEventListener(n, h);
    return () => { for (const [n, h] of on) removeEventListener(n, h); }; }, [focus, away]);
  useLayoutEffect(() => { const e = document.querySelector<HTMLElement>(".pathbar"); if (e) document.documentElement.style.setProperty("--path-h", e.offsetHeight + "px"); });
  if (!path) return null;
  const n = path.stops.length, i = path.stops.findIndex((s) => s.id === at), s = path.stops[i], first = path.stops[0];
  if (!s) return <nav className="pathbar" aria-label="Path through this room" data-stop="0"><style>{CSS}</style><div className="row">
    <span className="where"><b>{at ? "You left the path" : off ? "You left the whole view" : "You see the whole room"}</b>{!at && !off && <i> · {path.title}{/[?!.]$/.test(path.title) ? "" : ","} in {n} {n === 1 ? "stop" : "stops"}</i>}</span>
    {(at || off) && <button className="go" data-do="whole" onClick={whole}>Whole room</button>}
    <button className={at || off ? undefined : "go"} data-do="begin" onClick={(e) => goIn(first.id, e.timeStamp)}>Begin with {first.name} ›</button></div>
    {path.goal && !at && !off && <div className="goal">{path.goal}</div>}</nav>;
  const next = path.stops[i + 1], prev = path.stops[i - 1], deep = depth?.thing === s.id && depth.names.length > 1 ? depth : null;
  return <nav className="pathbar" aria-label="Path through this room" data-stop={i + 1}><style>{CSS}</style>
    <div className="row">
      {prev && <button data-do="back" title={`Back to ${prev.name}`} onClick={(e) => goIn(prev.id, e.timeStamp)}>‹ Back</button>}
      <span className="where"><i>{i + 1} of {n} ·</i> <b>{s.name}</b></span>
      {s.read && <button data-do="read" title={`Read more about ${s.name} (Esc closes it)`} onClick={() => (window as unknown as { __openText?: (title: string, md: string) => void }).__openText?.(s.name, s.read!)}>Read</button>}
      {next && <button data-do="whole" onClick={whole}>Whole room</button>}
      {next ? <button className="go" data-do="next" title={`Go to ${next.name}`} onClick={(e) => goIn(next.id, e.timeStamp)}>Next ›</button> : <button className="go" data-do="whole" onClick={whole}>See the whole room ›</button>}
    </div>
    <div className="say">{s.say} <span className="mark">{markWords(s)}</span></div>
    {deep && <div className="row deep">
      <button data-do="up" disabled={deep.at === 0} title="One sheet back up ([)" onClick={() => dispatchEvent(new CustomEvent("megatabs:depth-step", { detail: -1 }))}>Back up</button>
      <span><b>{deep.names[deep.at]}</b> <span className="mark">{deep.at + 1} of {deep.names.length}</span></span>
      <button data-do="deeper" disabled={deep.at === deep.names.length - 1} title="One sheet deeper (])" onClick={() => dispatchEvent(new CustomEvent("megatabs:depth-step", { detail: 1 }))}>Deeper</button>
      {deep.rows && <button data-do="rows" title={deep.rows.open ? "Only the first rows" : "Every row of this table"} onClick={() => dispatchEvent(new Event("megatabs:table-rows"))}>{deep.rows.open ? "Fewer" : deep.rows.more}</button>}</div>}
  </nav>;
}
