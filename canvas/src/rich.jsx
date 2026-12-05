// A text card in reading view (C67): markdown rendered by the Board (sanitized there), formulas by KaTeX, diagrams by mermaid.
// KaTeX and mermaid are separate bundles (vendor/katex.js, vendor/mermaid.js) that the page loads the first time a card
// needs one, so a canvas of plain notes never loads either. Until KaTeX is there a formula shows its source; until mermaid
// is there (and if it cannot draw) a diagram shows its source as a code block.

import { useEffect, useMemo, useRef, useState } from 'react';
import { extractMath, fillMath } from './rich.mjs';

const DARK = '(prefers-color-scheme: dark)';
function useScheme() {
  const [dark, setDark] = useState(() => globalThis.matchMedia?.(DARK).matches ?? false);
  useEffect(() => {
    const m = globalThis.matchMedia?.(DARK);
    if (!m) return undefined;
    const on = (e) => setDark(e.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return dark ? 'dark' : 'light';
}

// The Board's palette as the colors a diagram is drawn in (read from the page, so the diagram is always in the page's light or dark)
function paletteOf(node) {
  const cs = getComputedStyle(node);
  const v = (name, fallback) => cs.getPropertyValue(name).trim() || fallback;
  return { fg: v('--fg', '#2b2b2b'), bg: v('--bg', '#f7f7f5'), dim: v('--dim', '#62625e'), line: v('--line', '#e6e6e2'), hover: v('--hover', '#ececea'), card: v('--active-bg', '#ffffff'), font: cs.fontFamily };
}

const drawn = new Map(); // "palette|source" -> svg: a diagram is drawn once per look, however often the card renders

async function drawDiagrams(root, host, isDead) {
  const targets = [...root.querySelectorAll('pre > code.language-mermaid, .cv-diagram[data-src]')];
  if (!targets.length || !host.rich?.mermaid) return;
  const palette = paletteOf(root);
  let M;
  try {
    M = await host.rich.mermaid();
  } catch (e) {
    for (const t of targets) note(t, host, e);
    return;
  }
  for (const t of targets) {
    if (isDead()) return;
    const isCode = t.tagName === 'CODE';
    const src = isCode ? t.textContent : t.dataset.src;
    const key = `${palette.fg}${palette.bg}${palette.card}|${src}`;
    try {
      let svg = drawn.get(key);
      if (!svg) {
        svg = await M.render(src, palette);
        drawn.set(key, svg);
      }
      if (isDead() || !root.contains(t)) continue;
      const box = document.createElement('div');
      box.className = 'cv-diagram';
      box.dataset.src = src;
      box.setAttribute('role', 'img');
      box.setAttribute('aria-label', src.split('\n')[0].slice(0, 80));
      box.innerHTML = svg; // mermaid's own output (securityLevel strict), never the card's text
      (isCode ? t.parentElement : t).replaceWith(box);
    } catch (e) {
      if (!isDead() && root.contains(t) && isCode) note(t, host, e);
    }
  }
}

// The diagram could not be drawn: its source stays as a code block, with one dim line saying why
function note(code, host, e) {
  const pre = code.parentElement;
  if (!pre || pre.nextElementSibling?.classList.contains('cv-diagram-note')) return;
  const p = document.createElement('div');
  p.className = 'cv-diagram-note';
  p.textContent = host.t('cvDiagramFailed', String(e?.message || e).split('\n')[0].slice(0, 120));
  pre.after(p);
}

export function Rendered({ host, text, onClick }) {
  const box = useRef(null);
  const scheme = useScheme();
  const hostRef = useRef(host); // the card's host value changes whenever the Board's file list does; the card's picture must not
  hostRef.current = host;
  const split = useMemo(() => extractMath(text ?? ''), [text]);
  const [katex, setKatex] = useState(() => host.rich?.katexNow?.() ?? null);
  useEffect(() => {
    if (!split.math.length || katex || !hostRef.current.rich?.katex) return undefined;
    let dead = false;
    hostRef.current.rich.katex().then((k) => !dead && setKatex(k)).catch(() => {}); // a formula that cannot be drawn stays as its source
    return () => {
      dead = true;
    };
  }, [split, katex]);
  const html = useMemo(() => fillMath(hostRef.current.render(split.md), split.math, katex), [split, katex]);
  // The same object while the html is the same: React 19 writes innerHTML again for a new { __html } object, which would
  // wipe the diagram that was drawn into the card
  const inner = useMemo(() => ({ __html: html }), [html]);
  useEffect(() => {
    let dead = false;
    drawDiagrams(box.current, hostRef.current, () => dead).catch(() => {});
    return () => {
      dead = true;
    };
  }, [html, scheme]);
  return <div className="md cv-md nowheel" ref={box} onClick={onClick} dangerouslySetInnerHTML={inner} />;
}
