// Hintergrundlogik: Workspace wechseln, Tab in einen anderen Workspace verschieben

// Eine Ablage, die gerade aus der Sicherung entsteht, steht in storage.session
// ('pendingStash': ihr Workspace ws, gescheiterte Einträge failed wie bei noteFailed). Bis
// sie vollständig ist, sichert snapshot() nichts, sonst ersetzten ihre ersten Tabs die
// Sicherung. Endet der Service Worker vorher oder scheitert der Aufbau, ergänzt
// resumeStash() den Rest.
async function ensureStash(wsId, restoreBackup) {
  const { stash, shells } = await scan();
  const shell = shells.get(wsId);
  if (shell && restoreBackup) await chrome.windows.remove(shell.id).catch(() => {}); // its pages come back below, into a new hidden window
  else if (shell) await markXClosed(wsId, false);
  const w = stash.get(wsId) || (!restoreBackup && shell);
  if (w) return { windowId: w.id, tabId: w.tabs.find(isStashTab).id };
  if (restoreBackup) await requeueFailed(wsId);
  const b = restoreBackup && (await getBackup()).backup[wsId];
  if (b) await chrome.storage.session.set({ pendingStash: { ws: wsId } });
  try {
    const win = await chrome.windows.create({ url: `${STASH_PAGE}#${wsId}`, focused: false, state: 'minimized' });
    const tabId = win.tabs[0].id;
    await chrome.tabs.update(tabId, { pinned: true });
    if (restoreBackup) {
      if (b) {
        const r = await recreate(onceEach(savedOf(b)), win.id, false, false, [], [], noteStashFailed);
        await keepFailed(wsId, r.failed);
        await keepLater(wsId, r.later, 'saved');
        await chrome.storage.session.remove('pendingStash');
      }
      await chrome.tabs.update(tabId, { active: true });
    }
    return { windowId: win.id, tabId, created: true };
  } catch (err) {
    if (b) scheduleReconcile(); // schließt den Aufbau ab, bis dahin keine Snapshots
    throw err;
  }
}

async function getPendingStash() {
  return (await chrome.storage.session.get('pendingStash')).pendingStash || null;
}

async function noteStashFailed(i, e) {
  const p = await getPendingStash();
  if (p) await chrome.storage.session.set({ pendingStash: { ...p, failed: [...(p.failed || []), { i, url: e.url }] } });
}

// Ergänzt eine unvollständig aus der Sicherung angelegte Ablage (siehe ensureStash) um die
// fehlenden Tabs und gruppiert sie samt den schon angelegten.
async function resumeStash() {
  const p = await getPendingStash();
  if (!p) return false;
  const w = (await scan()).stash.get(p.ws);
  if (w) {
    console.info('[workspaces] ergänze unvollständige Ablage aus der Sicherung:', p.ws);
    const list = onceEach(savedOf((await getBackup()).backup[p.ws]));
    // Wie in finishSwitch(): nur Einträge, die noch an ihrer Stelle stehen
    const gone = (p.failed || []).filter((f) => list[f.i]?.url === f.url).map((f) => f.i);
    await moving(async () => {
      const r = await recreate(list, w.id, false, false, stashTabsOf(w), gone, noteStashFailed);
      await keepFailed(p.ws, r.failed);
      await keepLater(p.ws, r.later, 'saved');
      await chrome.tabs.update(w.tabs.find(isStashTab).id, { active: true });
    });
  }
  await chrome.storage.session.remove('pendingStash');
  return true;
}

// Ein begonnener Wechsel steht in storage.session ('pendingSwitch': Fenster, alter und
// neuer Workspace, IDs der alten Tabs). Solange er dort steht, ist der Tab-Bestand im
// Übergang: snapshot() sichert dann nichts, und finishSwitch() schließt ihn ab – nach
// einem Fehler, beim nächsten Wechsel oder nach einem Neustart des Service Workers.
async function getPending() {
  return (await chrome.storage.session.get('pendingSwitch')).pendingSwitch || null;
}

async function setPending(p) {
  if (p) await chrome.storage.session.set({ pendingSwitch: p });
  else await chrome.storage.session.remove('pendingSwitch');
}

