#!/usr/bin/env node
'use strict';
// Native-messaging host for the Board and the panel: lets our extension (and only it) list, read, write, create, rename,
// trash, search and watch the .md and .canvas files in ~/Spaces/<space>/ and one folder level below, make and rename
// space folders, and read or set a space's cover. Chrome starts it when a page connects and
// ends it when the page closes. No network, no port, no files outside ~/Spaces (see core.js).
//
// Protocol: Chrome's native messaging, JSON in both directions, each message framed by a 4-byte
// native-endian length. Requests carry an `id` and a `type`. `folder` is optional everywhere it appears: one folder
// inside the space (a mega tab's folder). Files are .md or .canvas names; `hash` is the sha-256 hex of a file's bytes.
//   ping {}                                -> { max, ops: [names] }        max = biggest file in bytes
//   list {space}                           -> { space, dir, max, more, files: [F], folders: [{ folder, path, files: [F] }] }
//        F = { file, kind: 'md'|'canvas', title, mtime, size, hash, path, folder?, unreadable? }
//   read {space, folder?, file}            -> { text, hash, mtime, size }
//   write {space, folder?, file, text, base}   -> { hash, mtime, size }   base = hash loaded, or null for a new file
//        error 'conflict' -> { reason: 'changed'|'exists'|'gone'|'too-large'|'not-utf8', theirs: {text,hash,mtime}|null, hash?, size?, gone? }
//        `hash` is the hash of what is on disk even when `theirs` is null: save again with base = hash to keep yours
//   create {space, folder?, file, text}    -> { hash, mtime, size }   or error 'conflict' when the name is taken
//   watch {space}                          -> {}, then pushes { type: 'changed', space, ...list } on any change
//   spaces {}                              -> { root, spaces: [{ name, notes, cover: 'cover.png'|null }] }
//   mkspace {space}                        -> { space, dir }              error 'exists' when the folder is there
//   renamespace {space, to}                -> { space: to, dir }          error 'exists' when `to` is taken, 'no-space' when there is no folder
//   cover {space}                          -> { cover: null, reason? } or { cover: { file, mime, size, hash, data: 'data:image/..;base64,..' } }
//   putcover {space, data}                 -> { file, size, hash }        data = data: URL, png/jpeg/webp, at most 700 KB; the old cover goes to the trash
//   model {space, folder?, file, offset?}  -> { size, mtime, offset, length, data: 'base64', done }   READ-ONLY bytes of a .glb or .gltf, 512 KB per answer (ask offset + length until done); at most 24 MB; nothing is ever written
//   models {space, folder?}               -> { models: [{ file, size, mtime }] }   READ-ONLY names of the .glb/.gltf files there (no symlinks, at most 50)
//   picture {space, folder?, file, offset?} -> { mime, size, mtime, offset, length, data: 'base64', done }   READ-ONLY bytes of a picture beside a note (.png .jpg .jpeg .gif .webp, a path inside the note's folder, subfolders allowed, links resolved must stay inside; first bytes must match), 512 KB per answer; at most 12 MB; nothing is ever written
//   open {space, folder?, file}            -> { file, folder? }            asks the system to open that file in the app the person has chosen for it (macOS `open`, Linux `xdg-open`; no shell). Only documents, pictures and models (.md .canvas .txt .pdf .png .jpg .jpeg .gif .webp .glb .gltf), never a symlink or hard link; http(s) only, written without #fragment or login, at most 2048 chars, file at most 64 KB ('too-large'); the same card twice adds nothing (added: false)
//   closedremove {space, url, mega?}       -> { removed, file, stillClosed?, note? }: takes out the lines that close that card in that mega tab (not the space-wide ones: those are the user's, never edited; stillClosed + note say when one still covers it); other lines stay byte for byte
//   trash {space, folder?, file}           -> { trashId, file, folder?, trashed }   moves to ~/Spaces/.trash/<space>/[<folder>/]<name> <timestamp>
//   untrash {space, trashId, to?}          -> { file, folder? }           trashId from trash (`id` is the message id); error 'exists' when the name is taken (then pass `to`)
//   rename {space, folder?, file, to}      -> { file, folder?, hash?, mtime?, size? }   error 'exists' when `to` is taken
//   archivemega {space, folder}            -> { space, folder, file }: renames <space>/<folder>/MEGATAB.md to ARCHIVED.md in that folder and nothing else; an ARCHIVED.md already there is never replaced, the first free ARCHIVED-<n>.md (2..99) is used and answered in `file`; 'gone' when there is no MEGATAB.md
//   unarchivemega {space, folder, file}    -> { space, folder, file: 'MEGATAB.md' } (Undo): renames that ARCHIVED.md or ARCHIVED-<n>.md back to MEGATAB.md in the same folder; error 'exists' when a MEGATAB.md is there (never replaced)
//   megafiles {space, folder}              -> { megatab, archived: [names] }: READ-ONLY, one folder only: is a plain MEGATAB.md there, and which ARCHIVED*.md files; error 'no-folder' when the folder is gone
//   search {space, q}                      -> { space, q, hits: [{ folder?, file, kind, title, inTitle, line, index, snippet, node? }], scanned, more }
// Rooms (host/rooms.js): a mega tab's 3D room, kept in the rooms folder (--rooms, default the app-data folder;
// never under ~/Spaces) at <space>/[<folder>/]Bubble.room.json, the same file the AI door reads and writes.
//   roomget {space, folder?, part?}        -> { key, doc|null, rev }   part 'archive' -> { key, archive: [..], asides: N } (aside: k reads the k-th newest archive kept aside)
//   roomput {space, folder?, doc, rev, undo?}  -> { key, rev }       error 'stale' (+ rev on disk) when rev is not what is on disk
//   roomtick {space, folder?, pid?}        -> { key, rev, ask|null }   ask = an open AI glide ask for this page
//   roomopen {space, folder?, node}        -> { opened, revealed? } files: opens the file behind a file square in the system's default app when its type is on the allow list (documents, sheets, slides, archives, pictures, sound, video); the kept copy is marked as downloaded
//   roomkeepstart {space, folder?, node, size} / roomkeepchunk {.., node, offset, data} / roomkeepend {.., node} / roomkeepabort {.., node}: keeps a big dropped file (to 100 MB, when the disk has 5 GB free) in chunks under <room>.room.files/kept/<node>/data; roomopen then opens it by the same allow-list
//   roomside {space, folder?, part, data}  -> part 'live' (the user's pose), 'ask' (a glide's answer), 'archive' ({add} or {mark}), 'check' ({walk, item, answer, right}: one learning-room check answer), 'walkseen' ({walk}: the user finished or dismissed it; {read:true}: has the current walk the mark)
//   tabdoor {on}                           -> { listening, path? }: on: true opens the tab door's unix socket (0600, ~/.megatabs/tabs.sock or --tabsock); on: false (or the connection ending) removes it; error 'busy' when another helper holds it. Requests from the socket reach the extension as pushes { type: 'tabreq', id, op, ... } and are answered by { type: 'tabres', id, result | error } (no reply to that one); host/tabdoor.js
//   aitab {create?}                        -> { exists, how?, rows: [{ kind: 'ask'|'task'|'doc', title, space, mega, room, at, ... }] }: READ-ONLY; the list of ~/Spaces/AI/MEGATAB.md, newest first, at most 20, computed now
//   glance {space}                         -> { space, now, repo, last, lastFrom, moved: { files, commits, recent }, handoff, alarm, reasons }: READ-ONLY; how the project is going, from the space's files, its HANDOFF/START-HERE and git, computed now
// Pick your forms (host/picks.js): two drawn forms side by side; the user's tap is kept in the picks folder (--picks, default beside the rooms folder)
//   picksnext {}                           -> { pair: {a,b}|null, picked, skipped, left, total }   a and b are { id, name, spec }
//   picksput {a, b, win}                   -> { picked, skipped, left }   win = a, b or 'skip'
// Answers carry the same `id` and either `ok: true` or `error` (a short code) plus `message`.

