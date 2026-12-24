// The actions of a space's file list, with nothing drawn. The Board page and the side panel both call this one file, so a
// list action is written once. Pure: no chrome.*, no document and no Board-page globals here, so node tests load it. Every
// function takes what it needs: `call(type, args)` is the storage's one request door (the Board's call, storage.js), `space`
// is the space's name. Words shown to the user are not here: a result carries a code ('nameTaken', 'notCreated' ...) and the page
// picks its own text.

const MegatabsListActions = (() => {
  const keyOf = (f) => (f.folder ? `${f.folder}/${f.file}` : f.file);
  const extOf = (name) => (/\.canvas$/i.test(name) ? '.canvas' : '.md');
  const plainName = (name) => name.replace(/\.(md|canvas)$/i, '');
  // What a request about one file carries: the space, its folder (when it sits in one) and its name
  const refOf = (space, f) => ({ space, ...(f.folder ? { folder: f.folder } : {}), file: f.file });
  const EMPTY_CANVAS = '{\n\t"nodes": [],\n\t"edges": []\n}';

  // ------------------------------------------------------------ List files, grouped by folder

  // The storage's list reply as the page keeps it: notes and canvases apart, each file carrying its key, the folder names in order
  function splitFiles(r) {
    r = r || {};
    const all = [...(r.files || []), ...(r.folders || []).flatMap((g) => g.files || [])];
    for (const f of all) f.key = keyOf(f);
    return {
      files: all.filter((f) => f.kind !== 'canvas'),
      canvases: all.filter((f) => f.kind === 'canvas'),
      groups: (r.folders || []).map((g) => g.folder),
      dir: r.dir || '',
      max: r.max || 0,
      whole: !r.more, // false: the list was cut short, so a file missing from it is not a deleted one
    };
  }

  // Asks the storage for the space's files. A space whose folder does not exist answers `folder: false` with nothing listed;
  // a storage that is not connected ('offline') is thrown, as the caller waits for it.
  async function listSpace(call, space) {
    try {
      return { folder: true, ...splitFiles(await call('list', { space })) };
    } catch (e) {
      if (e.code === 'offline') throw e;
      return { folder: false, ...splitFiles({}) };
    }
  }

  // The list as rows in groups: the space's own files first (folder ''), then one group per folder that has any, in order
  function groupRows(all, groups) {
    const out = [{ folder: '', files: all.filter((x) => !x.folder) }];
    for (const g of groups) {
      const inGroup = all.filter((x) => x.folder === g);
      if (inGroup.length) out.push({ folder: g, files: inGroup });
    }
    return out;
  }

  // ------------------------------------------------------------ New note, new canvas

  // The file name a typed name makes: its extension is dropped if typed, and put on. null when nothing was typed.
  function newFileName(raw, canvas) {
    const name = String(raw ?? '').trim().replace(canvas ? /\.canvas$/i : /\.md$/i, '').trim();
    return name ? { name, file: name + (canvas ? '.canvas' : '.md') } : null;
  }

  // Creates the file. { ok: true, file } | { ok: false, empty: true } (nothing typed) | { ok: false, error, message }
  async function createFile(call, space, raw, canvas, folder) {
    const n = newFileName(raw, canvas);
    if (!n) return { ok: false, empty: true };
    try {
      await call('create', { space, ...(folder ? { folder } : {}), file: n.file, text: canvas ? EMPTY_CANVAS : `# ${n.name}\n\n` });
    } catch (e) {
      const error = e.code === 'conflict' ? 'nameTaken' : e.code === 'bad-name' ? 'nameBad' : 'notCreated';
      return { ok: false, error, message: e.message };
    }
    return { ok: true, file: n.file };
  }

  // ------------------------------------------------------------ Search titles and bodies

  // Which hits belong to the open room, as the files they point at, with the snippet to show (a title hit has none)
  function hitRows(hits, all, canvas) {
    const out = [];
    for (const h of hits.filter((x) => (x.kind === 'canvas') === canvas)) {
      const f = all.find((x) => x.key === keyOf(h));
      if (f) out.push({ f, line: h.line, node: h.node, snippet: h.snippet && !h.inTitle ? h.snippet : null });
    }
    return out;
  }

  // One question runs at a time; while it runs, the newest typed text waits and is asked next, so the answer shown always ends on
  // what is in the box. `onHits(hits)` is called with the storage's hits, [] when the search failed, null when the box is empty.
  // run(text) is called on every change of the box; again() asks the same text anew (the files changed under it).
  function createSearcher(call, space, onHits) {
    let text = '';
    let asked = '';
    let busy = false;
    function run(next) {
      text = String(next ?? '');
      if (!text.trim()) {
        asked = '';
        onHits(null);
        return;
      }
      if (busy) return;
      busy = true;
      (async () => {
        try {
          while (text.trim() && asked !== text.trim()) {
            const q = text.trim();
            let r;
            try {
              r = await call('search', { space, q });
            } catch {
              onHits([]);
              return;
            }
            asked = q;
            if (text.trim() === q) onHits(r.hits);
          }
        } finally {
          busy = false;
        }
      })();
    }
    return {
      run,
      again() {
        asked = '';
        run(text);
      },
      get text() { return text; },
    };
  }

  // ------------------------------------------------------------ Rename

  // The name a typed one makes for this file (its own extension kept), or null when nothing changes
  function renameTarget(f, raw) {
    const base = String(raw ?? '').trim().replace(/\.(md|canvas)$/i, '').trim();
    if (!base) return null;
    const to = base + extOf(f.file);
    return to === f.file ? null : to;
  }

  // { ok: true, key } with the file's new key | { ok: false, error, message }
  async function renameFile(call, space, f, to) {
    try {
      await call('rename', { ...refOf(space, f), to });
    } catch (e) {
      const error = e.code === 'exists' ? 'nameTaken' : e.code === 'bad-name' ? 'nameBad' : e.code === 'gone' ? 'fileGone' : 'notRenamed';
      return { ok: false, error, message: e.message };
    }
    return { ok: true, key: (f.folder ? f.folder + '/' : '') + to };
  }

  // ------------------------------------------------------------ Delete, with Undo

  // Moves the file to the trash (never deletes it). { ok: true, trashId } | { ok: false, error: 'notDeleted', message }
  async function trashFile(call, space, f) {
    try {
      const r = await call('trash', refOf(space, f));
      return { ok: true, trashId: r.trashId };
    } catch (e) {
      return { ok: false, error: 'notDeleted', message: e.message };
    }
  }

  // Undo: brings the file back. When its name was taken meanwhile it comes back as "name (restored)", never over the new file.
  // { ok: true, key, file, kind } | { ok: false, error: 'notRestored', message }
  async function restoreFile(call, space, f, trashId) {
    let back;
    try {
      back = await call('untrash', { space, trashId });
    } catch (e) {
      if (e.code !== 'exists') return { ok: false, error: 'notRestored', message: e.message };
      try {
        back = await call('untrash', { space, trashId, to: `${plainName(f.file)} (restored)${extOf(f.file)}` });
      } catch (e2) {
        return { ok: false, error: 'notRestored', message: e2.message };
      }
    }
    return { ok: true, key: keyOf(back), file: back.file, kind: extOf(back.file) === '.canvas' ? 'canvas' : 'note' };
  }

  // ------------------------------------------------------------ Folder line, change folder, files-off with retry

  // The folder line shows only when the files are in a folder the user picked (not the helper): { name } or null
  function folderLine(store) {
    return store && store.kind === 'folder' ? { name: store.name } : null;
  }

  // "Change": the folder picker, then the new folder is remembered. Gives the folder, or false when the user closed the picker (nothing
  // changes). A folder that cannot be remembered still works this visit, for a page that uses it without a reload.
  async function changeFolder(folderKeep) {
    let handle;
    try {
      handle = await folderKeep.pick();
    } catch {
      return false;
    }
    try {
      await folderKeep.save(handle);
    } catch { /* the folder works this visit; it is asked for again next time */ }
    return handle;
  }

  // The files-off line: whether to draw it, and how. The same line asked for again while it shows is not redrawn.
  // `last` is the signature of the line shown now ('' if none); `shown` says a line is on screen; `hostMissingText` is the plain
  // "helper missing" text, whose reason stays behind the Set up button. { redraw, sig, showReason }
  function filesOffState({ why, extraIds = [], last = '', shown = false, hostMissingText = '' }) {
    const sig = JSON.stringify([why, extraIds]);
    if (sig === last && shown) return { redraw: false, sig, showReason: false };
    return { redraw: true, sig, showReason: !!why && why !== hostMissingText };
  }

  // Retry: looks for the helper again now. The waiting timer is cleared first so two tries never overlap.
  function retryNow(timer, connect) {
    clearTimeout(timer);
    return connect();
  }

  return {
    keyOf, extOf, plainName, refOf, EMPTY_CANVAS,
    splitFiles, listSpace, groupRows,
    newFileName, createFile,
    hitRows, createSearcher,
    renameTarget, renameFile,
    trashFile, restoreFile,
    folderLine, changeFolder, filesOffState, retryNow,
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = MegatabsListActions;
