'use strict';
// First-run tour: the first time the panel opens in a profile, three short steps point at a space, a mega tab and
// the Board. Skip, Done or Esc ends it, and a flag in chrome.storage.local means it never shows again. A returning user
// (one who has already switched a mega tab, megaIntroSeen) never sees it, and a switch during the tour ends it: the tour
// never stands between the user and the work.
/* global tr, chrome */
const Tour = (() => {
  const KEY = 'megaTourSeen';
  let card = null;
  let ring = null;
  let steps = [];
  let at = 0;
  let raf = 0;
  let gone = null;

  const make = (tag, attrs, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v);
    }
    n.append(...kids);
    return n;
  };

  // the ring follows its target, which the panel's redraws replace: look it up again every frame
  function follow() {
    raf = requestAnimationFrame(follow);
    if (!card) return;
    const target = document.querySelector(steps[at]?.sel);
    if (!target) { ring.hidden = true; card.style.top = '8px'; return; }
    const r = target.getBoundingClientRect();
    Object.assign(ring.style, { left: `${r.left - 3}px`, top: `${r.top - 3}px`, width: `${r.width + 6}px`, height: `${r.height + 6}px` });
    ring.hidden = false;
    const below = r.bottom + 10;
    const h = card.offsetHeight;
    card.style.top = `${below + h < innerHeight ? below : Math.max(8, r.top - h - 10)}px`;
  }

  function show() {
    const last = at === steps.length - 1;
    card.replaceChildren(
      make('p', { class: 'tour-text' }, steps[at].text),
      make('div', { class: 'tour-row' },
        make('span', { class: 'tour-count dim' }, `${at + 1} / ${steps.length}`),
        make('button', { class: 'quiet tour-skip', type: 'button', onclick: () => end() }, tr('tourSkip')),
        make('button', { class: 'tour-next', type: 'button', onclick: () => { if (last) end(); else { at++; show(); } } }, tr(last ? 'tourDone' : 'tourNext'))));
    card.dataset.step = String(at + 1);
    card.querySelector('.tour-next').focus({ preventScroll: true });
  }

  function onKey(e) {
    if (e.key !== 'Escape' || !card) return;
    e.stopPropagation();
    end();
  }

  function end() {
    if (!card) return;
    cancelAnimationFrame(raf);
    card.remove(); ring.remove();
    card = ring = null;
    document.removeEventListener('keydown', onKey, true);
    if (gone) chrome.storage.onChanged.removeListener(gone);
    gone = null;
    return chrome.storage.local.set({ [KEY]: true });
  }

  async function maybeStart(list) {
    const kept = await chrome.storage.local.get([KEY, 'megaIntroSeen']);
    if (kept[KEY] || kept.megaIntroSeen || card) return false;
    steps = list; at = 0;
    ring = make('div', { class: 'tour-ring', 'aria-hidden': 'true' });
    card = make('div', { class: 'tour-card', role: 'dialog', 'aria-label': tr('tourLabel') });
    document.body.append(ring, card);
    document.addEventListener('keydown', onKey, true);
    // the first switch is the lesson the tour teaches: once the user has switched, it ends and counts as seen
    gone = (ch, area) => { if (area === 'local' && ch.megaIntroSeen?.newValue) end(); };
    chrome.storage.onChanged.addListener(gone);
    show();
    follow();
    return true;
  }

  return { maybeStart, end, get open() { return !!card; } };
})();
