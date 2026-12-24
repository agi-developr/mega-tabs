'use strict';
// The zoom panel: spaces > one space's mega tabs > one mega tab's contents. A press on a row goes in, the top line goes
// out, "My tabs" keeps its corner. Behind a switch that is OFF unless this extension copy holds panel-zoom.json
// { "on": true }; off, nothing here draws or asks anything. The first part is plain logic (test/panel-zoom.test.js); the
// drawing part uses sidepanel.js's own state and actions, and the file work of one-list.js.
/* global tr, plural, chrome, PanelList, OneList, Tour */

const PanelZoom = (() => {
  const SPACES = 0, SPACE = 1, MEGA = 2;
  const LOOSE_SHOWN = 5;   // a space's own notes shown in place; "All notes" holds the rest

  // ------------------------------------------------------------ Logic

  // picked: the level the user went to, null before that. A mega tab's contents need a mega tab shown in this window.
  function levelFor({ picked = null, current = null, spaces = 0 }) {
    if (!spaces) return SPACES;
    if (picked === null) return current ? MEGA : spaces === 1 ? SPACE : SPACES;
    return picked === MEGA && !current ? SPACE : picked;
  }

  // The window shows another mega tab than before. gone: the one shown before was closed, so the user stays in its space.
  const levelAfter = ({ picked = null, current = null, gone = false }) => (gone ? SPACE : current ? MEGA : picked === MEGA ? SPACE : picked);

  // A press on a mega tab's row: 'open' shows the contents of the one already up, 'swap' brings its tabs up first
  const pressOn = ({ current, dragged }) => (dragged ? 'none' : current ? 'open' : 'swap');

  // What the title of a mega tab offers: the mega tabs beside it, then the other spaces
  const pickerFor = ({ megas = [], names = [], space, current }) => ({
    megas: megas.map(({ ws, mega }) => ({ id: ws.id, name: mega, current: ws.id === current })),
    spaces: names.filter((n) => n !== space),
  });

  // Closing the last page of a window closes the window: an empty tab is opened first
  const needsTabFirst = (tabs, id) => !tabs.some((t) => t.id !== id && !t.pinned);

  // After a press: the window in front is another one, so the panel goes along. A hidden (minimized) one gets none.
  const opensAlong = (front, here) => !!front && front.focused === true && front.state !== 'minimized' && front.id !== here;

  // ------------------------------------------------------------ State

  let on = false;
  let level = null;        // the level the user went to; null: the panel picks
  let drawn = null;        // { level, place } of the last draw
  let menu = null;         // 'pick' | 'mega' | 'space' | 'more'
  let menuEvent = null;    // the click that opened or used a menu is not the click that closes it
  let closing = false;     // Close mega tab in the menu was pressed once
  let canArchive = false;
  let focusNext = null;    // what gets the keyboard focus after a move
  let scroll = { place: '', top: 0 };
  let asked = null;        // in the drawer: the space whose square at the edge was clicked, until it is drawn
  let entering = null;     // the mega tab whose row was pressed: its contents open once it is the one shown
  let movedAt = 0;         // when the place shown last changed: the second click of a double click never lands on the new rows

  async function load() {
    on = await fetch(chrome.runtime.getURL('panel-zoom.json'), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => j?.on === true).catch(() => false);
    return on;
  }

  function init() {
    if (!on) return;
    document.body.classList.add('zoom');
    document.addEventListener('click', (e) => {
      if (!menu || e === menuEvent || e.target.closest?.('.z-menu')) return;
      closeMenu();
    });
    document.addEventListener('click', (e) => {
      if (e.detail >= 2 && performance.now() - movedAt < 500 && e.target.closest?.('.z-body, .z-foot')) { e.preventDefault(); e.stopPropagation(); }
    }, true);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && menu) {
        e.preventDefault();
        e.stopPropagation();
        focusNext = `[data-ol-key="z:${menu}"]`;
        closeMenu();
        return;
      }
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey) walk(e);
    }, true);
  }

  // Up and Down walk the rows, or the open menu
  function walk(e) {
    const a = document.activeElement;
    if (!a || a.tagName !== 'BUTTON') return;
    const box = a.closest('.z-menu') || a.closest('.z-body');
    if (!box) return;
    const rows = [...box.querySelectorAll(box.matches('.z-menu') ? 'button' : '.z-up, .z-big, .mega .name, .item')].filter((n) => n.offsetParent);
    const i = rows.indexOf(a);
    if (i < 0) return;
    e.preventDefault();
    rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))].focus();
  }

  const PATHS = {
    page: 'M2 3.5h12v9H2zM2 6.2h12', note: 'M3.5 2h6l3 3v9h-9zM6 8h4M6 10.7h4', canvas: 'M2 3h5v4H2zM9 9h5v4H9zM4.5 7v4H9',
    room: 'M8 1.8 13.5 5v6L8 14.2 2.5 11V5zM2.5 5 8 8.2 13.5 5M8 8.2v6', closed: 'M8 2.2a5.8 5.8 0 1 0 0 11.6A5.8 5.8 0 0 0 8 2.2M8 5v3.2l2.2 1.3',
    plus: 'M8 3v10M3 8h10', x: 'M4 4l8 8M12 4l-8 8', left: 'M10 3 5 8l5 5', down: 'M3.5 6 8 10.5 12.5 6', right: 'M6 3.5 10.5 8 6 12.5',
    mine: 'M4.5 5.5h9V13h-9zM4.5 10h-2V2.5h9v3', back: 'M6 3 2.5 6.5 6 10M2.5 6.5H10a3.3 3.3 0 0 1 0 6.6H7',
    gear: 'M2 4.5h7M13 4.5h1M2 11.5h1M7 11.5h7M11 2.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4M5 9.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4', ask: 'M2 3h12v8H8l-3.5 3v-3H2z',
    dots: 'M3 8h.01M8 8h.01M13 8h.01',
  };
  const icon = (name) => {
    const svg = footIcon([PATHS[name]]);
    svg.setAttribute('class', `z-ic z-i-${name}`);
    return svg;
  };

  const fail = (e) => { error = String(e?.message || e); render(); };
  const done = () => { if (inDrawer) tellDrawer('done'); };
  const named = () => { const w = state.workspaces.find((x) => x.id === state.current); return w && !isDefaultName(w.name) ? w : null; };
  const bare = (key) => tr(key).replace(/^\+\s*/, '');   // the plus is drawn as an icon

  // ------------------------------------------------------------ Moving between the levels (no tab is touched here)

  function go(to, space, focus) {
    level = to;
    viewPick = to === SPACE ? space : null;
    menu = null;
    editing = null;
    field = null;
    closing = false;
    focusNext = focus;
    render();
  }
  // A square at the edge was clicked (sidepanel.js squaresPane): the next draw is at that space, a name that is no space changes nothing
  function goTo(space) {
    asked = space;
  }
  const UP = '[data-ol-key="z:up"]';
  const spaceKey = (name) => `[data-ol-key="${CSS.escape('z:space:' + name)}"]`;

  // sidepanel.js refresh(): the window shows another mega tab
  function follow(was) {
    const gone = !!was && !state.workspaces.some((w) => w.id === was);
    level = levelAfter({ picked: level, current: named()?.id, gone });
    if (gone && drawn?.space) viewPick = drawn.space;
    menu = null;
    entering = null;
  }

  // sidepanel.js megaRow(): true when the press is answered here; else the row brings its tabs up, and follow() goes in
  function press(wsId, isCurrent) {
    const what = pressOn({ current: isCurrent, dragged: justDragged });
    if (what === 'open') go(MEGA, null, UP);
    if (what === 'swap') entering = wsId;
    return what !== 'swap';
  }

  // A mega tab opens in a window of its own when this window holds pages (switch.js): the panel opens beside it
  // there, so its contents show too. It runs in the turn of the press, which is the gesture Chrome asks for.
  async function along() {
    if (inDrawer) return;
    const front = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
    if (opensAlong(front, windowId)) await chrome.sidePanel.open({ windowId: front.id }).catch(() => {});   // no panel there is no failure of the press
  }

  async function toSpace(name, view) {
    menu = null;
    const r = await swap(name, view, staleDraw(), !inDrawer);
    if (r?.wsId) done();
    if (viewPick === name) go(SPACE, name, UP);   // it has no mega tab to bring up: its list is shown
  }

  async function makeSpace(name) {
    field = null;
    let made = null;
    await act(async () => {
      made = await mega('newSpace', { windowId, name });
      if (made?.files === false && info) info.files = false;
      await loadInfo();
    });
    if (made && !made.wsId) go(SPACE, made.space, UP);
  }

  async function closePage(id) {
    const tabs = await chrome.tabs.query({ windowId });
    if (!tabs.some((t) => t.id === id)) return;
    if (needsTabFirst(tabs, id)) await chrome.tabs.create({ windowId, active: true });
    await chrome.tabs.remove(id);
  }

  // ------------------------------------------------------------ Menus

  function closeMenu() {
    menu = null;
    closing = false;
    canArchive = false;
    render();
    refresh();   // the panel's own redraws waited while the menu was open
  }
  function menuButton(which, props, ...kids) {
    return el('button', {
      type: 'button', 'data-ol-key': 'z:' + which, 'aria-haspopup': 'true', 'aria-expanded': String(menu === which), ...props,
      onclick: (e) => {
        menuEvent = e;
        const opens = menu !== which;
        menu = opens ? which : null;
        closing = canArchive = false;
        if (opens) focusNext = '.z-menu button';
        if (opens && which === 'mega') {
          const id = state.current;
          megaCall('archivable', { wsId: id }).then((yes) => { if (yes && menu === 'mega' && state.current === id) { canArchive = true; render(); } }, () => {});
        }
        render();
      },
    }, ...kids);
  }
  const item = (text, onclick, props = {}) => el('button', {
    class: 'z-mi', type: 'button', ...props, onclick: (e) => { menuEvent = e; menu = null; onclick(e); },
  }, text);

  function pickMenu(cur, space, pick, view) {
    const box = el('div', { class: 'z-menu z-pick', role: 'group', 'aria-label': tr('zoomSwitch') });
    for (const m of pick.megas) {
      box.append(item(m.name, () => { if (m.current) return render(); keptDone(); focusNext = UP; act(() => showPinned(m.id)); },
        { 'data-pick-mega': m.id, 'data-ol-key': 'z:pm:' + m.id, 'aria-current': m.current ? 'true' : null }));
    }
    if (pick.spaces.length) box.append(el('h2', { class: 'z-h' }, tr('zoomOtherSpaces')));
    for (const n of pick.spaces) {
      const b = item(spaceLabel(n), () => { focusNext = UP; toSpace(n, view); }, { 'data-pick-space': n, 'data-hue': hueOf(n), 'data-ol-key': 'z:ps:' + n });
      b.prepend(el('span', { class: 'z-mark', 'aria-hidden': 'true' }));
      box.append(b);
    }
    return box;
  }

  function megaMenu(cur, space, mega, ids) {
    const at = ids.indexOf(cur.id);
    const move = (to) => { focusNext = '[data-ol-key="z:mega"]'; moveMega(ids, cur.id, to); };
    const box = el('div', { class: 'z-menu', role: 'group', 'aria-label': tr('zoomMore') },
      item(tr('rename'), () => { editing = { space, wsId: cur.id }; render(); }),
      at > 0 ? item(tr('moveUp'), () => move(at - 1)) : null,
      at < ids.length - 1 ? item(tr('moveDown'), () => move(at + 1)) : null);
    if (state.workspaces.length > 1) {
      box.append(el('button', {
        class: 'z-mi z-close-mega', type: 'button', 'data-ol-key': 'z:closemega', onclick: (e) => {
          menuEvent = e;
          if (!closing) { closing = true; render(); return; }
          if (e.detail > 1) return;   // the second click of a double click never closes
          menu = null;
          closing = false;
          act(() => send({ type: 'delete', wsId: cur.id, tidy: true }));
        },
      }, tr(closing ? 'closeMegaAsk' : 'closeMega')));
      if (canArchive) box.append(item(tr('archiveMegaLabel', mega), () => act(() => megaCall('archive', { wsId: cur.id })), { 'data-ol-key': 'z:archive' }));
    }
    return box;
  }

  const spaceMenu = (view) => el('div', { class: 'z-menu', role: 'group', 'aria-label': tr('zoomMore') },
    view === GENERAL ? null : item(tr('rename'), () => startRename(view)), colorCard(view));

  const moreMenu = () => el('div', { class: 'z-menu z-up-menu', role: 'group', 'aria-label': tr('zoomMore') },
    item(tr('settingsPage'), () => { render(); openPage('settings.html').then(done, fail); }),
    item(tr('allSpaces'), () => { render(); openHome().then(done, fail); }),
    inDrawer ? item(tr(drawerPinned ? 'closeDrawer' : 'keepOpen'), () => {
      const want = !drawerPinned;
      mega('drawerPin', { windowId, set: want }).then(() => { drawerPinned = want; render(); }, fail);
    }) : null);

  // ------------------------------------------------------------ The three levels

  const upLine = (text, onclick) => el('button', { class: 'z-up z-go', type: 'button', 'data-ol-key': 'z:up', title: tr('backTitle', text), 'aria-label': tr('backTitle', text), onclick },
    icon('left'), el('span', { class: 'z-cut' }, text));
  const dots = (which) => menuButton(which, { class: 'z-ib', title: tr('zoomMore'), 'aria-label': tr('zoomMore') }, icon('dots'));
  // i18n-keys: modeTabs roomNotes newSpace newMega newNote newCanvas  (named here, passed to tr() by the next two)
  const heading = (key) => el('h2', { class: 'z-h' }, tr(key));
  const addRow = (key, onclick, cls) => el('button', { class: 'z-new item ' + cls, type: 'button', 'data-ol-key': 'z:add:' + cls, onclick }, icon('plus'), el('span', { class: 'it' }, bare(key)));
  const withIcon = (row, name) => { (row.matches('.item') ? row : row.querySelector('.item'))?.prepend(icon(name)); return row; };
  const fileRow = (f) => withIcon(OneList.row(f), /\.canvas$/i.test(f.file) ? 'canvas' : 'note');

  function askLine() {
    const line = askRunLine();
    if (!line) return null;
    line.className = 'z-ask asks-run';
    line.setAttribute('data-ol-key', 'z:ask');
    line.replaceChildren(icon('ask'), el('span', { class: 'z-ask-text' }, askText()));
    return line;
  }
  const askText = () => plural(asks.length, 'questionsForYou');

  function drawSpaces(box, names, cur) {
    unwatchRoom();
    box.append(el('div', { class: 'z-ttl' }, el('h1', { class: 'z-cut' }, tr('spaces'))));
    const line = askLine();
    if (line) box.append(line);
    const ai = aiTabEl();
    if (ai) box.append(ai);
    if (!names.length) box.append(el('p', { class: 'dim' }, tr('noSpaces')));
    const mine = cur && split(cur.name).space;
    for (const name of names) {
      if (field?.renaming === name) { box.append(fieldEl()); continue; }
      const mood = moodOf(name);
      box.append(el('button', {
        class: 'z-big z-space z-go', type: 'button', 'data-space': name, 'data-hue': hueOf(name), 'data-ol-key': 'z:space:' + name, 'aria-current': name === mine ? 'true' : null,
        onclick: () => { if (bubble) bubble.left = true; go(SPACE, name, UP); },
        onkeydown: (e) => { if (e.key === 'F2') { e.preventDefault(); startRename(name); } },
      }, el('span', { class: 'z-mark', 'aria-hidden': 'true' }), el('span', { class: 'z-tx' }, spaceLabel(name)), mood ? el('span', { class: 'z-end' }, mood) : null, icon('right')));
    }
    if (field?.adding) box.append(nameInput(tr('newSpaceName'), '', makeSpace, () => { field = null; render(); }));
    else box.append(addRow('newSpace', () => { field = { renaming: null, adding: true }; render(); }, 'z-new-space'));
  }

  function drawSpace(box, view, megas) {
    OneList.use(view);
    box.append(upLine(tr('spaces'), () => go(SPACES, null, spaceKey(view))));
    if (field?.renaming === view) box.append(fieldEl());
    else box.append(el('div', { class: 'z-ttl' }, el('span', { class: 'z-mark', 'aria-hidden': 'true' }), el('h1', { class: 'z-cut' }, spaceLabel(view)), dots('space'), menu === 'space' ? spaceMenu(view) : null));
    const line = askLine();
    if (line) box.append(line);
    const glance = glanceOn ? glanceEl(view) : null;
    if (glance) box.append(glance);
    if (!megas.length) box.append(el('p', { class: 'dim' }, tr('noMegas')));
    const top = PanelList.topLine({ introSeen, hasMegas: megas.length > 0, anyOpen: megas.some((m) => m.ws.id === state.current) });
    if (top) box.append(el('p', { class: 'dim z-intro' }, tr(top === 'intro' ? 'zoomIntro' : 'pickMega')));
    const ids = megas.map((m) => m.ws.id);
    for (const { ws, mega: name } of megas) {
      const row = megaRow(ws, view, name, name, ids);
      if (row.matches('.mega')) {
        row.classList.add('z-big');
        if (ws.count) row.querySelector('.count').textContent = plural(ws.count, 'tabs');
        row.append(icon('right'));
      }
      box.append(row);
      const cards = askCards(view, name);
      if (cards) box.append(cards);
    }
    sortable(box);
    if (editing && editing.space === view && editing.wsId === null) box.append(nameInput(tr('newMegaName'), '', (v, how) => createMega(view, v, how)));
    else box.append(addRow('newMega', () => startMega(view), 'z-new-mega'));
    const room = roomPart(view, megas, [view], hasRoom(view) || (inRoomMode(view) && bubble.room === view));
    if (ROOM_ON && !room) watchRoom(view);
    if (room) box.append(room);
    const files = OneList.filesOf('');
    box.append(heading('roomNotes'));
    const filesNote = OneList.filesLine();
    if (filesNote) box.append(filesNote);
    box.append(...files.slice(0, LOOSE_SHOWN).map(fileRow));
    box.append(el('button', { class: 'item z-all-notes', type: 'button', 'data-ol-key': 'z:notes', title: tr('boardOpen', spaceLabel(view)), onclick: () => openBoard(view).then(done, fail) },
      icon('note'), el('span', { class: 'it' }, tr('zoomAllNotes'))));
    const where = OneList.whereLine();
    if (where) box.append(where);
  }

  // Room, on its own between the tabs and the notes
  function roomPart(view, megas, parts, shown) {
    if (!ROOM_ON || !shown) return null;
    const rows = [roomRow(view, megas, parts, done)].flat();
    withIcon(rows[0], 'room');
    return el('div', { class: 'z-room' }, ...rows);
  }

  function drawMega(box, space, cur, megas, names) {
    const mega = split(cur.name).mega;
    OneList.use(space);
    const ids = megas.map((m) => m.ws.id);
    const pick = pickerFor({ megas, names, space, current: cur.id });
    box.append(upLine(spaceLabel(space), () => go(SPACE, space, `.mega[data-id="${CSS.escape(cur.id)}"] .name`)));
    const rename = () => { if (busy) return; menu = null; editing = { space, wsId: cur.id }; render(); };
    if (editing?.wsId === cur.id) {
      box.append(nameInput(tr('name'), mega, (v) => act(() => send({ type: 'update', wsId: cur.id, patch: { name: space === GENERAL ? v : `${space}${SEP}${v}` } }))));
    } else {
      const text = el('span', { class: 'z-cut' }, mega);
      const some = pick.megas.length > 1 || pick.spaces.length > 0;
      box.append(el('div', { class: 'z-ttl' },
        el('h1', {}, some ? menuButton('pick', { class: 'z-title z-go', title: tr('zoomSwitch'), onkeydown: (e) => { if (e.key === 'F2') { e.preventDefault(); rename(); } } }, text, icon('down')) : text),
        dots('mega'),
        menu === 'pick' ? pickMenu(cur, space, pick, space) : null,
        menu === 'mega' ? megaMenu(cur, space, mega, ids) : null));
    }
    const line = askLine();
    if (line) box.append(line);

    const files = OneList.filesOf(mega);
    const items = PanelList.build({
      notes: files.map((f) => ({ file: f.file, folder: mega, title: OneList.shownTitle(f), f })), pages, closed: PanelList.closedOf(closed, space, cur.id), open: closedOpen, boardUrl: chrome.runtime.getURL('board.html'),
    });
    box.append(heading('modeTabs'));
    for (const i of items) {
      if (i.kind === 'page') box.append(pageRow(i));
      else if (i.kind === 'closed') {
        box.append(el('button', { class: 'item fold', type: 'button', 'aria-expanded': String(i.open), onclick: () => { closedOpen = !closedOpen; render(); } },
          icon('closed'), el('span', { class: 'it' }, tr('closedFold', String(i.count))), icon('down')));
      } else if (i.kind === 'closed-page') box.append(closedRow(i));
    }
    appendKept(box);
    const kept = box.querySelector(':scope > .kept');
    if (kept) kept.textContent = tr('zoomKept');   // the way back is named in the foot: Back to …
    const room = roomPart(space, megas, [space, mega], true);
    unwatchRoom();
    if (room) box.append(room);
    box.append(heading('roomNotes'));
    const filesNote = OneList.filesLine();
    if (filesNote) box.append(filesNote);
    box.append(...files.map(fileRow));
    const typed = OneList.nameField(mega);
    if (typed) box.append(typed);
    else if (OneList.canMake()) {
      box.append(el('div', { class: 'z-pair' },
        addRow('newNote', () => OneList.startNew(mega, false), 'z-new-note'), addRow('newCanvas', () => OneList.startNew(mega, true), 'z-new-canvas')));
    }
  }

  function pageRow(i) {
    return el('div', { class: 'z-page' + (i.active ? ' active' : '') },
      el('button', {
        class: 'item page' + (i.active ? ' active' : ''), type: 'button', 'data-tab': String(i.id), title: i.url, 'aria-current': i.active ? 'page' : null,
        onclick: () => chrome.tabs.update(i.id, { active: true }).then(done, fail),
      }, icon('page'), el('span', { class: 'it' }, i.title)),
      el('button', { class: 'z-ib z-x', type: 'button', 'data-ol-key': 'z:x:' + i.id, title: tr('zoomCloseTab', i.title), 'aria-label': tr('zoomCloseTab', i.title), onclick: (e) => {
        if (e.detail > 1) return;   // the second click of a double click lands on the x of the next page
        closePage(i.id).catch(fail);
      } }, icon('x')));
  }

  function closedRow(i) {
    const label = i.title || i.url;
    const again = () => mega('reopenClosed', { windowId, id: i.id });
    return el('button', { class: 'item closed-page', type: 'button', 'data-id': i.id, title: `${label}\n${i.url}`, 'aria-label': tr('closedReopen', label, i.mega), onclick: () => act(again, { id: i.id, fn: again }) },
      el('span', { class: 'it' }, label));
  }

  // ------------------------------------------------------------ The foot, and one whole draw

  function foot(cur) {
    const b = state.back;
    const to = b && (isDefaultName(b.name) ? labelOf(b) : split(b.name).mega);
    return el('div', { class: 'z-foot' },
      el('button', { class: 'z-my z-go', type: 'button', 'data-ol-key': 'z:my', 'aria-current': cur ? null : 'true', onclick: () => act(() => send({ type: 'myTabs', windowId })) }, icon('mine'), el('span', {}, tr('myTabs'))),
      to ? el('button', { class: 'z-back', type: 'button', 'data-ol-key': 'z:back', title: tr('backTitle', labelOf(b)), onclick: () => { keptDone(); act(() => send({ type: 'back', windowId })); } }, icon('back'), el('span', { class: 'z-cut' }, tr('backTitle', to))) : null,
      el('span', { class: 'z-sp' }),
      menuButton('more', { class: 'z-ib', title: tr('settingsPage'), 'aria-label': tr('settingsPage') }, icon('gear')),
      menu === 'more' ? moreMenu() : null);
  }

  // sidepanel.js render(), with the panel emptied and the groups read
  function draw({ spaces, names, view, key }) {
    const cur = named();
    if (entering && cur?.id === entering) { level = MEGA; entering = null; }
    if (asked !== null && names.includes(asked)) {
      level = SPACE;
      view = viewPick = asked;
      menu = editing = field = entering = focusNext = null;
      closing = runOn = runFocus = false;
      if (bubble) bubble.left = true;
      key = null;   // the focus stays on the square: the panel does not take it from the page
      asked = null;
    }
    if (!saved) asked = null;
    const lv = levelFor({ picked: level, current: cur?.id, spaces: names.length });
    if (!saved && level === null) level = lv;
    const space = lv === MEGA ? split(cur.name).space : lv === SPACE ? view : null;
    const place = lv === MEGA ? 'm:' + cur.id : lv === SPACE ? 's:' + space : '';
    const moved = drawn && drawn.place !== place;
    if (moved) movedAt = performance.now();
    const zoom = drawn && drawn.level !== lv ? (lv > drawn.level ? ' z-in' : ' z-out') : '';
    col.dataset.hue = space ? hueOf(space) : 'none';
    const box = el('div', { class: 'z-body' + zoom, 'data-level': String(lv), onscroll: () => { if (box.isConnected) scroll = { place, top: box.scrollTop }; } });
    for (const note of [edgeLineEl(), pinLineEl()]) if (note) box.append(note);
    const run = askRunView();
    if (run) box.append(run);
    else {
      if (lv === MEGA) drawMega(box, space, cur, spaces.get(space) || [], names);
      else if (lv === SPACE) drawSpace(box, space, spaces.get(space) || []);
      else drawSpaces(box, names, cur);
      const loose = looseAsks();
      if (loose) box.append(loose);
      if (state.deleted?.length) box.append(el('button', { class: 'item z-undo', type: 'button', 'data-ol-key': 'z:undo', onclick: () => act(() => megaCall('undoClose')) }, icon('back'), el('span', { class: 'it' }, tr('undoClose'))));
    }
    if (error) box.append(el('div', { class: 'error', role: 'alert' }, error));
    root.append(box, foot(cur));
    drawn = { level: lv, place, space };
    tellSpace(space);
    if (scroll.place === place) box.scrollTop = scroll.top;
    if (run && runFocus && run.dataset.ask !== runLeft) { runFocus = false; runLeft = null; run.querySelector('.ask-answer')?.focus(); return; }
    const want = focusNext && root.querySelector(focusNext);
    if (want) { if (!busy) focusNext = null; want.focus(); return; }
    if (key && !shell.querySelector(key) && moved) { root.querySelector(UP)?.focus(); return; }
    restoreFocus(key);
  }

  // The first run's steps: only those whose row is on screen
  const tourSteps = () => [{ sel: '.z-space', text: tr('tourSpace') }, { sel: '.mega', text: tr('tourMega') }].filter((s) => document.querySelector(s.sel));

  return {
    SPACES, SPACE, MEGA, levelFor, levelAfter, pressOn, pickerFor, needsTabFirst, opensAlong,
    load, init, goTo, follow, along, press, draw, askText, tourSteps, typing: () => on && menu !== null,
    get on() { return on; },
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = PanelZoom;
