// Mega tabs: first-run seed and development auto-reload.
// Loaded by background.js after the upstream engine; uses its createWs/getConfig/serial.

// ---------------------------------------------------------------- First install: one welcome tab

// Chrome hides a new extension in the puzzle-piece menu, so a first install opens one tab that says where it is.
// Only on install, never on an update or a Chrome update.
chrome.runtime.onInstalled.addListener((d) => {
  if (d?.reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('home.html#welcome') }).catch((e) => console.warn('[megatabs] welcome tab not opened', e));
});

// ---------------------------------------------------------------- First-run seed

const SEED_SPACE = 'Me'; // i18n-ok: seed data (a space name and mega tab names written into the user's own data), not interface text
const SEED_MEGAS = ['Reading', 'Drafts', 'Archive', 'Writing']; // i18n-ok: same

// The panel's `seed` message: first-run starter space, then the files (applyMegaTabs).
async function seedMegaTabs() {
  const seeded = await seedOnce();
  await applyMegaTabs().catch((e) => console.warn('[megatabs] files not applied', e));
  return seeded;
}

// Creates the starter space once, when the side panel is first opened. The flag is set in
// the same serial step, so two panels opening at once cannot seed twice; names that
// already exist are never created again and no existing workspace is touched.
function seedOnce() {
  return serial(async () => {
    const { megaSeeded } = await chrome.storage.local.get('megaSeeded');
    if (megaSeeded) return false;
    const have = new Set((await getConfig()).workspaces.map((w) => w.name));
    for (const mega of SEED_MEGAS) {
      const name = `${SEED_SPACE} · ${mega}`;
      if (!have.has(name)) await createWs(name);
    }
    if (SEED_MEGAS.length) await megaSetSpaceStyle(SEED_SPACE, { color: 'blue' }, true);   // the Store build has none (store-build.ts)
    await chrome.storage.local.set({ megaSeeded: true });
    return true;
  });
}

// ---------------------------------------------------------------- Mega tabs from plain files

// board-sync.js copies ~/Spaces/<space>/<mega tab>/MEGATAB.md into board-data/megatabs.json:
// { megatabs: [{ space, mega, urls: [...], body }] }. This makes the mega tab when it is
// missing and opens the URLs it lacks as tabs in it (shown, stashed, or saved for its next
// switch). It never closes, moves or reloads a tab. A URL is opened once: it is remembered
// in `megaOpened` (workspace id -> keys), so a tab the user closes by hand stays closed and a
// repeated run adds nothing.
const MEGA_FILE = 'board-data/megatabs.json';
const MEGA_SEP = ' · ';

async function readMegaFiles() {
  if (typeof fetch !== 'function') return [];
  try {
    const r = await fetch(chrome.runtime.getURL(MEGA_FILE), { cache: 'no-store' });
    if (!r.ok) return [];
    const j = await r.json();
    return Array.isArray(j.megatabs) ? j.megatabs : [];
  } catch {
    return [];
  }
}

// Same address with or without a trailing slash or #fragment counts as one
function megaKey(u) {
  try {
    const x = new URL(u);
    x.hash = '';
    return x.href.replace(/\/$/, '');
  } catch {
    return String(u);
  }
}

const megaWebUrl = (u) => typeof u === 'string' && /^https?:\/\//i.test(u.trim());

// list: the parsed files (tests pass their own); without it the file is read.
async function applyMegaTabs(list) {
  const files = (list || (await readMegaFiles())).filter(
    (m) => m && typeof m.space === 'string' && typeof m.mega === 'string' && m.space.trim() && m.mega.trim(),
  );
  // with no files at all, a kept archive record still gets its prune check (its folder may be gone by now)
  if (!files.length && !Object.keys((await chrome.storage.local.get('megaArchived')).megaArchived || {}).length) return { made: 0, opened: 0 };
  return userAction(async () => {
    let made = 0;
    let opened = 0;
    const cfg = await getConfig();
    const byName = new Map(cfg.workspaces.map((w) => [w.name, w]));
    const { megaOpened = {}, megaNames = {}, megaFileClosed = {}, megaArchived = {}, megaCloseNote = {}, megaNeverOpened = {}, deleted: undoable } = await chrome.storage.local.get(['megaOpened', 'megaNames', 'megaFileClosed', 'megaArchived', 'megaCloseNote', 'megaNeverOpened', 'deleted']);
    const undoIds = new Set((undoable || []).map((d) => d?.ws?.id)); // closes Undo can still bring back
    const { backup } = await getBackup();
    let backupDirty = false;
    // the pages saved in storage now: what this sync added so far is written first, then the copy is read again (a restore wrote its own)
    const flush = async () => {
      if (backupDirty) { await chrome.storage.local.set({ backup }); backupDirty = false; }
    };
    const reread = async () => {
      const { backup: fresh } = await getBackup();
      for (const k of Object.keys(backup)) delete backup[k];
      Object.assign(backup, fresh);
    };
    // a file-made mega tab the user closed is remembered by name with the URLs it already had,
    // so the next sync (relaunch, panel open) does not make it again. Done before the loop.
    const retire = () => {
      const live = new Set(cfg.workspaces.map((w) => w.id));
      // a close noted by the x before any sync knew the mega tab (megaNoteClose). If a workspace of that name is live now, it came
      // back (Undo, a backup restore, made again by hand) and the note is dropped; otherwise it is remembered like a retired one.
      const liveNames = new Set(cfg.workspaces.map((w) => w.name));
      for (const [name, urls] of Object.entries(megaCloseNote)) {
        if (!liveNames.has(name)) {
          megaFileClosed[name] = [...new Set([...(megaFileClosed[name] || []), ...urls])];
          // these pages were never opened in the project: if it is brought back later (Undo, any number of syncs on), they still open
          megaNeverOpened[name] = [...new Set([...(megaNeverOpened[name] || []), ...urls])];
        }
        delete megaCloseNote[name];
      }
      for (const id of Object.keys(megaNames)) {
        if (live.has(id)) continue;
        const name = megaNames[id];
        megaFileClosed[name] = [...new Set([...(megaFileClosed[name] || []), ...(megaOpened[id] || [])])];
        delete megaNames[id];
        delete megaOpened[id];
      }
    };
    retire();
    try {
      for (const m of files) {
        const name = wsName(`${m.space.trim()}${MEGA_SEP}${m.mega.trim()}`);
        const urls = (Array.isArray(m.urls) ? m.urls : []).filter(megaWebUrl).map((u) => u.trim());
        // an archived mega tab (its MEGATAB.md renamed ARCHIVED*.md) is not made again, even from a packaged list that still
        // has it. A MEGATAB.md in its folder always wins: then the record is cleared and the mega tab is made whole again.
        if (megaArchived[name]) {
          const rec = megaArchived[name];
          if (!(await megaHasFile({ space: m.space.trim(), mega: m.mega.trim() }))) continue;
          if (rec && undoIds.has(rec.ws)) {
            // MEGATAB.md is back (renamed by hand, or put back late) while Undo could still bring this very mega tab back: the sync
            // does that Undo itself for this one entry, so the same workspace returns with its saved tabs and none is made new
            await flush();   // what this sync added is written BEFORE the restore, which writes backup itself
            await megaUndoOne(rec.ws);
            await reread();
            undoIds.delete(rec.ws);
            const fresh = await getConfig();
            cfg.workspaces.splice(0, cfg.workspaces.length, ...fresh.workspaces);
            const back = fresh.workspaces.find((x) => x.id === rec.ws);
            if (back) { byName.set(back.name, back); megaNames[back.id] = name; }
          }
          delete megaArchived[name];
          delete megaFileClosed[name];
        }
        // a file-made mega tab the user renamed in the panel (in its space or into another) is still that file's mega tab:
        // found by the id it was made under, it is never made again and its finished URLs never reopen. (A closed mega tab's
        // file is renamed, MEGATAB.md -> ARCHIVED.md, which board-sync never reads.) retire
        // above already dropped dead ids, so an id still in megaNames is a live workspace.
        let ws = byName.get(name) || cfg.workspaces.find((w) => megaNames[w.id] === name);
        const closed = megaFileClosed[name];
        if (!ws && closed) {
          // The user closed it: only a URL added to the file since then is new work and brings it back
          const finished = new Set(closed);
          if (!urls.some((u) => !finished.has(megaKey(u)))) continue;
        }
        const restored = !!ws; // alive already: made by hand or brought back, not made by this sync
        if (!ws) {
          ws = await createWs(name, { fresh: true });   // never the closed record's pages: only the URL the file gained
          byName.set(name, ws);
          made++;
        }
        if (closed) {
          const never = new Set(restored ? megaNeverOpened[name] || [] : []); // a project brought back gets the pages it never had
          megaOpened[ws.id] = [...new Set([...(megaOpened[ws.id] || []), ...closed.filter((u) => !never.has(u))])];
          delete megaFileClosed[name];
          delete megaNeverOpened[name];
        }
        megaNames[ws.id] = name;
        if (!urls.length) continue;
        // What the mega tab holds now: tabs in its window or stash window, or, with no window, its saved tabs
        const s = await sess();
        const { stash, mains } = await scan();
        const { sw, showing } = windowsOf(ws.id, s, stash, mains);
        const have = new Set();
        for (const w of showing) for (const t of movableTabsOf(w)) have.add(megaKey(urlOf(t) || ''));
        if (sw) for (const t of stashTabsOf(sw)) have.add(megaKey(urlOf(t) || ''));
        if (!sw && !showing.length) for (const e of savedOf(backup[ws.id])) have.add(megaKey(e.url));
        const done = new Set(megaOpened[ws.id] || []);
        for (const url of urls) {
          const key = megaKey(url);
          if (done.has(key)) continue;
          if (!have.has(key)) {
            if (showing.length) await openTab({ windowId: showing[0].id, url });
            else if (sw) await openTab({ windowId: sw.id, url });
            else {
              const b = (backup[ws.id] ||= { stash: [], shown: [] });
              (b.stash ||= []).push({ url, title: '' });
              backupDirty = true;
            }
            have.add(key);
            opened++;
          }
          done.add(key);
          megaOpened[ws.id] = [...done];
        }
      }
      // a record whose folder the helper says is gone (a definite 'no-folder', never a silent failure) is dropped
      // (asked at most once per record per worker start, so a sync costs no helper call per record)
      for (const [rname, rec] of Object.entries(megaArchived)) {
        if (!rec || typeof rec !== 'object' || megaPruneAsked.has(rname) || files.some((m) => wsName(`${m.space.trim()}${MEGA_SEP}${m.mega.trim()}`) === rname)) continue;
        megaPruneAsked.add(rname);
        await megaHost('megafiles', { space: rec.space, folder: rec.mega }).catch((e) => { if (e?.code === 'no-folder' || e?.code === 'no-space') delete megaArchived[rname]; });
      }
    } finally {
      // Also after a failure part-way: what was opened stays remembered, so it is never opened twice
      if (backupDirty) await chrome.storage.local.set({ backup });
      const live = new Set((await getConfig()).workspaces.map((w) => w.id));
      for (const id of Object.keys(megaOpened)) if (!live.has(id) && !megaNames[id]) delete megaOpened[id];
      await chrome.storage.local.set({ megaOpened, megaNames, megaFileClosed, megaArchived, megaCloseNote, megaNeverOpened });
    }
    return { made, opened };
  });
}

