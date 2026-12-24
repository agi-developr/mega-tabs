// Hintergrundlogik: Workspaces anlegen, ändern, sortieren und löschen

async function createWs(name, { fresh = false } = {}) {
  // a project closed under this name comes back with its saved pages instead of a new empty one (every way that makes a project by
  // name ends here). fresh: the file sync makes it new on purpose (a file-made project the user closed stays closed: only a URL
  // added to the file brings it back, with that URL alone); the closed record stays stored.
  const back = fresh ? null : await reopenClosed(name);
  if (back) return back;
  const cfg = await getConfig();
  const used = new Set(cfg.workspaces.map((w) => w.color));
  const color = COLORS.find((c) => !used.has(c)) || COLORS[cfg.workspaces.length % COLORS.length];
  const ws = { id: newId(), name: name || tr('workspaceN', cfg.workspaces.length + 1), color, emoji: '' };
  cfg.workspaces.push(ws);
  await saveWorkspaces(cfg.workspaces);
  return ws;
}

async function updateWs(id, patch) {
  const cfg = await getConfig();
  const ws = cfg.workspaces.find((w) => w.id === id);
  if (!ws) return;
  const was = ws.name;
  for (const k of ['name', 'color', 'emoji']) if (typeof patch[k] === 'string') ws[k] = patch[k];
  ws.name = wsName(ws.name);
  const rooms = await megaRoomMoves(ws.name === was ? [] : [[was, ws.name]]);   // a room kept in the browser goes with the name
  await saveWorkspaces(cfg.workspaces, rooms.change);
  await rooms.follow();
  iconCache.clear();
  await updateAllIcons();
}

async function reorderWs(ids) {
  const cfg = await getConfig();
  const byId = new Map(cfg.workspaces.map((w) => [w.id, w]));
  const next = ids.map((id) => byId.get(id)).filter(Boolean);
  for (const w of cfg.workspaces) if (!next.includes(w)) next.push(w);
  await saveWorkspaces(next);
}

// A closed project stays in 'deleted' (storage.local) with its saved pages until it is reopened (Undo, or made again under its name,
// reopenClosed). Closing another project appends; it never replaces the list, and a browser start keeps it (background.js onStartup).
// Each entry carries act, the number of the close action that wrote it: Undo and its label mean the entries of the LAST action
// (lastClose), so an import that replaces all projects is still undone as a whole. act 0 = an earlier session or a hidden offer: kept,
// no longer offered by Undo. An entry in the old shape has no act: the whole old list was one action.
// Beim Ersetzen per Import sammelt batch alle gelöschten Workspaces, damit sich der ganze Vorgang zurücknehmen lässt.
// tidy is the panel's Close: the windows the product opened for the project close with it (deleteTidy). Without it (tests, import,
// archive) a window showing the project swaps to another workspace, as it always did.
const nextAct = (list) => 1 + Math.max(0, ...(list || []).map((d) => d.act || 0));
function lastClose(list) {
  const last = list?.[list.length - 1];
  return !last || last.act === 0 ? [] : list.filter((d) => d.act === last.act);
}

async function deleteWs(id, batch = [], { tidy = false } = {}) {
  await resumeSwitch();
  const cfg = await getConfig();
  if (cfg.workspaces.length < 2) return;
  const idx = cfg.workspaces.findIndex((w) => w.id === id);
  if (idx < 0) return;
  const fallback = cfg.workspaces[idx === 0 ? 1 : idx - 1].id;
  if (tidy) return deleteTidy(id, cfg, idx, fallback);

  // Fenster, die diesen Workspace zeigen, vorher wegwechseln
  const s = await sess();
  for (const [winId, ws] of Object.entries(s.windowWs)) {
    if (ws === id) await switchTo(Number(winId), fallback, { swap: true });
  }
  const { stash } = await scan();
  const w = stash.get(id);
  const { backup } = await getBackup();
  // Die Sicherung kann der Ablage bis zu zwei Sekunden hinterherhinken: ihren Stand vor dem
  // Schließen sichern. Nicht wiederhergestellte Einträge bleiben dabei erhalten.
  if (w) {
    const groups = new Map((await chrome.tabGroups.query({})).map((g) => [g.id, g]));
    const { failed, later } = backup[id] || {};
    const stash = stashTabsOf(w).map((t) => serTab(t, groups));
    backup[id] = { stash, shown: [], ...(failed?.length ? { failed } : {}), ...(later?.length ? { later: relink(later, stash) } : {}) };
    await chrome.storage.local.set({ backup });
    // Nur ein schon geschlossenes Fenster gilt als Erfolg. Bliebe die Ablage offen, holte
    // der nächste Abgleich sie als Workspace „Wiederhergestellt“ zurück.
    await whenIdle(() => chrome.windows.remove(w.id)).catch((err) => {
      if (!GONE.test(err?.message || '')) throw err;
    });
  }

  const { deleted: old = [] } = await chrome.storage.local.get('deleted');
  batch.push({ ws: cfg.workspaces[idx], index: idx, backup: backup[id] || { stash: [], shown: [] }, act: batch[0]?.act ?? nextAct(old) });
  await chrome.storage.local.set({ deleted: [...old.filter((d) => !batch.some((b) => b.ws.id === d.ws.id)), ...batch] });
  cfg.workspaces.splice(idx, 1);
  await saveWorkspaces(cfg.workspaces);
  delete backup[id];
  await chrome.storage.local.set({ backup });
  if (cfg.lastWs === id) await chrome.storage.local.set({ lastWs: fallback });
}

