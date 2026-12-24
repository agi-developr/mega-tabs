'use strict';
// The words a note had before another app changed or deleted it. The trash (storage.js, host/core.js) keeps what is deleted IN Mega
// Tabs; an AI app writes the files itself, so nothing passes through it. So the notes page remembers the last text it saw of each note,
// in the browser's own storage: not in the folder, where the same app could delete it too. It also finds changes made while the page was
// closed. A note the page never listed cannot come back.
//
//   notes  [home, space, key]        { hash, text }                          the last text seen, or saved here; text null: too long, or
//                                                                            (hash '?') not text at all, so there are no words to keep
//   old    [home, space, key, hash]  { what, text, hash, now, at, back? }    what: 'changed' | 'gone' | 'new' (a new note has no text)
//
// `home` tells one files folder from another (storage.js). `key` is the note's "Folder/name.md". `space` in a row is the name of the
// space's FOLDER (storage.js place): without the helper a renamed space keeps its folder, and the words stay with the notes.

(function (g) {
  const DB = 'megatabs-kept';
  const DAYS = 30;
  const PER_NOTE = 5;
  const PER_SPACE = 60;
  const MAX_TEXT = 512 * 1024; // a longer note is not remembered
  const BURST_MS = 30 * 1000; // an AI app saves a note several times in one answer: that is one change, with the words from before it. Short: one row too many is better than words lost
  const LOOK = 'megatabs-kept';
  const CLOSED = 'CLOSED.md'; // Mega Tabs' own list of closed cards (host/core.js closedAdd), written by the helper itself
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(LOOK) : null;
  channel?.unref?.();

  let opened = null;
  const db = () => (opened ||= new Promise((resolve, reject) => {
    const r = g.indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('notes', { keyPath: ['home', 'space', 'key'] }).createIndex('hash', ['home', 'space', 'key', 'hash']);
      r.result.createObjectStore('old', { keyPath: ['home', 'space', 'key', 'hash'] });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => { opened = null; reject(r.error); };
  }));
  const req = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  // One step on both stores: all of it is kept or, when any part fails, none. fn(notes, old) may wait only for its own requests
  async function step(mode, fn) {
    const t = (await db()).transaction(['notes', 'old'], mode);
    const done = new Promise((resolve, reject) => { t.oncomplete = resolve; t.onabort = () => reject(t.error || new Error('not kept')); });
    done.catch(() => {});
    let out;
    try { out = await fn(t.objectStore('notes'), t.objectStore('old')); } catch (e) {
      try { t.abort(); } catch { /* already over */ }
      throw e;
    }
    await done;
    return out;
  }
  const under = (...k) => g.IDBKeyRange.bound(k, [...k, []]); // every key that starts with these parts
  // key -> hash of the notes remembered here, without loading their text
  const hashes = async (home, space) => new Map((await step('readonly', (s) => new Promise((resolve, reject) => {
    const out = [];
    const c = s.index('hash').openKeyCursor(under(home, space));
    c.onerror = () => reject(c.error);
    c.onsuccess = () => { if (!c.result) return resolve(out); out.push([c.result.key[2], c.result.key[3]]); c.result.continue(); };
  }))));
  const byTime = (rows) => rows.sort((a, b) => b.at - a.at);
  const old = async (home, space) => byTime(await step('readonly', (_, o) => req(o.getAll(under(home, space)))));
  const dropOld = (o, r) => req(o.delete([r.home, r.space, r.key, r.hash]));

  // The rows to let go: too old, too many of one note (its oldest stays: the words from before it all began), too many in the space
  function extra(rows, now) {
    const out = new Set(rows.filter((r) => now - r.at > DAYS * 864e5));
    const left = () => byTime(rows.filter((r) => !out.has(r)));
    for (const key of new Set(rows.map((r) => r.key))) {
      const mine = left().filter((r) => r.key === key);
      for (const r of mine.slice(PER_NOTE - 1, -1)) out.add(r);
    }
    for (const r of left().slice(PER_SPACE)) out.add(r);
    return [...out];
  }

  async function addOld(o, row) {
    const rows = byTime(await req(o.getAll(under(row.home, row.space))));
    const last = rows.find((r) => r.key === row.key);
    // The same burst goes on: the row keeps the words from before it. Never past a put-back: those words were chosen by the person
    if (last && !last.back && last.now === row.hash && row.at - last.at < BURST_MS) {
      if (last.what === 'new' && row.what === 'gone') return dropOld(o, last);
      row = { ...last, what: last.what === 'new' ? 'new' : row.what, now: row.now, at: row.at };
      if (row.hash === row.now) return dropOld(o, last); // it is back to what it was
    }
    await req(o.put(row));
    for (const r of extra([row, ...rows.filter((r) => r.key !== row.key || r.hash !== row.hash)], row.at)) await dropOld(o, r);
  }

  // The remembered text of a note becomes `next` ({ hash, text }, or null when the note goes away). When what was remembered is neither
  // that nor `seen` (the hash of what this change replaced), another app changed the note in between: its old words get a row first.
  // -> true when a row was made
  async function turn(n, o, home, space, key, next, seen) {
    const rec = await req(n.get([home, space, key]));
    const lost = rec && rec.text !== null && rec.hash !== seen && rec.hash !== next?.hash;
    if (lost) await addOld(o, { home, space, key, what: next ? 'changed' : 'gone', text: rec.text, hash: rec.hash, now: seen || next?.hash || '', at: Date.now() });
    if (next) await req(n.put({ home, space, key, hash: next.hash, text: next.text !== null && next.text.length <= MAX_TEXT ? next.text : null }));
    else await req(n.delete([home, space, key]));
    return !!lost;
  }

  // What is being saved, deleted, renamed or brought back in Mega Tabs right now, here or in another of its pages (the side panel, a second
  // window): told before the file changes and taken back once it is remembered (own), so a look that comes in between leaves that note
  // alone. text: null = goes away, no text = not known; no key = the whole space. The 10 seconds are for a page that was closed halfway
  const mineNow = [];
  const isMine = (space, key, text) => mineNow.some((m) => m.space === space && (m.key === undefined || (m.key === key && (m.text === undefined || m.text === text))) && Date.now() - m.at < 10000);
  function hear(m) {
    while (mineNow.length && Date.now() - mineNow[0].at > 10000) mineNow.shift();
    mineNow.push({ ...m, at: Date.now() });
  }
  function unhear(id) { for (let i = mineNow.length - 1; i >= 0; i--) if (mineNow[i].id === id) mineNow.splice(i, 1); }
  function tell(...ms) {
    const id = g.crypto.randomUUID();
    for (const m of ms) { hear({ ...m, id }); channel?.postMessage({ mine: { ...m, id } }); }
    return id;
  }
  const done = (id) => { unhear(id); channel?.postMessage({ done: id }); };
  channel?.addEventListener('message', (e) => { if (e.data?.mine) hear(e.data.mine); if (e.data?.done) unhear(e.data.done); });
  const keyIn = (file, folder) => (folder ? `${folder}/` : '') + file;
  const binned = new Map(); // trash id -> { hash, text }: what this page deleted, for its Undo

  // A change made in Mega Tabs starts. -> what to call once it is over: (home, answer) when it worked, nothing when it did not.
  // `plain` is the storage's own request door: what a delete takes away is read just before it, in the same queue, so nothing waits
  function mine(type, a, plain, space = a.space) {
    const key = type === 'untrash' ? (() => { const p = String(a.trashId).split('/'); const f = p.pop(); return keyIn(a.to ?? f.slice(0, f.lastIndexOf('.md') + 3), p[0]); })() : keyIn(a.file, a.folder);
    const text = type === 'write' || type === 'create' ? a.text ?? '' : null;
    const id = tell({ space, key, ...(type === 'untrash' ? {} : { text }) }, ...(type === 'rename' ? [{ space, key: keyIn(a.to, a.folder) }] : []));
    const before = type === 'trash' ? plain('read', refOf(a.space, key)).catch(() => null) : null;
    const over = async (home, r) => {
      try {
        if (r && /\.md$/i.test(key)) await own(home, type, a, r, key, before, plain, space);
      } finally { done(id); }
    };
    over.ready = before;
    return over;
  }

  async function own(home, type, a, r, key, before, plain, space) {
    let next = null;
    let seen = null;
    if (type === 'write' || type === 'create') { next = { hash: r.hash, text: a.text || '' }; seen = a.base || null; }
    if (type === 'trash') { const b = await before; seen = b?.hash; if (b) binned.set(r.trashId, b); }
    if (type === 'untrash') { next = binned.get(a.trashId) || await plain('read', refOf(a.space, key)); binned.delete(a.trashId); }
    const news = await lock(() => step('readwrite', async (n, o) => {
      if (type !== 'rename') return turn(n, o, home, space, key, next, seen);
      const rec = await req(n.get([home, space, key]));
      await req(n.delete([home, space, key]));
      return rec && turn(n, o, home, space, keyIn(a.to, a.folder), rec, null);
    }));
    if (news) tellNews(space);
  }
  const listeners = [];
  const tellNews = (space) => { channel?.postMessage({ news: space }); for (const fn of listeners) fn(space); };

  const lock = (fn) => (g.navigator?.locks ? g.navigator.locks.request(LOOK, fn) : fn());
  const gone = (e) => e.code === 'gone' || e.code === 'no-folder' || e.code === 'no-space';
  const refOf = (space, key) => { const p = key.split('/'); return { space, file: p.pop(), ...(p.length ? { folder: p[0] } : {}) }; };

  // Compares the notes just listed with what is remembered. `files`: [{ key, hash, unreadable }]; `all`: false when the list was cut short.
  // One note at a time under the lock, so a save made here is never kept waiting. -> true when there is something new to show.
  // `place`: the space's folder, when it is called otherwise
  async function look({ home, space: named, place: space = named, files, all = true, call }) {
    let news = false;
    const had = await hashes(home, space);
    const started = had.has(''); // the first look only remembers
    const listed = new Set(files.map((f) => f.key));
    for (const f of files) {
      const noText = f.unreadable === 'not-utf8' || f.unreadable === 'too-large'; // the file is there, its words are not
      if (noText ? !had.has(f.key) || had.get(f.key) === '?' : !f.hash || had.get(f.key) === f.hash) continue;
      await lock(async () => {
        let r;
        try { r = await call('read', refOf(named, f.key)); } catch (e) {
          if (e.code !== 'not-utf8' && e.code !== 'too-large') return; // the next look sees it
          r = { hash: '?', text: null };
        }
        if (isMine(space, f.key, r.text)) return; // its own bookkeeping comes
        const what = await step('readwrite', async (n, o) => {
          const rec = await req(n.get([home, space, f.key]));
          // A closed card only adds a line there: nothing to get back
          const card = f.key === CLOSED && rec?.text && r.text && !compare(rec.text, r.text).some(([w]) => w === 'out');
          if (rec) return rec.hash !== r.hash && turn(n, o, home, space, f.key, r, card ? rec.hash : null);
          const moved = [...had].find(([k, h]) => k && h === r.hash && h !== '?' && !listed.has(k));
          await turn(n, o, home, space, f.key, r, null);
          if (moved) { had.delete(moved[0]); await req(n.delete([home, space, moved[0]])); return false; }
          if (!started || r.text === null || f.key === CLOSED) return false;
          await addOld(o, { home, space, key: f.key, what: 'new', text: null, hash: '', now: r.hash, at: Date.now() });
          return true;
        });
        news ||= !!what;
      });
    }
    if (all) for (const key of had.keys()) {
      if (!key || listed.has(key)) continue;
      await lock(async () => {
        try { await call('read', refOf(named, key)); return; } catch (e) { if (!gone(e)) return; }
        if (isMine(space, key, null)) return;
        if (await step('readwrite', (n, o) => turn(n, o, home, space, key, null, null))) news = true;
      });
    }
    if (!started) await step('readwrite', (n) => req(n.put({ home, space, key: '', hash: '', text: '' })));
    if (news) channel?.postMessage({ news: space });
    return news;
  }

  // A space renamed in Mega Tabs takes its remembered notes and its rows along. `rename` does the renaming
  async function renamed(home, from, to, rename) {
    const id = tell({ space: from }, { space: to });
    try {
      const r = await rename();
      await lock(() => step('readwrite', async (n, o) => {
        for (const s of [n, o]) for (const row of await req(s.getAll(under(home, from)))) {
          await req(s.put({ ...row, space: to }));
          await req(s.delete(s === n ? [home, from, row.key] : [home, from, row.key, row.hash]));
        }
      })).catch(() => {}); // the space has its new name either way
      return r;
    } finally { done(id); }
  }

  // Puts a row's words back in their note. What the note says now takes the row's place, so this can be turned round again.
  // -> the note's key: its own, or "name (restored).md" / the top of the space when its place is taken or its folder is gone
  // `space`: whose note it is now; the row only names the folder
  async function putBack(row, call, space = row.space) {
    const { home, space: place, key, text } = row;
    const { file } = refOf(space, key);
    let to = key;
    let cur = null;
    try { cur = await call('read', refOf(space, key)); } catch (e) {
      if (e.code === 'not-utf8' || e.code === 'too-large') await call('trash', refOf(space, key)); // it cannot be shown or kept as words: the file itself goes to the trash
      else if (!gone(e)) throw e;
      if (e.code === 'no-space') await call('mkspace', { space }); // the helper makes a space only when asked; a picked folder does it by itself
    }
    try {
      await call('write', { ...refOf(space, key), text, base: cur ? cur.hash : null });
    } catch (e) {
      if (e.code !== 'no-folder' && !(e.code === 'conflict' && e.reason === 'gone' && !cur)) throw e; // a picked folder says 'gone' when the whole space is
      to = file;
      try {
        await call('write', { space, file, text, base: null });
      } catch (e2) {
        if (e2.code !== 'conflict') throw e2;
        to = `${file.slice(0, -3)} (restored).md`;
        await call('write', { space, file: to, text, base: null });
      }
    }
    await lock(() => step('readwrite', async (_, o) => {
      await dropOld(o, row);
      if (cur && cur.hash !== row.hash) await req(o.put({ home, space: place, key, what: 'changed', text: cur.text, hash: cur.hash, now: row.hash, at: Date.now(), back: true }));
    }));
    channel?.postMessage({ news: place });
    return to;
  }

  // Two texts line by line: [['same' | 'out' | 'in', line], ...]
  function compare(a, b) {
    const A = a.replace(/\r\n/g, '\n').split('\n');
    const B = b.replace(/\r\n/g, '\n').split('\n');
    let s = 0;
    while (s < A.length && s < B.length && A[s] === B[s]) s++;
    let e = 0;
    while (e < A.length - s && e < B.length - s && A[A.length - 1 - e] === B[B.length - 1 - e]) e++;
    const x = A.slice(s, A.length - e);
    const y = B.slice(s, B.length - e);
    const mid = [];
    let i = 0;
    let j = 0;
    if (x.length * y.length <= 4e6) { // the longest run of lines both have; two huge rewrites are shown as all out, all in
      const w = y.length + 1;
      const n = new Uint32Array((x.length + 1) * w);
      for (let p = x.length - 1; p >= 0; p--) for (let q = y.length - 1; q >= 0; q--) n[p * w + q] = x[p] === y[q] ? n[(p + 1) * w + q + 1] + 1 : Math.max(n[(p + 1) * w + q], n[p * w + q + 1]);
      while (i < x.length && j < y.length) {
        if (x[i] === y[j]) { mid.push(['same', x[i++]]); j++; }
        else if (n[(i + 1) * w + j] >= n[i * w + j + 1]) mid.push(['out', x[i++]]);
        else mid.push(['in', y[j++]]);
      }
    }
    while (i < x.length) mid.push(['out', x[i++]]);
    while (j < y.length) mid.push(['in', y[j++]]);
    return [...A.slice(0, s).map((l) => ['same', l]), ...mid, ...A.slice(A.length - e).map((l) => ['same', l])];
  }

  const api = { look, mine, renamed, old, putBack, compare, extra, onNews: (fn) => { listeners.push(fn); channel?.addEventListener('message', (e) => { if (e.data?.news) fn(e.data.news); }); } };
  g.MegatabsKept = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
