'use strict';
// The bubble's room store (MT-Join, MT-Bridge). One room per mega tab ("<Space>/<Mega>", or "<Space>" for a space's room).
// What is kept is the door's room file: JSON Canvas 1.0 (nodes, edges) + node.x3d + a top-level "x-aidoor" { v, rev, base,
// room, at }, with the door's rule: a write names the rev it read, a stale rev is refused (code 'stale'), every write makes
// rev + 1.
// Two homes, one picked when the page starts (attach):
//   disk    the Board's native host has the room ops (host/rooms.js): the room is one file in the rooms folder, the same file
//           the AI door reads and writes (key "<Space>/<Mega>/Bubble"), so what he does and what the AI does meet there;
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
  let queue = Promise.resolve(); // writes run one at a time, so two in a row never both read the same rev

  async function attach(call) {
    try {
      const p = await call('ping');
      if (Array.isArray(p.ops) && ['roomget', 'roomput', 'roomtick', 'roomside'].every((o) => p.ops.includes(o))) { host = call; mode = 'disk'; }
    } catch { /* no host: the browser keeps the rooms */ }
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
      const was = await local(from);
      const disk = was ? was['x-aidoor'].rev : 0;
      if (disk !== wantRev) throw fail(`stale: room ${from} is at rev ${disk}, you read rev ${wantRev}`, 'stale');
      const m = doc['x-aidoor'];
      m.rev = disk + 1;
      if (!undo || !Number.isFinite(m.base)) m.base = m.rev;
      m.at = new Date().toISOString();
      await area().set({ [keyOf(from)]: JSON.parse(JSON.stringify(doc)) });
      return m.rev;
    };
    const p = queue.then(run, run);
    queue = p.catch(() => {});
    return p;
  }

  // The page's cheap look: the rev and an AI glide ask for this page (disk only; the browser has no AI)
  async function tick(from, pid) {
    if (mode === 'disk') { const r = await host('roomtick', { ...place(from), pid }); return { rev: r.rev, ask: r.ask, gather: r.gather ?? null }; }
    const d = await local(from);
    return { rev: d ? d['x-aidoor'].rev : null, ask: null };
  }
  // His pose (so the AI places things beside what he sees) and a glide's answer: to the door's side files, disk only
  async function live(from, body) {
    if (mode !== 'disk') return { ok: true, kept: false };
    return host('roomside', { ...place(from), part: 'live', data: body });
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
  async function archiveAdd(from, entry) {
    if (mode === 'disk') return host('roomside', { ...place(from), part: 'archive', data: { add: entry } });
    const list = await archive(from);
    await area().set({ [archKey(from)]: [...list, { at: new Date().toISOString(), ...entry }] });
    return { count: list.length + 1 };
  }
  async function archiveMark(from, index) {
    if (mode === 'disk') return host('roomside', { ...place(from), part: 'archive', data: { mark: index } });
    const list = await archive(from);
    if (!list[index]) throw fail('no such archive entry', 'bad');
    list[index] = { ...list[index], restored: new Date().toISOString() };
    await area().set({ [archKey(from)]: list });
    return { count: list.length };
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

  return { attach, get, put, tick, live, askDone, archive, archiveAdd, archiveMark, check, inkOf, STROKE_BUDGET, mode: () => mode };
})();
globalThis.BubbleStore = BubbleStore;
