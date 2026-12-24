// Board: two rooms on the plain files of one space (?space=Name). Notes reads and edits the .md
// files: a calm list on the left (the space's own notes, then one quiet group per mega tab folder), the
// selected file on the right, shown rendered; "Edit" (or E) turns the same pane into an editor of the same
// text, "Done" (or Esc) goes back. Canvas (canvas-room.js) shows the .canvas files as a React Flow board.
// The files are ~/Spaces/<space>/*.md and *.canvas themselves (and one folder level below), listed, read,
// saved, renamed, trashed, searched and watched through ONE storage interface (storage.js): the native
// helper when it is installed, else a folder the user picks once. A save by the user or by Claude Code never reloads
// this page or the extension.
//
// Reused, not written here: marked (MIT) renders markdown, DOMPurify (Apache-2.0/MPL-2.0) cleans it,
// OverType (MIT) is the editor. It edits the raw text (a textarea under a styled layer), so the file
// is never rebuilt from a document model. No network: remote images are dropped, no request is made.

const HOST = 'com.megatabs.board';
const SAVE_MS = 500; // quiet time after typing before the file is saved
const UNDO_MS = 10000; // how long "Deleted · Undo" stays

const space = new URLSearchParams(location.search).get('space') || '';
// ?compact=1: the Board inside the side panel's frame, about 292 px wide. The space's name is left out (the panel shows
// it), the file list becomes a slim picker at the top, and the note and the canvas get the full width.
const compact = new URLSearchParams(location.search).get('compact') === '1';
if (compact) document.body.classList.add('compact');
const pickEl = document.getElementById('pick');
const rootEl = document.getElementById('list');
const listEl = document.getElementById('files');
const docEl = document.getElementById('doc');
const bannerEl = document.getElementById('banner');
const alertEl = document.getElementById('alert');
const toastEl = document.getElementById('toast');
const whereEl = document.getElementById('where');
const searchEl = document.getElementById('search');
const newBtn = document.getElementById('new');
let files = [];     // [{ key, file, folder?, kind, title, mtime, size, hash, path, unreadable? }]: the .md files of this space and its folders
let canvases = [];  // the same for its .canvas files
let listWhole = true; // false when the space has more files than the storage lists
let groups = [];    // the names of the one-level folders, in order
let place = space; // the name of the space's folder: without the helper a renamed space keeps the one it had (storage.js place)
let spaceDir = '';  // the folder's absolute path, as the host reports it ('' for a picked folder)
let folder = true;  // false when ~/Spaces/<space> does not exist
let maxBytes = 0;   // the biggest file the storage takes: read from its ping/list, never written here
let canOpen = false; // the host can open a file in the system's own app (its ping lists `open`); a picked folder cannot
let store = null;   // the storage in use: the native host or the picked folder (storage.js)
let fromLast = false; // the room was taken from "the file last open here", not from the address
let room = roomOf(decodeURIComponent(location.hash.slice(1))); // 'notes' or 'canvas'
let current = '';   // key of the file shown (in the room that is open)
let doc = null;     // the open note, see openFile()
let renaming = ''; // key of the file being renamed: its change pushes are not read as "removed"
const canvasEl = document.getElementById('canvas');
const roomBtns = { notes: document.getElementById('room-notes'), canvas: document.getElementById('room-canvas') };
// The list actions themselves (what a click does to the files) live in list-actions.js, shared with the side panel; this page draws
const LA = MegatabsListActions;
const keyOf = LA.keyOf;
const find = (key, list = files) => list.find((x) => x.key === key);
// What a request about one file carries: the space, its folder (when it sits in one) and its name
const ref = (f) => LA.refOf(space, f);
const plainName = LA.plainName;

// The address hash is the open file's key (Folder/name.md); a name ending in .canvas means the Canvas room
function roomOf(hash) {
  return /\.canvas$/i.test(hash) || hash === ':canvas' ? 'canvas' : 'notes';
}

// The storage lists both kinds of file (LA.splitFiles); each room keeps its own
function setFiles(r) {
  const s = r; // already split by LA.splitFiles
  groups = s.groups;
  listWhole = s.whole;
  files = s.files;
  canvases = s.canvases;
  if (s.dir) spaceDir = s.dir;
  if (s.max) maxBytes = s.max;
}

localize();
document.title = space ? tr('boardTitle', space) : tr('board');
document.getElementById('space-name').textContent = space || tr('board');

function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'class') n.className = v;
    else n.setAttribute(k, v);
  }
  for (const k of kids) if (k != null) n.append(k);
  return n;
}

// ---------------------------------------------------------------- Storage connection

let retry = null;
let hostStore = null;
const ownHashes = new Set();
// Every open notes page tells the others what it saved: an edit in the side panel or a second window is the person's, not another app's
const ownChannel = new BroadcastChannel('megatabs-own-saves');
ownChannel.onmessage = (e) => ownHashes.add(e.data);

// One request to whichever storage is in use; the canvas bundle calls this too
function call(type, args = {}) {
  if (!store) return Promise.reject(Object.assign(new Error('The Board storage is not connected'), { code: 'offline' }));
  return store.call(type, args).then((r) => {
    if (r?.hash && (type === 'write' || type === 'create')) { // what the person wrote here, so the card never calls it another app's
      ownHashes.add(r.hash);
      ownChannel.postMessage(r.hash);
    }
    return r;
  });
}

function onPush(msg) {
  if (msg && msg.type === 'changed' && msg.space === space) onChanged(msg).catch(() => {});
}

// A dim line at the top; `kids` are text and buttons
function banner(...kids) {
  bannerEl.hidden = !kids.length;
  bannerEl.replaceChildren(...kids);
}

// A refused save is said once, plainly, where the user is looking: not a dim word in a corner
function alertBar(text, ...actions) {
  alertEl.hidden = !text;
  alertEl.replaceChildren(...(text ? [el('span', {}, text), ...actions] : []));
}

// "Open": asks the host to open one file in the app the system has for it. Only with the host: a picked folder can
// start nothing, so there is no control (openControl gives null). `name` is "file" or "Folder/file".
async function openDefault(name) {
  const parts = String(name).split('/');
  if (!canOpen || parts.length > 2 || parts.some((x) => !x)) return false;
  try {
    await call('open', { space, ...(parts.length === 2 ? { folder: parts[0] } : {}), file: parts[parts.length - 1] });
    return true;
  } catch (e) {
    toast(tr('openFailed', e.message || e.code || ''));
    return false;
  }
}
function openControl(name) {
  if (!canOpen || !name) return null;
  return el('button', { id: 'open-default', class: 'quiet', type: 'button', title: tr('openFileTitle'), onclick: () => openDefault(name) }, tr('openFile'));
}

function openSetup() {
  window.open(chrome.runtime.getURL('home.html#setup'), '_blank');
}

// Files are off: the one line, with the ways out. The same line asked for again is not redrawn.
let lastOff = '';
function filesOff(why, ...extra) {
  // Kept inline, not taken from list-actions.js: board-files-off.test.js runs this block alone, with no other file loaded
  // A remembered folder that only needs permission (every restart, for a person with no helper): the notes are there, so nothing but
  // that folder's own button and the way to another folder is offered, and the card says the notes are safe
  const allow = extra.find((e) => e && e.id === 'allow-folder');
  if (allow) extra = extra.filter((e) => e.id !== 'retry-host');
  const sig = JSON.stringify([why, extra.map((e) => e.id)]);
  if (sig === lastOff && !bannerEl.hidden) return;
  lastOff = sig;
  newBtn.title = tr('notesNeedFolder'); // New note opens the folder picker until there is a store
  // One short line. For a plain missing helper the command (`why`) is not printed: it waits behind "Set up" (the Set up page
  // carries it) and shows as that button's hover text. Any other reason (Chrome forbids the host, the host is
  // unreachable) stays visible as a second line, since a hidden reason is its own hesitation.
  const plainMissing = !why || why === tr('hostMissing', installCommand());
  banner(
    el('div', { class: 'off' }, allow ? null : tr('filesOffLead') + ' ', allow ? null : el('button', { class: 'quiet', id: 'setup', type: 'button', onclick: openSetup, ...(why ? { title: why } : {}) }, tr('setUp')), ...extra),
    ...(plainMissing ? [] : [el('div', { class: 'why' }, why)]), // never a null child: replaceChildren would print "null"
  );
  // An empty Board is a card with the one step, not a blank pane. Only an empty pane: with no helper the user can still
  // have a draft open, and the retry loop calls this again, so it must never replace what is open.
  const open = docEl.firstElementChild;
  // A plain message line (.note, e.g. "no notes yet") is not something open; a note or draft starts with its .doc-bar.
  if (!store && (!open || open.id === 'empty-card' || /(^| )note( |$)/.test(open.className || ''))) {
    docEl.replaceChildren(el('div', { class: 'note empty-card', id: 'empty-card' }, allow ? tr('notesAllowAgain', allow.dataset?.folder || '') : tr('notesNeedFolder'), ' ',
      el('button', { id: 'empty-new', type: 'button', onclick: () => (allow || newBtn).click() }, allow ? allow.textContent : tr('chooseFolder'))));
  }
}

