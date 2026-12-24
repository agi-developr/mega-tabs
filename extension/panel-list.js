// The one list under the open mega tab. Pure: no chrome.* here, so node tests load it.
//
// It is drawn only behind the panel switch: Edge reveal on at size "drawer". With the switch off the panel draws exactly what it drew before.

const PanelList = (() => {
  // The panel switch, read from storage.local megaEdge = { on, side, size } (edge.js)
  const isOn = (edge) => !!edge && typeof edge === 'object' && edge.on === true && edge.size === 'drawer';

  // The notes of one mega tab: the .md files in ~/Spaces/<space>/<mega tab>/ as the host lists them (host/core.js list),
  // its MEGATAB.md never (that file is the mega tab itself), unreadable ones never. Order: as the host gives it.
  function notesOf(reply, mega) {
    if (!reply || !Array.isArray(reply.folders) || typeof mega !== 'string' || !mega) return [];
    const folder = reply.folders.find((f) => f && f.folder === mega);
    if (!folder || !Array.isArray(folder.files)) return [];
    return folder.files
      .filter((f) => f && typeof f.file === 'string' && /\.md$/i.test(f.file) && !/^megatab\.md$/i.test(f.file) && !f.unreadable)
      .map((f) => ({ file: f.file, folder: mega, title: (typeof f.title === 'string' && f.title.trim()) || f.file.replace(/\.md$/i, '') }));
  }

  // The pages of the mega tab shown in this window: its tabs in tab order, without pinned tabs (they belong to every
  // mega tab) and without the engine's stash marker.
  // hide: this extension's own pages the list stands in for (the room page = the Room entry, Settings = the foot); a tab
  // whose address, without its query and hash, is one of them is left out.
  function pagesOf(tabs, stashUrl, hide = []) {
    if (!Array.isArray(tabs)) return [];
    const bare = (u) => String(u || '').split('#')[0].split('?')[0];
    return tabs
      .filter((t) => t && typeof t.id === 'number' && !t.pinned && !(stashUrl && (t.url || t.pendingUrl || '').startsWith(stashUrl))
        && !hide.includes(bare(t.url || t.pendingUrl)))
      .slice()
      .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
      .map((t) => ({ id: t.id, title: t.title || t.url || t.pendingUrl || '', url: t.url || t.pendingUrl || '', active: !!t.active }));
  }

  // The tabs closed in this mega tab (megatabs.js megaClosedAll, per space, newest first), by its workspace id
  function closedOf(closedBySpace, space, wsId) {
    const list = closedBySpace && Array.isArray(closedBySpace[space]) ? closedBySpace[space] : [];
    return list.filter((e) => e && e.ws === wsId);
  }

  // The list in drawing order: Room first (when the open mega tab shows it), then every note, then every page, then one
  // "N closed" row when anything was closed. open: the fold is opened, so the closed tabs follow the row, one row each.
  // boardUrl: a tab of the Board reader open on one of the listed notes (#folder/file) is that note's row, marked current when
  // it is the tab in front, never a page row of its own.
  function build({ room = false, notes = [], pages = [], closed = [], open = false, boardUrl = '' } = {}) {
    const keyOf = (folder, file) => folder + '/' + file;
    const readerKey = (p) => {
      if (!boardUrl || !String(p.url || '').startsWith(boardUrl)) return null;
      // the whole hash is the reader's key (board.js keyOf: folder/file); the panel writes it as #folder/file, the reader
      // itself as one encoded part (#folder%2Ffile, board.js openFile), so it is decoded whole before it is compared
      const h = String(p.url).split('#').slice(1).join('#');
      if (!h) return null;
      try { return decodeURIComponent(h); } catch { return null; }
    };
    const noteKeys = new Set(notes.map((n) => keyOf(n.folder, n.file)));
    const reading = new Map();   // note key -> the reader tab is in front
    const shown = pages.filter((p) => {
      const k = readerKey(p);
      if (k === null || !noteKeys.has(k)) return true;
      reading.set(k, !!p.active || reading.get(k) === true);
      return false;
    });
    const items = [
      ...(room ? [{ kind: 'room' }] : []),
      ...notes.map((n) => ({ kind: 'note', ...n, active: reading.get(keyOf(n.folder, n.file)) === true })),
      ...shown.map((p) => ({ kind: 'page', ...p })),
    ];
    if (closed.length) {
      items.push({ kind: 'closed', count: closed.length, open: !!open });
      if (open) for (const e of closed) items.push({ kind: 'closed-page', ...e });
    }
    return items;
  }

  // with the switch on and 3 or more windows of no mega tab, they fold into one quiet
  // "Unsorted · N windows" row at the bottom. With 1 or 2 nothing changes (one unnamed row each). megaEdge.foldLoose
  // false turns the fold off (today's rows); it is on by default while the switch is on.
  const FOLD_AT = 3;
  const foldLoose = (edge, count) => isOn(edge) && edge.foldLoose !== false && Number.isInteger(count) && count >= FOLD_AT;

  // The one line at the top of a space's mega tabs: until the first switch it is the explanation of a mega tab
  // ('intro', never also at the bottom); after that, when none is open, the pick line; otherwise none.
  // i18n-keys: intro pickMega  (returned here, passed to tr by the panel)
  function topLine({ introSeen, hasMegas, anyOpen }) {
    if (!hasMegas) return null;
    if (!introSeen) return 'intro';
    return anyOpen ? null : 'pickMega';
  }

  return { isOn, notesOf, pagesOf, closedOf, build, foldLoose, FOLD_AT, topLine };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = PanelList;
