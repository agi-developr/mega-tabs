// Mega tab unloading: a mega tab the user has not been in for a while is unloaded (tabs.discard), so it stops
// using memory. Mega Tabs' own code: it calls the engine's discard and scan and edits nothing in them.
// Loaded by megatabs.js after MEGA_OPS exists.
//
// Setting `megaUnloadMin` (storage.local): minutes, 0 = off, and off is the default. Left alone:
// a mega tab shown in any window, a window's Back target (prevWs), a tab playing sound or silent for
// less than the setting (a call where nobody speaks), a pinned tab (those live in the main window).

const MEGA_UNLOAD_CHOICES = [0, 5, 10, 15, 30, 60];

async function megaUnloadMinutes() {
  const { megaUnloadMin } = await chrome.storage.local.get('megaUnloadMin');
  return MEGA_UNLOAD_CHOICES.includes(megaUnloadMin) ? megaUnloadMin : 0;
}

// One alarm a minute while the setting is on, none while it is off
async function megaUnloadSchedule() {
  if (!(await megaUnloadMinutes())) return chrome.alarms.clear('megaUnload');
  if (!(await chrome.alarms.get('megaUnload'))) await chrome.alarms.create('megaUnload', { periodInMinutes: 1 });
}

async function megaUnloadSet(minutes) {
  if (!MEGA_UNLOAD_CHOICES.includes(minutes)) throw new Error('not a choice');
  await chrome.storage.local.set({ megaUnloadMin: minutes });
  await megaUnloadSchedule();
  return { minutes, choices: MEGA_UNLOAD_CHOICES };
}

// When a tab last went silent, in storage.session. Taken at the event; kept only while the setting is on.
const megaSilentPending = {};
function megaNoteSilent(tabId) {
  const at = Date.now();
  megaSilentPending[tabId] = at;
  serial(async () => {
    if (megaSilentPending[tabId] === at) delete megaSilentPending[tabId];
    if (!(await megaUnloadMinutes())) return;
    const { megaSilent = {} } = await chrome.storage.session.get('megaSilent');
    await chrome.storage.session.set({ megaSilent: { ...megaSilent, [tabId]: at } });
  });
}

// Pure: which stashed mega tabs are due. `seen` maps a mega tab id to the time it left the screen.
function megaUnloadDue({ stashIds, backIds, seen, now, minutes }) {
  const back = new Set(backIds);
  return stashIds.filter((id) => !back.has(id) && now - (seen[id] ?? now) >= minutes * 60000);
}

// Windows the product itself hid: megaHidden maps a window id to the mega tab it showed and the time it was minimized. Only the code
// that hides a mega tab writes it (megaUnloadHid), so a window the user minimized themselves is never in it and is never unloaded. Every hide writes a
// fresh time; a click that shows the mega tab, or a tick that finds the window up, drops the record.
async function megaUnloadHid(windowId) {
  const { megaHidden = {} } = await chrome.storage.session.get('megaHidden');
  const s = await sess();
  const ws = s.windowWs[windowId];
  if (!ws || !s.ownWin[windowId] || !(await megaUnloadMinutes())) return;   // inert while the setting is off; a window the product did not open for a mega tab is never recorded
  await chrome.storage.session.set({ megaHidden: { ...megaHidden, [windowId]: { ws, at: Date.now() } } });
}

async function megaUnloadShown(wsId) {
  const { megaHidden = {} } = await chrome.storage.session.get('megaHidden');
  const next = Object.fromEntries(Object.entries(megaHidden).filter(([, r]) => r.ws !== wsId));
  if (Object.keys(next).length !== Object.keys(megaHidden).length) await chrome.storage.session.set({ megaHidden: next });
}

