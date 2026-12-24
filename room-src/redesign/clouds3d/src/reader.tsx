// Full-window md reader: the room's md files are a folder; the rail lists them, ←/→ steps, Esc closes.
// Renders with the same parts Mega Tabs ships: extension/vendor/marked.umd.js (GFM, tables) + purify.min.js (sanitised).
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { judge, type CheckItem } from "./checkjudge";
// @ts-ignore vendored UMD bundles
import markedLib from "../../../../extension/vendor/marked.umd.js";
// @ts-ignore vendored UMD bundles
import purifyLib from "../../../../extension/vendor/purify.min.js";
import { tileTitleOf, type File } from "./rooms";

const marked = (markedLib as { marked?: { parse: (s: string, o?: object) => string } }).marked ?? (markedLib as { parse: (s: string, o?: object) => string });
type Purify = { sanitize: (s: string, cfg?: object) => string; addHook: (n: string, f: (node: Element) => void) => void; removeHook: (n: string, f?: (node: Element) => void) => void };
const purify = ((purifyLib as { default?: unknown }).default ?? purifyLib) as Purify;
// a text that came from outside the user's own files (a document Claude shows, a tile's words) never makes the user's page fetch anything: no remote src, poster, data, background, svg href, srcset or style (url)
const LOCAL = /^\s*data:image\/(png|jpe?g|gif|webp);/i, REMOTE = /^(?:[a-z][a-z0-9+.-]*:|[\\/]{2})/i;   // read as the browser reads an address: a backslash is a slash, and noRemote drops the spaces and control characters first
const PAINT = /url\(["']?(?:[a-z][a-z0-9+.-]*:|[\\/]{2})/i;   // an svg paint attribute (mask, fill, filter, clip-path) that points outside the page
const FETCHERS = ["src", "poster", "data", "background", "action", "formaction", "ping", "xlink:href"];
export const noRemote = (node: Element) => {
  if (!node.attributes) return;
  for (const a of [...node.attributes]) {
    const n = a.name.toLowerCase(), v = a.value.replace(/[\u0000-\u0020]/g, "");
    if ((FETCHERS.includes(n) || (n === "href" && node.nodeName.toLowerCase() !== "a")) && REMOTE.test(v) && !LOCAL.test(v)) node.removeAttribute(a.name);
    else if (PAINT.test(v) && n !== "title" && n !== "alt" && n !== "href") node.removeAttribute(a.name);
  }
};
export function renderMd(src: string, outside = false): string {
  const body = src.replace(/^---\n[\s\S]*?\n---\n/, "");
  const html = marked.parse(body, { gfm: true, async: false }) as string;
  if (!outside) return purify.sanitize(html);
  purify.addHook("afterSanitizeAttributes", noRemote);
  try { return purify.sanitize(html, { FORBID_ATTR: ["style", "srcset"], FORBID_TAGS: ["style", "link", "meta", "base"] }); } finally { purify.removeHook("afterSanitizeAttributes", noRemote); }
}

/** One in-memory markdown text in the same full-window reader, no rail (for: a tile's own text one step in). Esc closes. */
/** wide: a big table full size: the sheet's whole width, its words at 18 px. */
export function TextReader({ title, text, wide, onClose }: { title: string; text: string; wide?: boolean; onClose: () => void }) {
  useLayoutEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); onClose(); } else if (e.key === "Backspace") e.stopImmediatePropagation(); };
    addEventListener("keydown", k, true); return () => removeEventListener("keydown", k, true);
  }, [onClose]);
  return (
    <div className={wide ? "reader wide" : "reader"} role="dialog" aria-label={title} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      {wide && <style>{".reader.wide .reader-body article{max-width:none;padding:14px 28px 60px}.reader.wide .reader-body table{font-size:18px}"}</style>}
      <div className="reader-sheet" style={{ gridTemplateColumns: "1fr" }}>
        <div className="reader-main">
          <div className="reader-head">
            <span className="reader-title">{title}</span>
            <span className="reader-keys"><button onClick={onClose} aria-label="Close">Esc</button></span>
          </div>
          <div className="reader-body"><article dangerouslySetInnerHTML={{ __html: renderMd(text, true) }} /></div>
        </div>
      </div>
    </div>
  );
}

