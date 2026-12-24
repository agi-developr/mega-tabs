// Workspaces für Helium – Hintergrundlogik.
//
// Prinzip: Jedes normale Fenster ("Hauptfenster") zeigt genau einen Workspace.
// Die Tabs der gerade nicht gezeigten Workspaces liegen in je einem eigenen
// "Ablage-Fenster" (erster Tab = stash.html#<id>). Beim Wechseln werden Tabs
// per tabs.move/tabGroups.move zwischen Fenstern verschoben – dabei bleiben sie
// geladen (kein Neuladen, Videos laufen weiter). Ein KWin-Skript versteckt die
// Ablage-Fenster anhand ihres Titels ("HWS-Ablage").
//
// Angeheftete Tabs bleiben im Hauptfenster und gelten für alle Workspaces.
//
// Die Logik steht in den Dateien unten, hier nur Ereignisse, Nachrichten und Start.
// importScripts führt sie als klassische Skripte aus: Sie teilen sich einen globalen
// Gültigkeitsbereich, und bevor das erste Ereignis kommt, sind alle geladen.

importScripts(
  'i18n.js',
  'label.js',
  'exchange.js',
  'core.js',
  'space-folder.js',
  'unload.js',
  'restore.js',
  'switch.js',
  'workspaces.js',
  'backup.js',
  'reconcile.js',
  'export-import.js',
  'autobackup.js',
  'icons.js',
  'askbadge.js',
  'sound.js',
  'menus.js',
  'kept.js',
  'megatabs.js',
  'linkfocus.js',
  'vendor/ExtPay.js',
  'billing-config.js',
  'billing.js',
  'make.js',
);

// ---------------------------------------------------------------- Ereignisse

chrome.windows.onCreated.addListener(() => scheduleReconcile(), { windowTypes: ['normal'] });
chrome.windows.onRemoved.addListener((id) => serial(() => onWindowRemoved(id)), { windowTypes: ['normal'] });

// Beim Beenden kommen noch Fokuswechsel (etwa vom Download-Hinweis der automatischen
// Sicherung), deren Speichern dann scheitert. Das ist harmlos.
chrome.windows.onFocusChanged.addListener((winId) => {
  if (winId === chrome.windows.WINDOW_ID_NONE) return;
  // Queued like every change, never dropped: two quick focus changes write in the order they came, and one that fires inside a
  // switch (switch.js finishSwitch re-focuses the window) runs after it, reads the window's new project and so cannot put the old one back
  serial(async () => {
    try {
      const s = await sess();
      const ws = s.windowWs[winId];
      if (!ws) return;
      // lastNamedWs: the last project with a name of its own (the panel's fallback space); lastWs stays as it was
      const named = (await getConfig()).workspaces.find((w) => w.id === ws);
      await chrome.storage.local.set({ lastWs: ws, ...(named && !megaIsDefaultName(named.name) ? { lastNamedWs: ws } : {}) });
      // prevMain: the window the user used before this one (the window Close brings to the front when the user closes the one the user is in, deleteWs tidy)
      const { lastMain } = await chrome.storage.session.get('lastMain');
      await chrome.storage.session.set({ lastMain: winId, ...(lastMain !== undefined && lastMain !== winId ? { prevMain: lastMain } : {}) });
      await setGlobalIcon();
    } catch (e) {
      console.warn('[workspaces] Fokuswechsel nicht gespeichert', e);
    }
  });
});

chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  if (switching) return;
  serial(async () => {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    const s = await sess();
    const ws = s.windowWs[windowId];
    if (!ws) return showStashTab(tabId);
    // Angeheftete Tabs gehören allen Workspaces und werden beim Wechsel nicht geholt
    if (!tab || tab.pinned) return;
    s.lastTab[ws] = tabId;
    await saveSess(s);
  });
});

chrome.tabs.onDetached.addListener((tabId, { oldWindowId }) => {
  const ours = switching;
  serial(async () => {
    const s = await sess();
    // A page that leaves a window ends its dragged-in mark there, our own moves included. A page the user drags out of a window of a
    // workspace starts a pending mark (win: null) that onAttached completes: it lasts as long as the page sits in that window.
    const had = s.dragIn[tabId];
    delete s.dragIn[tabId];
    if (!ours && s.windowWs[oldWindowId]) {
      s.tabOrigin[tabId] = s.windowWs[oldWindowId];
      // back: where a page that was already dragged in came from; going back there leaves no mark
      s.dragIn[tabId] = { from: s.windowWs[oldWindowId], win: null, ...(had?.from ? { back: had.from } : {}) };
      await saveSess(s);
    } else if (had) await saveSess(s);
  });
  if (!ours) scheduleSnapshot();
});

