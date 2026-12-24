// Hintergrundlogik: Abgleich von Fenstern und Workspaces, etwa nach einem Neustart

// Ordnet neue Hauptfenster einem Workspace zu. entries sind die beim letzten Mal
// gesicherten Fenster (ID, Workspace und URLs) und in dieser Sitzung geschlossene Fenster
// (closed: true); jeder Eintrag wird höchstens einmal vergeben.
// Fenster, die nur geraten zugeordnet wurden (Schritt 4), landen in guessed.
// weak: matched to a saved window although most pages of one side are not in the other.
function assignWindows(wins, s, cfg, entries, guessed = new Set(), owned = new Set(), made = new Set(), known = [], weak = new Set()) {
  const ids = cfg.workspaces.map((w) => w.id);
  const result = new Map();
  const rest = [];
  // 1. Tab wurde aus einem anderen Fenster herausgezogen
  for (const win of wins) {
    const o = win.tabs.map((t) => s.tabOrigin[t.id]).find((x) => x && ids.includes(x));
    if (o) result.set(win.id, o);
    else rest.push(win);
  }
  // 2. Nach Neuladen der Erweiterung: über die gesicherte Fenster-ID. Sie gilt nur
  //    innerhalb einer Browsersitzung, onStartup entfernt sie deshalb.
  const used = new Set();
  for (const win of rest) {
    const i = entries.findIndex((e, j) => e.id === win.id && !used.has(j) && ids.includes(e.ws));
    if (i < 0) continue;
    result.set(win.id, entries[i].ws);
    if (entries[i].own) owned.add(win.id);
    if (entries[i].own && entries[i].made) made.add(win.id);
    used.add(i);
  }
  // 3. Beim Browserstart oder mit Strg+Shift+T wiederhergestellte Fenster: über die URLs.
  //    Seiten, die in mehreren Einträgen vorkommen (z. B. ChatGPT in jedem Workspace),
  //    zählen entsprechend weniger. Vergeben wird nach dem besten Paar über alle
  //    Fenster, nicht der Reihe nach, damit ein Fenster nicht einem anderen den
  //    passenderen Eintrag wegnimmt.
  const valid = entries.map((e, i) => ({ ...e, i })).filter((e) => ids.includes(e.ws) && !used.has(e.i));
  const df = new Map();
  for (const e of valid) for (const u of new Set(e.urls)) df.set(u, (df.get(u) || 0) + 1);
  const urlsOf = (win) =>
    movableTabsOf(win)
      .filter((t) => !isNewTab(t))
      .map(shownUrl)
      .filter(Boolean);
  const pairs = [];
  // known: windows that already have a workspace. They are never assigned here, but a window that fits an entry as well as a new one
  // is a rival of it, however long ago it was assigned.
  const rivals = new Set(known.map((w) => w.id));
  for (const win of [...rest, ...known]) {
    if (result.has(win.id)) continue;
    const urls = urlsOf(win);
    for (const e of valid) {
      const left = new Map();
      for (const u of e.urls) left.set(u, (left.get(u) || 0) + 1);
      let score = 0;
      let hits = 0;
      for (const u of urls) {
        if (left.get(u) > 0) {
          left.set(u, left.get(u) - 1);
          score += 1 / df.get(u);
          hits++;
        }
      }
      // Ein geschlossenes Fenster gilt erst, wenn die meisten Tabs beider Seiten passen,
      // damit z. B. ein in einem neuen Fenster geöffneter Link nicht in dessen Workspace landet.
      if (e.closed && hits * 2 <= Math.max(urls.length, e.urls.length)) continue;
      // short: saved pages are missing and blank tabs that were not saved make up the number, as in a window that was still being built
      const blanks = e.urls.filter((u) => NEWTAB_RE.test(u)).length;
      const short = hits < e.urls.length - blanks && movableTabsOf(win).filter(isNewTab).length > blanks;
      if (score > 0) pairs.push({ win: win.id, rival: rivals.has(win.id), e, score, short, mostly: hits * 2 > Math.max(urls.length, e.urls.length), diff: Math.abs(e.urls.length - urls.length) });
    }
  }
  pairs.sort((a, b) => b.score - a.score || a.diff - b.diff);
  // the product-opened mark (own) and the product-created fact (made) go back only on a match the saved record forces. A match
  // is in doubt when another window or entry fits it equally well (identical URL sets): which window is whose is then a guess, and
  // a guess never marks a window of the user's as the product's. That holds when a stronger match has taken the rival too: if the product
  // window did not come back and the user opened one with the same pages, the URLs are the same as for a restored one and nothing else
  // tells them apart. A product window that misses its marks only stays open when its project closes; a window of the user's with marks
  // could be hidden or closed. Most of the pages must also match, so a new window of the user's that shares a page or two never takes a mark.
  // The scores are sums of 1/df in tab order, so equal sets in another order differ by rounding: scores within 1e-9 tie.
  for (const p of pairs) {
    if (p.rival || result.has(p.win) || used.has(p.e.i)) continue;
    const tie = pairs.some((q) => q !== p && Math.abs(q.score - p.score) < 1e-9 && (q.win === p.win || q.e.i === p.e.i));
    result.set(p.win, p.e.ws);
    if (!p.mostly || p.short) weak.add(p.win);
    if (p.e.own && !tie && p.mostly) owned.add(p.win);
    if (p.e.own && p.e.made && !tie && p.mostly) made.add(p.win);
    used.add(p.e.i);
  }
  for (const i of [...used].sort((a, b) => b - a)) entries.splice(i, 1);
  // 4. Neues Fenster (Strg+N): Workspace des zuletzt benutzten Fensters
  for (const win of rest) {
    if (result.has(win.id)) continue;
    result.set(win.id, cfg.lastWs);
    guessed.add(win.id);
  }
  return result;
}

