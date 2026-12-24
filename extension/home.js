// Spaces home: one tile per space (workspace name prefixes plus folders under ~/Spaces), with a cover
// image or a letter. A click switches to that space and closes this tab; the last tile makes a new space
// from a typed name; a double click renames; an image dropped on a tile becomes its cover. Everything
// goes through the `mega` port (megatabs.js). No request leaves the extension: covers arrive from the
// host as data: URLs.

const COVER_MAX = 700 * 1024;
const tilesEl = document.getElementById('tiles');
const noteEl = document.getElementById('note');
const offEl = document.getElementById('files-off');
const setupEl = document.getElementById('setup');
const welcomeEl = document.getElementById('welcome');
const chooseEl = document.getElementById('choose');
let windowId = null;
let tabId = null;
let spaces = [];       // [{ name, megas, folder }]
let current = null;    // the space this window shows
let files = null;      // null until the host has been asked
let folder = null;     // the notes folder picked in this browser, if any: with one, files are not off
const covers = new Map(); // space -> data: URL, or null
let renaming = null;
let adding = false;
let addingMega = false; // a name is being typed for a new mega tab in the space that is shown under "choose"
let typing = null;     // the name field that is being typed in; null as soon as its name is taken or given up
let busy = false;
let choosing = null;   // { space, megas: [{ id, name }] }: a space with no last used mega tab shows its mega tabs to choose from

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

function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'class') n.className = v;
    else n.setAttribute(k, v);
  }
  for (const k of kids) if (k != null) n.append(k);
  return n;
}

function say(text) {
  noteEl.hidden = !text;
  noteEl.textContent = text || '';
}

function showFiles() {
  offEl.hidden = files !== false || !!folder;
  setupEl.hidden = !(files === false && !folder && location.hash === '#setup');
  welcomeEl.hidden = location.hash !== '#welcome';
}

async function load() {
  const r = await mega('spaces', { windowId }).catch(() => null);
  if (!r) return;
  spaces = r.spaces;
  current = r.current;
  files = r.files;
  folder = await MegatabsStorage.folderKeep.load().catch(() => null);
  showFiles();
  render();
  // Covers come one by one, after the tiles are on screen
  for (const s of spaces) {
    if (covers.has(s.name)) continue;
    mega('cover', { space: s.name }).then((c) => {
      covers.set(s.name, c.cover || null);
      if (c.files === false) { files = false; showFiles(); }
      render();
    }).catch(() => covers.set(s.name, null));
  }
}

const letterOf = (name) => [...name.trim()][0]?.toUpperCase() || '?';

async function open(space) {
  if (busy) return;
  busy = true;
  say('');
  try {
    // Shows the space's LAST USED mega tab and closes this tab. A space with none is not switched to its first mega tab
    // (and no "Main" is made): its mega tabs are listed here to choose from, as in the panel.
    const r = await mega('swapSpace', { windowId, space, closeTab: tabId });
    choosing = r?.wsId ? null : { space, megas: r?.megas || [] };
    addingMega = false;
    chooseEl.replaceChildren();
    render();
    if (choosing) chooseEl.querySelector('button')?.focus();
  } catch (e) {
    say(e.message);
  }
  busy = false;
}

async function create(name) {
  adding = false;
  if (busy) return;
  busy = true;
  say('');
  try {
    const r = await mega('newSpace', { windowId, name, closeTab: tabId });
    if (r?.files === false) { files = false; showFiles(); }
  } catch (e) {
    say(e.message);
    render();
  }
  busy = false;
}

// A new mega tab in the space chosen here: it is made, shown, and this tab closes
async function createMega(space, name) {
  addingMega = false;
  if (busy) return;
  busy = true;
  say('');
  try {
    await mega('newMega', { windowId, space, name, closeTab: tabId });
  } catch (e) {
    say(e.message);
    render();
  }
  busy = false;
}

async function rename(from, to) {
  renaming = null;
  say('');
  try {
    const r = await mega('renameSpace', { space: from, to });
    if (covers.has(from)) { covers.set(r.space, covers.get(from)); covers.delete(from); }
    if (r?.files === false) { files = false; showFiles(); }
  } catch (e) {
    say(e.message);
  }
  await load();
}