chrome.tabs.onAttached.addListener(async (tabId, { newWindowId }) => {
  if (switching) return;
  scheduleSnapshot();
  await serial(async () => {
    const s = await sess();
    const d = s.dragIn[tabId];
    if (!d) return;
    // dragged into a window showing another workspace: the user's page, as long as it sits there, whoever opened the window (Close keeps it).
    // Into a window of its own workspace, a new window (not yet assigned) or back: no mark
    if (d.win === null && s.windowWs[newWindowId] && s.windowWs[newWindowId] !== d.from && s.windowWs[newWindowId] !== d.back) d.win = newWindowId;
    else delete s.dragIn[tabId];
    await saveSess(s);
  });
  const s = await sess();
  if (s.windowWs[newWindowId]) await setTabIcon(tabId, s.windowWs[newWindowId]);
  else await scheduleMute();
});

chrome.tabs.onCreated.addListener(async (tab) => {
  if (switching) {
    ownTabs.add(tab.id);
    // dropStartCopies speichert sie, bevor ein Neustart des Service Workers sie vergisst
    if ((await chrome.storage.session.get('startCopies')).startCopies) scheduleReconcile();
    return;
  }
  scheduleSnapshot();
  const s = await sess();
  if (s.windowWs[tab.windowId]) await setTabIcon(tab.id, s.windowWs[tab.windowId]);
  else await scheduleMute();
  // Wiederhergestellte Tabs ohne neues Fenster: dropStartCopies prüfen
  if ((await chrome.storage.session.get('startCopies')).startCopies) scheduleReconcile();
});

chrome.tabs.onRemoved.addListener((tabId, info) => {
  serial(async () => {
    const s = await sess();
    if (tabId in s.dragIn) {
      delete s.dragIn[tabId];
      await saveSess(s);
    }
  });
  if (info.isWindowClosing) {
    if (!isClosing(info.windowId)) closing.set(info.windowId, Date.now());
    return;
  }
  scheduleSnapshot();
  if (!switching) noteClosed(tabId, info.windowId);
  // Nur ein Tab aus einer Ablage kann ihre Ablage-Seite gewesen sein; der Abgleich macht
  // das Fenster dann wieder zur Ablage. Ein Tab im Hauptfenster braucht keinen Abgleich.
  chrome.storage.local
    .get('stashWins')
    .then(({ stashWins }) => stashWins?.[info.windowId] && scheduleReconcile())
    .catch(() => scheduleReconcile());
});
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (info.url || info.pinned !== undefined || info.groupId !== undefined) scheduleSnapshot();
  if (info.audible === false) noteSilent(tabId);
  if (info.status === 'complete' && (await unloadLaterTake(tabId))) {
    serial(() => unloadRestored(tabId));
    serial(feedLater); // ein Platz zum Laden ist frei geworden
  }
  // Chromium setzt Symbol, Titel und Plakette eines Tabs beim Laden einer Seite zurück
  if (info.status === 'complete') {
    const ws = (await sess()).windowWs[tab.windowId];
    if (ws) await setTabIcon(tabId, ws);
  }
});
chrome.tabs.onMoved.addListener(() => scheduleSnapshot());
chrome.tabs.onReplaced.addListener((added, removed) => {
  serial(() => replaceTabId(removed, added));
  scheduleSnapshot(); // stashWins kennt sonst die alte ID
});
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === 'unload') serial(unloadStashes);
  if (a.name === 'autoBackup') userAction(() => autoBackupIfDue());
});
chrome.tabGroups.onUpdated.addListener(() => scheduleSnapshot());

chrome.commands.onCommand.addListener(async (cmd, tab) => {
  let windowId = tab?.windowId;
  if (!windowId) windowId = (await chrome.windows.getLastFocused({ windowTypes: ['normal'] })).id;
  if (cmd === 'toggle-panel') return togglePanel(windowId); // megatabs.js
  if (cmd === 'next-workspace') userAction(() => switchRelative(windowId, 1));
  if (cmd === 'prev-workspace') userAction(() => switchRelative(windowId, -1));
  if (cmd === 'last-workspace') userAction(() => switchToLast(windowId));
  const nr = /^switch-([1-9])$/.exec(cmd);
  if (nr) userAction(() => switchToIndex(windowId, nr[1] - 1));
});

// ---------------------------------------------------------------- Nachrichten (Popup, Export und Import)

