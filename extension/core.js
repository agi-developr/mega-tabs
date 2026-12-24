// Hintergrundlogik, Grundlagen: Speicher, Ablauf, Fenster erkennen, Tabs bewegen

const STASH_PAGE = chrome.runtime.getURL('stash.html');
// Ablage-Seite mit ?shown#<id>: Titel ohne Schlüssel, das KWin-Skript versteckt sie nicht (stash.js)
const SHOWN = 'shown';
const COLORS = ['#3b82f6', '#ef4444', '#22c55e', '#f59e0b', '#a855f7', '#ec4899', '#14b8a6', '#64748b'];

let switching = 0; // > 0, solange wir selbst Tabs verschieben
// Dabei selbst angelegte Tabs; dropStartCopies merkt sie sich als nicht wiederhergestellt
const ownTabs = new Set();

// Führt fn aus, während die Tab-Ereignisse die eigenen Änderungen übergehen
async function moving(fn) {
  switching++;
  try {
    return await fn();
  } finally {
    switching--;
  }
}

// ---------------------------------------------------------------- Speicher

function newId() {
  return Math.random().toString(36).slice(2, 10);
}

async function getConfig() {
  let { workspaces, lastWs } = await chrome.storage.local.get(['workspaces', 'lastWs']);
  if (!Array.isArray(workspaces) || workspaces.length === 0) {
    workspaces = [{ id: newId(), name: tr('defaultWorkspace'), color: COLORS[0], emoji: '' }];
    await chrome.storage.local.set({ workspaces });
  }
  if (!workspaces.some((w) => w.id === lastWs)) lastWs = workspaces[0].id;
  return { workspaces, lastWs };
}

// Geräteeigener Schlüssel im Titel der Ablage-Fenster (stash.js). Das KWin-Skript
// versteckt nur Fenster mit diesem Schlüssel, install.sh trägt ihn in kwinrc ein.
async function ensureToken() {
  let { token } = await chrome.storage.local.get('token');
  if (!token) {
    token = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
    await chrome.storage.local.set({ token });
  }
  return token;
}

// change(folders), when given, runs under the same lock as every other writer of these keys (space-folder.js) and gives what
// changes with the names, all in one write: { folders, set: other keys, drop: keys to take away afterwards }
async function saveWorkspaces(workspaces, change) {
  await SpaceFolder.alone(async () => {
    const { workspaces: old } = await chrome.storage.local.get('workspaces');
    const kept = await SpaceFolder.read();
    const { folders = kept, set = {}, drop = [] } = (await change?.(kept)) ?? {};
    const next = megaAppeared(folders, old, workspaces);
    const changed = JSON.stringify(next) !== JSON.stringify(kept);
    await chrome.storage.local.set({ ...set, ...(changed ? { [SpaceFolder.KEY]: next } : {}), workspaces });
    if (drop.length) await Promise.resolve(chrome.storage.local.remove(drop)).catch((e) => console.warn('[megatabs] old room not removed', e));
  });
  await buildMenus();
}

// Laufzeitzustand (überlebt Neustarts des Service Workers, nicht des Browsers)
async function sess() {
  // prevWs: je Hauptfenster der Workspace, den es vor dem jetzigen zeigte
  // ownWin: the windows the product itself opened for a mega tab. Only those are ever hidden by it; a window the user opened,
  // or one whose origin is unknown, is never minimised, closed or discarded whatever mega tab it shows.
  // madeWin: the windows the product itself created (showInNewWindow), a subset of ownWin. "May hide" and "may close" are two facts: only
  // a window the product created is ever closed (Close of a project). An older build saved only the hide mark: that window is the user's.
  // dragIn: tabId -> { from, win }: a page the user dragged into the window win from the workspace from. Unlike tabOrigin (a hint for
  // where a new window belongs, cleared by every reconcile) it lasts as long as the page sits in that window.
  const s = await chrome.storage.session.get(['windowWs', 'prevWs', 'lastTab', 'tabOrigin', 'ownWin', 'madeWin', 'dragIn']);
  return { windowWs: s.windowWs || {}, prevWs: s.prevWs || {}, lastTab: s.lastTab || {}, tabOrigin: s.tabOrigin || {}, ownWin: s.ownWin || {}, madeWin: s.madeWin || {}, dragIn: s.dragIn || {} };
}

async function saveSess(s) {
  await chrome.storage.session.set(s);
}

// storage.session hat eine feste Größe: 10 MB, in Chrome vor Version 112 nur 1 MB. Ist sie
// voll, scheitert jedes Speichern des Laufzeitzustands: Wechsel brechen ab, und neue
// Fenster kommen nicht mehr in die Sicherung. Bei 1 MB zeigt das Popup einen Hinweis,
// ab 98 % warnen Popup und Plakette.
const SESSION_ROOMY = 10 * 1024 * 1024;
const SESSION_FULL = 0.98;
let sessionFull = false;

