// Mega tabs side panel: our own calm UI on top of the upstream workspace engine.
// A workspace named "Me · Reading" is mega tab "Reading" in space "Me".
// One space is shown at a time. The spaces are buttons down the side (the "side swap"), each with its
// colour: one click shows the space's last used mega tab, or, when it has none, its mega tabs to choose
// from (nothing is opened by itself). Spaces, colours, covers and renaming go through the `mega` port
// (megatabs.js); everything else uses background.js's existing messages (state/create/update/show/delete/reorder).

const SEP = ' · ';
const GENERAL = 'General';   // the key of the group for mega tabs named without a space; shown through tr('generalSpace')
const spaceLabel = (name) => (name === GENERAL ? tr('generalSpace') : name);
// The calm palette: names are matched by the tones in sidepanel.css; the texts are in _locales.
// i18n-keys: colorBlue colorGreen colorAmber colorRose colorViolet colorNone moodWork moodLearn moodRest
const HUES = ['blue', 'green', 'amber', 'rose', 'violet'];
const HUE_TEXT = { blue: 'colorBlue', green: 'colorGreen', amber: 'colorAmber', rose: 'colorRose', violet: 'colorViolet', none: 'colorNone' };
const MOOD_TEXT = { blue: 'moodWork', green: 'moodLearn', amber: 'moodRest' };   // suggested labels
const root = document.getElementById('spaces');
const rail = document.getElementById('rail');
const col = document.getElementById('col');
const shell = document.getElementById('shell');
let frame = null;    // the Board frame of Notes mode: made when Notes is shown and dropped when it is left (a hidden frame would
                     // still count as a second side panel document, and nothing should keep watching the folder from a closed view)
let windowId = null;
let state = null;
let busy = false;
let editing = null;   // { space, wsId|null } while a name input is open
let confirmClose = null;
let error = '';
let field = null;     // a name being typed for a space: { renaming: space|null, adding: boolean }
let palette = false;  // the colour card of the space shown is open
let viewPick = null;  // a space chosen on the side that has no last used mega tab (its mega tabs are shown, none is opened)
let styles = {};      // space -> { color?, label? }
let showHow = true;   // the dim how-it-works line under the current mega tab (Settings)
let mode = 'tabs';    // 'tabs' or 'notes': what the panel shows for the space
const hueOf = (space) => (HUES.includes(styles[space]?.color) ? styles[space].color : 'none');
const moodOf = (space) => {
  const l = styles[space]?.label;
  return typeof l === 'string' ? l : (MOOD_TEXT[hueOf(space)] ? tr(MOOD_TEXT[hueOf(space)]) : '');
};
let lastCurrent;      // the mega tab that was shown at the last refresh
let info = null;      // what the host knows: { spaces: [{ name, megas, folder }], files: boolean }
let introSeen = true; // the first-run hint is gone after the first switch
let keptSeen = true;  // the one-time "your other tabs are kept" line has been read (C75 F9)
let keptShown = false; // that line was on screen this visit: the next switch or Back ends it for good
let closed = {};      // space -> [{ id, ws, mega, url, title, at }]: tabs closed in it, newest first (megatabs.js)
let closedAll = false; // the whole list of the space shown, not its first few
const CLOSED_SHOWN = 5;
let drag = null;      // a mega tab row being dragged
let justDragged = false;
// The panel switch (panel-list.js): Edge reveal on at size drawer. On, the open mega tab holds one list under its row: its
// notes, then its pages, then one "N closed" row; the how-it-works line and Recently closed are not drawn. Off: as before.
let panelOne = false;
let pages = [];       // the tabs of the mega tab shown in this window (PanelList.pagesOf), read only while the switch is on
let closedOpen = false; // the "N closed" fold of the open mega tab is opened

// background.js answers { ok, result } or { ok: false, error }
const send = (msg) =>
  chrome.runtime.sendMessage(msg).then((r) => {
    if (!r?.ok) throw new Error(r?.error || tr('noAnswer'));
    return r.result;
  });

// megatabs.js answers one request on a port named "mega"
const mega = (type, args = {}) =>
  new Promise((resolve, reject) => {
    const port = chrome.runtime.connect({ name: 'mega' });
    let done = false;
    port.onMessage.addListener((m) => {
      done = true;
      port.disconnect();
      if (m?.ok) resolve(m.result);
      else reject(Object.assign(new Error(m?.error || tr('noAnswer')), { code: m?.code }));
    });
    port.onDisconnect.addListener(() => { if (!done) reject(new Error(tr('noAnswer'))); });
    port.postMessage({ id: 1, type, ...args });
  });

// Names the upstream engine gives on its own ("Workspace 1", "Default", "Recovered") are not
// shown as names: such a workspace is listed under "Open windows" by its active tab's title.
const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The engine writes these names in the language it ran in; the English forms are matched too, so a browser whose
// language changed later still lists such a workspace under "Open windows".
const DEFAULT_NAME = new RegExp('^(' + [
  esc(chrome.i18n.getMessage('workspaceN', ['@@N@@'])).replace('@@N@@', '\\d+'),
  esc(chrome.i18n.getMessage('workspaceName')),
  esc(chrome.i18n.getMessage('defaultWorkspace')),
  esc(chrome.i18n.getMessage('recoveredWorkspace')),
  'Workspace \\d+', 'Workspace', 'Default', 'Recovered', // i18n-ok: engine-made names, matched as data
].join('|') + ')$');
const isDefaultName = (name) => DEFAULT_NAME.test(name.trim());
let titles = {};   // wsId -> title of that workspace's active tab

