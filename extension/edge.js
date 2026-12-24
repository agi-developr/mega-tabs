// Mega tabs: Edge rail, the service worker side. Loaded by megatabs.js (importScripts), after the
// `mega` port exists.
//
// The Edge rail is opt-in. With it on, a small script (edge-content.js) runs in web pages and shows a rail of
// mood-colored squares at the screen edge, one per space, in size S, M or L; with size `hidden` the rail stays
// away until the pointer rests at the edge, and with size `drawer` the whole panel (sidepanel.html in a frame) comes
// out of the edge the same way (with the zoom panel on: a column of squares, and the panel beside it on a click). It needs the optional host permission the manifest lists and a
// registered content script:
//
//   off  -> no content script is registered and no host permission is held (both are removed together)
//   on   -> the permission is held (the Settings page asks for it from a click) and the script is
//           registered, so every page loaded from now on has it; open tabs get it right away
//
// The setting lives in storage.local `megaEdge` = { on, side, size }. The script in each page watches that key,
// so turning it off, or changing the side or size, takes effect in open tabs without a reload.

const EDGE_KEY = 'megaEdge';
const EDGE_SCRIPT_ID = 'megatabs-edge';
const EDGE_FILE = 'edge-content.js';
// The host permission the rail asks for: whatever the manifest lists as optional (`<all_urls>`; http and https in the Store build). The
// Settings page asks for exactly this list (edgeState gives it), so the manifest is its one home.
const EDGE_ORIGINS = chrome.runtime.getManifest?.().optional_host_permissions ?? [];
const EDGE_MATCHES = ['http://*/*', 'https://*/*'];
// Our own pages that carry the drawer too (a script tag, not a registered script): a note page and a 3D room
const EDGE_OWN_MATCHES = ['board.html*', 'bubble.html*'].map((p) => chrome.runtime.getURL(p));
// background.js refuses a message from any other origin than this one
const EDGE_OWN_ORIGIN = chrome.runtime.getURL('').replace(/\/$/, '');
const EDGE_SIZES = ['s', 'm', 'l', 'hidden', 'drawer'];
const edgeSizeOf = (v) => (EDGE_SIZES.includes(v) ? v : 'm');

// megaEdge.foldLoose (the panel's "Unsorted" fold, panel-list.js) is on unless set false: a false is carried through
// every write of the setting below, so changing the side or the size never turns the fold back on
const edgeFoldOf = (v) => (v?.foldLoose === false ? { foldLoose: false } : {});

// Size drawer comes out as a column of squares while the zoom panel is on (panel-zoom.json in this copy of the extension). A page
// must know it before the pointer reaches the edge, so the answer waits in storage.local `edgeSquares` beside the setting; with
// the file absent there is no such key.
const EDGE_SQUARES_KEY = 'edgeSquares';
async function edgeSquares() {
  const on = await fetch(chrome.runtime.getURL('panel-zoom.json'), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => j?.on === true).catch(() => false);
  const had = (await chrome.storage.local.get(EDGE_SQUARES_KEY))[EDGE_SQUARES_KEY] === true;
  if (on && !had) await chrome.storage.local.set({ [EDGE_SQUARES_KEY]: true });
  if (!on && had) await chrome.storage.local.remove(EDGE_SQUARES_KEY);
}

async function edgeSetting() {
  const { megaEdge } = await chrome.storage.local.get(EDGE_KEY);
  return { on: !!megaEdge?.on, side: megaEdge?.side === 'right' ? 'right' : 'left', size: edgeSizeOf(megaEdge?.size), ...edgeFoldOf(megaEdge) };
}

function edgeHasPermission() {
  return chrome.permissions.contains({ origins: EDGE_ORIGINS });
}
const edgeRegistered = async () => (await chrome.scripting.getRegisteredContentScripts({ ids: [EDGE_SCRIPT_ID] })).length > 0;

async function edgeRegister() {
  if (await edgeRegistered()) return;
  await chrome.scripting.registerContentScripts([{
    id: EDGE_SCRIPT_ID,
    js: [EDGE_FILE],
    matches: EDGE_MATCHES,
    runAt: 'document_idle',
    persistAcrossSessions: true,
  }]);
}

