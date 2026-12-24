// Mega tabs: Edge rail, the part that runs in a web page. Registered by edge.js only while the setting is on.
//
// A rail of mood-colored squares, one per space, sits at the chosen screen edge over the page. Pointing at it
// widens it to show the names; leaving closes it again. A click on a square shows that space's last used mega
// tab; a space with none lists its mega tabs to choose from, and nothing is ever opened by itself. The first
// square goes back to the previous mega tab; the last one opens the side panel.
//
// Size S, M or L keeps the rail at the edge. Size "hidden" keeps it away until the pointer reaches
// the 16 px strip at the edge (drawn at once, from the last view it knew; the worker's answer follows); it slides out when the pointer has been away for 400 ms or on Esc.
//
// Size "drawer" comes and goes the same way, but what comes out is the whole panel: sidepanel.html in a frame, over
// the page, full height, clickable in place (its own drawer mode draws Keep open and Settings at one fixed spot). The
// frame is made when it comes out and removed when it leaves, so nothing of it runs at rest. A frame swallows the
// pointer and the keys, so it says "esc", "in" and "out" (the pointer came to it, left it) and "done" (a choice was made)
// by postMessage.
//
// Size "drawer" with the zoom panel on (panel-zoom.json; the worker puts edgeSquares in storage.local, edge.js) comes out as
// squares: only a narrow column, one lettered square per space. A click on one opens the same panel in the same kind of
// frame beside the column, at that space; another square moves that frame to its space (it is never made again while out);
// a double click shows the space's last used mega tab. That frame also says "ready" (it is answered { megaSpace }, the
// square clicked), "hold" (something is typed in it: it does not leave on its own) and "free" (nothing is any more). Which
// space it shows comes back as { megaEdge: 'space' } through chrome.tabs, never by postMessage: the page can read those.
//
// It reads nothing from the page and sends nothing anywhere but to the extension (a runtime port named "mega",
// asking only `edgeRail`, `edgeGo`, `edgeBack`, `show` and `openPanel`). It lives in a closed shadow root, so the
// page cannot see it or style it. Never in fullscreen, never in print.
(() => {
  // Our own pages (a note, a room) hold the drawer in the top frame only: the Board is also embedded (sidepanel.js), and that frame must not grow a second one
  if (window.origin.startsWith('chrome-extension:') && window !== window.top) return;
  if (window.__megatabsEdge) return;   // the isolated world of this script, not the page's
  window.__megatabsEdge = true;

  const KEY = 'megaEdge';
  const STRIP = 16;     // px of hot edge (size hidden): a corner is hit without aiming
  const AWAY = 400;     // ms away before it leaves (size hidden)
  const SLIDE = 200;    // ms of the slide away
  const SQUARES_KEY = 'edgeSquares';
  const VIEW_KEY = 'edgeView';   // the last rail view (space names and colours only), so a first draw already has its squares
  const GUARD = 150;    // ms after a draw or a redraw in which a click does nothing: a rail that appears or grows under the pointer is never hit by accident
  let guardUntil = 0;
  let shownAt = 0;
  const REFRESH_KEYS = ['spaceStyle', 'lastMega', 'workspaces'];   // what the rail draws from, in storage.local

  let side = 'left';
  let size = 'm';       // s, m, l, hidden, drawer
  let frame = null;     // the panel's frame (size drawer)
  let squares = false;  // size drawer comes out as the column of squares (the zoom panel is on)
  let pane = null;      // squares: the space the frame shows, as far as known
  let paneOrigin = '';  // squares: the frame listens, at this origin
  let held = false;     // squares: something is typed in the frame
  let away = false;     // squares: the page last saw the pointer outside what is out (a frame whose row was redrawn under the pointer may not say "out")
  let active = false;
  let host = null;
  let shadow = null;
  let wrap = null;
  let viewKey = '';
  let flyFor = null;    // the space whose mega tabs are listed to choose from
  let flyList = [];
  let hideTimer = 0;
  let leaveTimer = 0;
  let closing = false;
  let refreshTimer = 0;
  let seq = 0;          // a late answer for a rail that is gone is dropped
  let pinned = false;   // this window keeps the drawer out until Esc (the worker holds it: storage.session drawerPinned)

  // Mega Tabs was reloaded or updated under this page: Chrome takes the runtime id away, and the new load puts its own script here (edge.js)
  const hadId = chrome.runtime?.id;
  const gone = () => !!hadId && !chrome.runtime?.id;

  const drawer = () => size === 'drawer';
  const squared = () => drawer() && squares;
  const framed = () => drawer() && !squares;   // the frame alone, made as it comes out
  const sized = () => size !== 'hidden' && !drawer();   // at the edge all the time; else it comes out of the edge
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  // One request, one answer, over the port the extension owns
  function ask(type, args = {}) {
    return new Promise((resolve, reject) => {
      let port;
      try {
        port = chrome.runtime.connect({ name: 'mega' });
      } catch (e) {
        return reject(e);   // the extension was reloaded: this script is orphaned
      }
      let done = false;
      port.onMessage.addListener((m) => {
        done = true;
        port.disconnect();
        if (m?.ok) resolve(m.result);
        else reject(new Error(m?.error || 'No answer'));
      });
      port.onDisconnect.addListener(() => { if (!done) reject(new Error('No answer')); });
      port.postMessage({ id: 1, type, ...args });
    });
  }

  // The panel's palette (extension/sidepanel.css: --bg, --fg, --h-blue and the rest), light and dark. A test keeps
  // the two copies equal.
  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .wrap {
      --bg: #f7f7f5; --fg: #2b2b2b; --dim: #8a8a86; --line: #e6e6e2; --hover: #ececea;
      --accent: #3b82f6; --shadow: rgba(0, 0, 0, .14);
      --h-blue: #4a73c4; --h-green: #3a7d5c; --h-amber: #a3650c; --h-rose: #b84a61; --h-violet: #7a5bbd; --h-none: #6b6b67;
      --tx: 0px;
      position: fixed; top: 50%; display: flex; align-items: flex-start; gap: 6px;
      transform: translate(var(--tx), -50%); transition: transform ${SLIDE}ms ease;
      font: 13px/1.3 -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif; letter-spacing: 0; text-align: start;
      color: var(--fg); color-scheme: light dark;
    }
    .wrap.left { left: 8px; }
    .wrap.right { right: 8px; flex-direction: row-reverse; }
    @media (prefers-color-scheme: dark) {
      .wrap {
        --bg: #1c1c1e; --fg: #e8e8e6; --dim: #7d7d7a; --line: #2c2c2e; --hover: #262628; --shadow: rgba(0, 0, 0, .5);
        --h-blue: #7ea2ec; --h-green: #6fbf96; --h-amber: #e0ab52; --h-rose: #e48aa0; --h-violet: #a68ae0; --h-none: #9a9a96;
      }
    }
    .wrap.in { animation: slide-in ${SLIDE}ms ease-out; }
    @keyframes slide-in { from { transform: translate(var(--from), -50%); } to { transform: translate(0, -50%); } }
    .wrap.left { --from: -140%; }
    .wrap.right { --from: 140%; }
    .wrap.out.left { --tx: -140%; }
    .wrap.out.right { --tx: 140%; }
    .wrap.s { --sq: 12px; --btn: 24px; }
    .wrap.m { --sq: 16px; --btn: 28px; }
    .wrap.l { --sq: 24px; --btn: 38px; }
    .wrap.hidden { --sq: 16px; --btn: 28px; }
    .panel {
      display: flex; flex-direction: column; gap: 2px; padding: 4px; max-height: 90vh; overflow: hidden;
      border: 1px solid var(--line); border-radius: 10px; background: var(--bg); box-shadow: 0 4px 18px var(--shadow);
    }
    button {
      display: flex; align-items: center; min-width: var(--btn); height: var(--btn); margin: 0;
      padding: 0 calc((var(--btn) - var(--sq)) / 2); border: 0; border-radius: 7px; background: transparent;
      color: inherit; font: inherit; text-align: start; cursor: pointer; white-space: nowrap;
    }
    button:hover:not(:disabled) { background: var(--hover); }
    button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
    button:disabled { cursor: default; opacity: .4; }
    .sq {
      flex: none; width: var(--sq); height: var(--sq); border-radius: 4px;
      background: var(--c, var(--h-none)); color: var(--dim); display: flex; align-items: center; justify-content: center;
    }
    .sq svg { width: 100%; height: 100%; display: block; }
    .back .sq, .open .sq, .mine .sq { background: transparent; }
    [dir="rtl"] .back svg { transform: scaleX(-1); }
    .space[data-hue="blue"] { --c: var(--h-blue); }
    .space[data-hue="green"] { --c: var(--h-green); }
    .space[data-hue="amber"] { --c: var(--h-amber); }
    .space[data-hue="rose"] { --c: var(--h-rose); }
    .space[data-hue="violet"] { --c: var(--h-violet); }
    .space.current .sq { box-shadow: 0 0 0 2px var(--bg), 0 0 0 3.5px var(--fg); }
    .space.current .lab { font-weight: 600; }
    /* The names: closed to nothing while the rail rests, open while it is pointed at, focused, or shown from the edge */
    .lab {
      display: block; max-width: 0; padding: 0; opacity: 0; overflow: hidden; text-overflow: ellipsis;
      transition: max-width .16s ease .15s, padding .16s ease .15s, opacity .16s ease .15s;
    }
    .panel:hover .lab, .panel:focus-within .lab, .wrap.hidden .lab {
      max-width: 180px; padding: 0 8px 0 10px; opacity: 1; transition-delay: 0s;
    }
    .rule { height: 1px; margin: 3px 4px; background: var(--line); }
    .fly {
      display: flex; flex-direction: column; gap: 1px; min-width: 150px; max-width: 220px; max-height: 70vh; overflow-y: auto; padding: 4px;
      border: 1px solid var(--line); border-radius: 10px; background: var(--bg); box-shadow: 0 4px 18px var(--shadow);
    }
    .fly button { padding: 0 10px; height: 30px; }
    .fly .name { overflow: hidden; text-overflow: ellipsis; }
    .empty { margin: 6px 10px; color: var(--dim); font-size: 12px; line-height: 1.5; }
    .wrap.drawer {
      top: 0; left: 0; width: min(380px, 92vw); height: 100vh; display: block; transform: translateX(var(--tx));
      border-inline-end: 1px solid var(--line); background: var(--bg); box-shadow: 4px 0 24px var(--shadow);
    }
    .wrap.drawer.right { left: auto; right: 0; border-inline-end: 0; border-inline-start: 1px solid var(--line); box-shadow: -4px 0 24px var(--shadow); }
    .wrap.drawer.in { animation: drawer-in ${SLIDE}ms ease-out; }
    @keyframes drawer-in { from { transform: translateX(var(--from)); } to { transform: translateX(0); } }
    .wrap.drawer.left { --from: -105%; }
    .wrap.drawer.right { --from: 105%; }
    .wrap.drawer.out.left { --tx: -105%; }
    .wrap.drawer.out.right { --tx: 105%; }
    .wrap.drawer iframe { display: block; width: 100%; height: 100%; border: 0; background: var(--bg); color-scheme: light dark; }
    /* The squares: the box itself takes no pointer, so the page stays clickable all around the column */
    .wrap.squares { inset: 0; transform: none; animation: none; pointer-events: none; --w: 45px; }
    .col {
      position: absolute; top: 50%; width: var(--w); max-height: 90vh; padding: 4px 0; display: flex; flex-direction: column;   /* no gaps: every point of it is a square */
      overflow: hidden auto; overscroll-behavior: contain; scrollbar-width: none; pointer-events: auto; transform: translate(var(--tx), -50%);
      transition: transform ${SLIDE}ms ease; border: 1px solid var(--line); background: var(--bg); box-shadow: 0 4px 18px var(--shadow);
    }
    .squares.left .col { left: 0; border-left: 0; border-radius: 0 10px 10px 0; }
    .squares.right .col { right: 0; border-right: 0; border-radius: 10px 0 0 10px; }
    .squares.in .col { animation: slide-in ${SLIDE}ms ease-out; }
    .col button { flex: none; width: 44px; height: 36px; padding: 0; justify-content: center; border-radius: 0; }
    .col button:focus-visible { outline-offset: -2px; }
    .col svg { width: 18px; height: 18px; display: block; }
    .col .rule { flex: none; margin: 3px 8px; }
    [dir="rtl"] .col .back svg { transform: scaleX(-1); }
    .let {
      display: flex; align-items: center; justify-content: center; width: 26px; height: 26px; border-radius: 6px;
      background: var(--c, var(--h-none)); color: #fff; font-size: 14px; font-weight: 600; line-height: 1;
    }
    .col .here .let { box-shadow: 0 0 0 2px var(--bg), 0 0 0 4px var(--fg); }
    @media (prefers-color-scheme: dark) { .let { color: #1c1c1e; } }
    .pane {
      position: absolute; top: 0; width: min(380px, calc(92vw - var(--w))); height: 100vh; pointer-events: auto;
      transition: opacity ${SLIDE}ms ease; background: var(--bg); box-shadow: 0 0 24px var(--shadow);
    }
    .squares.left .pane { left: var(--w); }
    .squares.right .pane { right: var(--w); }
    .squares.out .pane { opacity: 0; }
    .pane iframe { display: block; width: 100%; height: 100%; border: 0; background: var(--bg); color-scheme: light dark; }
    .tip {
      position: absolute; z-index: 1; width: max-content; max-width: min(260px, calc(92vw - var(--w))); padding: 5px 10px; transform: translateY(-50%);
      border: 1px solid var(--line); border-radius: 7px; background: var(--bg); box-shadow: 0 2px 10px var(--shadow); overflow-wrap: anywhere;
    }
    .tip:empty { display: none; }
    .squares.left .tip { left: calc(var(--w) + 6px); }
    .squares.right .tip { right: calc(var(--w) + 6px); }
    @media (prefers-reduced-motion: reduce) {
      .col, .pane { transition: none !important; animation: none !important; }
      .wrap, .lab { transition: none !important; animation: none !important; }
    }
    @media print { .wrap { display: none; } }
  `;

  const node = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v);
    }
    n.append(...kids.filter((x) => x != null));
    return n;
  };

  const SVG = 'http://www.w3.org/2000/svg';
  function glyph(paths) {
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.6');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    for (const d of paths) {
      const p = document.createElementNS(SVG, 'path');
      p.setAttribute('d', d);
      svg.append(p);
    }
    return svg;
  }

  const spaceName = (name) => (name === 'General' ? chrome.i18n.getMessage('generalSpace') : name); // i18n-ok: the key edge.js sends for a mega tab that belongs to no space, not shown text

  // One square and its name. The name is always the button's accessible name; the visible one only opens with the rail.
  function item(cls, name, glyphOrNone, onclick, extra = {}) {
    return node('button', { class: 'item ' + cls, type: 'button', 'aria-label': name, ...extra, onclick: (e) => { if (Date.now() >= guardUntil) onclick(e); } },
      node('span', { class: 'sq', 'aria-hidden': 'true' }, glyphOrNone),
      node('span', { class: 'lab', 'aria-hidden': 'true' }, name));
  }

  // Today's side panel page in a frame of its own (drawer=1 tells it to draw Keep open and Settings)
  function buildFrame() {
    // getURL gives a per-session address here (manifest use_dynamic_url). On our own pages it is another origin than the page's, and a
    // room refuses it as one (bubble-boot.js setAttribute guard: the frame stayed about:blank); there the page's own origin is used
    const src = window.origin.startsWith('chrome-extension:') ? window.origin + '/sidepanel.html?drawer=1' : chrome.runtime.getURL('sidepanel.html?drawer=1');
    frame = node('iframe', { src, title: chrome.i18n.getMessage('appName') });
    return frame;
  }
  // The whole panel
  const buildDrawer = () => node('div', { class: `wrap drawer ${side}` }, buildFrame());

  // ---- the squares

  const letter = (name) => (Array.from(String(name).trim())[0] || '').toLocaleUpperCase();

  function square(cls, name, kid, onclick, extra = {}) {
    return node('button', { class: cls, type: 'button', 'aria-label': name, 'data-key': cls, ...extra, onclick: (e) => { if (Date.now() >= guardUntil) onclick(e); } }, kid);
  }

  function buildColumn(view) {
    const t = (k) => chrome.i18n.getMessage(k);
    const act = (type) => () => { ask(type).catch(() => {}); done(); };   // sent inside the click: Chrome opens a side panel only for a user gesture
    const col = node('nav', { class: 'col', 'aria-label': t('appName') },
      square('mine', t('myTabs'), glyph(['M2.5 6.5h11v6.5h-11z', 'M2.5 6.5V4h4.5l1 2.5']), act('edgeMine')),
      square('back', t('edgeBack'), glyph(['M10 3 5 8l5 5']), act('edgeBack'), view.back ? {} : { disabled: 'true' }),
      node('div', { class: 'rule', role: 'separator' }),
      ...view.spaces.map((s) => square('space', spaceName(s.name), node('span', { class: 'let', 'aria-hidden': 'true' }, letter(spaceName(s.name))), (e) => {
        // The second click of a double click, and only when the first one opened this space (a click the guard dropped does not count)
        if (e.detail === 2 && frame && pane === s.name) goLast(s.name);
        else if (e.detail < 3) openPane(s.name);
      }, { 'data-hue': s.hue, 'data-space': s.name, 'data-key': 'space:' + s.name })),
      node('div', { class: 'rule', role: 'separator' }),
      square('open', t('edgeOpenPanel'), glyph(['M2.5 3.5h11v9h-11z', 'M10 3.5v9']), act('openPanel')));
    col.addEventListener('mouseover', (e) => tip(e.target.closest('button')));
    col.addEventListener('mouseleave', () => tip(null));
    col.addEventListener('focusin', (e) => { if (e.target.matches(':focus-visible')) tip(e.target); });
    col.addEventListener('focusout', () => tip(null));
    col.addEventListener('scroll', () => tip(null), { passive: true });
    return col;
  }

  // The full name, beside its square: in a box of its own, so the column neither widens nor cuts it
  function tip(button) {
    const box = wrap?.querySelector('.tip');
    if (!box) return;
    box.textContent = button ? button.getAttribute('aria-label') : '';
    if (!button) return;
    const r = button.getBoundingClientRect();
    box.style.top = r.top + r.height / 2 + 'px';
  }

  // One square is marked: the space the frame shows, or with no frame the one this window shows
  function mark() {
    for (const n of wrap.querySelectorAll('.space')) {
      const name = n.dataset.space;
      const here = frame ? name === pane : !!paint.view.spaces.find((s) => s.name === name)?.current;
      n.classList.toggle('here', here);
      n.setAttribute('aria-expanded', String(!!frame && here));
      if (here) n.setAttribute('aria-current', 'true');
      else n.removeAttribute('aria-current');
    }
  }

  // Only the column is drawn again: a frame that is moved or put back in the page loads anew
  function paintSquares(view) {
    const col = buildColumn(view);
    if (!wrap) {
      wrap = node('div', { class: `wrap squares ${side}` }, col, node('div', { class: 'tip', 'aria-hidden': 'true' }));
      shadow.replaceChildren(node('style', {}, CSS), wrap);
      mark();
      const here = col.querySelector('.here');
      if (here) col.scrollTop = here.offsetTop - col.clientHeight / 2;
      return;
    }
    const old = wrap.querySelector('.col');
    const top = old.scrollTop;
    const focus = shadow.activeElement?.dataset.key;
    tip(null);
    old.replaceWith(col);
    col.scrollTop = top;
    mark();
    if (focus) [...col.querySelectorAll('button')].find((n) => n.dataset.key === focus)?.focus({ preventScroll: true });
  }

  // name null: the panel picks its place itself (kept open, on a page that just loaded)
  function openPane(name) {
    pane = name;
    if (!frame) wrap.append(node('div', { class: 'pane' }, buildFrame()));
    else if (paneOrigin) sayPane();   // still loading: it asks when it is ready
    mark();
  }
  const sayPane = () => frame.contentWindow.postMessage({ megaSpace: pane }, paneOrigin);

  async function goLast(space) {
    const r = await ask('edgeGo', { space }).catch(() => null);
    if (r?.wsId) done();   // a space that is gone meanwhile: the panel stays, and says what there is
  }

  function build(view) {
    const t = (k) => chrome.i18n.getMessage(k);
    const rail = node('nav', { class: 'panel ' + side, 'aria-label': t('appName') });
    // The first square: the user's everyday tabs ("My tabs"), one click
    rail.append(item('mine', t('myTabs'), glyph(['M2.5 6.5h11v6.5h-11z', 'M2.5 6.5V4h4.5l1 2.5']), () => {
      ask('edgeMine').catch(() => {});
      done();
    }));
    rail.append(item('back', t('edgeBack'), glyph(['M10 3 5 8l5 5']), () => {
      ask('edgeBack').catch(() => {});
      done();
    }, view.back ? {} : { disabled: 'true' }));
    rail.append(node('div', { class: 'rule', role: 'separator' }));
    for (const s of view.spaces) {
      rail.append(item('space' + (s.current ? ' current' : ''), spaceName(s.name), null, () => goSpace(s.name), {
        'data-hue': s.hue, 'data-space': s.name, 'aria-current': s.current ? 'true' : null,
      }));
    }
    rail.append(node('div', { class: 'rule', role: 'separator' }));
    // The request leaves inside the click: Chrome opens a side panel only for a user gesture
    rail.append(item('open', t('edgeOpenPanel'), glyph(['M2.5 3.5h11v9h-11z', 'M10 3.5v9']), () => {
      ask('openPanel').catch(() => {});
      done();
    }));
    const box = node('div', { class: `wrap ${side} ${size}` }, rail);
    if (flyFor !== null) box.append(fly(rail));
    return box;
  }

  // The mega tabs of a space that has no last used one, to choose from. Nothing is opened until one is chosen.
  function fly(rail) {
    const name = flyFor;
    const box = node('div', { class: 'fly', role: 'group', 'aria-label': spaceName(name) });
    if (!flyList.length) box.append(node('p', { class: 'empty' }, chrome.i18n.getMessage('noMegas')));
    for (const m of flyList) {
      box.append(node('button', {
        type: 'button', 'data-mega': m.id,
        onclick: () => {
          if (Date.now() < guardUntil) return;
          ask('show', { wsId: m.id }).catch(() => {});
          closeFly();
          done();
        },
      }, node('span', { class: 'name' }, m.name)));
    }
    const at = rail.querySelector(`.space[data-space="${CSS_ESC(name)}"]`);
    if (at) box.style.marginTop = at.offsetTop + 'px';
    return box;
  }
  const CSS_ESC = (s) => String(s).replace(/["\\]/g, '\\$&');

  async function goSpace(space) {
    closeFly();
    let r;
    try {
      r = await ask('edgeGo', { space });
    } catch {
      return;
    }
    if (r?.wsId) return done();
    flyFor = space;
    flyList = Array.isArray(r?.megas) ? r.megas : [];
    paint(true);
  }

  function closeFly() {
    if (flyFor === null) return false;
    flyFor = null;
    flyList = [];
    paint(true);
    return true;
  }

  // A choice was made: the rail from the edge goes; a rail that stays has nothing to do
  function done() {
    if (!sized()) leave(true);
  }

  // dir and lang follow the extension's language (chrome.i18n works in a content script)
  function paint(force = false, view = paint.view) {
    if (!shadow || !view) return;
    if (framed()) {
      // The frame draws and refreshes itself: it is made once per coming out, never again while out
      if (wrap) return;
      wrap = buildDrawer();
      shadow.replaceChildren(node('style', {}, CSS), wrap);
      return;
    }
    paint.view = view;
    const key = JSON.stringify([view, flyFor, flyList, side, size]);
    if (!force && key === viewKey) return;
    viewKey = key;
    const next = squared() ? null : build(view);
    if (host && Date.now() - shownAt < 600) guardUntil = Date.now() + GUARD;   // the squares changed under a pointer that may be aiming
    if (!next) return paintSquares(view);
    const had = wrap;
    wrap = next;
    if (!sized() && had?.classList.contains('out')) wrap.classList.add('out');
    shadow.replaceChildren(node('style', {}, CSS), wrap);
    if (flyFor !== null) wrap.querySelector('.fly')?.setAttribute('dir', dirOf());
  }
  const dirOf = () => (chrome.i18n.getMessage('@@bidi_dir') === 'rtl' ? 'rtl' : 'ltr');

  // Drawn in the same turn as the pointer reaching the edge, from the last view this page knew (My tabs, Back, Open panel
  // are always there); the worker's answer repaints the squares a moment later
  function show() {
    if (host || !active || document.fullscreenElement) return;
    const mine = ++seq;
    shownAt = Date.now();
    guardUntil = shownAt + GUARD;
    host = document.createElement('div');
    host.style.cssText = 'all: initial; position: fixed; z-index: 2147483647; top: 0; left: 0; width: 0; height: 0;';
    host.setAttribute('dir', dirOf());
    host.setAttribute('lang', chrome.i18n.getMessage('lang'));
    shadow = host.attachShadow({ mode: 'closed' });
    viewKey = '';
    wrap = null;
    paint(true, paint.view || { spaces: [], back: false });
    if (!sized() && !reduced()) wrap.classList.add('in');
    host.addEventListener('mouseenter', onEnter);
    document.documentElement.append(host);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mousedown', onDown, true);
    if (squared() && pinned) openPane(null);
    if (!framed()) {
      ask('edgeRail').then((view) => { saveView(view); if (host && mine === seq) paint(false, view); }).catch(() => {});
    }
  }

  // Gone at once: the page changed side or size, the setting went off, or the page entered fullscreen
  function hide() {
    seq++;
    clearTimeout(hideTimer);
    clearTimeout(leaveTimer);
    clearTimeout(refreshTimer);
    hideTimer = leaveTimer = refreshTimer = 0;
    closing = false;
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('mousedown', onDown, true);
    host?.remove();
    host = shadow = wrap = frame = pane = null;
    paneOrigin = '';
    held = away = false;
    flyFor = null;
    flyList = [];
    viewKey = '';
  }

  // The rail from the edge slides away, then goes. else the pointer was away, and coming back keeps it
  function leave(said = false) {
    if (!host || (pinned && drawer())) return;   // "done", "out" and the away timer end nothing while pinned
    if (!said && held) { hideTimer = 0; return; }   // what is typed in the panel is not taken away under the user
    if (said) closing = true;
    if (leaveTimer) return;
    clearTimeout(hideTimer);
    hideTimer = 0;
    if (reduced()) return hide();
    wrap.classList.remove('in');
    wrap.classList.add('out');
    leaveTimer = setTimeout(hide, SLIDE + 20);
  }

  function onKey(e) {
    if (e.key !== 'Escape') return;
    if (pinned && drawer()) return unpin();
    if (!closeFly()) done();
  }

  // A press anywhere else puts away a list of mega tabs
  function onDown(e) {
    if (flyFor !== null && e.target !== host) closeFly();
  }

  function onEnter() {
    clearTimeout(hideTimer);
    hideTimer = 0;
    if (drawer() && leaveTimer && !closing) { clearTimeout(leaveTimer); leaveTimer = 0; wrap?.classList.remove('out'); }   // the pointer came back
    refresh();
  }

  // What the panel's frame says (size drawer): only that frame is heard, and only these words
  function onFrame(e) {
    if (!frame || e.source !== frame.contentWindow || !String(e.origin).startsWith('chrome-extension://')) return;
    const say = e.data?.megaDrawer;
    if (squared()) {
      if (say === 'ready') { paneOrigin = e.origin; return sayPane(); }
      if (say === 'hold' || say === 'free') {
        held = say === 'hold';
        if (!held && away && !hideTimer && !leaveTimer) hideTimer = setTimeout(leave, AWAY);
        return;
      }
      if (say === 'in') away = false;
      if (say === 'out' && wrap.querySelector('.col').matches(':hover')) return;   // from the frame to the column: still with it
    }
    if (say === 'esc' && pinned) unpin();
    else if (say === 'esc' || say === 'done') leave(true);
    else if (say === 'out' && !hideTimer && !leaveTimer) hideTimer = setTimeout(leave, AWAY);
    else if (say === 'in') onEnter();
  }

  const inStrip = (e) => (side === 'left' ? e.clientX <= STRIP : e.clientX >= document.documentElement.clientWidth - STRIP);

  function onMove(e) {
    if (gone()) return disable();
    if (sized()) return;
    if (host) {
      away = e.target !== host && !inStrip(e);
      // Over the rail or still in the strip: stay. Anywhere else: leave after a moment.
      if (e.target === host || inStrip(e)) {
        clearTimeout(hideTimer);
        hideTimer = 0;
        if (leaveTimer && !closing) { clearTimeout(leaveTimer); leaveTimer = 0; wrap?.classList.remove('out'); }   // the pointer came back
      } else if (!hideTimer && !leaveTimer) {
        hideTimer = setTimeout(leave, AWAY);
      }
      return;
    }
    // Not while dragging (a selection, a scrollbar, a file); no wait, no timer to re-arm on every move
    if (e.buttons === 0 && inStrip(e)) show();
  }

  // The pointer left the page (to the toolbar, another window): the rail from the edge leaves after a moment
  function onLeave() {
    away = true;
    if (!sized() && host && !hideTimer && !leaveTimer) hideTimer = setTimeout(leave, AWAY);
  }

  // What the rail draws from changed (a colour, a last used mega tab, a new space), or the page was shown again
  function refresh() {
    if (!host || framed()) return;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(async () => {
      refreshTimer = 0;
      const mine = seq;
      try {
        const view = await ask('edgeRail');
        saveView(view);
        if (host && mine === seq) paint(false, view);
      } catch { /* the extension was reloaded, or is asleep: the next change tries again */ }
    }, 120);
  }

  // The pin is the worker's (a page reads no storage): asked on load and whenever the worker says it changed, for every tab of the window
  let pinSeq = 0;   // the last word wins: a read that was under way when the user pressed Esc or Close is dropped
  async function syncPin() {
    const mine = ++pinSeq;
    let r;
    try {
      r = await ask('drawerPin');
    } catch {
      return;
    }
    if (mine !== pinSeq) return;
    const was = pinned;
    pinned = !!r?.pinned;
    if (!drawer() || !active) return;
    if (pinned && leaveTimer) { clearTimeout(leaveTimer); leaveTimer = 0; closing = false; wrap?.classList.remove('out'); }   // pinned again while it was sliding away
    if (pinned && (!document.hidden || document.hasFocus())) { show(); if (squared() && host && !frame) openPane(null); }   // a tab out of sight draws it when it comes back (onVisible); a window Chrome calls hidden (covered, new) still has focus
    else if (was && !pinned) leave(true);
  }
  function unpin() {
    pinned = false;
    pinSeq++;
    ask('drawerPin', { set: false }).catch(() => {});
    leave(true);
  }

  // Said by the new load as it puts its own script here: what this one had out would stay on the page, dead
  const onGone = () => { if (gone()) disable(); };
  const onFullscreen = () => {
    if (gone()) return disable();
    if (document.fullscreenElement) hide();
    else if (active && sized()) show();
  };
  // A page put away (a mega tab switch from the panel moves its tab out of sight) takes the panel with it
  const onVisible = () => {
    if (!document.hidden) { if (pinned && drawer()) show(); else refresh(); }
    else if (drawer() && !held) hide();
  };

  const onFocus = () => { if (pinned && drawer()) show(); else refresh(); };

  function enable() {
    if (active) return;
    active = true;
    window.addEventListener('mousemove', onMove, { capture: true, passive: true });
    document.documentElement.addEventListener('mouseleave', onLeave);
    document.addEventListener('fullscreenchange', onFullscreen);
    document.addEventListener('visibilitychange', onVisible);
    document.addEventListener('megatabs-edge-gone', onGone);
    window.addEventListener('focus', onFocus);
    window.addEventListener('message', onFrame);
  }

  function disable() {
    if (!active) return;
    active = false;
    hide();
    window.removeEventListener('mousemove', onMove, true);
    document.documentElement.removeEventListener('mouseleave', onLeave);
    document.removeEventListener('fullscreenchange', onFullscreen);
    document.removeEventListener('visibilitychange', onVisible);
    document.removeEventListener('megatabs-edge-gone', onGone);
    window.removeEventListener('focus', onFocus);
    window.removeEventListener('message', onFrame);
  }

  function saveView(view) {
    if (JSON.stringify(view) === JSON.stringify(paint.view)) return;
    chrome.storage.local.set({ [VIEW_KEY]: view }).catch(() => {});
  }

  function apply(v) {
    side = v?.side === 'right' ? 'right' : 'left';
    size = ['s', 'm', 'l', 'hidden', 'drawer'].includes(v?.size) ? v.size : 'm';
    if (v?.on) enable();
    else disable();
    if (host) hide();   // a changed side or size draws again
    if (active && sized()) show();
    if (active && drawer()) syncPin();
  }

  try {
    // The extension tells the page when the window shows another mega tab (edge.js)
    chrome.runtime.onMessage.addListener((m) => {
      if (m?.megaEdge === 'refresh') refresh();
      else if (m?.megaEdge === 'pin') syncPin();   // refresh() ignores drawers: a pin has its own word
      else if (m?.megaEdge === 'space' && squared() && frame) { pane = m.space; mark(); }
    });
  } catch {
    // The extension was reloaded under this page
  }
  try {
    chrome.storage.local.get([KEY, VIEW_KEY, SQUARES_KEY]).then((r) => { squares = r[SQUARES_KEY] === true; if (!paint.view && r[VIEW_KEY]?.spaces) paint.view = r[VIEW_KEY]; apply(r[KEY]); });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes[SQUARES_KEY]) {
        const out = !!host && drawer();
        if (out) hide();
        squares = changes[SQUARES_KEY].newValue === true;
        if (out && pinned) show();
      }
      if (changes[KEY]) apply(changes[KEY].newValue);
      else if (REFRESH_KEYS.some((k) => changes[k])) refresh();
    });
  } catch {
    // The extension was reloaded under this page: nothing to do
  }
})();
