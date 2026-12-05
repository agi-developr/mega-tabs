// Mega tabs: Edge rail, the service worker side. Loaded by megatabs.js (importScripts), after the
// `mega` port exists.
//
// The Edge rail is opt-in. With it on, a small script (edge-content.js) runs in web pages and shows a rail of
// mood-colored squares at the screen edge, one per space, in size S, M or L; with size `hidden` the rail stays
// away until the pointer rests at the edge, and with size `drawer` the whole panel (sidepanel.html in a frame) comes
// out of the edge the same way. It needs the optional host permission `<all_urls>` and a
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
// The host permission the rail asks for: whatever the manifest lists as optional (`<all_urls>`). The
// Settings page asks for exactly this list (edgeState gives it), so the manifest is its one home.
const EDGE_ORIGINS = chrome.runtime.getManifest?.().optional_host_permissions ?? [];
const EDGE_MATCHES = ['http://*/*', 'https://*/*'];
// background.js refuses a message from any other origin than this one
const EDGE_OWN_ORIGIN = chrome.runtime.getURL('').replace(/\/$/, '');
const EDGE_SIZES = ['s', 'm', 'l', 'hidden', 'drawer'];
const edgeSizeOf = (v) => (EDGE_SIZES.includes(v) ? v : 'm');

async function edgeSetting() {
  const { megaEdge } = await chrome.storage.local.get(EDGE_KEY);
  return { on: !!megaEdge?.on, side: megaEdge?.side === 'right' ? 'right' : 'left', size: edgeSizeOf(megaEdge?.size) };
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
// the script when it loads.
async function edgeInjectOpenTabs() {
  const tabs = await chrome.tabs.query({ url: EDGE_MATCHES }).catch(() => []);
  for (const t of tabs) {
    if (t.discarded || t.id === undefined) continue;
    await chrome.scripting.executeScript({ target: { tabId: t.id }, files: [EDGE_FILE] }).catch(() => {});
  }
}

// Brings the registration in line with the setting and the permission held. Runs at every worker start
// and when the permission is removed (from chrome://extensions), so the three never disagree: a setting
// that is on without its permission is turned off, and a script is never registered while off.
async function edgeSync() {
  const set = await edgeSetting();
  const held = await edgeHasPermission();
  if (set.on && !held) {
    await chrome.storage.local.set({ [EDGE_KEY]: { on: false, side: set.side, size: set.size } });
    return edgeUnregister();
  }
  if (set.on) return edgeRegister();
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
  if (on) {
    await edgeRegister();
    await chrome.storage.local.set({ [EDGE_KEY]: { on, side, size } });
    await edgeInjectOpenTabs();
  } else {
    // First the setting, so scripts in open pages remove themselves; then the script and the permission
    await chrome.storage.local.set({ [EDGE_KEY]: { on, side, size } });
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
  const space = cur ? cur.space : named[0]?.space ?? null;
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
  return megaSwapSpace(m.windowId, m.space);
};

// The Back square: shows the previous mega tab, no reload (the same engine call as the panel's Back)
async function edgeBack(m) {
  const id = await edgeBackTarget(m.windowId);
  if (!id) return { wsId: null };
  await userAction(() => switchToLast(m.windowId));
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
    // While the browser quits, storage refuses the read ("The browser is shutting down."); its pages are closing anyway
    if (!(await edgeSetting().catch(() => ({ on: false }))).on) return;
    const was = changes.windowWs.oldValue || {};
    const now = changes.windowWs.newValue || {};
    for (const win of Object.keys(now)) {
      if (was[win] === now[win]) continue;
      const tabs = await chrome.tabs.query({ windowId: Number(win), url: EDGE_MATCHES }).catch(() => []);
      edgePoke(tabs.map((t) => t.id));
    }
  });
}
if (chrome.tabs?.onAttached?.addListener) {
  chrome.tabs.onAttached.addListener((tabId) => edgePoke([tabId]));
}

// A script in a web page (edge-content.js) may ask these and nothing else; each acts on its own tab's window
for (const type of ['edgeRail', 'edgeGo', 'edgeBack']) MEGA_PUBLIC.add(type);
Object.assign(MEGA_OPS, {
  openPanel: (m) => edgeOpenPanel(m.windowId),
  edgeState: () => edgeState(),
  setEdge: (m) => edgeSet(m),
  edgeRail: (m) => edgeRail(m.windowId),
  edgeGo: (m) => edgeGo(m),
  edgeBack: (m) => edgeBack(m),
});

if (chrome.permissions?.onRemoved?.addListener) {
  chrome.permissions.onRemoved.addListener(() => edgeSync().catch((e) => console.warn('[megatabs] edge not synced', e)));
}
if (chrome.scripting?.getRegisteredContentScripts) {
  edgeSync().catch((e) => console.warn('[megatabs] edge not synced', e));
}
