'use strict';
// Rooms on disk (MT-Bridge, briefs/MT-Bridge.md; ISA C84): the one home of a mega tab's 3D room, shared by the bubble page
// (through this host) and the AI door (aidoor/room.ts, aidoor/bubble.ts with MT_ROOMS set to the same folder).
//
// Where: <rooms>/<space>/[<folder>/]Bubble.room.json, <rooms> outside ~/Spaces and outside any repo (default
// ~/Library/Application Support/Megatabs/rooms; --rooms <dir> in tests). The room's key for the door is
// "<space>/[<folder>/]Bubble". A room exists only for a space (and folder) that exists in ~/Spaces; ~/Spaces is only read.
//
// The file is the door's room file: JSON Canvas 1.0 (nodes, edges) + node.x3d + a top-level "x-aidoor" { v, rev, base, room,
// at }. The same rules as aidoor/room.ts save():
//   - a write names the rev it read; another rev on disk is refused with code 'stale' (nothing written);
//   - a write takes <file>.lock (created exclusively; the door takes the same file), sets rev = disk + 1 (base = rev unless
//     it is an undo), keeps a copy in <file without .json>.history/<rev>.json, and replaces the file in one rename;
//   - nothing is ever deleted: archive entries are only appended (or marked restored); a full archive is renamed aside.
// Side files the door reads: .room.live.json (the open pages' poses), .room.ask.json (an AI glide ask and its answer),
// .room.archive.json (what was taken out). No network, no child processes.

const fs = require('node:fs');
const path = require('node:path');
const { HostError } = require('./core');

const MAX_ROOM = 900 * 1024; // the room travels to the page in one native message (Chrome caps those at 1 MB)
const MAX_SIDE = 64 * 1024;
// past this the archive is renamed aside (kept) and a new one starts. Below the 1 MB native answer cap (board-host.js), so
// "restore" can always read the current archive (MT-Ship outside read: at 4 MB, restore failed from 1 MB on)
const MAX_ARCHIVE = 700 * 1024;
const LIVE_MS = 8000; // aidoor/bubble.ts LIVE_MS: a pose older than this is a closed page
const LOCK_TRIES = 40; // x 25 ms: the door holds its lock for one small write
const LOCK_STALE_MS = 10000; // a lock older than this was left by a crash
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const num = (v) => typeof v === 'number' && Number.isFinite(v);

