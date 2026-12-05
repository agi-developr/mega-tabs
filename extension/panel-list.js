// The one list under the open mega tab (Island 2a; decided 12-04, answers § b: "notes first, pages below, one list";
// "no extra lines per page"; closed pages fold to one "N closed" row). Pure: no chrome.* here, so node tests load it.
//
// It is drawn only behind the panel switch: Edge reveal on at size "drawer" (the whole panel out of the left edge,
// decide/PANEL-ONE-1335.md § B). With the switch off the panel draws exactly what it drew before.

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
  function pagesOf(tabs, stashUrl) {
    if (!Array.isArray(tabs)) return [];
    return tabs
      .filter((t) => t && typeof t.id === 'number' && !t.pinned && !(stashUrl && (t.url || t.pendingUrl || '').startsWith(stashUrl)))
      .slice()
      .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
      .map((t) => ({ id: t.id, title: t.title || t.url || t.pendingUrl || '', url: t.url || t.pendingUrl || '', active: !!t.active }));
  }

  // The tabs closed in this mega tab (megatabs.js megaClosedAll, per space, newest first), by its workspace id
  function closedOf(closedBySpace, space, wsId) {
    const list = closedBySpace && Array.isArray(closedBySpace[space]) ? closedBySpace[space] : [];
    return list.filter((e) => e && e.ws === wsId);
  }

  // The list in drawing order: every note, then every page, then one "N closed" row when anything was closed.
  // open: the fold is opened, so the closed tabs follow the row, one row each.
  function build({ notes = [], pages = [], closed = [], open = false } = {}) {
    const items = [
      ...notes.map((n) => ({ kind: 'note', ...n })),
      ...pages.map((p) => ({ kind: 'page', ...p })),
    ];
    if (closed.length) {
      items.push({ kind: 'closed', count: closed.length, open: !!open });
      if (open) for (const e of closed) items.push({ kind: 'closed-page', ...e });
    }
    return items;
  }

  return { isOn, notesOf, pagesOf, closedOf, build };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = PanelList;
