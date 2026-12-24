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
let tourWaits = null;   // the first-run tour, while there is no space to point at
let windowId = null;
let state = null;
let busy = false;
let editing = null;   // { space, wsId|null } while a name input is open
let confirmClose = null;
let closeTimer = 0;   // the lapse of the open × ask (restarted once Archive appears, so Tab has time to reach both choices)
let archivable = null; // the mega tab (id) whose × is open and which has a file on disk, so Archive is offered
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
let ownFolder = false; // a notes folder was picked in this browser: files are not off, even with no helper
let info = null;      // what the host knows: { spaces: [{ name, megas, folder }], files: boolean }
let introSeen = true; // the first-run hint is gone after the first switch
let keptSeen = true;  // the one-time "your other tabs are kept" line has been read
let keptShown = false; // that line was on screen this visit: the next switch or Back ends it for good
let closed = {};      // space -> [{ id, ws, mega, url, title, at }]: tabs closed in it, newest first (megatabs.js)
let closedAll = false; // the whole list of the space shown, not its first few
const CLOSED_SHOWN = 5;
let drag = null;      // a mega tab row being dragged
let justDragged = false;
// The panel switch (panel-list.js): Edge reveal on at size drawer. On, the open mega tab holds one list under its row: its
// notes, then its pages, then one "N closed" row; the how-it-works line and Recently closed are not drawn. Off: as before.
let panelOne = false;
let oneOnly = false;  // one place gave the panel this layout (the edge drawer is off): the old layout's controls stay
let pages = [];       // the tabs of the mega tab shown in this window (PanelList.pagesOf), read only while the switch is on
let closedOpen = false; // the "N closed" fold of the open mega tab is opened
let edgeKept = null;    // storage.local megaEdge as read on the last refresh (the panel switch, and its foldLoose)
let looseOpen = false;  // the "Unsorted · N windows" fold is opened (storage.local megaLooseOpen, kept)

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

const megaCall = mega; // megaRow has a parameter named mega
// The × ask lapses by itself after 3 s (again 3 s once Archive is offered)
const lapse = (id) => { clearTimeout(closeTimer); closeTimer = setTimeout(() => { if (confirmClose === id) { confirmClose = null; archivable = null; render(); } }, 3000); };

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
  'My tabs \\d+', 'My tabs', 'Workspace \\d+', 'Workspace', 'Default', 'Recovered', // i18n-ok: engine-made names, matched as data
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
// md files stand under each section in place of the how-it-works text;
// with the switch on, the current mega tab's own md files (its folder in ~/Spaces/<space>/<mega tab>/, not MEGATAB.md) stand under its row
// in place of the how-it-works line; a click opens that file in the Board. OFF unless this extension copy holds panel-sections.json
// { "on": true } (development copies only); off, nothing here runs and the panel is as before.
// F4 (merged forward from panel-sections): the files come from notesFor below, the same helper read and cache as the panel
// switch's one list (PanelList.notesOf: MEGATAB.md and unreadable files never; the host gives them sorted by name).
let sectionsOn = false;
async function loadSectionsSwitch() {
  sectionsOn = await fetch(chrome.runtime.getURL('panel-sections.json'), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => j?.on === true).catch(() => false);
}
function sectionList(space, mega) {
  const files = notesFor(space, mega);
  if (!files.length) return null;
  // each row reads as the Board reads it: the note's title (its heading), the file name on hover
  return el('div', { class: 'sec-files' }, ...files.map(({ file, title }) => el('button', {
    class: 'sec-file', type: 'button', title: file,
    onclick: () => openPage('board.html', '?space=' + encodeURIComponent(space), '#' + encodeURIComponent(mega + '/' + file)),
  }, title)));
}

// the project glance: one quiet strip under the space's head (how it is going: last activity, what moved this week,
// what is open or blocked) and a small marker beside the space's name when something needs the user. Every number comes from the helper's
// `glance` op (the space's files, its HANDOFF/START-HERE, git), never made up here. OFF unless this extension copy holds glance.json
// { "on": true } (development copies only); off, nothing here runs, no helper message is sent and the panel is as before.
// No sound, no desktop notification, no send: a marker only.
let glanceOn = false;
// EDGELINE: while the left-edge pop-up is off or lacks its
// permission, one line on top of the panel turns it on. Chrome asks for <all_urls> only inside a click, so the request is
// the first thing the click does; a deny changes nothing and the line stays (section D, the panel at the left edge).
// edgeLine holds the origins to ask for, or null for no line.
let edgeLine = null;
async function loadEdgeLine() {
  const on = inDrawer ? false : await fetch(chrome.runtime.getURL('edge-left.json'), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => j?.on === true).catch(() => false);
  const s = on ? await mega('edgeState').catch(() => null) : null;
  edgeLine = s && Array.isArray(s.origins) && s.origins.length && !(s.on && s.permission) ? s.origins : null;
}
function edgeLineEl() {
  if (!edgeLine) return null;
  const origins = edgeLine;
  return el('button', { class: 'edge-line', type: 'button', onclick: () => {
    chrome.permissions.request({ origins })
      .then((granted) => granted && mega('setEdge', { on: true, side: 'left', size: 'drawer' }).then(() => { edgeLine = null; return refresh(); }))
      .catch((e) => { error = String(e.message || e); render(); });
  } }, tr('edgeLineOn') || 'Turn on left-edge pop-up');   // i18n-ok: English fallback only; Chrome reads _locales only at extension load: the panel reopened after a pull has the line before a reload
}

// PINHINT: an existing user whose icon is not pinned gets one plain line, once (pin-hint.js). The line stays for this panel session.
let pinLine = false;
async function loadPinLine() { if (!inDrawer && await PinHint.check(chrome)) pinLine = true; }
function pinLineEl() { return pinLine ? el('div', { class: 'pin-line', role: 'note' }, tr('pinHint')) : null; }