function createRooms({ core, rooms }) {
  const home = path.resolve(rooms);

  // The room file of a space (and folder): the names are checked by the core's own rules, and the space must exist in Spaces.
  // A folder may be missing outright: a mega tab with no folder yet has its own room, kept by name (MT-Ship4 T11, manager
  // 19:3x); nothing is made under Spaces. A folder name that is a file or a link there is still refused.
  function fileOf(space, folder) {
    try {
      core.placeDir(space, folder); // throws no-space / no-folder / symlink / bad-name (the name is checked before the disk)
    } catch (e) {
      let missing = false;
      if (e.code === 'no-folder' && folder !== undefined && folder !== null) {
        try { fs.lstatSync(path.join(core.spaceDir(space), folder)); } catch (le) { missing = le.code === 'ENOENT'; }
      }
      if (!missing) throw e;
    }
    const key = [space, folder, 'Bubble'].filter((x) => x !== undefined && x !== null).join('/');
    return { key, file: path.join(home, ...key.split('/')) + '.room.json' };
  }
  const side = (file, part) => file.replace(/\.room\.json$/, `.room.${part}.json`);

  function readJson(abs, cap) {
    let st;
    try {
      st = fs.lstatSync(abs);
    } catch {
      return null;
    }
    if (st.isSymbolicLink() || !st.isFile()) throw new HostError('not-file', 'a room file must be a plain file');
    if (st.size > cap) throw new HostError('too-large', `the room file is over ${Math.round(cap / 1024)} KB`);
    try {
      return JSON.parse(fs.readFileSync(abs, 'utf8'));
    } catch {
      throw new HostError('bad-room', 'the room file is not JSON');
    }
  }
  // Every folder from <rooms> down to the file's folder: made when missing, never a symlink
  function ensureDirs(dir) {
    fs.mkdirSync(home, { recursive: true });
    const rel = path.relative(home, dir);
    let at = home;
    for (const part of rel ? rel.split(path.sep) : []) {
      at = path.join(at, part);
      try {
        fs.mkdirSync(at);
      } catch (e) {
        if (e.code !== 'EEXIST') throw new HostError('io', e.code || 'cannot make a folder');
      }
      if (fs.lstatSync(at).isSymbolicLink()) throw new HostError('symlink', 'a rooms folder that is a symlink is refused');
    }
  }
  function writeAtomic(abs, text) {
    const tmp = path.join(path.dirname(abs), `.${path.basename(abs)}.${process.pid}.${Date.now()}.tmp`);
    const fd = fs.openSync(tmp, 'wx', 0o600);
    try {
      fs.writeSync(fd, text);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, abs);
  }
  // The one lock rule both sides keep (aidoor/lock.ts on main, agreed with MT-Make4 18:30; MT-Ship3 T8/T9). The lock is
  // <file>.lock, created exclusively; its body names the holder, `<pid>@<host>` (byte-identical to the door's, no newline).
  // A lock naming a pid on this machine is stale when that process is gone or the lock is older than 30 s (both sides hold
  // a room lock for milliseconds; the door's AI-spend lock is another kind with its own ceiling and the helper never takes
  // it); a lock with no pid, or another machine's, is stale after LOCK_STALE_MS (10 s). A stale lock is broken only by the one
  // waiter holding <lock>.break (also exclusive) after it reads the very same body and mtime again, so a fresh lock taken
  // meanwhile is never deleted; and a holder removes the lock at the end only if it still names it. Everything this rule
  // needs sits between "function withLock" and "const revOn": main's aidoor/probe-lock2.ts runs exactly this text.
  function withLock(file, fn) {
    ensureDirs(path.dirname(file));
    const lock = file + '.lock';
    for (let i = 0; ; i++) {
      let fd = null;
      try {
        fd = fs.openSync(lock, 'wx');
      } catch (e) {
        if (e.code !== 'EEXIST') throw new HostError('io', e.code || 'cannot lock');
        const seen = lockLook(lock);
        if (seen && lockStale(seen, LOCK_STALE_MS) && lockBreak(lock, seen)) continue;
        if (i >= LOCK_TRIES) throw new HostError('busy', 'the room is being written; try again');
        sleep(25 + Math.floor(Math.random() * 25));
        continue;
      }
      try { fs.writeSync(fd, LOCK_ME()); } finally { fs.closeSync(fd); }
      break;
    }
    try {
      return fn();
    } finally {
      const l = lockLook(lock);
      if (l && l.body === LOCK_ME()) { try { fs.unlinkSync(lock); } catch { /* gone */ } }
    }
  }
  function LOCK_ME() {
    const os = globalThis.process?.getBuiltinModule?.('node:os') ?? require('node:os');
    return `${process.pid}@${os.hostname()}`;
  }
  function lockLook(lock) {
    try {
      const st = fs.statSync(lock);
      let body = '';
      try { body = fs.readFileSync(lock, 'utf8'); } catch { /* empty */ }
      return { body, mtime: st.mtimeMs };
    } catch { return null; }
  }
  function lockStale(l, staleMs) {
    const m = /^(\d+)@(.+)$/.exec(l.body);
    const age = Date.now() - l.mtime;
    if (m && m[2] === LOCK_ME().split('@').slice(1).join('@')) {
      let alive = true;
      try { process.kill(Number(m[1]), 0); } catch (e) { alive = e.code === 'EPERM'; }
      return !alive || age > 30000;
    }
    return age > staleMs;
  }
  function lockBreak(lock, seen) {
    const br = lock + '.break';
    let fd;
    try {
      fd = fs.openSync(br, 'wx');
    } catch (e) {
      if (e.code !== 'EEXIST') return false;
      const b = lockLook(br); // a breaker holds .break for a moment only
      if (b && lockStale(b, 5000) && Date.now() - b.mtime > 5000) { try { fs.unlinkSync(br); } catch { /* gone */ } }
      return false;
    }
    try {
      try { fs.writeSync(fd, LOCK_ME()); } finally { fs.closeSync(fd); }
      const now = lockLook(lock);
      if (!now || now.body !== seen.body || now.mtime !== seen.mtime || !lockStale(now, LOCK_STALE_MS)) return false;
      try { fs.unlinkSync(lock); } catch { /* gone */ }
      return true;
    } finally {
      try { fs.unlinkSync(br); } catch { /* gone */ }
    }
  }
  const revOn = (file) => {
    const d = readJson(file, MAX_ROOM);
    return d ? Number(d['x-aidoor']?.rev) || 0 : 0;
  };

  // The shape the door's check() insists on, kept to what a stray write could break
  function check(doc) {
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return 'not a room';
    if (!Array.isArray(doc.nodes) || !Array.isArray(doc.edges)) return 'a room has nodes and edges lists';
    const meta = doc['x-aidoor'];
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return 'a room carries "x-aidoor"';
    const ids = new Set();
    for (const n of doc.nodes) {
      if (!n || typeof n.id !== 'string' || !n.id || ids.has(n.id)) return 'every node has its own id';
      ids.add(n.id);
      if (typeof n.type !== 'string') return `node ${n.id} has no type`;
      for (const k of ['x', 'y', 'width', 'height']) if (!num(n[k])) return `node ${n.id}: ${k} must be a number`;
      const at = n.x3d?.at;
      if (at !== undefined && !(Array.isArray(at) && at.length === 2 && at.every(num))) return `node ${n.id}: at must be [x, z]`;
      const s = n.x3d?.strokes;
      if (s !== undefined && !(Array.isArray(s) && s.every((l) => Array.isArray(l) && l.every(num)))) return `node ${n.id}: bad strokes`;
    }
    for (const e of doc.edges) {
      if (!e || typeof e.id !== 'string' || !ids.has(e.fromNode) || !ids.has(e.toNode)) return 'every edge joins two nodes of the room';
    }
    return '';
  }

  // roomget: the room, or null when none is kept yet (rev 0); with part 'archive', the archive list
  function get(space, folder, { part } = {}) {
    const { key, file } = fileOf(space, folder);
    if (part === 'archive') return { key, archive: readJson(side(file, 'archive'), MAX_ARCHIVE * 2) || [] };
    if (part !== undefined && part !== null) throw new HostError('bad-request', "part is 'archive' or nothing");
    const doc = readJson(file, MAX_ROOM);
    return { key, doc, rev: doc ? Number(doc['x-aidoor']?.rev) || 0 : 0 };
  }

  // roomput: the whole room, written only when `rev` is what is on disk now
  function put(space, folder, doc, rev, { undo = false } = {}) {
    const { key, file } = fileOf(space, folder);
    if (!Number.isInteger(rev) || rev < 0) throw new HostError('bad-request', 'rev must be the rev you read (0 for a new room)');
    const bad = check(doc);
    if (bad) throw new HostError('bad-room', 'refused, the room would not validate: ' + bad);
    return withLock(file, () => {
      const disk = revOn(file);
      if (disk !== rev) throw new HostError('stale', `stale: room ${key} is at rev ${disk}, you read rev ${rev}`, { rev: disk });
      const m = doc['x-aidoor'];
      m.v = 1;
      m.rev = disk + 1;
      if (!undo || !num(m.base)) m.base = m.rev;
      m.room = key;
      m.at = new Date().toISOString();
      // pretty when it fits (readable, as the door writes it); a room heavy with ink is kept compact, so the stroke budget
      // (bubble-store.js, 100,000 numbers, about 520 KB compact) always fits (pretty puts each number on its own line: 1.3 MB)
      let text = JSON.stringify(doc, null, 1) + '\n';
      if (Buffer.byteLength(text) > MAX_ROOM) text = JSON.stringify(doc) + '\n';
      if (Buffer.byteLength(text) > MAX_ROOM) throw new HostError('too-large', `a room is at most ${Math.round(MAX_ROOM / 1024)} KB`);
      const hist = file.replace(/\.json$/, '.history');
      ensureDirs(hist);
      writeAtomic(path.join(hist, `${m.rev}.json`), text);
      writeAtomic(file, text);
      return { key, rev: m.rev };
    });
  }

  // roomtick: the page's cheap look, about four times a second: the rev, and an open AI glide ask for this page
  const seen = new Map(); // file -> { mtimeMs, size, rev }: a tick reads the room again only when it changed
  function tick(space, folder, { pid } = {}) {
    const { key, file } = fileOf(space, folder);
    let rev = 0;
    let st = null;
    try {
      st = fs.statSync(file);
    } catch { /* no room yet: rev 0 */ }
    if (st) {
      const s = seen.get(file);
      if (s && s.mtimeMs === st.mtimeMs && s.size === st.size) rev = s.rev;
      else {
        rev = revOn(file);
        seen.set(file, { mtimeMs: st.mtimeMs, size: st.size, rev });
      }
    }
    let ask = null;
    try {
      const a = readJson(side(file, 'ask'), MAX_SIDE);
      if (a && a.status === 'asked' && typeof pid === 'string' && a.pid === pid) ask = a;
    } catch { /* a broken ask file is no ask */ }
    let gather = null;
    try {
      const g = readJson(side(file, 'gather'), MAX_SIDE);
      if (g && !g.off && Array.isArray(g.ids) && g.ids.length) gather = g;
    } catch { /* a broken gather file is no gather */ }
    return { key, rev, ask, gather };
  }

  // roomside: what the page tells the door, each part validated like the door's own route (aidoor/bubble.ts)
  function sideWrite(space, folder, part, data) {
    const { key, file } = fileOf(space, folder);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new HostError('bad-request', 'data must be an object');
    if (Buffer.byteLength(JSON.stringify(data)) > MAX_SIDE * 4) throw new HostError('too-large', 'side data is at most 256 KB');
    if (!fs.existsSync(file)) throw new HostError('no-room', `no room ${key}`);
    if (part === 'live') {
      const p = data.pose;
      if (!p || !Array.isArray(p.pos) || p.pos.length !== 3 || !p.pos.every(num) || ![p.yaw, p.pitch, p.fov, p.aspect].every(num)) throw new HostError('bad-request', 'pose must be {pos:[x,y,z], yaw, pitch, fov, aspect}');
      const pid = String(data.pid ?? '');
      if (!/^[\w-]{4,40}$/.test(pid)) throw new HostError('bad-request', "pid must be the page's own id");
      const f = side(file, 'live');
      return withLock(f.replace(/\.json$/, ''), () => { // the door reads and writes it too (MT-Ship3 T9)
      let pages = {};
      try { pages = readJson(f, MAX_SIDE)?.pages ?? {}; } catch { /* a broken live file starts over */ }
      for (const [id, l] of Object.entries(pages)) if (!l || Date.now() - l.at > LIVE_MS) delete pages[id];
      pages[pid] = { pid, input: num(data.input) ? data.input : 0, hidden: data.hidden === true, pose: { pos: p.pos, yaw: p.yaw, pitch: p.pitch, fov: p.fov, aspect: p.aspect },
        focus: typeof data.focus === 'string' ? data.focus.slice(0, 80) : null, busy: typeof data.busy === 'string' ? data.busy.slice(0, 40) : null, at: Date.now() };
      if (Object.keys(pages).length > 12) throw new HostError('bad-request', 'too many pages on this room');
      writeAtomic(f, JSON.stringify({ pages }) + '\n');
      const follow = Object.values(pages).sort((a, b) => Number(a.hidden) - Number(b.hidden) || b.input - a.input || b.at - a.at)[0];
      return { key, ok: true, following: follow?.pid === pid };
      });
    }
    if (part === 'ask') {
      const f = side(file, 'ask');
      return withLock(f.replace(/\.json$/, ''), () => { // the door writes new asks: read, check and write under its lock (MT-Ship3 T8)
      const a = readJson(f, MAX_SIDE);
      if (!a || a.id !== String(data.id) || a.pid !== String(data.pid)) throw new HostError('no-ask', 'no such ask for this page');
      const st = String(data.status);
      if (!['gliding', 'done', 'cancelled', 'busy'].includes(st)) throw new HostError('bad-request', 'status must be gliding, done, cancelled or busy');
      if (a.status !== 'asked' && a.status !== 'gliding') return { key, ask: a };
      const next = { ...a, status: st, ...(data.why ? { why: String(data.why).slice(0, 80) } : {}), at: Date.now() };
      writeAtomic(f, JSON.stringify(next) + '\n');
      return { key, ask: next };
      });
    }
    if (part === 'archive') {
      const f = side(file, 'archive');
      return withLock(f.replace(/\.json$/, ''), () => {
        let list = readJson(f, MAX_ARCHIVE * 2) || [];
        if (!Array.isArray(list)) throw new HostError('bad-room', 'the archive is not a list');
        if (data.mark !== undefined) {
          const i = data.mark;
          if (!Number.isInteger(i) || !list[i]) throw new HostError('bad-request', 'mark must be the index of an archive entry');
          list[i] = { ...list[i], restored: new Date().toISOString() };
        } else {
          const e = data.add;
          if (!e || typeof e !== 'object' || Array.isArray(e)) throw new HostError('bad-request', 'add must be an archive entry');
          if (list.length && Buffer.byteLength(JSON.stringify(list)) + Buffer.byteLength(JSON.stringify(e)) > MAX_ARCHIVE) { // full with this entry: kept aside under a dated name, a new list starts
            fs.renameSync(f, f.replace(/\.json$/, `.${new Date().toISOString().replace(/[:.]/g, '-')}.json`));
            list = [];
          }
          list.push({ at: new Date().toISOString(), ...e, why: String(e.why ?? '').slice(0, 80) });
        }
        writeAtomic(f, JSON.stringify(list, null, 1) + '\n');
        return { key, count: list.length, index: list.length - 1 };
      });
    }
    throw new HostError('bad-request', "part must be 'live', 'ask' or 'archive'");
  }

  // ---- Asks (Island 2b): an AI's ask to him, kept under the mega tab it is about, in one file beside the rooms: <rooms>/.asks.json.
  // The door (aidoor/asks.ts) places and reads; the panel lists the open ones with a count on the mega tab's row and writes his
  // answer back here. Same lock rule as the room's side files (`.asks.lock`). A space of '' with a mega of '' is a loose window.
  // An answered ask stays in the file (the asker reads it from there); past MAX_ASKS entries the oldest answered ones go.
  const MAX_ASKS = 300;
  const MAX_OPEN = 50;
  const asksFile = () => path.join(home, '.asks.json');
  function readAsks() {
    let d = null;
    try { d = readJson(asksFile(), 512 * 1024); } catch (e) { if (e.code !== 'bad-room') throw e; }
    return d && Array.isArray(d.asks) ? d : { v: 1, asks: [] };
  }
  const askName = (v, what) => {
    if (v === undefined || v === null || v === '') return '';
    if (typeof v !== 'string' || v.length > 80 || /[\\/\u0000-\u001f]/.test(v) || v.startsWith('.')) throw new HostError('bad-name', `${what} must be a plain name`);
    return v;
  };
  // asksList: every open ask, oldest first
  function asksList() {
    const open = readAsks().asks.filter((a) => a.status === 'open');
    return { asks: open, count: open.length };
  }
  // asksPlace: the host's own way to file one (tests; the door writes the same shape itself). A same ask still open is returned, not doubled.
  function asksPlace(m) {
    const space = askName(m.space, 'space');
    const mega = askName(m.mega, 'mega');
    if (!space && mega) throw new HostError('bad-request', 'a mega tab needs its space');
    const title = String(m.title ?? '').trim().slice(0, 120);
    if (!title) throw new HostError('bad-request', 'an ask needs a title');
    const body = String(m.body ?? '').slice(0, 1500);
    return withLock(asksFile().replace(/\.json$/, ''), () => {
      const d = readAsks();
      const same = d.asks.find((a) => a.status === 'open' && a.space === space && a.mega === mega && a.title === title);
      if (same) return { ask: same, again: true };
      if (d.asks.filter((a) => a.status === 'open').length >= MAX_OPEN) throw new HostError('full', `at most ${MAX_OPEN} asks wait at once`);
      const ask = { id: 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), space, mega, title, body, from: String(m.from ?? 'ai').slice(0, 40), at: Date.now(), status: 'open' };
      d.asks.push(ask);
      if (d.asks.length > MAX_ASKS) { let drop = d.asks.length - MAX_ASKS; d.asks = d.asks.filter((a) => !(drop > 0 && a.status === 'answered' && drop--)); }
      ensureDirs(home);
      writeAtomic(asksFile(), JSON.stringify(d, null, 1) + '\n');
      return { ask };
    });
  }
  // asksAnswer: his answer, pasted in the panel. The first answer stays; a second one is refused with the first.
  function asksAnswer(m) {
    const text = typeof m.text === 'string' ? m.text.trim() : '';
    if (!text) throw new HostError('bad-request', 'the answer is empty');
    if (text.length > 4000) throw new HostError('too-large', 'an answer is at most 4000 characters');
    return withLock(asksFile().replace(/\.json$/, ''), () => {
      const d = readAsks();
      const a = d.asks.find((x) => x.id === String(m.id));
      if (!a) throw new HostError('no-ask', 'no such ask');
      if (a.status === 'answered') return { ask: a, already: true };
      a.status = 'answered';
      a.answer = text;
      a.answeredAt = Date.now();
      writeAtomic(asksFile(), JSON.stringify(d, null, 1) + '\n');
      return { ask: a };
    });
  }

  return { get, put, tick, side: sideWrite, check, home, MAX_ROOM, withLock, asksList, asksPlace, asksAnswer };
}

// Where rooms live when the launcher names no folder: the app-data folder of this system, never ~/Spaces, never a repo
function defaultRooms(os = require('node:os')) {
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'Megatabs', 'rooms');
  return path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'megatabs', 'rooms');
}

module.exports = { createRooms, defaultRooms, MAX_ROOM };