// "Retry" is the one action every host-missing line names: it looks for the helper again now (the page also looks by itself)
function retryButton() {
  return el('button', { class: 'quiet', id: 'retry-host', type: 'button', onclick: () => (hasNative() ? LA.retryNow(retry, () => connect()) : askNative()) }, tr('retryBtn'));
}

function chooseButton() {
  return el('button', { class: 'quiet', id: 'choose-folder', type: 'button', onclick: chooseFolder }, tr('chooseFolder'));
}

let picking = false; // this page's own picker is open: chooseFolder goes on with the answer, not the line below
async function chooseFolder() {
  picking = true;
  const handle = await LA.changeFolder(MegatabsStorage.folderKeep).finally(() => { setTimeout(() => { picking = false; }, 1000); });
  if (!handle) return; // closed the picker
  // Files were off: go on with the folder just picked. A reload could lose the browser's yes to it, and nothing old is on screen
  if (lastOff) return useFolder(handle);
  location.reload(); // a clean start on the new folder: nothing of the old one stays on screen
}

// The native helper first. If it is not installed, the folder the user picked before, if any
function connect() {
  clearTimeout(retry);
  if (!hasNative()) { hostMissing(tr('hostMissing', installCommand())); return; }
  const s = MegatabsStorage.createHostStorage({
    connect: () => chrome.runtime.connectNative(HOST),
    onPush,
    onGone: (why) => {
      if (hostStore !== s) return;
      if (store === s) store = null;
      hostStore = null;
      if (/not found/i.test(why)) return hostMissing(tr('hostMissing', installCommand()));
      if (/forbidden/i.test(why)) filesOff(tr('hostForbidden', installCommand()), retryButton(), chooseButton());
      else banner(el('div', { class: 'off' }, tr('hostStopped')));
      retry = setTimeout(connect, 2000);
    },
  });
  hostStore = s;
  try {
    s.open();
  } catch (e) {
    hostStore = null;
    hostMissing(tr('hostUnreachable', e.message));
    return;
  }
  begin(s).catch(() => {}); // a failure here is the disconnect above
}

// No host: offer the folder path; keep looking for the host (it may be installed meanwhile)
async function hostMissing(why) {
  if (store?.kind === 'folder') return; // already working in the user's folder
  let handle = null;
  try {
    handle = await MegatabsStorage.folderKeep.load();
  } catch { /* no IndexedDB: no remembered folder */ }
  if (store?.kind === 'folder') return; // the user picked one while this looked
  if (handle) {
    let p = 'prompt';
    try {
      p = await MegatabsStorage.folderKeep.permission(handle);
    } catch { /* ask again below */ }
    if (p === 'granted') return useFolder(handle);
    const allow = async () => {
      let r = 'denied';
      try {
        r = await MegatabsStorage.folderKeep.ask(handle);
      } catch { /* denied */ }
      if (r === 'granted') await useFolder(handle);
    };
    filesOff(why, el('button', { class: 'quiet', id: 'allow-folder', 'data-folder': handle.name, type: 'button', onclick: allow }, tr('allowFolder', handle.name)), retryButton(), chooseButton());
    if (wantConnect() && !connectCard) showConnect('', { allow: handle.name, choose: allow });
  } else {
    filesOff(why, retryButton(), chooseButton());
    if (wantConnect() && !connectCard) showConnect('');
  }
  if (hasNative()) retry = setTimeout(connect, 5000);
}
// The permission was just given (here or on another page): look for the helper, unless this page already has it
globalThis.chrome?.permissions?.onAdded?.addListener(() => { if (!hostStore) connect(); });

async function useFolder(handle) {
  clearTimeout(retry);
  hostStore?.close?.();
  hostStore = null;
  const s = MegatabsStorage.createFolderStorage(handle, { pin: true });
  s.onPush = onPush;
  await begin(s);
}

// A storage is connected: read its cap, watch the space, show the files
async function begin(s) {
  store = s;
  const p = await call('ping');
  s.max = maxBytes = p.max || s.max || 0;
  if (space) place = await s.place(space);
  canOpen = s.kind === 'host' && Array.isArray(p.ops) && p.ops.includes('open');
  await call('watch', { space }); // also fine for a folder that is not there yet: the host waits for it
  lastOff = '';
  banner();
  drawWhere();
  const at = LA.folderLine(s)?.name || '~/Spaces';
  if (connectCard?.first === 'connect-copy' ? connectCard.at !== `${at}/${place}` : wantConnect()) showConnect(at); // the helper's folder has no line of its own
  await refreshList();
  if (room === 'canvas') {
    if (fromLast && !canvases.length && files.length) {
      fromLast = false;
      return switchRoom('notes');
    }
    return showCanvasRoom();
  }
  if (!doc && addressAsked && BoardPic.addressVerdict(location.hash, files, fromLast).kind !== 'none') return openFirst(); // a picture, or an address that cannot be opened, needs no notes
  if (!doc && (!folder || !files.length)) return note(emptyNote());
  if (doc) afterList(); // reconnected: look at the open file again
  else openFirst();
}

// Where the files are, when it is not the helper: the user's folder, and how to change it
function drawWhere() {
  const line = LA.folderLine(store);
  whereEl.hidden = !line;
  if (!line) return;
  whereEl.replaceChildren(el('span', {}, tr('folderLabel', line.name)), ' ', el('button', { class: 'quiet', type: 'button', id: 'change-folder', onclick: chooseFolder }, tr('change')),
    el('div', {}, el('button', { class: 'quiet', type: 'button', id: 'connect-open', onclick: () => showConnect(line.name) }, tr('connectAi'))));
}

// "Connect your AI" (connect-ai.js): the steps, the words to paste, and a line that says when another app changed a file
const connectEl = document.getElementById('connect');
let connectCard = null;
// The first screen's "Connect your AI" opens this page with connect=1: the card is there before a folder is, and after one is chosen
const wantConnect = () => new URLSearchParams(location.search).get('connect') === '1';
function showConnect(folderName, first = {}) {
  connectCard = ConnectAI.card({
    el, tr, folder: folderName, space: place, copy: (t) => navigator.clipboard.writeText(t), choose: chooseFolder, ...first,
    close: () => {
      if (wantConnect()) history.replaceState(null, '', location.href.replace('&connect=1', '')); // closed stays closed on a reload
      connectCard = null;
      connectEl.hidden = true;
      connectEl.replaceChildren();
      document.getElementById('connect-open')?.focus();
    },
  });
  connectCard.at = `${folderName}/${place}`; // another folder picked while the card is open: begin() draws it anew
  connectEl.replaceChildren(connectCard.node);
  connectEl.hidden = false;
  document.getElementById(connectCard.first).focus();
}

// ---------------------------------------------------------------- Text helpers

// The editor (a textarea) works in "\n". A file with CRLF line endings throughout is edited as such and
// saved back with CRLF; a file with mixed or lone-CR endings is not edited here (null).
function eolOf(raw) {
  if (!/\r/.test(raw)) return '\n';
  return /\r(?!\n)/.test(raw) || /(^|[^\r])\n/.test(raw) ? null : '\r\n';
}
const toEditor = (d, raw) => (d.eol === '\r\n' ? raw.replace(/\r\n/g, '\n') : raw);
const toDisk = (d, text) => (d.eol === '\r\n' ? text.replace(/\n/g, '\r\n') : text);
const dirty = (d) => d.text !== d.baseText;
// Asked by the side panel before it drops this page's frame: typed text not yet in the file
window.boardUnsaved = () => !!(doc && doc.mode === 'edit' && dirty(doc));
// What is on disk, as the page keeps it: the bytes' text (raw), the same in editor form (text), their hash
function diskOf(d, raw, hash, mtime) {
  return { hash, raw, text: toEditor({ eol: eolOf(raw) ?? d.eol }, raw), mtime };
}