// Merkt im begonnenen Wechsel, dass Eintrag i (e) der Sicherung nicht angelegt werden
// konnte. Endet der Service Worker danach, ordnet finishSwitch() die schon angelegten Tabs
// so den richtigen Einträgen zu und bewahrt die gescheiterten auf (#148).
async function noteFailed(i, e) {
  const p = await getPending();
  if (p) await setPending({ ...p, failed: [...(p.failed || []), { i, url: e.url }] });
}

// Setzt einen unterbrochenen Aufbau nach dem Start (resumeStart), Wechsel, Aufbau einer
// Ablage, ein unterbrochenes Nachlegen (resumeFeed) oder einen unterbrochenen erneuten
// Versuch (resumeRetry) fort, bevor etwas anderes die Zuordnung liest.
async function resumeSwitch() {
  // a committed Close of a project that a restart cut short; one that cannot finish yet (storage full) must not block switching: it
  // stays committed and the next call tries again
  const closed = await finishClose().catch((err) => { console.warn('[workspaces] close not finished yet', err); return false; });
  await settleLate().catch((err) => console.warn('[workspaces] pages after a late Leave', err));
  const started = (await resumeStart()) || closed;
  const resumed = (await resumeStash()) || started;
  const p = await getPending();
  if (!p) {
    const fed = await resumeFeed();
    return (await resumeRetry()) || fed || resumed;
  }
  console.info('[workspaces] setze unterbrochenen Wechsel fort:', p.from, '→', p.to);
  const r = await finishSwitch();
  console.info('[workspaces] Ergebnis:', r);
  // Die Tabs des Ziels tragen sonst das Symbol des alten Workspace
  if (r === 'forward') await updateIcons(p.windowId);
  return true;
}

