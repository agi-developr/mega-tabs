// Mega tabs settings: the plan (free or Pro, billing.js), the edge rail (on or off, the side, the size or hidden), the panel's how-it-works line, the automatic backup file, export and import.
// background.js answers { ok, result } or { ok: false, error }; edge.js answers on the `mega` port.
const $ = (id) => document.getElementById(id);
let origins = null;   // the host permission Edge reveal needs, as edge.js names it

const send = (msg) =>
  chrome.runtime.sendMessage(msg).then((r) => {
    if (!r?.ok) throw new Error(r?.error || tr('noAnswer'));
    return r.result;
  });

const mega = (type, args = {}) =>
  new Promise((resolve, reject) => {
    const port = chrome.runtime.connect({ name: 'mega' });
    let done = false;
    port.onMessage.addListener((m) => {
      done = true;
      port.disconnect();
      if (m?.ok) resolve(m.result);
      else reject(Object.assign(new Error(m?.error || tr('noAnswer')), { code: m?.code }));
    });
    port.onDisconnect.addListener(() => { if (!done) reject(new Error(tr('noAnswer'))); });
    port.postMessage({ id: 1, type, ...args });
  });

const say = (id, text) => { $(id).textContent = text; };
const side = () => document.querySelector('input[name="side"]:checked')?.value || 'left';
const size = () => document.querySelector('input[name="size"]:checked')?.value || 'm';

// ---------------------------------------------------------------- Plan

// i18n-keys: planFree planPro planOwner
function showPlan(s) {
  say('plan-status', tr(s.open ? 'planOwner' : s.paid ? 'planPro' : 'planFree'));
  const sells = !s.open;
  $('plan-test').hidden = s.mode !== 'mock';
  $('plan-actions').hidden = !sells;
  $('plan-upgrade').hidden = !sells || s.paid;
  $('plan-manage').hidden = !sells || !s.paid;
  $('plan-login').hidden = !sells || s.paid;
  say('plan-note', s.error || '');
}
const loadPlan = (fresh = false) => send({ type: 'billingState', fresh }).then(showPlan);

// After a payment page opens, ask again each time this page comes back into view, and every 3 s for 10 minutes while
// it is in view, so Pro shows without a reload once the provider has the payment.
let planWatch = 0;
function watchPlan() {
  clearInterval(planWatch);
  const until = Date.now() + 10 * 60 * 1000;
  planWatch = setInterval(() => {
    if (Date.now() > until) { clearInterval(planWatch); return; }
    if (document.visibilityState === 'visible') loadPlan(true).catch(() => {});
  }, 3000);
}
document.addEventListener('visibilitychange', () => { if (planWatch && document.visibilityState === 'visible') loadPlan(true).catch(() => {}); });
for (const [id, page] of [['plan-upgrade', 'pay'], ['plan-manage', 'pay'], ['plan-login', 'login']]) {
  $(id).addEventListener('click', () => {
    send({ type: 'billingOpen', page }).then(watchPlan).catch((err) => say('plan-note', String(err.message || err).replace(/^Error: /, '')));
  });
}

// ---------------------------------------------------------------- Edge rail

function showEdge(s) {
  origins = s.origins;
  $('edge-on').checked = s.on;
  for (const r of document.querySelectorAll('input[name="side"]')) r.checked = r.value === s.side;
  for (const r of document.querySelectorAll('input[name="size"]')) r.checked = r.value === s.size;
  // Only the hidden rail and the drawer need saying how to get them; the others are at the edge to see
  say('edge-note', s.on && (s.size === 'hidden' || s.size === 'drawer') ? tr(s.side === 'right' ? 'edgeOnRight' : 'edgeOnLeft') : '');
}

async function loadEdge() {
  showEdge(await mega('edgeState'));
}

// Chrome shows its permission question only for a click, so the request is the first thing the click does
$('edge-on').addEventListener('change', (e) => {
  const on = e.target.checked;
  if (on && !origins) { e.target.checked = false; return; }   // not read yet
  const ask = on ? chrome.permissions.request({ origins }) : Promise.resolve(true);
  ask
    .then((granted) => {
      if (!granted) throw new Error(tr('edgeDenied'));
      return mega('setEdge', { on, side: side(), size: size() });
    })
    .then(showEdge)
    .catch(async (err) => {
      await loadEdge().catch(() => {});   // the box shows what is true
      say('edge-note', String(err.message || err));
    });
});