// Holt die zuletzt gelöschten Workspaces an ihren alten Platz zurück. Ihre Tabs stehen in
// der Sicherung und öffnen sich beim Wechseln dorthin. Ergibt die ID des ersten.
async function undoDelete() {
  // a close that was cut short ends first, so its pages are not brought back while its window still shows them; one that cannot end
  // yet (storage full) does not block Undo, it stays committed and ends at the next call
  await finishClose().catch((err) => console.warn('[workspaces] close not finished yet', err));
  const { deleted } = await chrome.storage.local.get('deleted');
  const last = lastClose(deleted);
  if (!last.length) return null;
  const cfg = await getConfig();
  const { backup } = await getBackup();
  let first = null;
  // Rückwärts: Jeder Eintrag kennt seinen Platz in der Liste, wie sie vor ihm aussah.
  // Gibt es den Workspace noch (Löschen abgebrochen), bleibt er, wie er ist.
  for (const d of [...last].reverse()) {
    if (cfg.workspaces.some((w) => w.id === d.ws.id)) continue;
    cfg.workspaces.splice(Math.min(d.index, cfg.workspaces.length), 0, d.ws);
    backup[d.ws.id] = await restoredBackup(d.backup, d.ws.id);
    first = d.ws.id;
  }
  await chrome.storage.local.set({ backup });
  await saveWorkspaces(cfg.workspaces);
  await dropRecords(last.map((d) => d.ws.id));
  return first;
}

// A browser start: every record stays with its pages but is no longer offered by Undo. The pages it held open keep their place but lose
// their tab id (it belongs to the last session): restoredBackup then opens only those that Chrome did not bring back itself. Written
// once: a throw leaves the list as it was.
async function keepClosed() {
  const { deleted } = await chrome.storage.local.get('deleted');
  if (!deleted?.length) return;
  const noId = (list) => (list || []).map((h) => ({ ...h, id: null }));
  const out = deleted.map((d) => ({ ...d, act: 0, ...(d.backup?.held ? { backup: { ...d.backup, held: { stash: noId(d.backup.held.stash), pinned: noId(d.backup.held.pinned) } } } : {}) }));
  await chrome.storage.local.set({ deleted: out });
}

// Takes the records of these projects out of the list, once their projects are back; every other record stays. The list is read
// again, a record may have changed while the projects were put back. Undo offers only the very last close action: once the records of
// that action are gone (reopened), the ones left are no longer offered (act 0); they stay stored.
async function dropRecords(ids) {
  const { deleted: now = [] } = await chrome.storage.local.get('deleted');
  const left = now.filter((d) => !ids.includes(d?.ws?.id));
  if (left.length && left[left.length - 1].act !== now[now.length - 1]?.act) for (const d of left) d.act = 0;
  if (left.length) await chrome.storage.local.set({ deleted: left });
  else await chrome.storage.local.remove('deleted');
}

