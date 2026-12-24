// Co-work engine slice 2 (flag big-table): a big 2D table (a sheet, up to 200 x 200) in the bubble room.
// At rest it is one thing in the room: a miniature of the whole grid, painted once per rev (inroomtiles gridFace; the cells come from the door's GET /table,
// the same poll as the volumetric table). The second click goes in: a full-window sheet with WINDOWING: only the rows and columns in view exist in the page
// (about 25 x 10 cells at 1080 wide, never the 40,000), headers stay put, words are 18 px, text selects and copies. The user edits a cell by double-click or Enter
// (Enter saves through POST /table, stored by the user and pinned, so the AI's set on it is refused); the arrows move the cursor, whose address shows as a chip and
// reaches the door so "this one" means an exact cell. The AI's patches show within about a second with a short fade on the changed cells, and its `view`
// takes the user's cursor to a cell. Flag off: nothing here runs (the flag is flags=big-table in the page address, or data-big-table="on" on the host page).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useVolTable, tableImgUrl, type VolTable } from "./vol3d";

const DOOR = (typeof location !== "undefined" && new URLSearchParams(location.search).get("door")) || "http://127.0.0.1:5183";
export const bigFlagOn = () => typeof location !== "undefined" && (/(^|,)big-table(,|$)/.test(new URLSearchParams(location.search).get("flags") ?? "") || document.documentElement.dataset.bigTable === "on");

// ---------------------------------------------------------------- what the page knows of each sheet (the probe reads it)
type Seen = { size: [number, number]; rev: number; painted: boolean };
const SEEN = new Map<string, Seen>();
export const setSheetSeen = (tid: string, v: Seen | null) => { if (v) SEEN.set(tid, v); else SEEN.delete(tid); };
/** For the room's probe row: the miniature's rows × columns and whether its grid was painted. */
export const sheetRow = (tid?: string) => { const v = tid ? SEEN.get(tid) : undefined; return v ? { sheet: v.size, sheetRev: v.rev, sheetPainted: v.painted } : { sheet: null }; };
export const gridOf = (t: VolTable) => ({ rows: t.axes[0].ticks.filter((x) => !x.hidden), cols: t.axes[1].ticks.filter((x) => !x.hidden) });
/** The miniature's cells: filled or not, a tone, a number's place in the whole sheet's range. */
export function miniature(t: VolTable) {
  const { rows, cols } = gridOf(t), nums = Object.values(t.cells).map((c) => c.v).filter((x): x is number => typeof x === "number");
  const lo = nums.length ? Math.min(...nums) : 0, hi = nums.length ? Math.max(...nums) : 1;
  return { nr: rows.length, nc: cols.length, cellAt: (r: number, c: number) => { const x = t.cells[`${rows[r].id},${cols[c].id}`]; if (!x || (x.v === undefined && !x.md && !x.tone)) return null; return { tone: x.tone, ...(typeof x.v === "number" ? { num: hi > lo ? (x.v - lo) / (hi - lo) : 0.5 } : {}) }; } };
}

// ---------------------------------------------------------------- the full-window sheet
const ROW_H = 36, IMG_ROW_H = 64, COL_W = 168, HEAD_H = 42, RHEAD_W = 112, OVER_R = 6, OVER_C = 3;
const word = (c: { v?: string | number; md?: string; img?: { q: string } } | undefined) => (c ? (c.v !== undefined ? String(c.v) : c.md ? c.md.split("/").pop()! : c.img ? c.img.q : "") : "");
const TONE_BG = ["", "#e3efdf", "#f6efc6", "#f7e1c9", "#f3d2cb"];