// (keep the user's tabs): the one place the user's tabs can be
// moved into a hidden window is here, so the guard is here. A window that holds a tab of the user's (anything but blank new-tab pages and
// our Spaces home page) is never swapped: the target is brought forward where another window shows it, else opens in a window of
// its own. A window with only blank pages swaps in place and those blanks are closed, not kept. { swap: true } is for the engine's
// own bookkeeping (closing a mega tab, import), never for a click.
// A home tab: nothing real is committed in it (no page, a new tab or the Spaces home) and it is, or is heading, to the Spaces home.
// A tab on a real page is never blank, whatever it is heading to.
const isHomeTab = (t) => {
  const bare = (u) => (u || '').split(/[?#]/)[0];
  const home = chrome.runtime.getURL('home.html');
  const committedBlank = !t.url || /^chrome:\/\/(newtab|new-tab-page)\//.test(t.url) || bare(t.url) === home;
  return committedBlank && bare(t.pendingUrl || t.url) === home;
};
const isBlankTab = (t) => isNewTab(t) || isHomeTab(t);

// Closes tabs that were blank when they were picked to go. Picking and closing lie apart (a switch, a restore, a slow helper), and an
// address typed in between would go with the tab: each one is read again right before it closes, and only a tab still blank with no page
// on its way goes. One that cannot be read stays. Gives the ids of the tabs that stay because they are the user's now.
async function closeBlank(ids) {
  const kept = [];
  for (const id of ids) {
    const t = await chrome.tabs.get(id).catch(() => null);
    if (!t) continue;
    const empty = (!t.url || BLANK_RE.test(t.url)) && (!t.pendingUrl || BLANK_RE.test(t.pendingUrl));
    if (isBlankTab(t) || empty) await chrome.tabs.remove(id).catch(() => {});
    else kept.push(id);
  }
  return kept;
}

// The pages are back (first: the one to show), so the blank tab they replace goes. One where the user typed an address meanwhile stays, in front.
async function replaceBlank(blank, first) {
  const t = await chrome.tabs.get(blank).catch(() => null);
  if (!t || isBlankTab(t)) await chrome.tabs.update(first, { active: true });
  await closeBlank([blank]);
}

async function switchTo(windowId, targetWs, { drop = [], swap = false } = {}) {
  await resumeSwitch();
  const cfg = await getConfig();
  if (!cfg.workspaces.some((w) => w.id === targetWs)) return;
  const s = await sess();
  const { stash, mains } = await scan();
  const main = mains.find((w) => w.id === windowId);
  if (!main) return;
  await megaNoteShown(null, targetWs);   // megatabs.js: opened by whatever road; a click in a panel then adds its window (showWs)
  const cur = s.windowWs[windowId] || cfg.lastWs;
  // A new window that nothing has been assigned to yet shows none of the last used project's pages, so a click on it still opens them
  if (cur === targetWs && (s.windowWs[windowId] || movableTabsOf(main).some((t) => !isBlankTab(t)))) return;

  let marked = false; // this switch gives the window the product's mark
  if (!swap) {
    const gone = new Set(drop);
    const here = movableTabsOf(main).filter((t) => !gone.has(t.id));
    if (here.some((t) => !isBlankTab(t))) {
      const other = mains.find((w) => w.id !== windowId && s.windowWs[w.id] === targetWs);
      if (other) await chrome.windows.update(other.id, { focused: true }).catch(() => {});
      else await showInNewWindow(targetWs);
      return;
    }
    drop = [...drop, ...here.map((t) => t.id)];
    // a window that held only blank pages when a mega tab was clicked in it becomes that mega tab's window, so
    // the product may hide it; a window that held a page of the user's never gets the mark this way
    const tw = cfg.workspaces.find((w) => w.id === targetWs);
    if (tw && !megaIsDefaultName(tw.name)) {
      marked = !s.ownWin[windowId];
      s.ownWin[windowId] = true;
    }
  }

  // Mehrere Fenster dürfen denselben Workspace zeigen (z. B. nach Strg+N).
  // Die Ablage eines Workspace landet immer im Fenster, das zu ihm wechselt.
  const oldTabs = movableTabsOf(main);
  const active = main.tabs.find((t) => t.active);
  if (active && !active.pinned) s.lastTab[cur] = active.id;
  await saveSess(s);
  const p = { windowId, from: cur, to: targetWs, oldTabs: oldTabs.map((t) => t.id), drop, ...(marked ? { marked } : {}) };
  await setPending(p);

  // 1. Tabs des Ziel-Workspace holen (zuerst, damit das Fenster nie leer wird)
  let failed = null;
  try {
    await moving(async () => {
      let brought = [];
      const tStash = stash.get(targetWs);
      if (tStash) {
        brought = await moveOrdered(stashTabsOf(tStash), windowId);
      } else if (!mains.some((w) => w.id !== windowId && s.windowWs[w.id] === targetWs)) {
        // Nur wiederherstellen, wenn die Tabs nicht schon lebend in einem anderen Fenster sind
        await requeueFailed(targetWs);
        const { backup } = await getBackup();
        const b = backup[targetWs];
        if (b) {
          await setPending({ ...p, restoring: true });
          const r = await recreate(onceEach(savedOf(b)), windowId, false, false, [], [], noteFailed);
          brought = r.ids;
          await keepFailed(targetWs, r.failed);
          await keepLater(targetWs, r.later, 'saved');
          await setPending(p);
        }
      }
      // Nothing but blank new-tab pages to bring: a mega tab with a room shows its room; no room or no host keeps the new-tab page
      const got = (await Promise.all(brought.map((id) => chrome.tabs.get(id).catch(() => null)))).filter(Boolean);
      if (got.every(isNewTab)) {
        const room = typeof megaRoomUrl === 'function' ? await megaRoomUrl(targetWs) : null;
        if (room) {
          const t = await chrome.tabs.create({ windowId, url: room, active: true });
          await closeBlank(got.map((x) => x.id));
          brought = [t.id];
        }
      }
      if (!brought.length) {
        const t = await chrome.tabs.create({ windowId, active: true });
        brought = [t.id];
      }
      const want = s.lastTab[targetWs];
      await chrome.tabs.update(brought.includes(want) ? want : brought[0], { active: true });
    });
  } catch (err) {
    console.warn('[workspaces] Wechsel unterbrochen, schließe ihn anhand der Fenster ab:', err);
    failed = err;
  }

  // 2. Alte Tabs in die Ablage des alten Workspace (nach einem Fehler nur, was davon übrig ist)
  let done;
  try {
    done = await finishSwitch();
  } catch (err) {
    scheduleReconcile(); // erneut versuchen, bis dahin keine Snapshots
    throw err;
  } finally {
    await updateIcons(windowId);
  }
  await snapshot();
  if (failed && done !== 'forward') throw failed;
}

// Schließt einen begonnenen Wechsel anhand der tatsächlich vorhandenen Tabs ab. Sind schon
// Tabs des Ziels im Fenster, wird er zu Ende geführt: restliche Ziel-Tabs holen, übrige alte
// Tabs in die Ablage. Sonst gilt er als nicht begonnen. Wirft bei einem Fehler; der Wechsel
// bleibt dann vermerkt und wird beim nächsten Versuch fortgesetzt.
async function finishSwitch() {
  const p = await getPending();
  if (!p) return null;
  return moving(async () => {
    const s = await sess();
    const { stash, mains } = await scan();
    const main = mains.find((w) => w.id === p.windowId);
    const old = new Set(p.oldTabs);
    const tabs = main ? movableTabsOf(main) : [];
    const arrived = tabs.filter((t) => !old.has(t.id));
    if (!main || !arrived.length) {
      await setPending(null);
      return main ? 'back' : 'gone';
    }

    const tStash = stash.get(p.to);
    if (tStash) {
      await moveOrdered(stashTabsOf(tStash), p.windowId);
    } else if (p.restoring) {
      // Service Worker endete beim Neuanlegen aus der Sicherung: den Rest ergänzen und
      // die Gruppen anlegen, auch für die schon angekommenen Tabs
      const list = onceEach(savedOf((await getBackup()).backup[p.to]));
      // Hat keepFailed() die gescheiterten Einträge schon aus der Liste genommen (ein
      // späterer Schritt scheiterte), passen ihre Indizes nicht mehr und zählen nicht
      const gone = (p.failed || []).filter((f) => list[f.i]?.url === f.url).map((f) => f.i);
      const r = await recreate(list, p.windowId, false, false, arrived, gone, noteFailed);
      await keepFailed(p.to, r.failed);
      await keepLater(p.to, r.later, 'saved');
    }

    const drop = new Set(p.drop || []);
    const dropLeft = tabs.filter((t) => drop.has(t.id));
    const kept = await closeBlank(dropLeft.map((t) => t.id));
    // A page the user typed meanwhile stays where it is, beside the pages of the target. The window then held a page of the user's: it is the user's
    if (kept.length && p.marked) delete s.ownWin[p.windowId];
    const oldLeft = tabs.filter((t) => old.has(t.id) && !drop.has(t.id));
    if (oldLeft.length) {
      const st = await ensureStash(p.from, false);
      await moveOrdered(oldLeft, st.windowId);
      await chrome.tabs.update(st.tabId, { active: true });
      const { stashedAt = {} } = await chrome.storage.session.get('stashedAt');
      await chrome.storage.session.set({ stashedAt: { ...stashedAt, [p.from]: Date.now() } });
      if (st.created) await chrome.windows.update(p.windowId, { focused: true }).catch(() => {});
    } else if (!p.oldTabs.length) {
      await clearBackup(p.from);
    } else if (p.oldTabs.every((id) => drop.has(id)) && s.windowWs[p.windowId] === p.from &&
      !stash.get(p.from) && !mains.some((w) => w.id !== p.windowId && s.windowWs[w.id] === p.from)) {
      // every page of the old mega tab was closed here (blanks only) and no other window or saved copy holds it, so its backup
      // may not list a page the user closed; the guard on the window being assigned to it keeps a fallback (lastWs) from wiping another
      await emptyBackupTabs(p.from);
    }

    s.windowWs[p.windowId] = p.to;
    s.prevWs[p.windowId] = p.from;
    // a window that comes to show a Default-named tab (a delete or import swap, a click on Default) is the user's everyday window
    // from then on; the product-opened mark ends here, in the live state and in the next backup
    const toWs = (await getConfig()).workspaces.find((w) => w.id === p.to);
    if (toWs && megaIsDefaultName(toWs.name)) { delete s.ownWin[p.windowId]; delete s.madeWin[p.windowId]; }
    await saveSess(s);
    // a new window is focused before its project is recorded, so the focus listener alone would miss it
    await chrome.storage.local.set({ lastWs: p.to, ...(toWs && !megaIsDefaultName(toWs.name) ? { lastNamedWs: p.to } : {}) });
    await setPending(null);
    return 'forward';
  });
}

// Klick im Popup (oder 1–9 dort): Zeigt ein anderes Fenster den Workspace, kommt dieses
// Fenster nach vorn, statt dass das aktuelle Fenster wechselt und nur eine leere Seite
// zeigt, weil die Tabs drüben bleiben (#190). Denselben Workspace in zwei Fenstern gibt es
// weiter über Strg+N und die Tastenkürzel.
async function showWs(windowId, wsId) {
  await resumeSwitch();
  const s = await sess();
  const { mains } = await scan();
  const other = s.windowWs[windowId] !== wsId && mains.find((w) => w.id !== windowId && s.windowWs[w.id] === wsId);
  if (other) await chrome.windows.update(other.id, { focused: true, ...(other.state === 'minimized' ? { state: 'normal' } : {}) });   // a hidden (minimized) mega tab window comes back
  else await switchTo(windowId, wsId);
  await megaNoteShown(windowId, wsId);   // megatabs.js: what was brought up last, and from where
}

async function showInNewWindow(wsId, focused = true) {   // focused:false only for the AI door while no Chrome window is in front (megatabs.js, megaGo)
  await moving(async () => {
    const win = await chrome.windows.create({ focused });
    // a window the product opens for a mega tab carries the mark that lets it hide that window later; a window opened for the user's
    // everyday workspace (an engine name) is the user's and carries none. The mark is saved with the backup, so it survives a restart.
    const named = (await getConfig()).workspaces.find((w) => w.id === wsId);
    if (named && !megaIsDefaultName(named.name)) {
      const s = await sess();
      s.ownWin[win.id] = true;
      s.madeWin[win.id] = true;   // the product created this window: the only kind Close of a project may close
      await saveSess(s);
    }
    // Its blank tab is closed, never kept in a hidden window for the user's everyday workspace
    await switchTo(win.id, wsId, { drop: (win.tabs || []).map((t) => t.id) });
  });
}

async function switchRelative(windowId, step) {
  const cfg = await getConfig();
  const s = await sess();
  const cur = s.windowWs[windowId] || cfg.lastWs;
  const i = cfg.workspaces.findIndex((w) => w.id === cur);
  const n = cfg.workspaces.length;
  if (n < 2) return;
  await switchTo(windowId, cfg.workspaces[(i + step + n) % n].id);
}

// Workspace an Stelle i der Liste (Tastenkürzel 1–9)
async function switchToIndex(windowId, i) {
  const ws = (await getConfig()).workspaces[i];
  if (ws) await switchTo(windowId, ws.id);
}

// the panel and edge Back buttons go through showWs, so Back from the user's
// everyday tabs opens the mega tab in its own window too. The keyboard shortcut keeps switchToLast.
async function backWs(windowId) {
  const prev = (await sess()).prevWs[windowId];
  if (prev) await showWs(windowId, prev);
}

// Zurück zum Workspace, den das Fenster vor dem jetzigen zeigte (wie Alt+Tab)
async function switchToLast(windowId) {
  const prev = (await sess()).prevWs[windowId];
  if (prev) await switchTo(windowId, prev);
}

// ---------------------------------------------------------------- Tab verschieben

// Verschiebt den Tab und alle mit ihm markierten Tabs (Strg/Shift), mit group seine
// ganze Tab-Gruppe. Gruppen, die vollständig mitgehen, bleiben samt Titel und Farbe
// erhalten; einzelne mitgenommene Tabs einer Gruppe verlassen sie.
async function moveTabToWs(tabId, wsId, group = false) {
  await resumeSwitch();
  // Das Ziel kann inzwischen gelöscht sein (Löschen oder Import lief noch); ohne diese
  // Prüfung entstünde eine Ablage, die der Abgleich als „Wiederhergestellt“ zurückholt
  const cfg = await getConfig();
  if (!cfg.workspaces.some((w) => w.id === wsId)) return;
  const tab = await chrome.tabs.get(tabId);
  const s = await sess();
  if (s.windowWs[tab.windowId] === wsId) return;
  const { mains } = await scan();
  const main = mains.find((w) => w.id === tab.windowId);
  if (!main) return;
  const picked = (t) =>
    t.id === tabId || (group && tab.groupId >= 0 ? t.groupId === tab.groupId : tab.highlighted && t.highlighted);
  const ids = new Set(main.tabs.filter(picked).map((t) => t.id));

  await moving(async () => {
    // Fenster darf nicht leer werden
    const left = main.tabs.filter((t) => !ids.has(t.id));
    const movesUnpinned = main.tabs.some((t) => ids.has(t.id) && !t.pinned);
    if (!left.length || (movesUnpinned && !left.some((t) => !t.pinned))) {
      await chrome.tabs.create({ windowId: tab.windowId, active: true });
    }
    // Von rechts nach links lösen: Ein gelöster Tab rückt hinter die angehefteten, so
    // behalten mehrere ihre Reihenfolge
    for (const t of [...main.tabs].reverse()) if (ids.has(t.id) && t.pinned) await chrome.tabs.update(t.id, { pinned: false });

    // Nach dem Lösen haben sich die Positionen verschoben, deshalb frisch lesen
    const all = await chrome.tabs.query({ windowId: tab.windowId });
    // Ein einzeln verschobener Tab verlässt seine Gruppe, auch wenn er ihr letzter ist
    const whole = (gid) => gid >= 0 && (group || ids.size > 1) && all.every((t) => t.groupId !== gid || ids.has(t.id));
    const list = all.filter((t) => ids.has(t.id)).map((t) => ({ ...t, groupId: whole(t.groupId) ? t.groupId : -1 }));

    const shownIn = mains.find((w) => s.windowWs[w.id] === wsId);
    if (shownIn) {
      await moveOrdered(list, shownIn.id);
    } else {
      const st = await ensureStash(wsId, true);
      await moveOrdered(list, st.windowId);
      await chrome.tabs.update(st.tabId, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
    }
  });
  const s2 = await sess();
  for (const id of ids) delete s2.tabOrigin[id];
  await saveSess(s2);
  for (const id of ids) await setTabIcon(id, wsId);
  await snapshot();
}

// Öffnet einen Link (Kontextmenü) als neuen Tab im Hintergrund des Workspace: in einem
// Fenster, das ihn zeigt, bevorzugt in dem, in dem geklickt wurde, sonst in seiner Ablage
async function openLinkInWs(url, wsId, fromWindowId) {
  await resumeSwitch();
  const cfg = await getConfig();
  if (!cfg.workspaces.some((w) => w.id === wsId)) return; // siehe moveTabToWs
  const s = await sess();
  const { mains } = await scan();
  const shows = mains.filter((w) => s.windowWs[w.id] === wsId);
  const shownIn = shows.find((w) => w.id === fromWindowId) || shows[0];
  const tab = await moving(async () => {
    if (shownIn) return chrome.tabs.create({ windowId: shownIn.id, url, active: false });
    const st = await ensureStash(wsId, true);
    const t = await chrome.tabs.create({ windowId: st.windowId, url, active: false });
    if (fromWindowId !== undefined) await chrome.windows.update(fromWindowId, { focused: true }).catch(() => {});
    return t;
  });
  await setTabIcon(tab.id, wsId);
  await snapshot();
}

// Ein Tab in einer Ablage wurde aktiv, ohne dass die Erweiterung es war (z. B. über die
// Tab-Suche des Browsers). Die Ablage verliert dadurch ihren Titel und wird sichtbar.
// Deshalb zeigt das zuletzt benutzte Hauptfenster diesen Workspace mit dem gewählten Tab.
async function showStashTab(tabId) {
  await resumeSwitch();
  const s = await sess();
  const { stash, mains } = await scan();
  const sw = [...stash.values()].find((w) => w.tabs.some((t) => t.id === tabId && t.active && !isStashTab(t)));
  if (!sw) return;
  const { lastMain } = await chrome.storage.session.get('lastMain');
  const main = mains.find((w) => w.id === lastMain && s.windowWs[w.id]) || mains.find((w) => s.windowWs[w.id]);
  if (!main) return; // noch kein Hauptfenster zugeordnet: der Abgleich räumt auf
  const ws = stashWsOf(sw);
  s.lastTab[ws] = tabId;
  await saveSess(s);
  let shown = main.id;
  if (s.windowWs[main.id] !== ws) {
    await switchTo(main.id, ws);
    // the guard may have opened the mega tab in a window of its own: that is the one to bring forward
    const now = await sess();
    shown = (await scan()).mains.find((w) => now.windowWs[w.id] === ws)?.id ?? main.id;
  } else {
    // Das Fenster zeigt den Workspace schon, die Ablage stammt von einem zweiten Fenster
    await moving(async () => {
      await moveOrdered(stashTabsOf(sw), main.id);
      await chrome.tabs.update(tabId, { active: true });
    });
    await updateIcons(main.id);
    await snapshot();
  }
  await chrome.windows.update(sw.id, { state: 'minimized' }).catch(() => {});
  await chrome.windows.update(shown, { focused: true }).catch(() => {});
  await syncMute();
}