async function megaUnloadTick() {
  const minutes = await megaUnloadMinutes();
  if (!minutes || (await getPending())) return;
  const { stash, mains } = await scan();
  const s = await sess();
  const cfg = await getConfig();
  const { stashedAt = {}, megaSeenAt = {}, megaSilent = {}, megaHidden = {} } = await chrome.storage.session.get(['stashedAt', 'megaSeenAt', 'megaSilent', 'megaHidden']);
  const now = Date.now();
  const named = new Map(cfg.workspaces.map((w) => [w.id, w.name]));
  // A record counts while its window is still minimized, still carries the product's ownership mark and still shows the same mega tab (not a Default-named one)
  const hidden = new Map();
  const records = {};
  for (const w of mains) {
    const r = megaHidden[w.id];
    if (!r || w.state !== 'minimized' || !s.ownWin[w.id] || s.windowWs[w.id] !== r.ws || !named.has(r.ws) || megaIsDefaultName(named.get(r.ws))) continue;
    records[w.id] = r;
    if (!hidden.has(r.ws)) hidden.set(r.ws, { windows: [], at: 0 });
    const h = hidden.get(r.ws);
    h.windows.push(w);
    h.at = Math.max(h.at, r.at);
  }
  // A mega tab without a time (after a browser start) counts from the first look
  const seen = {};
  for (const [ws, w] of stash) if (stashTabsOf(w).length) seen[ws] = stashedAt[ws] ?? megaSeenAt[ws] ?? now;   // an empty stash window is a left-over shell
  const hiddenSeen = Object.fromEntries([...hidden].map(([ws, h]) => [ws, h.at]));
  const back = Object.values(s.prevWs);
  const due = new Set(megaUnloadDue({ stashIds: [...Object.keys(seen), ...Object.keys(hiddenSeen)], backIds: back, seen: { ...seen, ...hiddenSeen }, now, minutes }));
  const recent = (at) => now - at < minutes * 60000;
  const heard = (t) => !t.mutedInfo?.muted && (t.audible || recent(megaSilentPending[t.id] ?? megaSilent[t.id] ?? -Infinity));
  for (const [ws, w] of stash) {
    if (!due.has(ws)) continue;
    for (const t of stashTabsOf(w)) if (!heard(t)) await discard(t);
  }
  // The front tab of a hidden window is the page the user last looked at: it stays loaded
  for (const [ws, h] of hidden) {
    if (!due.has(ws)) continue;
    for (const w of h.windows) {
      const was = new Set(w.tabs.filter((t) => t.discarded).map((t) => t.id));
      for (const t of movableTabsOf(w)) if (!t.active && !isNewTab(t) && !heard(t)) await discard(t);
      // The ids of the tabs this code unloaded: only those are reloaded when Chrome hands the window back with them marked loaded but empty
      const now2 = (await chrome.tabs.query({ windowId: w.id }).catch(() => [])).filter((t) => t.discarded && !was.has(t.id)).map((t) => t.id);
      if (now2.length) { const { megaDiscarded = [] } = await chrome.storage.session.get('megaDiscarded'); await chrome.storage.session.set({ megaDiscarded: [...new Set([...megaDiscarded, ...now2])] }); }
    }
  }
  const keep = Object.fromEntries(Object.entries({ ...megaSilent, ...megaSilentPending }).filter(([, at]) => recent(at)));
  await chrome.storage.session.set({ megaSeenAt: seen, megaSilent: keep, megaHidden: records });
}

// A window that leaves the minimized state by any path (Dock, Cmd-Tab, tab search, a click) is up again: its record ends
function megaUnloadUp(w) {
  if (!w || w.state === 'minimized') return;
  serial(async () => {
    const { megaHidden = {} } = await chrome.storage.session.get('megaHidden');
    if (!megaHidden[w.id]) return;
    const { [w.id]: _gone, ...rest } = megaHidden;
    await chrome.storage.session.set({ megaHidden: rest });
  });
}

// A tab this code unloaded that comes back marked loaded but still empty is reloaded, once
function megaReload(tabId) {
  serial(async () => {
    const { megaDiscarded = [] } = await chrome.storage.session.get('megaDiscarded');
    if (!megaDiscarded.includes(tabId)) return;
    await chrome.storage.session.set({ megaDiscarded: megaDiscarded.filter((id) => id !== tabId) });
    await chrome.tabs.reload(tabId).catch(() => {});
  });
}

if (chrome.alarms?.onAlarm?.addListener) {
  chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'megaUnload') serial(megaUnloadTick); });
  chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
    if (info.audible === false) megaNoteSilent(tabId);
    if (info.discarded === false && tab?.status === 'unloaded') megaReload(tabId);
  });
  chrome.windows.onBoundsChanged?.addListener(megaUnloadUp);
  // A restore from the Dock or Cmd-Tab need not change bounds, but it focuses the window
  chrome.windows.onFocusChanged.addListener((id) => { if (id >= 0) chrome.windows.get(id).then(megaUnloadUp, () => {}); });
  megaUnloadSchedule().catch((e) => console.warn('[megatabs] unload alarm not set', e));
}

MEGA_OPS.megaUnload = (m) => (m.minutes === undefined
  ? megaUnloadMinutes().then((minutes) => ({ minutes, choices: MEGA_UNLOAD_CHOICES }))
  : megaUnloadSet(Number(m.minutes)));
