// AI asks on the toolbar icon: the helper knows which asks wait, and the icon shows the count, so an ask is seen with
// the panel closed. The panel itself draws the cards (sidepanel.js).
// Path 1: one long-lived native port. The helper process stays up, watches the asks file and pushes { type: 'askcount', count };
// an open native port also keeps this worker alive (Chrome docs, service-worker lifecycle: "Connecting to a native messaging host
// using runtime.connectNative will keep a service worker alive"). Path 2, the fallback when the port cannot open: a poll.
// Asks use the badge only when no failed-tab count or full-storage mark is there (icons.js: errors come first).

const ASK_HOST_NAME = 'com.megatabs.board';
const ASK_POLL_MS = 4000;
const ASK_IDLE_EVERY = 8;        // fallback poll, idle: one poll in this many ticks
const ASK_FAST_MS = 2 * 60 * 1000; // fallback poll: every tick while asks wait or for this long after the panel was used
let askCount = 0;
let askMisses = 0;
let askTick = 0;
let askFastUntil = 0;
let askPort = null;
let askPortLive = false;         // the port has delivered a count: the poll is not needed
let askPortBackoff = 1000;

async function setAskCount(n) {
  if (n === askCount) return;
  askCount = n;
  await updateAllIcons();
}

// The panel asking for its state marks "in use" (background.js 'state'); only the fallback poll cares
function askKick() { askFastUntil = Date.now() + ASK_FAST_MS; }

// Whether this fallback tick polls
function askPollDue(tick, now = Date.now()) {
  if (askPortLive) return false;
  if (askCount > 0 || now < askFastUntil) return askMisses < 3 || tick % ASK_IDLE_EVERY === 0;
  return tick % ASK_IDLE_EVERY === 0;
}

// Reads the waiting asks once (the fallback). Returns true when the helper answered.
async function pollAsks() {
  let n = null;
  try {
    const r = await sendNative(ASK_HOST_NAME, { type: 'roomasks' });
    if (r && !r.error && Array.isArray(r.asks)) n = r.asks.length;
  } catch { /* no helper, or an older one: no asks */ }
  if (n === null) { askMisses++; return false; }
  askMisses = 0;
  await setAskCount(n);
  return true;
}

// The one port. A closed port is reopened with a growing wait (1 s up to 60 s); an older helper that does not know the
// subscription never pushes, so askPortLive stays false and the poll carries on.
function openAskPort() {
  if (askPort || !hasNative()) return;
  let p;
  try { p = chrome.runtime.connectNative(ASK_HOST_NAME); } catch { askPortLive = false; return; }
  askPort = p;
  p.onMessage.addListener((m) => {
    if (m?.type !== 'askcount' || !Number.isInteger(m.count)) return;
    askPortLive = true;
    askPortBackoff = 1000;
    setAskCount(m.count);
  });
  p.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    askPort = null;
    askPortLive = false;
    const wait = askPortBackoff;
    askPortBackoff = Math.min(askPortBackoff * 2, 60000);
    if (typeof setTimeout === 'function') setTimeout(openAskPort, wait);
  });
  try { p.postMessage({ type: 'asksub', id: 1 }); } catch { /* the disconnect handler reopens */ }
}

// Only where timers repeat (the real worker); the test browser has none and calls these itself. Without the helper's
// permission nothing starts; a later yes starts it (below).
let askTimer = null;
function startAskPoll() {
  if (typeof setInterval !== 'function' || askTimer !== null || !hasNative()) return;
  openAskPort();
  pollAsks();
  askTimer = setInterval(() => {
    askTick++;
    if (!askPort) openAskPort();
    if (askPollDue(askTick)) pollAsks();
  }, ASK_POLL_MS);
}
globalThis.chrome?.permissions?.onAdded?.addListener(() => startAskPoll());
// The worker had no connectNative when it started and still has none after the yes: the extension starts again, as for a new build
// (checkBuild in megatabs.js).
onNativeMissing(async () => {
  await chrome.storage.local.set({ helperAgain: true });
  if (typeof snapshot === 'function') await Promise.race([serial(() => snapshot()), new Promise((r) => setTimeout(r, 1500))]).catch((e) => console.warn('[megatabs] tabs not saved before the reload', e));
  chrome.runtime.reload();
});
async function reopenSetup() {
  const { helperAgain } = await chrome.storage.local.get('helperAgain');
  if (!helperAgain) return;
  await chrome.storage.local.remove('helperAgain');
  await chrome.tabs.create({ url: chrome.runtime.getURL('home.html#setup') });
}