// A project closed under this name (the newest record) comes back as it was, with its saved pages, and only its record goes. Engine
// names ("Default", "Workspace 3") are not names of a project of the user's and are never matched; an archived one stays archived (its folder
// holds ARCHIVED.md, megatabs.js megaArchive: only its file coming back, or Undo, reopens it). null: nothing closed under that name.
async function reopenClosed(name) {
  if (typeof name !== 'string' || megaIsDefaultName(wsName(name))) return null;
  const { deleted, megaArchived = {} } = await chrome.storage.local.get(['deleted', 'megaArchived']);
  const archived = new Set(Object.values(megaArchived).map((r) => r?.ws));
  const d = [...(deleted || [])].reverse().find((x) => x?.ws?.name === wsName(name) && !archived.has(x.ws.id));
  if (!d) return null;
  const id = await megaUndoOne(d.ws.id);
  return id ? (await getConfig()).workspaces.find((w) => w.id === id) || null : null;
}

// The tabs of a backup entry go, its failed and later entries stay (they were never in a window).
async function emptyBackupTabs(wsId) {
  const { backup } = await getBackup();
  const b = backup[wsId];
  if (!b) return;
  backup[wsId] = { ...b, stash: [], shown: [] };
  await chrome.storage.local.set({ backup });
}

async function clearBackup(wsId) {
  const { backup } = await getBackup();
  // Pages that no window ever showed stay: the ones Chrome refused (failed), the waiting ones (later), and those of a hidden window
  // that is gone (off). Only what was in the window goes with it.
  const { failed, later, stash = [] } = backup[wsId] || {};
  backup[wsId] = { stash: stash.filter((e) => e.off), shown: [], ...(failed?.length ? { failed } : {}), ...(later?.length ? { later } : {}) };
  await chrome.storage.local.set({ backup });
}

// ---------------------------------------------------------------- Close with the window (the panel's Close)

// The saved record of a project that is being closed: the pages of the windows that close (or give up their pages) in their order,
// then the pages of its saved-tabs window; pinned tabs for themselves (they come back pinned, showSavedPinned in backup.js). A tab
// that stayed open because its window would not close (kept) is not in it: it is still in a window of the user's, so Undo must not make it again.
// before = true: the record as it is stored before the close is committed. Every page of the windows is listed as held, the safe
// reading for any moment the close is cut short: a page that is gone is made again by Undo, one still open is not made twice. The
// final record (before = false) only moves pages between the lists, so replacing one by the other needs no more room.
function closeRecord(job, before = false) {
  const all = (e) => (before ? e.tabs.map((t) => t.id) : e.kept || []);
  const kept = new Set(job.entries.flatMap(all));
  // how a held page was being closed: in trim mode the pages go one by one, so a late "Leave" is not a window closing (settleLate)
  const trimmed = new Set(job.entries.filter((e) => e.mode === 'trim').flatMap(all));
  // windows whose tabs all left come first, so a page that stayed open in one never stands for the same address in another
  const order = [...job.entries].sort((x, y) => !!all(x).length - !!all(y).length);
  const full = (pinned) => onceAcross(order.map((e) => e.tabs.filter((t) => t.p === pinned && !t.b).map((t) => ({ ...t.e, _id: t.id }))));
  const strip = ({ _id, ...e }) => e;
  // Tabs still open when the close ended stay out of the lists, so Undo does not make them again; they are kept beside them
  // with their tab id and place (held) and undoDelete puts back the ones that are gone by then (a late "Leave"). Ids are good until
  // the browser restarts, as is the whole record.
  const split = (list) => ({
    keep: list.filter((e) => !kept.has(e._id)).map(strip),
    held: list.map((e, i) => (kept.has(e._id) ? { id: e._id, i, e: strip(e), ...(trimmed.has(e._id) ? { t: true } : {}) } : null)).filter(Boolean),
  });
  const st = split([...full(false), ...job.base]);
  const pn = split([...full(true), ...(job.basePinned || [])]);
  const { failed, later } = job.extras;
  return {
    stash: st.keep, shown: [],
    ...(pn.keep.length ? { pinned: pn.keep } : {}),
    ...(st.held.length || pn.held.length ? { held: { stash: st.held, pinned: pn.held } } : {}),
    ...(failed?.length ? { failed } : {}),
    ...(later?.length ? { later: relink(later, st.keep) } : {}),
  };
}

