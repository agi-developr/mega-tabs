'use strict';
// Rooms on disk: the one home of a mega tab's 3D room, shared by the bubble page
// (through this host) and the AI door (aidoor/room.ts, aidoor/bubble.ts with MT_ROOMS set to the same folder).
//
// Where: <rooms>/<space>/[<folder>/]Bubble.room.json, <rooms> outside ~/Spaces and outside any repo (default
// ~/Library/Application Support/Megatabs/rooms; --rooms <dir> in tests). The room's key for the door is
// "<space>/[<folder>/]Bubble". A room exists only for a space (and folder) that exists in ~/Spaces; ~/Spaces is only read.
//
// The file is the door's room file: JSON Canvas 1.0 (nodes, edges) + node.x3d + a top-level "x-aidoor" { v, rev, base, room,
// at }. The same rules as aidoor/room.ts save:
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
const CHECK_ITEMS_KEEP = 100, CHECK_LOG_KEEP = 200, CHECK_READ = 4 * 1024 * 1024; // the answer record: newest 100 questions and 200 answers (worst case about 210 KB, under the 256 KB side cap)
// past this the archive is renamed aside (kept) and a new one starts. Below the 1 MB native answer cap (board-host.js), so
// "restore" can always read the current archive (at 4 MB, restore failed from 1 MB on)
const MAX_ARCHIVE = 700 * 1024;
const LIVE_MS = 8000; // aidoor/bubble.ts LIVE_MS: a pose older than this is a closed page
const LOCK_TRIES = 40; // x 25 ms: the door holds its lock for one small write
const LOCK_STALE_MS = 10000; // a lock older than this was left by a crash
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const num = (v) => typeof v === 'number' && Number.isFinite(v);

// a big file the user drops is kept beside the room, not inside it (<room>.room.files/kept/<id>/data), up to KEPT_MAX, only while the disk has KEPT_FREE_MIN free
const KEPT_MAX = 100 * 1024 * 1024, KEPT_FREE_MIN = 5 * 1024 * 1024 * 1024, KEPT_CHUNK_MAX = 900 * 1024;
const diskFree = (dir) => { const f = fs.statfsSync(dir); return Number(f.bavail) * Number(f.bsize); };