let resumeTries = 0;

async function reconcile() {
  let changed = false;
  try {
    changed = await resumeSwitch();
    resumeTries = 0;
  } catch (err) {
    console.warn('[workspaces] Wechsel noch nicht abschließbar:', err);
    if (++resumeTries < 20) scheduleReconcile();
    return; // Zuordnung stimmt noch nicht, z. B. würde repairFromBackup sonst Tabs doppelt anlegen
  }
  const cfg = await getConfig();
  const s = await sess();
  let { stash, mains, dups, shells } = await scan();

  // Nach Browserstart oder Neuladen der Erweiterung ist storage.session leer: dann die
  // gesicherten Fenster-Einträge für 20 s zur Zuordnung wiederhergestellter Fenster nutzen.
  let { entries, entriesUntil } = await chrome.storage.session.get(['entries', 'entriesUntil']);
  if (entriesUntil === undefined) {
    entries = (await chrome.storage.local.get('backupWindows')).backupWindows || [];
    entriesUntil = Date.now() + 20000;
  }
  // Solange läuft auch die Reparatur verlorener Tabs. Sie hängt nicht nur am ersten
  // Abgleich, weil der Service Worker vor der Sitzungswiederherstellung laufen kann.
  const starting = Date.now() <= entriesUntil;

  // Beim Start ohne Sitzungswiederherstellung legt Chromium die angehefteten Tabs aller
  // Fenster zusammen in ein neues Fenster, auch die Ablage-Seiten. Ein Fenster mit mehreren
  // Ablage-Seiten oder mit angehefteten Tabs ist deshalb keine Ablage, die übrigen Tabs der
  // Ablagen fehlen darin. Ohne die Ablage-Seiten ist es das Startfenster; die Workspaces
  // kommen aus der Sicherung. War ein Tab in mehreren Hauptfenstern angeheftet, steht er
  // darin mehrfach: Er bleibt so oft, wie ihn die Sicherung kennt, mindestens einmal.
  if (starting) {
    let merged = false;
    for (const w of [...stash.values(), ...shells.values(), ...dups]) {
      const marks = w.tabs.filter(isStashTab);
      const pins = w.tabs.filter((t) => t.pinned && !isStashTab(t));
      if (marks.length < 2 && !pins.length) continue;
      const keep = new Map();
      for (const e of (await getBackup()).backupPinned) keep.set(e.url, (keep.get(e.url) || 0) + 1);
      const seen = new Map();
      const extra = pins.filter((t) => {
        if (onItsWay(t)) return false; // the user's page is not there yet: neither a copy nor the one that makes another a copy
        const n = (seen.get(urlOf(t)) || 0) + 1;
        seen.set(urlOf(t), n);
        return n > Math.max(keep.get(urlOf(t)) || 0, 1);
      });
      await moving(async () => {
        if (marks.length === w.tabs.length) await chrome.tabs.create({ windowId: w.id });
        await chrome.tabs.remove([...marks, ...extra].map((t) => t.id));
      });
      merged = true;
    }
    if (merged) {
      ({ stash, mains, dups, shells } = await scan());
      changed = true;
    }
  }

  // Ablage-Fenster, deren Ablage-Seite fehlt (z. B. weil die Erweiterung neu geladen
  // wurde und Chromium dabei ihre Seiten schließt), wieder zu Ablagen machen.
  const { stashWins } = await chrome.storage.local.get('stashWins');
  if (stashWins) {
    let repaired = false;
    for (const w of mains) {
      const rec = stashWins[w.id];
      if (!rec || s.windowWs[w.id] || !cfg.workspaces.some((x) => x.id === rec.ws)) continue;
      // War die Ablage leer, hat Chromium statt ihrer Ablage-Seite eine neue Tab-Seite
      // geladen, damit das Fenster offen bleibt. Diese gehört nicht in den Workspace.
      const ids = new Set(rec.tabs);
      const blank = !ids.size && w.tabs.length && w.tabs.every(isNewTab);
      if (!blank && !w.tabs.some((t) => ids.has(t.id))) continue;
      const mark = await chrome.tabs.create({ windowId: w.id, url: `${STASH_PAGE}#${rec.ws}`, index: 0, pinned: true, active: true });
      repaired = true;
      // The user typed an address in it meanwhile: it is a window of the user's, not the saved-tabs window
      if (blank && (await closeBlank(w.tabs.map((t) => t.id))).length) await chrome.tabs.remove(mark.id).catch(() => {});
    }
    if (repaired) {
      ({ stash, mains, dups, shells } = await scan());
      changed = true;
    }
  }

  // Doppelte Ablagen zusammenführen
  for (const d of dups) {
    const target = stash.get(stashWsOf(d)) || shells.get(stashWsOf(d));
    await moveOrdered(stashTabsOf(d), target.id);
    await chrome.windows.remove(d.id).catch(() => {});
    changed = true;
  }

  // Ablagen, deren Workspace fehlt, als Workspace zurückholen
  for (const wsId of stash.keys()) {
    if (!cfg.workspaces.some((w) => w.id === wsId)) {
      cfg.workspaces.push({ id: wsId, name: tr('recoveredWorkspace'), color: '#64748b', emoji: '' });
      await saveWorkspaces(cfg.workspaces);
    }
  }

  // Ablage-Fenster: minimiert, Ablage-Tab angeheftet und aktiv (wichtig für den Titel).
  // Ohne Hauptfenster kann Chromium einen beim Start übergebenen Link in eine
  // wiederhergestellte Ablage gelegt haben – diesen merken und gleich sichtbar machen.
  // Eine neue Tab-Seite dort stammt von der Starteinstellung „Neuer-Tab-Seite“ und wird
  // geschlossen, sonst sammelt sich bei jedem Start eine weitere im Workspace an.
  const foreign = [];
  for (const [id, w] of [...stash, ...shells]) {
    const st = w.tabs.find(isStashTab);
    // Nach einer gescheiterten Sicherung beim Schließen sichtbar gemacht (onWindowRemoved)
    if (urlOf(st).includes(`?${SHOWN}#`)) await chrome.tabs.update(st.id, { url: `${STASH_PAGE}#${id}` });
    const act = w.tabs.find((t) => t.active);
    if (!mains.length && act && !isStashTab(act)) foreign.push(act);
    if (!st.pinned) await chrome.tabs.update(st.id, { pinned: true });
    if (!st.active) await chrome.tabs.update(st.id, { active: true });
    if (w.state !== 'minimized') await chrome.windows.update(w.id, { state: 'minimized' }).catch(() => {});
  }

  const { backup, backupPinned } = await getBackup();

  // Kein Hauptfenster, aber Ablagen (z. B. nach Schließen per X und Neustart):
  // Hauptfenster neu aufbauen.
  if (!mains.length && stash.size) {
    await moving(async () => {
      const target = cfg.lastWs;
      const win = await chrome.windows.create({ focused: true });
      const blank = win.tabs[0].id;
      s.windowWs[win.id] = target;
      await saveSess(s);
      const p = await recreate(backupPinned, win.id, true);
      const r = await recreate(backup[target]?.shown || [], win.id);
      await keepFailed(target, [...asPinned(p.failed), ...r.failed]);
      await keepLater(target, r.later, 'shown');
      let ids = r.ids;
      const st = stash.get(target);
      if (st) ids = ids.concat(await moveOrdered(stashTabsOf(st), win.id));
      const links = foreign.filter((t) => !isNewTab(t));
      if (links.length) ids = (await moveOrdered(links, win.id)).concat(ids);
      if (ids.length) await replaceBlank(blank, ids[0]);
      const late = await closeBlank(foreign.filter(isNewTab).map((t) => t.id)); // one the user typed an address in meanwhile comes along, like a link
      if (late.length) await moveOrdered(foreign.filter((t) => late.includes(t.id)), win.id);
    });
    ({ stash, mains } = await scan());
    changed = true;
  }

  // Zuordnungen verschwundener Fenster entfernen, neue Fenster zuordnen
  for (const id of Object.keys(s.windowWs)) {
    if (!mains.some((w) => String(w.id) === id)) delete s.windowWs[id];
  }
  for (const id of Object.keys(s.prevWs)) {
    if (!mains.some((w) => String(w.id) === id)) delete s.prevWs[id];
  }
  for (const id of Object.keys(s.ownWin)) {
    if (!mains.some((w) => String(w.id) === id)) delete s.ownWin[id];
  }
  for (const id of Object.keys(s.madeWin)) {
    if (!s.ownWin[id]) delete s.madeWin[id];
  }
  // A mark of a dragged-in page ends with the page, or when it no longer sits in that window (a mark still waiting for the page's
  // arrival, win: null, is left alone)
  for (const [id, d] of Object.entries(s.dragIn)) {
    if (d.win !== null && !mains.some((w) => w.id === d.win && w.tabs.some((t) => String(t.id) === id))) delete s.dragIn[id];
  }
  if (!starting) entries = [];
  const fresh = mains.filter((w) => !s.windowWs[w.id]);
  const guessed = new Set();
  const weak = new Set();
  const { startChecked: up } = await chrome.storage.session.get('startChecked');
  let { closed = [] } = await chrome.storage.session.get('closed');
  if (fresh.length) {
    const pool = [...entries, ...closed];
    // a mega tab closed by its window is known by its saved pages too, also after a restart, when the list above is gone. Only a
    // window that holds all of them, and at least two: a start page alone, or a few of the pages, is no sign of it.
    const { xClosed } = await chrome.storage.local.get('xClosed');
    let { backup } = xClosed ? await getBackup() : {};
    const kept = (ws) => savedOf(backup[ws]).filter((e) => !isNewTab(e));
    const pagesOf = (w) => w.tabs.map((t) => ({ url: urlOf(t) }));
    for (const ws of Object.keys(xClosed || {})) {
      if (pool.some((e) => e.ws === ws) || kept(ws).length < 2 || !fresh.some((w) => !missingIn(kept(ws), pagesOf(w)).length)) continue;
      pool.push({ ws, urls: kept(ws).map((e) => e.url), closed: true, mark: true });
    }
    const owned = new Set();
    const made = new Set();
    const known = mains.filter((w) => s.windowWs[w.id]);
    for (const [id, ws] of assignWindows(fresh, s, cfg, pool, guessed, owned, made, known, weak)) {
      // a new window that is given a project by guess holds none of its saved pages
      if (up && guessed.has(id)) await savedToLater(ws, id);
      s.windowWs[id] = ws;
    }
    if (xClosed) ({ backup } = await getBackup());   // read again: savedToLater wrote to it, and an old copy written below would undo that
    for (const id of owned) if (s.windowWs[id]) s.ownWin[id] = true;
    for (const id of made) if (s.ownWin[id]) s.madeWin[id] = true;   // a restored window keeps the mark its saved entry had; none means the user's
    // A window that comes up as such a mega tab without all its saved pages gets the rest as waiting ones: the next save writes the mega
    // tab down as its window is, and what is not there would be forgotten. At a start with a new window restoreStart opens them.
    let more = false;
    for (const ws of Object.keys(xClosed || {})) {
      const own = fresh.filter((w) => s.windowWs[w.id] === ws);
      if (!own.length || (starting && own.every((w) => guessed.has(w.id)))) continue;
      const rest = missingIn(kept(ws), own.flatMap(pagesOf));
      if (!rest.length) continue;
      backup[ws] = { ...backup[ws], stash: [], shown: kept(ws).filter((e) => !rest.includes(e)), later: rest };
      more = true;
    }
    if (more) {
      try { await chrome.storage.local.set({ backup }); } catch (err) { for (const ws of Object.keys(xClosed)) if (fresh.some((w) => s.windowWs[w.id] === ws)) await owePages(ws, err); }
    }
    entries = pool.filter((e) => !e.closed);
    closed = pool.filter((e) => e.closed && !e.mark);
    changed = true;
  }
  // Ein neues Fenster (Strg+N) hat den Fokus bekommen, bevor es zugeordnet war
  const focused = fresh.find((w) => w.focused);
  await chrome.storage.session.set({ entries, entriesUntil, closed, ...(focused ? { lastMain: focused.id } : {}) });

  // Start ohne wiederhergestellte Fenster (Starteinstellung „Neuer-Tab-Seite“): Chromium
  // öffnet nur ein neues Fenster, höchstens mit den angehefteten Tabs. Den zuletzt aktiven
  // Workspace darin aus der Sicherung aufbauen, bevor ein Snapshot die Sicherung durch die
  // neue Tab-Seite ersetzt. Die anderen Workspaces kommen beim Wechseln aus der Sicherung.
  // Nur beim ersten Abgleich mit Fenstern, nachdem storage.session leer war. Den Haken
  // setzt restoreStart erst, wenn der Aufbau abgeschlossen ist (#185).
  const { startChecked } = await chrome.storage.session.get('startChecked');
  if (!startChecked && mains.length) {
    // A weak match is Chrome's start pages or a clicked link, not a window that came back: its saved pages and pins are opened too
    if (!stash.size && !shells.size && mains.every((w) => guessed.has(w.id) || weak.has(w.id)) && (await restoreStart(mains, s.windowWs[mains[0].id]))) {
      ({ stash, mains } = await scan());
      changed = true;
    } else await chrome.storage.session.set({ startChecked: true });
  }
  // Hat Chromium die Sitzung nachträglich wiederhergestellt, enthält die Sicherung womöglich
  // schon die doppelten Tabs. repairFromBackup würde die geschlossenen Kopien dann als
  // verloren ergänzen; der Snapshot am Ende bringt sie auf den Stand.
  if (await dropStartCopies(s, stash)) changed = true;
  else {
    // First, by window: repairFromBackup counts tabs per project, so it misses a page when a blank tab or a second copy of another makes up the number
    if (starting && (await moving(() => reopenOwnPages(s)))) {
      ({ stash, mains } = await scan());
      changed = true;
    }
    if (starting && (await moving(() => repairFromBackup(cfg, s, stash, mains)))) changed = true;
  }
  s.tabOrigin = {};
  await saveSess(s);

  // Symbole der Tabs setzen onCreated und onAttached; neu sind sie nur bei Änderungen
  if (changed) await updateAllIcons();
  await checkSession();
  if (changed) await snapshot();
  await feedLater();
  await syncMute();
}