// The record as Undo restores it: what stayed open in a window that would not close is left out while its tab is still open, and
// comes back in its place once that tab is gone. The tab ids do not go into the backup. A page that is still open now is not lost
// if the window closes later (a "Leave" answered after Undo): it waits in storage.session (lateHeld) and settleLate brings it back.
async function restoredBackup(rec, wsId) {
  if (!rec?.held) return rec;
  const { held, ...out } = rec;
  const waiting = [];
  // a held page without a tab id comes from an earlier browser session: if Chrome itself restored a window with it, it is open already
  // and is not made again (never a tab closed to get there); each open tab covers one page
  let openNow = null;
  const isOpen = async (e) => {
    openNow ||= new Map();
    if (!openNow.size) for (const t of await chrome.tabs.query({})) { const u = urlOf(t); if (u) openNow.set(u, (openNow.get(u) || 0) + 1); }
    const n = openNow.get(e.url) || 0;
    if (n) openNow.set(e.url, n - 1);
    return n > 0;
  };
  for (const key of ['stash', 'pinned']) {
    const gone = [];
    for (const h of held[key] || []) {
      if (h.id === null) { if (!(await isOpen(h.e))) gone.push(h); }
      else if (await chrome.tabs.get(h.id).then(() => true, () => false)) waiting.push({ ws: wsId, id: h.id, key, i: h.i, e: h.e, ...(h.t ? { trim: true } : {}) });
      else gone.push(h);
    }
    if (!gone.length) continue;
    const list = [...(out[key] || [])];
    for (const h of gone.sort((x, y) => x.i - y.i)) list.splice(Math.min(h.i, list.length), 0, h.e);
    out[key] = list;
  }
  if (waiting.length) {
    const { lateHeld = [] } = await chrome.storage.session.get('lateHeld');
    await chrome.storage.session.set({ lateHeld: [...lateHeld.filter((x) => !waiting.some((h) => h.id === x.id && h.key === x.key)), ...waiting] });
  }
  return out;
}

// Pages that stayed open when Undo ran (restoredBackup) and went later. A window that closed with them (a late "Leave") brings them
// back into the project: saved in its place when it is not up, opened at the end of its window when it is (keepLater), pins into
// its saved pins. A page closed on its own, while the window stays, was closed on purpose and is dropped. Without the removal event
// (the worker was not running) a vanished page counts as a Leave: bringing a page back is the safer error. removed = { id, leave }
// handles that one page only; no argument sweeps every vanished one. Tab ids last until the browser restarts, as does lateHeld.
async function settleLate(removed = null) {
  const { lateHeld } = await chrome.storage.session.get('lateHeld');
  if (!lateHeld?.length) return;
  const keep = [];
  for (const h of lateHeld) {
    if (removed && removed.id !== h.id) { keep.push(h); continue; }
    if (await chrome.tabs.get(h.id).then(() => true, () => false)) { keep.push(h); continue; }
    if (removed && !removed.leave && !h.trim) continue;   // closed alone, and not while the project's pages were being closed one by one: on purpose
    if (!(await bringBack(h))) keep.push(h);
  }
  if (keep.length === lateHeld.length) return;
  if (keep.length) await chrome.storage.session.set({ lateHeld: keep });
  else await chrome.storage.session.remove('lateHeld');
}

// true when the page is back in its project (or its record), false when there is nowhere to put it yet (it waits)
async function bringBack(h) {
  const put = (list) => {
    const out = [...(list || [])];
    out.splice(Math.min(h.i, out.length), 0, h.e);
    return out;
  };
  const cfg = await getConfig();
  if (cfg.workspaces.some((w) => w.id === h.ws)) {
    const { backup } = await getBackup();
    const s = await sess();
    const { stash, mains } = await scan();
    const { sw, showing: all } = windowsOf(h.ws, s, stash, mains);
    // a window that is going away never takes the page: with no other window showing the project the page waits until that window
    // is gone (onWindowRemoved sweeps again), then it is saved in the project
    const showing = all.filter((w) => !isClosing(w.id));
    // (its removal event may not have run yet: the window is gone from the browser but still listed for the project)
    const dying = Object.entries(s.windowWs).some(([id, ws]) => ws === h.ws && (isClosing(Number(id)) || !mains.some((m) => m.id === Number(id))));
    if (dying && !showing.length && !sw) return false;
    if (h.key === 'stash' && (sw || showing.length)) {
      await keepLater(h.ws, [h.e]);
      // open it now, not when keepLater's timer fires; feedLater keeps its own guards (a switch under way, too many loading tabs),
      // and the timer is armed again when the page is still waiting afterwards
      await feedLater().catch((err) => console.warn('[workspaces] late page not opened yet', err));
      const { backup: now } = await getBackup();
      if (now[h.ws]?.later?.length) {
        clearTimeout(feedTimer);
        feedTimer = setTimeout(() => serial(feedLater), LOAD_TIMEOUT);
      }
    }
    else {
      const b = (backup[h.ws] ??= { stash: [], shown: [] });
      b[h.key] = put(b[h.key]);
      await chrome.storage.local.set({ backup });
    }
    scheduleSnapshot();
    return true;
  }
  // the project was closed again: its record takes the page, unless that record still lists it as held (Undo will place it)
  const { deleted } = await chrome.storage.local.get('deleted');
  const d = deleted?.find((x) => x.ws.id === h.ws);
  if (!d) return false;
  if (!(d.backup?.held?.[h.key] || []).some((x) => x.id === h.id)) {
    d.backup = { ...d.backup, [h.key]: put(d.backup?.[h.key]) };
    await chrome.storage.local.set({ deleted });
  }
  return true;
}