function createRooms({ core, rooms, freeBytes = diskFree }) {
  const home = path.resolve(rooms);

  // The room file of a space (and folder): the names are checked by the core's own rules, and the space must exist in Spaces.
  // A folder may be missing outright: a mega tab with no folder yet has its own room, kept by name; nothing is made under Spaces. A folder name that is a file is still refused, and so is a link that core.js's link rule
  // refuses (one that leaves ~/Spaces and ~/Projects); a link that stays inside them is followed.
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
  // the archives renamed aside when full (<room>.room.archive.<time>.json), newest first, so U can reach past the current one
  function asidesOf(file) {
    const cur = path.basename(side(file, 'archive')).replace(/\.json$/, '');
    let names = [];
    try { names = fs.readdirSync(path.dirname(file)); } catch { return []; }
    return names.filter((n) => n.startsWith(cur + '.') && n.endsWith('.json') && /^\d{4}-\d\d-\d\dT[\d-]+Z$/.test(n.slice(cur.length + 1, -5)))
      .sort().reverse().map((n) => path.join(path.dirname(file), n));
  }
  const asideFile = (file, aside) => {
    if (aside === undefined || aside === null) return side(file, 'archive');
    if (!Number.isInteger(aside) || aside < 0) throw new HostError('bad-request', 'aside is the index of an archive kept aside (0 = newest)');
    const f = asidesOf(file)[aside];
    if (!f) throw new HostError('bad-request', `no archive kept aside at ${aside}`);
    return f;
  };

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
  // The one lock rule both sides keep. The lock is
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
  function get(space, folder, { part, aside } = {}) {
    const { key, file } = fileOf(space, folder);
    if (part === 'archive') return { key, archive: readJson(asideFile(file, aside), MAX_ARCHIVE * 2) || [], asides: asidesOf(file).length };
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

  // roomopen (files): the file behind one file square, written as a plain file in <room>.room.files/opened/<id>/<name> and named for the opener
  // (host/board-host.js starts the system's own app on it). The bytes are the square's own data: address, read from the room file here, never sent by
  // the page; the name is the square's x3d.name made plain again. Only an ALLOW-listed kind is opened (the same pattern as the `open` op, widened to
  // what a person drops: documents, sheets, slides, archives, pictures, sound, video)
  // Every copy is marked as downloaded (com.apple.quarantine on macOS). The copy is rewritten when the room's bytes for this square changed (size and
  // sha-256 kept beside it), and left alone otherwise, so what the user saved in the app survives the next click.
  const OPEN_OK = /^(pdf|txt|md|rtf|csv|docx|xlsx|pptx|doc|xls|ppt|key|pages|numbers|zip|heic|heif|mov|m4a|mp3|wav|png|jpe?g|gif|webp|glb|mp4|webm)$/i;
  async function quarantine(abs) {   // host/open.js starts the one program (xattr); a failure here means the copy is not handed to any app
    try {
      await require('./open').quarantine(abs);
    } catch {
      throw new HostError('io', 'the kept copy could not be marked as downloaded, so it is not opened');
    }
  }
  // big files: roomkeepstart {id, size} -> roomkeepchunk {id, offset, data} x N -> roomkeepend {id}; roomkeepabort {id} at any point.
  // The bytes land in <kept>/<id>/.part (a temp file) and are renamed to <kept>/<id>/data only when every byte of the declared size is there, so a crash
  // or an abort leaves no half file under the final name; abort removes the whole <id> folder (an id is new for every drop, so nothing else lives there).
  const keptDir = (file, id) => {
    if (!/^[\w-]{1,64}$/.test(id)) throw new HostError('bad-request', 'not a plain id');
    return path.join(path.dirname(file), path.basename(file).replace(/\.room\.json$/, '.room.files'), 'kept', id);
  };
  const keepWait = new Map(); // dir -> declared size
  const keepDone = new Set(); // dirs finished by this helper process: the page may still take one back if its room write fails
  const STALE_PART_MS = 10 * 60 * 1000;   // a transfer idle this long, not in keepWait (a crashed helper's), is swept on the next keepStart
  // every folder that exists on the way to a kept file is a real folder, never a link (before anything is removed or copied)
  function realKept(file, id) {
    const dir = keptDir(file, id);
    for (const p of [path.dirname(path.dirname(dir)), path.dirname(dir), dir]) {
      let st = null;
      try { st = fs.lstatSync(p); } catch { /* not there: nothing to follow */ }
      if (st && (st.isSymbolicLink() || !st.isDirectory())) throw new HostError('symlink', 'a kept-files folder that is a link is refused');
    }
    return dir;
  }
  function sweepStale(file) {   // folders with only a leftover .part (no data), not an open transfer, untouched for STALE_PART_MS
    const root = path.dirname(keptDir(file, 'x')); let names = [];
    for (const p of [path.dirname(root), root]) { try { const st = fs.lstatSync(p); if (st.isSymbolicLink() || !st.isDirectory()) return; } catch { return; } }   // a link or a file where the folder should be: nothing is swept
    try { names = fs.readdirSync(root); } catch { return; }
    for (const n of names) {
      if (!/^[\w-]{1,64}$/.test(n)) continue;
      const d = path.join(root, n);
      try {
        if (fs.lstatSync(d).isSymbolicLink() || !fs.lstatSync(d).isDirectory() || fs.existsSync(path.join(d, 'data'))) continue;
        const part = path.join(d, '.part');
        const at = fs.existsSync(part) ? fs.lstatSync(part).mtimeMs : fs.lstatSync(d).mtimeMs;
        if (Date.now() - at > STALE_PART_MS) { keepWait.delete(d); fs.rmSync(d, { recursive: true, force: true }); }   // idle that long means dead, even if this process still lists it
      } catch { /* a folder that vanished or cannot be read is left alone */ }
    }
  }
  function keepStart(space, folder, id, size) {
    const { file } = fileOf(space, folder);
    if (!Number.isInteger(size) || size < 1) throw new HostError('bad-request', 'an empty file is not kept');
    if (size > KEPT_MAX) throw new HostError('too-large', `too big to keep: ${Math.ceil(size / 1048576)} MB, at most ${KEPT_MAX / 1048576} MB`);
    const dir = realKept(file, id);
    if (fs.existsSync(path.join(dir, 'data'))) throw new HostError('exists', 'a file is already kept under this id');
    ensureDirs(path.dirname(file));
    const free = freeBytes(path.dirname(file));
    if (!(free >= KEPT_FREE_MIN)) throw new HostError('disk-full', `not enough free space on this disk to keep a big file: ${(free / 1073741824).toFixed(1)} GB free, at least ${KEPT_FREE_MIN / 1073741824} GB needed`);
    sweepStale(file);
    fs.rmSync(dir, { recursive: true, force: true });   // an earlier .part of this same id (no data: checked above)
    ensureDirs(dir);
    fs.writeFileSync(path.join(dir, '.part'), '', { flag: 'wx', mode: 0o600 });
    keepWait.set(dir, size);
    return { id, kept: 0 };
  }
  function keepChunk(space, folder, id, offset, data) {
    const dir = keptDir(fileOf(space, folder).file, id), want = keepWait.get(dir), part = path.join(dir, '.part');
    if (want === undefined) throw new HostError('bad-request', 'no transfer started for this file');
    const bytes = typeof data === 'string' && /^[A-Za-z0-9+/]*={0,2}$/.test(data) ? Buffer.from(data, 'base64') : null;
    if (!bytes || !bytes.length || bytes.length > KEPT_CHUNK_MAX) throw new HostError('bad-request', 'a chunk is 1 byte to 900 KB');
    let at;
    try { at = fs.lstatSync(part).size; } catch { keepWait.delete(dir); throw new HostError('bad-request', 'this transfer was aborted'); }
    if (at !== offset) throw new HostError('bad-request', `chunk out of order: ${at} bytes are kept, this one starts at ${offset}`);
    if (at + bytes.length > want) throw new HostError('bad-request', 'more bytes than the file was said to have');
    try { fs.appendFileSync(part, bytes); } catch { keepWait.delete(dir); throw new HostError('bad-request', 'this transfer was aborted'); }
    return { id, kept: at + bytes.length };
  }
  function keepEnd(space, folder, id) {
    const dir = keptDir(fileOf(space, folder).file, id), want = keepWait.get(dir), part = path.join(dir, '.part');
    if (want === undefined) throw new HostError('bad-request', 'no transfer started for this file');
    let got;
    try { got = fs.lstatSync(part).size; } catch { keepWait.delete(dir); throw new HostError('bad-request', 'this transfer was aborted'); }
    if (got !== want) throw new HostError('bad-request', `the file is incomplete: ${got} of ${want} bytes`);
    fs.renameSync(part, path.join(dir, 'data'));
    keepWait.delete(dir);
    keepDone.add(dir);
    return { id, size: got };
  }
  function keepAbort(space, folder, id) {
    const dir = realKept(fileOf(space, folder).file, id);
    if (!keepWait.has(dir) && !keepDone.has(dir) && fs.existsSync(path.join(dir, 'data'))) throw new HostError('exists', 'a finished kept file is never removed by an abort');   // only an open or unfinished transfer
    keepWait.delete(dir);
    keepDone.delete(dir);
    fs.rmSync(dir, { recursive: true, force: true });
    return { id, aborted: true };
  }
  async function openTarget(space, folder, id) {
    const { key, file } = fileOf(space, folder);
    const doc = readJson(file, MAX_ROOM);
    const n = doc && Array.isArray(doc.nodes) ? doc.nodes.find((x) => x && x.id === id) : null;
    if (!n || n.x3d?.kind !== 'attachment') throw new HostError('bad-request', `${id} is not a file square of this room`);
    const kept = /^kept:([\w-]{1,64})$/.exec(String(n.x3d.src ?? ''));   // a big file kept beside the room, the square holds a reference
    const m = kept ? null : /^data:[^,;]*;base64,([A-Za-z0-9+/=]*)$/.exec(String(n.x3d.src ?? ''));
    if (!kept && !m) throw new HostError('bad-request', 'this file square holds no file');
    let keptAbs = null, keptSt = null;
    if (kept) {
      keptAbs = path.join(realKept(file, kept[1]), 'data');
      try { keptSt = fs.lstatSync(keptAbs); } catch { throw new HostError('bad-request', 'the kept file is gone'); }
      if (keptSt.isSymbolicLink() || !keptSt.isFile() || keptSt.size < 1 || keptSt.size > KEPT_MAX) throw new HostError('too-large', 'a kept file is 1 byte to 100 MB');
    }
    const bytes = kept ? null : Buffer.from(m[1], 'base64');
    if (!kept && (!bytes.length || bytes.length > 160 * 1024)) throw new HostError('too-large', 'a kept file is 1 byte to 160 KB');
    const name = String(n.x3d.name ?? '').split(/[\\/]/).pop().replace(/[^\p{L}\p{N} .,()'+&@#_-]/gu, '').replace(/^\.+/, '').trim().slice(-80) || 'file';
    const ext = /\.([A-Za-z0-9]+)$/.exec(name)?.[1] ?? '';   // the whole extension, any length: the kind is decided on exactly the name the opener gets
    if (!/^[\w-]{1,64}$/.test(id)) throw new HostError('bad-request', 'not a plain id');
    const dir = path.join(path.dirname(file), path.basename(file).replace(/\.room\.json$/, '.room.files'), 'opened', id);
    ensureDirs(dir);
    const abs = path.join(dir, name), mark = path.join(dir, '.written'), want = kept ? `kept:${keptSt.size}:${keptSt.mtimeMs}` : require('node:crypto').createHash('sha256').update(bytes).digest('hex') + ':' + bytes.length;
    let st = null;
    try { st = fs.lstatSync(abs); } catch { /* not there yet */ }
    if (st && (st.isSymbolicLink() || !st.isFile() || st.nlink > 1)) throw new HostError('not-file', 'the kept copy must be a plain file');
    let had = '';
    try { had = fs.readFileSync(mark, 'utf8'); } catch { /* none */ }
    if (!st || had !== want) {   // new, or the room's bytes changed since the copy was written: write it fresh, atomically, marked as downloaded
      const tmp = path.join(dir, `.${process.pid}.${Date.now()}.tmp`);
      try {
        if (kept) { fs.copyFileSync(keptAbs, tmp, fs.constants.COPYFILE_EXCL); fs.chmodSync(tmp, 0o600); } else fs.writeFileSync(tmp, bytes, { flag: 'wx', mode: 0o600 });
      } catch (e) { try { fs.unlinkSync(tmp); } catch { /* none */ } throw e; }
      try { await quarantine(tmp); fs.renameSync(tmp, abs); } catch (e) { try { fs.unlinkSync(tmp); } catch { /* gone */ } throw e; }
      fs.writeFileSync(mark, want, { mode: 0o600 });
    }
    return { key, abs, name, reveal: !OPEN_OK.test(ext) };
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
    let tasks = []; // the open task windows (the door writes them beside the room file; the page draws them)
    try {
      const t = readJson(side(file, 'tasks'), MAX_SIDE)?.tasks;
      const now = Date.now();
      if (Array.isArray(t)) tasks = t.filter((x) => x && typeof x.id === 'string' && typeof x.title === 'string' && typeof x.status === 'string' && !(typeof x.at === 'number' && now - x.at > 60 * 60000)).slice(0, 3).map((x) => ({ id: x.id.slice(0, 20), title: x.title.slice(0, 60), status: x.status.slice(0, 120), idleMs: typeof x.at === 'number' ? Math.max(0, now - x.at) : 0 })); // the door drops a task nobody updated for 60 min (aidoor/bubble.ts)
    } catch { /* a broken tasks file is no tasks */ }
    return { key, rev, ask, gather, tasks };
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
      return withLock(f.replace(/\.json$/, ''), () => { // the door reads and writes it too
      let pages = {};
      try { pages = readJson(f, MAX_SIDE)?.pages ?? {}; } catch { /* a broken live file starts over */ }
      for (const [id, l] of Object.entries(pages)) if (!l || Date.now() - l.at > LIVE_MS) delete pages[id];
      pages[pid] = { pid, input: num(data.input) ? data.input : 0, hidden: data.hidden === true, pose: { pos: p.pos, yaw: p.yaw, pitch: p.pitch, fov: p.fov, aspect: p.aspect },
        focus: typeof data.focus === 'string' ? data.focus.slice(0, 80) : null, busy: typeof data.busy === 'string' ? data.busy.slice(0, 40) : null, ...(data.frames === true ? { frames: true } : {}), at: Date.now() }; // a page that can frame a set says so; the door refuses ids to a page without it
      if (Object.keys(pages).length > 12) throw new HostError('bad-request', 'too many pages on this room');
      writeAtomic(f, JSON.stringify({ pages }) + '\n');
      const follow = Object.values(pages).sort((a, b) => Number(a.hidden) - Number(b.hidden) || b.input - a.input || b.at - a.at)[0];
      return { key, ok: true, following: follow?.pid === pid };
      });
    }
    if (part === 'ask') {
      const f = side(file, 'ask');
      return withLock(f.replace(/\.json$/, ''), () => { // the door writes new asks: read, check and write under its lock
      const a = readJson(f, MAX_SIDE);
      if (!a || a.id !== String(data.id) || a.pid !== String(data.pid)) throw new HostError('no-ask', 'no such ask for this page');
      const st = String(data.status);
      if (!['gliding', 'done', 'cancelled', 'busy', 'refused'].includes(st)) throw new HostError('bad-request', 'status must be gliding, done, cancelled, busy or refused');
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
        // a thing put back is marked by who it is (its archive time and node id), never by an index a rotation could shift
        // between the page's read and this mark; the current archive first, then the ones kept aside, newest first, stopping at the first match
        if (data.restored !== undefined) {
          const at = data.restored?.at, id = data.restored?.id;
          if (typeof at !== 'string' || typeof id !== 'string') throw new HostError('bad-request', 'restored is {at, id} of an archive entry');
          for (const af of [f, ...asidesOf(file)]) {
            const l = af === f ? list : readJson(af, MAX_ARCHIVE * 2);
            if (!Array.isArray(l)) continue;
            const i = l.findIndex((x) => x && x.at === at && x.node?.id === id);
            if (i < 0) continue;
            l[i] = { ...l[i], restored: new Date().toISOString() };
            writeAtomic(af, JSON.stringify(l, null, 1) + '\n');
            return { key, marked: true, index: i, ...(af === f ? {} : { aside: path.basename(af) }) };
          }
          throw new HostError('no-entry', `no archive entry ${id} at ${at}`);
        }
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
    // (learning room): one answer to one item of the walk's check, right or missed, kept in <room>.room.check.json beside the room file. The door
    // (aidoor/bubble.ts readCheckLog/missFirst) reads it to put missed items first in the next walk. The item and walk must exist in the room file.
    if (part === 'check') {
      const walk = readJson(file, MAX_ROOM)?.['x-aidoor']?.walk;
      const item = (walk?.check || []).find((c) => c && c.id === String(data.item));
      if (!walk || walk.id !== String(data.walk) || !item) throw new HostError('bad-request', 'no such walk or check item in this room');
      if (typeof data.right !== 'boolean') throw new HostError('bad-request', 'right must be true or false');
      const f = side(file, 'check');
      return withLock(f.replace(/\.json$/, ''), () => {
        let rec = { v: 1, items: {}, log: [] };
        // a file that is merely too large is read (up to CHECK_READ) and trimmed, never reset; a link or a non-file is refused (readJson throws); only a file that is not JSON starts over
        try { const j = readJson(f, CHECK_READ); if (j && j.items && typeof j.items === 'object') rec = { v: 1, items: j.items, log: Array.isArray(j.log) ? j.log : [] }; } catch (e) { if (!(e instanceof HostError) || e.code !== 'bad-room') throw e; }
        const was = rec.items[item.id] || { right: 0, missed: 0 };
        const at = new Date().toISOString();
        rec.items[item.id] = { q: String(item.q).slice(0, 200), right: was.right + (data.right ? 1 : 0), missed: was.missed + (data.right ? 0 : 1), last: data.right ? 'right' : 'missed', at };
        rec.log.push({ at, walk: walk.id, item: item.id, answer: String(data.answer ?? '').slice(0, 200), right: data.right });
        if (rec.log.length > CHECK_LOG_KEEP) rec.log = rec.log.slice(-CHECK_LOG_KEEP);
        const keys = Object.keys(rec.items);
        if (keys.length > CHECK_ITEMS_KEEP) rec.items = Object.fromEntries(Object.entries(rec.items).sort((x, y) => String(x[1]?.at ?? '').localeCompare(String(y[1]?.at ?? ''))).slice(-CHECK_ITEMS_KEEP));   // the oldest questions go first
        writeAtomic(f, JSON.stringify(rec, null, 1) + '\n');
        return { key, ok: true, item: item.id, right: data.right, last: rec.items[item.id].last };
      });
    }
    // the user's page finished or dismissed this walk; the mark is kept beside the room file (<room>.room.walkseen.json = {walk: id}) so a page that cannot keep it
    // itself (localStorage blocked) is not offered the walk again after a reload. {read: true} answers whether the room's current walk has the mark. A newer walk has a new id.
    if (part === 'walkseen') {
      const walk = readJson(file, MAX_ROOM)?.['x-aidoor']?.walk, f = side(file, 'walkseen');
      if (data.read === true) { let j = null; try { j = readJson(f, MAX_SIDE); } catch { /* a broken mark file means not seen */ } return { key, seen: !!walk && !!j && j.walk === walk.id }; }
      if (!walk || walk.id !== String(data.walk)) throw new HostError('bad-request', 'no such walk in this room');
      return withLock(f.replace(/\.json$/, ''), () => { writeAtomic(f, JSON.stringify({ v: 1, walk: walk.id }) + '\n'); return { key, ok: true }; });
    }
    throw new HostError('bad-request', "part must be 'live', 'ask', 'archive', 'check' or 'walkseen'");
  }

  // ---- Asks: an AI's ask to the user, kept under the mega tab it is about, in one file beside the rooms: <rooms>/.asks.json.
  // The door (aidoor/asks.ts) places and reads; the panel lists the open ones with a count on the mega tab's row and writes the user's
  // answer back here. Same lock rule as the room's side files (`.asks.lock`). A space of '' with a mega of '' is a loose window.
  // An answered ask stays in the file (the asker reads it from there); past MAX_ASKS entries the oldest answered ones go.
  const MAX_ASKS = 300;
  const MAX_OPEN = 50;
  const ASK_REUSE_MS = 24 * 60 * 60 * 1000; // the user's answer is reused for the very same ask only while fresh (same as REUSE_MS in aidoor/asks.ts)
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
  // S6 pay line: the amount the user is asked to pay a third party and the https page where the user pays. Same rules as the door (aidoor/asks.ts checkPay).
  function askPay(v) {
    if (v === undefined || v === null) return undefined;
    if (typeof v !== 'object' || Array.isArray(v)) throw new HostError('bad-request', 'pay must be {amount, currency, url}');
    const { amount, currency, url } = v;
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0 || amount > 1e9) throw new HostError('bad-request', 'pay.amount must be a positive number');
    if (typeof currency !== 'string' || !/^[A-Za-z]{3}$/.test(currency)) throw new HostError('bad-request', 'pay.currency must be a 3-letter code');
    let u;
    try { u = new URL(String(url)); } catch { throw new HostError('bad-request', 'pay.url is not a valid link'); }
    if (u.protocol !== 'https:' || u.username || u.password || !u.hostname || String(url).length > 2000) throw new HostError('bad-request', 'pay.url must be an https link');
    return { amount, currency: currency.toUpperCase(), url: u.href };
  }
  // Same key/token shapes the door refuses (aidoor/room.ts SECRET): an ask never carries one, in its words or its links
  const ASK_SECRET = /(\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}|\bAKIA[0-9A-Z]{16}\b|\bgh[pousr]_[A-Za-z0-9]{20,}|\bxox[abprs]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,})/;
  // the page the user opens to do what the ask needs. Same rules as the door (aidoor/asks.ts checkLink).
  function askLink(v) {
    if (v === undefined || v === null || v === '') return undefined;
    let u;
    try { u = new URL(String(v)); } catch { throw new HostError('bad-request', 'link is not a valid link'); }
    if (u.protocol !== 'https:' || u.username || u.password || !u.hostname || String(v).length > 2000) throw new HostError('bad-request', 'link must be an https link');
    return u.href;
  }
  // class (same rule as aidoor/asks.ts checkKind): a pay card is money; everything not named stays fast
  const ASK_KINDS = ["fast", "direction", "money", "delete", "send", "secret"];
  const ASK_TEXT_KINDS = [["money", /\b(pay\w*|paid|buy\w*|purchas\w*|charg\w*|bill\w*|subscri\w*|refund\w*|money|transfer\w*|invoic\w*|withdr\w*)\b|\$\s?\d|\d\s?\$|[€£¥]|\b(?:usd|eur|gbp|cad|aud|chf|jpy|cny|inr|rub)\s?\d|\d\s?(?:usd|eur|gbp|cad|aud|chf|jpy|cny|inr|rub)\b/i], ["delete", /\b(delet\w*|remov\w*|eras\w*|clear(s|ed|ing)?|wip(e|es|ed|ing)|discard\w*|trash\w*|purg\w*|reset\w*|overwrit\w*|cancel\w*|destr(oy|oys|oyed|oying)|prun(e|es|ed|ing)|clean(s|ed|ing)? (up|out)|empt(y|ies|ied|ying)|get(s|ting)? rid of|got rid of|unsubscri\w*|uninstal\w*|kill\w*|cleanup\w*)\b|\bdrop (the|this|these|that|all)\b/i], ["send", /\b(send\w*|e-?mail\w*|post|posting|publish\w*|repl(y|ies|ied|ying)|messag\w*|shar(e|es|ed|ing)|dms?|tweet\w*|forward\w*|invit\w*|texting|texted|texts)\b|(?<=^|[.?!:;,\n]\s*|\b(?:to|then|and|please|just|you|me|i|we|they|he|she|i'll|let's|i'd|we'd|they'd|we'll|should|shall|can|could|would|will|might|may|must|not|don't|didn't|never)\s+)text\b(?!\s+(?:files?|box|area|editor|field|size|colou?r|layout|mode|content|only|selection|search|version|view|block|style|wrap|input|label|notes?|documents?|messages? (?:box|field)))/i], ["secret", /(?<![a-z])(password\w*|passwd|passcode|secrets?|credentials?|2fa|mfa|otps?|one-time|pin (code|number))\b|(?<![a-z])(keys?|tokens?)(?![a-z])|(api|access|auth|private|bearer|session|refresh|client|app)_?(key|token|secret)s?(?![a-z])|\b(auth|login|verification|security|sign-?in|access|confirmation)[ -]?codes?\b|\bpin\b(?!\s+(the|this|these|that|it|those|them|tab|tabs|note|notes)\b)/i], ["direction", /\b(pivot\w*|pick|which front|directions?)\b/i]];
  // the words can move a "fast" ask out of the run, never into it; an explicit non-fast kind wins (test/ask-fastrow.test.js keeps all three copies equal)
  function askKind(v, pay, text = "") {
    if (pay) return "money";
    const byWords = () => { const t = ASK_TEXT_KINDS.find(([, re]) => re.test(text)); return t ? t[0] : "fast"; };
    if (v === undefined || v === null || v === "") return byWords();
    if (typeof v !== "string" || !ASK_KINDS.includes(v)) throw new HostError("bad-request", `kind must be one of ${ASK_KINDS.join(", ")}`);
    return v === "fast" ? byWords() : v;
  }
  // asksList: every open ask, oldest first
  function asksList() {
    const open = readAsks().asks.filter((a) => a.status === 'open');
    return { asks: open, count: open.length };
  }
  // asksPlace: the host's own way to file one (tests; the door writes the same shape itself). A same ask still open is returned, not doubled;
  // the very same ask the user answered in the last 24 h (same words and link, no pay line) is not asked again: the answered one comes back;
  // an older answer is never reused, the same words make a new card.
  function asksPlace(m) {
    const space = askName(m.space, 'space');
    const mega = askName(m.mega, 'mega');
    if (!space && mega) throw new HostError('bad-request', 'a mega tab needs its space');
    const title = String(m.title ?? '').trim().slice(0, 120);
    if (!title) throw new HostError('bad-request', 'an ask needs a title');
    const body = String(m.body ?? '').slice(0, 1500);
    const pay = askPay(m.pay);
    const link = askLink(m.link);
    // one optional plain line, what answering unlocks; one line, at most 160 characters; not part of the ask's identity (same rule as aidoor/asks.ts)
    const unlocks = String(m.unlocks ?? '').replace(/\s+/g, ' ').trim().slice(0, 160);
    const from = String(m.from ?? 'ai').slice(0, 40);
    const kind = askKind(m.kind, pay, [title, body, unlocks].join('\n'));
    if (ASK_SECRET.test([title, body, from, unlocks, link || '', pay?.url || ''].join('\n'))) throw new HostError('bad-request', 'the ask carries text shaped like a key or token');
    return withLock(asksFile().replace(/\.json$/, ''), () => {
      const d = readAsks();
      // the same open question is returned, never doubled; another pay line or another link is its own card (same rule as aidoor/asks.ts)
      const payKey = (p) => (p ? `${p.amount} ${p.currency} ${p.url}` : '');
      const same = d.asks.find((a) => a.status === 'open' && a.space === space && a.mega === mega && a.title === title && payKey(a.pay) === payKey(pay) && (!link || (a.link || '') === link));
      if (same) return { ask: same, again: true };
      // fresh = answered under 24 h ago; undated or dated in the future (clock skew, a hand-edited file) is never fresh
      const fresh = (a) => { const age = Date.now() - (typeof a.answeredAt === 'number' ? a.answeredAt : NaN); return age >= 0 && age < ASK_REUSE_MS; };
      const done = pay ? undefined : d.asks.findLast((a) => a.status === 'answered' && fresh(a) && !a.pay && a.space === space && a.mega === mega && a.title === title && a.body === body && (a.link || '') === (link || ''));
      if (done) return { ask: done, again: true };
      if (d.asks.filter((a) => a.status === 'open').length >= MAX_OPEN) throw new HostError('full', `at most ${MAX_OPEN} asks wait at once`);
      const ask = { id: 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), space, mega, title, body, from, at: Date.now(), status: 'open', kind, ...(pay ? { pay } : {}), ...(link ? { link } : {}), ...(unlocks ? { unlocks } : {}) };
      d.asks.push(ask);
      if (d.asks.length > MAX_ASKS) { let drop = d.asks.length - MAX_ASKS; d.asks = d.asks.filter((a) => !(drop > 0 && a.status === 'answered' && drop--)); }
      ensureDirs(home);
      writeAtomic(asksFile(), JSON.stringify(d, null, 1) + '\n');
      return { ask };
    });
  }
  // asksAnswer: the user's answer, pasted in the panel. The first answer stays; a second one is refused with the first.
  function asksAnswer(m) {
    const paid = m.paid === true; // "I paid" on a pay card: the user's click, nothing else
    const text = paid ? 'I paid' : typeof m.text === 'string' ? m.text.trim() : '';
    if (!text) throw new HostError('bad-request', 'the answer is empty');
    if (text.length > 4000) throw new HostError('too-large', 'an answer is at most 4000 characters');
    return withLock(asksFile().replace(/\.json$/, ''), () => {
      const d = readAsks();
      const a = d.asks.find((x) => x.id === String(m.id));
      if (!a) throw new HostError('no-ask', 'no such ask');
      if (a.status === 'answered') return { ask: a, already: true };
      if (paid && !a.pay) throw new HostError('bad-request', 'this ask has no pay line');
      a.status = 'answered';
      if (paid) a.paid = true;
      a.answer = text;
      a.answeredAt = Date.now();
      writeAtomic(asksFile(), JSON.stringify(d, null, 1) + '\n');
      return { ask: a };
    });
  }

  return { get, put, tick, openTarget, keepStart, keepChunk, keepEnd, keepAbort, side: sideWrite, check, home, MAX_ROOM, withLock, asksList, asksPlace, asksAnswer };
}

// Where rooms live when the launcher names no folder: the app-data folder of this system, never ~/Spaces, never a repo
function defaultRooms(os = require('node:os')) {
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'Megatabs', 'rooms');
  return path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'megatabs', 'rooms');
}

module.exports = { createRooms, defaultRooms, MAX_ROOM, KEPT_MAX, KEPT_FREE_MIN };