// A reload of the extension makes Chrome close every page of it (Board, room, note). Each one comes back once per reload: an unpinned
// one in its own window and place (backupWindows), a pinned one pinned. Only our own pages: web tabs outlive a reload. Not at a browser
// start, where Chrome restores its own tabs: there onStartup has taken the window ids out of backupWindows, after a reload they still fit.
// The backup does not say which window held a pin (and counts a page pinned in two windows once). It goes into a window of the user's, never
// into one the product opened while the user has another, since Close and My tabs close or hide those; the focused one first.
// Chrome keeps a window whose last tab was such a page open with a blank tab in its place; that one goes when a page is back. A window
// saved with a blank tab of its own keeps it.
async function reopenOwnPages(s) {
  if ((await chrome.storage.session.get('ownPagesBack')).ownPagesBack) return false;
  const { mains } = await scan();
  if (!mains.length) return false;
  const { backupWindows = [] } = await chrome.storage.local.get('backupWindows');
  const saved = new Map(backupWindows.filter((e) => e.id !== undefined).map((e) => [e.id, e]));
  const wins = mains.filter((w) => saved.has(w.id));
  const { backup, backupPinned } = await getBackup();
  const isOwn = (u) => (u || '').startsWith(chrome.runtime.getURL('')) && !u.startsWith(STASH_PAGE);
  // What is open already (the user was quicker, or a worker that ended part-way made it) counts once for one saved page
  const open = new Map();
  for (const t of mains.flatMap((w) => w.tabs)) open.set(urlOf(t), (open.get(urlOf(t)) || 0) + 1);
  const isOpen = (u) => open.get(u) > 0 && !!open.set(u, open.get(u) - 1);
  const standIn = (w) => {
    const [t] = w.tabs;
    const list = t.pinned ? backupPinned.map((e) => e.url) : saved.get(w.id).urls;
    return w.tabs.length === 1 && isNewTab(t) && !list.some((u) => isNewTab({ url: u }));
  };
  const blanks = new Map(wins.filter(standIn).map((w) => [w.id, w.tabs[0]]));
  // Looked at again right before it goes: a tab where the user has gone to a site meanwhile (also one still pending, isNewTab) is the user's
  const dropBlank = async (id) => {
    const t = blanks.has(id) && (await chrome.tabs.get(blanks.get(id).id).catch(() => null));
    blanks.delete(id);
    if (t && t.windowId === id && isNewTab(t)) await chrome.tabs.remove(t.id).catch(() => {});
  };
  let changed = false;

  const his = wins.filter((w) => !s.ownWin[w.id]);
  const rest = his.length ? his : wins;
  const target = rest.find((w) => w.focused) || rest[0];
  for (const e of wins.length ? backupPinned : []) {
    if (!isOwn(e.url) || isOpen(e.url)) continue;
    const w = wins.find((x) => blanks.get(x.id)?.pinned) || target; // a pinned blank tab was a pinned page's place
    const { ids, failed } = await recreate([e], w.id, true);
    await keepFailed(s.windowWs[w.id], asPinned(failed));
    if (ids.length) await dropBlank(w.id);
    changed = true;
  }

  const used = new Set(); // two copies of a page are two entries, each with its own group
  const regrouped = new Map(); // saved group id → the group made for it here
  for (const w of wins) {
    const ws = s.windowWs[w.id];
    const entries = backup[ws]?.shown || [];
    for (const [i, u] of saved.get(w.id).urls.entries()) {
      if (!isOwn(u) || isOpen(u)) continue;
      const e = entries.find((x) => x.url === u && !used.has(x)) || { url: u, title: '' };
      used.add(e);
      const failed = [];
      const now = await chrome.tabs.query({ windowId: w.id });
      const t = await openEntry(e, { windowId: w.id, index: Math.min(now.filter((x) => x.pinned).length + i, now.length) }, entries, failed);
      await keepFailed(ws, failed);
      changed = true;
      if (!t) continue;
      await dropBlank(w.id);
      if (e.g) await regroup(t, e, regrouped).catch((err) => console.warn('[megatabs] page not put back in its group', err));
    }
  }
  // Only now: a worker that ends part-way starts over and finds what is already open
  await chrome.storage.session.set({ ownPagesBack: true });
  return changed;
}