// An image dropped on a tile: saved as the space's cover through the host (at most 700 KB)
async function dropCover(space, file) {
  const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[file?.type];
  if (!ext) return say(tr('coverType'));
  if (file.size > COVER_MAX) return say(tr('coverBig'));
  // base64 of the file's bytes, in chunks the string functions can take
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const data = btoa(bin);
  say('');
  try {
    const r = await mega('putCover', { space, data: `data:${file.type};base64,${data}` });
    if (r.files === false) { files = false; showFiles(); return say(tr('coverNotSaved')); }
    covers.set(space, r.cover || null);
  } catch (e) {
    say(e.message);
  }
  render();
}

function nameInput(placeholder, initial, onDone, onCancel) {
  const input = el('input', { class: 'inline', placeholder, 'aria-label': placeholder });
  input.value = initial || '';
  typing = input;
  let done = false;
  const finish = (save) => {
    if (done) return;
    done = true;
    if (typing === input) typing = null;
    const v = input.value.trim();
    if (save && v) onDone(v);
    else { onCancel(); render(); }
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') finish(true);
    if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
  Promise.resolve().then(() => { input.focus(); input.select(); });
  return input;
}

function tile(s) {
  if (renaming === s.name) {
    return el('div', { class: 'tile' },
      el('span', { class: 'cover' }, el('span', { class: 'letter', 'aria-hidden': 'true' }, letterOf(s.name))),
      el('span', { class: 'label' }, nameInput(tr('spaceName'), s.name, (v) => rename(s.name, v), () => { renaming = null; })));
  }
  const cover = covers.get(s.name);
  const t = el('button', {
    class: 'tile' + (s.name === current ? ' current' : ''), type: 'button', 'data-space': s.name,
    'aria-current': s.name === current ? 'true' : null,
    // the name comes from the visible text (name and count); the count in words is the description
    'aria-description': s.megas ? plural(s.megas, 'megaTabs') : null,
    title: tr('tileOpen', s.name),
    onclick: () => open(s.name),
    ondblclick: () => { renaming = s.name; render(); },
    onkeydown: (e) => { if (e.key === 'F2') { e.preventDefault(); renaming = s.name; render(); } },
    ondragover: (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); t.classList.add('drop'); } },
    ondragleave: () => t.classList.remove('drop'),
    ondrop: (e) => { e.preventDefault(); t.classList.remove('drop'); dropCover(s.name, e.dataTransfer?.files?.[0]); },
  },
    el('span', { class: 'cover' }, cover ? el('img', { src: cover, alt: '' }) : el('span', { class: 'letter', 'aria-hidden': 'true' }, letterOf(s.name))),
    el('span', { class: 'label' },
      el('span', { class: 'name' }, s.name), ' ',
      s.megas ? el('span', { class: 'count' }, String(s.megas)) : null));
  return t;
}

// The mega tabs of a space that has no last used one: pick one to show it (the page closes), nothing opens by itself
function drawChoose() {
  if (addingMega && chooseEl.querySelector('input.inline')) return;   // a name is being typed: a redraw would take it away
  const c = choosing && spaces.some((s) => s.name === choosing.space) ? choosing : null;
  if (!c) { choosing = null; addingMega = false; }
  chooseEl.hidden = !c;
  if (!c) return chooseEl.replaceChildren();
  const megas = c.megas;
  chooseEl.replaceChildren(
    el('h2', { id: 'choose-title' }, c.space),
    el('p', { class: 'dim' }, megas.length ? tr('pickMega') : tr('noMegas')),
    ...megas.map((m) => el('button', {
      class: 'quiet choice', type: 'button', 'data-id': m.id,
      onclick: async () => {
        if (busy) return;
        busy = true;
        say('');
        try { await mega('showMega', { windowId, wsId: m.id, closeTab: tabId }); } catch (e) { say(e.message); }
        busy = false;
      },
    }, m.name)),
    addingMega
      ? nameInput(tr('newMegaName'), '', (v) => createMega(c.space, v), () => { addingMega = false; })
      : el('button', { class: 'quiet add-mega', type: 'button', onclick: () => { addingMega = true; render(); } }, tr('newMega')));
}

