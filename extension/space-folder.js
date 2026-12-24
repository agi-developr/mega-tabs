// Which folder a space's notes are in, for someone without the helper (the Store build).
//
// With the helper a renamed space has its folder renamed. A browser cannot rename a folder the user picked, and copying it would put
// the user's files at risk, so the files stay where they are and the space remembers the names its folder can have: storage.local
// `spaceFolder`, { names, closed }.
//   names:  { [space]: [folder names, the oldest first] }, only for a space whose folder may have another name than the space.
//           The first one that is there is its folder. More than one, because the user may pick another folder in between, rename one by
//           hand, or have a Board open under the name before. []: a new space whose name still belongs to a renamed one; it gets a
//           free folder at its first note.
//   closed: { [workspace id]: { space, names } }: the same for a closed space whose name another space took; given back at Undo.
// The picked folder (storage.js) is the only reader; the helper never looks here. Rooms kept in the browser are not remembered
// but moved: they are one key each (megaRoomMoves in megatabs.js).
//
// Loaded by the service worker (importScripts) and by the pages that load storage.js or bubble-store.js; no DOM.

const SpaceFolder = (() => {
  const KEY = 'spaceFolder';
  const area = () => (typeof chrome === 'undefined' ? null : chrome.storage?.local); // storage.js also runs in node, without chrome
  const low = (s) => s.toLowerCase(); // most disks take "Work" and "work" for one folder
  const uniq = (list) => [...new Set(list)];
  const of = (names, space) => (Object.hasOwn(names, space) ? names[space] : undefined); // a space may be called "constructor"

  // One at a time across the worker and every page: a rename, a page noting a folder, a room being saved. Never nested.
  const alone = (fn) => (typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request('megatabs-names', fn) : fn());

  async function read() {
    const v = (await area()?.get(KEY))?.[KEY];
    return { names: { ...v?.names }, closed: { ...v?.closed } };
  }

  // Lowercase folder names that belong to other spaces
  const others = (st, space) =>
    new Set([...Object.entries(st.names).filter(([s]) => s !== space).flatMap(([, n]) => n), ...Object.values(st.closed).flatMap((c) => c.names)].map(low));

  // ---- the worker (saveWorkspaces): each gives the changed state, written together with the workspaces

  // The space `from` is now called `to`. moved: the helper renamed the folder itself, so there is nothing to remember.
  // gone: ids of closed mega tabs of an earlier space `to`
  function renamed(st, from, to, { moved = false, gone = [] } = {}) {
    const names = { ...st.names };
    const closed = { ...st.closed };
    delete names[from];
    delete names[to];
    if (moved) return { names, closed };
    const before = of(st.names, to) ?? (others(st, to).has(low(to)) ? [] : [to]);
    for (const id of gone) closed[id] ??= { space: to, names: before };
    const mine = of(st.names, from);
    if (mine?.[0] === to) return { names, closed }; // back to the name its folder has
    if (mine?.length !== 0) names[to] = uniq([...(mine ?? []), ...(mine && others(st, from).has(low(from)) ? [] : [from])]);
    else if (others({ names, closed }, to).has(low(to))) names[to] = [];
    return { names, closed };
  }

  // Spaces that just appeared (new, reopened, undone, imported), with the ids that came: a closed one gets its folders back; one
  // whose name is another's folder waits for a free one
  function appeared(st, spaces, ids = []) {
    const next = { names: { ...st.names }, closed: { ...st.closed } };
    for (const id of ids) {
      const was = next.closed[id];
      if (!was) continue;
      delete next.closed[id];
      if (spaces.includes(was.space)) next.names[was.space] = was.names;
    }
    for (const s of spaces) if (!of(next.names, s) && others(next, s).has(low(s))) next.names[s] = [];
    return next;
  }

  // ---- the picked folder

  // { names: list | undefined (only its own name), others, live: lowercase names of all spaces }
  async function look(space) {
    const st = await read();
    const { workspaces } = (await area()?.get('workspaces')) ?? {};
    const live = new Set((workspaces || []).map((w) => low(String(w.name).split(' · ')[0])));
    return { names: of(st.names, space), others: others(st, space), live };
  }
  // The space got this folder
  const found = (space, folder) => alone(async () => {
    const st = await read();
    st.names[space] = uniq([...(of(st.names, space) ?? []), folder]);
    await area().set({ [KEY]: st });
  });

  return { KEY, of, alone, read, others, renamed, appeared, look, found };
})();
globalThis.SpaceFolder = SpaceFolder;