// Into the very group it was in: group ids outlive a reload of the extension. A group that held only our pages is gone; the first of
// them makes it again and the others join (made). Title and colour say nothing: two groups may look the same.
async function regroup(t, e, made) {
  const id = made.get(e.g) ?? Number(e.g);
  const g = (await chrome.tabGroups.query({})).find((x) => x.id === id);
  if (g && g.windowId !== t.windowId) return; // the copy of this page in another window was in it, not this one
  made.set(e.g, await groupEntry([t.id], t.windowId, e, g?.id ?? null));
}

// Legt die gesicherten Tabs von wsId und die angehefteten Tabs im ersten Fenster an,
// soweit sie nicht schon offen sind (z. B. von Chromium wiederhergestellte angeheftete
// Tabs). Ein beim Start übergebener Link bleibt aktiv; eine einzelne neue Tab-Seite wird
// ersetzt. Der Plan steht bis zum Abschluss in storage.session ('pendingStart'): Bis dahin
// sichert snapshot() nichts, und endet der Service Worker mittendrin, setzt resumeStart den
// Aufbau fort, statt dass der nächste Snapshot die Sicherung durch den Teilstand ersetzt (#185).
async function restoreStart(wins, wsId) {
  const win = wins[0];
  await requeueFailed(wsId);
  const { backup, backupPinned } = await getBackup();
  const open = (pinned) => wins.flatMap((w) => w.tabs.filter((t) => !!t.pinned === pinned).map((t) => ({ url: urlOf(t) })));
  const saved = savedOf(backup[wsId]);
  const pinned = missingIn(backupPinned.filter((e) => e.url), open(true));
  const tabs = missingIn(saved.filter((e) => e.url), open(false));
  if (!pinned.length && !tabs.length) return false;
  const own = movableTabsOf(win);
  const blank = own.length === 1 && isNewTab(own[0]) && !saved.some((e) => e.url === urlOf(own[0])) ? own[0].id : null;
  const plan = {
    ws: wsId,
    windowId: win.id,
    known: win.tabs.map((t) => t.id),
    blank,
    pinned,
    tabs,
    // Für dropStartCopies: was vor dem Ende offen war (gezeigt oder in der Ablage)
    wasOpen: [...(backup[wsId]?.shown || []), ...(backup[wsId]?.stash || [])].map((e) => e.url),
    // Was danach in failed steht, hat ein abgebrochener Aufbau schon aufbewahrt
    failedBefore: backup[wsId]?.failed?.length || 0,
  };
  await chrome.storage.session.set({ pendingStart: plan });
  try {
    await buildStart(plan);
  } catch (err) {
    scheduleReconcile(); // setzt den Aufbau fort, bis dahin keine Snapshots
    throw err;
  }
  console.info('[workspaces] Workspace nach dem Start aus der Sicherung aufgebaut');
  return true;
}