chrome.tabs.onRemoved.addListener((tabId, info) => {
  serial(() => settleLate({ id: tabId, leave: !!info.isWindowClosing }));
});

// Tabs of a window as saved entries: id (to tell later changes), entry, pinned, blank (a blank page is not saved)
const closePairs = (tabs, groups) => tabs.map((t) => ({ id: t.id, e: serTab(t, groups), p: !!t.pinned, b: isNewTab(t) }));

// The saved pages of a project's hidden window that is gone while the project is up in a window (marked off by snapshot, or not yet saved
// again since): they are in no tab.
async function hiddenGone(id, saved, stash, mains, s) {
  const showing = mains.filter((w) => s.windowWs[w.id] === id);
  if (!saved?.length || stash.get(id) || !showing.length) return [];
  const { stashWins } = await chrome.storage.local.get('stashWins');
  const was = Object.values(stashWins || {}).some((r) => r.ws === id);
  return missingIn(saved.filter((e) => e.off || was), showing.flatMap(movableTabsOf).map((t) => ({ url: urlOf(t) }))).map(({ off: _, ...e }) => e);
}

// Closes a project with the windows the product opened for it. The order is the whole point: everything is read while the windows are
// open, the record is saved (a failed save ends the close with nothing changed), the close is committed in storage.session, and
// only then does anything go away (finishClose, which a restarted service worker also runs). A window the user opened themselves and the
// last main window are never closed. A product window that holds a page dragged in from another workspace stays: only the project's
// own pages and pins leave it, after they are saved.
async function deleteTidy(id, cfg, idx, fallback) {
  const everyday = cfg.workspaces.find((x) => x.id !== id && megaIsDefaultName(x.name));
  const s = await sess();
  const { mains, stash: stash0 } = await scan();
  const groups = new Map((await chrome.tabGroups.query({})).map((g) => [g.id, g]));
  // Only a window the product created is ever closed. Any window showing the project that holds a page the user dragged in is trimmed:
  // only the project's pages leave it. A window of the user's with no such page swaps away below.
  const made = (w) => !!(s.ownWin[w.id] && s.madeWin[w.id]);
  // a page the user dragged in from another workspace: the mark lasts as long as it sits in that window (dragIn); tabOrigin is the fresh hint
  const originOf = (win, t) => s.tabOrigin[t.id] || (s.dragIn[t.id]?.win === win.id ? s.dragIn[t.id].from : null);
  const foreignOf = (win) => win.tabs.filter((t) => originOf(win, t) && originOf(win, t) !== id);
  const mine = mains.filter((w) => s.windowWs[w.id] === id && (made(w) || foreignOf(w).length));
  const closable = mine.filter((w) => !foreignOf(w).length);
  const mayClose = mains.some((w) => !closable.includes(w));
  const entries = [];
  for (const win of mine) {
    const foreign = foreignOf(win);
    if (foreign.length) {
      const from = foreign.map((t) => originOf(win, t)).find((o) => cfg.workspaces.some((x) => x.id === o));
      entries.push({ win: win.id, mode: 'trim', to: from || everyday?.id || fallback, tabs: closePairs(win.tabs.filter((t) => !foreign.includes(t) && (made(win) || !t.pinned)), groups) });   // pins of a window of the user's are the user's everyday pins
    } else if (mayClose) {
      entries.push({ win: win.id, mode: 'close', tabs: closePairs(win.tabs, groups) });
    }
  }
  const { backup } = await getBackup();
  const { failed, later, stash: hid } = backup[id] || {};
  const off = await hiddenGone(id, hid, stash0, mains, s);   // no window shows them, so the record takes them from the saved copy
  const job = { ws: cfg.workspaces[idx], index: idx, fallback, everyday: everyday?.id || null, entries, base: [], extras: { failed, later: off.length ? [...(later || []), ...off] : later }, stashWin: null, wasLast: cfg.lastWs === id };
  const ser = (tabs) => tabs.map((t) => serTab(t, groups));
  // A project with no window of any kind (no saved-tabs window, none the close reads) holds its pages only in backup: they go into the
  // record, or the close would save nothing and drop them. With a window the live pages are the truth: the backup may trail it by two
  // seconds and hold pages the user has closed since, so it is not added then (nothing is recorded twice).
  const fromBackup = (w) => {
    if (w || entries.length) return;
    const b = backup[id] || {};
    const stash = missingIn(b.stash || [], off);   // those are in extras.later
    job.base = [...stash, ...missingIn(b.shown || [], stash)].map(({ off: _, ...e }) => e);
    job.basePinned = [...(b.pinned || [])];
  };
  // Every write that needs room happens here, before the commit: the project's record and Undo's record in ONE set, so either both
  // are stored or neither. A failure ends the close with nothing closed (an unchanged Undo record is put back below).
  const save = async () => {
    const { backup: now } = await getBackup();
    now[id] = closeRecord(job);
    // the list is read at the moment of writing: a late page may have been saved into another record since the close began
    const { deleted: cur = [] } = await chrome.storage.local.get('deleted');
    await chrome.storage.local.set({ backup: now, deleted: [...cur.filter((d) => d.ws.id !== id), { ws: job.ws, index: job.index, backup: closeRecord(job, true), act: job.act }] });
  };
  const { deleted: prev } = await chrome.storage.local.get('deleted');
  job.prev = prev || null;
  job.act = nextAct(prev);
  // 1. nothing has changed yet: a failed save ends the close here
  const old = stash0.get(id);
  job.base = old ? ser(stashTabsOf(old)) : [];
  fromBackup(old);
  await save();
  try {
  // 2. windows of the user's that show the project swap away (the engine's door, as in a plain delete)
  const inEntries = new Set(entries.map((e) => e.win));
  for (const [winId, ws] of Object.entries(s.windowWs)) {
    if (ws !== id || inEntries.has(Number(winId))) continue;
    await switchTo(Number(winId), everyday?.id || fallback, { swap: true });
  }
  const w = (await scan()).stash.get(id);
  job.base = w ? ser(stashTabsOf(w)) : [];
  fromBackup(w);
  job.stashWin = w?.id ?? null;
  await save();
  // 3. commit: from here a restarted worker finishes the close (finishClose)
  await chrome.storage.session.set({ closeWins: [job] });
  } catch (err) {
    await rollbackClose(job).catch((e) => console.warn('[workspaces] Undo record not put back', e));
    throw err;
  }
  return finishClose();
}