for (const r of document.querySelectorAll('input[name="side"], input[name="size"]')) {
  r.addEventListener('change', () => {
    // The side and size are kept even while it is off; pages follow them without a reload
    mega('setEdge', { on: $('edge-on').checked, side: side(), size: size() }).then(showEdge).catch((err) => say('edge-note', String(err.message || err)));
  });
}

// ---------------------------------------------------------------- Panel

// The dim "how this works" line under the current mega tab: on unless he turns it off (the panel reads `megaShowHow`)
$('how-on').addEventListener('change', (e) => { chrome.storage.local.set({ megaShowHow: e.target.checked }); });
async function loadPanel() {
  $('how-on').checked = (await chrome.storage.local.get('megaShowHow')).megaShowHow !== false;
}

// ---------------------------------------------------------------- Memory

const unloadText = (m) => (!m ? tr('unloadNever') : m === 60 ? tr('unloadHour') : tr('unloadMinutes', m));
function showUnload(r) {
  const sel = $('mega-unload');
  sel.replaceChildren(...r.choices.map((m) => Object.assign(document.createElement('option'), { value: String(m), textContent: unloadText(m) })));
  sel.value = String(r.minutes);
}
$('mega-unload').addEventListener('change', (e) => {
  mega('megaUnload', { minutes: Number(e.target.value) }).then(showUnload).catch(() => mega('megaUnload').then(showUnload).catch(() => {}));
});

// ---------------------------------------------------------------- Backup

const autoLabel = (d) => tr(!d ? 'backupNever' : d === 1 ? 'backupDaily' : 'backupWeekly');
const when = (t) => new Date(t).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });

function showAuto(a) {
  const sel = $('auto');
  sel.replaceChildren(...a.choices.map((d) => Object.assign(document.createElement('option'), { value: String(d), textContent: autoLabel(d) })));
  sel.value = String(a.days);
  const lines = [];
  if (a.days) lines.push(tr('backupKept', a.keep, a.dir));
  if (a.last?.state === 'complete') lines.push(tr('backupLast', when(a.last.at)));
  if (a.error) lines.push(a.error.message);
  say('auto-note', lines.join(' '));
}

$('auto').addEventListener('change', (e) => {
  say('auto-note', tr('backupSaving'));
  send({ type: 'autoBackup', days: Number(e.target.value) }).then(showAuto).catch((err) => say('auto-note', String(err.message || err)));
});

// ---------------------------------------------------------------- Export and import

$('export').addEventListener('click', async () => {
  try {
    const data = await send({ type: 'export' });
    const blob = new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `mega-tabs-${data.exported.slice(0, 10)}.json`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    const tabs = data.workspaces.reduce((n, w) => n + w.tabs.length, 0);
    say('data-note', tr('exportSaved', a.download, plural(data.workspaces.length, 'megaTabs'), plural(tabs, 'tabs')));
  } catch (e) {
    say('data-note', tr('exportFail', String(e.message || e)));
  }
});

$('import').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const r = await send({ type: 'import', text: await file.text(), mode: 'merge' });
    say('data-note', r.created || r.added
      ? tr('importAdded', plural(r.created, 'megaTabs'), plural(r.added, 'tabs'), file.name)
      : tr('importNothing', file.name));
  } catch (err) {
    say('data-note', tr('importFail', String(err.message || err).replace(/^Error: /, '')));
  }
});

// ---------------------------------------------------------------- Start

(async () => {
  localize();
  await Promise.all([
    loadEdge().catch((e) => say('edge-note', String(e.message || e))),
    loadPanel().catch(() => {}),
    mega('megaUnload').then(showUnload).catch(() => {}),
    loadPlan().catch((e) => say('plan-note', String(e.message || e))),
    send({ type: 'autoBackupState' }).then(showAuto).catch((e) => say('auto-note', String(e.message || e))),
  ]);
  // After the extension reloads itself in development, this page's connection is gone: reload it.
  setInterval(() => { if (!chrome.runtime?.id) location.reload(); }, 1000);
})();