// Merkt im Plan von restoreStart, dass Eintrag i (e) nicht angelegt werden konnte (wie noteFailed)
const noteStartFailed = (key) => async (i, e) => {
  const { pendingStart: p } = await chrome.storage.session.get('pendingStart');
  if (p) await chrome.storage.session.set({ pendingStart: { ...p, [key]: [...(p[key] || []), { i, url: e.url }] } });
};

// Führt den Plan von restoreStart aus. havePinned/haveTabs: die von einem abgebrochenen
// Aufbau schon angelegten Tabs, gonePinned/goneTabs: die Indizes der dabei gescheiterten.
async function buildStart(plan, havePinned = [], haveTabs = [], gonePinned = [], goneTabs = []) {
  const { ws: wsId, windowId } = plan;
  await moving(async () => {
    const p = await recreate(plan.pinned, windowId, true, false, havePinned, gonePinned, noteStartFailed('failedPinned'));
    const r = await recreate(plan.tabs, windowId, false, false, haveTabs, goneTabs, noteStartFailed('failed'));
    // Hat ein abgebrochener Aufbau keepFailed schon ausgeführt, nur neu gescheiterte
    // aufbewahren. keepLater mit 'saved' darf sich wiederholen: Es findet die Einträge zuerst in later.
    const kept = (await getBackup()).backup[wsId]?.failed?.slice(plan.failedBefore) || [];
    await keepFailed(wsId, missingIn([...asPinned(p.failed), ...r.failed], kept));
    await keepLater(wsId, r.later, 'saved');
    // Der Rest ist ohne Folgen für die Sicherung
    await chrome.storage.session.remove('pendingStart');
    await chrome.storage.session.set({ startChecked: true });
    const ids = r.ids;
    if (plan.blank && ids.length) await replaceBlank(plan.blank, ids[0]);
    // Für dropStartCopies: die angelegten Kopien und alle Tabs, die es jetzt schon gibt.
    // Kopien sind nur Tabs aus Einträgen, die vor dem Ende offen waren; die aus vorher schon
    // zurückgestellten (keepLater) kennt Chromium nicht und kommen wie die später
    // nachgelegten nach startFed.
    const all = await chrome.tabs.query({});
    const entry = (t) => ({ id: t.id, url: urlOf(t) });
    const known = new Map();
    for (const u of plan.wasOpen) known.set(u, (known.get(u) || 0) + 1);
    const wasOpen = (t) => known.get(urlOf(t)) > 0 && known.set(urlOf(t), known.get(urlOf(t)) - 1);
    const made = all.filter((t) => ids.includes(t.id));
    const copies = [...all.filter((t) => p.ids.includes(t.id)), ...made.filter(wasOpen)];
    await chrome.storage.session.set({
      startCopies: copies.map(entry),
      startFed: made.filter((t) => !copies.includes(t)).map(entry),
      startSeen: all.map((t) => t.id),
      startCopiesUntil: Date.now() + 60000,
      startWs: wsId,
    });
  });
}