// a mega tab no sync has seen yet (made by hand, or its MEGATAB.md reached the packaged list later) is closed by the x
// before retire could remember it, so the next sync would make it again. At the close, one that the packaged list names and
// megaNames does not know is remembered like retire does: closed, with the URLs the list holds now. Storage only, never throws,
// never blocks the close; runs inside the close's own userAction.
async function megaNoteClose(name) {
  try {
    const { megaNames = {}, megaCloseNote = {} } = await chrome.storage.local.get(['megaNames', 'megaCloseNote']);
    if (Object.values(megaNames).includes(name)) return; // a sync knows it: retire() does the rest
    const m = (await readMegaFiles()).find((x) => x && typeof x.space === 'string' && typeof x.mega === 'string' && wsName(`${x.space.trim()}${MEGA_SEP}${x.mega.trim()}`) === name);
    if (!m) return;
    const urls = (Array.isArray(m.urls) ? m.urls : []).filter(megaWebUrl).map((u) => megaKey(u.trim()));
    megaCloseNote[name] = [...new Set([...(megaCloseNote[name] || []), ...urls])];
    await chrome.storage.local.set({ megaCloseNote });
  } catch (e) {
    console.warn('[megatabs] close not noted', e);
  }
}

// After a reload or a browser start, once the engine's own startup steps have run
if (typeof fetch === 'function' && typeof setTimeout === 'function') {
  setTimeout(() => applyMegaTabs().catch((e) => console.warn('[megatabs] files not applied', e)), 1500);
}

// A MEGATAB.md edit changes megatabs.json but never BUILD (stamp.js leaves board-data out, so no
// .md save reloads the extension or the Board page). The file is polled here instead: when its
// text differs from the last read, the files are applied again (idempotent, see above).
let megaSeen = null;
async function checkMegaFiles() {
  let text;
  try {
    const r = await fetch(chrome.runtime.getURL(MEGA_FILE), { cache: 'no-store' });
    text = r.ok ? await r.text() : '';
  } catch {
    return;
  }
  if (megaSeen === null) {
    megaSeen = text;
    return;
  }
  if (text === megaSeen) return;
  megaSeen = text;
  await applyMegaTabs().catch((e) => console.warn('[megatabs] files not applied', e));
}
if (typeof fetch === 'function' && typeof setInterval === 'function') {
  checkMegaFiles();
  setInterval(checkMegaFiles, 2000);
}

// ---------------------------------------------------------------- Option+W toggles the panel

// Open when closed, close when open. A panel is "open" when the browser lists a SIDE_PANEL
// context; it does not say which window (windowId is -1), so any listed panel counts.
// sidePanel.open() only works as the very first thing after the key press (the user gesture is
// lost across an await), so it is called before anything is awaited. If a panel was open
// already, that call changes nothing and the panel is then closed with sidePanel.close
// (Chrome 141+). Without close a panel cannot be closed from code: nothing is faked, the
// result says 'cannot-close'.
async function togglePanel(windowId) {
  const sp = chrome.sidePanel;
  if (!sp?.open) return 'unsupported';
  const before = chrome.runtime.getContexts ? chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] }) : Promise.resolve([]);
  let opening;
  try {
    opening = Promise.resolve(sp.open({ windowId })).then(() => null, (e) => e);
  } catch (e) {
    opening = Promise.resolve(e);
  }
  const wasOpen = (await before).length > 0;
  const failed = await opening;
  if (!wasOpen) {
    if (failed) throw failed;
    return 'opened';
  }
  if (!sp.close) return 'cannot-close';
  await sp.close({ windowId });
  return 'closed';
}

// ---------------------------------------------------------------- Development auto-reload

// An unpacked extension reads its files from disk on every reload. `BUILD` (written by
// stamp.js) changes whenever a file under extension/ does; when it differs from the stamp
// seen before, the extension reloads itself. A packed copy has no BUILD file, so nothing
// happens there. Tabs stay loaded: reloading the extension does not reload pages.
const BUILD_POLL_MS = 2000;

async function checkBuild() {
  let stamp;
  try {
    const r = await fetch(chrome.runtime.getURL('BUILD'), { cache: 'no-store' });
    if (!r.ok) return;
    stamp = (await r.text()).trim();
  } catch {
    return;
  }
  const { buildSeen } = await chrome.storage.local.get('buildSeen');
  if (buildSeen === stamp) return;
  // Tab changes of the last moment are saved first (a snapshot waits up to 2 s): what comes back after the reload is read from there.
  // Never longer than 1.5 s, under the poll's 2 s: the queue may be held by a "Leave page?" dialog.
  if (buildSeen !== undefined && changes > savedChanges) {
    await Promise.race([serial(() => snapshot()), new Promise((r) => setTimeout(r, 1500))]).catch((e) => console.warn('[megatabs] tabs not saved before the reload', e));
  }
  await chrome.storage.local.set({ buildSeen: stamp });
  if (buildSeen !== undefined) chrome.runtime.reload();
}

// Only where fetch exists (a real service worker); the test fake has no fetch.
if (typeof fetch === 'function' && typeof setInterval === 'function') {
  checkBuild();
  setInterval(checkBuild, BUILD_POLL_MS);
}

// ---------------------------------------------------------------- Spaces

// A space is the part of a workspace name before " · ". The panel and the Spaces home page talk to
// this file over a runtime port named "mega" (one request, one answer: { id, type, ...args } ->
// { id, ok, result } or { id, ok: false, error }). Files (folders, covers) come from the Board's
// native host, one message per call; when the host or one of its ops is missing the answer says
// files: false and everything else keeps working.
const MEGA_HOST = 'com.megatabs.board';
const MEGA_HOST_MS = 8000;
const MEGA_UNDO_HOST_MS = 2000; // Undo of an archive: all its helper calls together (megaUndoClose)
const MEGA_GENERAL = 'General';
const MEGA_NAME_MAX = 64;

const megaEsc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Names the upstream engine gives on its own are not mega tabs of any space (see sidepanel.js)
function megaIsDefaultName(name) {
  const re = new RegExp('^(' + [
    megaEsc(tr('workspaceN', '@@N@@')).replace('@@N@@', '\\d+'),
    megaEsc(tr('workspaceName')),
    megaEsc(tr('defaultWorkspace')),
    megaEsc(tr('recoveredWorkspace')),
    'My tabs \\d+', 'My tabs', 'Workspace \\d+', 'Workspace', 'Default', 'Recovered', // i18n-ok: engine-made names, matched as data (see sidepanel.js)
  ].join('|') + ')$');
  return re.test(name.trim());
}

function megaSplit(name) {
  const i = name.indexOf(MEGA_SEP);
  return i < 0 ? { space: MEGA_GENERAL, mega: name } : { space: name.slice(0, i).trim(), mega: name.slice(i + MEGA_SEP.length).trim() };
}