// An unsaved draft survives a reload of this page (a code change reloads the extension) in the tab's sessionStorage,
// and a closed tab or a browser restart in the profile's local storage (a mirror, read back when the file is
// opened again): text typed while the host is away or a conflict is open is never lost with the tab.
const draftKey = (key) => `board-draft:${place}/${key}`;
const mirror = {
  set(k, v) {
    try {
      chrome.storage.local.set({ [k]: v });
    } catch { /* the tab's own copy remains */ }
  },
  remove(k) {
    try {
      chrome.storage.local.remove(k);
    } catch { /* nothing to remove */ }
  },
  // Brings the mirror's copy into this tab when the tab has none (a tab that was closed and opened again)
  async pull(k) {
    try {
      const v = (await chrome.storage.local.get(k))[k];
      if (typeof v === 'string' && sessionStorage.getItem(k) === null) sessionStorage.setItem(k, v);
    } catch { /* no mirror */ }
  },
};
const drafts = {
  get: (k) => sessionStorage.getItem(k),
  set(k, v) {
    sessionStorage.setItem(k, v);
    mirror.set(k, v);
  },
  remove(k) {
    sessionStorage.removeItem(k);
    mirror.remove(k);
  },
};
function saveDraft(d) {
  try {
    if (dirty(d)) drafts.set(draftKey(d.key), JSON.stringify({ text: d.text, base: d.base, baseText: d.baseText, eol: d.eol }));
    else drafts.remove(draftKey(d.key));
  } catch { /* storage full or off: the file itself is still saved */ }
}
async function loadDraft(key) {
  await mirror.pull(draftKey(key));
  try {
    return JSON.parse(drafts.get(draftKey(key)) || 'null');
  } catch {
    return null;
  }
}
function moveDraft(from, to) {
  try {
    const v = drafts.get(draftKey(from));
    if (v !== null) {
      drafts.set(draftKey(to), v);
      drafts.remove(draftKey(from));
    }
  } catch { /* nothing to move */ }
}
// The same kind of draft for a canvas lives in the canvas session; the bundle gets this store
const canvasKey = (k) => k.replace(`canvas-draft:${space}/`, () => `canvas-draft:${place}/`); // the bundle knows the space's name only
const canvasDrafts = { get: (k) => drafts.get(canvasKey(k)), set: (k, v) => drafts.set(canvasKey(k), v), remove: (k) => drafts.remove(canvasKey(k)) };

// ---------------------------------------------------------------- Rendering (read view)

// Links and images in rendered markdown: web links open in a new tab, links to a sibling .md
// file open it here, everything that would load something from the network is dropped.
const LOADERS = ['video', 'audio', 'source', 'picture', 'track', 'iframe', 'object', 'embed', 'link', 'meta', 'base', 'frame', 'frameset'];
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  // Anything that could fetch a resource is dropped: srcset and poster on any tag, the old background attribute,
  // and every input that is not a (task list) checkbox (type=image loads its src)
  for (const a of ['srcset', 'poster', 'background', 'ping', 'data', 'dynsrc', 'lowsrc']) node.removeAttribute?.(a);
  if (node.tagName === 'INPUT' && (node.getAttribute('type') || '').toLowerCase() !== 'checkbox') node.remove();
  if (node.tagName === 'IMG') {
    const src = node.getAttribute('src') || '';
    if (!/^data:image\//i.test(src)) {
      node.removeAttribute('src');
      node.className = 'img-off';
    }
  }
  if (/^(image|use|feimage)$/i.test(node.tagName || '')) {
    // SVG pictures fetch their href as well: only a same-document reference is kept
    for (const a of ['href', 'xlink:href']) if (node.getAttribute?.(a) && !/^#/.test(node.getAttribute(a))) node.removeAttribute(a);
  }
  if (node.tagName === 'A') {
    const href = node.getAttribute('href') || '';
    if (/^https?:/i.test(href)) {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    } else if (/^[^:/?#]+\.md$/i.test(href.split('#')[0]) || /^[^:/?#]+\/[^:/?#]+\.md$/i.test(href.split('#')[0])) {
      // A link name with a stray % (100%.md) is shown as written, never an error
      let name = href.split('#')[0];
      try {
        name = decodeURIComponent(name);
      } catch { /* shown as written */ }
      node.setAttribute('data-md', name);
    }
  }
});

// MEGATAB.md starts with a front matter block (--- urls: ... ---) that belongs to the machine: reading shows the
// text under it. Editing still shows the whole file, so nothing is hidden from the person who owns it.
const FRONT = /^\uFEFF?---[ \t]*\n[\s\S]*?\n---[ \t]*(?:\n|$)/;
const isMegatab = (d) => !!d?.folder && /^megatab\.md$/i.test(d.file || '');
const withoutFront = (d) => (isMegatab(d) ? d.text.replace(FRONT, '') : d.text);

// A note's own picture (![](pic.png), a relative path beside it) is not given to the sanitizer as a src: its path is kept in
// data-mt-pic and showPictures() below fetches the bytes through the helper's read-only `picture` op (board-pic.js).
// Every other src goes to the sanitizer untouched, which drops all but data:image.
function markPictures(html) {
  const t = document.createElement('template'); // inert: nothing in it loads
  t.innerHTML = html;
  for (const img of t.content.querySelectorAll('img')) {
    const p = BoardPic.notePic(img.getAttribute('src'));
    img.removeAttribute('data-mt-pic'); // only this function says which picture a note asks for
    if (p) {
      img.removeAttribute('src');
      img.setAttribute('data-mt-pic', p);
    }
  }
  return t.innerHTML;
}

function render(md) {
  const html = markPictures(marked.parse(md, { gfm: true }));
  return DOMPurify.sanitize(html, { FORBID_TAGS: ['style', 'form', 'button', 'textarea', 'select', ...LOADERS], FORBID_ATTR: ['style', 'srcset', 'poster', 'background'] });
}

const when = (ms) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
// The name shown for a file: MEGATAB.md is the mega tab's "How it works"
const shownTitle = (f) => (f.folder && /^megatab\.md$/i.test(f.file) ? tr('howItWorks') : f.title);

// ---------------------------------------------------------------- The list: groups, search results, row actions

let query = '';      // what is typed in the search box
let hits = null;     // the storage's answer for it, or null when not searching

function metaOf(f) {
  if (f.unreadable) return tr('cannotOpenMeta', f.unreadable);
  return shownTitle(f) === plainName(f.file) || shownTitle(f) === tr('howItWorks') ? when(f.mtime) : `${f.file} · ${when(f.mtime)}`;
}

let renameFor = null; // { key, text, msg }: the row whose name is a field; it survives redraws of the list

function row(f, inCanvas, extra) {
  if (renameFor?.key === f.key) return renameRow(f);
  // The file already open is not opened again by a click on it (that would drop the user out of the editor); a search hit still opens, to show the match
  const open = () => {
    if (f.key === current && !extra?.q && (inCanvas ? canvasHandle : doc)) return;
    return inCanvas ? openCanvas(f.key, true, extra) : openFile(f.key, true, extra);
  };
  const main = el('button', {
    class: 'file' + (f.key === current ? ' current' : ''),
    type: 'button',
    title: f.key,
    // A double-click renames. The first click opens the file and redraws the list, so the second click lands on a
    // new button: its click count (detail) says it is the second.
    onclick: (e) => (e.detail >= 2 ? startRename(f) : open()),
    ondblclick: () => startRename(f),
  },
    el('span', { class: 'title' }, shownTitle(f)),
    el('span', { class: 'meta' }, extra?.snippet || metaOf(f)));
  const wrap = el('div', { class: 'row' }, main,
    el('span', { class: 'row-acts' },
      el('button', { class: 'row-act', type: 'button', 'aria-label': tr('renameLabel', f.key), title: tr('renameTitle'), onclick: () => startRename(f) }, tr('rename')),
      el('button', { class: 'row-act', type: 'button', 'aria-label': tr('deleteLabel', f.key), title: tr('deleteTitle'), onclick: () => doDelete(f) }, tr('delete'))));
  return wrap;
}

function drawList() {
  // A redraw (a push from the host, a file opening) must not take the typing cursor out of a name being edited
  const typingIn = listEl.querySelector('input.rename');
  const hadFocus = !!typingIn && document.activeElement === typingIn;
  const caret = hadFocus ? [typingIn.selectionStart, typingIn.selectionEnd] : null;
  listEl.replaceChildren();
  const inCanvas = room === 'canvas';
  const all = inCanvas ? canvases : files;
  if (hits) {
    const shown = hits.filter((h) => (h.kind === 'canvas') === inCanvas);
    if (!shown.length) listEl.append(el('div', { class: 'none', id: 'no-hits' }, tr('noMatches')));
    for (const h of LA.hitRows(hits, all, inCanvas)) {
      listEl.append(row(h.f, inCanvas, { q: query.trim(), line: h.line, node: h.node, snippet: h.snippet }));
    }
  } else {
    for (const grp of LA.groupRows(all, groups)) {
      if (grp.folder) listEl.append(el('div', { class: 'group-head', role: 'presentation' }, grp.folder));
      for (const f of grp.files) listEl.append(row(f, inCanvas));
    }
  }
  const shown = find(current, all);
  document.getElementById('pick-name').textContent = shown ? shownTitle(shown) : tr('filesLabel');
  newBtn.disabled = !folder;
  newBtn.textContent = tr(inCanvas ? 'newCanvas' : 'newNote');
  newBtn.title = tr(inCanvas ? 'newCanvasTitle' : 'newNoteTitle');
  for (const [name, b] of Object.entries(roomBtns)) {
    b.setAttribute('aria-selected', String(name === room));
  }
  if (hadFocus) {
    const n = listEl.querySelector('input.rename');
    n?.focus();
    n?.setSelectionRange(caret[0], caret[1]);
  }
}