// Setzt einen unterbrochenen restoreStart fort (über resumeSwitch vor jeder Aktion und
// jedem Abgleich): Tabs, die seither im Fenster dazugekommen sind und der Reihe nach zu den
// geplanten Einträgen passen, sind schon angelegt. Gescheiterte Einträge bekommen keinen.
async function resumeStart() {
  const { pendingStart: plan } = await chrome.storage.session.get('pendingStart');
  if (!plan) return false;
  const win = (await scan()).mains.find((w) => w.id === plan.windowId);
  if (!win) {
    await chrome.storage.session.remove('pendingStart');
    return false;
  }
  // Der abgebrochene Abgleich hat die Zuordnung des Fensters womöglich nicht mehr gespeichert
  const s = await sess();
  if (!s.windowWs[win.id]) {
    s.windowWs[win.id] = plan.ws;
    await saveSess(s);
  }
  const added = win.tabs.filter((t) => !plan.known.includes(t.id) && !isStashTab(t));
  const match = (list, tabs, gone) => {
    const have = [];
    let i = 0;
    for (const t of tabs) {
      while (gone.includes(i)) i++;
      if (urlOf(t) !== list[i]?.url) break;
      have.push(t);
      i++;
    }
    return have;
  };
  const gonePinned = (plan.failedPinned || []).map((x) => x.i);
  const goneTabs = (plan.failed || []).map((x) => x.i);
  const havePinned = match(plan.pinned, added.filter((t) => t.pinned), gonePinned);
  const haveTabs = match(plan.tabs, added.filter((t) => !t.pinned), goneTabs);
  console.info('[workspaces] setze unterbrochenen Aufbau nach dem Start fort:', plan.ws, havePinned.length, haveTabs.length);
  await buildStart(plan, havePinned, haveTabs, gonePinned, goneTabs);
  return true;
}