export function Sheet2D({ room, tid, title, onClose }: { room: string; tid: string; title: string; onClose: () => void }) {
  const { table, view, reload } = useVolTable(room, tid, true);
  const grid = useMemo(() => (table ? gridOf(table) : { rows: [], cols: [] }), [table]);
  const nR = grid.rows.length, nC = grid.cols.length;
  // slice 3 (image-cells): a sheet that holds pictures (or is waiting for them) has taller rows so the pictures can be seen; no pictures, the rows are as they were
  const hasImg = useMemo(() => !!table && Object.values(table.cells).some((c) => c.img), [table?.rev]);
  const rowH = hasImg ? IMG_ROW_H : ROW_H, rhRef = useRef(rowH); rhRef.current = rowH;
  const body = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState({ top: 0, left: 0 }), [box, setBox] = useState({ w: 900, h: 600 });
  const [cur, setCur] = useState<[number, number]>([0, 0]), curRef = useRef(cur); curRef.current = cur;
  const [edit, setEdit] = useState<{ rid: string; cid: string; text: string; was: string } | null>(null), editRef = useRef(edit); editRef.current = edit;
  const fresh = useRef(false);   // an edit just opened: its text is selected once, never again when the sheet redraws the box
  const [flash, setFlash] = useState<Set<string>>(new Set()), seenRev = useRef<number | null>(null);
  const [said, setSaid] = useState("");
  const applied = useRef("");

  useLayoutEffect(() => { const el = body.current; if (!el) return; const m = () => setBox({ w: el.clientWidth, h: el.clientHeight }); m(); const ro = new ResizeObserver(m); ro.observe(el); return () => ro.disconnect(); }, [!!table]);
  // the AI's changes fade in: a cell whose rev is newer than the last one this page showed
  useEffect(() => {
    if (!table) return;
    if (seenRev.current !== null && table.rev > seenRev.current) {
      const was = seenRev.current, hit = new Set<string>(); for (const [k, c] of Object.entries(table.cells)) if ((c.rev ?? 0) > was && c.by !== "him") hit.add(k);
      if (hit.size) { setFlash(hit); const h = setTimeout(() => setFlash(new Set()), 1800); seenRev.current = table.rev; return () => clearTimeout(h); }
    }
    seenRev.current = table.rev;
  }, [table?.rev]);
  // the AI's view (once per seq): the user's cursor goes to that cell
  useEffect(() => {
    if (!table || !view?.seq || applied.current === view.seq || editRef.current) return;   // an open edit keeps the user's cursor: the view waits until it ends
    applied.current = view.seq;
    const f = view.focus; if (!f || f.length !== 2) return;
    const r = grid.rows.findIndex((x) => x.id === f[0]), c = grid.cols.findIndex((x) => x.id === f[1]); if (r >= 0 && c >= 0) { setCur([r, c]); reveal(r, c); }
  }, [view?.seq, table?.rev]);
  const KEEP = `megatabs-sheet-kept:${room}/${tid}`, lookedFor = useRef("");
  useLayoutEffect(() => {
    const keepWords = () => { const e = editRef.current; if (e && e.text !== e.was) try { localStorage.setItem(KEEP, JSON.stringify(e)); } catch { /* storage blocked */ } };
    addEventListener("pagehide", keepWords);
    return () => { removeEventListener("pagehide", keepWords); if (editRef.current) { keepWords(); editRef.current = null; setEdit(null); } };
  }, [KEEP]);
  useLayoutEffect(() => {
    if (!table || table.id !== tid || lookedFor.current === KEEP || editRef.current) return; lookedFor.current = KEEP;
    try { const e = JSON.parse(localStorage.getItem(KEEP) ?? "null") as typeof edit; if (!e) return; localStorage.removeItem(KEEP); editRef.current = e; setEdit(e);
      const r = grid.rows.findIndex((x) => String(x.id) === e.rid), c = grid.cols.findIndex((x) => String(x.id) === e.cid); if (r >= 0 && c >= 0) { curRef.current = [r, c]; setCur([r, c]); reveal(r, c); } } catch { /* storage blocked */ }
  }, [grid, KEEP]);
  // rows or columns came, went or moved while the user types: the box, the cursor and the view stay on the user's cell
  useLayoutEffect(() => {
    const e = editRef.current; if (!e || !table) return;
    const r = grid.rows.findIndex((x) => String(x.id) === e.rid), c = grid.cols.findIndex((x) => String(x.id) === e.cid);
    if (r < 0 || c < 0) { setEdit(null); if (e.text.trim()) setSaid(`That cell was taken out · you typed: ${e.text}`); return; }
    const [r0, c0] = curRef.current; if (r === r0 && c === c0) return;
    const el = body.current; if (el) { el.scrollTop += (r - r0) * rhRef.current; el.scrollLeft += (c - c0) * COL_W; setScroll({ top: el.scrollTop, left: el.scrollLeft }); }
    setCur([r, c]);
  }, [grid]);
  // keep the cursor in the sheet when it shrinks (a hide)
  useEffect(() => { if (nR && nC) setCur((c) => [Math.min(c[0], nR - 1), Math.min(c[1], nC - 1)]); }, [nR, nC]);

  const reveal = (r: number, c: number) => {
    const el = body.current; if (!el) return;
    const top = r * rowH, left = c * COL_W;
    if (top < el.scrollTop) el.scrollTop = top; else if (top + rowH > el.scrollTop + el.clientHeight) el.scrollTop = top + rowH - el.clientHeight;
    if (left < el.scrollLeft) el.scrollLeft = left; else if (left + COL_W > el.scrollLeft + el.clientWidth) el.scrollLeft = left + COL_W - el.clientWidth;
  };
  const rowTick = (r: number) => grid.rows[r], colTick = (c: number) => grid.cols[c];
  const cellAt = (r: number, c: number) => table?.cells[`${rowTick(r)?.id},${colTick(c)?.id}`];
  const write = async (r: number, c: number, text: string) => {
    if (!table) return; const rt = rowTick(r), ct = colTick(c); if (!rt || !ct) return;
    const t = text.trim(), v: string | number = /^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(t) ? Number(t) : t;
    try {
      const res = await fetch(`${DOOR}/table`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ room, id: tid, at: [rt.name, ct.name], v }) });
      const j = await res.json().catch(() => ({})); if (!res.ok) { setSaid(String(j.error ?? "the room did not take that"));  return; }
      setSaid(""); reload();
    } catch { setSaid("the room did not answer"); }
  };
  // the user's cursor reaches the door (view state only), a moment after it stops moving
  useEffect(() => {
    if (!table || !nR || !nC) return; const rt = rowTick(cur[0]), ct = colTick(cur[1]); if (!rt || !ct) return;
    const h = setTimeout(() => { void fetch(`${DOOR}/table`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ room, id: tid, cursor: [rt.name, ct.name] }) }).catch(() => {}); }, 350);
    return () => clearTimeout(h);
  }, [cur[0], cur[1], table?.rev, nR, nC]);

  // keys: capture, so the room's own keys sleep while the sheet is open (the room checks .reader, as the text reader's)
  useLayoutEffect(() => {
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null, typing = /^(INPUT|TEXTAREA)$/.test(t?.tagName ?? "");
      if (e.metaKey || e.ctrlKey || e.altKey) { e.stopImmediatePropagation(); return; }   // copy, select all: the browser's, not the room's
      if (editRef.current) {
        if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); setEdit(null); } else if (e.key === "Enter") { e.preventDefault(); e.stopImmediatePropagation(); void fns.current.finish(true); } else e.stopImmediatePropagation();
        return;
      }
      if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); onClose(); return; }
      if (typing) { e.stopImmediatePropagation(); return; }
      const [r, c] = curRef.current, page = Math.max(1, Math.floor((body.current?.clientHeight ?? 400) / rhRef.current) - 1);
      let nr = r, nc = c;
      if (e.key === "ArrowUp") nr--; else if (e.key === "ArrowDown") nr++; else if (e.key === "ArrowLeft") nc--; else if (e.key === "ArrowRight") nc++;
      else if (e.key === "PageUp") nr -= page; else if (e.key === "PageDown") nr += page; else if (e.key === "Home") nc = 0; else if (e.key === "End") nc = nCRef.current - 1;
      else if (e.key === "Enter" || e.key === "F2") { e.preventDefault(); e.stopImmediatePropagation(); fns.current.startEdit(r, c); return; }
      else { e.stopImmediatePropagation(); return; }
      e.preventDefault(); e.stopImmediatePropagation();
      nr = Math.max(0, Math.min(nRRef.current - 1, nr)); nc = Math.max(0, Math.min(nCRef.current - 1, nc)); setCur([nr, nc]); fns.current.reveal(nr, nc);
    };
    addEventListener("keydown", k, true); return () => removeEventListener("keydown", k, true);
  }, [onClose]);
  const nRRef = useRef(nR), nCRef = useRef(nC); nRRef.current = nR; nCRef.current = nC;
  const fns = useRef<{ startEdit: (r: number, c: number) => void; finish: (save: boolean) => Promise<void>; reveal: (r: number, c: number) => void }>(null as any);
  const startEdit = (r: number, c: number) => { const rt = rowTick(r), ct = colTick(c); if (!rt || !ct) return; setCur([r, c]); const x = cellAt(r, c); const text = x?.v !== undefined ? String(x.v) : ""; fresh.current = true; setEdit({ rid: String(rt.id), cid: String(ct.id), text, was: text }); };
  const doneEdit = useRef(false);
  const finish = async (save: boolean) => { const e = editRef.current; if (!e || doneEdit.current) return; const r = grid.rows.findIndex((x) => String(x.id) === e.rid), c = grid.cols.findIndex((x) => String(x.id) === e.cid);   // the cell the edit was opened on, never wherever the cursor is now
    doneEdit.current = true; setEdit(null); if (save) { const was = cellAt(r, c), same = (was?.v !== undefined ? String(was.v) : "") === e.text.trim(); if (!same) await write(r, c, e.text); } doneEdit.current = false; };

  fns.current = { startEdit, finish, reveal };
  // the probe's view of the page
  useEffect(() => { (window as any).__sheetTable = () => ({ rev: table?.rev, size: [nR, nC], cursor: curRef.current, tds: document.querySelectorAll(".sheet2d td").length, heads: document.querySelectorAll(".sheet2d .hd").length, editing: !!editRef.current, said, flashed: flash.size, chip: document.querySelector(".sheet2d .sheet-chip")?.textContent ?? "", cell: (r: number, c: number) => { const x = cellAt(r, c); return x?.v ?? null; } });
    return () => { delete (window as any).__sheetTable; }; });

  if (!table) return <div className="reader sheet2d" role="dialog" aria-label={title}><div className="sheet-wait">Opening {title}…</div></div>;
  const r0 = Math.max(0, Math.floor(scroll.top / rowH) - OVER_R), r1 = Math.min(nR, Math.ceil((scroll.top + box.h) / rowH) + OVER_R);
  const c0 = Math.max(0, Math.floor(scroll.left / COL_W) - OVER_C), c1 = Math.min(nC, Math.ceil((scroll.left + box.w) / COL_W) + OVER_C);
  const rr = Array.from({ length: Math.max(0, r1 - r0) }, (_, i) => r0 + i), cc = Array.from({ length: Math.max(0, c1 - c0) }, (_, i) => c0 + i);
  const rt = rowTick(cur[0]), ct = colTick(cur[1]), here = cellAt(cur[0], cur[1]);
  return (
    <div className="reader sheet2d" role="dialog" aria-label={title} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <style>{CSS}</style>
      <div className="sheet-main">
        <div className="sheet-head">
          <span className="sheet-title">{title}</span>
          <span className="sheet-size">{nR} rows × {nC} columns</span>
          <span className="sheet-chip" title="The cell the cursor is on: what you mean by “this one”">{rt && ct ? `${rt.name} · ${ct.name}  [${cur[0]}, ${cur[1]}]` : ""}{here?.by === "him" ? " · yours" : ""}</span>
          {said && <span className="sheet-said">{said}</span>}
          <span className="sheet-keys"><button onClick={onClose} aria-label="Close">Esc</button></span>
        </div>
        <div className="sheet-frame" style={{ gridTemplateColumns: `${RHEAD_W}px 1fr`, gridTemplateRows: `${HEAD_H}px 1fr` }}>
          <div className="sheet-corner" />
          <div className="sheet-colheads"><div style={{ position: "relative", height: HEAD_H, width: nC * COL_W, transform: `translateX(${-scroll.left}px)` }}>
            {cc.map((c) => <div key={colTick(c).id} role="columnheader" className={c === cur[1] ? "hd on" : "hd"} style={{ position: "absolute", left: c * COL_W, width: COL_W, height: HEAD_H }} title={colTick(c).name}>{colTick(c).name}</div>)}
          </div></div>
          <div className="sheet-rowheads"><div style={{ position: "relative", width: RHEAD_W, height: nR * rowH, transform: `translateY(${-scroll.top}px)` }}>
            {rr.map((r) => <div key={rowTick(r).id} role="rowheader" className={r === cur[0] ? "hd on" : "hd"} style={{ position: "absolute", top: r * rowH, height: rowH, width: RHEAD_W }} title={rowTick(r).name}>{rowTick(r).name}</div>)}
          </div></div>
          <div className="sheet-body" ref={body} onScroll={(e) => setScroll({ top: e.currentTarget.scrollTop, left: e.currentTarget.scrollLeft })}>
            <div style={{ position: "relative", width: nC * COL_W, height: nR * rowH }}>
              <table style={{ position: "absolute", top: r0 * rowH, left: c0 * COL_W, borderCollapse: "collapse", tableLayout: "fixed" }}>
                <tbody>
                  {rr.map((r) => <tr key={rowTick(r).id} style={{ height: rowH }}>
                    {cc.map((c) => { const x = cellAt(r, c), key = `${rowTick(r).id},${colTick(c).id}`, on = r === cur[0] && c === cur[1], tone = x?.tone ?? 0;
                      return <td key={key} className={(on ? "cur " : "") + (x?.by === "him" ? "his " : "") + (flash.has(key) ? "flash" : "")} style={{ width: COL_W, minWidth: COL_W, maxWidth: COL_W, height: rowH, ...(tone > 0 ? { background: TONE_BG[tone] } : {}) }} title={word(x)}
                        onMouseDown={() => { if (!editRef.current) setCur([r, c]); }} onDoubleClick={() => startEdit(r, c)}>
                        {edit && edit.rid === String(rowTick(r).id) && edit.cid === String(colTick(c).id) ? <input autoFocus onFocus={(e) => { const b = e.currentTarget; if (fresh.current) { fresh.current = false; b.select(); } else b.setSelectionRange(b.value.length, b.value.length); }} className="sheet-input" value={edit.text} onChange={(ev) => setEdit({ ...edit, text: ev.target.value })} onBlur={(e) => { if (document.activeElement !== e.currentTarget) void finish(true); }} /> : x?.img ? <div className="cellpic">{x.img.src ? <img className="sheet-pic" src={tableImgUrl(room, tid, x.img.src)} alt={x.img.q} draggable={false} /> : <i className={"sheet-pic wait" + (x.img.status === "failed" ? " bad" : "")} title={x.img.status === "failed" ? "no picture found" : "finding a picture…"} />}<span>{word(x)}</span></div> : <span className={typeof x?.v === "number" ? "num" : ""}>{word(x)}</span>}
                      </td>; })}
                  </tr>)}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

const CSS = `
.sheet2d{z-index:20;background:#fff}.sheet2d .sheet-main{flex:1;display:flex;flex-direction:column;min-width:0;min-height:0}
.sheet2d .sheet-head{display:flex;align-items:center;gap:18px;padding:12px 24px;border-bottom:1px solid #efebe3;font-size:15px;color:#8a857b}
.sheet2d .sheet-title{font-size:18px;color:#2b2a27;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sheet2d .sheet-chip{margin-left:auto;font:14px ui-monospace,Menlo,monospace;background:#f4f1ea;color:#5c584f;border-radius:7px;padding:3px 10px;white-space:nowrap}
.sheet2d .sheet-said{color:#a4503f;font-size:14px}.sheet2d .sheet-keys button{all:unset;cursor:pointer;font-size:15px;color:#5c584f;padding:4px 10px;border-radius:7px;background:#f4f1ea}
.sheet2d .sheet-frame{flex:1;display:grid;min-height:0;min-width:0}
.sheet2d .sheet-corner{background:#faf8f3;border-right:1px solid #ebe6dc;border-bottom:1px solid #ebe6dc}
.sheet2d .sheet-colheads,.sheet2d .sheet-rowheads{overflow:hidden;background:#faf8f3}.sheet2d .sheet-colheads{border-bottom:1px solid #ebe6dc}.sheet2d .sheet-rowheads{border-right:1px solid #ebe6dc}
.sheet2d .sheet-body{overflow:auto;min-width:0;min-height:0;position:relative}
.sheet2d .hd{box-sizing:border-box;font:600 18px/1 -apple-system,"Avenir Next",Helvetica,sans-serif;color:#5c584f;padding:0 12px;display:flex;align-items:center;border-right:1px solid #ebe6dc;border-bottom:1px solid #ebe6dc;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;background:#faf8f3}
.sheet2d .hd.on{background:#efe9dc;color:#2b2a27}
.sheet2d td{box-sizing:border-box;font:18px/1.2 -apple-system,"Avenir Next",Helvetica,sans-serif;color:#2b2a27;padding:0 12px;border:1px solid #ebe6dc;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;user-select:text;cursor:cell;position:relative}
.sheet2d td span{display:block;overflow:hidden;text-overflow:ellipsis}.sheet2d td span.num{text-align:right}
.sheet2d td.his{box-shadow:inset 3px 0 0 #7d9ab5}.sheet2d td.cur{outline:2px solid #2b2a27;outline-offset:-2px;z-index:1}
.sheet2d td.flash{animation:sheetflash 1.8s ease-out}@keyframes sheetflash{0%{background:#f6e7a8}100%{background:transparent}}
.sheet2d .sheet-input{all:unset;box-sizing:border-box;width:100%;height:100%;font:18px/1.2 -apple-system,"Avenir Next",Helvetica,sans-serif;color:#2b2a27;background:#fffdf5}
.sheet2d td .cellpic{display:flex;align-items:center;gap:8px;height:100%}.sheet2d td .cellpic span{flex:1;min-width:0}
.sheet2d .sheet-pic{width:56px;height:46px;object-fit:cover;border-radius:5px;flex:none;background:#efe9dc}
.sheet2d .sheet-pic.wait{display:block;background:linear-gradient(90deg,#efe9dc,#f8f4ea,#efe9dc);background-size:200% 100%;animation:sheetwait 1.2s linear infinite}.sheet2d .sheet-pic.bad{animation:none;background:repeating-linear-gradient(45deg,#f3d2cb,#f3d2cb 4px,#faf8f3 4px,#faf8f3 8px)}
@keyframes sheetwait{0%{background-position:200% 0}100%{background-position:-200% 0}}
.sheet2d .sheet-wait{margin:auto;font-size:20px;color:#8a857b}
`;