// A space name becomes a folder name too: no slashes, no leading dot, no " · ", not empty
function megaCleanSpace(raw) {
  const name = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (!name) throw Object.assign(new Error(tr('errNameEmpty')), { code: 'bad-name' });
  if (name.length > MEGA_NAME_MAX) throw Object.assign(new Error(tr('errNameLong')), { code: 'bad-name' });
  if (/[\\/:*?"<>|\0]/.test(name) || name.startsWith('.') || name.includes(MEGA_SEP)) {
    throw Object.assign(new Error(tr('nameBad')), { code: 'bad-name' });
  }
  return name;
}

// ---- room-only mega tabs
// A mega tab made from a MEGATAB.md with no web address holds its content in its room. The address of that
// room as a tab of this extension, or null when the mega tab has none: not a "<space> · <mega>" name, a file with web addresses,
// the host gone or slow (3 s), or an empty room. Null always means "show the new-tab page as before".
const MEGA_ROOM_MS = 3000;
const isRoomTab = (t) => (urlOf(t) || '').startsWith(chrome.runtime.getURL('bubble.html'));
async function megaRoomUrl(wsId) {
  try {
    const cfg = await getConfig();
    const ws = cfg.workspaces.find((w) => w.id === wsId);
    const at = ws && (ws.name || '').indexOf(MEGA_SEP);
    if (!ws || !(at > 0)) return null;
    const space = ws.name.slice(0, at).trim(), mega = ws.name.slice(at + MEGA_SEP.length).trim();
    const entry = (await readMegaFiles()).find((m) => m && typeof m.space === 'string' && typeof m.mega === 'string' && m.space.trim() === space && m.mega.trim() === mega);
    if (entry && (Array.isArray(entry.urls) ? entry.urls : []).some(megaWebUrl)) return null;
    const r = await megaHost('roomget', { space, folder: mega }, MEGA_ROOM_MS);
    if (!(r?.doc?.nodes || []).length) return null;
    return chrome.runtime.getURL('bubble.html?door=mtdoor:') + '#room=' + [space, mega].map(encodeURIComponent).join('/');
  } catch {
    return null;
  }
}

// A click on the row the user is already on: when that mega tab is room-only (no tab of the user's in it, an open room tab is not one),
// its room opens as a tab in the user's window; any other mega tab does nothing, as before. Returns true when it opened the room.
async function megaRoomOnly(windowId, wsId) {
  try {
    const s = await sess();
    if ((s.windowWs[windowId] || (await getConfig()).lastWs) !== wsId) return false;
    const { mains } = await scan();
    const win = mains.find((w) => w.id === windowId);
    if (!win || movableTabsOf(win).some((t) => !isNewTab(t) && !isRoomTab(t))) return false;
    const room = await megaRoomUrl(wsId);
    if (!room) return false;
    const base = room.split('#')[0];
    const open = win.tabs.find((t) => (urlOf(t) || '').split('#')[0] === base);
    if (open) await chrome.tabs.update(open.id, { active: true, url: room });
    else {
      await chrome.tabs.create({ windowId, url: room, active: true });
      const blank = movableTabsOf(win).filter(isNewTab).map((t) => t.id);
      await closeBlank(blank);
    }
    await chrome.windows.update(windowId, { focused: true }).catch(() => {});
    return true;
  } catch {
    return false;
  }
}

// "My tabs" and a second click on the mega tab the user is on do one thing: the user's everyday window
// comes forward. Nothing is moved, closed or reloaded; a window is only focused. The user's everyday window is a main window whose
// workspace has an engine name (Default, Workspace N). None open: the engine-named workspace is shown the usual way (its tabs
// come from the saved or hidden copy, in a window of its own while this one holds tabs of a mega tab).
async function megaMyTabs(windowId) {
  const cfg = await getConfig();
  const s = await sess();
  const { mains } = await scan();
  const mine = new Set(cfg.workspaces.filter((w) => megaIsDefaultName(w.name)).map((w) => w.id));
  const here = s.windowWs[windowId] || cfg.lastWs;
  // every mega tab window that is up goes out of sight (minimized, never closed; its tabs stay), whichever panel was pressed
  const hideUp = async (keep, st = s, ms = mains) => {
    for (const w of ms) if (w.id !== keep && st.ownWin[w.id] && !mine.has(st.windowWs[w.id]) && w.state !== 'minimized') { await chrome.windows.update(w.id, { state: 'minimized' }).catch(() => {}); await megaUnloadHid(w.id); await edgePin({ windowId: w.id, set: false }); }
  };
  if (mine.has(here) && mains.some((w) => w.id === windowId)) {   // pressed in the user's own window's panel
    await hideUp(windowId);
    await chrome.windows.update(windowId, { focused: true }).catch(() => {});
    return true;
  }
  const win = mains.find((w) => mine.has(s.windowWs[w.id]));
  if (win) {
    await chrome.windows.update(win.id, { focused: true, ...(win.state === 'minimized' ? { state: 'normal' } : {}) }).catch(() => {});
    await hideUp(win.id);
    return true;
  }
  const ws = cfg.workspaces.find((w) => w.id === cfg.lastWs && mine.has(w.id)) || cfg.workspaces.find((w) => mine.has(w.id));
  if (!ws) return false;
  // The pressed window is never minimized here: it either swapped to Default in place (blank pages only) or kept the user's pages
  // and a new Default window came up. The window that now shows Default is focused and the mega tab windows go out of sight.
  await showWs(windowId, ws.id);
  const s2 = await sess();
  const { mains: mains2 } = await scan();
  const now = mains2.find((w) => mine.has(s2.windowWs[w.id]));
  if (now) {
    await chrome.windows.update(now.id, { focused: true, ...(now.state === 'minimized' ? { state: 'normal' } : {}) }).catch(() => {});
    // a pressed window that kept pages of the user's (a new Default window came up beside it) is not hidden
    await hideUp(now.id, s2, mains2.filter((w) => w.id === now.id || w.id !== windowId));
  }
  return true;
}

// The project brought up last, and the window it was brought up from: { [wsId]: windowId }. Every other project is null, so the next click
// on it brings it to the front. windowId null: opened by another road (a key, the menu, the AI door). The user's everyday tabs are no project
// and change nothing.
async function megaNoteShown(windowId, wsId) {
  const ws = (await getConfig()).workspaces.find((w) => w.id === wsId);
  if (!ws || megaIsDefaultName(ws.name)) return;
  const { megaShownFrom = {} } = await chrome.storage.session.get('megaShownFrom');
  const rest = Object.fromEntries(Object.keys(megaShownFrom).map((k) => [k, null]));
  await chrome.storage.session.set({ megaShownFrom: { ...rest, [wsId]: windowId } });
}

// A click on a mega row in a panel (any window's): a mega tab whose window is up and not minimized hides (that window is
// minimized, the pressed window is focused); a minimized one, or one shown nowhere, shows as before (showWs restores it).
async function megaShow(windowId, wsId) {
  const s = await sess();
  const { mains } = await scan();
  const target = (await getConfig()).workspaces.find((w) => w.id === wsId);
  const up = s.windowWs[windowId] !== wsId && !(target && megaIsDefaultName(target.name)) && mains.find((w) => w.id !== windowId && s.windowWs[w.id] === wsId && w.state !== 'minimized' && s.ownWin[w.id]);   // only a window the product opened is ever hidden
  // A second click counts as "again" when it comes
  // from the window that brought the project up, with no other project opened in between, from any window. A first click on it from another window brings it
  // to the front, nothing is hidden or unloaded; the next click there hides it. Nothing known (after a restart): the first click brings it up too.
  const { megaShownFrom = {} } = await chrome.storage.session.get('megaShownFrom');
  if (up && megaShownFrom[wsId] !== windowId) {
    await megaNoteShown(windowId, wsId);
    await chrome.windows.update(up.id, { focused: true }).catch(() => {});
    return { windowId: up.id };
  }
  if (!up) {
    await megaUnloadShown(wsId);
    await showWs(windowId, wsId);
    // The window that shows it now: the drawer pins that one (sidepanel.js), so the drawer stays out there
    const at = Object.entries((await sess()).windowWs).filter(([, v]) => v === wsId).map(([k]) => Number(k));
    return { windowId: at.includes(windowId) ? windowId : at[0] };
  }
  // hiding a mega tab hides that mega tab and nothing else: the pressed window stays up and is focused
  await chrome.windows.update(up.id, { state: 'minimized' }).catch(() => {});
  await megaUnloadHid(up.id);   // the window the product hid is the only kind that is unloaded
  await edgePin({ windowId: up.id, set: false });   // a hidden window keeps no pin: brought back, it shows no drawer by itself
  const here = mains.find((w) => w.id === windowId);
  await chrome.windows.update(windowId, { focused: true, ...(here?.state === 'minimized' ? { state: 'normal' } : {}) }).catch(() => {});
  return { hid: true };   // a hide: no window to pin
}

// A click on the mega tab the user is on: a room-only one with its room closed opens the room (as before); any other hides itself,
// that is, the user's everyday tabs come back in front.
async function megaToggle(windowId, wsId) {
  const s = await sess();
  if ((s.windowWs[windowId] || (await getConfig()).lastWs) !== wsId) return false;
  const { mains } = await scan();
  const win = mains.find((w) => w.id === windowId);
  if (win && !movableTabsOf(win).some((t) => !isNewTab(t) && !isRoomTab(t))) {
    const room = await megaRoomUrl(wsId);
    if (room && !win.tabs.some((t) => (urlOf(t) || '').split('#')[0] === room.split('#')[0])) return megaRoomOnly(windowId, wsId);
  }
  return megaMyTabs(windowId);
}

// ---- host

const megaHostGone = (e) => e?.code === 'offline' || e?.code === 'bad-request' || e?.code === 'unknown-op';

// ms: how long to wait for this one answer (default MEGA_HOST_MS); a caller holding the shared action queue passes a short one
async function megaHost(type, args = {}, ms = MEGA_HOST_MS) {
  if (typeof chrome.runtime.sendNativeMessage !== 'function') throw Object.assign(new Error('no native messaging'), { code: 'offline' });
  let timer;
  let r;
  try {
    r = await Promise.race([
      chrome.runtime.sendNativeMessage(MEGA_HOST, { type, ...args }),
      new Promise((_, no) => { timer = setTimeout(() => no(Object.assign(new Error(tr('errHost')), { timedOut: true })), ms); }),
    ]);
  } catch (e) {
    throw Object.assign(new Error(String(e?.message || e)), { code: 'offline', ...(e?.timedOut ? { timedOut: true } : {}) });
  } finally {
    clearTimeout(timer);
  }
  if (!r || r.error) throw Object.assign(new Error(r?.message || r?.error || tr('errHost')), { code: r?.error || 'offline' });
  return r;
}

const megaImageUrl = (v) => (typeof v === 'string' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v) ? v : null);
function megaCoverOf(r) {
  for (const v of [r?.cover?.data, r?.cover]) {
    const u = megaImageUrl(v);
    if (u) return u;
  }
  return null;
}

// ---- reading

async function megaLastMega() {
  return (await chrome.storage.local.get('lastMega')).lastMega || {};
}

// The mega tabs of each space (default-named workspaces belong to none), then the folders the host knows
// windowId (optional): which space that window shows, as `current`
async function megaSpaces(windowId) {
  const cfg = await getConfig();
  const map = new Map();
  for (const ws of cfg.workspaces) {
    if (megaIsDefaultName(ws.name)) continue;
    const { space } = megaSplit(ws.name);
    if (!map.has(space)) map.set(space, { name: space, megas: 0, folder: false });
    map.get(space).megas++;
  }
  const shownId = windowId === undefined ? null : (await sess()).windowWs[windowId];
  const shown = cfg.workspaces.find((w) => w.id === shownId);
  const current = shown && !megaIsDefaultName(shown.name) ? megaSplit(shown.name).space : null;
  let files = true;
  try {
    const r = await megaHost('spaces');
    const list = (Array.isArray(r.spaces) ? r.spaces : [])
      .map((s) => (typeof s === 'string' ? s : s?.name ?? s?.space))
      .filter((n) => typeof n === 'string' && n && !n.startsWith('.'))
      .sort((a, b) => a.localeCompare(b));
    for (const n of list) {
      if (!map.has(n)) map.set(n, { name: n, megas: 0, folder: true });
      else map.get(n).folder = true;
    }
  } catch (e) {
    if (e.code !== 'no-root' && !megaHostGone(e)) throw e;   // no ~/Spaces yet: no folders
    files = !megaHostGone(e);
  }
  return { spaces: [...map.values()], files, current };
}

async function megaCover(space) {
  try {
    return { cover: megaCoverOf(await megaHost('cover', { space })), files: true };
  } catch (e) {
    return { cover: null, files: !megaHostGone(e) };
  }
}

const COVER_MAX = 700 * 1024;
// data: a data: URL of a png, jpeg or webp, at most 700 KB (the host checks the bytes too)
async function megaPutCover(space, data) {
  if (!megaImageUrl(data)) throw Object.assign(new Error(tr('coverType')), { code: 'bad-type' });
  if (data.length > Math.ceil((COVER_MAX * 4) / 3) + 64) throw Object.assign(new Error(tr('coverBig')), { code: 'too-large' });
  try {
    await megaHost('putcover', { space, data });
  } catch (e) {
    if (megaHostGone(e)) return { cover: null, files: false };
    throw e;
  }
  return megaCover(space);
}

// ---- switching

function megaPick(workspaces, space, lastMega) {
  const inSpace = workspaces.filter((w) => !megaIsDefaultName(w.name) && megaSplit(w.name).space === space);
  return inSpace.find((w) => w.id === lastMega[space]) || inSpace[0] || null;
}

// A NEW space only (megaNewSpace): shows its last used mega tab, else its first; a folder with no mega tab gets
// "<space> · Main". A click on an existing space never comes here (megaSwapSpace). The Spaces home tab (closeTab) is closed after the switch: before it, the window could end up empty.
function megaSwitchSpace(windowId, space, closeTab) {
  return userAction(async () => {
    const cfg = await getConfig();
    let ws = megaPick(cfg.workspaces, space, await megaLastMega());
    if (!ws) ws = await createWs(wsName(`${space}${MEGA_SEP}Main`)); // i18n-ok: the name of the first mega tab of a space, data like the seed names
    if ((await sess()).windowWs[windowId] !== ws.id) await showWs(windowId, ws.id);
    if (closeTab) await closeBlank([closeTab]);
    return { wsId: ws.id };
  });
}