// A close that did not happen: its entry leaves the list as it stands NOW (a late page may have been saved into another record meanwhile,
// so the list read before the close is never written back); a record of the same project that the close replaced goes back.
async function rollbackClose(job) {
  const { deleted: cur = [] } = await chrome.storage.local.get('deleted');
  const old = (job.prev || []).find((d) => d.ws.id === job.ws.id);
  const left = [...cur.filter((d) => d.ws.id !== job.ws.id), ...(old ? [old] : [])];
  if (left.length) await chrome.storage.local.set({ deleted: left });
  else await chrome.storage.local.remove('deleted');
}

// Finishes a committed close, also after a service worker restart: the saved-tabs window, the project's removal from the list, then
// each product window. Every step may run twice.
async function finishClose() {
  const { closeWins: jobs } = await chrome.storage.session.get('closeWins');
  if (!jobs?.length) return false;
  // Whatever goes wrong, the commit does not outlive this attempt: a close that failed never finishes later on its own, only a close
  // cut short by a worker death is finished at the next start (this call). A project that is still listed gets its old Undo record back.
  try {
    for (const job of jobs) await runClose(job);
  } catch (err) {
    await chrome.storage.session.remove('closeWins').catch(() => {});
    for (const job of jobs) {
      if ((await getConfig()).workspaces.some((w) => w.id === job.ws.id)) {
        await rollbackClose(job).catch(() => {});
      }
    }
    throw err;
  }
  await chrome.storage.session.remove('closeWins');
  await snapshot().catch((e) => console.warn('[workspaces] Sicherung nach dem Schließen', e));
  return true;
}

