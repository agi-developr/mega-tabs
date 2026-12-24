'use strict';
// The form picker: when a room is first seeded from its folder, which form each file takes.
// Pure code on the file's own name and words: no network, no AI, nothing spent. Loaded by bubble.html before bubble-boot.js
// (globalThis.MTFormPick) and by node tests (module.exports).
//   pickForm({ file, text }, { vol, big }, extra) → { form, rows? } | null
//     form: 'model' | 'picture' | 'volume' (a dims-3 table) | 'sheet' (a dims-2 table) | 'note' | whatever an extra rule returns
//     extra: rules another branch adds, tried first, each (entry, flags) → a pick or null (the `system` kind plugs in here)
//   tableOf(rows, form, { id, title }) → the table in the shape aidoor/table.ts keeps (v, id, title, dims, rev, axes, cells, at)
(() => {
  const VOL_AXIS_MAX = 32;    // aidoor/table.ts AXIS_MAX: a cube holds at most 32 ticks per axis
  const SHEET_AXIS_MAX = 200; // aidoor/table.ts SHEET_AXIS_MAX
  const INLINE_CELLS_MAX = 2000; // a seeded table keeps its cells inside the room doc: past this it stays a note card
  const TABLE_SHARE_MIN = 0.4;   // an md is a table when its table's words are at least this share of its words
  const TICK_MAX = 40, TEXT_MAX = 200, TITLE_MAX = 80;
  const PLAIN_NUM = /^-?(0|[1-9]\d{0,14})(\.\d+)?$/; // aidoor/table.ts PLAIN_NUM: only a plain number is stored as a number
  const PICTURE = /\.(png|jpe?g|gif|webp)$/i;
  const MODEL = /\.(glb|gltf)$/i;

  const ext = (file) => String(file || '').toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '';
  const words = (s) => (String(s).match(/[^\s|:-]+/g) || []).length;

  // RFC 4180 rows (quoted fields with the delimiter, doubled quotes and line breaks), BOM and CRLF tolerant; null on a quote that never closes
  function parseDelimited(text, delim) {
    const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
    const rows = [];
    let row = [], f = '', q = false, pending = false;
    const endField = () => { row.push(f); f = ''; };
    const endRow = () => { endField(); if (!(row.length === 1 && row[0] === '' && !pending)) rows.push(row); row = []; pending = false; };
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (q) {
        if (c === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c;
        continue;
      }
      if (c === '"' && f === '') { q = true; pending = true; }
      else if (c === delim) { endField(); pending = true; }
      else if (c === '\r') { endRow(); if (s[i + 1] === '\n') i++; }
      else if (c === '\n') endRow();
      else { f += c; pending = true; }
    }
    if (q) return null;
    if (pending || row.length) endRow();
    return rows;
  }

  // The first GFM pipe table in some markdown (aidoor/tablefile.ts parseMdTable): header first, the |---| line dropped,
  // plus the words its lines carry. Null when there is none.
  function mdTable(md) {
    const ls = String(md).replace(/\r\n?/g, '\n').split('\n');
    const cells = (l) => {
      const t = l.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
      const out = [];
      let cur = '';
      for (let i = 0; i < t.length; i++) {
        if (t[i] === '\\' && t[i + 1] === '|') { cur += '|'; i++; } else if (t[i] === '|') { out.push(cur.trim()); cur = ''; } else cur += t[i];
      }
      out.push(cur.trim());
      return out;
    };
    const ROW = /^\s*\|.*\|\s*$/;
    for (let i = 0; i + 1 < ls.length; i++) {
      if (!ROW.test(ls[i]) || !/^\s*\|?\s*:?-{3,}/.test(ls[i + 1])) continue;
      const rows = [cells(ls[i])];
      let n = words(ls[i]);
      for (let j = i + 2; j < ls.length && ROW.test(ls[j]); j++) { rows.push(cells(ls[j])); n += words(ls[j]); }
      return { rows, words: n };
    }
    return null;
  }

  // A .json file as rows: an array of arrays (the first is the header) or an array of flat objects (their keys, in first-seen order)
  function jsonRows(text) {
    let v;
    try { v = JSON.parse(text); } catch { return null; }
    if (!Array.isArray(v) || v.length < 2) return null;
    const scalar = (x) => x === null || ['string', 'number', 'boolean'].includes(typeof x);
    if (v.every((r) => Array.isArray(r) && r.every(scalar))) return v.map((r) => r.map((x) => (x === null ? '' : String(x))));
    if (!v.every((r) => r && typeof r === 'object' && !Array.isArray(r) && Object.values(r).every(scalar))) return null;
    const keys = [];
    for (const r of v) for (const k of Object.keys(r)) if (!keys.includes(k)) keys.push(k);
    return [keys, ...v.map((r) => keys.map((k) => (r[k] === null || r[k] === undefined ? '' : String(r[k]))))];
  }

  const isTable = (rows) => Array.isArray(rows) && rows.length >= 3 && rows[0].length >= 2; // a header and at least 2 data rows, 2 columns
  const cellCount = (rows) => rows.slice(1).reduce((m, r) => m + r.length, 0);

  // Which table form the rows fit, by the flags this copy has on; null when none fits (the caller keeps its fallback)
  function tableForm(rows, flags) {
    const R = rows.length - 1, C = Math.max(...rows.map((r) => r.length));
    if (cellCount(rows) > INLINE_CELLS_MAX) return null;
    if (flags.vol && R <= VOL_AXIS_MAX && C - 1 <= VOL_AXIS_MAX && C >= 2) return 'volume';
    if (flags.big && R <= SHEET_AXIS_MAX && C <= SHEET_AXIS_MAX) return 'sheet';
    return null;
  }

  function pickForm(entry, flags = {}, extra = []) {
    for (const rule of extra) {
      const p = rule(entry, flags);
      if (p) return p;
    }
    const file = String(entry?.file || '');
    const kind = ext(file);
    if (MODEL.test(file)) return { form: 'model' };
    if (PICTURE.test(file)) return { form: 'picture' };
    const text = typeof entry?.text === 'string' ? entry.text : null;
    if (kind === 'md') {
      if (text === null) return { form: 'note' };
      const body = text.replace(/^---[\s\S]*?\n---\n/, '').replace(/^#\s+.+$/m, '');
      const t = mdTable(body);
      if (t && isTable(t.rows) && t.words >= TABLE_SHARE_MIN * words(body)) {
        const form = tableForm(t.rows, flags);
        if (form) return { form, rows: t.rows };
      }
      return { form: 'note' };
    }
    if (text === null) return null;
    const rows = kind === 'csv' ? parseDelimited(text, ',') : kind === 'tsv' ? parseDelimited(text, '\t') : kind === 'json' ? jsonRows(text) : null;
    if (!isTable(rows)) return null;
    const form = tableForm(rows, flags);
    return form ? { form, rows } : null;
  }

  const clip = (s, max) => String(s).replace(/\s+/g, ' ').trim().slice(0, max);
  // names that are addresses: unique, never empty
  function uniqueNames(raw, empty) {
    const used = new Set();
    return raw.map((h, j) => {
      const base = clip(h, TICK_MAX) || `${empty} ${j + 1}`;
      let n = base, c = 2;
      while (used.has(n)) n = `${base.slice(0, TICK_MAX - 4)} ${c++}`;
      used.add(n);
      return n;
    });
  }
  const cellOf = (raw) => {
    const t = String(raw ?? '').trim();
    if (!t) return null;
    return PLAIN_NUM.test(t) ? { v: Number(t) } : { v: t.slice(0, TEXT_MAX) };
  };
  const axis = (name, names) => ({ name, next: names.length, ticks: names.map((n, id) => ({ id, name: n, rev: 1 })) });

  // volume: the first column names the rows, the other columns the columns, one layer; sheet: rows r0.., every column by its header
  function tableOf(rows, form, { id, title }) {
    const header = rows[0], data = rows.slice(1), C = Math.max(...rows.map((r) => r.length));
    const at = new Date().toISOString();
    const t = { v: 1, id, title: clip(title || id, TITLE_MAX) || id, dims: form === 'volume' ? 3 : 2, rev: 1, axes: [], cells: {}, at };
    const put = (key, raw) => { const c = cellOf(raw); if (c) t.cells[key] = { ...c, by: 'ai', rev: 1 }; };
    if (form === 'volume') {
      const cols = uniqueNames(Array.from({ length: C - 1 }, (_, j) => header[j + 1] ?? ''), 'Col');
      const rowAxis = clip(header[0], TICK_MAX) || 'Row';
      const names = [rowAxis, rowAxis === 'Column' ? 'Columns' : 'Column', 'Layer'];
      t.axes = [axis(names[0], uniqueNames(data.map((r) => r[0] ?? ''), 'Row')), axis(names[1], cols), axis(names[2], ['all'])];
      data.forEach((r, i) => { for (let j = 1; j < C; j++) put(`${i},${j - 1},0`, r[j]); });
    } else {
      t.axes = [axis('Row', data.map((_, i) => `r${i}`)), axis('Column', uniqueNames(Array.from({ length: C }, (_, j) => header[j] ?? ''), 'Col'))];
      data.forEach((r, i) => { for (let j = 0; j < C; j++) put(`${i},${j}`, r[j]); });
    }
    return t;
  }
  const sizeOf = (t) => t.axes.map((a) => a.ticks.length);

  const api = { pickForm, tableOf, sizeOf, mdTable, parseDelimited, jsonRows, INLINE_CELLS_MAX, VOL_AXIS_MAX, SHEET_AXIS_MAX };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.MTFormPick = api;
})();