// The panel's side buttons: show the space's LAST USED mega tab, and nothing else. A space whose mega
// tabs were never used (or whose last one is gone) is not switched to its first mega tab: that landed
// on whatever page the first one held (a click on one space showing another). The answer is { wsId: null }
// and the page (the panel, the Spaces home) shows the space's mega tabs to choose from: they come back as `megas`.
// Nothing is opened, made or moved here. The Spaces home tab (closeTab) is closed when a mega tab was shown.
// open: the edge rail's click opens the space's last used mega tab, else its first (one click, never a list first)
function megaSwapSpace(windowId, space, closeTab, { open = false } = {}) {
  return userAction(async () => {
    const cfg = await getConfig();
    const id = (await megaLastMega())[space];
    const mine = cfg.workspaces.filter((w) => !megaIsDefaultName(w.name) && megaSplit(w.name).space === space);
    const ws = mine.find((w) => w.id === id) || (open ? mine[0] : null);
    if (!ws) return { wsId: null, megas: mine.map((w) => ({ id: w.id, name: megaSplit(w.name).mega })) };
    if ((await sess()).windowWs[windowId] !== ws.id) await showWs(windowId, ws.id);
    if (closeTab) await closeBlank([closeTab]);
    return { wsId: ws.id };
  });
}

// The one mega tab picked on the Spaces home: shown, then the home tab closes
function megaShowMega(windowId, wsId, closeTab) {
  return userAction(async () => {
    const cfg = await getConfig();
    const ws = cfg.workspaces.find((w) => w.id === wsId && !megaIsDefaultName(w.name));
    if (!ws) throw Object.assign(new Error(tr('noAnswer')), { code: 'gone' });
    if ((await sess()).windowWs[windowId] !== ws.id) await showWs(windowId, ws.id);
    if (closeTab) await closeBlank([closeTab]);
    return { wsId: ws.id };
  });
}

// ---- the colour and mood of each space

// A small calm palette (the panel gives each name its light and dark tone) and a short label: work, learn
// and rest are only suggestions the panel shows while no label of the user's own is set. Stored per space in
// storage.local `spaceStyle`: { [space]: { color?, label? } }; label '' means the user cleared it. This is not
// Chrome's tab-group colour: nothing here touches tab groups.
const MEGA_HUES = ['blue', 'green', 'amber', 'rose', 'violet'];
const MEGA_LABEL_MAX = 24;
let megaStyleQueue = Promise.resolve();

// One edit at a time: two quick changes (a typed label, then a colour) must not overwrite each other
function megaStyleEdit(fn) {
  const run = megaStyleQueue.then(async () => {
    const { spaceStyle } = await chrome.storage.local.get('spaceStyle');
    const all = spaceStyle && typeof spaceStyle === 'object' ? spaceStyle : {};
    const r = await fn(all);
    await chrome.storage.local.set({ spaceStyle: all });
    return r;
  });
  megaStyleQueue = run.catch(() => {});
  return run;
}

// patch: { color?: '' | hue, label?: null | string }. color '' clears it; label null goes back to the suggestion.
// keepOld: only set what is not set yet (the first-run seed)
function megaSetSpaceStyle(space, patch, keepOld = false) {
  if (typeof space !== 'string' || !space.trim()) throw Object.assign(new Error(tr('errNameEmpty')), { code: 'bad-name' });
  if (patch.color !== undefined && patch.color !== '' && !MEGA_HUES.includes(patch.color)) throw Object.assign(new Error('unknown color'), { code: 'bad-color' });
  return megaStyleEdit((all) => {
    const old = all[space] || {};
    const s = { ...old };
    if (patch.color !== undefined && !(keepOld && old.color)) {
      if (patch.color) s.color = patch.color;
      else delete s.color;
    }
    if (patch.label !== undefined && !(keepOld && 'label' in old)) {
      if (patch.label === null) delete s.label;
      else s.label = String(patch.label).replace(/\s+/g, ' ').trim().slice(0, MEGA_LABEL_MAX);
    }
    if (Object.keys(s).length) all[space] = s;
    else delete all[space];
    return { space, ...s };
  });
}

// A new space takes the first palette colour no other space uses (then they repeat in order)
const megaNextHue = (all) => {
  const used = Object.values(all).map((s) => s?.color);
  return MEGA_HUES.find((h) => !used.includes(h)) || MEGA_HUES[used.length % MEGA_HUES.length];
};

async function megaSpaceStyles() {
  const { spaceStyle } = await chrome.storage.local.get('spaceStyle');
  return { styles: spaceStyle && typeof spaceStyle === 'object' ? spaceStyle : {}, hues: MEGA_HUES };
}

// New space: its folder (never overwritten), a first mega tab "<name> · Main", and a switch to it.
// Without the host the mega tab is still made; files: false tells the page to say so.
async function megaNewSpace(windowId, raw, closeTab) {
  const name = megaCleanSpace(raw);
  let files = true;
  try {
    await megaHost('mkspace', { space: name });
  } catch (e) {
    if (megaHostGone(e)) files = false;
    else if (!/^(exists|conflict|taken)$/.test(e.code)) throw e;   // a folder that is already there is fine
  }
  await megaStyleEdit((all) => { if (!all[name]?.color) all[name] = { ...all[name], color: megaNextHue(all) }; });
  const { wsId } = await megaSwitchSpace(windowId, name, closeTab);
  return { wsId, files, space: name };
}

// ---- notes and rooms without the helper: they stay with their space and mega tab through a rename

// The remembered folders (space-folder.js) when the workspaces go from old to these: spaces that were not there, and ids that came
function megaAppeared(folders, old, workspaces) {
  const spaces = (list) => new Set((list || []).filter((w) => !megaIsDefaultName(w.name)).map((w) => megaSplit(w.name).space));
  const before = spaces(old);
  const ids = new Set((old || []).map((w) => w.id));
  return SpaceFolder.appeared(folders, [...spaces(workspaces)].filter((s) => !before.has(s)), workspaces.map((w) => w.id).filter((id) => !ids.has(id)));
}

// Rooms kept in the browser (bubble-store.js: one key per room and one for its archive) follow their mega tab's new name.
// pairs: [[old workspace name, new one]]; space: [from, to], for the room of the space itself. Gives { change, follow }: change is
// for saveWorkspaces, follow() then brings open room pages along.
// A room already there under the new name (of a mega tab closed before, or of a second one with that name) is set aside in
// "bubble-aside", { [name]: [{ room, archive }] }, and comes back when the name is free again. Nothing is replaced.
// With the helper the rooms are on disk and the browser holds only old copies: those stay where they are.
const MEGA_ASIDE = 'bubble-aside';
const megaRoomKeys = (name) => ({ room: `bubble:${name}`, archive: `bubble-archive:${name}` });
const megaRoomName = (wsName) => { const s = megaSplit(wsName); return `${s.space}/${s.mega}`; };
const megaRoomPairs = (pairs) => pairs.filter(([a, b]) => a !== b && !megaIsDefaultName(a) && !megaIsDefaultName(b)).map(([a, b]) => [megaRoomName(a), megaRoomName(b)]);

// Are any of these rooms kept in the browser, with no helper that keeps them on disk?
async function megaRoomsHere(names) {
  const keys = names.flatMap((n) => Object.values(megaRoomKeys(n)));
  if (!keys.length || !Object.keys(await chrome.storage.local.get(keys)).length) return false;
  try {
    await megaHost('ping');
    return false;
  } catch (e) {
    return !e?.timedOut && megaHostGone(e);
  }
}

async function megaRoomMoves(pairs, space) {
  const moves = megaRoomPairs(pairs);
  if (space) moves.push(space);
  if (!(await megaRoomsHere(moves.map(([a]) => a)))) return { change: undefined, follow: async () => {} };
  const change = async () => {
    const names = [...new Set(moves.flat())];
    const have = await chrome.storage.local.get([MEGA_ASIDE, ...names.flatMap((n) => Object.values(megaRoomKeys(n)))]);
    const aside = Object.assign(Object.create(null), have[MEGA_ASIDE]);
    const of = (n) => {
      const k = megaRoomKeys(n);
      const r = { ...(k.room in have ? { room: have[k.room] } : {}), ...(k.archive in have ? { archive: have[k.archive] } : {}) };
      return Object.keys(r).length ? r : null;
    };
    const after = new Map(names.map((n) => [n, of(n)]));
    const go = moves.filter(([a]) => of(a));
    const left = new Set(go.map(([a]) => a));
    for (const a of left) after.set(a, null);
    for (const [a, b] of go) {
      if (after.get(b)) aside[b] = [...(aside[b] || []), after.get(b)];
      after.set(b, of(a));
    }
    for (const a of left) {
      if (after.get(a) || !aside[a]?.length) continue;
      after.set(a, aside[a].at(-1));
      aside[a] = aside[a].slice(0, -1);
      if (!aside[a].length) delete aside[a];
    }
    const set = {};
    const drop = [];
    for (const [n, r] of after) {
      for (const [part, key] of Object.entries(megaRoomKeys(n))) {
        if (r && part in r) set[key] = r[part];
        else if (key in have) drop.push(key);
      }
    }
    if (MEGA_ASIDE in have || Object.keys(aside).length) set[MEGA_ASIDE] = { ...aside };
    return { set, drop };
  };
  const follow = async () => {
    for (const t of (await chrome.tabs.query({})).filter(isRoomTab)) {
      const [page, hash = ''] = urlOf(t).split('#');
      let name = '';
      try { name = decodeURIComponent(hash.replace(/^room=/, '')); } catch { /* not an address of ours */ }
      const to = moves.find(([a]) => a === name)?.[1];
      if (to) await Promise.resolve(chrome.tabs.update(t.id, { url: `${page}#room=${to.split('/').map(encodeURIComponent).join('/')}` })).catch((e) => console.warn('[megatabs] room page not brought along', e));
    }
  };
  return { change, follow };
}

// An import that puts a mega tab back under the name it had in the file: its room is copied there when that name has none. The room
// under the present name stays, for Undo.
async function megaRoomCopies(pairs) {
  const copies = megaRoomPairs(pairs);
  for (const [a, b] of copies.map((p) => p.map((n) => n.split('/')[0]))) if (a !== b) copies.push([a, b]);   // the space's own room
  if (!(await megaRoomsHere(copies.map(([a]) => a)))) return undefined;
  return async () => {
    const have = await chrome.storage.local.get(copies.flat().flatMap((n) => Object.values(megaRoomKeys(n))));
    const set = {};
    for (const [a, b] of copies) {
      const from = megaRoomKeys(a);
      const to = megaRoomKeys(b);
      if (to.room in have || to.archive in have || to.room in set || to.archive in set) continue;
      for (const part of ['room', 'archive']) if (from[part] in have) set[to[part]] = have[from[part]];
    }
    return { set };
  };
}

// ---- rename