async function runClose(job) {
  const put = () => chrome.storage.session.set({ closeWins: [job] });
  const id = job.ws.id;
  // The saved-tabs window first: if it will not close, the project stays whole (a left-open stash window would come back as "recovered")
  if (job.stashWin != null && !job.stashDone) {
    try {
      await whenIdle(() => chrome.windows.remove(job.stashWin));
    } catch (err) {
      if (!GONE.test(err?.message || '')) {
        await chrome.storage.session.remove('closeWins');
        throw err;
      }
    }
    job.stashDone = true;
    await put();
  }
  const cfg = await getConfig();
  const at = cfg.workspaces.findIndex((w) => w.id === id);
  if (at >= 0) {
    const { deleted: have } = await chrome.storage.local.get('deleted');
    if (!have?.some((d) => d.ws.id === id)) await chrome.storage.local.set({ deleted: [...(have || []), { ws: job.ws, index: job.index, backup: closeRecord(job), act: job.act ?? nextAct(have) }] });
    cfg.workspaces.splice(at, 1);
    await saveWorkspaces(cfg.workspaces);
    // from here on the project is gone from the list: what follows must not end the close (a failed save only leaves a stale entry
    // that the next snapshot drops)
    if (cfg.lastWs === id) await chrome.storage.local.set({ lastWs: job.fallback }).catch((err) => console.warn('[workspaces] lastWs not saved', err));
  }
  const { backup } = await getBackup();
  if (backup[id]) {
    delete backup[id];
    await chrome.storage.local.set({ backup }).catch((err) => console.warn('[workspaces] backup entry not dropped', err));
  }
  // The window the user used before comes to the front first, so closing never leaves the user on a stranger
  const todo = job.entries.filter((e) => !e.done);
  if (todo.some((e) => e.mode === 'close')) {
    const s = await sess();
    const { mains } = await scan();
    const others = mains.filter((x) => !todo.some((e) => e.mode === 'close' && e.win === x.id));
    const { lastMain, prevMain } = await chrome.storage.session.get(['lastMain', 'prevMain']);
    const used = todo.some((e) => e.win === lastMain) ? prevMain : lastMain;
    const front = others.find((x) => x.id === used) || others.find((x) => x.state !== 'minimized' && !s.ownWin[x.id]) || others[0];
    if (front) await chrome.windows.update(front.id, { focused: true, ...(front.state === 'minimized' ? { state: 'normal' } : {}) }).catch(() => {});
  }
  for (const e of todo) {
    await closeOne(job, e);
    e.done = true;
    await put();
    const { deleted } = await chrome.storage.local.get('deleted');
    const d = deleted?.find((x) => x.ws.id === id);
    if (d) {
      d.backup = closeRecord(job);
      // the stored record already reads every page as held, safe as it is: a failed save here changes nothing that matters
      await chrome.storage.local.set({ deleted }).catch((err) => console.warn('[workspaces] final record not saved', err));
    }
  }
}

// One window of a committed close. Just before it goes, the window is read again: a page opened or navigated since the first read
// is saved too. A window that will not close (a "leave page" dialog, a refusal) stays as a window of the user's on the user's everyday tabs, and
// what is still open in it leaves the record, so a later Undo does not make those pages a second time.
// Chrome answers tabs.remove only once a "Leave page?" dialog is answered; waiting for it would hold every other action (switching, Undo)
// behind this one. After a few seconds the page counts as refused (read again below), and the answer may come later.
const within = (p, ms = 3000) => {
  p.catch(() => {});
  return Promise.race([p, new Promise((r) => setTimeout(r, ms))]);
};