// Nach einem Absturz startet Chromium mit neuer Tab-Seite und bietet „Wiederherstellen“
// an. restoreStart hat den Workspace dann schon aus der Sicherung aufgebaut; ein Klick
// darauf holt dieselben Tabs noch einmal (die des ersten Fensters hängt Chromium an das
// vorhandene Fenster an). Sind alle noch unveränderten Kopien danach im selben Workspace
// ein weiteres Mal offen, werden die Kopien geschlossen; Chromiums Tabs behalten ihren
// Verlauf. Landen sie in einem anderen Workspace (vorher gewechselt), bleiben die Kopien.
// Das gilt nur in der ersten Minute nach dem Start: Später öffnet eher man selbst eine
// der Seiten noch einmal, und die Kopie samt Eingaben darin bleibt. Auch in der ersten
// Minute zählen nur Tabs, die wie Chromiums Wiederherstellung gemeinsam erscheinen: in
// einem Schwung (START_BURST) mindestens so viele wie die Kopien, mindestens zwei. Öffnet
// man eine der Seiten selbst neu, bleiben beide.
// Wurde der Workspace schubweise aufgebaut (startWs), kennt Chromium womöglich nur einen
// Teil der Tabs: Was es über die Kopien hinaus zurückbringt, schließt die seither
// nachgelegten Tabs (startFed) und wird nicht mehr nachgelegt; der Rest kommt weiter.
const START_BURST = 5000;
async function dropStartCopies(s, stash) {
  const keys = ['startCopies', 'startSeen', 'startCopiesUntil', 'startNew', 'startWs', 'startFed'];
  const { startCopies, startSeen, startCopiesUntil, startNew = {}, startWs, startFed = [] } = await chrome.storage.session.get(keys);
  if (!startCopies || !(Date.now() <= startCopiesUntil)) {
    ownTabs.clear();
    if (startCopies) await chrome.storage.session.remove(keys);
    return false;
  }
  const tabs = await chrome.tabs.query({});
  const wsOf = (t) => s.windowWs[t.windowId] || [...stash].find(([, w]) => w.id === t.windowId)?.[0];
  const key = (t) => `${wsOf(t)} ${urlOf(t)}`;
  // A blank tab on its way to a page is no copy, and no proof that Chromium brought the page back: the user may stop the load
  const live = startCopies.filter((c) => tabs.some((t) => t.id === c.id && urlOf(t) === c.url && !onItsWay(t)));
  // Selbst angelegte Tabs gelten wie die beim Aufbau vorhandenen als gesehen
  const own = [...ownTabs];
  ownTabs.clear();
  const seen = new Set([...startSeen, ...own]);
  // Wann jeder neue Tab zuerst auftauchte; der letzte Schwung zählt als Wiederherstellung
  const now = Date.now();
  const added = tabs.filter((t) => !seen.has(t.id));
  const when = Object.fromEntries(added.map((t) => [t.id, startNew[t.id] ?? now]));
  await chrome.storage.session.set({ startNew: when, ...(own.length ? { startSeen: [...seen] } : {}) });
  const last = Math.max(0, ...Object.values(when));
  const burst = added.filter((t) => when[t.id] >= last - START_BURST && !onItsWay(t));
  const have = burst.map((t) => ({ url: key(t) }));
  const want = live.map((c) => ({ url: key(tabs.find((t) => t.id === c.id)) }));
  // noch nicht (alle) wiederhergestellt, oder nur einzeln selbst geöffnet
  if (live.length && (missingIn(want, have).length || burst.length < Math.max(live.length, 2))) return false;
  await chrome.storage.session.remove(keys);
  if (!live.length) return false;
  // Von Chromium zurückgebracht, aber keine der Kopien (je Workspace und Adresse gezählt)
  const extra = new Map();
  for (const e of missingIn(have, want)) extra.set(e.url, (extra.get(e.url) || 0) + 1);
  const take = (k) => extra.get(k) > 0 && extra.set(k, extra.get(k) - 1);
  const fed = startFed.filter((c) => {
    const t = tabs.find((x) => x.id === c.id && urlOf(x) === c.url);
    return t && take(key(t));
  });
  await moving(() => chrome.tabs.remove([...live, ...fed].map((c) => c.id)));
  // Die übrigen nachgelegten Tabs kannte Chromium nicht: Sie gehören hinter seine Tabs, und
  // lagen sie mit Kopien in einer Gruppe, in die Gruppe mit gleichem Titel und gleicher Farbe,
  // in der Chromium die meisten dieser Kopien wiederhergestellt hat. Ist das nicht eindeutig,
  // bleibt ihre Gruppe für sich.
  const kept = (await chrome.tabs.query({})).filter((t) => startFed.some((c) => c.id === t.id && !fed.includes(c)));
  if (kept.length) {
    await moving(async () => {
      await moveOrdered(kept, kept[0].windowId);
      const groups = new Map((await chrome.tabGroups.query({})).map((g) => [g.id, g]));
      for (const gid of new Set(kept.map((t) => t.groupId).filter((g) => g >= 0))) {
        const g = groups.get(gid);
        const like = (t) => groups.get(t.groupId)?.title === g?.title && groups.get(t.groupId)?.color === g?.color;
        const votes = new Map();
        const pool = burst.filter((t) => t.groupId >= 0 && like(t));
        for (const c of live.map((x) => tabs.find((t) => t.id === x.id)).filter((t) => t.groupId === gid)) {
          const i = pool.findIndex((t) => key(t) === key(c));
          if (i < 0) continue;
          const [t] = pool.splice(i, 1);
          votes.set(t.groupId, (votes.get(t.groupId) || 0) + 1);
        }
        const [best, next] = [...votes].sort((a, b) => b[1] - a[1]);
        if (best && (!next || next[1] < best[1])) await groupEntry(kept.filter((t) => t.groupId === gid).map((t) => t.id), g.windowId, null, best[0]);
      }
    });
  }
  const { backup } = await getBackup();
  const b = backup[startWs];
  if (b?.later) {
    b.later = b.later.filter((e) => !take(`${startWs} ${e.url}`));
    if (!b.later.length) delete b.later;
    await chrome.storage.local.set({ backup });
  }
  console.info('[workspaces] Kopien aus der Sicherung geschlossen, Chromium hat die Sitzung wiederhergestellt');
  return true;
}