async function edgeUnregister() {
  if (await edgeRegistered()) await chrome.scripting.unregisterContentScripts({ ids: [EDGE_SCRIPT_ID] });
}

// Pages that are open now: the registered script only reaches pages loaded after it. The script guards
// against running twice. A tab that cannot be reached (discarded, a page that is gone) is skipped; it gets
// the script when it loads. The tabs the user sees come first, and a page that never answers holds up no other.
// Before the script, the page's old one, if a reload of Mega Tabs left it there without its extension, is told to go
// (edge-content.js `gone`: a living one ignores the word).
const edgeSayGone = () => { document.dispatchEvent(new Event('megatabs-edge-gone')); };
async function edgeInjectOpenTabs() {
  const tabs = (await chrome.tabs.query({ url: EDGE_MATCHES }).catch(() => [])).filter((t) => !t.discarded && t.id !== undefined);
  tabs.sort((a, b) => Number(!!b.active) - Number(!!a.active));
  await Promise.all(tabs.map(async (t) => {
    const target = { tabId: t.id };
    await chrome.scripting.executeScript({ target, func: edgeSayGone }).catch(() => {});
    await chrome.scripting.executeScript({ target, files: [EDGE_FILE] }).catch(() => {});
  }));
}

// a reload or an update of Mega Tabs (every go-live) cuts the script in each open page off from it, and Chrome puts no
// new one there. So the first worker of a new load does it, once: storage.session is empty then, and kept while the worker
// only sleeps and wakes.
const EDGE_REACHED_KEY = 'edgeReached';
async function edgeReachOpenTabs() {
  if ((await chrome.storage.session.get(EDGE_REACHED_KEY))[EDGE_REACHED_KEY]) return;
  await chrome.storage.session.set({ [EDGE_REACHED_KEY]: true });
  await edgeInjectOpenTabs();
}

// Brings the registration in line with the setting and the permission held. Runs at every worker start
// and when the permission is removed (from chrome://extensions), so the three never disagree: a setting
// that is on without its permission is turned off, and a script is never registered while off.
async function edgeSync() {
  const set = await edgeSetting();
  const held = await edgeHasPermission();
  if (set.on && !held) {
    await chrome.storage.local.set({ [EDGE_KEY]: { on: false, side: set.side, size: set.size, ...edgeFoldOf(set) } });
    return edgeUnregister();
  }
  if (set.on) {
    await edgeRegister();
    return edgeReachOpenTabs();
  }
  await edgeUnregister();
  if (held) await chrome.permissions.remove({ origins: EDGE_ORIGINS });
}

// { on, side, size }. on: true needs the permission already held (the page asks for it from a click: Chrome only
// shows that question for a user gesture). Own pages only (not in MEGA_PUBLIC).
async function edgeSet(m) {
  const side = m.side === 'right' ? 'right' : 'left';
  const size = edgeSizeOf(m.size);
  const on = !!m.on;
  if (on && !(await edgeHasPermission())) {
    throw Object.assign(new Error('The edge rail needs permission to run on web pages'), { code: 'no-permission' });
  }
  await edgePinEdit((all) => { for (const k of Object.keys(all)) delete all[k]; });   // off, or another side or size: no drawer stays pinned
  const fold = edgeFoldOf((await chrome.storage.local.get(EDGE_KEY))[EDGE_KEY]);
  if (on) {
    await edgeRegister();
    await chrome.storage.local.set({ [EDGE_KEY]: { on, side, size, ...fold } });
    await edgeInjectOpenTabs();
  } else {
    // First the setting, so scripts in open pages remove themselves; then the script and the permission
    await chrome.storage.local.set({ [EDGE_KEY]: { on, side, size, ...fold } });
    await edgeUnregister();
    if (await edgeHasPermission()) await chrome.permissions.remove({ origins: EDGE_ORIGINS });
  }
  return edgeState();
}

async function edgeState() {
  const set = await edgeSetting();
  return { ...set, origins: EDGE_ORIGINS, permission: await edgeHasPermission(), registered: await edgeRegistered() };
}