async function sessionUsage() {
  const area = chrome.storage.session;
  const quota = area.QUOTA_BYTES || SESSION_ROOMY;
  let used;
  try {
    used = await area.getBytesInUse(null);
  } catch {
    // Ohne getBytesInUse wie Chromium schätzen: Schlüssel, Wert als JSON und etwa 64 Byte je Eintrag
    used = Object.entries(await area.get(null)).reduce((n, [k, v]) => n + k.length + JSON.stringify(v).length + 64, 0);
  }
  const full = used >= quota * SESSION_FULL;
  if (full !== sessionFull) {
    sessionFull = full;
    await updateAllIcons();
  }
  return { used, quota, tight: quota < SESSION_ROOMY, full };
}

// Nach jeder Sicherung; ein Fehler beim Messen soll nichts anderes aufhalten
const checkSession = () => sessionUsage().catch((e) => console.warn('[workspaces] Speicher messen', e));

// Gesicherte Tabs eines Workspace: erst die gezeigten, dann die der Ablage, dann die
// beim Aufbau zurückgestellten (keepLater)
const savedOf = (b) => [...(b?.shown || []), ...(b?.stash || []), ...(b?.later || [])];

// a restore opens each saved entry once; the same URL in two groups stays two entries.
const onceEach = (list) => {
  const seen = new Set();
  return (list || []).filter((e) => {
    if (!e?.url) return true;
    const k = `${e.url}\u0000${e.g ?? ""}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

// Tabs of several windows as one list: a URL counts as often as one window holds it at most
// (same rule as pinnedOf), so a workspace shown in two windows is not saved twice.
function onceAcross(lists) {
  const out = [];
  const most = new Map();
  for (const list of lists) {
    const own = new Map();
    for (const e of list) {
      const n = (own.get(e.url) || 0) + 1;
      own.set(e.url, n);
      if (n > (most.get(e.url) || 0)) {
        most.set(e.url, n);
        out.push(e);
      }
    }
  }
  return out;
}

async function getBackup() {
  const { backup, backupPinned } = await chrome.storage.local.get(['backup', 'backupPinned']);
  return { backup: backup || {}, backupPinned: backupPinned || [] };
}

// ---------------------------------------------------------------- Ablauf

// Alle Änderungen laufen nacheinander, damit sich nichts überschneidet.
let queue = Promise.resolve();
function serial(fn) {
  const p = queue.then(fn);
  queue = p.catch((e) => console.error('[workspaces]', e));
  return p;
}

// Für Aktionen (Popup, Tastenkürzel, Menü): Nach Browserstart oder Neuladen der
// Erweiterung ist storage.session leer, bis der erste Abgleich gelaufen ist. Bis dahin
// gälte jedes Fenster als lastWs, deshalb den Abgleich vorziehen. Er läuft nicht schon
// beim Laden des Skripts, damit onStartup vorher die veralteten Fenster-IDs verwirft.
function userAction(fn) {
  return serial(async () => {
    const { entriesUntil } = await chrome.storage.session.get('entriesUntil');
    if (entriesUntil === undefined) await reconcile();
    try {
      return await fn();
    } finally {
      await syncMute();
    }
  });
}

// Zusammenfassen von Ereignissen, aber spätestens nach maxMs ausführen.
const timers = {};
const firstCall = {};
function debounce(name, ms, fn, maxMs = Infinity) {
  firstCall[name] ??= Date.now();
  clearTimeout(timers[name]);
  const wait = Math.max(0, Math.min(ms, firstCall[name] + maxMs - Date.now()));
  timers[name] = setTimeout(() => {
    delete firstCall[name];
    serial(fn);
  }, wait);
}

const scheduleReconcile = () => debounce('reconcile', 800, reconcile);

// ---------------------------------------------------------------- Fenster erkennen

// The one address a tab stands for, for every save and every compare. In a blank tab where an address was typed Chrome reports the blank
// page until the new one arrives: the address it is going to counts, or a save made meanwhile holds a blank page and the user's page is lost.
const BLANK_RE = /^(chrome:\/\/(newtab|new-tab-page)\/|about:blank$)/;
// Only a web page or a file, and none with a login in it: any other address counts once the tab is really there
function pageAhead(t) {
  try {
    const u = new URL(t.pendingUrl);
    return /^(https?|file):$/.test(u.protocol) && !u.username && !u.password;
  } catch {
    return false; // no address, or not one
  }
}
const urlOf = (t) => (t.url && BLANK_RE.test(t.url) && pageAhead(t) ? t.pendingUrl : t.url || t.pendingUrl);
// A blank tab on its way to a page of the user's
const onItsWay = (t) => !!t.url && urlOf(t) !== t.url;
// What Chrome itself brings back of a tab (session restore, Ctrl+Shift+T): the page that is there, never one still on its way. Only for
// telling which window is which (backupWindows, assignWindows).
const shownUrl = (t) => t.url || t.pendingUrl;

function isStashTab(t) {
  return (urlOf(t) || '').startsWith(STASH_PAGE);
}

const NEWTAB_RE = /^chrome:\/\/(newtab|new-tab-page)\//;
// A new tab where an address was typed and the page has not committed yet (pendingUrl is a real page) is a page of the user's, not blank.
const isNewTab = (t) => NEWTAB_RE.test(urlOf(t) || '') && !(t.pendingUrl && !NEWTAB_RE.test(t.pendingUrl));

function stashWsOf(win) {
  for (const t of win.tabs || []) {
    if (isStashTab(t)) return urlOf(t).split('#')[1] || null;
  }
  return null;
}

async function scan() {
  const wins = await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] });
  const stash = new Map();
  const mains = [];
  const dups = [];
  for (const w of wins) {
    if (w.incognito) continue;
    const ws = stashWsOf(w);
    if (ws) {
      if (stash.has(ws)) dups.push(w);
      else stash.set(ws, w);
    } else {
      mains.push(w);
    }
  }
  // the window of a mega tab was closed, its pages wait in the saved state, and its hidden window is an empty shell. For everyone who
  // asks, that mega tab has no window, as after a browser start. The shell is not closed: Ctrl+Shift+T would bring it back first.
  const shells = new Map();
  const { xClosed } = await chrome.storage.local.get('xClosed');
  if (xClosed || xNow.size) {
    const { windowWs = {} } = await chrome.storage.session.get('windowWs');
    for (const ws of new Set([...Object.keys(xClosed || {}), ...xNow])) {
      const w = stash.get(ws);
      if (!w || stashTabsOf(w).length || mains.some((m) => windowWs[m.id] === ws)) continue;
      const full = dups.findIndex((d) => stashWsOf(d) === ws && stashTabsOf(d).length);
      if (full >= 0) { // a second hidden window holds pages: the mega tab is live there, and the empty one is the copy
        stash.set(ws, dups[full]);
        dups[full] = w;
        continue;
      }
      stash.delete(ws);
      shells.set(ws, w);
    }
  }
  return { stash, mains, dups, shells };
}

// Marks a mega tab as closed by its window (on) or takes the mark away. xNow: the same in memory, for when storage refuses the write
const xNow = new Set();
async function markXClosed(wsId, on) {
  if (on) xNow.add(wsId);
  else xNow.delete(wsId);
  const { xClosed = {} } = await chrome.storage.local.get('xClosed');
  if (!!xClosed[wsId] === on) return;
  if (on) xClosed[wsId] = true;
  else delete xClosed[wsId];
  await chrome.storage.local.set({ xClosed });
}

const stashTabsOf = (win) => win.tabs.filter((t) => !isStashTab(t));
const movableTabsOf = (win) => win.tabs.filter((t) => !t.pinned);

// Ablage (sw) und Hauptfenster (showing), in denen die Tabs von wsId gerade liegen
const windowsOf = (wsId, s, stash, mains) => ({
  sw: stash.get(wsId),
  showing: mains.filter((w) => s.windowWs[w.id] === wsId),
});

// ---------------------------------------------------------------- Tabs bewegen

// Verschiebt Tabs in ihrer Reihenfolge ans Ende von windowId. Gruppen werden als
// Ganzes verschoben, damit Titel/Farbe erhalten bleiben. Gibt die Tab-IDs zurück.
async function moveOrdered(tabs, windowId) {
  const sorted = [...tabs].sort((a, b) => a.index - b.index);
  const ids = [];
  const doneGroups = new Set();
  let seg = [];
  const flush = async () => {
    if (seg.length) {
      await chrome.tabs.move(seg, { windowId, index: -1 });
      seg = [];
    }
  };
  for (const t of sorted) {
    ids.push(t.id);
    if (typeof t.groupId === 'number' && t.groupId >= 0) {
      if (doneGroups.has(t.groupId)) continue;
      await flush();
      doneGroups.add(t.groupId);
      await chrome.tabGroups.move(t.groupId, { windowId, index: -1 });
    } else {
      seg.push(t.id);
    }
  }
  await flush();
  return ids;
}

// Während ein Tab gezogen wird, lehnt der Browser Änderungen an Tabs vorübergehend ab
// („Tabs cannot be edited right now (user may be dragging a tab).“). Solche Aufrufe
// werden nach kurzer Pause wiederholt, insgesamt etwa drei Sekunden lang.
const BUSY = /cannot be edited right now/i;
async function whenIdle(fn, tries = 15) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i >= tries || !BUSY.test(err?.message || '')) throw err;
      await new Promise((r) => setTimeout(r, 200));
    }
  }
}

// So meldet der Browser ein Fenster, das es nicht mehr gibt
const GONE = /no window with id/i;

const groupProps = (e) => ({ title: e.gt || '', color: e.gc || 'grey', collapsed: !!e.gx });

// Legt einen Tab im Hintergrund an, solange der Browser wegen Ziehens ablehnt erneut
const openTab = (props) => whenIdle(() => chrome.tabs.create({ active: false, ...props }));

// ---------------------------------------------------------------- Hilfen

// Einträge aus list, deren URL in have nicht (oft genug) vorkommt
function missingIn(list, have) {
  const n = new Map();
  for (const e of have) n.set(e.url, (n.get(e.url) || 0) + 1);
  return list.filter((e) => {
    const k = n.get(e.url) || 0;
    n.set(e.url, k - 1);
    return k <= 0;
  });
}