export function Reader({ files, index, where, onIndex, onClose }: { files: File[]; index: number; where: string; onIndex: (i: number) => void; onClose: () => void }) {
  const f = files[index];
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.tagName === "INPUT") { if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); onClose(); } else e.stopImmediatePropagation(); return; }   // typing an answer is only typing
      if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); onClose(); }
      else if (e.key === "ArrowRight" || e.key === "ArrowDown" && e.altKey) { e.preventDefault(); e.stopImmediatePropagation(); onIndex(Math.min(files.length - 1, index + 1)); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); e.stopImmediatePropagation(); onIndex(Math.max(0, index - 1)); }
      else if (e.key === "Backspace") { e.stopImmediatePropagation(); }
    };
    addEventListener("keydown", k, true); return () => removeEventListener("keydown", k, true);
  }, [index, files.length, onIndex, onClose]);   // the effect used the newest onIndex and onClose only by luck; a stale one closed or stepped the wrong reader
  useEffect(() => { body.current?.scrollTo(0, 0); document.querySelector(".rail .on")?.scrollIntoView({ block: "nearest" }); }, [index]);
  if (!f) return null;
  return (
    <div className="reader" role="dialog" aria-label={f.name} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="reader-sheet">
        <nav className="rail" aria-label="Other notes in this room">
          <div className="rail-head">{where}<span>{files.length} {files.length === 1 ? "note" : "notes"}</span></div>
          {files.map((x, i) => (
            <button key={x.id} className={i === index ? "on" : ""} onClick={() => onIndex(i)} title={x.name}>{tileTitleOf(x)}</button>
          ))}
        </nav>
        <div className="reader-main">
          <div className="reader-head">
            <span className="reader-title">{f.name}</span>
            <span className="reader-keys">
              <button onClick={() => onIndex(Math.max(0, index - 1))} disabled={index === 0} aria-label="Previous note">←</button>
              <span>{index + 1} / {files.length}</span>
              <button onClick={() => onIndex(Math.min(files.length - 1, index + 1))} disabled={index === files.length - 1} aria-label="Next note">→</button>
              <button onClick={onClose} aria-label="Close">Esc</button>
            </span>
          </div>
          <div className="reader-body" ref={body}><article dangerouslySetInnerHTML={{ __html: renderMd(f.text) }} /></div>
        </div>
      </div>
    </div>
  );
}