const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { createCore, HostError } = require('./core');
const { createRooms, defaultRooms } = require('./rooms');
const { createPicks, defaultPicks } = require('./picks');
const { makeOpener } = require('./open');
const { createAiTab } = require('./aitab');
const { createGlance } = require('./glance');
// The tab door is the one part of the helper with a socket (a unix socket, opened only on the extension's say-so). Its file may be left out of a
// copy, so a missing file is not an error: the helper then simply has no `tabdoor` request.
let tabDoorLib = null;
try {
  tabDoorLib = require('./tabdoor');
} catch (e) {
  if (e.code !== 'MODULE_NOT_FOUND') throw e;
}

const { allowedOrigin, startedBy } = require('./origin');
const MAX_IN = 2 * 1024 * 1024; // a save is at most ~1 MB escaped and a cover ~1 MB as base64; anything bigger is not from our extension
const MAX_OUT = 1000 * 1000; // Chrome refuses host messages over 1 MB
const POLL_MS = 1000;

// The picks folder: the one named, else the app-data one beside the default rooms folder; a test that names its own rooms folder gets <rooms>.picks, never the real one
const picksFor = (rooms, picks) => (picks ? path.resolve(picks) : path.resolve(rooms) === path.resolve(defaultRooms()) ? defaultPicks() : `${path.resolve(rooms)}.picks`);