// Every "<old> · *" workspace and the folder change together, or nothing changes. The folder goes
// first: the host refuses a taken name, and only then are the workspaces renamed. No tab moves.
async function megaRenameSpace(from, raw) {
  const to = megaCleanSpace(raw);
  if (to === from) return { files: true, space: to };
  const taken = () => Object.assign(new Error(tr('nameTaken')), { code: 'taken' });
  const cfg = await getConfig();
  const mine = cfg.workspaces.filter((w) => !megaIsDefaultName(w.name) && megaSplit(w.name).space === from);
  if (cfg.workspaces.some((w) => !megaIsDefaultName(w.name) && megaSplit(w.name).space.toLowerCase() === to.toLowerCase() && megaSplit(w.name).space !== from)) throw taken();
  let files = true;
  let folderMoved = false;
  try {
    // A folder of that name may exist with no mega tab: taking its name would merge two spaces
    const known = (await megaHost('spaces')).spaces || [];
    if (known.some((s) => String(s?.name ?? s).toLowerCase() === to.toLowerCase() && String(s?.name ?? s) !== from)) throw taken();
    await MegatabsKept.renamed('host', from, to, () => megaHost('renamespace', { space: from, to }));
    folderMoved = true;
  } catch (e) {
    if (megaHostGone(e)) files = false;
    else if (e.code === 'taken' || /^(exists|conflict)$/.test(e.code)) throw taken();
    else if (!/^(no-space|no-root|not-found)$/.test(e.code)) throw e;   // no folder yet: names only
  }
  try {
    await userAction(async () => {
      // the names, the remembered folder and the rooms in one write: all of them or none
      const now = await getConfig();
      const ids = new Set(mine.map((w) => w.id));
      const pairs = [];
      for (const w of now.workspaces) {
        if (!ids.has(w.id)) continue;
        const name = wsName(`${to}${MEGA_SEP}${megaSplit(w.name).mega}`);
        pairs.push([w.name, name]);
        w.name = name;
      }
      const rooms = files ? null : await megaRoomMoves(pairs, [from, to]);
      const { deleted } = await chrome.storage.local.get('deleted');
      const gone = (deleted || []).filter((d) => !megaIsDefaultName(d.ws.name) && megaSplit(d.ws.name).space === to).map((d) => d.ws.id);
      await saveWorkspaces(now.workspaces, async (kept) => ({
        ...(await rooms?.change?.()),
        ...(files && !folderMoved ? {} : { folders: SpaceFolder.renamed(kept, from, to, { moved: folderMoved, gone }) }),
      }));
      await rooms?.follow();
      iconCache.clear();
      await updateAllIcons();
      await megaStyleEdit((all) => { if (all[from]) { all[to] = all[from]; delete all[from]; } });
      const lm = await megaLastMega();
      if (from in lm) {
        lm[to] = lm[from];
        delete lm[from];
        await chrome.storage.local.set({ lastMega: lm });
      }
    });
  } catch (e) {
    if (folderMoved) await MegatabsKept.renamed('host', to, from, () => megaHost('renamespace', { space: to, to: from })).catch(() => {});
    throw e;
  }
  return { files, space: to };
}

// ---- remembering the last mega tab of each space

// Every switch, by any route (panel, keys, menu), changes windowWs in storage.session. The mega tab
// now shown becomes its space's last used one; the first switch also ends the panel's first-run hint.
let megaNoteQueue = Promise.resolve();
function megaNoteSwitch(oldWs, newWs) {
  megaNoteQueue = megaNoteQueue.then(async () => {
    const { workspaces } = await getConfig();
    const byId = new Map(workspaces.map((w) => [w.id, w]));
    const lm = await megaLastMega();
    let dirty = false;
    let switched = false;
    for (const [win, id] of Object.entries(newWs || {})) {
      if ((oldWs || {})[win] === id) continue;
      if ((oldWs || {})[win] !== undefined) switched = true;
      const ws = byId.get(id);
      if (!ws || megaIsDefaultName(ws.name)) continue;
      const { space } = megaSplit(ws.name);
      if (lm[space] !== id) {
        lm[space] = id;
        dirty = true;
      }
    }
    if (dirty) await chrome.storage.local.set({ lastMega: lm });
    if (switched) await chrome.storage.local.set({ megaIntroSeen: true });
  }).catch((e) => console.warn('[megatabs] last mega tab not saved', e));
}
if (chrome.storage?.onChanged?.addListener) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'session' && changes.windowWs) megaNoteSwitch(changes.windowWs.oldValue, changes.windowWs.newValue);
  });
}

// ---- a new mega tab in a space (the Spaces home)

// A mega tab name is a workspace name too: no " · ", not empty, not too long. "General" is the group of
// mega tabs with no space, whose workspaces are named by the mega tab alone.
function megaCleanMega(raw) {
  const name = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (!name) throw Object.assign(new Error(tr('errNameEmpty')), { code: 'bad-name' });
  if (name.length > MEGA_NAME_MAX) throw Object.assign(new Error(tr('errNameLong')), { code: 'bad-name' });
  if (name.includes(MEGA_SEP)) throw Object.assign(new Error(tr('nameBad')), { code: 'bad-name' });
  return name;
}

// Makes "<space> · <name>" and shows it; the Spaces home tab (closeTab) closes after the switch, as in megaShowMega
function megaNewMega(windowId, space, raw, closeTab) {
  const name = megaCleanMega(raw);
  return userAction(async () => {
    const full = space === MEGA_GENERAL ? name : wsName(`${megaCleanSpace(space)}${MEGA_SEP}${name}`);
    const cfg = await getConfig();
    if (cfg.workspaces.some((w) => w.name.toLowerCase() === full.toLowerCase())) throw Object.assign(new Error(tr('nameTaken')), { code: 'taken' });
    const ws = await createWs(full);
    await showWs(windowId, ws.id);
    if (closeTab) await closeBlank([closeTab]);
    return { wsId: ws.id };
  });
}

// ---- recently closed, per space

// A tab closed in a window while it showed a mega tab is written down as { id, ws, url, title, at }, newest first,
// at most 25 for each space, in storage.local `megaClosed` (survives a restart, no account, never leaves the device).
// It is our own record, not chrome.sessions: a reopen has to land in the mega tab the tab was closed in, and the
// browser's list knows windows, not mega tabs. Tabs we move ourselves (switching) are not "closed", a window that
// closes with its tabs is not either, and only http(s) pages are kept, never a private window's.
//
// What a tab was (address and title) is known from the tab events and kept in storage.session `megaTabs`: the
// service worker sleeps, and a tab closed after it woke up would otherwise be unknown.
const MEGA_CLOSED_KEEP = 25;
const MEGA_TABS_KEY = 'megaTabs';
const MEGA_TAB_URL_MAX = 65536;   // a longer address is left out of the list whole: part of an address opens the wrong page
const MEGA_TAB_TITLE_MAX = 200;
let megaTabsMap = null;         // Map: tab id -> [url, title]
let megaTabsReady = null;
let megaTabsTimer = null;
let megaClosedQueue = Promise.resolve();   // the helper's CLOSED.md calls, one at a time
let megaClosedStoreQueue = Promise.resolve();   // storage edits of the list: never wait behind a slow helper call

// loaded: this report says the tab finished loading (an onUpdated status 'complete', or a tab found loaded when the worker starts)
function megaTabSet(map, tab, loaded = false) {
  if (!tab || typeof tab.id !== 'number') return;
  const url = urlOf(tab) || '';
  if (tab.incognito || !megaWebUrl(url) || url.length > MEGA_TAB_URL_MAX) map.delete(tab.id);
  else {
    // the third item is the address the tab was first seen with, kept only when the page has moved on (a redirect
    // to https or a sign-in page): that first address is the card's address in its MEGATAB.md. The fourth item is 1 once the
    // tab has finished loading at least once (only a move before that is a redirect; later moves are the user's own browsing).
    const prev = map.get(tab.id);
    const first = prev ? prev[2] || prev[0] : url;
    const done = !!(prev && prev[3]) || loaded;
    const v = [url, String(tab.title || '').slice(0, MEGA_TAB_TITLE_MAX)];
    if (first !== url || done) v.push(first !== url ? first : '');
    if (done) v.push(1);
    map.set(tab.id, v);
  }
}

function megaTabsLoad() {
  megaTabsReady ||= (async () => {
    const map = new Map();
    try {
      const stored = (await chrome.storage.session.get(MEGA_TABS_KEY))[MEGA_TABS_KEY] || {};
      for (const [id, v] of Object.entries(stored)) map.set(Number(id), v);
      for (const t of await chrome.tabs.query({})) if (!map.has(t.id)) megaTabSet(map, t, t.status === 'complete');
    } catch (e) {
      console.warn('[megatabs] tabs not read', e);
    }
    megaTabsMap = map;
    return map;
  })();
  return megaTabsReady;
}

function megaTabsSave() {
  if (typeof setTimeout !== 'function') return;
  clearTimeout(megaTabsTimer);
  megaTabsTimer = setTimeout(async () => {
    try {
      // Tabs that are gone are dropped here, not when they close: a tab that closes right after the worker woke up
      // must still be found in the map
      const live = new Set((await chrome.tabs.query({})).map((t) => t.id));
      for (const id of [...megaTabsMap.keys()]) if (!live.has(id)) megaTabsMap.delete(id);
      await chrome.storage.session.set({ [MEGA_TABS_KEY]: Object.fromEntries(megaTabsMap) });
    } catch (e) {
      console.warn('[megatabs] tabs not kept', e);   // a full session store: the list stays as it was
    }
  }, 400);
}

async function megaTabNote(tab, loaded = false) {
  const map = await megaTabsLoad();
  const prev = map.get(tab?.id);
  megaTabSet(map, tab, loaded);
  megaTabsSave();
  const v = map.get(tab?.id);
  // a move made before the tab first finished loading is a redirect of the card; only that is kept across a restart
  if (v && v[2] && prev && !prev[3] && prev[0] !== v[0]) await megaFirstSeenKeep(v[0], v[2]);
}

// Where a tab is, without its query or #fragment (origin and path): the key megaFirstSeen is stored and read under, so no
// ?code= or ?token= of a sign-in page is ever kept
function megaPlace(u) {
  try {
    const x = new URL(u);
    return `${x.origin}${x.pathname}`.replace(/\/$/, '');
  } catch {
    return '';
  }
}

// the first-seen address lives in storage.session, which a browser restart empties; the restored tab then knows only
// the page it ended on (the https page, the sign-in page), and closing it wrote nothing. So when a card of a mega tab is
// REDIRECTED (it moves before it first finished loading), "this place was first seen as that card" is also kept in
// storage.local `megaFirstSeen` ({ [workspace id]: { [origin + path]: card key } }, at most MEGA_FIRST_KEEP per mega tab, the
// newest kept; never leaves the device). The place has no query or #fragment, the card key is the MEGATAB.md address already in
// megaOpened, and pages the user browses to after the card loaded are never recorded. It is read only when the tab's own first-seen
// address is gone (after a restart).
const MEGA_FIRST_KEEP = 100;
const megaFirstDone = new Set();   // "now|first" pairs already kept by this worker, so tab title/status updates write nothing
let megaFirstQueue = Promise.resolve();
function megaFirstSeenKeep(url, first) {
  const now = megaPlace(url), was = megaKey(first);
  const pair = `${now}|${was}`;
  if (!now || now === megaPlace(first) || megaFirstDone.has(pair) || !megaWebUrl(url) || !megaWebUrl(first)) return Promise.resolve();
  const run = megaFirstQueue.then(async () => {
    const { megaOpened = {}, megaFirstSeen = {} } = await chrome.storage.local.get(['megaOpened', 'megaFirstSeen']);
    const owners = Object.keys(megaOpened).filter((id) => (megaOpened[id] || []).includes(was));
    if (!owners.length) return;   // not (yet) a card: a later update of the tab tries again
    for (const id of owners) {
      const rows = Object.entries(megaFirstSeen[id] || {}).filter(([k]) => k !== now);
      rows.push([now, was]);
      megaFirstSeen[id] = Object.fromEntries(rows.slice(-MEGA_FIRST_KEEP));
    }
    for (const id of Object.keys(megaFirstSeen)) if (!megaOpened[id]) delete megaFirstSeen[id];   // a mega tab that is gone
    await chrome.storage.local.set({ megaFirstSeen });
    megaFirstDone.add(pair);
  });
  megaFirstQueue = run.catch((e) => console.warn('[megatabs] first-seen address not kept', e));
  return megaFirstQueue;
}