function render() {
  // A redraw now (a cover that arrived, the list of spaces) would take the field away and save the half-typed name.
  // The end of typing draws again. A field whose name was already sent does not count: it may be on the page for a moment.
  if (typing?.isConnected) return;
  const key = document.activeElement?.dataset?.space;
  drawChoose();
  tilesEl.replaceChildren(...spaces.map(tile));
  if (adding) {
    tilesEl.append(el('div', { class: 'tile new' },
      el('span', { class: 'cover' }, nameInput(tr('newSpaceName'), '', create, () => { adding = false; })),
      el('span', { class: 'label' }, tr('tileTypeName'))));
  } else {
    tilesEl.append(el('button', {
      class: 'tile new', type: 'button', 'aria-label': tr('tileLabel', tr('newSpaceAria'), tr('tileNewHint')), title: tr('tileNewTitle'),
      onclick: () => { adding = true; render(); },
    },
      el('span', { class: 'cover' }, el('span', { class: 'letter', 'aria-hidden': 'true' }, '+')),
      el('span', { class: 'label' }, tr('tileNewHint'))));
  }
  if (key) tilesEl.querySelector(`[data-space="${CSS.escape(key)}"]`)?.focus();
}

// The notes page of the space shown now, with the card that takes it from "no folder" to "the AI wrote" (connect-ai.js)
document.getElementById('welcome-ai').addEventListener('click', async () => {
  if (!spaces.length) await load(); // pressed before the spaces came
  const space = current || spaces[0]?.name;
  if (space) location.assign(`board.html?space=${encodeURIComponent(space)}&connect=1`);
});
document.getElementById('open-setup').addEventListener('click', () => {
  location.hash = '#setup';
  showFiles();
});
// A Store install has no helper: the folder is picked here, and the notes page works in it
document.getElementById('setup-choose').addEventListener('click', async () => {
  if (!(await MegatabsListActions.changeFolder(MegatabsStorage.folderKeep))) return; // closed the picker
  folder = await MegatabsStorage.folderKeep.load().catch(() => null);
  showFiles();
  if (!folder) return;
  // The notes page this one was opened from (Set up on it opens this page) goes on by itself (board.js, megaFolderAt) and comes to the front. With none
  // open, a new tab: leaving this page could lose the browser yes to the folder
  let space = current || spaces[0]?.name || 'Me';
  const board = chrome.runtime.getURL('board.html');
  const spaceOf = (url) => (url?.startsWith(board) ? new URL(url).searchParams.get('space') : null);
  try { space = spaceOf(window.opener?.location.href) || space; } catch { /* opened by another page */ }
  const open = (await chrome.tabs.query({})).find((t) => spaceOf(t.url) === space);
  if (!open) return void chrome.tabs.create({ url: `board.html?space=${encodeURIComponent(space)}` });
  await chrome.tabs.update(open.id, { active: true });
  await chrome.windows.update(open.windowId, { focused: true });
});
async function lookForHelper() {
  const note = document.getElementById('retry-note');
  note.textContent = tr('retryChecking');
  covers.clear(); // a cover asked while there was no helper is asked again
  await load();
  note.textContent = files ? tr('retryOn') : tr('retryOff');
  if (files) setupEl.hidden = true;
}
document.getElementById('retry').addEventListener('click', async () => {
  if (hasNative()) return lookForHelper();
  if (!(await askNative())) document.getElementById('retry-note').textContent = tr('retryOff'); // a yes is heard below
});
chrome.permissions.onAdded.addListener(() => lookForHelper());
window.addEventListener('hashchange', showFiles);

(async () => {
  localize();
  // The panel shortcut as Chrome has it set (the user can change it); none set → the toolbar icon only
  const key = (await chrome.commands.getAll().catch(() => [])).find((c) => c.name === 'toggle-panel')?.shortcut;
  document.getElementById('welcome-open').textContent = key ? tr('welcomeOpenKey', key) : tr('welcomeOpen');
  welcomeEl.hidden = location.hash !== '#welcome';
  document.getElementById('setup-text').replaceChildren(...trNodes('homeSetupText', el('code', {}, '~/Spaces'), el('code', {}, installCommand())));
  windowId = Number(new URLSearchParams(location.search).get('window')) || (await chrome.windows.getCurrent()).id;
  tabId = (await chrome.tabs.getCurrent())?.id ?? null;
  render();
  await load();
  // New or renamed mega tabs change the tiles
  let timer;
  chrome.storage.onChanged.addListener((changes, area) => {
    // A notes folder picked on any page: "Files are off" goes at once. Only the line: a name being typed on a tile is not redrawn
    if (area === 'local' && changes.megaFolderAt) MegatabsStorage.folderKeep.load().then((h) => { folder = h; showFiles(); }, () => {});
    if (area !== 'local' || !changes.workspaces) return;
    clearTimeout(timer);
    timer = setTimeout(() => { if (!renaming && !adding && !addingMega) load(); }, 300);
  });
  setInterval(() => { if (!chrome.runtime?.id) location.reload(); }, 1000);
})();
