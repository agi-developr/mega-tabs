// The words inside a card that are not plain markdown: formulas and diagrams (C67). No DOM, no React: node tests
// drive these functions directly.
//
//   extractMath(md)  -> { md, math: [{ tex, display }] }   formulas cut out of the markdown and replaced by one-character-
//                       bracketed tokens, so the markdown renderer never sees a `_` or `*` of a formula
//   fillMath(html, math, katex) -> html                    the tokens in the rendered html, replaced by KaTeX's output
//                       (or, while KaTeX has not loaded yet, by the formula's source in a <code>)
//   diagramSources(md) -> string[]                          the ```mermaid fences of a card (for "does this card need mermaid")
//
// What is a formula (the rule most markdown+math tools share, so a price is never one):
//   $$ ... $$ and \[ ... \]   display, may span lines
//   \( ... \)                 inline
//   $ ... $                   inline, one line, the opening $ is followed by a non-space and the closing $ is preceded by
//                             one and not followed by a digit ("$5 and $10" is money, "$x^2$" is a formula)
// Code is never touched: a fenced block and an `inline code` span keep their dollar signs.

const OPEN = '';
const CLOSE = '';
export const TOKEN = /(\d+)/g;

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

// [{ code: boolean, text }] : the markdown cut into code (fenced blocks, inline spans) and the rest
function segments(md) {
  const out = [];
  let plain = '';
  let fence = null; // the opening fence line's marker while inside a fenced block
  let block = '';
  const flushPlain = () => {
    if (!plain) return;
    // inline code spans: a run of backticks, then the same run to close
    let last = 0;
    for (const m of plain.matchAll(/(`+)([\s\S]*?[^`])\1(?!`)/g)) {
      if (m.index > last) out.push({ code: false, text: plain.slice(last, m.index) });
      out.push({ code: true, text: m[0] });
      last = m.index + m[0].length;
    }
    if (last < plain.length) out.push({ code: false, text: plain.slice(last) });
    plain = '';
  };
  for (const line of md.split(/(?<=\n)/)) {
    if (fence) {
      block += line;
      const close = FENCE.exec(line);
      if (close && close[1][0] === fence[0] && close[1].length >= fence.length && line.trim() === close[1]) {
        out.push({ code: true, text: block });
        fence = null;
        block = '';
      }
      continue;
    }
    const open = FENCE.exec(line);
    if (open) {
      flushPlain();
      fence = open[1];
      block = line;
    } else plain += line;
  }
  if (fence) out.push({ code: true, text: block }); // an unclosed fence runs to the end
  flushPlain();
  return out;
}

export function extractMath(md) {
  const text = String(md ?? '');
  if (!/[$\\]/.test(text)) return { md: text, math: [] };
  const math = [];
  const keep = (tex, display) => {
    math.push({ tex: tex.trim(), display });
    return `${OPEN}${math.length - 1}${CLOSE}`;
  };
  const DISPLAY = [/(?<!\\)\$\$([\s\S]+?)(?<!\\)\$\$/g, /\\\[([\s\S]+?)\\\]/g];
  const INLINE = [/\\\(([\s\S]+?)\\\)/g, /(?<![\\$])\$(?![\s$])((?:[^$\\\n]|\\.)+?)(?<![\s\\])\$(?![\d$])/g];
  const out = segments(text)
    .map((s) => {
      if (s.code) return s.text;
      let t = s.text;
      for (const re of DISPLAY) t = t.replace(re, (_, tex) => (tex.trim() ? keep(tex, true) : _));
      for (const re of INLINE) t = t.replace(re, (_, tex) => (tex.trim() ? keep(tex, false) : _));
      return t;
    })
    .join('');
  return { md: out, math };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function fillMath(html, math, katex) {
  if (!math.length) return html;
  return html.replace(TOKEN, (_, i) => {
    const m = math[Number(i)];
    if (!m) return '';
    if (katex) return katex.render(m.tex, m.display);
    return m.display ? `<div class="cv-tex"><code>${esc(m.tex)}</code></div>` : `<code class="cv-tex">${esc(m.tex)}</code>`;
  });
}

// The ```mermaid fences of a card, in order
export function diagramSources(md) {
  const out = [];
  const lines = String(md ?? '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const open = /^ {0,3}(`{3,}|~{3,})\s*mermaid\b/i.exec(lines[i]);
    if (!open) continue;
    const body = [];
    let j = i + 1;
    for (; j < lines.length; j++) {
      const close = FENCE.exec(lines[j]);
      if (close && close[1][0] === open[1][0] && close[1].length >= open[1].length && lines[j].trim() === close[1]) break;
      body.push(lines[j]);
    }
    out.push(body.join('\n'));
    i = j;
  }
  return out;
}