// What the switcher in a page may know: the mega tabs of one space and which is shown. Not the other
// spaces, tab counts, titles or addresses.
async function edgeView(windowId) {
  const st = await stateFor(windowId);
  const named = st.workspaces.filter((w) => !megaIsDefaultName(w.name)).map((w) => ({ id: w.id, ...megaSplit(w.name) }));
  const cur = named.find((w) => w.id === st.current);
  const last = named.find((w) => w.id === st.lastNamedWs);
  const space = cur ? cur.space : last ? last.space : named[0]?.space ?? null;
  return {
    space,
    megas: named.filter((w) => w.space === space).map((w) => ({ id: w.id, name: w.mega, current: w.id === st.current })),
  };
}

// ---- the rail's own questions

// The mega tab "back" would show in this window: the one it showed before (the engine keeps it, prevWs, and
// switchToLast goes there), if it still exists and is not the one shown now
async function edgeBackTarget(windowId) {
  const { workspaces } = await getConfig();
  const st = await sess();
  const id = st.prevWs[windowId];
  return id && id !== st.windowWs[windowId] && workspaces.some((w) => w.id === id) ? id : null;
}

// What the rail in a page may know: each space's name and mood color, which one is shown, and whether "back"
// has somewhere to go. Not mega tab names, tab counts, titles or addresses.
async function edgeRail(windowId) {
  const { workspaces } = await getConfig();
  const { styles, hues } = await megaSpaceStyles();
  const shownId = (await sess()).windowWs[windowId];
  const shown = workspaces.find((w) => w.id === shownId);
  const current = shown && !megaIsDefaultName(shown.name) ? megaSplit(shown.name).space : null;
  const names = [];
  for (const w of workspaces) {
    if (megaIsDefaultName(w.name)) continue;
    const { space } = megaSplit(w.name);
    if (!names.includes(space)) names.push(space);
  }
  return {
    spaces: names.map((name) => ({ name, hue: hues.includes(styles[name]?.color) ? styles[name].color : 'none', current: name === current })),
    back: (await edgeBackTarget(windowId)) !== null,
  };
}

// A click on a square: the space's LAST USED mega tab is shown. With none, nothing is opened: the answer is
// { wsId: null, megas } and the rail lists that space's mega tabs to choose from (megaSwapSpace, the panel's own call).
const edgeGo = (m) => {
  if (typeof m.space !== 'string') throw new Error('no space');
  return megaSwapSpace(m.windowId, m.space, undefined, { open: true });
};

// The Back square: shows the previous mega tab, no reload (the same engine call as the panel's Back)
async function edgeBack(m) {
  const id = await edgeBackTarget(m.windowId);
  if (!id) return { wsId: null };
  await userAction(() => backWs(m.windowId)); // through showWs
  return { wsId: id };
}

// Must run in the same turn as the click that asked: sidePanel.open() works only as the first thing after a
// user gesture, and nothing may be awaited before it.
function edgeOpenPanel(windowId) {
  if (!chrome.sidePanel?.open) throw new Error('This Chrome cannot open the side panel from a page');
  return chrome.sidePanel.open({ windowId }).then(() => ({ opened: true }));
}

// The rail in a page draws which space is shown and whether Back has somewhere to go. A switch changes both, in
// every page of the window, so the pages are told to ask again: when the window shows another mega tab (windowWs),
// and when a tab arrives in a window (the engine moves the tabs of a mega tab between windows). A page without the
// script, or one that is gone, does not answer; that is fine. Only the fact that something changed is sent.
const edgePokeTimer = new Map();
function edgePoke(tabIds) {
  if (!chrome.tabs?.sendMessage) return;
  for (const id of tabIds) {
    clearTimeout(edgePokeTimer.get(id));
    edgePokeTimer.set(id, setTimeout(async () => {
      edgePokeTimer.delete(id);
      try {
        if (!(await edgeSetting()).on) return;
        await chrome.tabs.sendMessage(id, { megaEdge: 'refresh' });
      } catch {
        // The page is gone or has no script, or the browser is shutting down (storage refuses the read): nothing to refresh
      }
    }, 200));
  }
}
if (chrome.storage?.onChanged?.addListener) {
  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== 'session' || !changes.windowWs) return;
    // While the browser quits, storage refuses the read; its pages are closing anyway
    if (!(await edgeSetting().catch(() => ({ on: false }))).on) return;
    const was = changes.windowWs.oldValue || {};
    const now = changes.windowWs.newValue || {};
    for (const win of Object.keys(now)) {
      if (was[win] === now[win]) continue;
      const tabs = await chrome.tabs.query({ windowId: Number(win), url: [...EDGE_MATCHES, ...EDGE_OWN_MATCHES] }).catch(() => []);
      edgePoke(tabs.map((t) => t.id));
    }
  });
}
if (chrome.tabs?.onAttached?.addListener) {
  chrome.tabs.onAttached.addListener((tabId) => edgePoke([tabId]));
}