async function closeOne(job, e) {
  const read = () => chrome.windows.get(e.win, { populate: true }).catch(() => null);
  // Reads the window again and saves what changed since the last read (a page opened, closed, moved away or navigated) into the
  // record. Gives the window, or null once it is gone.
  const refresh = async () => {
    const win = await read();
    if (!win) return { win: null, changed: false };
    const groups = new Map((await chrome.tabGroups.query({})).map((g) => [g.id, g]));
    const known = new Set(e.tabs.map((t) => t.id));
    const fresh = closePairs(win.tabs.filter((t) => e.mode === 'close' || known.has(t.id)), groups);
    const same = (a, b) => JSON.stringify(a.map((t) => [t.id, t.e.url, t.p])) === JSON.stringify(b.map((t) => [t.id, t.e.url, t.p]));
    if (same(fresh, e.tabs)) return { win, changed: false };
    // the page list changes only once the record is stored; when that fails nothing may be closed (a refusal: the window stays)
    const old = e.tabs;
    e.tabs = fresh;
    try {
      await chrome.storage.session.set({ closeWins: [job] });
      const { deleted } = await chrome.storage.local.get('deleted');
      const d = deleted?.find((x) => x.ws.id === job.ws.id);
      if (d) {
        d.backup = closeRecord(job, true);
        await chrome.storage.local.set({ deleted });
      }
    } catch (err) {
      e.tabs = old;
      throw Object.assign(err, { unsaved: true });
    }
    return { win, changed: true };
  };
  let unsaved = false;
  for (let round = 0; round < 3 && !unsaved; round++) {
    try {
      const r = await refresh();
      if (!r.win) return;
      if (!r.changed) break;
    } catch (err) {
      if (!err?.unsaved) throw err;
      unsaved = true;   // the record could not be saved: nothing is closed, the window stays as the user's
    }
  }
  const s = await sess();
  if (unsaved) {
    // nothing asked of the browser
  } else if (e.mode === 'close') {
    delete s.windowWs[e.win];
    delete s.ownWin[e.win];
    delete s.madeWin[e.win];
    await saveSess(s);
    // while Chrome refuses (a tab is being dragged), every try reads the window again first: a page opened in between is saved too
    await whenIdle(async () => {
      if (!(await refresh()).win) return;
      await chrome.windows.remove(e.win);
    }).catch((err) => console.warn('[workspaces] Fenster des Projekts nicht geschlossen:', e.win, err));
  } else {
    await whenIdle(async () => {
      const { win: cur } = await refresh();
      const ids = e.tabs.map((t) => t.id).filter((tid) => cur?.tabs.some((t) => t.id === tid));
      if (ids.length) await within(chrome.tabs.remove(ids));
    }).catch((err) => console.warn('[workspaces] Seiten des Projekts nicht geschlossen:', err));
  }
  // Chrome answers before the window is gone: give it a moment, and only a window or page still there after that counts as refused
  const mineIds = e.tabs.map((t) => t.id);
  const left = (w) => (w ? (e.mode === 'close' ? w.tabs : w.tabs.filter((t) => mineIds.includes(t.id))) : []);
  let after = await read();
  for (let i = 0; i < 12 && !unsaved && left(after).length; i++) {
    await new Promise((r) => setTimeout(r, 250));
    after = await read();
  }
  if (!after) return;
  const open = new Set(left(after).map((t) => t.id));
  e.kept = e.tabs.filter((t) => open.has(t.id)).map((t) => t.id);
  // The window stays: it belongs to the workspace its dragged-in page came from, or to the user's everyday tabs
  const now = await getConfig();
  const want = e.mode === 'trim' ? e.to : job.everyday || job.fallback;
  const to = now.workspaces.some((w) => w.id === want) ? want : (now.workspaces.find((w) => megaIsDefaultName(w.name)) || now.workspaces[0]).id;
  await savedToLater(to, e.win).catch((err) => console.warn('[workspaces] saved pages not moved to the waiting list', err)); // the window is assigned in every case
  if (job.wasLast) await chrome.storage.local.set({ lastWs: to }).catch((err) => console.warn('[workspaces] lastWs not saved', err));
  const s2 = await sess();
  s2.windowWs[e.win] = to;
  if (megaIsDefaultName(now.workspaces.find((w) => w.id === to)?.name)) { delete s2.ownWin[e.win]; delete s2.madeWin[e.win]; }
  await saveSess(s2);
  await updateIcons(e.win).catch(() => {});
}