// Up to 25 per space, nothing for a mega tab that is gone or has no space (an engine-named window)
function megaClosedTrim(list, workspaces) {
  const byId = new Map(workspaces.map((w) => [w.id, w]));
  const count = new Map();
  return list.filter((e) => {
    const ws = byId.get(e.ws);
    if (!ws || megaIsDefaultName(ws.name)) return false;
    const space = megaSplit(ws.name).space;
    count.set(space, (count.get(space) || 0) + 1);
    return count.get(space) <= MEGA_CLOSED_KEEP;
  });
}

// What is stored: the trimmed list, plus the rows of closed mega tabs (at most 25 each), which come back with them at Undo
async function megaClosedKeep(list, workspaces) {
  const { deleted = [] } = await chrome.storage.local.get('deleted');
  const gone = new Set(deleted.map((d) => d.ws.id).filter((id) => !workspaces.some((w) => w.id === id)));
  const live = new Set(megaClosedTrim(list, workspaces));
  const count = new Map();
  return list.filter((e) => {
    if (live.has(e)) return true;
    if (!gone.has(e.ws)) return false;
    count.set(e.ws, (count.get(e.ws) || 0) + 1);
    return count.get(e.ws) <= MEGA_CLOSED_KEEP;
  });
}

// One change at a time, so two quick closes cannot overwrite each other (the helper's CLOSED.md writes wait in the same queue)
function megaQueued(fn) {
  const run = megaClosedQueue.then(fn);
  megaClosedQueue = run.catch(() => {});
  return run;
}
function megaClosedEdit(fn) {
  const run = megaClosedStoreQueue.then(async () => {
    const { megaClosed } = await chrome.storage.local.get('megaClosed');
    const list = Array.isArray(megaClosed) ? megaClosed : [];
    const out = await fn(list);
    if (out.list) await chrome.storage.local.set({ megaClosed: out.list });
    return out.result;
  });
  megaClosedStoreQueue = run.catch(() => {});
  return run;
}

async function megaTabClosed(tabId, windowId) {
  const at = Date.now();   // when the user closed it, before any await: two quick closes keep the user's order however long each takes
  const map = await megaTabsLoad();
  const seen = map.get(tabId);
  map.delete(tabId);   // not written back: a stale row in storage.session is harmless (a tab id is never used twice in a session)
  if (!seen) return;
  const wsId = (await sess()).windowWs[windowId];   // the mega tab the window showed when the tab was closed
  if (!wsId) return;                                 // a parked window: nobody closed that tab by hand
  const [url, title, first] = seen;
  // closing a card means handled. The cards this tab stood for: the one it was opened for (first
  // seen, or after a restart the first-seen address kept in megaFirstSeen, M5) and the card it shows now, when the user browsed
  // from card X to card Y in it. A card another tab of this mega tab still shows is not closed by this one.
  // The kept place is read only when this tab's own first-seen address is gone (a restart): two tabs that browsed to the same
  // page must never close each other's cards.
  const { megaFirstSeen = {} } = await chrome.storage.local.get('megaFirstSeen');
  const kept = first ? null : (megaFirstSeen[wsId] || {})[megaPlace(url)];
  // Every other tab of this mega tab (its window and its stash window), with http and https as one card
  const same = (u) => megaKey(u || '').replace(/^https?:/i, '');
  const others = new Set();
  try {
    const { stash, mains } = await scan();
    const { sw, showing } = windowsOf(wsId, await sess(), stash, mains);
    for (const w of showing) for (const t of w.tabs) if (t.id !== tabId) others.add(same(urlOf(t)));
    if (sw) for (const t of stashTabsOf(sw)) if (t.id !== tabId) others.add(same(urlOf(t)));
  } catch (e) {
    console.warn('[megatabs] other tabs not read', e);
  }
  for (const t of await chrome.tabs.query({ windowId }).catch(() => [])) if (t.id !== tabId) others.add(same(urlOf(t)));
  const cards = (await megaCardsOf(wsId, [first, kept, url])).filter((c) => !others.has(same(c.url)));
  await megaClosedEdit(async (list) => {
    const { workspaces } = await getConfig();
    const rest = list.filter((e) => !(e.ws === wsId && e.url === url));   // the same page again: one row, the newest
    const files = cards.length ? { file: cards[0].url, ...(cards.length > 1 ? { files: cards.map((c) => c.url) } : {}) } : {};
    // newest first, by when each was closed: a close that took longer to get here goes after a later one already written
    const where = rest.findIndex((e) => !(typeof e.at === 'number' && e.at > at));
    rest.splice(where < 0 ? rest.length : where, 0, { id: newId(), ws: wsId, url, title, at, ...files });
    return { list: await megaClosedKeep(rest, workspaces) };
  });
  for (const card of cards) await megaQueued(() => megaHost('closedadd', card)).catch((e) => console.warn('[megatabs] closed card not written to CLOSED.md', e));
}

// the card a tab stands for: the first of these addresses (the one it was opened with, then the one it shows now)
// that this mega tab opened from its MEGATAB.md (megaOpened). { space, mega, url } for the helper, the address as megaKey
// writes it (no #fragment, so no token ever reaches ~/Spaces); null for any other tab, which writes nothing.
async function megaCardOf(wsId, candidates) {
  return (await megaCardsOf(wsId, candidates))[0] || null;
}
// Every one of these addresses that is a card of this mega tab, in order, each card once
async function megaCardsOf(wsId, candidates) {
  const { megaOpened = {}, megaNames = {} } = await chrome.storage.local.get(['megaOpened', 'megaNames']);
  const name = megaNames[wsId];
  if (!name) return [];
  const mine = new Set(megaOpened[wsId] || []), out = [];
  for (const c of candidates) {
    const url = megaWebUrl(c) ? megaKey(c) : null;
    if (url && mine.has(url) && !out.some((x) => x.url === url)) out.push({ space: megaSplit(name).space, mega: megaSplit(name).mega, url });
  }
  return out;
}

// { [space]: [{ id, ws, mega, url, title, at }] }, newest first; a mega tab that is gone has no rows
async function megaClosedAll() {
  const { workspaces } = await getConfig();
  const { megaClosed } = await chrome.storage.local.get('megaClosed');
  const byId = new Map(workspaces.map((w) => [w.id, w]));
  const out = {};
  for (const e of megaClosedTrim(Array.isArray(megaClosed) ? megaClosed : [], workspaces)) {
    if (megaReopening.has(e.id)) continue;   // clicked: its tab is opening, the row is already gone for the user
    const { space, mega } = megaSplit(byId.get(e.ws).name);
    (out[space] ||= []).push({ id: e.id, ws: e.ws, mega, url: e.url, title: e.title || '', at: e.at });
  }
  return out;
}

// Rows whose reopen is under way: hidden from the list and refused a second click until their cleanup has taken the row out
const megaReopening = new Set();

// One click: the tab opens again in the mega tab it was closed in (shown first, without reloading its other tabs),
// and the row goes. Nothing opens by itself: this runs only when asked.
function megaReopenClosed(windowId, entryId) {
  return userAction(async () => {
    const { workspaces } = await getConfig();
    const { megaClosed } = await chrome.storage.local.get('megaClosed');
    const e = (Array.isArray(megaClosed) ? megaClosed : []).find((x) => x.id === entryId);
    const ws = e && workspaces.find((w) => w.id === e.ws);
    if (!e || !ws || !megaWebUrl(e.url) || megaReopening.has(entryId)) throw Object.assign(new Error(tr('noAnswer')), { code: 'gone' });
    megaReopening.add(entryId);   // no await between the check and this line: a second click is refused
    let cards, card, made, reused;
    try {
      if ((await sess()).windowWs[windowId] !== ws.id) await showWs(windowId, ws.id);
      const s = await sess();
      const shownIn = s.windowWs[windowId] === ws.id ? windowId : Number(Object.keys(s.windowWs).find((w) => s.windowWs[w] === ws.id));
    // reopening a card of a MEGATAB.md takes it out of CLOSED.md again, or board-sync would keep dropping it and an
    // archive could take the tab the user just reopened. The helper not being there never stops the reopen.
    // a close that handled two cards (browsed from X to Y) is undone in full
      cards = await megaCardsOf(ws.id, Array.isArray(e.files) ? e.files : e.file ? [e.file] : []);
      card = cards[0] || null;
      // the exact address already open in this mega tab (its own window first) comes forward instead of a second tab. Other mega
      // tabs' windows are never searched; nothing closes. A copy still deferred (restore.js later) is no tab yet: it opens now and
      // leaves that list, so the feed does not make it a second time.
      const mine = (await scan()).mains.filter((w) => s.windowWs[w.id] === ws.id);
      const open = mine.flatMap((w) => w.tabs).filter((t) => urlOf(t) === e.url).sort((a, b) => (b.windowId === shownIn) - (a.windowId === shownIn))[0];
      if (open) {
        await chrome.tabs.update(open.id, { active: true });
        await chrome.windows.update(open.windowId, { focused: true, ...(mine.find((w) => w.id === open.windowId)?.state === 'minimized' ? { state: 'normal' } : {}) }).catch(() => {});
        reused = open;
      } else {
        made = await chrome.tabs.create({ windowId: shownIn, url: e.url, active: true });
        // create first, then leave the deferred list: if the worker dies between the two, the page may open twice, never get lost
        const { backup } = await getBackup();
        const i = (backup[ws.id]?.later || []).findIndex((x) => x.url === e.url);
        if (i >= 0) {
          backup[ws.id].later.splice(i, 1);
          if (!backup[ws.id].later.length) delete backup[ws.id].later;
          await chrome.storage.local.set({ backup });
        }
      }
    } catch (err) { megaReopening.delete(entryId); throw err; }
    try {
      if (card && typeof (made || reused)?.id === 'number') {   // a second close of this tab is the same card again
        const map = await megaTabsLoad();
        const had = reused && map.get(reused.id);
        if (!had || !had[2]) map.set((made || reused).id, [had?.[0] || e.url.slice(0, MEGA_TAB_URL_MAX), had?.[1] || String(e.title || '').slice(0, MEGA_TAB_TITLE_MAX), e.file.slice(0, MEGA_TAB_URL_MAX)]);
        megaTabsSave();
      }
    } catch (err) { console.warn('[megatabs] reopened tab not noted as its card', err); }
    // The tab is open: the rest (the row, CLOSED.md) runs after it and answers nobody. The row leaves storage on its own queue, so a
    // slow or stuck helper call cannot hold it; the helper's calls stop at the first one that finds no helper.
    megaClosedEdit((list) => ({ list: list.filter((x) => x.id !== entryId) }))
      .then(() => megaReopening.delete(entryId))
      .catch((err) => { megaReopening.delete(entryId); console.warn('[megatabs] reopened row not taken out of the list', err); });   // still in storage: show it again rather than hide it until a worker restart
    (async () => {
      for (const c of cards) {
        let down = false;
        await megaQueued(() => megaHost('closedremove', c)).catch((err) => { console.warn('[megatabs] card not taken out of CLOSED.md', err); down = megaHostGone(err) && !err.timedOut; });
        if (down) break;   // no helper: the next card would only queue another timeout
      }
    })().catch((err) => console.warn('[megatabs] CLOSED.md cleanup failed', err));
    return { wsId: ws.id };
  });
}