// ---- the pinned drawer (piece 3)
// storage.session drawerPinned = { [windowId]: true }: the drawer stays out in that window until Esc. Page scripts never read
// storage; they ask this op. A page acts on its own window only (the port forces it); the drawer's own frame names the window
// the project opened in. One edit at a time, and nothing but the one read sits between the read and the write.
let edgePinQueue = Promise.resolve();
function edgePinEdit(fn) {
  const run = edgePinQueue.then(async () => {
    const { drawerPinned } = await chrome.storage.session.get('drawerPinned');
    const all = { ...(drawerPinned || {}) };
    fn(all);
    await chrome.storage.session.set({ drawerPinned: all });
  });
  edgePinQueue = run.catch(() => {});
  return run;
}

// Every tab of the window, our own pages too, hears that its pin changed (refresh() ignores drawers, so this is its own word)
async function edgePinTell(windowId) {
  if (!chrome.tabs?.sendMessage) return;
  const tabs = await chrome.tabs.query({ windowId, url: [...EDGE_MATCHES, ...EDGE_OWN_MATCHES] }).catch(() => []);
  for (const t of tabs) chrome.tabs.sendMessage(t.id, { megaEdge: 'pin' }).catch(() => {});
}

// { set: true | false } pins or unpins m.windowId; without `set` it answers { pinned }
async function edgePin(m) {
  if (!Number.isInteger(m.windowId)) throw new Error('no window');
  if (m.set === undefined) return { pinned: !!(await chrome.storage.session.get('drawerPinned')).drawerPinned?.[m.windowId] };
  const want = m.set === true;
  await edgePinEdit((all) => { if (want) all[m.windowId] = true; else delete all[m.windowId]; });
  await edgePinTell(m.windowId);
  return { pinned: want };
}
// A closed window forgets its pin
if (chrome.windows?.onRemoved?.addListener) {
  chrome.windows.onRemoved.addListener((id) => { edgePinEdit((all) => { delete all[id]; }).catch(() => {}); });
}


// A script in a web page (edge-content.js) may ask these and nothing else; each acts on its own tab's window
for (const type of ['edgeRail', 'edgeGo', 'edgeBack', 'edgeMine', 'drawerPin']) MEGA_PUBLIC.add(type);
Object.assign(MEGA_OPS, {
  openPanel: (m) => edgeOpenPanel(m.windowId),
  edgeState: () => edgeState(),
  setEdge: (m) => edgeSet(m),
  edgeRail: (m) => edgeRail(m.windowId),
  edgeGo: (m) => edgeGo(m),
  edgeBack: (m) => edgeBack(m),
  edgeMine: (m) => userAction(() => megaMyTabs(m.windowId)),   // "My tabs": the user's everyday tabs come forward, nothing moves or reloads (megatabs.js)
  drawerPin: (m) => edgePin(m),
});

if (chrome.permissions?.onRemoved?.addListener) {
  chrome.permissions.onRemoved.addListener(() => edgeSync().catch((e) => console.warn('[megatabs] edge not synced', e)));
}
if (chrome.scripting?.getRegisteredContentScripts) {
  edgeSquares().catch((e) => console.warn('[megatabs] edge squares not read', e));
  edgeSync().catch((e) => console.warn('[megatabs] edge not synced', e));
}
