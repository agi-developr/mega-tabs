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

async function megaUnloadTick() {
  const minutes = await megaUnloadMinutes();
  if (!minutes || (await getPending())) return;
  const { stash } = await scan();
  const s = await sess();
  const { stashedAt = {}, megaSeenAt = {}, megaSilent = {} } = await chrome.storage.session.get(['stashedAt', 'megaSeenAt', 'megaSilent']);
  const now = Date.now();
  // A mega tab without a time (after a browser start) counts from the first look
  const seen = {};
  for (const ws of stash.keys()) seen[ws] = stashedAt[ws] ?? megaSeenAt[ws] ?? now;
  const due = new Set(megaUnloadDue({ stashIds: [...stash.keys()], backIds: Object.values(s.prevWs), seen, now, minutes }));
  const recent = (at) => now - at < minutes * 60000;
  const heard = (t) => !t.mutedInfo?.muted && (t.audible || recent(megaSilentPending[t.id] ?? megaSilent[t.id] ?? -Infinity));
  for (const [ws, w] of stash) {
    if (!due.has(ws)) continue;
    for (const t of stashTabsOf(w)) if (!heard(t)) await discard(t);
  }
  const keep = Object.fromEntries(Object.entries({ ...megaSilent, ...megaSilentPending }).filter(([, at]) => recent(at)));
  await chrome.storage.session.set({ megaSeenAt: seen, megaSilent: keep });
}

if (chrome.alarms?.onAlarm?.addListener) {
  chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'megaUnload') serial(megaUnloadTick); });
  chrome.tabs.onUpdated.addListener((tabId, info) => { if (info.audible === false) megaNoteSilent(tabId); });
  megaUnloadSchedule().catch((e) => console.warn('[megatabs] unload alarm not set', e));
}

MEGA_OPS.megaUnload = (m) => (m.minutes === undefined
  ? megaUnloadMinutes().then((minutes) => ({ minutes, choices: MEGA_UNLOAD_CHOICES }))
  : megaUnloadSet(Number(m.minutes)));
