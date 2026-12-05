// Full-window md reader (F19 R3): the room's md files are a folder; the rail lists them, ←/→ steps, Esc closes.
// Renders with the same parts Mega Tabs ships: extension/vendor/marked.umd.js (GFM, tables) + purify.min.js (sanitised).
import { useEffect, useRef } from "react";
// @ts-ignore vendored UMD bundles
import markedLib from "../../../../extension/vendor/marked.umd.js";
// @ts-ignore vendored UMD bundles
import purifyLib from "../../../../extension/vendor/purify.min.js";
import { tileTitleOf, type File } from "./rooms";

const marked = (markedLib as { marked?: { parse: (s: string, o?: object) => string } }).marked ?? (markedLib as { parse: (s: string, o?: object) => string });
type Purify = { sanitize: (s: string, cfg?: object) => string; addHook: (n: string, f: (node: Element) => void) => void; removeHook: (n: string, f?: (node: Element) => void) => void };
const purify = ((purifyLib as { default?: unknown }).default ?? purifyLib) as Purify;
// door-show: a text that came from outside his own files (a document Claude shows, a tile's words) never makes his page fetch anything: no remote src, poster, data, background, svg href, srcset or style (url())
const LOCAL = /^\s*data:image\/(png|jpe?g|gif|webp);/i, REMOTE = /^\s*(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
const FETCHERS = ["src", "poster", "data", "background", "action", "formaction", "ping", "xlink:href"];
const noRemote = (node: Element) => {
  if (!node.attributes) return;
  for (const a of [...node.attributes]) {
    const n = a.name.toLowerCase(), v = a.value;
    if ((FETCHERS.includes(n) || (n === "href" && node.nodeName.toLowerCase() !== "a")) && REMOTE.test(v) && !LOCAL.test(v)) node.removeAttribute(a.name);
  }
};
export function renderMd(src: string, outside = false): string {
  const body = src.replace(/^---\n[\s\S]*?\n---\n/, "");
  const html = marked.parse(body, { gfm: true, async: false }) as string;
  if (!outside) return purify.sanitize(html);
  purify.addHook("afterSanitizeAttributes", noRemote);
  try { return purify.sanitize(html, { FORBID_ATTR: ["style", "srcset"], FORBID_TAGS: ["style", "link", "meta", "base"] }); } finally { purify.removeHook("afterSanitizeAttributes", noRemote); }
}

/** One in-memory markdown text in the same full-window reader, no rail (MT-InRoom for MT-Market: a tile's own text one step in). Esc closes. */
/** wide (TF-16): a big table full size: the sheet's whole width, its words at 18 px. */
export function TextReader({ title, text, wide, onClose }: { title: string; text: string; wide?: boolean; onClose: () => void }) {
  useEffect(() => {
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
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); onClose(); }
      else if (e.key === "ArrowRight" || e.key === "ArrowDown" && e.altKey) { e.preventDefault(); e.stopImmediatePropagation(); onIndex(Math.min(files.length - 1, index + 1)); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); e.stopImmediatePropagation(); onIndex(Math.max(0, index - 1)); }
      else if (e.key === "Backspace") { e.stopImmediatePropagation(); }
    };
    addEventListener("keydown", k, true); return () => removeEventListener("keydown", k, true);
  }, [index, files.length]);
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
