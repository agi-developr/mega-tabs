'use strict';
// The bubble's room store. One room per mega tab ("<Space>/<Mega>", or "<Space>" for a space's room).
// What is kept is the door's room file: JSON Canvas 1.0 (nodes, edges) + node.x3d + a top-level "x-aidoor" { v, rev, base,
// room, at }, with the door's rule: a write names the rev it read, a stale rev is refused (code 'stale'), every write makes
// rev + 1.
//   browser an older host or none: chrome.storage.local under "bubble:<from>", as before; the AI cannot see it, and the
//           page says so in one small line (bubble-boot.js).
// A room kept in the browser from before is copied to disk on its first read there; the browser copy is kept.

const BubbleStore = (() => {
  const keyOf = (from) => 'bubble:' + from;
  const archKey = (from) => 'bubble-archive:' + from;
  const fail = (message, code) => Object.assign(new Error(message), { code });
  const area = () => chrome.storage.local;
  const place = (from) => { const [space, folder] = from.split('/'); return { space, ...(folder ? { folder } : {}) }; };
  const STROKE_BUDGET = 100000; // numbers across all strokes of a room: a room must fit one native message (1 MB)
  let host = null; // the page's host call, set by attach when the host has the room ops
  let mode = 'browser';
  let helper = null; // the page's host call, also when nothing answered it
  let canKeepBig = false; // the helper has the roomkeep* ops
  // A room kept in the browser is read and written in one go, never in the middle of a rename that moves it (space-folder.js)
  const alone = (fn) => (globalThis.SpaceFolder ? SpaceFolder.alone(fn) : fn());
  let queue = Promise.resolve(); // writes run one at a time, so two in a row never both read the same rev

  const know = (call) => { helper = call; };
  async function attach(call) {
    know(call);
    try {
      const p = await call('ping');
      if (Array.isArray(p.ops) && ['roomget', 'roomput', 'roomtick', 'roomside'].every((o) => p.ops.includes(o))) { host = call; mode = 'disk'; canKeepBig = ['roomkeepstart', 'roomkeepchunk', 'roomkeepend', 'roomkeepabort'].every((o) => p.ops.includes(o)); }
    } catch { /* no host: the browser keeps the rooms */ }
    return mode;
  }

  // The person just allowed the helper while this page keeps rooms in the browser. Another page may copy the room to disk from now on, and
  // what is drawn here must not stay behind: this page goes over to the helper too, after the save that is running. A write made on
  // the browser's copy is then stale, and the page reads the room again and does it once more. -> the mode now
  async function adopt(call, from) {
    const p = queue.then(() => (mode === 'disk' ? mode : attach(call)));
    queue = p.catch(() => {});
    if ((await p) === 'disk' && from) await get(from);
    return mode;
  }

  const local = async (from) => (await area().get(keyOf(from)))[keyOf(from)] ?? null;
  async function get(from) {
    if (mode !== 'disk') return local(from);
    const r = await host('roomget', place(from));
    if (r.doc) return r.doc;
    const old = await local(from); // kept in this browser before the host could keep rooms: copy it over once
    if (!old) return null;
    try { await put(from, JSON.parse(JSON.stringify(old)), 0); } catch (e) { if (e.code !== 'stale') throw e; }
    return (await host('roomget', place(from))).doc;
  }

  // put(from, doc, wantRev): doc is the whole room; returns the new rev
  function put(from, doc, wantRev, { undo = false } = {}) {
    const run = async () => {
      const bad = check(doc);
      if (bad) throw fail('refused, the room would not validate: ' + bad, 'bad');
      // The helper may have been installed since the page started: asked again at each save, so nothing more is drawn into the browser's copy
      // once the room can be on disk. A room that was in the browser is read again first (get copies it over): stale, like any older copy
      if (mode === 'browser' && helper && (await attach(helper)) === 'disk' && (wantRev !== 0 || (await local(from)))) throw fail(`stale: room ${from} is on disk now`, 'stale');
      if (mode === 'disk') {
        try {
          const r = await host('roomput', { ...place(from), doc, rev: wantRev, undo });
          doc['x-aidoor'].rev = r.rev;
          return r.rev;
        } catch (e) {
          if (e.code === 'stale') throw fail(e.message, 'stale');
          throw e;
        }
      }
      return alone(() => putLocal(from, doc, wantRev, undo));
    };
    const p = queue.then(run, run);
    queue = p.catch(() => {});
    return p;
  }
  async function putLocal(from, doc, wantRev, undo) {
    const was = await local(from);
    const disk = was ? was['x-aidoor'].rev : 0;
    if (disk !== wantRev) throw fail(`stale: room ${from} is at rev ${disk}, you read rev ${wantRev}`, 'stale');
    const m = doc['x-aidoor'];
    m.rev = disk + 1;
    if (!undo || !Number.isFinite(m.base)) m.base = m.rev;
    m.at = new Date().toISOString();
    await area().set({ [keyOf(from)]: JSON.parse(JSON.stringify(doc)) });
    return m.rev;
  }

  // files: one file square's file, opened in the system's default app by the helper (its room op roomopen). A room kept in the browser has no
  // helper, so it says so plainly instead.
  async function openFile(from, id) {
    if (mode !== 'disk') throw fail('opening a file needs the helper; this room is kept in the browser, where the file stays as a square', 'bad');
    return host('roomopen', { ...place(from), node: id });   // not id: host() puts its own request id first and a field named id here would replace it, so the answer never matched and the page waited 15 s
  }

  // a big file kept beside the room by the helper, in chunks of CHUNK_B64 base64 characters (about 510 KB, under the 1 MB native message cap).
  // The answer is the reference the room node holds; any failure on the way removes what was written (the helper keeps the bytes in a temp file until
  // the last chunk, so nothing half-written ever has the final name) and is thrown.
  const CHUNK_B64 = 680000; // a multiple of 4, so every chunk decodes on its own
  async function keep(from, id, data, size) {
    if (!(mode === 'disk' && canKeepBig)) throw fail('keeping a big file needs the helper', 'bad');
    const at = { ...place(from), node: id };
    try {
      await host('roomkeepstart', { ...at, size });
      for (let i = 0, offset = 0; i < data.length; i += CHUNK_B64) {
        const piece = data.slice(i, i + CHUNK_B64);
        await host('roomkeepchunk', { ...at, offset, data: piece });
        offset += Math.floor((piece.length * 3) / 4) - (piece.endsWith('==') ? 2 : piece.endsWith('=') ? 1 : 0);
      }
      await host('roomkeepend', at);
    } catch (e) {
      try { await host('roomkeepabort', at); } catch { /* the helper is gone: its temp file is not under the final name */ }
      throw fail(e.message, 'bad');
    }
    return 'kept:' + id;
  }
  async function keepDiscard(from, id) { if (mode === 'disk' && canKeepBig) await host('roomkeepabort', { ...place(from), node: id }); }

  // The page's cheap look: the rev and an AI glide ask for this page (disk only; the browser has no AI)
  async function tick(from, pid) {
    if (mode === 'disk') { const r = await host('roomtick', { ...place(from), pid }); return { rev: r.rev, ask: r.ask, gather: r.gather ?? null, tasks: r.tasks ?? [] }; }
    const d = await local(from);
    return { rev: d ? d['x-aidoor'].rev : null, ask: null };
  }
  // The user's pose (so the AI places things beside what the user sees) and a glide's answer: to the door's side files, disk only
  async function live(from, body) {
    if (mode !== 'disk') return { ok: true, kept: false };
    return host('roomside', { ...place(from), part: 'live', data: body });
  }
  // one answer to the walk's check, right or missed, kept beside the room file (disk only; a room kept in the browser has none)
  async function checkNote(from, body) {
    if (mode !== 'disk') return { ok: true, kept: false };
    return host('roomside', { ...place(from), part: 'check', data: body });
  }
  // the walk the user finished or dismissed, kept beside the room file; read:true asks whether the current walk has the mark (disk only)
  async function walkSeen(from, body) {
    if (mode !== 'disk') return { ok: true, kept: false, seen: false };
    return host('roomside', { ...place(from), part: 'walkseen', data: body });
  }
  async function askDone(from, body) {
    if (mode !== 'disk') return { ok: true, kept: false };
    return host('roomside', { ...place(from), part: 'ask', data: body });
  }
  // The room's archive: what was taken out, never deleted (disk: <room>.room.archive.json, the door's own archive)
  async function archive(from) {
    if (mode === 'disk') return (await host('roomget', { ...place(from), part: 'archive' })).archive;
    return (await area().get(archKey(from)))[archKey(from)] || [];
  }
  // one archive page, the current one (aside undefined) or the k-th newest kept aside, with how many are kept aside
  async function archivePage(from, aside) {
    if (mode === 'disk') { const r = await host('roomget', { ...place(from), part: 'archive', ...(aside === undefined ? {} : { aside }) }); return { list: r.archive || [], asides: r.asides || 0 }; }
    if (aside !== undefined) throw fail('no archive kept aside in the browser', 'bad');
    return { list: await archive(from), asides: 0 };
  }
  async function archiveAdd(from, entry) {
    if (mode === 'disk') return host('roomside', { ...place(from), part: 'archive', data: { add: entry } });
    return alone(async () => {
      const list = await archive(from);
      await area().set({ [archKey(from)]: [...list, { at: new Date().toISOString(), ...entry }] });
      return { count: list.length + 1 };
    });
  }
  // an entry put back is marked by who it is ({at, node.id}), so an archive that rotated since it was read still marks the right one
  async function archiveMark(from, entry) {
    const at = entry?.at, id = entry?.node?.id;
    if (mode === 'disk') return host('roomside', { ...place(from), part: 'archive', data: { restored: { at, id } } });
    return alone(async () => {
      const list = await archive(from);
      const index = list.findIndex((x) => x && x.at === at && x.node?.id === id);
      if (index < 0) throw fail('no such archive entry', 'bad');
      list[index] = { ...list[index], restored: new Date().toISOString() };
      await area().set({ [archKey(from)]: list });
      return { count: list.length };
    });
  }

  // The shape the door's check() insists on, kept small: nodes with ids, x3d positions as two numbers, strokes as number lists
  function check(doc) {
    if (!doc || !Array.isArray(doc.nodes) || !Array.isArray(doc.edges) || !doc['x-aidoor']) return 'not a room';
    const ids = new Set();
    for (const n of doc.nodes) {
      if (!n || typeof n.id !== 'string' || ids.has(n.id)) return 'a node without a unique id';
      ids.add(n.id);
      const at = n.x3d?.at;
      if (at !== undefined && !(Array.isArray(at) && at.length === 2 && at.every(Number.isFinite))) return `node ${n.id}: at must be [x, z]`;
      const s = n.x3d?.strokes;
      if (s !== undefined && !(Array.isArray(s) && s.every((l) => Array.isArray(l) && l.every(Number.isFinite)) && inkOf(s) <= STROKE_BUDGET)) return `node ${n.id}: bad strokes`;
    }
    return '';
  }
  const inkOf = (strokes) => strokes.reduce((t, l) => t + (Array.isArray(l) ? l.length : 0), 0);

  return { know, attach, adopt, get, put, tick, openFile, keep, keepDiscard, canKeep: () => mode === 'disk' && canKeepBig, live, askDone, checkNote, walkSeen, archive, archivePage, archiveAdd, archiveMark, check, inkOf, STROKE_BUDGET, mode: () => mode };
})();
globalThis.BubbleStore = BubbleStore;