if (chrome.tabs?.onRemoved?.addListener) {
  // read the tabs as soon as the worker starts. After a browser restart storage.session is empty, and a restored
  // tab closed before any other tab event woke the map would no longer be in tabs.query, so its close wrote nothing.
  megaTabsLoad();
  chrome.tabs.onCreated.addListener((tab) => { megaTabNote(tab); });
  chrome.tabs.onUpdated.addListener((_id, change, tab) => { if (change.url || change.title || change.status) megaTabNote(tab, change.status === 'complete'); });
  chrome.tabs.onReplaced.addListener(async (added, removed) => {   // a discarded tab gets a new id
    const map = await megaTabsLoad();
    const v = map.get(removed);
    map.delete(removed);
    if (v) map.set(added, v);
    megaTabsSave();
  });
  chrome.tabs.onRemoved.addListener((tabId, info) => {
    // Our own moves and a window closing with its tabs are not tabs the user closed
    if (info.isWindowClosing || switching) {
      megaTabsLoad().then((map) => map.delete(tabId));
      return;
    }
    megaTabClosed(tabId, info.windowId).catch((e) => console.warn('[megatabs] closed tab not noted', e));
  });
}

// ---- archive a mega tab

// Close a mega tab and keep its folder: the helper renames <space>/<mega tab>/MEGATAB.md to ARCHIVED.md (or the first free
// ARCHIVED-<n>.md; board-sync reads only MEGATAB.md, so none of them is ever read), then the mega tab is closed as Close does it.
// The record megaArchived[<file name>] = { file, ws, space, mega } is kept so a stale packaged list, a worker restart or a browser
// restart does not make it again; the key is the file's own name (megaNames, the F4 identity), not the name the user may have renamed
// the mega tab to. Nothing is deleted. A MEGATAB.md in the folder always wins over the record (applyMegaTabs). Undo gives the
// file back first (megaUndoClose).
function megaPlaceOf(name) {
  const i = typeof name === 'string' ? name.indexOf(MEGA_SEP) : -1;
  if (i <= 0) return null;
  const space = name.slice(0, i).trim();
  const mega = name.slice(i + MEGA_SEP.length).trim();
  return space && mega ? { space, mega } : null;
}

// The name of the file this mega tab stands for: the one it was made under (renaming it in the panel changes nothing there), else its own
async function megaFileNameOf(wsId, ws) {
  const { megaNames = {} } = await chrome.storage.local.get('megaNames');
  return megaNames[wsId] || ws?.name || '';
}

// Does this folder hold a MEGATAB.md now? Asked of that one folder (the space listing is capped). No helper, no folder: false.
async function megaHasFile(place, ms) {
  if (ms !== undefined && ms <= 0) return false; // no time left: not asked
  try {
    return (await megaHost('megafiles', { space: place.space, folder: place.mega }, ms)).megatab === true;
  } catch {
    return false;
  }
}

// Does this mega tab have a MEGATAB.md on disk (so Archive can be offered)?
async function megaArchivable(wsId) {
  const ws = (await getConfig()).workspaces.find((w) => w.id === wsId);
  const place = ws && megaPlaceOf(await megaFileNameOf(wsId, ws));
  return place ? megaHasFile(place) : false;
}

// i18n-keys: archiveFailed unarchiveFailed unarchiveSlow archiveHalfDone
const megaPruneAsked = new Set(); // archive records already checked for a vanished folder since this worker started
const megaFailure = (key, code, arg) => Object.assign(new Error(arg === undefined ? tr(key) : tr(key, arg)), { code });

async function megaArchive(wsId) {
  const cfg = await getConfig();
  const ws = cfg.workspaces.find((w) => w.id === wsId);
  // The close must be possible before anything is renamed (deleteWs does nothing with fewer than two workspaces)
  if (!ws || cfg.workspaces.length < 2) throw megaFailure('archiveFailed', 'no-close');
  const name = await megaFileNameOf(wsId, ws);
  const place = megaPlaceOf(name);
  if (!place) throw megaFailure('archiveFailed', 'no-file');
  let done;
  try {
    done = await megaHost('archivemega', { space: place.space, folder: place.mega });
  } catch (e) {
    throw megaFailure('archiveFailed', e?.code || 'offline'); // refused or failed: nothing was renamed and the mega tab stays open
  }
  const setRecord = (rec) => serial(async () => {
    const { megaArchived = {} } = await chrome.storage.local.get('megaArchived');
    if (rec) megaArchived[name] = rec; else delete megaArchived[name];
    await chrome.storage.local.set({ megaArchived });
  });
  await setRecord({ file: done.file, ws: wsId, space: place.space, mega: place.mega });
  let closed = false;
  try {
    await userAction(() => deleteWs(wsId));
    closed = !(await getConfig()).workspaces.some((w) => w.id === wsId);
  } catch (e) {
    console.warn('[megatabs] archive: the mega tab was not closed', e);
  }
  if (!closed) {
    // It is still open: give the file back, so what is on disk and what is open agree
    let back = true;
    await megaHost('unarchivemega', { space: place.space, folder: place.mega, file: done.file }).catch((e) => { back = false; console.warn('[megatabs] archive: the file was not given back', e); });
    if (back) {
      await setRecord(null);
      throw megaFailure('archiveFailed', 'not-closed');
    }
    // Neither could be done: the record stays (the file IS archived) and the line says what is true
    throw megaFailure('archiveHalfDone', 'half-done', done.file);
  }
  return true;
}

// Undo of a close. When what was closed was archived, the file is given back first (ARCHIVED*.md -> MEGATAB.md) and the record
// cleared; if that cannot be done nothing is reopened, so the mega tab and its file never disagree.
// The give-back, the record clear and the reopening are ONE userAction: a sync queued meanwhile cannot make the mega tab again
// in between and leave two of them.
function megaUndoClose() {
  return userAction(async () => {
    const { deleted, megaArchived = {} } = await chrome.storage.local.get(['deleted', 'megaArchived']);
    const last = lastClose(deleted);
    const ids = new Set(last.map((d) => d?.ws?.id));
    // This holds the shared action queue (the user's next click waits behind it), so the helper calls together get about 2 s, not 8 s each
    const until = Date.now() + MEGA_UNDO_HOST_MS;
    const left = () => until - Date.now();
    for (const [name, r] of Object.entries(megaArchived)) {
      if (!r || typeof r !== 'object' || !ids.has(r.ws)) continue;
      try {
        if (left() <= 0) throw Object.assign(new Error(tr('errHost')), { code: 'offline' });
        await megaHost('unarchivemega', { space: r.space, folder: r.mega, file: r.file }, left());
      } catch (e) {
        // a MEGATAB.md already back in the folder (the user renamed it themselves) is as good, if there is time left to ask
        if (!(await megaHasFile({ space: r.space, mega: r.mega }, left()))) throw megaFailure(e?.code === 'offline' ? 'unarchiveSlow' : 'unarchiveFailed', e?.code || 'offline'); // no answer: the file may have been put back late, so not "nothing changed"
      }
      delete megaArchived[name];
      await chrome.storage.local.set({ megaArchived }); // saved at each step: a later failure keeps what was done
    }
    // A mega tab of that name is already live (made from its file meanwhile): bringing the old one back would leave two
    // (its record stays, no longer offered, act 0; nothing is dropped)
    const live = new Set((await getConfig()).workspaces.map((w) => w.name));
    const clash = last.filter((d) => live.has(d?.ws?.name));
    if (clash.length) {
      for (const d of clash) d.act = 0;
      await chrome.storage.local.set({ deleted });
      if (clash.length === last.length) return null;
    }
    return undoDelete();
  });
}

// Undo for ONE closed mega tab, done in place: that entry of `deleted` is put back exactly as the engine's undoDelete puts an entry
// back (same place in the list, its saved tabs), and only after that succeeds is that one entry dropped from `deleted`; every other
// entry stays as it is. `deleted` is never overwritten with a partial list, so a throw anywhere leaves every Undo intact. Runs only
// inside applyMegaTabs, on the shared action queue, like every other writer of `deleted` (deleteWs, undoDelete).
async function megaUndoOne(wsId) {
  const { deleted = [] } = await chrome.storage.local.get('deleted');
  const mine = deleted.filter((d) => d?.ws?.id === wsId);
  if (!mine.length) return null;
  const cfg = await getConfig();
  const { backup } = await getBackup();
  let first = null;
  for (const d of [...mine].reverse()) {
    if (cfg.workspaces.some((w) => w.id === d.ws.id)) continue;
    cfg.workspaces.splice(Math.min(d.index, cfg.workspaces.length), 0, d.ws);
    backup[d.ws.id] = await restoredBackup(d.backup, d.ws.id);
    first = d.ws.id;
  }
  await chrome.storage.local.set({ backup });
  await saveWorkspaces(cfg.workspaces);
  await dropRecords([wsId]);
  return first;
}

// ---- the AI door (go.html, scripts/open-room.js)

// One address from the user's terminal shows ONE project and opens its asked page in it. `goSeen` (storage.local, { n: seenAt }) is
// written BEFORE anything opens, so the same address replayed after a restore, a browser restart or an extension reload opens
// nothing; an address whose t is more than a minute from now, either way, is refused. Entries drop out after ten minutes.
// The user's own window is never switched: a project that is not up gets a window of its own. The door's tab is closed on every
// path, only while it still shows go.html. No tab of the user's is closed, moved or doubled here.
const GO_PAGE = 'go.html';
const GO_SKEW_MS = 60 * 1000;
const GO_KEEP_MS = 10 * 60 * 1000;