async function loadGlanceSwitch() {
  glanceOn = await fetch(chrome.runtime.getURL('glance.json'), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => j?.on === true).catch(() => false);
}
const GLANCE_MS = 5000;
const glanceKept = new Map(); // space -> { g, at, asking }
let glanceView = '';
function glanceFor(space) {
  if (!glanceOn || space === GENERAL || !space) return null;
  glanceView = space;
  const e = glanceKept.get(space);
  if (!e || (!e.asking && Date.now() - e.at > GLANCE_MS)) {
    const was = e?.g ?? null;
    glanceKept.set(space, { g: was, at: e?.at ?? 0, asking: true });
    sendNative(BUBBLE_HOST, { type: 'glance', space })
      .then((r) => (r && !r.error ? r : null), () => null)
      .then((g) => {
        glanceKept.set(space, { g, at: Date.now(), asking: false });
        // `now` moves every time: compare what is drawn, not the clock
        const sig = (x) => JSON.stringify(x && { ...x, now: 0 });
        if (sig(g) !== sig(was)) drawSoon();
      });
  }
  return glanceKept.get(space).g;
}
// What needs the user in this space: the helper's own reasons, and the AI's open asks under it (the same asks the cards below show)
const glanceAlarm = (g, space) => !!g?.alarm || asks.some((a) => a.space === space);
const glanceAgo = (ms) => {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  const rtf = new Intl.RelativeTimeFormat(tr('lang') || undefined, { numeric: 'auto', style: 'narrow' });
  if (s < 3600) return rtf.format(-Math.max(1, Math.round(s / 60)), 'minute');
  if (s < 86400) return rtf.format(-Math.round(s / 3600), 'hour');
  return rtf.format(-Math.round(s / 86400), 'day');
};
function glanceEl(view) {
  const g = glanceFor(view);
  if (!g) return null;
  const parts = [];
  if (g.last) parts.push(el('span', { class: 'g-last', 'data-last': String(g.last) }, tr('glanceLast', glanceAgo(g.last))));
  const recent = g.moved.recent.join('\n');
  if (g.moved.commits) parts.push(el('span', { class: 'g-commits', 'data-commits': String(g.moved.commits), title: recent }, tr('glanceCommits', String(g.moved.commits))));
  if (g.moved.files) parts.push(el('span', { class: 'g-files', 'data-files': String(g.moved.files) }, tr('glanceFiles', String(g.moved.files))));
  if (g.handoff?.open) parts.push(el('span', { class: 'g-open', 'data-open': String(g.handoff.open), title: g.handoff.file }, tr('glanceOpen', String(g.handoff.open))));
  if (g.handoff?.blocked) parts.push(el('span', { class: 'g-blocked', 'data-blocked': String(g.handoff.blocked), title: g.handoff.lines.join('\n') }, tr('glanceBlocked', String(g.handoff.blocked))));
  if (!parts.length) return null;
  return el('p', { class: 'glance dim', 'data-glance': view, 'data-alarm': glanceAlarm(g, view) ? '1' : '0' }, ...parts.flatMap((p, i) => (i ? [' · ', p] : [p])));
}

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
  const { windowWs = {} } = await chrome.storage.session.get('windowWs');
  return titlesOf(await chrome.tabs.query({}), windowWs);
}
function titlesOf(all, windowWs) {
  const stashUrl = chrome.runtime.getURL('stash.html');
  const byWindow = new Map();
  for (const t of all) {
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
  ownFolder = !!(await MegatabsStorage.folderKeep.load().catch(() => null));
  try {
    info = await mega('spaces');
  } catch {
    info = { spaces: [], files: false };
  }
}

// Tabs was chosen elsewhere while the Notes frame holds text not yet saved: dropping the frame would wipe it, so the switch waits for the save
let notesHeld = null;
const notesUnsaved = () => { try { return !!(frame && frame.contentWindow.boardUnsaved?.()); } catch { return false; } };
function holdForNotes() {
  if (notesHeld) return;
  notesHeld = setInterval(() => {
    if (notesUnsaved()) return;
    clearInterval(notesHeld);
    notesHeld = null;
    mode = 'tabs';
    if (state) drawSoon();
  }, 250);
}
let modeHeld = false;   // the stored mode changed while the colour card's label was focused: shown when it loses focus
let modeStamp = 0;   // bumped when the storage listener applies the stored panel mode: a refresh that started earlier never writes an older one over it
// What the panel reads by itself, with no worker: its settings and the tabs of this window
const OWN_KEYS = ['megaIntroSeen', 'megaKeptSeen', 'spaceStyle', 'megaShowHow', 'megaPanelMode', 'megaEdge', 'megaLooseOpen'];
async function loadOwn(stamp) {
  const kept = await chrome.storage.local.get(OWN_KEYS);
  await useOwn(stamp, kept, await chrome.tabs.query({ windowId }));
}
async function useOwn(stamp, kept, tabs) {
  panelOne = PanelList.isOn(kept.megaEdge) || OneList.on || PanelZoom.on;   // one place (one-list.json): the same layout
  oneOnly = OneList.on && !PanelList.isOn(kept.megaEdge);
  edgeKept = kept.megaEdge;
  looseOpen = kept.megaLooseOpen === true;
  pages = panelOne ? PanelList.pagesOf(tabs, chrome.runtime.getURL('stash.html'),
    [chrome.runtime.getURL('bubble.html'), chrome.runtime.getURL('settings.html')]) : [];
  await OneList.sync();
  introSeen = !!kept.megaIntroSeen;
  keptSeen = !!kept.megaKeptSeen;
  styles = kept.spaceStyle && typeof kept.spaceStyle === 'object' ? kept.spaceStyle : {};
  showHow = kept.megaShowHow !== false;
  if (panelOne && !oneOnly) palette = false;   // no colour card with the switch on (the colour is Settings'): a refresh is never held back by it
  if (stamp === modeStamp && !notesHeld) mode = kept.megaPanelMode === 'notes' && !panelOne ? 'notes' : 'tabs';   // switch on: the notes are the one list, never a second Notes view
}

// the first draw comes from storage, so the list is there before a sleeping worker has woken. It has the shape of the
// worker's answer (background.js stateFor), as far as storage and the open windows tell it. null: nothing worth drawing yet.
let saved = false;   // `state` is that first draw, not yet the worker's answer
function savedState(local, session, windows, windowId) {
  const all = Array.isArray(local.workspaces) ? local.workspaces : [];
  if (all.every((w) => isDefaultName(w.name))) return null;
  const { windowWs = {}, prevWs = {} } = session;
  const n = (list) => (Array.isArray(list) ? list.length : 0);
  const current = windowWs[windowId] || null;
  const prev = all.find((w) => w.id === prevWs[windowId]);
  const last = local.deleted?.at?.(-1);
  return {
    workspaces: all.map((w) => {
      const b = local.backup?.[w.id];
      return { ...w, count: n(b?.shown) + n(b?.stash) + n(b?.later), elsewhere: windows.some((x) => x.id !== windowId && x.state !== 'minimized' && windowWs[x.id] === w.id) };
    }),
    current,
    lastNamedWs: all.some((w) => w.id === local.lastNamedWs && !isDefaultName(w.name)) ? local.lastNamedWs : null,
    back: prev && prev.id !== current ? { id: prev.id, name: prev.name } : null,
    deleted: last && last.act !== 0 ? local.deleted.filter((d) => d.act === last.act).map((d) => d.ws.name) : null,
  };
}
// space -> its closed tabs, as the worker's `closed` gives them
function savedClosed(list, workspaces) {
  const out = {};
  for (const e of Array.isArray(list) ? list : []) {
    const ws = workspaces.find((w) => w.id === e.ws);
    if (!ws || isDefaultName(ws.name)) continue;
    const { space, mega } = split(ws.name);
    (out[space] ||= []).push({ ...e, mega });
  }
  return out;
}
// One round of reads, asked for as the page starts (every further round is time the user looks at an empty drawer)
const readSaved = () => Promise.all([
  chrome.storage.local.get([...OWN_KEYS, 'workspaces', 'lastNamedWs', 'backup', 'deleted', 'megaClosed']),
  chrome.storage.session.get(['windowWs', 'prevWs']),
  chrome.windows.getAll({ windowTypes: ['normal'] }),
  chrome.tabs.query({}),
]).catch(() => null);
async function drawSaved(reading) {
  try {
    const [local, session, windows, tabs] = await reading;
    await useOwn(modeStamp, local, tabs.filter((t) => t.windowId === windowId));
    titles = titlesOf(tabs, session.windowWs || {});
    if (!panelOne) await loadHow();   // the drawer's layout has no how-it-works line
    const first = savedState(local, session, windows, windowId);
    // Notes mode waits for the worker: a Board opened on a space that is gone would be taken away again under the user's typing
    if (!first || mode === 'notes') return;
    closed = savedClosed(local.megaClosed, first.workspaces);
    state = first;
    saved = true;
    render();
  } catch { /* no first draw: the worker's answer draws the panel */ }
}
// What is on screen decides, not `saved`: a press holds the redraw, so the click can still land on a row of the first draw
const staleDraw = () => shell.dataset.saved === '1';
const stillThere = async (is) => (await send({ type: 'state', windowId })).workspaces.some(is);
// Until the worker has answered only opening works (and each opening asks the worker first): no close, archive, rename, drag or new name
for (const type of ['pointerdown', 'click', 'dblclick', 'keydown']) {
  shell.addEventListener(type, (e) => {
    if (!staleDraw()) return;
    const opens = type === 'click' && e.detail < 2 && e.target.closest('.mega[data-id], .swap[data-space], .swap.mine, .item.page, .z-go') && !e.target.closest('.close, .asks-count, .ol-unfold');
    if (!opens && !(type === 'keydown' && e.key !== 'F2' && !e.altKey)) e.stopPropagation();
  }, true);
}
async function refresh() {
  if (busy || drag?.on) return;
  const stamp = modeStamp;
  try {
    state = await send({ type: 'state', windowId });
    saved = false;
    // A switch (from here, a key or the menu) ends a space picked on the side: the panel follows the window
    if (lastCurrent !== undefined && state.current !== lastCurrent) { viewPick = null; closedOpen = false; if (PanelZoom.on) PanelZoom.follow(lastCurrent); }
    lastCurrent = state.current;
    titles = await loadTitles();
    await loadHow();
    closed = await mega('closed').catch(() => ({}));
    await loadOwn(stamp);
  } catch (e) {
    error = String(e?.message || e);
  }
  render();
  if (tourWaits && state.workspaces.some((w) => w.id === state.current && !isDefaultName(w.name))) { const go = tourWaits; tourWaits = null; go(true); }
}

// While a switch runs the panel keeps ONE pending action (last wins) for the callers that opt in with
// `queued = { id, fn }`: the closed-tab rows. It runs once, after the refresh that ends busy, only if a row for that id
// is still on screen (a row re-rendered away, a space left, or an already reopened tab drops it silently).
let pending = null;
const closedRowFor = (id) => [...root.querySelectorAll('.closed-row, .closed-page')].find((n) => n.dataset.id === id && n.isConnected);

async function act(fn, queued) {
  if (busy) { if (queued) pending = queued; return; }
  pending = null;
  busy = true;
  document.body.classList.add('busy');
  let failed = '';
  error = '';
  const before = inDrawer || PanelZoom.on ? null : await chrome.windows?.getAll().then((l) => new Set(l.map((w) => w.id)), () => null);
  try { await fn(); if (PanelZoom.on) await PanelZoom.along(); } catch (e) { failed = String(e?.message || e); }
  followInto(before).catch((e) => console.warn('[megatabs] the panel did not open in the new window', e));
  busy = false;
  document.body.classList.remove('busy');
  await refresh();
  // refresh clears the line; a failure of this action stays on screen
  if (failed) { error = failed; render(); }
  // Taken only when idle: a new act() started during the refresh owns the slot and runs it at its own end
  if (!busy && pending) {
    const next = pending;
    pending = null;
    if (closedRowFor(next.id)) {
      await act(next.fn);
      if (failed && !error) { error = failed; render(); }
    }
  }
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
const PANEL = Math.random().toString(36).slice(2);
function nameInput(placeholder, initial, onDone, onCancel) {
  const input = el('input', { class: 'inline', placeholder, 'aria-label': placeholder });
  // the panel or the drawer can close under an open field: the words wait here for the same field opened again; an ended field keeps none.
  // They have one owner: opened in another window's panel they move there, and the field here closes unsaved (one name, one project)
  const keep = 'megaNameKept:' + JSON.stringify([editing, field]);
  const kept = JSON.parse(localStorage.getItem(keep) || 'null')?.[1] ?? null;
  let put = null;
  const store = () => { put = JSON.stringify([PANEL, input.value]); localStorage.setItem(keep, put); };
  input.value = kept ?? (initial || '');
  if (kept !== null) store();
  input.addEventListener('input', store);
  let done = false;
  const asked = editing, askedField = field;
  const me = { input, wanted: () => editing === asked && field === askedField, keep, lose: () => finish(false) };
  openField = me;
  const finish = (save, how) => {
    if (done) return;
    done = true;
    if (put !== null && localStorage.getItem(keep) !== put) save = false;   // moved to another panel, or already used there
    else localStorage.removeItem(keep);
    if (openField === me) openField = null;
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
  input.addEventListener('blur', () => { if (!windowLeft(input)) finish(true, 'blur'); else if (['', initial].includes(input.value.trim())) finish(false); });   // nothing typed: closed, so it holds nothing back
  Promise.resolve().then(() => { input.focus(); if (kept === null) input.select(); else input.setSelectionRange(kept.length, kept.length); });   // kept words: the next key goes on after them
  return input;
}

// The user has read where the user's other tabs went (the line was shown, then the user switched or went Back): it goes for good
function keptDone() {
  if (!keptShown || keptSeen) return;
  keptSeen = true;
  chrome.storage.local.set({ megaKeptSeen: true });
}

// Opens a mega tab from this panel; in the drawer, the window it now shows in keeps the drawer out (a hide answers no window)
// A window made by a press in this panel has no panel, and the panel is the only way back: it opens there
// from the same press, whichever button it was (act). The drawer follows by its own pin.
async function followInto(before) {
  if (inDrawer || !before || !chrome.sidePanel?.open) return;
  const made = (await chrome.windows.getAll()).filter((w) => w.type === 'normal' && w.state !== 'minimized' && !before.has(w.id));
  const w = made.find((x) => x.focused) || made.at(-1);
  if (w) await chrome.sidePanel.open({ windowId: w.id });
}
// (beside the squares at the edge nothing is kept out by a choice: the panel goes)
const showPinned = (wsId) => send({ type: 'show', windowId, wsId }).then((r) => (PanelZoom.on ? choseMega(r) : inDrawer && r?.windowId !== undefined ? mega('drawerPin', { windowId: r.windowId, set: true }).catch(() => {}) : null));

// how: 'enter' also opens the new mega tab, so the next site lands in it; 'blur' only creates it,
// so a click elsewhere never moves the window's tabs away
async function createMega(space, mega, how) {
  const full = space === GENERAL ? mega : `${space}${SEP}${mega}`;
  await act(async () => {
    const ws = await send({ type: 'create', name: full });
    if (how === 'enter' && ws?.id) await showPinned(ws.id);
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
// ---------------------------------------------------------------- AI asks
// An AI's ask to the user waits under the mega tab it is about: a small count on that mega tab's row; the count opens the asks under
// the row, each with its words, a box to paste the user's answer into, and Send, which writes the answer into the helper's asks file
// (host/rooms.js) where the asker reads it. A loose window's asks wait under an unnamed mega tab at the bottom. Nothing shows
// when none wait.
const ASK_HOST = 'com.megatabs.board';
let asks = [];          // open asks from the helper: { id, space, mega, title, body, from, at }
let asksSig = null; // null = redraw on the next load, even when the list is now empty
let askOpen = null;     // the mega tab key (space + SEP + mega; '' for the loose one) whose asks are opened
const askDrafts = new Map(); // ask id -> the answer being typed
const askKey = (space, mega) => (space || mega ? space + SEP + mega : '');
const asksOf = (space, mega) => asks.filter((a) => a.space === space && a.mega === mega);
// a quick ask goes in the speed run; a pay card and every direction, delete, send or secret card does not (its kind, or its pay line when an older helper filed it without one): those wait in a separate quiet list
// the words (title, body and what answering unlocks) are judged by the same rule as the door (aidoor/asks.ts TEXT_KINDS, kept equal by
// test/ask-fastrow.test.js): they can only move a card OUT of the run, so an ask an older door stamped "fast" still leaves it; an explicit non-fast kind wins
const ASK_TEXT_KIND = /\b(pay\w*|paid|buy\w*|purchas\w*|charg\w*|bill\w*|subscri\w*|refund\w*|money|transfer\w*|invoic\w*|withdr\w*)\b|\$\s?\d|\d\s?\$|[€£¥]|\b(?:usd|eur|gbp|cad|aud|chf|jpy|cny|inr|rub)\s?\d|\d\s?(?:usd|eur|gbp|cad|aud|chf|jpy|cny|inr|rub)\b|\b(delet\w*|remov\w*|eras\w*|clear(s|ed|ing)?|wip(e|es|ed|ing)|discard\w*|trash\w*|purg\w*|reset\w*|overwrit\w*|cancel\w*|destr(oy|oys|oyed|oying)|prun(e|es|ed|ing)|clean(s|ed|ing)? (up|out)|empt(y|ies|ied|ying)|get(s|ting)? rid of|got rid of|unsubscri\w*|uninstal\w*|kill\w*|cleanup\w*)\b|\bdrop (the|this|these|that|all)\b|\b(send\w*|e-?mail\w*|post|posting|publish\w*|repl(y|ies|ied|ying)|messag\w*|shar(e|es|ed|ing)|dms?|tweet\w*|forward\w*|invit\w*|texting|texted|texts)\b|(?<=^|[.?!:;,\n]\s*|\b(?:to|then|and|please|just|you|me|i|we|they|he|she|i'll|let's|i'd|we'd|they'd|we'll|should|shall|can|could|would|will|might|may|must|not|don't|didn't|never)\s+)text\b(?!\s+(?:files?|box|area|editor|field|size|colou?r|layout|mode|content|only|selection|search|version|view|block|style|wrap|input|label|notes?|documents?|messages? (?:box|field)))|(?<![a-z])(password\w*|passwd|passcode|secrets?|credentials?|2fa|mfa|otps?|one-time|pin (code|number))\b|(?<![a-z])(keys?|tokens?)(?![a-z])|(api|access|auth|private|bearer|session|refresh|client|app)_?(key|token|secret)s?(?![a-z])|\b(auth|login|verification|security|sign-?in|access|confirmation)[ -]?codes?\b|\bpin\b(?!\s+(the|this|these|that|it|those|them|tab|tabs|note|notes)\b)|\b(pivot\w*|pick|which front|directions?)\b/i;
const isFast = (a) => !a.pay && (!a.kind || a.kind === 'fast') && !ASK_TEXT_KIND.test([a.title, a.body, a.unlocks].filter((s) => typeof s === 'string').join('\n'));
const askTyping = () => document.activeElement?.classList?.contains('ask-answer') || false;
// speed run: one quiet line at the top while asks wait ("3 for you"); the user's click shows them one at a time, oldest first, wherever
// they wait; Send (or Cmd/Ctrl+Enter) takes the user to the next one with the cursor already in its box. A new ask only changes the count:
// it never moves the user's cursor or the card the user is on. Done, or the last answer, closes it.
let runOn = false;
let askLanded = false; // the first read of the asks has been seen (it decides where the panel opens)
let runFocus = false; // put the cursor in the shown card's box on the next draw (the user's click on the line, or after the user's answer)
let talkOpen = null;  // the talk-through card the user opened (it is never part of the run)
let runLeft = null;   // the ask the user just answered: a draw that still shows it (the answer not yet in) keeps the cursor wish for the next card
// the page an ask needs the user to act on, opened only by the user's click (a plain https anchor, never pre-filled)
const linkUrl = (v) => { try { const u = new URL(v); return u.protocol === 'https:' && !u.username && !u.password && u.hostname ? u : null; } catch { return null; } };
// S6 pay line: the card shows what the user is asked to pay and where; the link opens only on the user's click (a plain https anchor, never pre-filled), and "I paid" is the user's own press.
const payUrl = (p) => { try { const u = new URL(p?.url); return u.protocol === 'https:' && !u.username && !u.password && u.hostname && typeof p.amount === 'number' ? u : null; } catch { return null; } };
const askHost = (m) => sendNative(ASK_HOST, m).then((r) => { if (!r || r.error) throw Object.assign(new Error(r?.message || 'no answer'), { code: r?.error }); return r; });
async function loadAsks() {
  let list;
  try { list = (await askHost({ type: 'roomasks' })).asks || []; } catch { return; } // an older helper, or none: no asks, nothing drawn
  // The panel's first read: waiting asks mean it opens on the ask card, not the tabs list. Later arrivals never take the view over.
  if (PanelZoom.on) askLanded = true;   // zoom: the questions line says it, the view stays
  if (!askLanded) { askLanded = true; if (list.length) { runOn = true; runFocus = true; runLeft = null; } }
  const sig = list.map((a) => a.id).join();
  if (sig === asksSig) return;
  asks = list;
  asksSig = sig;
  if (askOpen !== null && !asks.some((a) => askKey(a.space, a.mega) === askOpen)) askOpen = null;
  if (!askTyping() && !PanelZoom.typing()) render();
  else { refreshOwed = true; refreshRunCounts(); } // typing in a box: no redraw until the user leaves it, but a new ask still joins the count
}
// The counts on the run line and the run head change in place, so a new ask counts at once without moving the user's card, text or cursor
function refreshRunCounts() {
  const n = asks.filter(isFast).length;
  const left = document.querySelector('.asks-run-left');
  if (left) left.textContent = n ? tr('asksRunLeft', String(n)) : tr('asksRunNone');
  const line = document.querySelector('.asks-run');
  if (line && PanelZoom.on) line.lastChild.textContent = PanelZoom.askText();
  else if (line) { line.textContent = n ? tr('asksRun', String(n)) : tr('asksTalk', String(asks.length)); line.dataset.asks = String(n); }
  const talk = asks.filter((a) => !isFast(a));
  const head = document.querySelector('.asks-talk-head');
  if (head) head.textContent = tr('asksTalkHead', String(talk.length));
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
  return el('div', { class: 'asks' }, ...list.map((a) => askCard(a)));
}
function askCard(a) {
    const box = el('textarea', {
      class: 'ask-answer', rows: '2', placeholder: tr('asksPaste'), 'aria-label': tr('asksPaste'),
      oninput: (e) => askDrafts.set(a.id, e.target.value),
      onkeydown: (e) => { if (runOn && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } }, // the speed run only
    });
    box.value = askDrafts.get(a.id) || '';
    holdWhileIn(box, () => !!box.value);
    // In the speed run the next card gets the cursor once this answer is in; a failed save keeps this card, the user's text and the user's cursor
    const answer = async (msg, done) => {
      if (runOn) { runFocus = true; runLeft = a.id; box.blur(); }
      try {
        await askHost(msg);
        done?.();
        error = null;
        asksSig = null;
        await loadAsks();
      } catch (e) {
        error = String(e?.message || e);
        if (runOn) { runLeft = null; runFocus = true; } // the same card is drawn again, with the cursor back in its box
        render();
      }
    };
    const send = async () => {
      const text = (askDrafts.get(a.id) || '').trim();
      if (!text) { box.focus(); return; }
      await answer({ type: 'askanswer', id: a.id, text }, () => askDrafts.delete(a.id));
    };
    const pu = payUrl(a.pay);
    const paid = () => answer({ type: 'askanswer', id: a.id, paid: true });
    const payLine = pu ? el('div', { class: 'ask-pay', 'data-pay': '1' },
      el('div', { class: 'ask-pay-amount' }, tr('asksPayAmount', new Intl.NumberFormat(undefined, { style: 'currency', currency: a.pay.currency }).format(a.pay.amount))),
      el('a', { class: 'ask-pay-link', href: pu.href, target: '_blank', rel: 'noopener noreferrer', title: pu.href }, tr('asksPayOpen', pu.host)),
      el('button', { class: 'quiet ask-paid', type: 'button', onclick: paid }, tr('asksPaid'))) : null;
    const lu = linkUrl(a.link);
    return el('div', { class: 'ask', 'data-id': a.id },
      el('div', { class: 'ask-title' }, a.title),
      a.body ? el('div', { class: 'ask-body' }, a.body) : null,
      typeof a.unlocks === 'string' && a.unlocks.trim() ? el('div', { class: 'ask-unlocks' }, '\u2192 ' + a.unlocks.trim().slice(0, 160)) : null,
      el('div', { class: 'ask-from' }, a.from),
      lu ? el('a', { class: 'ask-link', href: lu.href, target: '_blank', rel: 'noopener noreferrer', title: lu.href }, tr('asksOpenLink', lu.host)) : null,
      payLine,
      box,
      el('button', { class: 'quiet ask-send', type: 'button', onclick: send }, tr('asksSend')));
}
// the line that starts the speed run, and the run itself (one card, where it waits, how many are left, Done)
function askRunLine() {
  if (!asks.length) return null;
  const n = asks.filter(isFast).length;
  return el('button', { class: 'quiet asks-run', type: 'button', 'data-asks': String(n), onclick: () => { runOn = true; runFocus = true; runLeft = null; render(); } }, n ? tr('asksRun', String(n)) : tr('asksTalk', String(asks.length)));
}
function askRunView() {
  if (!runOn) return null;
  const fast = asks.filter(isFast), talk = asks.filter((a) => !isFast(a));
  const a = fast[0];
  if (!asks.length) { runOn = false; return null; }
  const whereOf = (x) => (x.space ? [x.space, x.mega].filter(Boolean).join(' · ') : tr('asksLoose'));
  const talkList = talk.length ? el('div', { class: 'asks-talk' },
    el('div', { class: 'asks-talk-head' }, tr('asksTalkHead', String(talk.length))),
    ...talk.map((t) => el('div', { class: 'asks-talk-item', 'data-id': t.id },
      el('button', { class: 'quiet asks-talk-open', type: 'button', 'aria-expanded': String(talkOpen === t.id), onclick: () => { talkOpen = talkOpen === t.id ? null : t.id; runFocus = false; render(); } }, `${t.title} · ${whereOf(t)}`),
      talkOpen === t.id ? askCard(t) : null))) : null;
  const where = a ? whereOf(a) : '';
  return el('section', { class: 'space asks-run-view', ...(a ? { 'data-ask': a.id } : {}) },
    el('div', { class: 'space-head asks-run-head' },
      el('span', { class: 'asks-run-left' }, a ? tr('asksRunLeft', String(fast.length)) : tr('asksRunNone')),
      el('button', { class: 'quiet asks-run-done', type: 'button', onclick: () => { runOn = false; runFocus = false; render(); } }, tr('asksRunDone'))),
    a ? el('div', { class: 'ask-where' }, where) : null,
    a ? askCard(a) : null,
    talkList);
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

// ---------------------------------------------------------------- The AI mega tab (~/Spaces/AI/MEGATAB.md)
// Shown first, above the viewed space, when this extension copy holds ai-tab.json { "on": true } (OFF otherwise: nothing is asked or drawn).
// The file holds its name and a short "how this works" text; the list is computed by the helper (aitab) every time it is asked: open asks from
// every mega tab, task results, documents shown. One calm line each, newest first, at most 20; a click opens the room it lives in.
let aiOn = false;
let aiTab = null; // { exists, how, rows } from the helper
let aiSig = '';
async function loadAiSwitch() {
  aiOn = await fetch(chrome.runtime.getURL('ai-tab.json'), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => j?.on === true).catch(() => false);
}
async function loadAiTab() {
  if (!aiOn) return;
  let t;
  try { t = await askHost({ type: 'aitab', create: true }); } catch { return; } // an older helper, or none: no AI tab
  const sig = JSON.stringify([t.exists, t.how, (t.rows || []).map((r) => [r.kind, r.id, r.title, r.room, r.at])]);
  if (sig === aiSig) return;
  aiSig = sig;
  aiTab = t;
  if (t.exists && !info?.spaces?.some((x) => x.name === 'AI')) await loadInfo(); // the helper may just have made the AI folder: the rail learns of it
  if (!askTyping()) render(); else refreshOwed = true;
}
const aiWhen = (at) => {
  const d = new Date(at);
  return Date.now() - at < 20 * 3600 * 1000 ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
};
function aiTabEl() {
  if (!aiOn || !aiTab?.exists) return null;
  const box = el('section', { class: 'space ai-tab', 'data-ai-tab': '1' }, el('div', { class: 'space-head' }, el('span', {}, tr('aiTabName'))));
  if (aiTab.how) box.append(el('p', { class: 'how ai-how' }, aiTab.how));
  const rows = aiTab.rows || [];
  if (!rows.length) box.append(el('p', { class: 'dim ai-empty' }, tr('aiTabEmpty')));
  for (const r of rows) {
    const parts = [r.space, r.mega].filter(Boolean);
    const where = parts.join(' \u00b7 ');
    box.append(el('button', {
      class: 'ai-row quiet', type: 'button', 'data-kind': r.kind, 'data-room': r.room ? parts.join('/') : '', title: r.text || r.title,
      ...(r.room ? { onclick: () => openBubble(parts) } : { disabled: 'disabled' }),
    },
    el('span', { class: 'ai-kind' }, tr(r.kind === 'ask' ? 'aiKindAsk' : r.kind === 'task' ? 'aiKindTask' : 'aiKindDoc')),
    el('span', { class: 'ai-title' }, r.title),
    el('span', { class: 'ai-where' }, where),
    el('span', { class: 'ai-when' }, aiWhen(r.at))));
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
  // Sent within the click: the drawer's frame can be gone before a sleeping worker answers a question first. The worker opens
  // nothing for a mega tab that is gone since the list was saved; the refresh after act() then takes the row away, with no error line
  const openSaved = () => act(async () => {
    try {
      if (isCurrent) return await send({ type: 'toggleMega', windowId, wsId: ws.id });
      keptDone();
      return await showPinned(ws.id);
    } catch (e) {
      if (await stillThere((w) => w.id === ws.id)) throw e;
    }
  });
  const switchHere = () => { if (PanelZoom.on && PanelZoom.press(ws.id, isCurrent)) return; if (staleDraw()) return openSaved(); if (!isCurrent && !justDragged) keptDone(); if (!isCurrent && !justDragged) act(() => showPinned(ws.id)); else if (isCurrent && !justDragged) act(() => send({ type: 'toggleMega', windowId, wsId: ws.id })); };   // the mega tab the user is in, clicked again: a room-only one with its room closed opens it, any other hides: the user's everyday tabs come back in front
  const rename = () => { if (busy) return; editing = { space, wsId: ws.id }; render(); };
  const index = spaceIds ? spaceIds.indexOf(ws.id) : -1;
  return el('div', {
    class: 'mega' + (isCurrent ? ' current' : ws.elsewhere ? ' showing' : ''),   // a mega tab up in another window reads as shown; hidden, it does not
    'data-id': spaceIds ? ws.id : null,
    title: tr('switchToMega', label),
    onclick: switchHere,
    ondblclick: PanelZoom.on ? null : rename,   // zoom: the first click already went in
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
        if (!closing) {
          confirmClose = ws.id; archivable = null; render();
          // the second choice, Archive, is offered only for a mega tab that has its MEGATAB.md on disk (the helper says)
          megaCall('archivable', { wsId: ws.id }).then((yes) => { if (yes && confirmClose === ws.id) { archivable = ws.id; lapse(ws.id); render(); } }, () => {});
          lapse(ws.id);
          return;
        }
        // the second click of a double click (the browser counts it) only arms, it never closes
        if (e.detail > 1) return;
        confirmClose = null;
        // tidy: the window the product opened for this mega tab goes with it, its pages saved first
        act(() => send({ type: 'delete', wsId: ws.id, tidy: true }));
      },
      ondblclick: (e) => e.stopPropagation(),
    }, closing ? tr('closeQuestion') : '×') : null,
    // Tab goes from "close?" on to Archive, but it is drawn LEFT of it (sidepanel.css, order): "close?" keeps the place where the x was,
    // so a second click there is the close question, never Archive
    closing && archivable === ws.id ? el('button', {
      class: 'icon archive', type: 'button',
      title: tr('archiveMegaLabel', label), 'aria-label': tr('archiveMegaLabel', label),
      onclick: (e) => {
        e.stopPropagation();
        if (e.detail > 1) return;
        clearTimeout(closeTimer); confirmClose = null; archivable = null; act(() => megaCall('archive', { wsId: ws.id }));
      },
      ondblclick: (e) => e.stopPropagation(),
    }, tr('archiveBtn')) : null,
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
    if (e.button !== 0 || e.target.closest('.close, .archive, input')) return;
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

// The compass: the 3D room of the mega tab shown in this window, as a page of this extension (bubble.html).
// The room is the address #room=<Space>/<Mega tab>; an open room page in this window is brought forward and flown there.
const roomFor = (view, megas) => [view, megas.find((m) => m.ws.id === state.current)?.mega].filter(Boolean);
// parts: the room as the Room button was drawn for it (never read again at the click: a press holds the redraw, so the mega
// tab shown can change under a button that still names another room)
function openBubble(parts) {
  return openPage('bubble.html', '?door=mtdoor:', '#room=' + parts.map(encodeURIComponent).join('/'));
}
// Whether a room has something in it: a room kept on disk with a thing or a line in it, else a note
// (not MEGATAB.md) or a model in its folder to make it from. Asked of the helper in the background. It decides Room for a
// space's own room, where "‹" may step and which crumbs are buttons; a mega tab's Room shows always (roomShown, T11).
const roomHas = new Map(); // key -> { has, at, asking }
const ROOM_HAS_MS = 4000;
async function askRoomHas(space, folder) {
  const ask = (m) => sendNative(BUBBLE_HOST, m).then((r) => { if (!r || r.error) throw Object.assign(new Error(r?.message || 'no answer'), { code: r?.error }); return r; });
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
// the space, so a blank mega tab would never get one. A space with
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
// asks again on each change: the user's first note there brings Room within a moment, with no polling. Nothing is heard once Room
// shows, or when the panel closes (the port ends with the page). With no helper the watch is not retried for 30 s.
let roomWatch = null; // { space, port }
const watchFailed = new Map(); // space -> time
function watchRoom(space) {
  if (!hasNative() || roomWatch?.space === space || Date.now() - (watchFailed.get(space) || 0) < 30000) return;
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
// Room mode: while this window shows the bubble page, the panel shows where the user is in it (crumbs, the rooms inside)
// and a click flies the page there by changing its address; Back is the page's own history (one entry per room).
const BUBBLE_HOST = 'com.megatabs.board';
// The 3D room: false hides its button and every way into it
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
      const r = await sendNative(BUBBLE_HOST, { type: 'list', space });
      // Most recently changed first (the newest file in each room), so the 12 shown at rest are the live ones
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
// The panel can always be left: a rail click, or ‹ with no room before, shows the normal panel;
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
    el('button', { class: 'quiet room-back', type: 'button', title: tr('roomBack'), 'aria-label': tr('roomBack'), onclick: () => { // a step back only to an earlier room of the space the rail shows; else the normal panel
      // ‹ never steps into an empty room: back to the earlier room only when it has something in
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
        // a crumb whose room is empty is plain text: same words, nothing to click
        : !hasRoom(...parts.slice(0, i + 1)) ? el('span', { class: 'crumb-plain', 'data-room': parts.slice(0, i + 1).join('/') }, p)
        : el('button', { class: 'quiet crumb', type: 'button', 'data-room': parts.slice(0, i + 1).join('/'), onclick: () => goRoom(parts.slice(0, i + 1).join('/')) }, p),
    ]));
  const box = el('section', { class: 'space room-mode' }, crumbs);
  if (bubble.kids.length) {
    // At most ROOMS_AT_REST squares at rest; a quiet "+N" shows the rest in place (less to hold in the user's head)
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
  // the AI space is a folder of the user's Spaces that only the AI tab uses: with ai-tab off it is not a space of the panel
  for (const s of info?.spaces || []) if (!names.includes(s.name) && (aiOn || s.name !== 'AI')) names.push(s.name);
  if (viewPick && !names.includes(viewPick)) names.push(viewPick);
  return names;
}

// The space shown: one picked that is still empty, else the window's, else the first
function viewedSpace(spaces, names) {
  if (viewPick && names.includes(viewPick)) return viewPick;
  const cur = state.workspaces.find((w) => w.id === state.current);
  if (cur && !isDefaultName(cur.name)) return split(cur.name).space;
  const last = state.workspaces.find((w) => w.id === state.lastNamedWs);   // the user's everyday window: the last project the user worked in
  if (last && !isDefaultName(last.name)) return split(last.name).space;
  return names[0] || null;
}

// A click on a space: its last used mega tab is shown, or, with none, its mega tabs are listed to choose from.
// In the drawer one click always goes somewhere: with none used, the first is shown, never a list first; the window it
// shows in keeps the drawer out.
async function swap(name, view, stale = false, keep = true) {   // keep false: beside the squares at the edge (panel-zoom.js toSpace)
  field = null;
  palette = false;
  if (bubble) bubble.left = true; // a rail click in room mode shows the normal panel (the room tab stays)
  // The drawer lists the last project's space in a window that does not show it: a click there still goes to it
  const here = state.workspaces.find((w) => w.id === state.current);
  if (name === view && (!inDrawer || (here && !isDefaultName(here.name) && split(here.name).space === name))) return render();
  let r = null;
  await act(async () => {
    if (stale && !(await stillThere((w) => !isDefaultName(w.name) && split(w.name).space === name))) return;
    r = await mega('swapSpace', { windowId, space: name, ...(inDrawer ? { open: true } : {}) });
    if (keep && r.windowId !== undefined) await mega('drawerPin', { windowId: r.windowId, set: true }).catch(() => {});
  });
  if (r) viewPick = r.wsId ? null : name;
  render();
  return r;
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

// The user's colour or label for a space. Not behind act: a label typed and then a colour clicked are two quick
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
  holdWhileIn(input, () => palette);
  input.addEventListener('focusout', () => { if (modeHeld) { modeHeld = false; setTimeout(() => { if (!typing() || palette) render(); }, 0); } });
  input.addEventListener('change', () => {
    const v = input.value.trim();
    const suggestion = MOOD_TEXT[hueOf(view)] ? tr(MOOD_TEXT[hueOf(view)]) : '';
    // what the suggestion says is not stored: it follows the colour; anything else (or nothing) is the user's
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
function renderRail(allNames, view) {
  const names = aiOn && allNames.includes('AI') ? ['AI', ...allNames.filter((n) => n !== 'AI')] : allNames; // the AI space is pinned first in the rail
  // The drawer's first control is "My tabs": one click brings the user's everyday tabs forward
  const mine = !inDrawer ? [] : [el('button', { class: 'swap plain mine', type: 'button', title: tr('myTabs'), 'aria-label': tr('myTabs'), onclick: () => act(() => send({ type: 'myTabs', windowId })) },
    el('span', { class: 'disc', 'aria-hidden': 'true' }, footIcon(['M2.5 6.5h11v6.5h-11z', 'M2.5 6.5V4h4.5l1 2.5'])),
    el('span', { class: 'nm' }, tr('myTabs')))];
  rail.replaceChildren(...mine, ...names.map((name) => el('button', {
    class: 'swap' + (name === view ? ' current' : ''), type: 'button', 'data-space': name, 'data-hue': hueOf(name),
    'aria-current': name === view ? 'true' : null, title: tr('showSpace', spaceLabel(name)),
    // The first click switches and draws again, so the second lands on a new button: its click count says it is the second
    onclick: (e) => (e.detail >= 2 ? startRename(name) : swap(name, view, staleDraw())),
    onkeydown: (e) => { if (e.key === 'F2') { e.preventDefault(); startRename(name); } },
  },
    el('span', { class: 'disc', 'aria-hidden': 'true' }, [...spaceLabel(name).trim()][0]?.toUpperCase() || '?'),
    el('span', { class: 'nm' }, spaceLabel(name)))));
  rail.append(
    el('button', { class: 'swap plain add', type: 'button', title: tr('newSpaceItem'), 'aria-label': tr('newSpaceItem'), onclick: () => { palette = false; field = { renaming: null, adding: true }; render(); } },
      el('span', { class: 'disc', 'aria-hidden': 'true' }, '+')),
    ...(panelOne && !oneOnly ? [] : [el('button', { class: 'swap plain all', type: 'button', title: tr('allSpaces'), 'aria-label': tr('allSpaces'), onclick: () => openHome() },
      el('span', { class: 'disc', 'aria-hidden': 'true' }, '⋯'))]));   // switch on: a space shows only as its square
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

function backButton() {
  return state.back ? el('button', { class: 'quiet back', type: 'button', title: tr('backTitle', labelOf(state.back)), 'aria-label': tr('backTitle', labelOf(state.back)), onclick: () => { keptDone(); act(() => send({ type: 'back', windowId })); } }, tr('backBtn')) : null;
}

function modeSwitch(view) {
  const set = (m) => { mode = m; modeStamp++; chrome.storage.local.set({ megaPanelMode: m }); render(); };   // always writes: this panel's own copy may be stale
  // Tabs | Notes on the left; on the right a quiet Back to the mega tab shown before this one (any space, nothing reloads)
  return el('div', { class: 'mode-bar' },
    el('div', { class: 'modes', role: 'group', 'aria-label': tr('viewLabel') },
      el('button', { class: 'mode tabs', type: 'button', 'aria-pressed': String(mode === 'tabs'), onclick: () => set('tabs') }, tr('modeTabs')),
      el('button', { class: 'mode notes', type: 'button', 'aria-pressed': String(mode === 'notes'), title: tr('notesHereTitle', spaceLabel(view)), onclick: () => set('notes') }, tr('roomNotes'))),
    backButton());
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
        onclick: () => { const id = e.id; act(() => mega('reopenClosed', { windowId, id }), { id, fn: () => mega('reopenClosed', { windowId, id }) }); },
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
    sendNative(BUBBLE_HOST, { type: 'list', space })
      .then((r) => (r && !r.error ? PanelList.notesOf(r, mega) : []), () => [])
      .then((notes) => {
        notesKept.set(key, { notes, at: Date.now(), asking: false });
        if (JSON.stringify(notes) !== JSON.stringify(was)) render();
      });
  }
  return notesKept.get(key).notes;
}

// Room mode (the active tab is the room page) with the switch on: where the user is in the room nests under the Room row that owns
// that room. A mega tab's Room owns its own room and any room inside it; any other room of the space (the space's own, a
// sibling mega tab's) is the space-level Room row's.
const inRoomMode = (view) => !!bubble && !bubble.left && bubble.room.split('/')[0] === view;
const roomOwnedBy = (parts) => inRoomMode(parts[0]) && (bubble.room === parts.join('/') || bubble.room.startsWith(parts.join('/') + '/'));
// One Room row for the room at `parts`: current only when the room page shows exactly that room; the crumbs and the rooms inside
// follow it when it owns the room the user is in
function roomRow(view, megas, parts, done) {
  const exact = inRoomMode(view) && bubble.room === parts.join('/');
  const btn = el('button', {
    // data-room tells the two Room rows apart (focus kept across a redraw). compassOpen says "this mega tab's room", so only
    // a mega tab's row carries it; the space's row is named by its word Room (no string says "this space's room")
    class: 'item room' + (exact ? ' current' : ''), 'data-room': parts.join('/'), 'aria-current': exact ? 'location' : null, type: 'button',
    title: parts.length > 1 ? tr('compassOpen') : null, 'aria-label': parts.length > 1 ? tr('compassOpen') : null,
    onclick: () => { openBubble(parts); done(); },
  }, el('span', { class: 'it' }, tr('roomButton')));
  return roomOwnedBy(parts) ? [btn, roomSection(view)] : btn;
}
// The space's own door to its room, at the top of its body (switch on): when none of its mega tabs is current and its own
// room has something in it, and in room mode when the room the user is in is not the current mega tab's (the crumbs nest here)
function spaceRoomRow(view, megas) {
  if (!ROOM_ON) return null;
  const cur = megas.find((m) => m.ws.id === state.current);
  const mine = cur ? [view, cur.mega] : null;
  const roomHere = inRoomMode(view) && !(mine && roomOwnedBy(mine));
  const shown = cur ? false : roomShown(view, megas);
  if (!shown && !roomHere) return null;
  return el('div', { class: 'mega-list space-room', 'data-space': view }, ...[roomRow(view, megas, [view], () => { if (inDrawer) tellDrawer('done'); })].flat());
}

// The open mega tab's one list (panel switch on): notes, then pages, then "N closed". One line each, nothing under a page.
function megaList(view, ws, megaName, megas) {
  const gone = PanelList.closedOf(closed, view, ws.id);
  const items = PanelList.build({ room: ROOM_ON && roomShown(view, megas), notes: OneList.on ? OneList.notesOf(megaName) : notesFor(view, megaName), pages, closed: gone, open: closedOpen, boardUrl: chrome.runtime.getURL('board.html') });
  const done = () => { if (inDrawer) tellDrawer('done'); };
  const row = (item) => {
    if (item.kind === 'room') return roomRow(view, megas, roomFor(view, megas), done);
    if (item.kind === 'note') {
      if (item.f) return OneList.row(item.f);
      return el('button', {
        class: 'item note' + (item.active ? ' current' : ''), 'aria-current': item.active ? 'page' : null, type: 'button', 'data-file': item.file, title: item.file,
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
      onclick: () => { const id = item.id; act(() => mega('reopenClosed', { windowId, id }), { id, fn: () => mega('reopenClosed', { windowId, id }) }); },
    }, el('span', { class: 'it' }, label));
  };
  const rows = items.flatMap((i) => [row(i)].flat());
  if (OneList.on) rows.splice(items[0]?.kind === 'room' ? rows.length - items.length + 1 : 0, 0, OneList.newRow(megaName));   // under Room
  return el('div', { class: 'mega-list', 'data-mega': megaName }, ...rows);
}

// A narrow panel (Chrome's side panel sits near 360 px): where the space's name would be cut short, Room shows its compass
// alone; the word stays in its tooltip and its accessible name
function fitHead(head) {
  if (!head?.isConnected) return;
  head.classList.remove('narrow');
  const n = head.querySelector('.sname');
  const cut = () => n && n.scrollWidth > n.clientWidth;   // no slack: one pixel over already draws "Ca…" (run 4)
  if (head.querySelector('.compass') && cut()) head.classList.add('narrow');
  head.classList.toggle('tight', !!cut()); // still cut short: the name matters more than its label
}
addEventListener('resize', () => fitHead(root.querySelector('section.space > .space-head')));
function colorDot(view) {
  return el('button', {
    class: 'dot', type: 'button', 'data-hue': hueOf(view), 'aria-expanded': String(palette), title: tr('spaceColor'), 'aria-label': tr('spaceColor'),
    onclick: () => { palette = !palette; render(); if (palette) root.querySelector('.sw[aria-checked="true"]')?.focus(); },
  });
}
const boardButton = (view) => el('button', { class: 'quiet board', type: 'button', title: tr('boardOpen', spaceLabel(view)), onclick: () => openBoard(view) }, tr('board'));
function spaceSection(view, megas) {
  const mood = moodOf(view);
  // Switch on: the name and its label, and Back at the right. The colour dot, Board, Settings and Tabs/Notes are not drawn
  // (the colour is picked in Settings, Room is the first entry of the list, the foot of the left column holds Settings)
  if (panelOne) {
    const head = el('div', { class: 'space-head' },
      el('div', { class: 'who' }, oneOnly ? colorDot(view) : null, el('span', { class: 'sname' }, spaceLabel(view)),
        glanceOn && glanceAlarm(glanceFor(view), view) ? el('span', { class: 'glance-alarm', role: 'img', title: tr('glanceAlarm'), 'aria-label': tr('glanceAlarm') }) : null,
        mood ? el('span', { class: 'mood' }, mood) : null),
      el('div', { class: 'tools' }, newMegaButton(view), oneOnly ? boardButton(view) : null, backButton()));
    const one = el('section', { class: 'space' }, head);
    if (oneOnly && palette) one.append(colorCard(view));
    const glance1 = glanceOn ? glanceEl(view) : null;
    if (glance1) one.append(glance1);
    return spaceBody(one, view, megas);
  }
  const head = el('div', { class: 'space-head' },
    el('div', { class: 'who' },
      colorDot(view),
      el('span', { class: 'sname' }, spaceLabel(view)),
      glanceOn && glanceAlarm(glanceFor(view), view) ? el('span', { class: 'glance-alarm', role: 'img', title: tr('glanceAlarm'), 'aria-label': tr('glanceAlarm') }) : null,
      mood ? el('span', { class: 'mood' }, mood) : null),
    el('div', { class: 'tools' },
      newMegaButton(view),
      !ROOM_ON || !roomShown(view, megas) ? null : el('button', { class: 'quiet compass', type: 'button', title: tr('compassOpen'), 'aria-label': tr('compassOpen'), onclick: ((parts) => () => openBubble(parts))(roomFor(view, megas)) }, compassIcon(), el('span', {}, tr('roomButton'))),
      boardButton(view),
      el('button', { class: 'quiet settings', type: 'button', title: tr('settingsOpen'), onclick: () => openPage('settings.html') }, tr('settingsPage'))));
  queueMicrotask(() => fitHead(head)); // once it is in the page
  const box = el('section', { class: 'space' }, head, modeSwitch(view));
  if (palette) box.append(colorCard(view));
  if (mode === 'notes') return box;   // the Board fills the rest of the panel (syncNotes)
  const glance = glanceOn ? glanceEl(view) : null;   // switch off, nothing is asked or drawn
  if (glance) box.append(glance);
  return spaceBody(box, view, megas);
}

// the mega tab's own tabs stay where they are.
// In the drawer it is the first control of the spaces column instead (renderRail).
function myTabsButton() {
  return el('button', { class: 'quiet my-tabs', type: 'button', onclick: () => act(() => send({ type: 'myTabs', windowId })) }, tr('myTabs'));
}
// The plus moved here: a small quiet "+" at the right of the space head (the name field opens under the list as before)
const startMega = (view) => { editing = { space: view, wsId: null }; render(); };
const newMegaButton = (view) => el('button', { class: 'quiet new-mega', type: 'button', title: tr('newMega'), 'aria-label': tr('newMega'), onclick: () => startMega(view) }, '+');

// The mega tab rows of the space (and the open one's list, when the switch is on) and the My tabs button
function spaceBody(box, view, megas) {
  const spaceIds = megas.map((m) => m.ws.id);
  if (OneList.on && OneList.head(box, view)) return box;   // a search is on: its results stand for the list
  if (panelOne) { const door = spaceRoomRow(view, megas); if (door) box.append(door); }
  // A space with mega tabs but none shown: they are the choices, and nothing has been opened
  // The explanation of a mega tab comes first, until the first switch; then the pick line
  const top = PanelList.topLine({ introSeen: introSeen || megas.some((m) => m.ws.id === state.current), hasMegas: megas.length > 0, anyOpen: megas.some((m) => m.ws.id === state.current) });
  if (top) box.append(el('p', { class: top === 'intro' ? 'dim intro' : 'dim pick' }, tr(top)));
  for (const { ws, mega } of megas) {
    const line = megaRow(ws, view, mega, mega, spaceIds);
    box.append(line);
    const cards = askCards(view, mega);
    if (cards) box.append(cards);
    // Panel switch on: the open mega tab's one list under its row, and no how-it-works line
    if (panelOne) {
      if (ws.id === state.current && editing?.wsId !== ws.id) box.append(megaList(view, ws, mega, megas));
      if (ws.id === state.current) appendKept(box);
      else if (OneList.on) OneList.unfold(box, line, mega);
      continue;
    }
    // The current mega tab's workflow text, quiet and short, under its row (Settings can hide it)
    const list = sectionsOn && ws.id === state.current && editing?.wsId !== ws.id ? sectionList(view, mega) : null;
    // its md files in place of the line (none yet: the line as before); either way the hint follows
    const text = !list && showHow && ws.id === state.current && editing?.wsId !== ws.id ? how.get(ws.name) : '';
    if (list) box.append(list);
    else if (text) box.append(el('div', { class: 'how', title: text }, text));
    if (ws.id === state.current) appendKept(box);
  }
  sortable(box);
  if (OneList.on) OneList.rest(box, megas.map((m) => m.mega));

  const adding = editing && editing.space === view && editing.wsId === null;
  if (adding) box.append(nameInput(tr('newMegaName'), '', (v, how) => createMega(view, v, how)));
  else if (!megas.length) {
    box.append(el('p', { class: 'empty' }, tr('noMegas') + ' ',
      el('button', { class: 'quiet add', type: 'button', onclick: () => startMega(view) }, tr('newMega'))));
  }
  if (!adding && !inDrawer) box.append(myTabsButton());   // where the plus stood; the plus is now in the space head (newMegaButton)
  const gone = panelOne ? null : closedSection(view);   // switch on: closed tabs are the open mega tab's "N closed" row
  const every = oneOnly ? closedSection(view) : gone;   // one place with the drawer off: the space's whole Recently closed stays
  if (every) box.append(every);
  return box;
}

// Under the mega tab just opened, once: the tabs that were in the window moved out of sight, they were not closed.
// Only when there is somewhere to go Back to, which is where they are.
function appendKept(box) {
  if (keptSeen || !state.back) return;
  keptShown = true;
  box.append(el('p', { class: 'dim kept', role: 'status' }, tr('keptHint')));
}

// A name is being typed: a redraw would take it away
const typing = () => !!editing || !!field || (palette && (!panelOne || oneOnly)) || askTyping() || PanelZoom.typing();
// render() itself waits while a field is open, whoever calls it: replacing the field would drop its words, or save half a name (its
// blur saves). Open = on the page, not ended (Enter, Esc, blur) and still the one asked for. What waited runs when the field ends.
let openField = null;      // { input, wanted() }
let refreshOwed = false;   // something changed while the user typed: read again at the first draw after it
const fieldOpen = () => !!openField && openField.input.isConnected && openField.wanted();
const drawSoon = () => { if (typing()) refreshOwed = true; else render(); };
const readSoon = () => { if (typing()) refreshOwed = true; else refresh(); };
// The words of the open field were taken over, sent or dropped in another panel (a storage event only comes from another page)
addEventListener('storage', (e) => { if (e.key && e.key === openField?.keep) openField.lose(); });
// The window lost the focus, not the field: it is still where the keys go when the user comes back, so nothing is saved or redrawn
const windowLeft = (input) => document.activeElement === input;
// A box that is only open while the cursor is in it (the colour's label, an answer)
function holdWhileIn(input, wanted) {
  const me = { input, wanted };
  input.addEventListener('focusin', () => { openField = me; });
  input.addEventListener('focusout', () => {
    if (windowLeft(input)) return;
    if (openField === me) openField = null;
    if (redrawOwed || refreshOwed) setTimeout(render, 0);
  });
}

// Where the keyboard focus is, so a redraw does not lose it
function focusKey() {
  const a = document.activeElement;
  const own = a && shell.contains(a) ? OneList.focusKey(a) : null;
  if (own) return own;
  if (!a || !shell.contains(a) || a.tagName === 'INPUT') return null;
  const swapBtn = a.closest('.swap');
  if (swapBtn) return swapBtn.dataset.space ? `.swap[data-space="${CSS.escape(swapBtn.dataset.space)}"]` : ['add', 'mine', 'all'].map((c) => swapBtn.classList.contains(c) && `.swap.${c}`).find(Boolean) || null;
  if (a.classList.contains('dot')) return '.dot';
  if (a.classList.contains('sw')) return `.sw[data-pick="${a.dataset.pick}"]`;
  if (a.classList.contains('mode')) return a.classList.contains('notes') ? '.mode.notes' : '.mode.tabs';
  const row = a.closest('.mega[data-id]');
  if (row) return `.mega[data-id="${row.dataset.id}"] .${a.classList.contains('close') ? 'close' : a.classList.contains('archive') ? 'archive' : 'name'}`;
  if (a.classList.contains('ask-send') || a.classList.contains('ask-paid')) return `.ask[data-id="${CSS.escape(a.closest('.ask').dataset.id)}"] .${a.classList.contains('ask-send') ? 'ask-send' : 'ask-paid'}`;
  if (a.classList.contains('add')) return '.add';
  if (a.classList.contains('back')) return '.back';
  if (a.classList.contains('closed-more')) return '.closed-more';
  if (a.classList.contains('closed-row')) return `.closed-row[data-id="${a.dataset.id}"]`;
  if (a.classList.contains('loose-fold')) return '.loose-fold';
  if (a.classList.contains('item')) {
    if (a.dataset.file) return `.item.note[data-file="${CSS.escape(a.dataset.file)}"]`;
    if (a.dataset.tab) return `.item.page[data-tab="${a.dataset.tab}"]`;
    if (a.classList.contains('fold')) return '.item.fold';
    if (a.classList.contains('room')) return a.dataset.room ? `.item.room[data-room="${CSS.escape(a.dataset.room)}"]` : '.item.room';
    if (a.dataset.id) return `.item.closed-page[data-id="${CSS.escape(a.dataset.id)}"]`;
  }
  return null;
}
function restoreFocus(key) {
  if (key) shell.querySelector(key)?.focus();
}

// A press in the panel holds the redraw until its release: render replaces every node, and a button replaced between press
// and release never gets its click (a tab loading elsewhere swallowed a click on Room). The owed redraw runs right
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
  if (pressed || fieldOpen()) { redrawOwed = true; return; }
  redrawOwed = false;
  if (refreshOwed && !typing()) { refreshOwed = false; setTimeout(refresh, 0); }
  const key = focusKey();
  root.replaceChildren();
  rail.replaceChildren();
  if (!state) return;
  if (saved) shell.dataset.saved = '1'; else delete shell.dataset.saved;
  syncFoot();
  const { spaces, open } = groups();
  const names = spaceNames(spaces);
  const view = viewedSpace(spaces, names);
  if (PanelZoom.on) { syncNotes(null, []); PanelZoom.draw({ spaces, names, view, key }); sayHold(); return; }
  col.dataset.hue = view ? hueOf(view) : 'none';
  renderRail(names, view);
  { const pin = pinLineEl(); if (pin) root.append(pin); }   // PINHINT: above the edge line
  { const line = edgeLineEl(); if (line) root.append(line); }   // EDGELINE: the very top
  if (mode !== 'notes') { const ai = aiTabEl(); if (ai) root.append(ai); } // the AI mega tab comes first
  // the speed run takes the panel while it is on; otherwise its one quiet line sits on top while asks wait
  const run = mode !== 'notes' ? askRunView() : null;
  if (run) {
    syncNotes(null, []); // the run takes the panel: a Board left open by notes mode closes
    root.append(run);
    if (error) root.append(el('div', { class: 'error', role: 'alert' }, error));
    if (runFocus && run.dataset.ask !== runLeft) { runFocus = false; runLeft = null; run.querySelector('.ask-answer')?.focus(); } else if (!runFocus) restoreFocus(key);
    return;
  }
  if (mode !== 'notes') { const line = askRunLine(); if (line) root.append(line); }
  const fieldNode = fieldEl();
  // Room mode: where the user is in the room, only while the rail shows the room's own space (rail and crumbs always agree).
  // A room with rooms inside shows them; a room with none keeps its crumbs over the normal body, never an empty one
  const roomOn = bubble && !bubble.left && bubble.room.split('/')[0] === view;
  // Switch on: no room-only swap; the one panel keeps its shape and where the user is in the room nests under Room (megaList)
  if (roomOn && !panelOne && bubble.kids.length) {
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
  if (roomOn && !panelOne) root.append(roomSection(view));

  if (view) {
    if (fieldNode) root.append(fieldNode);
    root.append(spaceSection(view, spaces.get(view) || []));
  } else {
    root.append(el('section', { class: 'space' },
      el('div', { class: 'space-head' }, el('span', {}, tr('spaces'))),
      el('p', { class: 'empty' }, `${tr('noSpaces')} ${tr('welcomeSpace')} `,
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
  // no "Open windows" list; the user's everyday window is the "My tabs" button's job
  const loose = looseAsks();
  if (loose) root.append(loose);
  if (state.deleted?.length) {
    root.append(el('button', { class: 'quiet', type: 'button', onclick: () => act(() => megaCall('undoClose')) }, tr('undoClose')));
  }
  if (info && info.files === false && !ownFolder && !OneList.on) {   // one place says it at the top of its list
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

// The foot of the left column. In the drawer: Keep open and Settings. In Chrome's own side panel with the switch on: Settings
// alone (Keep open means nothing there, the panel is already kept). One fixed spot whatever the lists hold.
let drawerPinned = false;   // this window keeps the drawer out (the worker holds it)
const keepLabel = () => { const n = document.querySelector('#drawer-foot .keep .foot-nm'); if (n) n.textContent = tr(drawerPinned ? 'closeDrawer' : 'keepOpen'); };
function footEl() {
  const foot = el('div', { id: 'drawer-foot' },
    ...(inDrawer ? [
    // Keep open pins the drawer in this window, where it is; pinned, the same button reads Close and unpins (the worker tells the
    // page, which takes the drawer away). No side panel: the toolbar icon still opens that.
    el('button', { class: 'foot keep', type: 'button', onclick: () => {
      const want = !drawerPinned;
      mega('drawerPin', { windowId, set: want }).then(() => { drawerPinned = want; keepLabel(); }, (e) => { error = String(e.message || e); render(); });
    } }, el('span', { class: 'foot-ic' }, footIcon(['M2.5 3.5h11v9h-11z', 'M10 3.5v9'])), el('span', { class: 'foot-nm' }, tr(drawerPinned ? 'closeDrawer' : 'keepOpen')))] : []),
    el('button', { class: 'foot settings', type: 'button', title: tr('settingsOpen'), onclick: () => {
      openPage('settings.html').then(() => { if (inDrawer) tellDrawer('done'); }, (e) => { error = String(e.message || e); render(); });
    } }, el('span', { class: 'foot-ic' }, footIcon(['M8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z', 'M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4'])), el('span', { class: 'foot-nm' }, tr('settingsPage'))));
  return foot;
}
function syncFoot() {
  const have = document.getElementById('drawer-foot');
  const want = (inDrawer || panelOne) && !PanelZoom.on;   // zoom has its own foot
  document.body.classList.toggle('panel-foot', want && !inDrawer);
  if (want && !have) document.body.append(footEl());
  else if (!want && have) have.remove();
}

function drawerChrome() {
  document.body.classList.add('drawer');
  syncFoot();
  // Captured before the panel's own handlers: an Esc that ends typing a name stays with the name
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !typing() && !(e.target instanceof HTMLInputElement)) tellDrawer('esc'); }, true);
  document.documentElement.addEventListener('mouseleave', () => tellDrawer('out'));
  document.documentElement.addEventListener('mouseenter', () => tellDrawer('in'));
}

// The zoom panel in the drawer stands beside the squares at the edge (edge-content.js, squares). The page says which square was
// clicked, now and at every later click. A web page around the frame can say it too: it only changes which space is shown.
let besideSquares = false, pointerIn = false, holding = false, toldSpace;
const choseMega = (r) => { if (inDrawer && r?.windowId !== undefined) tellDrawer('done'); };
function squaresPane() {
  besideSquares = true;
  document.documentElement.addEventListener('mouseleave', () => { pointerIn = false; });
  document.documentElement.addEventListener('mouseenter', () => { pointerIn = true; });
  for (const type of ['focusin', 'input']) document.addEventListener(type, sayHold);
  document.addEventListener('focusout', () => setTimeout(sayHold, 200));   // a name field left empty goes 150 ms after its focus (one-list.js)
  return new Promise((ready) => {
    setTimeout(ready, 200);   // a page that does not answer: the panel picks its place
    window.addEventListener('message', (e) => {
      if (e.source !== parent || typeof e.data !== 'object' || e.data === null || !('megaSpace' in e.data)) return;
      if (typeof e.data.megaSpace === 'string') {
        toldSpace = undefined;
        PanelZoom.goTo(e.data.megaSpace);
        if (state) render();
      }
      ready();
    });
    tellDrawer('ready');
  });
}
// Something typed that would be lost: a field the user is in, one that holds text the user typed, or an answer not sent yet
function typedText() {
  if ([...askDrafts.values()].some((v) => v.trim())) return true;
  return [...document.querySelectorAll('input, textarea')].some((n) => (n === document.activeElement && document.hasFocus()) || (n.value.trim() && n.value !== n.defaultValue && !n.classList.contains('mood-input')));
}
function sayHold() {
  if (!besideSquares || typedText() === holding) return;
  holding = !holding;
  tellDrawer(holding ? 'hold' : 'free');
  if (!holding && !pointerIn) tellDrawer('out');
}
// The space shown, for the mark on its square. Not by postMessage: the page around the frame reads those, and a name is the user's.
async function tellSpace(space) {
  if (!besideSquares || space === toldSpace) return;
  toldSpace = space;
  const tab = await chrome.tabs.getCurrent();
  if (tab) await chrome.tabs.sendMessage(tab.id, { megaEdge: 'space', space }).catch(() => {});   // the page is gone: nothing to mark
}

(async () => {
  localize();
  if (inDrawer) drawerChrome();
  // The browser window this panel belongs to. A test opens the page elsewhere and says which with ?window=.
  const reading = readSaved();
  const listing = Promise.all([OneList.load(), PanelZoom.load()]);
  windowId = Number(new URLSearchParams(location.search).get('window')) || (await chrome.windows.getCurrent()).id;
  await listing;   // before the first draw: it decides the layout
  if (PanelZoom.on && inDrawer) await squaresPane();
  if (PanelZoom.on) OneList.serve();
  PanelZoom.init();
  OneList.init({ el, root, windowId, inDrawer, openPage, render: drawSoon,
    done: () => { if (inDrawer) tellDrawer('done'); }, fail: (e) => { error = String(e?.message || e); render(); } });
  await drawSaved(reading);   // before anything wakes the worker, and before the listeners below: nothing newer can be on screen yet
  if (inDrawer) mega('drawerPin', { windowId }).then((r) => { drawerPinned = !!r?.pinned; keepLabel(); }, () => {});   // only now is the window known
  // Stay current: storage changes on every switch/create/delete; tab counts change with tabs.
  // The record of what each tab was (megaTabs, megatabs.js) changes as pages load: it is not a reason to draw again
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'session' && Object.keys(changes).every((k) => k === 'megaTabs')) return;
    // the panel switch turned on: the colour card has no place any more (its colour is Settings'), so it never holds the redraw
    if (area === 'local' && PanelList.isOn(changes.megaEdge?.newValue)) palette = false;
    // another panel switched Tabs/Notes: follow it at once; a redraw waits while a name or the colour card's label is being typed
    if (area === 'local' && changes.megaPanelMode) {
      const m = changes.megaPanelMode.newValue === 'notes' && !panelOne ? 'notes' : 'tabs';
      modeStamp++;
      if (notesHeld && m === 'notes') { clearInterval(notesHeld); notesHeld = null; }
      if (m !== mode && m === 'tabs' && mode === 'notes' && notesUnsaved()) holdForNotes();
      else if (m !== mode) {
        mode = m;
        // a name being typed or a drag in progress is not redrawn under the hand: the new mode shows at the next redraw
        if (state && !(editing || field || askTyping() || drag?.on || document.activeElement?.classList?.contains('mood-input'))) render();
        else { refreshOwed = true; if (document.activeElement?.classList?.contains('mood-input')) modeHeld = true; }
      }
    }
    // a rename (workspaces, written after the folder moved), new space or delete made in another panel: the folder list behind the rail is read again
    if (area === 'local' && (changes.megaNames || changes.workspaces || changes.megaOpened)) {
      loadInfo().then(() => { if (!drag?.on) drawSoon(); });
    }
    readSoon();
  });
  for (const ev of [chrome.tabs.onCreated, chrome.tabs.onRemoved, chrome.windows.onFocusChanged]) {
    ev.addListener(readSoon);
  }
  // Window titles change as pages load; refresh quietly after they settle.
  let titleTimer;
  chrome.tabs.onUpdated.addListener((_id, change) => {
    if (!change.title) return;
    clearTimeout(titleTimer);
    titleTimer = setTimeout(readSoon, 400);
  });
  await send({ type: 'seed' }).catch(() => {});   // first run only: the Me starter space
  await Promise.all([refresh(), loadInfo(), loadSectionsSwitch(), loadAiSwitch(), loadGlanceSwitch(), loadEdgeLine(), loadPinLine()]);
  // the edge switched in Settings (or by the line) redraws the line
  chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.megaEdge) loadEdgeLine().then(render, () => {}); });
  // a notes folder chosen on the Board or the Set up page (storage.js): "Files are off" goes at once
  chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.megaFolderAt) loadInfo().then(render, () => {}); });
  render();
  // first run only: three steps, a space, a mega tab, the Board (tour.js); never in the drawer
  const zoomSteps = PanelZoom.on ? PanelZoom.tourSteps() : null;
  const tour = (ready) => zoomSteps?.length === 0 ? null : Tour.maybeStart(zoomSteps || [
    { sel: "#rail .swap", text: tr('tourSpace') },
    { sel: ".mega", text: tr('tourMega') },
    { sel: "button.quiet.board", text: tr('tourBoard') },
  ], ready).catch(() => {});
  // with no space yet it waits until this window shows the first one (refresh)
  if (!inDrawer) { const ready = state.workspaces.some((w) => !isDefaultName(w.name)); tour(ready); if (!ready) tourWaits = tour; }
  // Room mode follows the active tab of this window and the bubble page's address (a hash change arrives as a url change)
  chrome.tabs.onActivated.addListener((x) => { if (x.windowId === windowId) syncBubble(true); });
  // The page marked as the one in front follows the window (panel switch on; a moved tab changes the order too)
  for (const ev of [chrome.tabs.onActivated, chrome.tabs.onMoved]) ev.addListener(() => { if (panelOne) readSoon(); });
  chrome.tabs.onUpdated.addListener((_id, change, tab) => {
    if (!change.url || tab.windowId !== windowId) return;
    syncBubble();
    // switch on: a page's address is what the list shows, and a reader's hash says which note row is current (a note picked
    // in the reader, or the panel moving the open reader to another note, changes only the hash, never the title)
    if (panelOne) readSoon();
  });
  chrome.tabs.onRemoved.addListener(() => syncBubble());
  syncBubble();
  loadAsks();
  setInterval(loadAsks, 3000);
  loadAiTab();
  setInterval(loadAiTab, 3000);
  if (glanceOn) setInterval(() => { if (glanceView && !typing()) glanceFor(glanceView); }, GLANCE_MS);   // the glance stays current
  // After the extension reloads itself in development, this page's connection is gone: reload it.
  setInterval(() => { if (!chrome.runtime?.id) location.reload(); }, 1000);
})();