export type WalkView = { id: string; title: string; stops: { title: string; md: string; notes: string[] }[]; check?: CheckItem[] };
/** the learning room's check is one more stop after the last, shown only when this copy's learn.json says on (bubble-boot sets data-learn). */
export const walkCheck = (w: WalkView): CheckItem[] | null => (document.documentElement.dataset.learn === "on" && w.check?.length ? w.check : null);
export const walkTotal = (w: WalkView) => w.stops.length + (walkCheck(w) ? 1 : 0);
/** The check: one question at a time, picked or typed; each answer goes to onAnswer (recorded right or missed beside the room file), then the next. Spoken answers are not built (typed or picked only). */
function CheckStop({ items, onAnswer }: { items: CheckItem[]; onAnswer?: (item: string, answer: string, right: boolean) => void }) {
  const [i, setI] = useState(0), [typed, setTyped] = useState(""), [res, setRes] = useState<{ right: boolean; said: string } | null>(null), [tally, setTally] = useState<boolean[]>([]);
  const q = items[i], done = i >= items.length;
  const answer = (said: string, picked: boolean) => { if (res || !said.trim()) return; const right = judge(q, said, picked); setRes({ right, said }); setTally((t) => [...t, right]); onAnswer?.(q.id, said, right); };
  const next = () => { setRes(null); setTyped(""); setI((n) => n + 1); };
  if (done) { const ok = tally.filter(Boolean).length; return <section className="walk-check" aria-label="Check"><h2>Check done</h2><p className="check-q" data-check="done">{ok} of {items.length} right.</p><p className="check-hint">{ok < items.length ? "The ones you missed come first next time you walk this room." : "Nothing missed."}</p></section>; }
  return (
    <section className="walk-check" aria-label="Check">
      <p className="check-count">Check · question {i + 1} of {items.length}</p>
      <h2 className="check-q" data-check="question">{q.q}</h2>
      {q.choices?.length ? <div className="check-choices">{q.choices.map((c) => <button key={c} className="check-choice" disabled={!!res} onClick={() => answer(c, true)}>{c}</button>)}</div>
        : <form key={i} className="check-type" onSubmit={(e) => { e.preventDefault(); answer(typed, false); }}><input className="check-input" aria-label="Your answer" autoFocus value={typed} disabled={!!res} onChange={(e) => setTyped(e.target.value)} placeholder="Type your answer" /><button type="submit" className="check-go" disabled={!!res || !typed.trim()}>Answer</button></form>}
      {res && <div className={"check-result " + (res.right ? "right" : "missed")} role="status" data-check={res.right ? "right" : "missed"}><b>{res.right ? "Right" : "Missed"}</b>{res.right ? "" : <> The answer: {q.a}</>}<button className="check-next" autoFocus onClick={next}>{i + 1 < items.length ? "Next question" : "Finish"}</button></div>}
    </section>
  );
}
/** A walk: one stop at a time, full window, its notes (at most 3) beside the words, each joined to them by a line. Next / Back (and → / ←) step, Esc closes. */
export function WalkReader({ walk, index, onIndex, onClose, onAnswer }: { walk: WalkView; index: number; onIndex: (i: number) => void; onClose: () => void; onAnswer?: (item: string, answer: string, right: boolean) => void }) {
  const check = walkCheck(walk), total = walkTotal(walk), last = total - 1, onCheck = !!check && index === walk.stops.length, s = walk.stops[index], body = useRef<HTMLDivElement>(null);
  // A layout effect, so the key listener is on in the same task the walk reaches the screen: a passive effect runs after paint
  // (later still under load), and an Escape or arrow pressed in that gap was lost (the bubble's own key handler ignores keys while a .reader shows).
  useLayoutEffect(() => {
    const k = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") { if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); onClose(); } else e.stopImmediatePropagation(); return; }   // typing an answer is only typing
      if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); onClose(); }
      else if (e.key === "ArrowRight") { e.preventDefault(); e.stopImmediatePropagation(); onIndex(Math.min(last, index + 1)); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); e.stopImmediatePropagation(); onIndex(Math.max(0, index - 1)); }
      else if (e.key === "Backspace") e.stopImmediatePropagation();
    };
    addEventListener("keydown", k, true); return () => removeEventListener("keydown", k, true);
  }, [index, last, onIndex, onClose]);
  useEffect(() => { body.current?.scrollTo(0, 0); }, [index]);
  if (!s && !onCheck) return null;
  return (
    <div className="reader walk" role="dialog" aria-label={walk.title} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="reader-sheet" style={{ gridTemplateColumns: "1fr" }}>
        <div className="reader-main">
          <div className="reader-head">
            <span className="reader-title">{walk.title} · {onCheck ? "Check" : s.title}</span>
            <span className="reader-keys">
              <button onClick={() => onIndex(Math.max(0, index - 1))} disabled={index === 0} aria-label="Back">Back</button>
              <span>{index + 1} / {total}</span>
              <button onClick={() => onIndex(Math.min(last, index + 1))} disabled={index === last} aria-label="Next">Next</button>
              <button onClick={onClose} aria-label="Close">Esc</button>
            </span>
          </div>
          <div className="reader-body walk-body" ref={body}>
            {onCheck ? <CheckStop key={walk.id} items={check!} onAnswer={onAnswer} /> : <article dangerouslySetInnerHTML={{ __html: renderMd(s.md, true) }} />}
            {!onCheck && s.notes.length > 0 && <aside className="walk-notes" aria-label="Notes beside this stop">{s.notes.map((n, i) => <p key={i} className="walk-note">{n}</p>)}</aside>}
          </div>
        </div>
      </div>
    </div>
  );
}