// The only window of a mega tab is gone and others stay open. What is saved with the mega tab is not cleared: this may be the first
// window of a quit, and a page can only be lost here, never brought back. Pages that were moved into another window live on there.
//   wasClosing  the browser said the window closes with its tabs; without it the window ended because its tabs were moved out
async function keepClosedWindow({ ws, img, wasClosing, pinned, mains, windowWs }) {
  const cfg = await getConfig();
  const { closeWins = [] } = await chrome.storage.session.get('closeWins');
  if (!cfg.workspaces.some((w) => w.id === ws) || closeWins.some((j) => j.ws.id === ws)) return; // the panel's Close keeps its own record
  // A new window takes lastWs. It must not be this mega tab: the empty window would be saved over its pages.
  if (cfg.lastWs === ws) {
    const next = mains.map((w) => windowWs[w.id]).find((id) => cfg.workspaces.some((w) => w.id === id));
    if (next) await chrome.storage.local.set({ lastWs: next });
  }
  // Pages Undo left open in this window come back their own way; first, so that none is saved twice
  await settleLate().catch((err) => console.warn('[workspaces] pages after a late Leave', err));
  const open = await chrome.tabs.query({});
  const alive = new Set(open.map((t) => t.id));
  const left = img && img.win.tabs.filter((t) => !alive.has(t.id));
  // Changed since the last save: the window as it was a moment ago
  if (wasClosing && left && changes > savedChanges) await snapshot({ ...img, win: { ...img.win, tabs: left }, ws });
  const { backup } = await getBackup();
  const b = (backup[ws] ??= { stash: [], shown: [] });
  if (!wasClosing) {
    const urls = open.map((t) => ({ url: urlOf(t) }));
    const stay = missingIn([...(b.stash || []), ...(b.shown || [])], urls);
    b.stash = (b.stash || []).filter((e) => stay.includes(e));
    b.shown = (b.shown || []).filter((e) => stay.includes(e));
  }
  // Pinned pages are saved for the browser as a whole, from its open windows: those only this window had go with its mega tab
  const own = left ? left.filter((t) => t.pinned && !isStashTab(t)).map((t) => serTab(t, img.groups)) : wasClosing ? pinned || [] : [];
  const pins = missingIn(own, [...open.filter((t) => t.pinned).map((t) => ({ url: urlOf(t) })), ...(b.pinned || [])]);
  if (pins.length) b.pinned = [...(b.pinned || []), ...pins];
  b.shown = missingIn((b.shown || []).filter((e) => !isNewTab(e)), [...(b.stash || []), ...(b.later || [])]);
  // Its hidden window is mostly an empty shell and the mega tab counts as one without a window (scan). Does it hold pages of its own, the
  // mega tab is still live there: the pages of the closed window go in as waiting ones.
  const sw = (await scan()).stash.get(ws);
  if (sw && stashTabsOf(sw).length) {
    if (b.shown.length) b.later = [...b.shown, ...(b.later || [])];
    b.shown = [];
  } else await markXClosed(ws, true);
  await chrome.storage.local.set({ backup });
}

async function onWindowRemoved(winId) {
  const img = image.get(winId);
  const wasClosing = closing.has(winId);
  image.delete(winId);
  closing.delete(winId);
  const s = await sess();
  const ws = s.windowWs[winId];
  if ((await getPending())?.windowId === winId) scheduleReconcile();
  if (ws === undefined) {
    scheduleReconcile();
    return;
  }
  const prev = s.prevWs[winId];
  delete s.windowWs[winId];
  delete s.prevWs[winId];
  delete s.ownWin[winId];
  delete s.madeWin[winId];
  await saveSess(s);
  const { stash, mains, shells } = await scan();
  // Workspace und URLs merken, damit das Fenster nach Strg+Shift+T wieder seinen Workspace
  // zeigt (assignWindows). Die URLs stammen aus dem letzten Snapshot; neue Tab-Seiten
  // zählen wie beim Abgleich nicht mit.
  const { backupWindows } = await chrome.storage.local.get('backupWindows');
  const urls = backupWindows?.find((e) => e.id === winId)?.urls.filter((u) => u && !isNewTab({ url: u }));
  if (mains.length && urls?.length) {
    const { closed = [] } = await chrome.storage.session.get('closed');
    await chrome.storage.session.set({ closed: [...closed, { ws, urls, closed: true }].slice(-10) });
  }

  if (!mains.length) {
    // Letztes sichtbares Fenster geschlossen → Ablagen auch schließen, damit der
    // Browser wirklich beendet wird. Die Tabs stehen in der Sicherung; eine noch
    // ausstehende Sicherung vorher mit dem Abbild des Fensters nachholen.
    // Läuft der Browser weiter (Inkognito-, Popup- oder App-Fenster), gilt das nächste
    // Fenster als Start ohne Sitzungswiederherstellung: restoreStart baut es auf.
    await chrome.storage.session.remove('startChecked');
    if (changes > savedChanges && img) {
      try {
        await snapshot({ ...img, ws });
      } catch (e) {
        // Ohne Sicherung gingen die Tabs der Ablagen verloren. Sie bleiben deshalb offen
        // und verlieren den Schlüssel im Titel, damit das KWin-Skript sie wieder in die
        // Taskleiste bringt. Der nächste Abgleich versteckt sie wieder.
        console.warn('[workspaces] Sicherung beim Schließen, Ablagen bleiben offen', e);
        for (const [id, w] of [...stash, ...shells]) {
          const st = w.tabs.find(isStashTab);
          await chrome.tabs.update(st.id, { url: `${STASH_PAGE}?${SHOWN}#${id}` }).catch(() => {});
        }
        return;
      }
    }
    // Chromium stellt beim nächsten Start nur das zuletzt geschlossene Fenster samt Verlauf
    // wieder her, die anderen Workspaces kommen aus der Sicherung. Zuletzt deshalb die
    // Ablage des davor gezeigten Workspace schließen, sonst die mit den meisten Tabs.
    const rank = (w) => stashTabsOf(w).length * (stash.get(prev) === w ? 1e9 : 1);
    const order = [...shells.values(), ...[...stash.values()].sort((a, b) => rank(a) - rank(b))];
    for (const w of order) await chrome.windows.remove(w.id).catch(() => {});
    return;
  }
  // One window of several was closed: its pages stay saved with the mega tab, and a click on it brings them back
  if (!mains.some((w) => s.windowWs[w.id] === ws)) {
    await keepClosedWindow({ ws, img, wasClosing, pinned: backupWindows?.find((e) => e.id === winId)?.pinned, mains, windowWs: s.windowWs })
      .catch(async (err) => {
        console.warn('[workspaces] pages of a closed window: the last saved state stays', err);
        await markXClosed(ws, true).catch(() => {}); // storage refused: known in memory at least, so the save below leaves its pages alone
      });
  }
  // pages of a late "Leave" that waited for this window to be gone (bringBack) are put back now
  await settleLate().catch((err) => console.warn('[workspaces] pages after a late Leave', err));
  await snapshot();
}