const emptyNote = () => {
  if (store?.kind === 'folder') return tr('emptyNotesFolder');
  return folder ? tr('emptyNotesDir', space) : tr('noFolderNotes', space);
};

function note(text) {
  docEl.replaceChildren(el('div', { class: 'note' }, text));
}

// Search over the space's notes and canvases: the storage looks at titles and bodies. One question runs at a
// time; while it runs, the newest typed text waits and is asked next, so the list always ends on what is in the box.
const searcher = LA.createSearcher(call, space, (h) => {
  hits = h;
  drawList();
});
function runSearch() {
  query = searchEl.value;
  searcher.run(query);
}
searchEl.addEventListener('input', runSearch);
searchEl.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  e.stopPropagation();
  if (searchEl.value) {
    e.preventDefault();
    searchEl.value = '';
    runSearch();
  }
});

// Brings the first match of the search to the middle of the pane, drawn with the page's own highlight
function showMatch(q) {
  if (!q) return;
  CSS.highlights?.clear();
  const root = docEl.querySelector('.md, .editor');
  if (!root) return;
  const needle = q.toLowerCase();
  // the strip's cards repeat lines of the note: a match is shown where it sits in the note
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement?.closest('#strip') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const i = n.data.toLowerCase().indexOf(needle);
    if (i < 0) continue;
    const fold = n.parentElement?.closest('details.sec');
    if (fold && !fold.open) {   // a match in a folded section opens it, so it can be shown; that is not kept as the user's fold
      fold.dataset.bySearch = '1';
      fold.open = true;
    }
    const range = new Range();
    range.setStart(n, i);
    range.setEnd(n, i + q.length);
    if (window.Highlight) CSS.highlights.set('board-hit', new Highlight(range));
    const box = range.getBoundingClientRect();
    const pane = docEl.getBoundingClientRect();
    docEl.scrollTop += box.top - pane.top - pane.height / 2 + box.height / 2;
    return;
  }
}

// The document pane: the bar (name, status, Edit/Done, Open), a conflict line when one is
// pending, and the rendered text or the editor.
function draw() {
  const d = doc;
  if (!d) return;
  const f = find(d.key);
  const y = docEl.scrollTop;
  destroyEditor(d);
  d.statusEl = el('span', { class: 'status' }, d.status || '');
  const bar = el('div', { class: 'doc-bar' },
    el('span', { class: 'bar-left' }, el('span', {}, `${d.key} · ${when(d.mtime)}`), d.statusEl),
    el('span', { class: 'bar-right' },
      el('button', {
        id: 'mode',
        class: 'quiet',
        type: 'button',
        title: d.mode === 'edit' ? tr('backToReading') : tr('typeInFile'),
        onclick: () => (d.mode === 'edit' ? finishEdit() : startEdit()),
      }, d.mode === 'edit' ? tr('done') : tr('edit')),
      openControl(d.key)));
  docEl.replaceChildren(bar);
  if (d.conflict) docEl.append(conflictBar(d));
  if (d.mode === 'edit') {
    d.editorEl = el('div', { class: 'editor' });
    docEl.append(d.editorEl);
    mountEditor(d);
  } else {
    const body = el('div', { class: 'md' });
    body.innerHTML = render(withoutFront(d));
    if (readerOn) {
      foldSections(d, body);
      placeStrip(stripEl(d), body);
    }
    docEl.append(body);
    showPictures(body, d);
  }
  docEl.scrollTop = y;
}


// Each <img data-mt-pic> of a rendered note gets its bytes from the helper (a picture beside the note, in its folder) and shows
// them as a data:image URI, fitted to the column; a click shows it at full size. A picture the helper refuses stays hidden.
function showPictures(root, d) {
  for (const img of root.querySelectorAll('img[data-mt-pic]')) {
    const p = BoardPic.notePic(img.getAttribute('data-mt-pic'));
    img.removeAttribute('data-mt-pic');
    if (!p) continue;
    BoardPic.load(call, { space, ...(d.folder ? { folder: d.folder } : {}) }, p).then((uri) => {
      if (!img.isConnected) return;
      img.setAttribute('src', uri);
      img.classList.remove('img-off');
      img.classList.add('mt-pic');
      img.title = img.title || p;
    }, () => { /* refused or missing: the picture stays hidden, as every other unloadable one */ });
  }
}

// A click on a picture in a note: the picture at its full size in a pane that scrolls; Esc or a click closes it
let zoomEl = null;
function closeZoom() {
  zoomEl?.remove();
  zoomEl = null;
}
function openZoom(src, alt) {
  closeZoom();
  const big = el('img', { id: 'pic-zoom-img', alt: alt || '', src });
  zoomEl = el('div', { id: 'pic-zoom', role: 'dialog', 'aria-label': alt || 'picture' }, big);
  zoomEl.addEventListener('click', closeZoom);
  document.body.append(zoomEl);
}
docEl.addEventListener('click', (e) => {
  const img = e.target.closest?.('img.mt-pic');
  if (!img || !/^data:image\//i.test(img.getAttribute('src') || '')) return;
  e.preventDefault();
  openZoom(img.getAttribute('src'), img.getAttribute('alt'));
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && zoomEl) {
    e.preventDefault();
    e.stopImmediatePropagation();
    closeZoom();
  }
}, true);

// An address that names a picture (board.html?space=X#path/pic.png) shows that picture alone, fitted to the window
async function showPicture(p) {
  if (!doc && docEl.querySelector('#pic-alone img')?.alt === p) return; // already shown: a fresh list does not redraw it
  closeZoom();
  current = '';
  if (doc) {
    clearTimeout(doc.timer);
    await save(doc).catch(() => {});
    destroyEditor(doc);
    doc = null;
  }
  drawList();
  docEl.replaceChildren(el('div', { class: 'note' }, p));
  try {
    const uri = await BoardPic.load(call, { space }, p);
    if (BoardPic.hashPicture(location.hash) !== p) return; // another address meanwhile
    docEl.replaceChildren(el('div', { class: 'pic-alone', id: 'pic-alone' }, el('img', { src: uri, alt: p, title: p })));
  } catch (e) {
    if (BoardPic.hashPicture(location.hash) === p) note(e.code === 'offline' ? tr('waitingStorage') : tr('couldNotRead', p, e.message || e.code || ''));
  }
}

// ---------------------------------------------------------------- The strip and the folds

// Behind storage.local megaReader = { strip: true } (Settings), off by default: off, draw() above is today's reader.
// On: the note's open to-dos and its Questions sit in a strip above it (reader-strip.js), and each "##" section folds.
let readerOn = false;
let folds = {};        // storage.local megaReaderFolds: { "<space>/<key>": { [section key]: open } }
const foldKey = (d) => `${space}/${d.key}`;

// i18n-keys: stripTodo stripQuestions
// Two cards side by side, "To do · N" and "Questions · N"; a card with nothing is not drawn
function stripEl(d) {
  const list = ReaderStrip.items(d.text, { front: isMegatab(d) });
  if (!list.length) return null;
  let n = 0;   // the box's place among all boxes of the strip, so the focus stays near after a tick redraws it
  const item = (it) => {
    const i = it.box ? n++ : -1;
    return el('li', { class: 'strip-item ' + it.kind, 'data-line': String(it.line) },
      it.box
        ? el('label', {}, el('input', { type: 'checkbox', onchange: () => tickFromStrip(d, it.line, i) }), el('span', { class: 'strip-text' }, it.text))
        : el('span', { class: 'strip-text' }, it.text));
  };
  const card = (kind, key) => {
    const mine = list.filter((x) => x.kind === kind);
    if (!mine.length) return null;
    return el('section', { class: 'strip-card ' + kind },
      el('div', { class: 'strip-head' }, tr(key, String(mine.length))),
      el('ul', {}, ...mine.map(item)));
  };
  return el('div', { class: 'strip', id: 'strip' }, card('todo', 'stripTodo'), card('question', 'stripQuestions'));
}

// Under the title and its intro: before the first "##" section; with none, right under the title; with no title, on top
function placeStrip(strip, body) {
  if (!strip) return;
  const at = body.querySelector(':scope > details.sec, :scope > h2');
  if (at) return at.before(strip);
  const h1 = body.querySelector(':scope > h1');
  if (h1) return h1.after(strip);
  body.prepend(strip);
}