function start({ root, rooms = defaultRooms(), picks, tabsock, stdin = process.stdin, stdout = process.stdout, exit = process.exit, opener = makeOpener() } = {}) {
  const core = createCore({ root });
  const room = createRooms({ core, rooms });
  const aiTab = createAiTab({ core, room, rooms });
  const projectGlance = createGlance({ core });
  const pickList = createPicks({ dir: picksFor(rooms, picks), withLock: room.withLock });
  const little = os.endianness() === 'LE';
  const send = (obj) => {
    let body = Buffer.from(JSON.stringify(obj), 'utf8');
    if (body.length > MAX_OUT) {
      // A conflict stays a conflict (without their text) so that "Keep mine" still works with the hash
      const conflict = obj.error === 'conflict';
      body = Buffer.from(JSON.stringify(conflict ? { id: obj.id, error: 'conflict', message: obj.message, reason: 'too-large', theirs: null, hash: obj.hash } : { id: obj.id, error: 'too-large', message: 'answer over 1 MB' }), 'utf8');
    }
    const head = Buffer.alloc(4);
    if (little) head.writeUInt32LE(body.length);
    else head.writeUInt32BE(body.length);
    stdout.write(Buffer.concat([head, body]));
  };

  // the tab door. `send` is declared above; requests from the socket go to the extension as `tabreq` pushes.
  const tabDoor = tabDoorLib ? tabDoorLib.createTabDoor({ sock: tabsock || tabDoorLib.defaultSock(), forward: (m) => send(m) }) : null;

  // one subscription per connection: the number of waiting asks is pushed as { type: 'askcount', count } when the asks file changes
  // (checked every 2 s by size and mtime; the file is read only after a change), and once when the subscription starts
  let askTimer = null;
  let askSigLast = null;
  const askSig = () => {
    try {
      const st = fs.statSync(path.join(room.home, '.asks.json'));
      return `${st.mtimeMs}:${st.size}`;
    } catch {
      return 'none';
    }
  };
  const pushAsks = () => {
    const sig = askSig();
    if (sig === askSigLast) return;
    askSigLast = sig;
    try { send({ type: 'askcount', count: room.asksList().count }); } catch { /* unreadable file: the next change tries again */ }
  };

  let watcher = null; // { space, fs watcher, timer, last }
  const unwatch = () => {
    if (!watcher) return;
    clearInterval(watcher.timer);
    try {
      watcher.fsw?.close();
    } catch {
      /* already closed */
    }
    watcher = null;
  };
  const check = (w) => {
    if (watcher !== w) return;
    let sig;
    try {
      sig = core.signature(w.space);
    } catch (e) {
      sig = `error:${e.code}`;
    }
    if (sig === w.last) return;
    w.last = sig;
    arm(w);
    try {
      send({ type: 'changed', space: w.space, ...core.list(w.space) });
    } catch (e) {
      send({ type: 'changed', space: w.space, error: e.code || 'io', message: e.message });
    }
  };
  // Looks at the folder on every file event and once a second. A folder that does not exist yet is
  // waited for; the first look after it appears is a push with its files.
  function arm(w) {
    if (w.fsw) return;
    let dir;
    try {
      dir = core.spaceDir(w.space);
    } catch {
      return; // no folder yet
    }
    try {
      let t;
      w.fsw = fs.watch(dir, () => {
        clearTimeout(t);
        t = setTimeout(() => check(w), 40); // a save is several events; look once
      });
      w.fsw.on('error', () => {}); // the interval still looks
    } catch {
      /* no fs events: the interval is enough */
    }
  }
  function watch(space) {
    core.validSpace(space); // refuses a bad space name before anything is watched
    unwatch();
    let last;
    try {
      last = core.signature(space);
    } catch (e) {
      last = `error:${e.code}`;
    }
    const w = { space, last };
    watcher = w;
    arm(w);
    w.timer = setInterval(() => check(w), POLL_MS);
  }

  // every CLOSED.md edit runs under the rooms lock rule (host/rooms.js withLock; the lock file sits in the rooms folder,
  // never under ~/Spaces), because Chrome starts one helper process per message and two closes at once would otherwise read
  // and replace the same file in the same instant. The space is checked first, so a bad name never reaches a path.
  const closedLocked = (space, fn) => {
    core.validSpace(space);
    return room.withLock(path.join(path.resolve(rooms), '.closed', space), fn);
  };

  const handlers = {
    list: (m) => core.list(m.space),
    read: (m) => core.read(m.space, m.file, { folder: m.folder }),
    write: (m) => core.write(m.space, m.file, m.text, m.base === undefined ? null : m.base, { folder: m.folder }),
    create: (m) => core.create(m.space, m.file, m.text ?? '', { folder: m.folder }),
    watch: (m) => (watch(m.space), {}),
    asksub: () => {
      if (!askTimer) {
        askSigLast = null;
        askTimer = setInterval(pushAsks, 2000);
        askTimer.unref?.();
      }
      pushAsks();
      return {};
    },
    spaces: () => core.spaces(),
    mkspace: (m) => core.mkspace(m.space),
    renamespace: (m) => core.renamespace(m.space, m.to),
    cover: (m) => core.cover(m.space),
    putcover: (m) => core.putcover(m.space, m.data),
    model: (m) => core.model(m.space, m.file, { folder: m.folder, offset: m.offset }),
    models: (m) => core.models(m.space, { folder: m.folder }),
    picture: (m) => core.picture(m.space, m.file, { folder: m.folder, offset: m.offset }),
    open: async (m) => {
      const t = core.openTarget(m.space, m.file, { folder: m.folder }); // the checks run before anything starts
      await opener(t.abs);
      return { file: t.file, ...(t.folder ? { folder: t.folder } : {}) };
    },
    closedadd: (m) => closedLocked(m.space, () => core.closedAdd(m.space, m.url, m.mega)),
    closedremove: (m) => closedLocked(m.space, () => core.closedRemove(m.space, m.url, m.mega)),
    trash: (m) => core.trash(m.space, m.file, { folder: m.folder }),
    untrash: (m) => core.untrash(m.space, m.trashId, { to: m.to }),
    rename: (m) => core.rename(m.space, m.file, m.to, { folder: m.folder }),
    archivemega: (m) => core.archiveMega(m.space, m.folder),
    unarchivemega: (m) => core.unarchiveMega(m.space, m.folder, m.file),
    megafiles: (m) => core.megaFiles(m.space, m.folder),
    search: (m) => core.search(m.space, m.q),
    // a mega tab's 3D room, one file shared with the AI door (host/rooms.js)
    roomget: (m) => room.get(m.space, m.folder, { part: m.part, aside: m.aside }),
    roomput: (m) => room.put(m.space, m.folder, m.doc, m.rev, { undo: m.undo === true }),
    roomtick: (m) => room.tick(m.space, m.folder, { pid: m.pid }),
    // files: open the file behind one file square of a room in the system's own app (the bytes are read from the room file, never sent)
    roomopen: async (m) => {
      const t = await room.openTarget(m.space, m.folder, String(m.node ?? '')); // the checks run before anything starts (the square is m.node: m.id is the request's own id, which the page's host() sets and the answer carries back)
      // an allow-listed kind opens (a PDF as a tab in this browser)
      const how = await opener(t.abs, t.reveal ? { reveal: true } : /\.pdf$/i.test(t.name) ? { browser: true } : undefined);
      return { opened: t.name, ...(t.reveal ? { revealed: true } : {}), ...(how?.inBrowser ? { inBrowser: true } : {}) };
    },
    // a big file the user drops is kept beside the room in chunks under the 1 MB message cap (host/rooms.js keepStart/keepChunk/keepEnd/keepAbort)
    roomkeepstart: (m) => room.keepStart(m.space, m.folder, String(m.node ?? ''), m.size),
    roomkeepchunk: (m) => room.keepChunk(m.space, m.folder, String(m.node ?? ''), m.offset, m.data),
    roomkeepend: (m) => room.keepEnd(m.space, m.folder, String(m.node ?? '')),
    roomkeepabort: (m) => room.keepAbort(m.space, m.folder, String(m.node ?? '')),
    roomside: (m) => room.side(m.space, m.folder, m.part, m.data),
    // an AI's asks to the user, under their mega tabs (host/rooms.js)
    roomasks: () => room.asksList(),
    askplace: (m) => room.asksPlace(m),
    askanswer: (m) => room.asksAnswer(m),
    // the AI mega tab (~/Spaces/AI/MEGATAB.md), its list computed now from asks, task results and documents shown (host/aitab.js)
    aitab: (m) => aiTab.aitab({ create: m.create === true }),
    // the project glance, computed now and read-only (host/glance.js)
    glance: (m) => projectGlance.glance(m.space),
    // pick your forms (host/picks.js)
    picksnext: () => pickList.next(),
    picksput: (m) => pickList.put(m),
    // `tabdoor { on }` opens (on: true) or closes the unix socket of the tab door
    tabdoor: async (m) => {
      if (!tabDoor) throw new HostError('bad-request', 'unknown request');
      if (m.on !== true) return tabDoor.close();
      try {
        return await tabDoor.open();
      } catch (e) {
        throw new HostError(e.code === 'busy' ? 'busy' : 'internal', e.message);
      }
    },
    ping: () => ({ max: core.MAX_FILE, ops: Object.keys(handlers) }),
  };

  // An error becomes an answer. A failed opener (code 'open-failed' or 'unsupported') is told as such.
  const fail = (id, e) => {
    if (e instanceof HostError) send({ id, error: e.code, message: e.message, ...(e.code === 'stale' ? { rev: e.extra?.rev } : {}), ...(e.code === 'conflict' ? { theirs: e.extra?.theirs ?? null, reason: e.extra?.reason, hash: e.extra?.hash, size: e.extra?.size, gone: e.extra?.gone } : {}) });
    else if (e && (e.code === 'open-failed' || e.code === 'unsupported' || e.code === 'bad-name')) send({ id, error: e.code, message: e.message });
    else send({ id, error: 'internal', message: String(e?.message || e) });
  };
  function handle(msg) {
    if (tabDoor && tabDoor.take(msg)) return; // the extension's answer to a tabreq: nothing is sent back
    const id = msg && typeof msg === 'object' ? msg.id : undefined;
    try {
      const h = msg && Object.hasOwn(handlers, msg.type) ? handlers[msg.type] : null;
      if (!h) throw new HostError('bad-request', 'unknown request');
      const r = h(msg);
      // Only `open` is asynchronous (it waits for the system's opener); every answer goes out as soon as it is known
      if (r && typeof r.then === 'function') r.then((v) => send({ ...v, id, ok: true }), (e) => fail(id, e));
      else send({ ...r, id, ok: true }); // id and ok last: an answer's own fields can never replace them
    } catch (e) {
      fail(id, e);
    }
  }

  let buf = Buffer.alloc(0);
  stdin.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      if (buf.length < 4) return;
      const len = little ? buf.readUInt32LE(0) : buf.readUInt32BE(0);
      if (len > MAX_IN) return exit(3);
      if (buf.length < 4 + len) return;
      const body = buf.subarray(4, 4 + len);
      buf = buf.subarray(4 + len);
      let msg;
      try {
        msg = JSON.parse(body.toString('utf8'));
      } catch {
        send({ error: 'bad-request', message: 'not JSON' });
        continue;
      }
      handle(msg);
    }
  });
  const end = () => {
    unwatch();
    if (askTimer) clearInterval(askTimer);
    tabDoor?.close();
    exit(0);
  };
  stdin.on('end', end);
  stdin.on('close', end);
  return { handle, send, unwatch, tabDoor };
}