async function stateFor(windowId) {
  const cfg = await getConfig();
  const s = await sess();
  const { stash, mains } = await scan();
  const { backup } = await getBackup();
  const { muteStash, deleted, autoHintOff, lastNamedWs } = await chrome.storage.local.get(['muteStash', 'deleted', 'autoHintOff', 'lastNamedWs']);
  const list = cfg.workspaces.map((ws) => {
    const { sw, showing } = windowsOf(ws.id, s, stash, mains);
    let count;
    if (sw || showing.length) {
      const later = backup[ws.id]?.later?.length || 0; // noch nicht angelegt (keepLater)
      count = (sw ? stashTabsOf(sw).length : 0) + showing.reduce((n, w) => n + movableTabsOf(w).length, 0) + later;
    } else {
      count = savedOf(backup[ws.id]).length;
    }
    const failed = backup[ws.id]?.failed?.length || 0;
    const audible = audibleOf(ws.id, s, stash, mains).length;
    const silenced = silencedOf(ws.id, s, stash, mains, !!muteStash).length;
    return { ...ws, count, failed, audible, silenced, elsewhere: showing.some((w) => w.id !== windowId && w.state !== 'minimized') };
  });
  const { backupError } = await chrome.storage.session.get('backupError');
  const auto = await autoBackupState();
  // The mega tab this window showed before the one it shows now (the panel's Back control); null when it is gone or is the one shown
  const prev = cfg.workspaces.find((w) => w.id === s.prevWs[windowId]);
  return {
    workspaces: list,
    // Zuletzt gelöscht, für „Rückgängig“
    deleted: lastClose(deleted).length ? lastClose(deleted).map((d) => d.ws.name) : null,   // the last close action only
    current: s.windowWs[windowId] || null,
    // a deleted or engine-renamed project is null, so the panel goes to its first space
    lastNamedWs: cfg.workspaces.some((w) => w.id === lastNamedWs && !megaIsDefaultName(w.name)) ? lastNamedWs : null,
    back: prev && prev.id !== s.windowWs[windowId] ? { id: prev.id, name: prev.name } : null,
    colors: COLORS,
    backupError: backupError || null,
    storage: await sessionUsage(),
    muteStash: !!muteStash,
    unloadAfter: await getUnloadAfter(),
    unloadChoices: UNLOAD_CHOICES,
    autoBackupError: auto.error,
    // Hinweis auf die automatische Sicherung, solange sie aus ist und es sich lohnt
    autoHint: !auto.days && cfg.workspaces.length >= 2 && !autoHintOff,
  };
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  // Mega tabs: only this extension's own pages may ask for anything; a script in a web page may not (edge.js)
  if (sender.id !== chrome.runtime.id || (sender.origin ?? EDGE_OWN_ORIGIN) !== EDGE_OWN_ORIGIN) return reply({ ok: false, error: 'not allowed' });
  const run = async () => {
    switch (msg.type) {
      case 'state':
        askKick(); // a panel in use means asks are polled fast for a while
        return stateFor(msg.windowId);
      case 'seed':
        return seedMegaTabs();
      case 'token':
        return serial(ensureToken);
      case 'switch':
        return userAction(() => switchTo(msg.windowId, msg.wsId, { swap: true })); // the engine's own door (tests, bookkeeping): no click sends it; every click goes through 'show'
      case 'showRoomOnly': // a click on the mega tab already shown: its room when it is room-only (megatabs.js), else nothing
        return userAction(() => megaRoomOnly(msg.windowId, msg.wsId));
      case 'myTabs': // the user's everyday tabs come to the front (megatabs.js); nothing moves, closes or reloads
        return userAction(() => megaMyTabs(msg.windowId));
      case 'toggleMega': // the mega tab the user is on, clicked again: it hides, the user's everyday tabs are in front
        return userAction(() => megaToggle(msg.windowId, msg.wsId));
      case 'show':
        return userAction(() => megaShow(msg.windowId, msg.wsId)); // a second click on a mega tab that is up hides it (megatabs.js)
      case 'back': // the mega tab this window showed before, across spaces; tabs move, nothing reloads (switch.js)
        return userAction(() => backWs(msg.windowId)); // through showWs
      case 'create':
        return userAction(() => createWs(msg.name));
      case 'update':
        return userAction(() => updateWs(msg.wsId, msg.patch));
      case 'reorder':
        return userAction(() => reorderWs(msg.ids));
      case 'delete':
        return userAction(async () => {
          // a file-made mega tab closed by the x stays closed; noted only once it is really gone (deleteWs does nothing with under 2)
          const ws = (await getConfig()).workspaces.find((w) => w.id === msg.wsId);
          // tidy (the panel's Close): the window the product opened for this mega tab goes with it (deleteWs); the engine's own
          // door (tests, import, archive) sends no tidy and keeps the swap
          const r = await deleteWs(msg.wsId, [], { tidy: msg.tidy === true });
          if (ws && !(await getConfig()).workspaces.some((w) => w.id === msg.wsId)) await megaNoteClose(ws.name);
          return r;
        });
      case 'undoDelete':
        return userAction(undoDelete);
      case 'forgetDeleted':
        // Hide ends the offer of the last close; its records stay (act 0), a project is still made again under its name
        return serial(async () => {
          const { deleted } = await chrome.storage.local.get('deleted');
          const last = lastClose(deleted);
          if (!last.length) return;
          for (const d of last) d.act = 0;
          await chrome.storage.local.set({ deleted });
        });
      case 'moveTab':
        return userAction(() => moveTabToWs(msg.tabId, msg.wsId));
      case 'retry':
        return userAction(() => retryFailed(msg.windowId, msg.wsId));
      case 'dismiss':
        return userAction(() => dismissFailed(msg.wsId));
      case 'mute':
        return userAction(() => muteWs(msg.wsId));
      case 'unmute':
        return userAction(() => unmuteWs(msg.wsId));
      case 'muteStash':
        return userAction(() => chrome.storage.local.set({ muteStash: !!msg.on }));
      case 'unloadAfter':
        return serial(() => setUnloadAfter(msg.minutes));
      case 'autoBackupState':
        return autoBackupState();
      case 'autoBackup': {
        // Die Exportseite nennt gleich die erste Datei
        const r = await userAction(() => setAutoBackup(msg.days));
        await r?.done;
        return autoBackupState();
      }
      case 'autoBackupNow': {
        const r = await userAction(autoBackupNow);
        await r?.done;
        return null;
      }
      case 'hideAutoHint':
        return serial(() => chrome.storage.local.set({ autoHintOff: true }));
      case 'export':
        return userAction(exportAll);
      case 'earlier':
        return earlierStates();
      case 'earlierText':
        return earlierText(msg.at);
      case 'importPreview':
        return userAction(() => previewImport(msg.text));
      case 'billingState': // Settings, Plan (billing.js)
        return typeof Billing === 'undefined' ? null : Billing.state({ fresh: msg.fresh === true }); // null: this copy has no payment code
      case 'billingOpen': // the provider's payment page (pay, or manage the plan) or its log-in page
        return Billing.openPage(msg.page === 'login' ? 'login' : 'pay');
      case 'billingMockPay': // billing-test.html, the pretend checkout; refused outside test copies
        return Billing.mockPay();
      case 'import':
        return userAction(async () => {
          try {
            return await importExchange(msg.text, msg.mode, msg.confirmed);
          } finally {
            // Beim Ersetzen holt das Wechseln der Hauptfenster eines davon nach vorn.
            // Die Importseite bekommt den Fokus zurück, sonst bleibt ihre Meldung verdeckt.
            if (sender.tab) await chrome.windows.update(sender.tab.windowId, { focused: true }).catch(() => {});
          }
        });
    }
  };
  run().then(
    (r) => reply({ ok: true, result: r }),
    (e) => reply({ ok: false, error: String(e) }),
  );
  return true;
});