// A tick in the strip closes that one line ("[ ]" -> "[x]") and writes the file through the reader's own write (doSave:
// the same base hash, so a file changed meanwhile is never overwritten). Not written (a conflict, the helper away): the tick
// is dropped and the note shows what is on disk; the user ticks again.
async function tickFromStrip(d, line, index) {
  if (d.saving) await d.saving.catch(() => {});
  if (doc !== d || d.mode !== 'read' || d.conflict || dirty(d)) return draw();
  if (d.eol === null) return setStatus(tr('mixedEol'));   // mixed line endings: shown, never written here
  const next = ReaderStrip.tick(d.text, line);
  if (next === null) return draw();                        // that line is no open box any more: the strip follows the file
  d.text = next;
  draw();
  const boxes = docEl.querySelectorAll('#strip input');
  (boxes[Math.min(index, boxes.length - 1)] || docEl).focus();
  d.saving = doSave(d).finally(() => { d.saving = null; });
  await d.saving;
  // The user left reading while the write ran (startEdit waits for it, so only another note or a reload): the user's text is the user's, untouched
  if (doc !== d || d.mode !== 'read') return;
  clearTimeout(d.timer);   // a retry doSave queued goes through save(), which writes only in the editor
  if (!d.conflict && !dirty(d)) return;
  d.conflict = null;
  d.text = d.baseText;
  saveDraft(d);
  if (d.status === tr('statusUnsaved') || d.status === tr('statusSaving')) d.status = '';
  if (d.disk && d.disk.hash !== d.base) reconcile(d);
  else draw();
}

// Each "##" section of the rendered note becomes a fold, closed at first (its open to-dos are already in the strip); what the user
// opens or closes themselves is kept per note
function foldSections(d, body) {
  const heads = [...body.children].filter((n) => n.tagName === 'H2');
  if (!heads.length) return;
  const names = heads.map((h) => h.textContent.trim());
  const keys = ReaderStrip.sectionKeys(names);
  const open = ReaderStrip.foldsOf(names, folds[foldKey(d)]);
  heads.forEach((h, i) => {
    const det = el('details', { class: 'sec', 'data-sec': keys[i] });
    det.open = open[i];
    h.before(det);
    det.append(el('summary', {}, h));
    for (let n = det.nextSibling; n && !(n.nodeType === 1 && /^H[12]$/.test(n.tagName)); n = det.nextSibling) det.append(n);
    let was = open[i];
    det.addEventListener('toggle', () => {
      if (det.open === was) return;   // the state it was drawn with (the first toggle event after drawing)
      was = det.open;
      if (det.dataset.bySearch) { delete det.dataset.bySearch; return; }   // opened to show a search match: not the user's fold
      keepFold(d, keys[i], det.open);
    });
  });
}

// One write at a time: each reads what the last one wrote, so quick folds one after another never undo each other
let foldWrites = Promise.resolve();
function keepFold(d, key, open) {
  const k = foldKey(d);
  folds = ReaderStrip.keepFold(folds, k, key, open);
  foldWrites = foldWrites.then(async () => {
    try {
      const all = (await chrome.storage.local.get('megaReaderFolds')).megaReaderFolds;
      await chrome.storage.local.set({ megaReaderFolds: ReaderStrip.keepFold(all, k, key, open) });
    } catch { /* storage unavailable: kept for this page only */ }
  });
  return foldWrites;
}

async function loadReader() {
  try {
    const r = await chrome.storage.local.get(['megaReader', 'megaReaderFolds']);
    readerOn = ReaderStrip.isOn(r.megaReader);
    folds = r.megaReaderFolds && typeof r.megaReaderFolds === 'object' ? r.megaReaderFolds : {};
  } catch { /* storage unavailable: the reader as it was */ }
}
try {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    // A folder picked on another page while files are off here: this page goes on in it, with what is typed here kept
    if (changes.megaFolderAt && lastOff && !store && !picking) hostMissing(tr('hostMissing', installCommand())).catch(() => {});
    if (changes.megaReaderFolds) {
      const v = changes.megaReaderFolds.newValue;
      folds = v && typeof v === 'object' ? v : {};
    }
    if (changes.megaReader && ReaderStrip.isOn(changes.megaReader.newValue) !== readerOn) {
      readerOn = !readerOn;
      if (doc && doc.mode === 'read' && current === doc.key && room === 'notes') draw();
    }
  });
} catch { /* no storage events: the switch is read when the page opens */ }

function setStatus(text) {
  if (!doc) return;
  doc.status = text;
  if (doc.statusEl) doc.statusEl.textContent = text;
}

// ---------------------------------------------------------------- Editor

const THEME = {
  name: 'board',
  colors: Object.fromEntries([
    ...['bgPrimary', 'bgSecondary', 'toolbarBg'].map((k) => [k, 'transparent']),
    ...['text', 'textPrimary', 'h1', 'h2', 'h3', 'strong', 'em', 'link', 'code', 'cursor', 'primary', 'toolbarIcon'].map((k) => [k, 'var(--fg)']),
    ...['textSecondary', 'del', 'blockquote', 'hr', 'syntaxMarker', 'syntax', 'listMarker', 'rawLine', 'placeholder'].map((k) => [k, 'var(--dim)']),
    ...['codeBg', 'hoverBg', 'toolbarHover', 'toolbarActive'].map((k) => [k, 'var(--hover)']),
    ['border', 'var(--line)'],
    ['selection', 'color-mix(in srgb, var(--fg) 16%, transparent)'],
  ]),
  previewColors: { text: 'var(--fg)', h1: 'inherit', h2: 'inherit', h3: 'inherit', strong: 'inherit', em: 'inherit', link: 'var(--fg)', code: 'var(--fg)', codeBg: 'var(--hover)', blockquote: 'var(--dim)', hr: 'var(--dim)', bg: 'transparent' },
};

function mountEditor(d) {
  const [ed] = new OverType(d.editorEl, {
    value: d.text,
    theme: THEME,
    fontSize: '14px',
    lineHeight: 1.65,
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    padding: '0px',
    autoResize: true,
    minHeight: '60vh',
    placeholder: tr('typeHere'),
    onChange: (v) => onType(d, v),
  });
  d.editor = ed;
  ed.textarea.setAttribute('aria-label', tr('textOf', d.key));
  ed.textarea.addEventListener('blur', () => save(d));
}

function destroyEditor(d) {
  if (!d.editor) return;
  try {
    d.editor.destroy();
  } catch { /* already gone with its page */ }
  d.editor = null;
  d.editorEl = null;
}

function onType(d, v) {
  if (doc !== d || d.mode !== 'edit' || v === d.text) return;
  d.text = v;
  saveDraft(d);
  if (d.conflict) return; // nothing is written while the user has to choose
  clearTimeout(d.timer);
  if (dirty(d)) {
    setStatus(tr('statusUnsaved'));
    d.timer = setTimeout(() => save(d), SAVE_MS);
  } else setStatus('');
}

function startEdit() {
  const d = doc;
  if (!d || d.mode === 'edit') return;
  if (d.eol === null) return setStatus(tr('mixedEol'));
  // A strip tick's write is on its way: the editor opens once it has landed or been dropped, so what the user types
  // is never caught by that write's outcome
  if (d.saving) {
    // Edit shows that it waits: busy, dimmed, titled with the saving word; the editor (a redraw) replaces it
    const btn = document.getElementById('mode');
    if (btn) {
      btn.setAttribute('aria-busy', 'true');
      btn.classList.add('waiting');
      btn.title = tr('statusSaving');
    }
    if (!d.editAfterSave) {
      d.editAfterSave = true;
      d.saving.finally(() => {
        d.editAfterSave = false;
        if (doc === d && d.mode === 'read') startEdit();
      });
    }
    return;
  }
  d.mode = 'edit';
  draw();
  d.editor?.focus();
}

async function finishEdit() {
  const d = doc;
  if (!d || d.mode !== 'edit') return;
  for (let i = 0; i < 3 && doc === d && !d.conflict && dirty(d); i++) await save(d);
  if (doc !== d || d.conflict || dirty(d)) return; // a conflict or a failed save keeps the user in the editor
  d.mode = 'read';
  draw();
}

// Writes the editor text to the file if it differs from what the file had. A call while a save is
// running returns that save, so "Done" right after the editor lost focus waits for it.
function save(d) {
  clearTimeout(d.timer);
  if (d.saving) return d.saving;
  if (d.mode !== 'edit' || d.conflict || !dirty(d)) return Promise.resolve();
  d.saving = doSave(d).finally(() => {
    d.saving = null;
  });
  return d.saving;
}