if (require.main === module) {
  // Chrome passes the origin of the page that connected as an argument. Its manifest already limits
  // who can start this host to the one extension it was installed for; this is the second lock. The
  // allowed origin comes from the launcher (--origin, see install-host.js and origin.js), never from a constant.
  if (!startedBy(process.argv, allowedOrigin(process.argv))) {
    process.stderr.write('board-host: not started by the megatabs extension\n');
    process.exit(2);
  }
  const i = process.argv.indexOf('--root');
  const r = process.argv.indexOf('--rooms');
  const pk = process.argv.indexOf('--picks');
  const ts = process.argv.indexOf('--tabsock');
  const host = start({ root: i > 0 ? path.resolve(process.argv[i + 1]) : path.join(os.homedir(), 'Spaces'), rooms: r > 0 ? path.resolve(process.argv[r + 1]) : defaultRooms(), picks: pk > 0 ? path.resolve(process.argv[pk + 1]) : undefined, tabsock: ts > 0 ? path.resolve(process.argv[ts + 1]) : undefined });
  // a killed helper takes its socket with it when it can (a SIGKILL cannot: the next helper removes a file nobody answers on)
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => (host.tabDoor?.close(), process.exit(0)));
  process.on('exit', () => host.tabDoor?.close());
}

module.exports = { start };
