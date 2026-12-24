// The reader's strip: above a note, its open to-dos (every unticked "- [ ]" line)
// and the items under a heading named Questions, so the one next thing is on top. A tick in the strip writes that same
// line of the file and nothing else. Pure: no chrome.* and no DOM here, so node tests load it; board.js draws it.
//
// The switch is storage.local megaReader = { strip: true }, off by default. With it off the reader draws what it drew before.

const ReaderStrip = (() => {
  const isOn = (v) => !!v && typeof v === 'object' && v.strip === true;

  // A list line: indent, a bullet ("-", "*", "+") or a number ("1." "1)"), then the rest
  const LIST = /^(\s*)(?:[-*+]|\d{1,9}[.)])\s+(.*)$/;
  // A task box at the start of what follows the bullet: "[ ]" open, "[x]"/"[X]" ticked
  const BOX = /^\[([ xX])\](?:\s+|$)(.*)$/;
  const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
  const FENCE = /^ {0,3}(`{3,}|~{3,})/;
  const INDENTED = /^(?: {4}|\t)/;   // an indented code line (4 spaces or a tab), when it is not inside a list
  // MEGATAB.md's machine block (board.js FRONT): its lines are never strip items
  const FRONT = /^﻿?---[ \t]*\n[\s\S]*?\n---[ \t]*(?:\n|$)/;
  const isQuestions = (title) => /^questions\??:?$/i.test(title.replace(/[*_`]/g, '').trim());

  // The strip's items, in file order: { line, kind: 'todo' | 'question', text, box }. line is the 0-based line of the
  // text split on "\n" (the editor's form, board.js toEditor). box: the item has an open task box a tick can close.
  // A ticked line is never an item; lines inside a fenced code block are never items.
  // front: skip a leading front matter block (MEGATAB.md, whose machine lines the reader does not show either).
  function items(text, { front = false } = {}) {
    if (typeof text !== 'string') return [];
    const lines = text.split('\n');
    let from = 0;
    if (front) {
      const m = FRONT.exec(text);
      if (m) from = m[0].split('\n').length - (m[0].endsWith('\n') ? 1 : 0);
    }
    const out = [];
    let fence = '';        // the fence that opened a code block ('' outside one)
    let qLevel = 0;        // the level of the Questions heading the line sits under (0: none)
    let inList = false;    // the lines are inside a list: an indented line there is a nested item or its text, never code
    for (let i = from; i < lines.length; i++) {
      const line = lines[i].replace(/\r$/, '');
      const blank = !line.trim();
      const f = FENCE.exec(line);
      if (fence) {
        if (f && f[1][0] === fence[0] && f[1].length >= fence.length && line.trim() === f[1]) fence = '';
        continue;
      }
      if (blank) continue;
      // indented outside a list: code (after a blank line or a heading) or the text of the paragraph above (no blank line); never an item
      if (INDENTED.test(line) && !inList) continue;
      if (f) { fence = f[1]; inList = false; continue; }
      const h = HEADING.exec(line);
      if (h) {
        inList = false;
        const level = h[1].length;
        if (qLevel && level <= qLevel) qLevel = 0;
        if (isQuestions(h[2])) qLevel = level;
        continue;
      }
      const li = LIST.exec(line);
      if (!li) {
        if (!INDENTED.test(line) && !/^\s/.test(line)) inList = false;   // a paragraph at the margin ends the list
        continue;
      }
      inList = true;
      const b = BOX.exec(li[2]);
      if (b && b[1] !== ' ') continue;                     // ticked: done, not on the strip
      const body = (b ? b[2] : li[2]).trim();
      if (b && body) out.push({ line: i, kind: qLevel ? 'question' : 'todo', text: body, box: true });
      else if (qLevel && body) out.push({ line: i, kind: 'question', text: body, box: false });
    }
    return out;
  }

  // The text with line `line` ticked ("[ ]" -> "[x]"), every other byte as it was. null when that line is not an open task
  // box any more (the file changed under the strip): nothing is written then.
  function tick(text, line) {
    if (typeof text !== 'string' || !Number.isInteger(line) || line < 0) return null;
    const lines = text.split('\n');
    if (line >= lines.length) return null;
    const m = /^(\s*(?:[-*+]|\d{1,9}[.)])\s+\[) (\].*)$/s.exec(lines[line]);
    if (!m) return null;
    lines[line] = m[1] + 'x' + m[2];
    return lines.join('\n');
  }

  // The "##" sections' fold state is kept per note as { [key]: open }. A key is the heading's text; a second section with
  // the same heading is heading#2, and so on.
  function sectionKeys(headings) {
    const seen = new Map();
    return headings.map((h) => {
      const n = (seen.get(h) || 0) + 1;
      seen.set(h, n);
      return n === 1 ? h : `${h}#${n}`;
    });
  }
  // open[i] for the i-th section: what was kept for it, else closed (every section starts closed, so an open to-do is shown
  // once, in the strip)
  function foldsOf(headings, kept) {
    const k = kept && typeof kept === 'object' ? kept : {};
    return sectionKeys(headings).map((key) => (typeof k[key] === 'boolean' ? k[key] : false));
  }

  // The kept folds with one more of the user's choices: the note moves to the newest place, and only the newest MAX_NOTES notes
  // are kept, so megaReaderFolds never grows without end. all: what storage holds (anything else is read as nothing).
  const MAX_NOTES = 200;
  function keepFold(all, noteKey, secKey, open, max = MAX_NOTES) {
    const kept = all && typeof all === 'object' && !Array.isArray(all) ? all : {};
    const prev = kept[noteKey] && typeof kept[noteKey] === 'object' ? kept[noteKey] : {};
    const rest = Object.entries(kept).filter(([k]) => k !== noteKey);
    const next = [...rest, [noteKey, { ...prev, [secKey]: open }]];
    return Object.fromEntries(next.slice(Math.max(0, next.length - max)));
  }

  return { isOn, items, tick, sectionKeys, foldsOf, keepFold, MAX_NOTES };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = ReaderStrip;