async function doSave(d) {
  if (doc === d) setStatus(tr('statusSaving'));
  const text = d.text;
  try {
    const r = await call('write', { ...ref(d), text: toDisk(d, text), base: d.base });
    d.ioRetries = 0;
    d.base = r.hash;
    d.baseText = text;
    d.disk = { hash: r.hash, text, raw: toDisk(d, text) };
    d.mtime = r.mtime;
    saveDraft(d);
    if (doc === d) {
      setStatus(dirty(d) ? tr('statusUnsaved') : tr('statusSaved'));
      alertBar('');
    }
  } catch (e) {
    if (e.code === 'conflict') {
      d.disk = e.theirs ? diskOf(d, e.theirs.text, e.theirs.hash, e.theirs.mtime) : null;
      // `hash` is what is on disk even when it cannot be shown (too big, not UTF-8): "Keep mine" saves against it
      d.conflict = { reason: e.reason || 'changed', hash: e.hash ?? null };
      d.status = tr('statusUnsaved'); // the user's text is still only in the page
      if (doc === d) draw();
      return;
    }
    if (e.code === 'io' && (d.ioRetries = (d.ioRetries || 0) + 1) <= 3) {
      if (doc === d) setStatus(tr('statusUnsaved'));
      d.timer = setTimeout(() => save(d), 700); // a writer was busy with the file: once more shortly
      return;
    }
    if (doc === d) {
      setStatus(tr('notSavedWhy', e.code === 'offline' ? tr('hostNotConnected') : e.message));
      if (e.code !== 'offline') alertBar(e.code === 'too-large' ? tr('notSavedTooLarge', Math.round(maxBytes / 1024)) : tr('notSaved', e.message));
    }
    return;
  }
  // More was typed while the write ran
  if (doc === d && d.mode === 'edit' && !d.conflict && dirty(d)) d.timer = setTimeout(() => save(d), SAVE_MS);
}

// ---------------------------------------------------------------- Changed on disk

// i18n-keys: conflictGone conflictTooLarge conflictNotText conflictChanged
const CONFLICT_TEXT = {
  gone: 'conflictGone',
  'too-large': 'conflictTooLarge',
  'not-utf8': 'conflictNotText',
};

function conflictBar(d) {
  const theirs = d.disk;
  const gone = d.conflict.reason === 'gone';
  const bar = el('div', { class: 'conflict', id: 'conflict', role: 'group', 'aria-label': tr('changedOnDisk') });
  bar.append(el('span', {}, tr(CONFLICT_TEXT[d.conflict.reason] || 'conflictChanged')));
  if (theirs) bar.append(el('button', { class: 'quiet', id: 'load-theirs', type: 'button', onclick: () => loadTheirs(d) }, tr('loadTheirs')));
  bar.append(el('button', { class: 'quiet', id: 'keep-mine', type: 'button', onclick: () => keepMine(d) }, tr('keepMine')));
  if (gone) bar.append(el('button', { class: 'quiet', id: 'drop', type: 'button', onclick: () => dropDoc(d) }, tr('dropIt')));
  if (theirs) bar.append(el('details', { class: 'theirs' }, el('summary', {}, tr('seeTheirs')), el('pre', {}, theirs.text)));
  return bar;
}

// Their text replaces mine
function loadTheirs(d) {
  if (!d.disk) return;
  d.eol = eolOf(d.disk.raw);
  d.base = d.disk.hash;
  d.baseText = d.text = d.disk.text;
  d.conflict = null;
  if (d.eol === null) d.mode = 'read'; // their line endings are mixed: shown, not edited here
  saveDraft(d);
  d.status = '';
  draw();
}

// My text stays; the next save replaces theirs on purpose. The base is their hash: the one in their text, or,
// when their file is too big or not text to be shown, the hash the storage sent with the conflict.
function keepMine(d) {
  d.base = d.disk ? d.disk.hash : d.conflict?.hash ?? null;
  d.baseText = d.disk ? d.disk.text : null; // never equal to the user's text: the save has to happen
  d.conflict = null;
  d.status = tr('statusUnsaved');
  draw();
  save(d);
}

function dropDoc(d) {
  try { drafts.remove(draftKey(d.key)); } catch { /* nothing to remove */ }
  destroyEditor(d);
  doc = null;
  current = '';
  refreshList().then(() => openFirst());
}

// The file on disk is not what this page last knew: adopt it if there is nothing unsaved, else ask
function reconcile(d) {
  if (!d.disk) {
    if (!dirty(d)) {
      destroyEditor(d);
      doc = null;
      note(tr('removedFromFolder', d.key));
      return;
    }
    d.conflict = { reason: 'gone', hash: null };
    return draw();
  }
  if (d.disk.hash === d.base) {
    if (d.conflict) {
      d.conflict = null;
      draw();
    }
    return;
  }
  if (!dirty(d)) {
    // Nothing unsaved: show the new text, keeping scroll and, in the editor, the cursor
    const ta = d.editor?.textarea;
    const sel = ta ? [ta.selectionStart, ta.selectionEnd] : null;
    d.eol = eolOf(d.disk.raw);
    d.base = d.disk.hash;
    d.baseText = d.text = d.disk.text;
    d.conflict = null;
    d.status = '';
    saveDraft(d);
    if (d.eol === null) d.mode = 'read';
    if (d.mode === 'edit' && d.editor) {
      d.editor.setValue(d.text);
      if (sel) ta.setSelectionRange(Math.min(sel[0], d.text.length), Math.min(sel[1], d.text.length));
    } else draw();
    return;
  }
  d.conflict = { reason: 'changed', hash: d.disk.hash }; // unsaved text is kept as it is
  draw();
}

async function readDisk(d) {
  for (let i = 0; ; i++) {
    try {
      const r = await call('read', ref(d));
      return diskOf(d, r.text, r.hash, r.mtime);
    } catch (e) {
      if (e.code === 'offline') throw e;
      // "io": the file was being written (a picked folder reports that as an error); look again before calling it gone
      if (e.code === 'io' && i < 3) {
        await new Promise((r) => setTimeout(r, 120));
        continue;
      }
      if (e.code === 'io') throw e;
      return null; // gone, or no longer readable here
    }
  }
}

async function onChanged(msg) {
  const before = [...files, ...canvases];
  folder = !msg.error;
  setFiles(LA.splitFiles(msg.error ? {} : msg));
  if (connectCard) {
    const after = [...files, ...canvases];
    setTimeout(() => { // another page's word about its own save may come just after the file does
      const theirs = ConnectAI.changedOutside(before, after, ownHashes);
      if (theirs.length) connectCard?.saw(theirs[0]);
    }, 300);
  }
  drawList();
  lookSoon();
  if (query.trim()) {
    searcher.again(); // the hits follow the files
  }
  return afterList();
}

// The list is fresh: look at the open file (or canvas) again
async function afterList() {
  if (room === 'canvas') return canvasChanged();
  const d = doc;
  if (!d) {
    if (oldShown) return; // what another app changed is being read
    if (files.length && !current) openFirst();
    else if (!files.length) note(emptyNote());
    return;
  }
  if (renaming === d.key) return; // the user's own rename is in progress; it moves the open file itself
  if (d.reading) {
    d.again = true; // a change arrived while reading: look once more when done
    return;
  }
  d.reading = true;
  try {
    do {
      d.again = false;
      const f = find(d.key);
      if (f && d.disk && f.hash === d.disk.hash) continue; // no change in this file (the user's own save comes back this way)
      if ((f?.unreadable === 'too-large' || f?.unreadable === 'not-utf8') && dirty(d) && !d.conflict) {
        // On disk now but too big or not text: a save finds out why, and says so with the hash "Keep mine" needs
        await save(d);
        continue;
      }
      if (f?.unreadable === 'io') continue; // a glitch while a writer was busy: the next look says
      const disk = f && !f.unreadable ? await readDisk(d) : null;
      if (doc !== d) return;
      if (disk && disk.hash === d.disk?.hash) continue;
      d.disk = disk;
      if (disk) d.mtime = disk.mtime;
      reconcile(d);
    } while (d.again && doc === d);
  } finally {
    d.reading = false;
  }
}

// ---------------------------------------------------------------- Opening files

// What was open last in this space comes back next time
const lastKey = `boardLast:${space}`;
function rememberOpen(key) {
  try {
    chrome.storage.local.set({ [lastKey]: key });
  } catch { /* storage unavailable: the address still names it */ }
}