// ---------------------------------------------------------------- Start

chrome.runtime.onInstalled.addListener(() => serial(buildMenus));
chrome.runtime.onStartup.addListener(() =>
  serial(async () => {
    await keepEarlier().catch((e) => console.warn('[workspaces] Früheren Stand nicht aufgehoben', e));
    // Fenster- und Tab-IDs gelten nur innerhalb einer Browsersitzung. Undo bietet nur noch Schließen dieser Sitzung an; die Einträge der
    // gelöschten Workspaces bleiben mit ihren Tabs gespeichert (act 0), bis das Projekt wieder aufgemacht wird. Seiten, die beim Schließen
    // offen blieben (held), gelten nun als weg: ihre Tab-IDs sind nicht mehr dieselben.
    await chrome.storage.local.remove(['stashWins', 'stashMuted']);
    await keepClosed().catch((e) => console.warn('[workspaces] gelöschte Workspaces nicht umgestellt', e));
    const { backupWindows } = await chrome.storage.local.get('backupWindows');
    if (backupWindows) await chrome.storage.local.set({ backupWindows: backupWindows.map(({ id, ...e }) => e) });
    await buildMenus();
  }),
);
// Bei jedem Start, damit auch eine ältere Installation ohne Neuladen ihren Schlüssel bekommt
serial(ensureToken);
serial(scheduleUnload);
serial(scheduleAutoBackup);
scheduleReconcile();

startAskPoll(); // waiting AI asks show as a count on the toolbar icon
reopenSetup().catch((e) => console.warn('[megatabs] Set up page', e)); // after the restart that a yes to the helper may need (askbadge.js)

// Mega tabs: the toolbar icon and Option+W open our side panel instead of the upstream popup.
chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
