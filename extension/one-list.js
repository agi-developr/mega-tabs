// One place to navigate: the Board page's list, drawn inside the side panel's own list. Behind a switch that is OFF
// unless this extension copy holds one-list.json { "on": true }; off, nothing here asks anything or draws anything.
// What a click does to the files is list-actions.js (shared with the Board page); this file only draws, and keeps what the
// list shows: the space's files, the search, the Notes / Canvas choice, what is unfolded, a name being typed.

const OneList = (() => {
  const HOST = 'com.megatabs.board';
  const CHANNEL = 'megatabs-one-list';   // the panel asks a Board page to rename or delete the file it has open
  const CLAIM_MS = 500;                  // a Board that has the file says so at once
  const DONE_MS = 15000;                 // and then saves and does it
  const UNDO_MS = 10000;
  const DOUBLE_MS = 350;                 // in the drawer a click waits this long for its second
  const LA = () => MegatabsListActions;

  let on = false;
  let serving = false;   // the zoom panel (panel-zoom.js) draws the files itself and uses this file's storage and rows
  let env = null;        // { el, root, render, openPage, windowId, inDrawer, done, fail }
  let store = null;
  let hostStore = null;
  let retry = null;
  let off = null;        // files off: { why, handle? }
  let stopped = false;   // the helper stopped and is being tried again
  let space = '';        // the space whose files are listed
  let data = null;       // { folder, files, canvases, groups }
  let room = 'notes';    // 'notes' | 'canvas'
  let shown = { space: '', key: '' };   // the file open on this window's Board tab in front
  let hits = null;
  let searcher = null;
  const open = new Set();   // unfolded: 'mega:<name>' and 'folder:<name>'
  let naming = null;     // { at: folder or '', canvas, wrap, input, msg }
  let renaming = null;   // { key, wrap, input, msg }
  let search = null;     // the search field: one node, kept across redraws
  let toastBox = null;
  let opening = 0;       // the drawer's click that is waiting to open

  async function load() {
    on = await fetch(chrome.runtime.getURL('one-list.json'), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => j?.on === true).catch(() => false);
    return on;
  }

  function init(e) {
    env = e;
    if (!on && !serving) return;
    if (on) document.body.classList.add('one-list');
    // A Board page asks whether a list is on screen in its window (one-list-board.js)
    const ear = new BroadcastChannel(CHANNEL);
    ear.onmessage = ({ data: m }) => {
      if (m?.op === 'listed' && m.windowId === env.windowId && document.visibilityState !== 'hidden') ear.postMessage({ id: m.id, listed: true });
    };
    chrome.permissions?.onAdded?.addListener(() => { if (!hostStore) connect(); });
    connect();
  }

  // ------------------------------------------------------------ Storage: the helper first, else the folder the user picked before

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
        if (/forbidden/i.test(why)) off = { why: tr('hostForbidden', installCommand()) };
        else stopped = true;
        retry = setTimeout(connect, 2000);
        env.render();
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
    begin(s).catch((e) => { if (e.code !== 'offline') env.fail(e); });   // offline: onGone says it
  }

  async function hostMissing(why) {
    if (store?.kind === 'folder') return;
    let handle = null;
    try { handle = await MegatabsStorage.folderKeep.load(); } catch { /* no remembered folder */ }
    if (handle) {
      let p = 'prompt';
      try { p = await MegatabsStorage.folderKeep.permission(handle); } catch { /* asked for below */ }
      if (p === 'granted') return useFolder(handle);
    }
    off = { why, ...(handle ? { handle } : {}) };
    stopped = false;
    if (hasNative()) retry = setTimeout(connect, 5000);
    env.render();
  }

  async function useFolder(handle) {
    clearTimeout(retry);
    hostStore?.close?.();
    hostStore = null;
    const s = MegatabsStorage.createFolderStorage(handle);
    s.onPush = onPush;
    await begin(s);
  }

  async function begin(s) {
    store = s;
    const p = await call('ping');
    s.max = p.max || s.max || 0;
    off = null;
    stopped = false;
    if (space) await list();
    env.render();
  }

  function call(type, args = {}) {
    if (!store) return Promise.reject(Object.assign(new Error(tr('noAnswer')), { code: 'offline' }));
    return store.call(type, args);
  }

  async function list() {
    const at = space;
    await call('watch', { space: at });
    const r = await LA().listSpace(call, at);
    if (at === space) data = r;
  }

  function onPush(msg) {
    if (msg?.type !== 'changed' || msg.space !== space) return;
    data = { folder: !msg.error, ...LA().splitFiles(msg.error ? {} : msg) };
    if (search?.value.trim()) searcher?.again();
    env.render();
  }

  // The space shown changed: its files are listed, and nothing typed for the other one stays
  function use(view) {
    if (view === space) return;
    space = view;
    data = null;
    hits = null;
    naming = renaming = null;
    open.clear();
    if (search) search.value = '';
    const asker = LA().createSearcher(call, view, (h) => {
      if (searcher !== asker) return;
      hits = h;
      env.render();
    });
    searcher = asker;
    if (store) list().then(() => env.render(), (e) => { if (e.code !== 'offline') env.fail(e); });
  }

  // The file open on the Board tab in front is the current row; a canvas in front shows the Canvas list
  async function sync() {
    if (!on && !serving) return;
    const [t] = await chrome.tabs.query({ windowId: env.windowId, active: true });
    const url = t?.url || t?.pendingUrl || '';
    const next = { space: '', key: '' };
    if (url.startsWith(chrome.runtime.getURL('board.html') + '?')) {
      try {
        const u = new URL(url);
        next.space = u.searchParams.get('space') || '';
        next.key = decodeURIComponent(u.hash.slice(1));
      } catch { /* an address that names no file: no row is current */ }
    }
    if (next.key && next.key !== shown.key) room = /\.canvas$/i.test(next.key) || next.key === ':canvas' ? 'canvas' : 'notes';
    shown = next;
  }

  const isCurrent = (f) => shown.space === space && shown.key === f.key;

  // ------------------------------------------------------------ Opening a file on the Board page

  async function openFile(f, extra = {}, at = space) {
    const hash = [f.folder, f.file].filter(Boolean).map(encodeURIComponent).join('/');
    try {
      // What the address cannot say (the match to show, the editor to open) waits for the Board page here
      await chrome.storage.session.set({ oneListAsk: { space: at, windowId: env.windowId, key: f.key, at: Date.now(), ...extra } });
      await env.openPage('board.html', '?space=' + encodeURIComponent(at), '#' + hash);
      env.done();
    } catch (e) {
      env.fail(e);
    }
  }

  // Asks the Board page that has this file open to do it itself (it saves first and follows the file). null: none has it.
  // With the file open on two pages, one of them does it and the other is refused: the one that did it is the answer.
  function onBoard(at, msg) {
    return new Promise((resolve) => {
      const id = crypto.randomUUID();
      const channel = new BroadcastChannel(CHANNEL);
      let timer;
      let waiting = 0;
      const end = (v) => {
        clearTimeout(timer);
        channel.close();
        resolve(v);
      };
      channel.onmessage = ({ data: m }) => {
        if (m?.id !== id) return;
        if (m.claim) {
          waiting++;
          clearTimeout(timer);
          timer = setTimeout(() => end({ message: tr('noAnswer') }), DONE_MS);
        } else if (m.done && (--waiting <= 0 || m.result.trashId || m.result.message === '')) end(m.result);
      };
      timer = setTimeout(() => end(null), CLAIM_MS);
      channel.postMessage({ id, space: at, ...msg });
    });
  }

  // ------------------------------------------------------------ New note, new canvas

  function startNew(at, canvas = room === 'canvas') {
    // No helper and no folder yet: a name typed now could only fail, so the folder is asked for first
    if (!store) return chooseFolder();
    const { el } = env;
    const label = tr(canvas ? 'canvasName' : 'noteName');
    const input = el('input', { class: 'inline ol-new', placeholder: label, 'aria-label': label, maxlength: '120' });
    const msg = el('div', { class: 'error', role: 'status' });
    const n = { at, canvas, input, msg, wrap: el('div', { class: 'ol-name' }, input, msg) };
    naming = n;
    const close = () => {
      if (naming !== n) return;
      naming = null;
      env.render();
    };
    input.addEventListener('blur', () => setTimeout(() => { if (!input.value.trim() && document.activeElement !== input) close(); }, 150));
    input.addEventListener('keydown', async (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); return close(); }
      if (e.key !== 'Enter' || e.isComposing) return;
      // A mega tab with no folder yet: the file is made at the top of the space, as the Board page made every new file
      const folder = data?.groups.includes(at) ? at : '';
      const of = space;
      const made = await LA().createFile(call, of, input.value, canvas, folder);
      if (made.empty) return close();
      if (!made.ok) {
        msg.textContent = made.error === 'nameTaken' ? tr('nameTaken') : made.error === 'nameBad' ? tr('nameBad') : tr('notCreated', made.message);
        return;
      }
      close();
      const f = { file: made.file, ...(folder ? { folder } : {}) };
      f.key = LA().keyOf(f);
      await list().catch(env.fail);
      await openFile(f, canvas ? {} : { edit: true }, of);
    });
    env.render();
    input.focus();
  }

  function newRow(at) {
    if (naming && naming.at === at) return naming.wrap;
    const canvas = room === 'canvas';
    return env.el('button', {
      class: 'item ol-add', type: 'button', 'data-ol-key': 'new:' + at, disabled: data && !data.folder ? 'disabled' : null,
      title: tr(canvas ? 'newCanvasTitle' : 'newNoteTitle'), onclick: () => startNew(at),
    }, env.el('span', { class: 'it' }, tr(canvas ? 'newCanvas' : 'newNote')));
  }

  // ------------------------------------------------------------ Rename, delete, Undo

  const shownTitle = (f) => (f.folder && /^megatab\.md$/i.test(f.file) ? tr('howItWorks') : f.title || LA().plainName(f.file));

  function startRename(f) {
    clearTimeout(opening);
    if (renaming?.key === f.key) return;
    const { el } = env;
    const input = el('input', { class: 'inline ol-rename', 'aria-label': tr('renameNewName', f.key), maxlength: '120' });
    input.value = LA().plainName(f.file);
    const msg = el('div', { class: 'error', role: 'status' });
    const r = { key: f.key, input, msg, wrap: el('div', { class: 'ol-name' }, input, msg) };
    renaming = r;
    const close = () => {
      if (renaming !== r) return;
      renaming = null;
      env.render();
    };
    input.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== input) close(); }, 150));
    input.addEventListener('keydown', async (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); return close(); }
      if (e.key !== 'Enter' || e.isComposing) return;
      const to = LA().renameTarget(f, input.value);
      if (!to) return close();
      const message = await rename(f, to);
      if (message) msg.textContent = message;
      else close();
    });
    env.render();
    input.focus();
    input.select();
  }

  // '' when done, else what to say
  async function rename(f, to) {
    const at = space;
    let message = '';
    const board = await onBoard(at, { op: 'rename', key: f.key, to });
    if (board) message = board.message || '';
    else {
      const r = await LA().renameFile(call, at, f, to);
      if (r.ok) await moveDraft(at, f.key, r.key);
      else message = r.error === 'nameTaken' ? tr('nameTaken') : r.error === 'nameBad' ? tr('nameBad') : r.error === 'fileGone' ? tr('fileGone') : tr('notRenamed', r.message);
    }
    if (!message) await list().catch(env.fail);
    return message;
  }

  // Text typed on a Board page and not yet saved is kept under the file's name (board.js draftKey): it follows a rename
  async function moveDraft(at, from, to) {
    const place = await store.place(at); // its folder's name, as board.js keeps it
    const key = (k) => `board-draft:${place}/${k}`;
    const v = (await chrome.storage.local.get(key(from)))[key(from)];
    if (v === undefined) return;
    await chrome.storage.local.set({ [key(to)]: v });
    await chrome.storage.local.remove(key(from));
  }

  async function remove(f) {
    clearTimeout(opening);
    const at = space;
    const board = await onBoard(at, { op: 'delete', key: f.key });
    let trashId = board?.trashId;
    if (!board) {
      const r = await LA().trashFile(call, at, f);
      if (r.ok) trashId = r.trashId;
      else return env.fail(new Error(tr('notDeleted', r.message)));
    } else if (!trashId) return env.fail(new Error(board.message));
    await list().catch(env.fail);
    env.render();
    toast(tr('deletedToast', shownTitle(f)), async () => {
      const back = await LA().restoreFile(call, at, f, trashId);
      if (!back.ok) return env.fail(new Error(tr('notRestored', back.message)));
      await list().catch(env.fail);
      env.render();
      if (board) await openFile({ ...f, file: back.file, key: back.key }, {}, at);
    });
  }

  function toast(text, undo) {
    const { el } = env;
    if (!toastBox) {
      toastBox = el('div', { class: 'ol-toast', role: 'status' });
      document.body.append(toastBox);
    }
    const item = el('div', { class: 'ol-toast-item' }, el('span', {}, text));
    const gone = () => { clearTimeout(timer); item.remove(); };
    const timer = setTimeout(gone, UNDO_MS);
    item.append(el('button', { class: 'quiet', type: 'button', onclick: () => { gone(); undo().catch(env.fail); } }, tr('undo')));
    toastBox.append(item);
  }

  // ------------------------------------------------------------ Folder line, files off

  async function chooseFolder() {
    // A page framed in a web page (the drawer) may not open a folder picker: the Board page asks instead
    if (env.inDrawer) {
      const at = space;
      try {
        await chrome.storage.session.set({ oneListAsk: { space: at, windowId: env.windowId, folder: true, at: Date.now() } });
        await env.openPage('board.html', '?space=' + encodeURIComponent(at));
        env.done();
      } catch (e) {
        env.fail(e);
      }
      return;
    }
    if (await LA().changeFolder(MegatabsStorage.folderKeep)) location.reload();
  }

  // The one quiet line at the top: files off, the helper stopped, or an empty room
  function stateLine() {
    const { el } = env;
    const button = (id, text, onclick, title) => el('button', { class: 'quiet', id, type: 'button', onclick, title: title || null }, text);
    if (off) {
      const plain = off.why === tr('hostMissing', installCommand());
      return el('div', { class: 'ol-state' },
        el('div', {}, tr('filesOffLead') + ' ',
          button('ol-setup', tr('setUp'), () => env.openPage('home.html', '', '#setup').catch(env.fail), off.why),
          off.handle ? button('ol-allow', tr('allowFolder', off.handle.name), () => allow(off.handle)) : null,
          button('ol-retry', tr('retryBtn'), () => (hasNative() ? LA().retryNow(retry, connect) : askNative())),
          button('ol-choose', tr('chooseFolder'), chooseFolder)),
        plain ? null : el('div', {}, off.why));
    }
    if (stopped) return el('div', { class: 'ol-state' }, tr('hostStopped'));
    if (!data) return null;
    const canvas = room === 'canvas';
    if (data.folder && (canvas ? data.canvases : data.files).length) return null;
    const folderStore = store?.kind === 'folder';
    const text = canvas
      ? (folderStore ? tr('emptyCanvasFolder') : data.folder ? tr('emptyCanvasDir', space) : tr('noFolderCanvas', space))
      : (folderStore ? tr('emptyNotesFolder') : data.folder ? tr('emptyNotesDir', space) : tr('noFolderNotes', space));
    return el('div', { class: 'ol-state' }, text);
  }

  async function allow(handle) {
    if (env.inDrawer) return chooseFolder();
    let answer = 'denied';
    try { answer = await MegatabsStorage.folderKeep.ask(handle); } catch { /* denied */ }
    if (answer === 'granted') await useFolder(handle).catch(env.fail);
  }

  // ------------------------------------------------------------ Drawing

  const filesNow = () => (data ? (room === 'canvas' ? data.canvases : data.files) : []);
  const inFolder = (folder) => filesNow().filter((f) => (f.folder || '') === folder);

  function when(ms) {
    const d = new Date(ms);
    const now = new Date();
    if (d.toDateString() === now.toDateString()) {
      const t = new Intl.RelativeTimeFormat(tr('lang') || undefined, { numeric: 'auto' }).format(0, 'day');
      return t.charAt(0).toLocaleUpperCase() + t.slice(1);
    }
    return d.toLocaleDateString(tr('lang') || undefined, { day: 'numeric', month: 'short', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
  }

  // One file: its name and date, Rename and Delete on hover. With a search hit: two lines, the name then the matching text.
  function row(f, hit) {
    if (renaming?.key === f.key) return renaming.wrap;
    const { el } = env;
    const meta = f.unreadable ? tr('cannotOpenMeta', f.unreadable) : when(f.mtime);
    // The note already in front is not opened again (the drawer is still put away)
    const at = space; // the row's own space: the drawer's click waits, and another space can be in view when it fires
    const click = () => (!hit && shown.space === at && shown.key === f.key ? env.done() : openFile(f, hit ? { q: hit.q, ...(hit.node ? { node: hit.node } : {}) } : {}, at));
    // In the drawer, opening takes the list away: the click waits for its second, which renames
    const press = (e) => {
      clearTimeout(opening);
      if (e.detail >= 2) return startRename(f);
      if (env.inDrawer) opening = setTimeout(click, DOUBLE_MS);
      else click();
    };
    const main = el('button', {
      class: 'item note' + (isCurrent(f) ? ' current' : '') + (hit ? ' ol-hit' : ''), type: 'button',
      'data-ol-key': 'file:' + f.key, 'data-file': f.key, title: f.key, 'aria-current': isCurrent(f) ? 'page' : null,
      // The second click of a double click lands on a redrawn row: its click count says it is the second
      onclick: press,
    },
      el('span', { class: 'it' }, shownTitle(f), hit ? el('span', { class: 'ol-line' }, hit.snippet || meta) : null),
      hit ? null : el('span', { class: 'ol-date' }, meta));
    return el('div', { class: 'ol-row' }, main,
      el('span', { class: 'ol-acts' },
        el('button', { class: 'quiet ol-act-rename', type: 'button', 'aria-label': tr('renameLabel', f.key), title: tr('renameTitle'), onclick: () => startRename(f) }, tr('rename')),
        el('button', { class: 'quiet ol-act-delete', type: 'button', 'aria-label': tr('deleteLabel', f.key), title: tr('deleteTitle'), onclick: () => remove(f).catch(env.fail) }, tr('delete'))));
  }

  // The top of the list: search, Notes / Canvas, the state line. true: a search is on, and its results stand for the list.
  function head(box, view) {
    use(view);
    const { el } = env;
    if (!search) {
      search = el('input', { class: 'inline ol-search', type: 'search', placeholder: tr('search'), 'aria-label': tr('searchLabel'), autocomplete: 'off', spellcheck: 'false' });
      search.addEventListener('input', () => searcher.run(search.value));
      search.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        if (!search.value) return;
        e.preventDefault();
        search.value = '';
        searcher.run('');
      });
    }
    const tab = (name, key) => el('button', {
      class: 'mode ol-' + name, type: 'button', 'data-ol-key': 'room:' + name, 'aria-pressed': String(room === name),
      onclick: () => {
        room = name;
        naming = renaming = null;
        env.render();
      },
    }, tr(key));
    box.append(search, el('div', { class: 'modes ol-rooms', role: 'group', 'aria-label': tr('roomLabel') }, tab('notes', 'roomNotes'), tab('canvas', 'roomCanvas')));
    const line = stateLine();
    if (line) box.append(line);
    if (!hits || !search.value.trim()) return false;
    const canvas = room === 'canvas';
    const found = LA().hitRows(hits, filesNow(), canvas);
    if (!found.length) box.append(el('p', { class: 'dim ol-none' }, tr('noMatches')));
    for (const h of found) box.append(row(h.f, { q: search.value.trim(), node: h.node, snippet: h.snippet }));
    return true;
  }

  // The files of a mega tab's folder, as the panel's list takes notes (panel-list.js build)
  const notesOf = (mega) => (mega ? inFolder(mega).map((f) => ({ file: f.file, folder: mega, title: shownTitle(f), f })) : []);

  function toggle(key, label, kids) {
    const isOpen = open.has(key);
    return env.el('button', {
      class: kids ? 'item ol-folder' : 'ol-unfold quiet', type: 'button', 'data-ol-key': key, 'aria-expanded': String(isOpen), 'aria-label': label,
      onclick: (e) => {
        e.stopPropagation();
        if (!open.delete(key)) open.add(key);
        env.render();
      },
      ondblclick: (e) => e.stopPropagation(),
    }, ...(kids || [isOpen ? '\u25be' : '\u25b8']));
  }

  // A mega tab that is not the current one unfolds where it is, without being switched to
  function unfold(box, megaRow, mega) {
    if (!notesOf(mega).length) return;
    megaRow.append(toggle('mega:' + mega, mega, null));
    if (!open.has('mega:' + mega)) return;
    box.append(env.el('div', { class: 'mega-list', 'data-mega': mega }, ...inFolder(mega).map((f) => row(f))));
  }

  // The space's own files and the folders no mega tab is named after; then the folder line at the foot
  function rest(box, megaNames) {
    const { el } = env;
    const own = inFolder('');
    const folders = (data?.groups || []).filter((g) => !megaNames.includes(g) && inFolder(g).length);
    if (data?.folder || !store) {
      box.append(el('div', { class: 'ol-head' }, el('span', {}, tr('notInMega')),
        el('button', { class: 'quiet ol-add-top', type: 'button', 'data-ol-key': 'new-top', title: tr(room === 'canvas' ? 'newCanvas' : 'newNote'), 'aria-label': tr(room === 'canvas' ? 'newCanvas' : 'newNote'), onclick: () => startNew('') }, '+')));
      if (naming && naming.at === '') box.append(naming.wrap);
    }
    const kids = own.map((f) => row(f));
    for (const g of folders) {
      kids.push(toggle('folder:' + g, g, [el('span', { class: 'it' }, g), el('span', { class: 'ol-date' }, String(inFolder(g).length))]));
      if (open.has('folder:' + g)) kids.push(el('div', { class: 'mega-list' }, ...inFolder(g).map((f) => row(f))));
    }
    if (kids.length) box.append(el('div', { class: 'ol-rest' }, ...kids));
    const where = whereLine();
    if (!where) return;
    queueMicrotask(() => env.root.append(where));   // after the whole list is in the page: the last thing in it
  }

  // The folder the user picked, and the way to change it; nothing with the helper
  function whereLine() {
    const { el } = env;
    const line = LA().folderLine(store);
    return line ? el('div', { class: 'ol-where' }, el('span', {}, tr('folderLabel', line.name)), ' ',
      el('button', { class: 'quiet', type: 'button', id: 'ol-change', onclick: chooseFolder }, tr('change'))) : null;
  }

  // ------------------------------------------------------------ For the zoom panel: the parts, drawn in its own order

  const serve = () => { serving = true; on = false; };
  // Notes and canvases of a mega tab's folder ('': the space's own)
  const filesOf = (folder) => (data ? [...data.files, ...data.canvases].filter((f) => (f.folder || '') === folder) : []);
  // Only what stops the user: files off, the helper stopped, no folder for this space yet
  const filesLine = () => (off || stopped || (data && !data.folder) ? stateLine() : null);
  const nameField = (at) => (naming?.at === at ? naming.wrap : null);
  const canMake = () => !!store && !!data?.folder;

  function focusKey(a) {
    if (!a?.classList) return null;
    for (const c of ['ol-search', 'ol-rename', 'ol-new']) if (a.classList.contains(c)) return '.' + c;
    const key = a.getAttribute?.('data-ol-key');
    return key ? `[data-ol-key="${CSS.escape(key)}"]` : null;
  }

  return {
    load, init, sync, head, notesOf, row, newRow, unfold, rest, focusKey, shownTitle,
    serve, use, startNew, filesOf, filesLine, whereLine, nameField, canMake,
    get on() { return on; },
    CHANNEL,
  };
})();