async function openFile(key, remember, opts = {}) {
  const f = find(key);
  if (!f) return;
  addressBlock = false;
  oldShown = null;
  if (doc) {
    clearTimeout(doc.timer);
    await save(doc).catch(() => {}); // an unsaved draft is also kept in this tab's storage
  }
  current = key;
  doc = null;
  if (remember) {
    history.replaceState(null, '', '#' + encodeURIComponent(key));
    rememberOpen(key);
  }
  drawList();
  if (f.unreadable) {
    docEl.replaceChildren(el('div', { class: 'doc-bar' }, el('span', {}, f.key), openControl(f.key)),
      el('div', { class: 'note' }, tr('cannotOpenNote', f.unreadable)));
    return;
  }
  let r;
  try {
    r = await call('read', ref(f));
  } catch (e) {
    if (current === key) note(e.code === 'offline' ? tr('waitingStorage') : tr('couldNotRead', key, e.message));
    return;
  }
  if (current !== key) return; // another file was picked meanwhile
  const eol = eolOf(r.text);
  const text = toEditor({ eol }, r.text);
  const d = { key, file: f.file, folder: f.folder, eol, base: r.hash, baseText: text, text, disk: { hash: r.hash, text, raw: r.text }, mtime: r.mtime, mode: 'read', conflict: null, status: '' };
  doc = d;
  // A draft left by a reload of this page comes back as unsaved text in the editor
  const dr = await loadDraft(key);
  if (current !== key || doc !== d) return; // another file was picked while the draft was fetched
  if (dr && dr.text === d.text) saveDraft(d); // already on disk: the draft is stale, drop it
  if (dr && typeof dr.text === 'string' && dr.text !== d.text && dr.eol !== null) {
    d.eol = dr.eol;
    d.text = dr.text;
    d.base = dr.base;
    d.baseText = dr.baseText;
    d.mode = 'edit';
    d.status = tr('statusUnsaved');
    reconcile(d);
    if (!d.conflict) {
      draw();
      d.timer = setTimeout(() => save(d), SAVE_MS);
    }
    return;
  }
  draw();
  docEl.scrollTop = 0;
  if (opts.q) showMatch(opts.q);
}

// The address the page was opened with, until it has been answered once: a note, a picture, or "cannot open that" on the page
let addressAsked = true;
let addressBlock = false; // the address was a picture or cannot be opened: the first note is not shown over it until the user picks a file
function openFirst() {
  if (addressBlock) return;
  const asked = addressAsked;
  addressAsked = false;
  const v = BoardPic.addressVerdict(location.hash, files, !asked || fromLast);
  if (v.kind === 'picture') { addressBlock = true; return showPicture(v.path); }
  if (v.kind === 'missing') { addressBlock = true; return note(tr('couldNotRead', v.key, 'not found')); }
  if (!files.length) return;
  const want = decodeURIComponent(location.hash.slice(1));
  openFile(find(want) ? want : files[0].key, false);
}

async function refreshList() {
  const r = await LA.listSpace(call, space); // throws when the storage is not connected
  if (space) place = await store.place(space); // an import may have given it another folder
  folder = r.folder;
  setFiles(r);
  drawList();
  lookSoon();
}

// ---------------------------------------------------------------- Changed outside Mega Tabs (kept.js)

const changedEl = document.getElementById('changed');
let changedRows = [];
let changedOpen = false;
let oldShown = null; // the row whose words are on the right, instead of a note
let lookTimer = null;
let looking = false;

// A moment after the list came, off to the side: it reads the notes that are new to it, and the page never waits for it
function lookSoon() {
  clearTimeout(lookTimer);
  lookTimer = setTimeout(async () => {
    if (looking) return lookSoon();
    const s = store;
    if (!s || !space) return;
    looking = true;
    try {
      const home = await s.home();
      await MegatabsKept.look({ home, space, place, files, all: !folder || listWhole, call: (type, args) => s.call(type, args) });
      if (store !== s) return;
      changedRows = await MegatabsKept.old(home, place);
      drawChanged();
    } catch { /* no storage in this browser, or the files went away: nothing is offered */ } finally {
      looking = false;
    }
  }, 300);
}
MegatabsKept.onNews((where) => { if (where === place) lookSoon(); });

const timeOf = (at) => new Date(at).toLocaleString([], Date.now() - at < 864e5 ? { hour: '2-digit', minute: '2-digit' } : { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

function drawChanged() {
  const at = document.activeElement;
  const key = at?.closest?.('.changed-row')?.dataset.id;
  const onOpen = at?.id === 'changed-open';
  changedEl.hidden = !changedRows.length || room === 'canvas';
  const open = el('button', { class: 'quiet', id: 'changed-open', type: 'button', 'aria-expanded': String(changedOpen), onclick: () => { changedOpen = !changedOpen; drawChanged(); } },
    tr('changedOutside', String(changedRows.length)));
  changedEl.replaceChildren(open, ...(changedOpen ? changedRows.map((r) => el('button', { class: 'changed-row', type: 'button', 'data-id': r.key + r.hash, onclick: () => (r.what === 'new' ? showNew(r) : showOld(r)) },
    el('span', { class: 'title' }, r.key), el('span', { class: 'dim' }, `${tr({ new: 'changedNew', changed: 'changedText', gone: 'changedGone' }[r.what])} · ${timeOf(r.at)}`))) : []));
  if (onOpen) open.focus();
  if (key) [...changedEl.querySelectorAll('.changed-row')].find((n) => n.dataset.id === key)?.focus();
}

function showNew(r) {
  if (compact) pickList(false);
  if (find(r.key)) return openFile(r.key, true);
  alertBar(tr('couldNotRead', r.key, tr('changedGone')));
}

// The old words and the new ones, line by line, and the one button that puts the old ones back
async function showOld(r) {
  if (doc) {
    clearTimeout(doc.timer);
    await save(doc).catch(() => {}); // an unsaved draft is also kept in this tab's storage
    destroyEditor(doc);
    doc = null;
  }
  oldShown = r;
  current = '';
  if (compact) pickList(false);
  drawList();
  let now = '';
  try {
    now = (await call('read', LA.refOf(space, keyParts(r.key)))).text;
  } catch { /* deleted: all of it is old */ }
  if (oldShown !== r) return;
  const back = el('button', { id: 'put-back', type: 'button', onclick: async () => {
    back.disabled = true;
    try {
      const key = await MegatabsKept.putBack(r, call, space);
      await refreshList();
      if (!find(key)) return;
      await openFile(key, true);
      toast(tr('putBackDone', key));
    } catch (e) {
      back.disabled = false;
      alertBar(tr('notRestored', e.message || e.code));
    }
  } }, tr('putBack'));
  const lines = MegatabsKept.compare(r.text, now);
  docEl.replaceChildren(
    el('div', { class: 'doc-bar' }, el('div', { class: 'bar-left' }, el('span', { id: 'old-name', tabindex: '-1' }, r.key)), back),
    el('p', { class: 'dim' }, tr('changedLegend')),
    el('div', { class: 'compare', id: 'compare' }, ...lines.map(([what, line]) => el({ same: 'div', out: 'del', in: 'ins' }[what], {}, line))));
  docEl.scrollTop = 0;
  document.getElementById('old-name').focus(); // a keyboard goes on from here, a screen reader says which note
}
const keyParts = (key) => { const p = key.split('/'); return { file: p.pop(), ...(p.length ? { folder: p[0] } : {}) }; };

// ---------------------------------------------------------------- New note

// Compact: the picker opens and closes the list; picking a file closes it again
function pickList(open) {
  rootEl.classList.toggle('open', open);
  pickEl.setAttribute('aria-expanded', String(open));
}
pickEl.addEventListener('click', () => pickList(!rootEl.classList.contains('open')));
listEl.addEventListener('click', (e) => {
  if (compact && e.target.closest?.('.file')) pickList(false);
});

newBtn.addEventListener('click', () => {
  // No helper and no folder yet: a name typed now could only fail, so New note asks for the folder first
  if (!store) return chooseFolder();
  if (document.getElementById('new-name')) return;
  const inCanvas = room === 'canvas';
  const label = tr(inCanvas ? 'canvasName' : 'noteName');
  const input = el('input', { id: 'new-name', class: 'inline', placeholder: label, 'aria-label': label, maxlength: '120' });
  const msg = el('div', { class: 'error', id: 'new-msg' });
  const wrap = el('div', { class: 'new-wrap' }, input, msg);
  listEl.before(wrap);
  input.focus();
  const close = () => wrap.remove();
  input.addEventListener('keydown', async (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      return close();
    }
    if (e.key !== 'Enter' || e.isComposing) return;
    const made = await LA.createFile(call, space, input.value, inCanvas);
    if (made.empty) return close();
    if (!made.ok) {
      msg.textContent = made.error === 'nameTaken' ? tr('nameTaken') : made.error === 'nameBad' ? tr('nameBad') : tr('notCreated', made.message);
      return;
    }
    const file = made.file;
    close();
    await refreshList();
    if (inCanvas) return openCanvas(file, true);
    await openFile(file, true);
    startEdit();
    const ta = doc?.editor?.textarea;
    if (ta) ta.setSelectionRange(ta.value.length, ta.value.length);
  });
});


// Double-click a name, or its Rename button: the name becomes a field. An existing name is refused and nothing moves.
// The field lives in `renameFor`, not in the row, so a redraw of the list (a file opening, a push from the host)
// does not take it away.
function startRename(f) {
  if (renameFor?.key === f.key) return;
  renameFor = { key: f.key, text: plainName(f.file), msg: '' };
  drawList();
  focusRename(true);
}

function focusRename(select) {
  const i = listEl.querySelector('input.rename');
  if (!i) return;
  i.focus();
  if (select) i.select();
}

function renameRow(f) {
  const input = el('input', { class: 'inline rename', 'aria-label': tr('renameNewName', f.key), maxlength: '120', value: renameFor.text });
  const msg = el('div', { class: 'error', role: 'status' }, renameFor.msg);
  const close = () => {
    renameFor = null;
    drawList();
  };
  input.addEventListener('input', () => {
    if (renameFor) renameFor.text = input.value;
  });
  input.addEventListener('blur', () => setTimeout(() => {
    if (input.isConnected && renameFor && document.activeElement !== input) close(); // clicked elsewhere
  }, 150));
  input.addEventListener('keydown', async (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      return close();
    }
    if (e.key !== 'Enter' || e.isComposing) return;
    const to = LA.renameTarget(f, input.value);
    if (!to) return close(); // nothing typed, or the same name
    const err = await doRename(f, to);
    if (renameFor) {
      if (err) {
        renameFor.msg = err;
        drawList();
        focusRename(false);
      } else close();
    }
  });
  return el('div', { class: 'row' }, el('div', { class: 'new-wrap' }, input, msg));
}

