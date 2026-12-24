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
  $('plan').hidden = !s; // null: a copy without payment code (the Store build)
  if (!s) return;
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

$('how-on').addEventListener('change', (e) => { chrome.storage.local.set({ megaShowHow: e.target.checked }); });
// The reader strip: a note opens with its open to-dos and questions on top and its sections folding. Off unless
// the user turns it on; the reader (board.js) reads storage.local megaReader = { strip }
$('reader-strip').addEventListener('change', async (e) => {
  const { megaReader } = await chrome.storage.local.get('megaReader');
  chrome.storage.local.set({ megaReader: { ...(megaReader && typeof megaReader === 'object' ? megaReader : {}), strip: e.target.checked } });
});
async function loadPanel() {
  const kept = await chrome.storage.local.get(['megaShowHow', 'megaReader']);
  $('how-on').checked = kept.megaShowHow !== false;
  $('reader-strip').checked = kept.megaReader?.strip === true;
}

// ---------------------------------------------------------------- Space colours

// The colour and the label of each space (the panel's colour dot and its card used to hold this; with the panel switch on
// the dot is not drawn). The same five hues, the same storage (setSpaceStyle) and the same suggestions as the card; the
// space's own name is the row's label. Arrow keys move along the colours and pick (a radio group), one stop in the tab order.
const HUES = ['blue', 'green', 'amber', 'rose', 'violet', 'none'];
const HUE_TEXT = { blue: 'colorBlue', green: 'colorGreen', amber: 'colorAmber', rose: 'colorRose', violet: 'colorViolet', none: 'colorNone' };
const MOOD_TEXT = { blue: 'moodWork', green: 'moodLearn', amber: 'moodRest' };
const hueOf = (styles, name) => (HUES.includes(styles?.[name]?.color) && styles[name].color !== 'none' ? styles[name].color : 'none');
let wantFocus = null;   // the swatch just picked ({ space, sel, token }): focus goes there whichever redraw comes last
let colorsSeq = 0;      // the newest redraw wins: an older one that finishes later draws nothing
// Where the focus is inside the colour rows, as a place that survives a redraw: the space and which control of its row
function focusIn(box) {
  const a = document.activeElement;
  const row = a && box.contains(a) ? a.closest('.space-color') : null;
  if (!row) return null;
  if (a.classList.contains('sw')) return { space: row.dataset.space, sel: `.sw[data-pick="${a.dataset.pick}"]` };
  if (a.classList.contains('mood-input')) return { space: row.dataset.space, sel: '.mood-input', value: a.value, start: a.selectionStart, end: a.selectionEnd };
  return null;
}
async function loadColors() {
  const seq = ++colorsSeq;
  const [{ styles }, info, kept, aiOn] = await Promise.all([
    mega('spaceStyles'),
    mega('spaces').catch(() => ({ spaces: [] })),
    chrome.storage.local.get('workspaces'),
    fetch(chrome.runtime.getURL('ai-tab.json'), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => j?.on === true).catch(() => false),
  ]);
  if (seq !== colorsSeq) return;
  const names = [];
  for (const w of Array.isArray(kept.workspaces) ? kept.workspaces : []) {
    const i = typeof w?.name === 'string' ? w.name.indexOf(' · ') : -1;
    if (i > 0 && !names.includes(w.name.slice(0, i).trim())) names.push(w.name.slice(0, i).trim());
  }
  // the AI space is a folder only the AI tab uses: with ai-tab off it is not a space of the panel (same rule as its rail)
  for (const x of info?.spaces || []) if (x?.name && !names.includes(x.name) && (aiOn || x.name !== 'AI')) names.push(x.name);
  const box = $('space-colors');
  // read when the rows are replaced, not when the redraw was asked: a Tab out of a label box has moved on by then
  const focus = wantFocus || focusIn(box);
  box.replaceChildren(...names.map((name) => {
    const now = hueOf(styles, name);
    const row = document.createElement('div');
    row.className = 'row space-color';
    row.dataset.space = name;
    const label = Object.assign(document.createElement('span'), { className: 'nm', textContent: name });
    const sw = document.createElement('div');
    sw.className = 'swatches';
    sw.setAttribute('role', 'radiogroup');
    sw.setAttribute('aria-label', tr('spaceColor') + ': ' + name);
    const pick = (h) => {
      const mine = { space: name, sel: `.sw[data-pick="${h}"]`, token: {} };
      wantFocus = mine;
      const done = () => { if (wantFocus === mine) wantFocus = null; };   // a newer pick keeps its own target
      return mega('setSpaceStyle', { space: name, color: h === 'none' ? '' : h }).then(() => loadColors()).then(done, done);
    };
    HUES.forEach((h, i) => {
      const bt = document.createElement('button');
      bt.type = 'button';
      bt.className = 'sw' + (h === 'none' ? ' none' : '');
      bt.setAttribute('role', 'radio');
      bt.dataset.pick = h;
      if (h !== 'none') bt.dataset.hue = h;
      bt.setAttribute('aria-checked', String(h === now));
      bt.tabIndex = h === now ? 0 : -1;
      bt.title = tr(HUE_TEXT[h]);
      bt.setAttribute('aria-label', tr(HUE_TEXT[h]));
      bt.addEventListener('click', () => pick(h));
      bt.addEventListener('keydown', (e) => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        const rtl = document.documentElement.dir === 'rtl' && (e.key === 'ArrowRight' || e.key === 'ArrowLeft') ? -1 : 1;
        pick(HUES[(i + step * rtl + HUES.length) % HUES.length]);
      });
      sw.append(bt);
    });
    // The label shown beside the name in the panel: the suggestion of the colour until the user's own is typed (as the card did)
    const suggestion = MOOD_TEXT[now] ? tr(MOOD_TEXT[now]) : '';
    const input = Object.assign(document.createElement('input'), { className: 'inline mood-input', type: 'text', maxLength: 24, placeholder: tr('moodLabel') });
    input.setAttribute('aria-label', tr('moodLabel') + ': ' + name);
    input.value = typeof styles?.[name]?.label === 'string' ? styles[name].label : suggestion;
    input.addEventListener('change', () => {
      const v = input.value.trim();
      mega('setSpaceStyle', { space: name, label: v && v === suggestion ? null : v }).then(() => loadColors()).catch(() => {});
    });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
    row.append(label, sw, input);
    return row;
  }));
  const back = focus && box.querySelector(`.space-color[data-space="${CSS.escape(focus.space)}"] ${focus.sel}`);
  if (!back) return;
  back.focus();
  if ('value' in focus) { back.value = focus.value; back.setSelectionRange(focus.start, focus.end); }   // what is being typed stays
}
// Changes made elsewhere (the panel, another settings page) show here; never while a label is being typed
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !('spaceStyle' in changes || 'workspaces' in changes)) return;
  if (document.activeElement?.matches?.('.space-color input')) return;
  loadColors().catch(() => {});
});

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
    loadColors().catch(() => {}),
    mega('megaUnload').then(showUnload).catch(() => {}),
    loadPlan().catch((e) => say('plan-note', String(e.message || e))),
    send({ type: 'autoBackupState' }).then(showAuto).catch((e) => say('auto-note', String(e.message || e))),
  ]);
  // After the extension reloads itself in development, this page's connection is gone: reload it.
  setInterval(() => { if (!chrome.runtime?.id) location.reload(); }, 1000);
})();