// true once this address may open something, false for a replay. A failed save throws, so nothing opens.
async function megaGoSeen(n, t) {
  const now = Date.now();
  if (!n || n.length > 80 || !Number.isFinite(t) || Math.abs(now - t) > GO_SKEW_MS) throw Object.assign(new Error(tr('noAnswer')), { code: 'stale' });
  // [[n, seenAt], ...] read into a Map: an n like "__proto__" is an ordinary key there, never a prototype write that forgets it
  const { goSeen } = await chrome.storage.local.get('goSeen');
  const seen = new Map((Array.isArray(goSeen) ? goSeen : []).filter((e) => Array.isArray(e) && now - e[1] < GO_KEEP_MS));
  if (seen.has(n)) return false;
  seen.set(n, now);
  await chrome.storage.local.set({ goSeen: [...seen] });
  return true;
}

// The project an address asks for: a named mega tab (a room's second part, a note's folder) is THAT mega tab; a space alone
// takes its last used one only, never its first (megaPick's fallback showed the user another project). null: no project is
// made, the page opens as one tab where the door landed.
// A mega tab renamed in the panel is still its file's mega tab (megaNames keeps the name it was made under, F4): both names match.
function megaGoWs(workspaces, lastMega, space, mega, megaNames = {}) {
  const is = (n) => typeof n === 'string' && !megaIsDefaultName(n) && megaSplit(n).space === space && megaSplit(n).mega === mega;
  if (!mega) return workspaces.find((w) => w.id === lastMega[space] && !megaIsDefaultName(w.name) && megaSplit(w.name).space === space) || null;
  // an exact CURRENT name wins over any old one; old names count only when they point to exactly one mega tab (else: unknown project)
  const current = workspaces.find((w) => is(w.name));
  if (current) return current;
  const old = workspaces.filter((w) => is(megaNames[w.id]));
  return old.length === 1 ? old[0] : null;
}

// Every main window that shows the project (a new one is made when none does). focused: some Chrome window is in front;
// without that, nothing here asks for the front and no window changes state.
async function megaGoWindows(ws, focused) {
  const up = async () => {
    const s = await sess();
    return (await scan()).mains.filter((w) => s.windowWs[w.id] === ws.id);
  };
  let mine = await up();
  if (!mine.length) {
    // switchTo returns early for a window whose project is already lastWs and would leave the new window blank and unassigned:
    // lastWs steps aside first (finishSwitch writes it back), so the project really comes up
    const cfg = await getConfig();
    const other = cfg.lastWs === ws.id ? cfg.workspaces.find((w) => w.id !== ws.id) : null;
    let came = false;
    try {
      if (other) await chrome.storage.local.set({ lastWs: other.id });
      await showInNewWindow(ws.id, focused);
      came = true;
    } finally {
      if (other && !came) await chrome.storage.local.set({ lastWs: cfg.lastWs }).catch(() => {});   // a failed open leaves lastWs as it was
    }
    mine = await up();
  }
  // never the door's own window: the user's everyday tabs are not a place for a project page
  if (!mine.length) throw Object.assign(new Error(tr('noAnswer')), { code: 'gone' });
  return mine;
}

function megaGo(m) {
  return userAction(async () => {
    try {
      const url = String(m.url || '');
      const page = url.split(/[?#]/)[0];
      if (page !== chrome.runtime.getURL('bubble.html') && page !== chrome.runtime.getURL('board.html')) throw Object.assign(new Error(tr('noAnswer')), { code: 'bad-url' });
      if (typeof m.tabId !== 'number' || typeof m.windowId !== 'number') throw Object.assign(new Error(tr('noAnswer')), { code: 'bad-tab' });
      if (!(await megaGoSeen(String(m.n || ''), Number(m.t)))) return { opened: false, why: 'replay' };
      const { megaNames = {} } = await chrome.storage.local.get('megaNames');
      let ws = megaGoWs((await getConfig()).workspaces, await megaLastMega(), String(m.space || ''), String(m.mega || ''), megaNames);
      if (!ws && m.mega) {
        // a project of that name that the user closed comes back with its saved pages
        const { deleted } = await chrome.storage.local.get('deleted');
        // the newest record of that name; an archived project stays archived (its file is given back by Undo or by the file itself)
        const { megaArchived = {} } = await chrome.storage.local.get('megaArchived');
        const archived = new Set(Object.values(megaArchived).map((r) => r?.ws));
        const closed = megaGoWs([...(deleted || [])].reverse().filter((d) => !archived.has(d.ws.id)).map((d) => d.ws), {}, String(m.space || ''), String(m.mega || ''), megaNames);
        if (closed && (await megaUndoOne(closed.id))) ws = (await getConfig()).workspaces.find((w) => w.id === closed.id) || null;
      }
      const focused = (await chrome.windows.getAll({ windowTypes: ['normal'] })).some((w) => w.focused);
      const mine = ws ? await megaGoWindows(ws, focused) : (await scan()).mains.filter((w) => w.id === m.windowId);
      const wins = mine.length ? mine : [{ id: m.windowId, tabs: [] }];
      // The space's last mega tab is set here, in this action: the listener that normally writes it runs on its own queue, so a
      // space-only address right after this one could still read the old one (asked for one project, shown another)
      if (ws) {
        const lm = await megaLastMega();
        const space = megaSplit(ws.name).space;
        if (lm[space] !== ws.id) await chrome.storage.local.set({ lastMega: { ...lm, [space]: ws.id } });
      }
      // The asked page already open in any window that shows this project comes forward there, nothing is made or closed.
      // Without a Chrome window in front nothing is focused or restored: only the tab inside its window is selected.
      const open = wins.flatMap((w) => w.tabs).find((t) => urlOf(t) === url);
      if (open) {
        await chrome.tabs.update(open.id, { active: true });
        const w = wins.find((x) => x.id === open.windowId);
        if (focused) await chrome.windows.update(open.windowId, { focused: true, ...(w?.state === 'minimized' ? { state: 'normal' } : {}) }).catch(() => {});
        return { opened: true, wsId: ws?.id || null, url };
      }
      await chrome.tabs.create({ windowId: wins[0].id, url, active: true });
      if (focused && mine.length) await chrome.windows.update(wins[0].id, { focused: true, ...(wins[0].state === 'minimized' ? { state: 'normal' } : {}) }).catch(() => {});
      // A copy still deferred (restore.js keepLater) is no tab yet: it opened just now and leaves that list, so the feed does
      // not make it a second time. Create first, then leave the list: a dying worker may open it twice, never lose it.
      if (ws) {
        const { backup } = await getBackup();
        const i = (backup[ws.id]?.later || []).findIndex((e) => e.url === url);
        if (i >= 0) {
          backup[ws.id].later.splice(i, 1);
          if (!backup[ws.id].later.length) delete backup[ws.id].later;
          await chrome.storage.local.set({ backup });
        }
      }
      return { opened: true, wsId: ws?.id || null, url };
    } finally {
      if (typeof m.tabId === 'number') {
        const t = await chrome.tabs.get(m.tabId).catch(() => null);
        if (t && t.windowId === m.windowId && (urlOf(t) || '').split(/[?#]/)[0] === chrome.runtime.getURL(GO_PAGE)) await chrome.tabs.remove(t.id).catch(() => {});
      }
    }
  });
}

// ---- the `mega` port

// What a page or script that is not ours may ask. Our own pages may ask everything below.
const MEGA_PUBLIC = new Set(['state', 'show', 'openPanel']);
// What the edge drawer asks (edge-content.js); from one of our own pages in a tab it carries that tab's window
const MEGA_OWN_PAGE_OPS = new Set(['show', 'openPanel', 'edgeRail', 'edgeGo', 'edgeBack', 'edgeMine', 'drawerPin']);
const MEGA_OPS = {
  state: (m) => (m.fromPage ? edgeView(m.windowId) : stateFor(m.windowId)),   // a page sees only the current space (edge.js)
  show: (m) => userAction(() => showWs(m.windowId, m.wsId)),
  spaces: (m) => megaSpaces(m.windowId),
  cover: (m) => megaCover(m.space),
  putCover: (m) => megaPutCover(m.space, m.data),
  swapSpace: async (m) => {
    const r = await megaSwapSpace(m.windowId, m.space, m.closeTab, { open: m.open === true });
    if (m.open !== true || !r.wsId) return r;
    // the drawer pins the window the mega tab now shows in (sidepanel.js swap)
    const at = Object.entries((await sess()).windowWs).filter(([, v]) => v === r.wsId).map(([k]) => Number(k));
    return { ...r, windowId: at.includes(m.windowId) ? m.windowId : at[0] };
  },
  showMega: (m) => megaShowMega(m.windowId, m.wsId, m.closeTab),
  spaceStyles: () => megaSpaceStyles(),
  setSpaceStyle: (m) => megaSetSpaceStyle(m.space, { color: m.color, label: m.label }),
  newSpace: (m) => megaNewSpace(m.windowId, m.name, m.closeTab),
  renameSpace: (m) => megaRenameSpace(m.space, m.to),
  newMega: (m) => megaNewMega(m.windowId, m.space, m.name, m.closeTab),
  closed: () => megaClosedAll(),
  archivable: (m) => megaArchivable(m.wsId),
  archive: (m) => megaArchive(m.wsId),
  undoClose: () => megaUndoClose(),
  reopenClosed: (m) => megaReopenClosed(m.windowId, m.id),
  go: (m) => megaGo(m),
};

if (chrome.runtime?.onConnect?.addListener) {
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== 'mega') return;
    const own = port.sender?.id === chrome.runtime.id && (!port.sender?.url || port.sender.url.startsWith(chrome.runtime.getURL('')));
    port.onMessage.addListener((m) => {
      const id = m?.id;
      const op = typeof m?.type === 'string' && Object.hasOwn(MEGA_OPS, m.type) ? MEGA_OPS[m.type] : null;
      const answer = (o) => { try { port.postMessage({ id, ...o }); } catch { /* the page is gone */ } };
      if (!op || (!own && !MEGA_PUBLIC.has(m.type))) return answer({ ok: false, error: 'not allowed' });
      // A page's script (edge-content.js) acts only on the window its own tab is in, whatever it sends
      // An own page in a tab (a note, a room: edge-content.js runs there too) that names no window acts on its own
      const msg = own ? (m.windowId === undefined && MEGA_OWN_PAGE_OPS.has(m.type) && port.sender?.tab ? { ...m, windowId: port.sender.tab.windowId } : m) : { ...m, windowId: port.sender?.tab?.windowId, fromPage: true };
      // Called in this very turn, not after an await: sidePanel.open() needs the click's user gesture
      let run;
      try {
        run = Promise.resolve(op(msg));
      } catch (e) {
        run = Promise.reject(e);
      }
      run.then(
        (result) => answer({ ok: true, result }),
        (e) => answer({ ok: false, error: String(e?.message || e), code: e?.code }),
      );
    });
  });
}

// Edge reveal (edge.js adds its ops to MEGA_OPS, so it loads after them)
importScripts('edge.js');

// Unload mega tabs the user is not in (megaunload.js adds its op to MEGA_OPS)
importScripts('megaunload.js');