// Returns a message when it did not happen. The open file and its draft follow the rename.
async function doRename(f, to) {
  const isOpenNote = doc && doc.key === f.key;
  const isOpenCanvas = room === 'canvas' && canvasFile === f.key;
  if (isOpenNote && doc.conflict) return tr('resolveFirst');
  if (isOpenNote) {
    clearTimeout(doc.timer);
    await save(doc).catch(() => {});
    if (doc.conflict || dirty(doc)) return tr('notSavedYetRename');
  }
  if (isOpenCanvas) await canvasHandle?.flush().catch(() => {});
  renaming = f.key;
  const done = await LA.renameFile(call, space, f, to);
  if (!done.ok) {
    renaming = '';
    if (done.error === 'nameTaken') return tr('nameTaken');
    if (done.error === 'nameBad') return tr('nameBad');
    if (done.error === 'fileGone') return tr('fileGone');
    return tr('notRenamed', done.message);
  }
  const newKey = done.key;
  moveDraft(f.key, newKey);
  try {
    await refreshList();
    if (isOpenNote) {
      doc.key = newKey;
      doc.file = to;
      current = newKey;
      history.replaceState(null, '', '#' + encodeURIComponent(newKey));
      rememberOpen(newKey);
      drawList();
      draw();
    } else if (isOpenCanvas) {
      await leaveCanvas();
      renaming = '';
      await openCanvas(newKey, true);
    } else if (current === f.key) current = newKey;
    if (!isOpenNote && !isOpenCanvas) drawList();
  } finally {
    renaming = '';
  }
  return '';
}

// ---------------------------------------------------------------- Delete and Undo

function toast(text, undo) {
  const item = el('div', { class: 'toast-item' }, el('span', {}, text));
  let timer;
  const gone = () => {
    clearTimeout(timer);
    item.remove();
    toastEl.hidden = !toastEl.children.length;
  };
  if (undo) {
    item.append(el('button', { class: 'quiet', type: 'button', onclick: async () => {
      gone();
      await undo();
    } }, tr('undo')));
  }
  toastEl.append(item);
  toastEl.hidden = false;
  timer = setTimeout(gone, UNDO_MS);
}

// Moves the file to ~/Spaces/.trash/<space>/[<folder>/]<name> <timestamp> (never deletes it); "Undo" brings it back
// quiet: the side panel asked (one-list-board.js): it shows the toast and the Undo, and gets { trashId } or { message } back
async function doDelete(f, quiet) {
  const isOpenNote = doc && doc.key === f.key;
  const isOpenCanvas = room === 'canvas' && canvasFile === f.key;
  const refuse = (message) => { alertBar(message); return { message }; };
  if (isOpenNote && doc.conflict) return refuse(tr('resolveFirstDelete'));
  if (isOpenNote) {
    clearTimeout(doc.timer);
    await save(doc).catch(() => {});
    if (doc.conflict || dirty(doc)) return refuse(tr('notSavedYetDelete'));
  }
  if (isOpenCanvas) await canvasHandle?.flush().catch(() => {});
  const r = await LA.trashFile(call, space, f);
  if (!r.ok) return refuse(tr('notDeleted', r.message));
  const title = shownTitle(f);
  if (isOpenNote) {
    destroyEditor(doc);
    try { drafts.remove(draftKey(f.key)); } catch { /* nothing to remove */ }
    doc = null;
    current = '';
  }
  if (isOpenCanvas) {
    await leaveCanvas();
    current = '';
  }
  await refreshList();
  if (room === 'canvas') {
    if (isOpenCanvas) canvases.length ? openCanvas(canvases[0].key, true) : canvasNote(emptyCanvasNote());
  } else if (isOpenNote) {
    files.length ? openFile(files[0].key, true) : note(emptyNote());
  }
  if (quiet) return { trashId: r.trashId };
  toast(tr('deletedToast', title), async () => {
    const back = await LA.restoreFile(call, space, f, r.trashId); // a taken name comes back as "name (restored)"
    if (!back.ok) return alertBar(tr('notRestored', back.message));
    await refreshList();
    if (back.kind === 'canvas') {
      if (room === 'canvas') openCanvas(back.key, true);
    } else if (room === 'notes') openFile(back.key, true);
  });
}

// ---------------------------------------------------------------- Rooms

// Leaves the open room (what is unsaved is written first) and shows the other one. For Notes, `file`
// is the note to open; for Canvas, the canvas.
async function switchRoom(to, file) {
  if (to !== room) {
    if (room === 'notes') {
      if (doc) {
        clearTimeout(doc.timer);
        await save(doc).catch(() => {}); // an unsaved draft is also kept in this tab's storage
        destroyEditor(doc);
        doc = null;
      }
      docEl.hidden = true;
    } else {
      await leaveCanvas();
      canvasEl.hidden = true;
    }
    room = to;
    current = '';
    oldShown = null;
    addressBlock = false;
    history.replaceState(null, '', to === 'canvas' ? '#:canvas' : '#');
    if (query.trim()) searcher.again();
    drawList();
    drawChanged();
  }
  if (to === 'canvas') return showCanvasRoom(file);
  docEl.hidden = false;
  canvasEl.hidden = true;
  if (file) return openFile(file, true);
  if (!files.length) return note(emptyNote());
  openFirst();
}

roomBtns.notes.addEventListener('click', () => switchRoom('notes'));
roomBtns.canvas.addEventListener('click', () => switchRoom('canvas'));

// A file card on a canvas that points at a note of this space opens it in Notes
function showNote(file) {
  if (find(file)) switchRoom('notes', file);
}

// ---------------------------------------------------------------- Keys, links, lifecycle

const typing = (t) => t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 's' && doc?.mode === 'edit') {
      e.preventDefault();
      save(doc);
    }
    return;
  }
  if (e.key === 'Escape' && rootEl.classList.contains('open') && !typing(e.target)) {
    e.preventDefault();
    pickList(false);
    pickEl.focus();
  } else if (e.key === 'Escape' && doc?.mode === 'edit') {
    e.preventDefault();
    finishEdit();
  } else if ((e.key === 'e' || e.key === 'E') && doc?.mode === 'read' && !typing(e.target) && !e.isComposing) {
    e.preventDefault();
    startEdit();
  }
});

docEl.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[data-md]');
  if (!a) return;
  e.preventDefault();
  const name = a.getAttribute('data-md');
  // A link inside a mega tab folder's note is relative to that folder; one at the top is relative to the space
  const key = doc?.folder && find(`${doc.folder}/${name}`) ? `${doc.folder}/${name}` : name;
  openFile(key, true);
});

// Leaving the tab saves what is typed
document.addEventListener('visibilitychange', () => {
  if (document.hidden && doc) save(doc);
  if (document.hidden) flushCanvas();
});

// After a (code) reload of the extension this page's connection is gone: reload it. An unsaved draft
// is kept in this tab's storage and comes back in the editor.
setInterval(() => {
  if (!chrome.runtime?.id) {
    location.reload();
  }
}, 1000);

// The file last open in this space comes back when the address names none
async function boot() {
  await loadReader();
  if (!location.hash.slice(1)) {
    try {
      const got = (await chrome.storage.local.get(lastKey))[lastKey];
      if (typeof got === 'string' && got) {
        history.replaceState(null, '', '#' + encodeURIComponent(got));
        room = roomOf(got);
        fromLast = true;
      }
    } catch { /* no storage: the first note opens */ }
  }
  connect();
}

boot();