// "How this works" text per mega tab, from ~/Spaces/<space>/<mega tab>/MEGATAB.md (board-sync.js
// copies it into board-data/megatabs.json). Shown as plain, short text: markdown marks and headings removed.
let how = new Map();   // "Space · Mega tab" -> text
const plainText = (md) => String(md || '')
  .replace(/^[ \t]*#{1,6}[ \t].*$/gm, '')   // heading lines: the text under them is the point
  .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
  .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/^[ \t]*[#>\-*+]+[ \t]*/gm, '')
  .replace(/[*`]/g, '')
  .replace(/\s*\n\s*/g, ' ')
  .trim();
async function loadHow() {
  try {
    const r = await fetch(chrome.runtime.getURL('board-data/megatabs.json'), { cache: 'no-store' });
    const list = r.ok ? (await r.json()).megatabs : [];
    how = new Map((Array.isArray(list) ? list : []).map((m) => [`${m.space}${SEP}${m.mega}`, plainText(m.body)]).filter(([, t]) => t));
  } catch {
    how = new Map();
  }
}

function split(name) {
  const i = name.indexOf(SEP);
  return i < 0 ? { space: GENERAL, mega: name } : { space: name.slice(0, i).trim(), mega: name.slice(i + SEP.length).trim() };
}

// wsId -> title of the active tab: in the window showing the workspace, or, for a workspace
// parked in a stash window, its first real tab.
async function loadTitles() {
  const stashUrl = chrome.runtime.getURL('stash.html');
  const { windowWs = {} } = await chrome.storage.session.get('windowWs');
  const byWindow = new Map();
  for (const t of await chrome.tabs.query({})) {
    if (!byWindow.has(t.windowId)) byWindow.set(t.windowId, []);
    byWindow.get(t.windowId).push(t);
  }
  const out = {};
  for (const [winId, tabs] of byWindow) {
    const marker = tabs.find((t) => (t.url || t.pendingUrl || '').startsWith(stashUrl));
    const real = tabs.filter((t) => t !== marker && !t.pinned);
    // A real page beats an empty new-tab page; in the shown window the active tab wins.
    const page = (t) => !/^chrome:\/\/(newtab|new-tab-page)\//.test(t.url || t.pendingUrl || '');
    const pick = (!marker && real.find((t) => t.active && page(t))) || real.find(page) || real[0];
    const wsId = marker ? (marker.url || marker.pendingUrl).split('#')[1] : windowWs[winId];
    if (wsId && !(wsId in out)) out[wsId] = pick ? pick.title || pick.url || '' : '';
  }
  return out;
}

// What the host knows (folders under ~/Spaces); without it the panel still works from workspace names
async function loadInfo() {
  try {
    info = await mega('spaces');
  } catch {
    info = { spaces: [], files: false };
  }
}

async function refresh() {
  if (busy || drag?.on) return;
  try {
    state = await send({ type: 'state', windowId });
    titles = await loadTitles();
    await loadHow();
    closed = await mega('closed').catch(() => ({}));
    const kept = await chrome.storage.local.get(['megaIntroSeen', 'megaKeptSeen', 'spaceStyle', 'megaShowHow', 'megaPanelMode', 'megaEdge']);
    panelOne = PanelList.isOn(kept.megaEdge);
    pages = panelOne ? PanelList.pagesOf(await chrome.tabs.query({ windowId }), chrome.runtime.getURL('stash.html')) : [];
    introSeen = !!kept.megaIntroSeen;
    keptSeen = !!kept.megaKeptSeen;
    styles = kept.spaceStyle && typeof kept.spaceStyle === 'object' ? kept.spaceStyle : {};
    showHow = kept.megaShowHow !== false;
    mode = kept.megaPanelMode === 'notes' ? 'notes' : 'tabs';
    // A switch (from here, a key or the menu) ends a space picked on the side: the panel follows the window
    if (lastCurrent !== undefined && state.current !== lastCurrent) { viewPick = null; closedOpen = false; }
    lastCurrent = state.current;
  } catch (e) {
    error = String(e?.message || e);
  }
  render();
}

async function act(fn) {
  if (busy) return;
  busy = true;
  document.body.classList.add('busy');
  let failed = '';
  error = '';
  try { await fn(); } catch (e) { failed = String(e?.message || e); }
  busy = false;
  document.body.classList.remove('busy');
  await refresh();
  // refresh clears the line; a failure of this action stays on screen
  if (failed) { error = failed; render(); }
}

function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'class') n.className = v;
    else n.setAttribute(k, v);
  }
  for (const k of kids) if (k != null) n.append(k);
  return n;
}

// onCancel: what to do when the input is left empty or with Esc (default: draw again)
function nameInput(placeholder, initial, onDone, onCancel) {
  const input = el('input', { class: 'inline', placeholder, 'aria-label': placeholder });
  input.value = initial || '';
  let done = false;
  const finish = (save, how) => {
    if (done) return;
    done = true;
    editing = null;
    const v = input.value.trim();
    if (save && v) onDone(v, how);
    else if (onCancel) onCancel();
    else render();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') finish(true, 'enter');
    if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true, 'blur'));
  Promise.resolve().then(() => { input.focus(); input.select(); });
  return input;
}

// He has read where his other tabs went (the line was shown, then he switched or went Back): it goes for good (C75 F9)
function keptDone() {
  if (!keptShown || keptSeen) return;
  keptSeen = true;
  chrome.storage.local.set({ megaKeptSeen: true });
}

// how: 'enter' also opens the new mega tab, so the next site lands in it (C75 F5, F6); 'blur' only creates it,
// so a click elsewhere never moves the window's tabs away
async function createMega(space, mega, how) {
  const full = space === GENERAL ? mega : `${space}${SEP}${mega}`;
  await act(async () => {
    const ws = await send({ type: 'create', name: full });
    if (how === 'enter' && ws?.id) await send({ type: 'show', windowId, wsId: ws.id });
  });
}

// The full order of workspaces with this space's mega tabs in a new order: they keep the places they had
function orderWith(spaceIds, ids) {
  const mine = new Set(spaceIds);
  let i = 0;
  return state.workspaces.map((w) => (mine.has(w.id) ? ids[i++] : w.id));
}

function moveMega(spaceIds, id, to) {
  const rest = spaceIds.filter((x) => x !== id);
  rest.splice(Math.max(0, Math.min(to, rest.length)), 0, id);
  if (rest.every((x, i) => x === spaceIds[i])) return Promise.resolve();
  return act(() => send({ type: 'reorder', ids: orderWith(spaceIds, rest) }));
}

// One row: a div holding the name button (switches, F2 renames, Alt+Up/Down moves) and a close button.
// The row itself takes the mouse: click switches, double click renames, a drag moves it.
// ---------------------------------------------------------------- AI asks (Island 2b)
// An AI's ask to him waits under the mega tab it is about: a small count on that mega tab's row; the count opens the asks under
// the row, each with its words, a box to paste his answer into, and Send, which writes the answer into the helper's asks file
// (host/rooms.js) where the asker reads it. A loose window's asks wait under an unnamed mega tab at the bottom. Nothing shows
// when none wait.
const ASK_HOST = 'com.megatabs.board';
let asks = [];          // open asks from the helper: { id, space, mega, title, body, from, at }
let asksSig = '';
let askOpen = null;     // the mega tab key (space + SEP + mega; '' for the loose one) whose asks are opened
const askDrafts = new Map(); // ask id -> the answer being typed
const askKey = (space, mega) => (space || mega ? space + SEP + mega : '');
const asksOf = (space, mega) => asks.filter((a) => a.space === space && a.mega === mega);
const askTyping = () => document.activeElement?.classList?.contains('ask-answer') || false;
const askHost = (m) => chrome.runtime.sendNativeMessage(ASK_HOST, m).then((r) => { if (!r || r.error) throw Object.assign(new Error(r?.message || 'no answer'), { code: r?.error }); return r; });
async function loadAsks() {
  let list;
  try { list = (await askHost({ type: 'roomasks' })).asks || []; } catch { return; } // an older helper, or none: no asks, nothing drawn
  const sig = list.map((a) => a.id).join();
  if (sig === asksSig) return;
  asks = list;
  asksSig = sig;
  if (askOpen !== null && !asks.some((a) => askKey(a.space, a.mega) === askOpen)) askOpen = null;
  if (!askTyping()) render();
}
function askBadge(space, mega) {
  const n = asksOf(space, mega).length;
  if (!n) return null;
  const key = askKey(space, mega);
  return el('button', {
    class: 'asks-count', type: 'button', 'data-asks': String(n), 'aria-expanded': String(askOpen === key),
    title: tr('asksCount', String(n)), 'aria-label': tr('asksCount', String(n)),
    onclick: (e) => { e.stopPropagation(); askOpen = askOpen === key ? null : key; render(); },
  }, String(n));
}
function askCards(space, mega) {
  if (askOpen !== askKey(space, mega)) return null;
  const list = asksOf(space, mega);
  if (!list.length) return null;
  return el('div', { class: 'asks' }, ...list.map((a) => {
    const box = el('textarea', {
      class: 'ask-answer', rows: '2', placeholder: tr('asksPaste'), 'aria-label': tr('asksPaste'),
      oninput: (e) => askDrafts.set(a.id, e.target.value),
    });
    box.value = askDrafts.get(a.id) || '';
    const send = async () => {
      const text = (askDrafts.get(a.id) || '').trim();
      if (!text) { box.focus(); return; }
      try {
        await askHost({ type: 'askanswer', id: a.id, text });
        askDrafts.delete(a.id);
        asksSig = '';
        await loadAsks();
      } catch (e) { error = String(e?.message || e); render(); }
    };
    return el('div', { class: 'ask', 'data-id': a.id },
      el('div', { class: 'ask-title' }, a.title),
      a.body ? el('div', { class: 'ask-body' }, a.body) : null,
      el('div', { class: 'ask-from' }, a.from),
      box,
      el('button', { class: 'quiet ask-send', type: 'button', onclick: send }, tr('asksSend')));
  }));
}
// The loose window's asks, as an unnamed mega tab at the bottom
function looseAsks() {
  if (!asksOf('', '').length) return null;
  const key = askKey('', '');
  return el('section', { class: 'space loose-asks' },
    el('div', { class: 'mega loose', onclick: () => { askOpen = askOpen === key ? null : key; render(); } },
      el('span', { class: 'name' }, tr('asksLoose')), askBadge('', '')),
    askCards('', ''));
}
// Room mode shows no mega tab rows, so its asks are listed on their own, one row per mega tab that has some
function askRows(view, megas) {
  const rows = megas.filter(({ mega }) => asksOf(view, mega).length);
  if (!rows.length) return null;
  const box = el('section', { class: 'space room-asks' });
  for (const { mega } of rows) {
    const key = askKey(view, mega);
    box.append(el('div', { class: 'mega', onclick: () => { askOpen = askOpen === key ? null : key; render(); } }, el('span', { class: 'name' }, mega), askBadge(view, mega)), askCards(view, mega));
  }
  return box;
}

function megaRow(ws, space, mega, label, spaceIds) {
  if (editing?.wsId === ws.id) {
    return nameInput(tr('name'), mega, (v) => act(() => send({
      type: 'update', wsId: ws.id, patch: { name: space === GENERAL ? v : `${space}${SEP}${v}` },
    })));
  }
  const isCurrent = ws.id === state.current;
  const closing = confirmClose === ws.id;
  const switchHere = () => { if (!isCurrent && !justDragged) keptDone(); if (!isCurrent && !justDragged) act(() => send({ type: 'show', windowId, wsId: ws.id })); };
  const rename = () => { editing = { space, wsId: ws.id }; render(); };
  const index = spaceIds ? spaceIds.indexOf(ws.id) : -1;
  return el('div', {
    class: 'mega' + (isCurrent ? ' current' : ''),
    'data-id': spaceIds ? ws.id : null,
    title: tr('switchToMega', label),
    onclick: switchHere,
    ondblclick: rename,
  },
    el('button', {
      class: 'name', type: 'button', 'aria-current': isCurrent ? 'true' : null,
      onkeydown: (e) => {
        if (e.key === 'F2') { e.preventDefault(); rename(); }
        if (index >= 0 && e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          e.preventDefault();
          moveMega(spaceIds, ws.id, index + (e.key === 'ArrowUp' ? -1 : 1)).then(() => root.querySelector(`.mega[data-id="${ws.id}"] .name`)?.focus());
        }
      },
    }, label),
    el('span', { class: 'count' }, ws.count ? String(ws.count) : ''),
    spaceIds ? askBadge(space, mega) : null,
    state.workspaces.length > 1 ? el('button', {
      class: 'icon close', type: 'button',
      title: closing ? tr('closeMegaAsk') : tr('closeMega'),
      'aria-label': closing ? tr('closeMegaAskLabel', label) : tr('closeMegaLabel', label),
      onclick: (e) => {
        e.stopPropagation();
        if (!closing) { confirmClose = ws.id; render(); setTimeout(() => { if (confirmClose === ws.id) { confirmClose = null; render(); } }, 3000); return; }
        confirmClose = null;
        act(() => send({ type: 'delete', wsId: ws.id }));
      },
    }, closing ? tr('closeQuestion') : '×') : null,
  );
}

// ---------------------------------------------------------------- Dragging a row (pointer events: no HTML5 drag)

document.addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (!drag.on) {
    if (Math.abs(e.clientY - drag.y) < 6) return;
    drag.on = true;
    drag.row.classList.add('dragging');
    document.body.classList.add('sorting');
  }
  const rows = [...drag.box.querySelectorAll('.mega[data-id]')];
  let to = rows.length;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i].getBoundingClientRect();
    if (e.clientY < r.top + r.height / 2) { to = i; break; }
  }
  drag.to = to;
  rows.forEach((r, i) => {
    r.classList.toggle('drop-before', i === to && r !== drag.row);
    r.classList.toggle('drop-after', to === rows.length && i === rows.length - 1 && r !== drag.row);
  });
});
document.addEventListener('pointerup', () => {
  const d = drag;
  drag = null;
  document.body.classList.remove('sorting');
  if (!d) return;
  d.row.classList.remove('dragging');
  d.box.querySelectorAll('.drop-before, .drop-after').forEach((r) => r.classList.remove('drop-before', 'drop-after'));
  if (!d.on) return;
  justDragged = true;
  setTimeout(() => { justDragged = false; }, 0);
  const rows = [...d.box.querySelectorAll('.mega[data-id]')].map((r) => r.dataset.id);
  const from = rows.indexOf(d.id);
  moveMega(rows, d.id, d.to > from ? d.to - 1 : d.to).finally(() => refresh());
});
document.addEventListener('pointercancel', () => {
  if (drag?.on) refresh();
  drag = null;
  document.body.classList.remove('sorting');
});

function sortable(box) {
  box.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('.close, input')) return;
    const row = e.target.closest('.mega[data-id]');
    if (row) drag = { row, box, id: row.dataset.id, y: e.clientY, on: false, to: 0 };
  });
}

// ---------------------------------------------------------------- Pages of the extension

// An extension page (the Board of a space, the Spaces home) is a tab in this window; an open one is brought forward.
async function openPage(file, query = '', hash = '') {
  const url = chrome.runtime.getURL(file + query);
  const tabs = await chrome.tabs.query({ windowId });
  const open = tabs.find((t) => (t.url || t.pendingUrl || '').split('#')[0] === url);
  if (open) {
    await chrome.tabs.update(open.id, { active: true, ...(hash ? { url: url + hash } : {}) });
  } else {
    await chrome.tabs.create({ windowId, url: url + hash, active: true });
  }
}
const openBoard = (space) => openPage('board.html', '?space=' + encodeURIComponent(space));
const openHome = (hash) => openPage('home.html', '', hash);

// The compass (MT-Join): the 3D room of the mega tab shown in this window, as a page of this extension (bubble.html).
// The room is the address #room=<Space>/<Mega tab>; an open room page in this window is brought forward and flown there.
const roomFor = (view, megas) => [view, megas.find((m) => m.ws.id === state.current)?.mega].filter(Boolean);
// parts: the room as the Room button was drawn for it (never read again at the click: a press holds the redraw, so the mega
// tab shown can change under a button that still names another room; MT-Ship4 T11)
function openBubble(parts) {
  return openPage('bubble.html', '?door=mtdoor:', '#room=' + parts.map(encodeURIComponent).join('/'));
}
// Whether a room has something in it (manager 16:39, MT-Check R2): a room kept on disk with a thing or a line in it, else a note
// (not MEGATAB.md) or a model in its folder to make it from. Asked of the helper in the background. It decides Room for a
// space's own room, where "‹" may step and which crumbs are buttons; a mega tab's Room shows always (roomShown, T11).
const roomHas = new Map(); // key -> { has, at, asking }
const ROOM_HAS_MS = 4000;
async function askRoomHas(space, folder) {
  const ask = (m) => chrome.runtime.sendNativeMessage(BUBBLE_HOST, m).then((r) => { if (!r || r.error) throw Object.assign(new Error(r?.message || 'no answer'), { code: r?.error }); return r; });
  const at = { space, ...(folder ? { folder } : {}) };
  const full = (doc) => (doc?.nodes || []).some((n) => n?.x3d?.kind !== 'sketch' || (n.x3d.strokes || []).length > 0);
  try {
    const r = await ask({ type: 'roomget', ...at });
    if (r.doc) return full(r.doc);
  } catch { /* an older helper or none keeps no rooms on disk */ }
  // a room kept in the browser (an older helper, or none; bubble-store.js) is copied to disk on its first read
  const kept = 'bubble:' + [space, folder].filter(Boolean).join('/');
  try { const d = (await chrome.storage.local.get(kept))[kept]; if (d) return full(d); } catch { /* no storage: the folder decides */ }
  try {
    const list = await ask({ type: 'list', space });
    const files = (folder ? (list.folders || []).find((f) => f.folder === folder)?.files : list.files) || [];
    if (files.some((f) => /\.md$/i.test(f.file) && !/(^|\/)MEGATAB\.md$/i.test(f.file))) return true;
    const m = await ask({ type: 'models', ...at }).catch(() => null);
    return !!m?.models?.some((x) => /\.glb$/i.test(x.file));
  } catch { return false; }
}
// The answer kept for a room (space, or space/folder); an old or missing one is asked again in the background
function hasRoom(space, folder) {
  const key = space + '/' + (folder || ''), e = roomHas.get(key);
  if (!e || (!e.asking && Date.now() - e.at > ROOM_HAS_MS)) {
    const was = e?.has ?? false;
    roomHas.set(key, { has: was, at: e?.at ?? 0, asking: true });
    askRoomHas(space, folder).then((has) => {
      roomHas.set(key, { has, at: Date.now(), asking: false });
      if (has !== was) render();
    });
  }
  return roomHas.get(key).has;
}
// A mega tab shown here always has Room, and it opens that mega tab's own room, empty or not: the panel's New note writes to
// the space, so a blank mega tab would never get one (manager 19:3x, MT-Check5 R6 blocker 1, MT-Ship4 T11). A space with
// none of its mega tabs shown has Room only when its own room has something in it (T7 stays there).
function roomShown(view, megas) {
  const [space, folder] = roomFor(view, megas);
  if (!space) return false;
  if (folder) { unwatchRoom(); return true; }
  const has = hasRoom(space, folder);
  if (has) unwatchRoom(); else watchRoom(space);
  return has;
}
// While the room "Room" would open is empty, the panel hears the space's folder (the helper's watch, the Board's own) and
// asks again on each change: his first note there brings Room within a moment, with no polling. Nothing is heard once Room
// shows, or when the panel closes (the port ends with the page). With no helper the watch is not retried for 30 s.
let roomWatch = null; // { space, port }
const watchFailed = new Map(); // space -> time
function watchRoom(space) {
  if (roomWatch?.space === space || Date.now() - (watchFailed.get(space) || 0) < 30000) return;
  unwatchRoom();
  let port;
  try { port = chrome.runtime.connectNative(BUBBLE_HOST); } catch { watchFailed.set(space, Date.now()); return; }
  const w = { space, port };
  roomWatch = w;
  port.onMessage.addListener((m) => {
    if (m?.type !== 'changed' || m.space !== space) return;
    for (const [k, e] of roomHas) if (k.startsWith(space + '/') && !e.asking) e.at = 0;
    render();
  });
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    if (roomWatch === w) { roomWatch = null; watchFailed.set(space, Date.now()); }
  });
  port.postMessage({ id: 'room-watch', type: 'watch', space });
}
function unwatchRoom() {
  if (!roomWatch) return;
  const { port } = roomWatch;
  roomWatch = null;
  try { port.disconnect(); } catch { /* gone already */ }
}
// Room mode (MT-Join J5): while this window shows the bubble page, the panel shows where he is in it (crumbs, the rooms inside)
// and a click flies the page there by changing its address; Back is the page's own history (one entry per room).
const BUBBLE_HOST = 'com.megatabs.board';
// The 3D room is private until he makes it public: scripts/export-public.sh sets this false and cuts the room's files
const ROOM_ON = true;
const ROOMS_AT_REST = 12;
let bubble = null; // { tabId, room, kids } while the active tab of this window is bubble.html
const bubbleUrl = () => chrome.runtime.getURL('bubble.html');
const roomOfUrl = (u) => {
  const m = (u.split('#')[1] || '').match(/room=([^&]*)/);
  return m ? m[1].split('/').filter(Boolean).map(decodeURIComponent).join('/') : '';
};
let bubbleSeq = 0; // the newest sync wins: an older one that finishes later is dropped
async function syncBubble(reenter = false) {
  const seq = ++bubbleSeq;
  const [t] = await chrome.tabs.query({ windowId, active: true });
  if (seq !== bubbleSeq) return;
  const url = t?.url || t?.pendingUrl || '';
  if (!t || !url.startsWith(bubbleUrl())) {
    if (bubble) { bubble = null; render(); }
    return;
  }
  const room = roomOfUrl(url);
  if (bubble && bubble.tabId === t.id && bubble.room === room) {
    if (reenter && bubble.left) { bubble.left = false; render(); }
    return;
  }
  const [space, folder] = room.split('/');
  let kids = [];
  // The host lists a space and one folder level below it: a space's rooms are its folders; a mega tab's room has none inside
  if (space && !folder) {
    try {
      const r = await chrome.runtime.sendNativeMessage(BUBBLE_HOST, { type: 'list', space });
      // Most recently changed first (the newest file in each room), so the 12 shown at rest are the live ones (MT-Bridge call 1)
      const last = (x) => Math.max(0, ...(x.files || []).map((f) => f.mtime || 0));
      kids = (r?.folders || []).slice().sort((a, b) => last(b) - last(a) || a.folder.localeCompare(b.folder)).map((x) => x.folder);
    } catch { /* files are off: crumbs only */ }
  }
  if (seq !== bubbleSeq) return;
  // The rooms this tab went through, as the panel saw them: a step back pops, a new room pushes (‹ at the top leaves room mode)
  const trail = bubble && bubble.tabId === t.id ? bubble.trail.slice() : [];
  if (trail.length > 1 && trail[trail.length - 2] === room) trail.pop();
  else if (trail[trail.length - 1] !== room) trail.push(room);
  bubble = { tabId: t.id, room, kids, trail, left: false };
  render();
}
// The panel can always be left (MT-Check Q2, manager 15:25): a rail click, or ‹ with no room before, shows the normal panel;
// the room tab stays as it is. Bringing the room tab forward again brings room mode back.
function leaveRoom() {
  if (!bubble) return;
  bubble.left = true;
  render();
}
const goRoom = (key) => chrome.tabs.update(bubble.tabId, { url: bubbleUrl() + '?door=mtdoor:#room=' + key.split('/').map(encodeURIComponent).join('/') });
function roomSection(view) {
  const parts = bubble.room.split('/').filter(Boolean);
  const crumbs = el('nav', { class: 'room-crumbs', 'aria-label': tr('roomWhere') },
    el('button', { class: 'quiet room-back', type: 'button', title: tr('roomBack'), 'aria-label': tr('roomBack'), onclick: () => { // a step back only to an earlier room of the space the rail shows; else the normal panel (manager 15:42)
      // ‹ never steps into an empty room (manager 16:39, MT-Check R2): back to the earlier room only when it has something in
      // it, else room mode is left and the room tab stays as it is
      const prev = bubble.trail[bubble.trail.length - 2];
      if (!prev || prev.split('/')[0] !== view) { leaveRoom(); return; }
      const tabId = bubble.tabId;
      askRoomHas(...prev.split('/')).then((has) => {
        if (!bubble || bubble.tabId !== tabId) return;
        if (has) chrome.tabs.sendMessage(tabId, { type: 'bubble-back' }).catch(() => {}); else leaveRoom();
      });
    } }, '‹'),
    ...parts.flatMap((p, i) => [
      i ? el('span', { class: 'sep', 'aria-hidden': 'true' }, '›') : null,
      i === parts.length - 1
        ? el('b', { class: 'here', 'aria-current': 'location' }, p)
        // a crumb whose room is empty is plain text: same words, nothing to click (manager 18:49, T7)
        : !hasRoom(...parts.slice(0, i + 1)) ? el('span', { class: 'crumb-plain', 'data-room': parts.slice(0, i + 1).join('/') }, p)
        : el('button', { class: 'quiet crumb', type: 'button', 'data-room': parts.slice(0, i + 1).join('/'), onclick: () => goRoom(parts.slice(0, i + 1).join('/')) }, p),
    ]));
  const box = el('section', { class: 'space room-mode' }, crumbs);
  if (bubble.kids.length) {
    // At most ROOMS_AT_REST squares at rest; a quiet "+N" shows the rest in place (MT-Bridge call 1: less to hold in his head)
    const shown = bubble.allKids ? bubble.kids : bubble.kids.slice(0, ROOMS_AT_REST);
    const more = bubble.kids.length - shown.length;
    box.append(el('div', { class: 'space-head' }, el('span', {}, tr('roomsInside'))),
      el('div', { class: 'room-kids' }, ...shown.map((k) => el('button', { class: 'room-kid', type: 'button', 'data-room': bubble.room + '/' + k, title: k, onclick: () => goRoom(bubble.room + '/' + k) }, k)),
        more > 0 ? el('button', { class: 'quiet room-more', type: 'button', onclick: () => { bubble.allKids = true; render(); } }, tr('roomsMore', String(more))) : null));
  }
  return box;
}
function compassIcon() {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '15');
  svg.setAttribute('height', '15');
  svg.setAttribute('aria-hidden', 'true');
  const c = document.createElementNS(NS, 'circle');
  for (const [k, v] of [['cx', 8], ['cy', 8], ['r', 6.5], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', 1.3]]) c.setAttribute(k, v);
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', 'M10.4 5.6 8.9 8.9 5.6 10.4 7.1 7.1Z');
  p.setAttribute('fill', 'currentColor');
  svg.append(c, p);
  return svg;
}

// ---------------------------------------------------------------- Spaces

function groups() {
  const spaces = new Map();
  const open = [];   // default-named workspaces, shown by their window's tab title
  for (const ws of state.workspaces) {
    if (isDefaultName(ws.name)) { open.push(ws); continue; }
    const { space, mega } = split(ws.name);
    if (!spaces.has(space)) spaces.set(space, []);
    spaces.get(space).push({ ws, mega });
  }
  return { spaces, open };
}

// Every space the panel can name: those with mega tabs, then folders with none, then a picked empty one
function spaceNames(spaces) {
  const names = [...spaces.keys()];
  for (const s of info?.spaces || []) if (!names.includes(s.name)) names.push(s.name);
  if (viewPick && !names.includes(viewPick)) names.push(viewPick);
  return names;
}

// The space shown: one picked that is still empty, else the window's, else the first
function viewedSpace(spaces, names) {
  if (viewPick && names.includes(viewPick)) return viewPick;
  const cur = state.workspaces.find((w) => w.id === state.current);
  if (cur && !isDefaultName(cur.name)) return split(cur.name).space;
  return names[0] || null;
}

// A click on a space: its last used mega tab is shown, or, with none, its mega tabs are listed to choose from
async function swap(name, view) {
  field = null;
  palette = false;
  if (bubble) bubble.left = true; // a rail click in room mode shows the normal panel (the room tab stays)
  if (name === view) return render();
  let r = null;
  await act(async () => { r = await mega('swapSpace', { windowId, space: name }); });
  if (r) viewPick = r.wsId ? null : name;
  render();
}

async function newSpace(name) {
  field = null;
  viewPick = null;
  await act(async () => {
    const r = await mega('newSpace', { windowId, name });
    if (r?.files === false && info) info.files = false;
  });
}

async function renameSpace(from, to) {
  field = null;
  await act(async () => {
    const r = await mega('renameSpace', { space: from, to });
    if (viewPick === from) viewPick = r.space;
    if (r?.files === false && info) info.files = false;
    await loadInfo();
  });
}

// His colour or label for a space. Not behind act(): a label typed and then a colour clicked are two quick
// changes, and the second must not be dropped because the first is still being saved.
async function setStyle(space, patch) {
  try {
    await mega('setSpaceStyle', { space, ...patch });
  } catch (e) {
    error = String(e?.message || e);
  }
  await refresh();
}

function colorCard(view) {
  const current = hueOf(view);
  const swatches = el('div', { class: 'swatches', role: 'radiogroup', 'aria-label': tr('spaceColor') },
    ...[...HUES, 'none'].map((h) => el('button', {
      class: 'sw' + (h === 'none' ? ' none' : ''), type: 'button', role: 'radio', 'data-hue': h === 'none' ? null : h, 'data-pick': h,
      'aria-checked': String(h === current), title: tr(HUE_TEXT[h]), 'aria-label': tr(HUE_TEXT[h]),
      onclick: () => setStyle(view, { color: h === 'none' ? '' : h }),
    })));
  const input = el('input', { class: 'inline mood-input', placeholder: tr('moodLabel'), 'aria-label': tr('moodLabel'), maxlength: '24' });
  input.value = moodOf(view);
  input.addEventListener('change', () => {
    const v = input.value.trim();
    const suggestion = MOOD_TEXT[hueOf(view)] ? tr(MOOD_TEXT[hueOf(view)]) : '';
    // what the suggestion says is not stored: it follows the colour; anything else (or nothing) is his
    setStyle(view, { label: v && v === suggestion ? null : v });
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') input.blur();
    if (e.key === 'Escape') { e.stopPropagation(); palette = false; render(); root.querySelector('.dot')?.focus(); }
  });
  return el('div', { class: 'mood-card' }, swatches, input);
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && palette && !e.target.closest?.('input.inline')) { palette = false; render(); root.querySelector('.dot')?.focus(); }
  // Up and Down walk the side buttons
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.altKey && document.activeElement?.closest?.('#rail')) {
    const items = [...rail.querySelectorAll('.swap')];
    const i = items.indexOf(document.activeElement);
    if (i >= 0) {
      e.preventDefault();
      items[Math.max(0, Math.min(items.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))].focus();
    }
  }
});

function startRename(name) {
  palette = false;
  field = { renaming: name, adding: false };
  render();
}

// The side swap: a button for each space, then New space and All spaces
function renderRail(names, view) {
  rail.replaceChildren(...names.map((name) => el('button', {
    class: 'swap' + (name === view ? ' current' : ''), type: 'button', 'data-space': name, 'data-hue': hueOf(name),
    'aria-current': name === view ? 'true' : null, title: tr('showSpace', spaceLabel(name)),
    // The first click switches and draws again, so the second lands on a new button: its click count says it is the second
    onclick: (e) => (e.detail >= 2 ? startRename(name) : swap(name, view)),
    onkeydown: (e) => { if (e.key === 'F2') { e.preventDefault(); startRename(name); } },
  },
    el('span', { class: 'disc', 'aria-hidden': 'true' }, [...spaceLabel(name).trim()][0]?.toUpperCase() || '?'),
    el('span', { class: 'nm' }, spaceLabel(name)))));
  rail.append(
    el('button', { class: 'swap plain add', type: 'button', title: tr('newSpaceItem'), 'aria-label': tr('newSpaceItem'), onclick: () => { palette = false; field = { renaming: null, adding: true }; render(); } },
      el('span', { class: 'disc', 'aria-hidden': 'true' }, '+')),
    el('button', { class: 'swap plain all', type: 'button', title: tr('allSpaces'), 'aria-label': tr('allSpaces'), onclick: () => openHome() },
      el('span', { class: 'disc', 'aria-hidden': 'true' }, '⋯')));
}

// The line where a space's name is typed: a new one, or a new name for the one on the side
function fieldEl() {
  if (!field) return null;
  const cancel = () => { field = null; render(); };
  const box = el('div', { class: 'space-field' });
  box.append(field.renaming
    ? nameInput(tr('spaceName'), field.renaming, (v) => renameSpace(field.renaming, v), cancel)
    : nameInput(tr('newSpaceName'), '', newSpace, cancel));
  return box;
}

function modeSwitch(view) {
  const set = (m) => { if (mode === m) return; mode = m; chrome.storage.local.set({ megaPanelMode: m }); render(); };
  // Tabs | Notes on the left; on the right a quiet Back to the mega tab shown before this one (any space, nothing reloads)
  return el('div', { class: 'mode-bar' },
    el('div', { class: 'modes', role: 'group', 'aria-label': tr('viewLabel') },
      el('button', { class: 'mode tabs', type: 'button', 'aria-pressed': String(mode === 'tabs'), onclick: () => set('tabs') }, tr('modeTabs')),
      el('button', { class: 'mode notes', type: 'button', 'aria-pressed': String(mode === 'notes'), title: tr('notesHereTitle', spaceLabel(view)), onclick: () => set('notes') }, tr('roomNotes'))),
    state.back ? el('button', { class: 'quiet back', type: 'button', title: tr('backTitle', labelOf(state.back)), 'aria-label': tr('backTitle', labelOf(state.back)), onclick: () => { keptDone(); act(() => send({ type: 'back', windowId })); } }, tr('backBtn')) : null);
}

// Notes in the panel: the Board page itself, in compact mode (?compact=1), with the how-it-works file of the mega tab
// shown now open in it. The frame is kept, not rebuilt, so typing in it survives a redraw of the panel.
function syncNotes(view, megas) {
  const on = mode === 'notes' && !!view;
  document.body.classList.toggle('notes', on);
  if (!on) {
    frame?.remove();
    frame = null;
    return;
  }
  const cur = megas.find((m) => m.ws.id === state.current);
  const url = chrome.runtime.getURL('board.html') + '?space=' + encodeURIComponent(view) + '&compact=1'
    + (cur ? '#' + encodeURIComponent(cur.mega) + '/MEGATAB.md' : '');
  if (!frame) {
    frame = el('iframe', { id: 'notes-frame' });
    col.append(frame);
  }
  frame.title = tr('notesHereTitle', spaceLabel(view));
  if (frame.dataset.url !== url) {
    frame.dataset.url = url;
    frame.src = url;
  }
}

// "Space · Mega tab" of a workspace, or its page title when the engine named it
function labelOf(ws) {
  if (isDefaultName(ws.name)) return titles[ws.id] || tr('emptyWindow');
  const { space, mega } = split(ws.name);
  return space === GENERAL ? mega : `${space}${SEP}${mega}`;
}

// Tabs closed while this space was shown: one click opens the tab again in the mega tab it was closed in
function closedSection(view) {
  const list = closed[view] || [];
  if (!list.length) return null;
  const shown = closedAll ? list : list.slice(0, CLOSED_SHOWN);
  const box = el('section', { class: 'closed', 'aria-labelledby': 'closed-title' },
    el('h2', { id: 'closed-title' }, tr('closedHead')),
    ...shown.map((e) => {
      const label = e.title || e.url;
      return el('button', {
        class: 'closed-row', type: 'button', 'data-id': e.id, title: `${label}\n${e.url}`,
        'aria-label': tr('closedReopen', label, e.mega),
        onclick: () => act(() => mega('reopenClosed', { windowId, id: e.id })),
      }, el('span', { class: 'ct' }, label), el('span', { class: 'cm' }, e.mega));
    }));
  if (list.length > CLOSED_SHOWN) {
    box.append(el('button', { class: 'quiet closed-more', type: 'button', 'aria-expanded': String(closedAll), onclick: () => { closedAll = !closedAll; render(); } },
      closedAll ? tr('closedFewer') : tr('closedMore', String(list.length))));
  }
  return box;
}

// The notes of a mega tab, asked of the helper (its `list`) in the background and kept a few seconds, as hasRoom does.
// No helper, or a mega tab with no folder: no notes, and the pages still show.
const notesKept = new Map(); // "space/mega" -> { notes, at, asking }
const NOTES_MS = 4000;
function notesFor(space, mega) {
  if (space === GENERAL || !mega) return [];
  const key = space + '/' + mega, e = notesKept.get(key);
  if (!e || (!e.asking && Date.now() - e.at > NOTES_MS)) {
    const was = e?.notes ?? [];
    notesKept.set(key, { notes: was, at: e?.at ?? 0, asking: true });
    chrome.runtime.sendNativeMessage(BUBBLE_HOST, { type: 'list', space })
      .then((r) => (r && !r.error ? PanelList.notesOf(r, mega) : []), () => [])
      .then((notes) => {
        notesKept.set(key, { notes, at: Date.now(), asking: false });
        if (JSON.stringify(notes) !== JSON.stringify(was)) render();
      });
  }
  return notesKept.get(key).notes;
}

// The open mega tab's one list (panel switch on): notes, then pages, then "N closed". One line each, nothing under a page.
function megaList(view, ws, megaName) {
  const gone = PanelList.closedOf(closed, view, ws.id);
  const items = PanelList.build({ notes: notesFor(view, megaName), pages, closed: gone, open: closedOpen });
  const done = () => { if (inDrawer) tellDrawer('done'); };
  const row = (item) => {
    if (item.kind === 'note') {
      return el('button', {
        class: 'item note', type: 'button', 'data-file': item.file, title: item.file,
        onclick: () => openPage('board.html', '?space=' + encodeURIComponent(view), '#' + encodeURIComponent(item.folder) + '/' + encodeURIComponent(item.file)).then(done, (e) => { error = String(e?.message || e); render(); }),
      }, el('span', { class: 'it' }, item.title));
    }
    if (item.kind === 'page') {
      return el('button', {
        class: 'item page' + (item.active ? ' active' : ''), type: 'button', 'data-tab': String(item.id), title: item.url,
        'aria-current': item.active ? 'page' : null,
        onclick: () => chrome.tabs.update(item.id, { active: true }).then(done, (e) => { error = String(e?.message || e); render(); }),
      }, el('span', { class: 'it' }, item.title));
    }
    if (item.kind === 'closed') {
      return el('button', {
        class: 'item fold', type: 'button', 'aria-expanded': String(item.open),
        onclick: () => { closedOpen = !closedOpen; render(); },
      }, el('span', { class: 'it' }, tr('closedFold', String(item.count))));
    }
    const label = item.title || item.url;
    return el('button', {
      class: 'item closed-page', type: 'button', 'data-id': item.id, title: `${label}\n${item.url}`,
      'aria-label': tr('closedReopen', label, item.mega),
      onclick: () => act(() => mega('reopenClosed', { windowId, id: item.id })),
    }, el('span', { class: 'it' }, label));
  };
  return el('div', { class: 'mega-list', 'data-mega': megaName }, ...items.map(row));
}

// A narrow panel (Chrome's side panel sits near 360 px): where the space's name would be cut short, Room shows its compass
// alone; the word stays in its tooltip and its accessible name (manager 20:00, MT-Check6 R12 #4, MT-Ship4 T14)
function fitHead(head) {
  if (!head?.isConnected) return;
  head.classList.remove('narrow');
  const n = head.querySelector('.sname');
  if (n && head.querySelector('.compass') && n.scrollWidth > n.clientWidth + 1) head.classList.add('narrow');
}
addEventListener('resize', () => fitHead(root.querySelector('section.space > .space-head')));
function spaceSection(view, megas) {
  const mood = moodOf(view);
  const head = el('div', { class: 'space-head' },
    el('div', { class: 'who' },
      el('button', {
        class: 'dot', type: 'button', 'data-hue': hueOf(view), 'aria-expanded': String(palette), title: tr('spaceColor'), 'aria-label': tr('spaceColor'),
        onclick: () => { palette = !palette; render(); if (palette) root.querySelector('.sw[aria-checked="true"]')?.focus(); },
      }),
      el('span', { class: 'sname' }, spaceLabel(view)),
      mood ? el('span', { class: 'mood' }, mood) : null),
    el('div', { class: 'tools' },
      !ROOM_ON || !roomShown(view, megas) ? null : el('button', { class: 'quiet compass', type: 'button', title: tr('compassOpen'), 'aria-label': tr('compassOpen'), onclick: ((parts) => () => openBubble(parts))(roomFor(view, megas)) }, compassIcon(), el('span', {}, tr('roomButton'))),
      el('button', { class: 'quiet board', type: 'button', title: tr('boardOpen', spaceLabel(view)), onclick: () => openBoard(view) }, tr('board')),
      el('button', { class: 'quiet settings', type: 'button', title: tr('settingsOpen'), onclick: () => openPage('settings.html') }, tr('settingsPage'))));
  queueMicrotask(() => fitHead(head)); // once it is in the page
  const box = el('section', { class: 'space' }, head, modeSwitch(view));
  if (palette) box.append(colorCard(view));
  if (mode === 'notes') return box;   // the Board fills the rest of the panel (syncNotes)

  const spaceIds = megas.map((m) => m.ws.id);
  // A space with mega tabs but none shown: they are the choices, and nothing has been opened
  if (megas.length && !megas.some((m) => m.ws.id === state.current)) box.append(el('p', { class: 'dim pick' }, tr('pickMega')));
  for (const { ws, mega } of megas) {
    box.append(megaRow(ws, view, mega, mega, spaceIds));
    const cards = askCards(view, mega);
    if (cards) box.append(cards);
    // Panel switch on: the open mega tab's one list under its row, and no how-it-works line
    if (panelOne) {
      if (ws.id === state.current && editing?.wsId !== ws.id) box.append(megaList(view, ws, mega));
      if (ws.id === state.current) appendKept(box);
      continue;
    }
    // The current mega tab's workflow text, quiet and short, under its row (Settings can hide it)
    const text = showHow && ws.id === state.current && editing?.wsId !== ws.id ? how.get(ws.name) : '';
    if (text) box.append(el('div', { class: 'how', title: text }, text));
    if (ws.id === state.current) appendKept(box);
  }
  sortable(box);

  const adding = editing && editing.space === view && editing.wsId === null;
  if (adding) box.append(nameInput(tr('newMegaName'), '', (v, how) => createMega(view, v, how)));
  else if (!megas.length) {
    box.append(el('p', { class: 'empty' }, tr('noMegas') + ' ',
      el('button', { class: 'quiet add', type: 'button', onclick: () => { editing = { space: view, wsId: null }; render(); } }, tr('newMega'))));
  } else {
    box.append(el('button', { class: 'quiet add', type: 'button', onclick: () => { editing = { space: view, wsId: null }; render(); } }, tr('newMega')));
  }
  const gone = panelOne ? null : closedSection(view);   // switch on: closed tabs are the open mega tab's "N closed" row
  if (gone) box.append(gone);
  return box;
}

// Under the mega tab just opened, once: the tabs that were in the window moved out of sight, they were not closed (C75 F9).
// Only when there is somewhere to go Back to, which is where they are.
function appendKept(box) {
  if (keptSeen || !state.back) return;
  keptShown = true;
  box.append(el('p', { class: 'dim kept', role: 'status' }, tr('keptHint')));
}

// A name is being typed: a redraw would take it away
const typing = () => !!editing || !!field || palette || askTyping();

// Where the keyboard focus is, so a redraw does not lose it
function focusKey() {
  const a = document.activeElement;
  if (!a || !shell.contains(a) || a.tagName === 'INPUT') return null;
  const swapBtn = a.closest('.swap');
  if (swapBtn) return swapBtn.dataset.space ? `.swap[data-space="${CSS.escape(swapBtn.dataset.space)}"]` : (swapBtn.classList.contains('add') ? '.swap.add' : '.swap.all');
  if (a.classList.contains('dot')) return '.dot';
  if (a.classList.contains('sw')) return `.sw[data-pick="${a.dataset.pick}"]`;
  if (a.classList.contains('mode')) return a.classList.contains('notes') ? '.mode.notes' : '.mode.tabs';
  const row = a.closest('.mega[data-id]');
  if (row) return `.mega[data-id="${row.dataset.id}"] .${a.classList.contains('close') ? 'close' : 'name'}`;
  if (a.classList.contains('add')) return '.add';
  if (a.classList.contains('back')) return '.back';
  if (a.classList.contains('closed-more')) return '.closed-more';
  if (a.classList.contains('closed-row')) return `.closed-row[data-id="${a.dataset.id}"]`;
  if (a.classList.contains('item')) {
    if (a.dataset.file) return `.item.note[data-file="${CSS.escape(a.dataset.file)}"]`;
    if (a.dataset.tab) return `.item.page[data-tab="${a.dataset.tab}"]`;
    if (a.classList.contains('fold')) return '.item.fold';
    if (a.dataset.id) return `.item.closed-page[data-id="${CSS.escape(a.dataset.id)}"]`;
  }
  return null;
}
function restoreFocus(key) {
  if (key) shell.querySelector(key)?.focus();
}

// A press in the panel holds the redraw until its release: render() replaces every node, and a button replaced between press
// and release never gets its click (a tab loading elsewhere swallowed a click on Room: MT-Ship2 T0). The owed redraw runs right
// after the click. A release that never arrives (pointer let go outside, window left) frees it after 5 s or on blur. A row
// being dragged is never redrawn under the pointer: the hold lasts while the drag is on, and the drop refreshes (as before).
let pressed = false, redrawOwed = false, pressTimer = 0;
function releasePress() {
  if (!pressed) return;
  pressed = false;
  clearTimeout(pressTimer);
  if (redrawOwed && !drag?.on) { redrawOwed = false; setTimeout(render, 0); }
}
const holdFor = () => { clearTimeout(pressTimer); pressTimer = setTimeout(() => (drag?.on ? holdFor() : releasePress()), 5000); };
document.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  pressed = true;
  holdFor();
}, true);
for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, releasePress, true);
addEventListener('blur', releasePress);

function render() {
  if (pressed) { redrawOwed = true; return; }
  const key = focusKey();
  root.replaceChildren();
  rail.replaceChildren();
  if (!state) return;
  const { spaces, open } = groups();
  const names = spaceNames(spaces);
  const view = viewedSpace(spaces, names);
  col.dataset.hue = view ? hueOf(view) : 'none';
  renderRail(names, view);
  const fieldNode = fieldEl();
  // Room mode: where he is in the room, only while the rail shows the room's own space (rail and crumbs always agree).
  // A room with rooms inside shows them; a room with none keeps its crumbs over the normal body, never an empty one (MT-Check Q2)
  const roomOn = bubble && !bubble.left && bubble.room.split('/')[0] === view;
  if (roomOn && bubble.kids.length) {
    syncNotes(null, []);
    root.append(roomSection(view));
    const inRoom = askRows(view, spaces.get(view) || []);
    if (inRoom) root.append(inRoom);
    const looseInRoom = looseAsks();
    if (looseInRoom) root.append(looseInRoom);
    if (error) root.append(el('div', { class: 'error', role: 'alert' }, error));
    restoreFocus(key);
    return;
  }
  if (roomOn) root.append(roomSection(view));

  if (view) {
    if (fieldNode) root.append(fieldNode);
    root.append(spaceSection(view, spaces.get(view) || []));
  } else {
    root.append(el('section', { class: 'space' },
      el('div', { class: 'space-head' }, el('span', {}, tr('spaces'))),
      el('p', { class: 'empty' }, tr('noSpaces') + ' ',
        el('button', { class: 'quiet add', type: 'button', onclick: () => { field = { renaming: null, adding: true }; render(); } }, tr('newSpace')))));
    if (fieldNode) root.firstChild.append(fieldNode);
  }
  syncNotes(view, view ? (spaces.get(view) || []) : []);
  if (mode === 'notes' && view) {
    // the Board fills the rest of the panel: only an error is drawn above it
    if (error) root.append(el('div', { class: 'error', role: 'alert' }, error));
    restoreFocus(key);
    return;
  }
  if (open.length) {
    const box = el('section', { class: 'space open' }, el('div', { class: 'space-head' }, el('span', {}, tr('openWindows'))));
    for (const ws of open) box.append(megaRow(ws, GENERAL, '', titles[ws.id] || tr('emptyWindow'), null));
    root.append(box);
  }
  const loose = looseAsks();
  if (loose) root.append(loose);
  if (state.deleted?.length) {
    root.append(el('button', { class: 'quiet', type: 'button', onclick: () => act(() => send({ type: 'undoDelete' })) }, tr('undoClose')));
  }
  if (!introSeen && view) {
    root.append(el('p', { class: 'dim intro' }, tr('intro')));
  }
  if (info && info.files === false) {
    root.append(el('p', { class: 'dim files-off' }, tr('filesOffLead') + ' ',
      el('button', { class: 'quiet', type: 'button', onclick: () => openHome('#setup') }, tr('setUp'))));
  }
  if (error) root.append(el('div', { class: 'error', role: 'alert' }, error));
  restoreFocus(key);
}

// ---------------------------------------------------------------- Drawer mode

// This page as the whole panel slid out of the edge of a web page (edge-content.js, size drawer, ?drawer=1 in a frame).
// Everything above works as in Chrome's side panel; two things are added. "Keep open" and Settings sit at the foot of
// the spaces column, a spot that never moves however long the lists grow. And the page tells the frame's owner when
// to take it away: Esc, the pointer leaving it, a choice made. Only the fact is sent, to the page that framed it.
const inDrawer = new URLSearchParams(location.search).get('drawer') === '1' && window.top !== window;
const tellDrawer = (megaDrawer) => { try { parent.postMessage({ megaDrawer }, '*'); } catch { /* the page is gone */ } };

function footIcon(d) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  for (const [k, v] of [['viewBox', '0 0 16 16'], ['width', '16'], ['height', '16'], ['aria-hidden', 'true'], ['fill', 'none'],
    ['stroke', 'currentColor'], ['stroke-width', '1.5'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round']]) svg.setAttribute(k, v);
  for (const x of d) {
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', x);
    svg.append(p);
  }
  return svg;
}

function drawerChrome() {
  document.body.classList.add('drawer');
  const foot = el('div', { id: 'drawer-foot' },
    // Chrome's own side panel, so the panel stays while he works. Called in this very click, not through the worker:
    // sidePanel.open() needs the gesture, and this frame is where the gesture is. The drawer is told to go only once Chrome
    // has answered: going removes this frame, and a call still on its way from a removed frame is lost.
    el('button', { class: 'foot keep', type: 'button', onclick: () => {
      chrome.sidePanel.open({ windowId }).then(() => tellDrawer('done'), (e) => { error = String(e.message || e); render(); });
    } }, el('span', { class: 'foot-ic' }, footIcon(['M2.5 3.5h11v9h-11z', 'M10 3.5v9'])), el('span', { class: 'foot-nm' }, tr('keepOpen'))),
    el('button', { class: 'foot settings', type: 'button', title: tr('settingsOpen'), onclick: () => {
      openPage('settings.html').then(() => tellDrawer('done'), (e) => { error = String(e.message || e); render(); });
    } }, el('span', { class: 'foot-ic' }, footIcon(['M8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z', 'M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4'])), el('span', { class: 'foot-nm' }, tr('settingsPage'))));
  document.body.append(foot);
  // Captured before the panel's own handlers: an Esc that ends typing a name stays with the name
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !typing() && !(e.target instanceof HTMLInputElement)) tellDrawer('esc'); }, true);
  document.documentElement.addEventListener('mouseleave', () => tellDrawer('out'));
  document.documentElement.addEventListener('mouseenter', () => tellDrawer('in'));
}

(async () => {
  localize();
  if (inDrawer) drawerChrome();
  // The browser window this panel belongs to. A test opens the page elsewhere and says which with ?window=.
  windowId = Number(new URLSearchParams(location.search).get('window')) || (await chrome.windows.getCurrent()).id;
  // Stay current: storage changes on every switch/create/delete; tab counts change with tabs.
  // The record of what each tab was (megaTabs, megatabs.js) changes as pages load: it is not a reason to draw again
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'session' && Object.keys(changes).every((k) => k === 'megaTabs')) return;
    if (!typing()) refresh();
  });
  for (const ev of [chrome.tabs.onCreated, chrome.tabs.onRemoved, chrome.windows.onFocusChanged]) {
    ev.addListener(() => { if (!typing()) refresh(); });
  }
  // Window titles change as pages load; refresh quietly after they settle.
  let titleTimer;
  chrome.tabs.onUpdated.addListener((_id, change) => {
    if (!change.title) return;
    clearTimeout(titleTimer);
    titleTimer = setTimeout(() => { if (!typing()) refresh(); }, 400);
  });
  await send({ type: 'seed' }).catch(() => {});   // first run only: the Me starter space
  await Promise.all([refresh(), loadInfo()]);
  render();
  // Room mode follows the active tab of this window and the bubble page's address (a hash change arrives as a url change)
  chrome.tabs.onActivated.addListener((x) => { if (x.windowId === windowId) syncBubble(true); });
  // The page marked as the one in front follows the window (panel switch on; a moved tab changes the order too)
  for (const ev of [chrome.tabs.onActivated, chrome.tabs.onMoved]) ev.addListener(() => { if (panelOne && !typing()) refresh(); });
  chrome.tabs.onUpdated.addListener((_id, change, tab) => { if (change.url && tab.windowId === windowId) syncBubble(); });
  chrome.tabs.onRemoved.addListener(() => syncBubble());
  syncBubble();
  loadAsks();
  setInterval(loadAsks, 3000);
  // After the extension reloads itself in development, this page's connection is gone: reload it.
  setInterval(() => { if (!chrome.runtime?.id) location.reload(); }, 1000);
})();
