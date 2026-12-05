'use strict';
// The bubble page (MT-Join, briefs/MT-Join.md): the 3D room of one mega tab, as a page of this extension, with no server.
// Address: bubble.html?door=mtdoor:#room=<Space>/<Mega tab>   (the panel's compass opens it; a hash change is a room change)
// 1. Before the bubble's code runs, this reads the room tree of the current space from the Board's native host (ops
//    spaces, list, read, models, model; nothing is written to ~/Spaces) and hands it over as globalThis.__MT_SPACES.
// 2. The bubble talks to its "door" with fetch (src/bubblethings.tsx, ?door=). Here every mtdoor: URL is answered in the
//    page: the room doc from BubbleStore (bubble-store.js), first read seeded from the mega tab's own files (its model if
//    it has one, else notes only; at most 5 things), moves, brought notes and strokes saved with the door's rev rule,
//    and the model's bytes read from the host.
// 3. Then it loads bubble/app.js (built by proto/redesign/clouds3d/build-ext.ts).

(() => {
  // ---------------------------------------------------------------- 0. nothing is loaded from the network (MT-Ship2 T1)
  // The room page loads only this extension's own files and what comes through the helper (mtdoor:). A picture, sound or
  // model whose src is anywhere else is never requested: the room shows it as a quiet tile with its title (shown(), at the
  // door's /doc), and these guards, set before the room's code runs, refuse a remote address on every way a request can
  // start (fetch, an image or media src, HTML put into the page, which is how the reader shows a note: a remote image there
  // shows its alt text). bubble.html's Content-Security-Policy is the backstop for anything these miss.
  const OWN = location.origin + '/';
  const isRemote = (u) => {
    const s = String(u ?? '').trim();
    if (!/^(\/\/|[a-z][a-z0-9+.-]*:)/i.test(s)) return false; // relative: this extension's own file
    if (/^(mtdoor:|blob:|data:)/i.test(s)) return false;
    return !s.startsWith(OWN);
  };
  const blocked = (globalThis.__mtBlocked = []); // for tests: what was refused, never requested
  const refuse = (how, u) => { blocked.push(how + ' ' + String(u).slice(0, 120)); };
  const guardProp = (proto, prop, test = isRemote) => {
    const d = proto && Object.getOwnPropertyDescriptor(proto, prop);
    if (!d?.set) return;
    Object.defineProperty(proto, prop, { ...d, set(v) { if (test(v)) { refuse(prop, v); return; } d.set.call(this, v); } });
  };
  const remoteSet = (v) => String(v ?? '').split(',').some((part) => isRemote(part.trim().split(/\s+/)[0]));
  for (const P of [HTMLImageElement.prototype, HTMLMediaElement.prototype, HTMLSourceElement.prototype]) {
    guardProp(P, 'src');
    guardProp(P, 'srcset', remoteSet);
  }
  const setAttr = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    const n = String(name).toLowerCase();
    if ((n === 'src' && isRemote(value)) || (n === 'srcset' && remoteSet(value)) || (n === 'poster' && isRemote(value))) { refuse(n, value); return; }
    return setAttr.call(this, name, value);
  };
  // HTML put into the page: a remote image becomes its alt text, a remote media src, srcset, poster or style url() is dropped.
  // A note's own picture ("pic.png", "img/a.png": a relative path that stays inside the note's folder) is never asked of
  // the extension: its src is held back and its bytes come from the helper (op `picture`, read-only), shown as a blob:
  // (MT-Ship4 T10). An absolute path, a "..", or anything but a picture shows its alt text and is never requested.
  // The template is inert (nothing in it loads); only what is left goes into the page.
  const html = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
  const asAlt = (el) => {
    const alt = el.getAttribute('alt') || '';
    if (!alt) { el.remove(); return; }
    const sp = document.createElement('span'); sp.className = 'mt-blocked'; sp.textContent = alt; el.replaceWith(sp);
    // two refused pictures side by side keep their alt texts apart (manager 19:2x: "a raw remote picturea srcset picture")
    const alts = (n) => n?.nodeType === 1 && n.classList.contains('mt-blocked');
    if (alts(sp.previousSibling)) sp.before(' ');
    if (alts(sp.nextSibling)) sp.after(' ');
  };
  const PIC = /\.(png|jpe?g|gif|webp)$/i;
  // the path from the note's folder, or null when it is not one of its pictures
  const notePic = (src) => {
    let p = String(src ?? '').trim().replace(/[?#].*$/, '');
    try { p = decodeURI(p); } catch { return null; }
    while (p.startsWith('./')) p = p.slice(2);
    if (!p || p.startsWith('/') || p.includes('\\') || p.split('/').some((x) => !x || x === '.' || x === '..') || !PIC.test(p)) return null;
    return p;
  };
  const isLocalSrc = (u) => { const s = String(u ?? '').trim(); return !!s && !isRemote(s) && !/^(mtdoor:|blob:|data:)/i.test(s) && !s.startsWith(OWN); };
  const pics = new Map(); // "space\u0000folder\u0000path" -> Promise<blob: URL> for the page's life
  async function picBytes(space, folder, file) {
    for (let tries = 0; ; tries++) {
      const parts = [];
      let offset = 0, first = null, mime = '';
      for (;;) {
        const r = await host('picture', { ...where(space, folder), file, offset });
        if (!first) { first = r; mime = r.mime; } else if (r.size !== first.size || r.mtime !== first.mtime) { first = null; break; } // changed meanwhile: again
        parts.push(Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0)));
        offset += r.length;
        if (r.done || !r.length) return URL.createObjectURL(new Blob(parts, { type: mime }));
      }
      if (tries >= 2) throw Object.assign(new Error('the picture keeps changing'), { code: 'changed' });
    }
  }
  const showPics = (root) => {
    const imgs = root.querySelectorAll?.('img[data-mt-pic]');
    if (!imgs?.length) return;
    const [space, folder] = roomKey().split('/'); // the reader shows the notes of the room in the address: their folder
    for (const img of imgs) {
      const file = img.getAttribute('data-mt-pic');
      const key = [space, folder || '', file].join('\u0000');
      if (!pics.has(key)) pics.set(key, picBytes(space, folder || undefined, file));
      pics.get(key).then((url) => { setAttr.call(img, 'src', url); img.removeAttribute('data-mt-pic'); },
        (e) => { refuse('note-pic-' + (e.code || 'error'), file); pics.delete(key); if (img.isConnected || img.parentNode) asAlt(img); });
    }
  };
  const cleanHtml = (s) => {
    const t = document.createElement('template');
    html.set.call(t, s);
    for (const el of t.content.querySelectorAll('img, source, video, audio, picture, input[type=image], [srcset], [poster], [style*="url("]')) {
      const own = el.getAttribute('src');
      if (el.matches('img, input[type=image]') && (isRemote(own) || (!own && remoteSet(el.getAttribute('srcset'))))) {
        refuse('html-img', own || el.getAttribute('srcset'));
        asAlt(el);
        continue;
      }
      if (el.matches('img, input[type=image]') && isLocalSrc(own)) {
        const p = el.matches('img') ? notePic(own) : null;
        el.removeAttribute('src');
        el.removeAttribute('srcset');
        if (!p) { refuse('note-pic-refused', own); asAlt(el); continue; }
        el.setAttribute('data-mt-pic', p); // its bytes come from the helper once it is in the page (showPics)
        continue;
      }
      if (isRemote(el.getAttribute('src'))) { refuse('html-src', el.getAttribute('src')); el.removeAttribute('src'); }
      if (remoteSet(el.getAttribute('srcset'))) { refuse('html-srcset', el.getAttribute('srcset')); el.removeAttribute('srcset'); }
      if (isRemote(el.getAttribute('poster'))) { refuse('html-poster', el.getAttribute('poster')); el.removeAttribute('poster'); }
      if (/url\(/i.test(el.getAttribute('style') || '')) { refuse('html-style', el.getAttribute('style')); el.removeAttribute('style'); }
    }
    return html.get.call(t);
  };
  Object.defineProperty(Element.prototype, 'innerHTML', { ...html, set(v) {
    const clean = typeof v === 'string' && /<(img|source|video|audio|picture|input)\b|srcset|poster|url\(/i.test(v);
    html.set.call(this, clean ? cleanHtml(v) : v);
    if (clean) showPics(this);
  } });
  // the room's things as the page sees them: a remote picture, sound or model is a tile with its title (the room file keeps
  // its src unchanged: writes go through the store, never through this view)
  const REMOTE_KINDS = new Set(['image', 'model', 'voice']);
  const shown = (doc) => {
    if (!doc?.nodes?.some((n) => REMOTE_KINDS.has(n.x3d?.kind) && isRemote(n.x3d.src))) return doc;
    return { ...doc, nodes: doc.nodes.map((n) => {
      if (!REMOTE_KINDS.has(n.x3d?.kind) || !isRemote(n.x3d.src)) return n;
      refuse('room-' + n.x3d.kind, n.x3d.src);
      const title = n.x3d.title || decodeURIComponent(String(n.x3d.src).split(/[?#]/)[0].split('/').filter(Boolean).pop() || '');
      const { src, ...x3d } = n.x3d;
      return { ...n, text: n.text || title, x3d: { ...x3d, kind: 'text', title, remote: n.x3d.kind } };
    }) };
  };

  const HOST = 'com.megatabs.board';
  const MAX_TEXT = 30000;
  const MAX_READ = 200; // notes read with their text: the whole space's, the current room's first, then the newest
  const SEED_MODEL = [0, -16];
  const arc = (deg, r) => [Math.round(Math.sin((deg * Math.PI) / 180) * r * 100) / 100, Math.round(-Math.cos((deg * Math.PI) / 180) * r * 100) / 100];
  const SEED_NOTES = [arc(-17, 9.8), arc(21, 13.2), arc(-34, 17.5), arc(36, 12.4)]; // Look lane line 2: four depths, nearest 9.8, furthest 17.5, not two ranks
  const KEEP_IN = 31;

  // ---------------------------------------------------------------- the native host, one port for the page's life
  let port = null;
  let seq = 0;
  const wait = new Map();
  function host(type, args = {}) {
    if (!port) {
      port = chrome.runtime.connectNative(HOST);
      port.onMessage.addListener((m) => {
        const w = m && wait.get(m.id);
        if (!w) return; // a push (watch) or a late answer
        wait.delete(m.id);
        if (m.error) w.no(Object.assign(new Error(m.message || m.error), { code: m.error }));
        else w.ok(m);
      });
      port.onDisconnect.addListener(() => {
        const e = Object.assign(new Error(chrome.runtime.lastError?.message || 'host gone'), { code: 'offline' });
        for (const w of wait.values()) w.no(e);
        wait.clear();
        port = null;
      });
    }
    const id = ++seq;
    return new Promise((ok, no) => {
      wait.set(id, { ok, no });
      port.postMessage({ id, type, ...args });
      setTimeout(() => { if (wait.delete(id)) no(Object.assign(new Error('host did not answer'), { code: 'offline' })); }, 15000);
    });
  }
  const where = (space, folder) => ({ space, ...(folder ? { folder } : {}) });

  // ---------------------------------------------------------------- the room address
  const roomKey = (h = location.hash) => {
    const m = h.match(/room=([^&]*)/);
    return m ? m[1].split('/').filter(Boolean).map(decodeURIComponent).join('/') : '';
  };
  if (new URLSearchParams(location.search).get('door') !== 'mtdoor:') history.replaceState(null, '', '?door=mtdoor:' + location.hash);
  const ROOM = roomKey();
  const [SPACE, FOLDER] = ROOM.split('/');
  // A room in the same space is already loaded: the bubble follows the hash itself (one history entry per room, so Back walks
  // rooms). Another space is another tree: read it fresh.
  addEventListener('hashchange', () => { if (roomKey().split('/')[0] !== SPACE) location.reload(); });

  // ---------------------------------------------------------------- 1. the room tree
  // A note of his: any .md but MEGATAB.md, the mega tab's own settings file (urls + how it works), never a card in the room,
  // the drawer or the notes he brings (manager 15:11, MT-Ship; reversible: drop the second test). The file and the panel are untouched.
  const isMd = (f) => f.kind === 'md' && /\.md$/i.test(f.file) && !/(^|\/)MEGATAB\.md$/i.test(f.file);
  const newest = (a, b) => (b.mtime || 0) - (a.mtime || 0) || a.file.localeCompare(b.file);
  let LIST = null; // the host's list of the current space

  async function loadTree() {
    const names = (await host('spaces')).spaces.map((s) => s.name);
    if (SPACE && names.includes(SPACE)) LIST = await host('list', { space: SPACE });
    const texts = new Map();
    if (LIST) {
      const all = [...LIST.files.map((f) => ({ f, folder: null })), ...LIST.folders.flatMap((fo) => fo.files.map((f) => ({ f, folder: fo.folder })))].filter((x) => isMd(x.f));
      const mineFirst = (a, b) => ((b.folder === (FOLDER || null)) - (a.folder === (FOLDER || null))) || newest(a.f, b.f);
      await Promise.all(all.sort(mineFirst).slice(0, MAX_READ).map(async ({ f, folder }) => {
        try {
          const t = (await host('read', { ...where(SPACE, folder), file: f.file })).text;
          texts.set((folder ? folder + '/' : '') + f.file, t.length > MAX_TEXT ? t.slice(0, MAX_TEXT) : t);
        } catch { /* unreadable: listed with no text */ }
      }));
    }
    const spaces = names.map((name, si) => {
      const sp = { id: `s${si}`, name, tabs: [] };
      if (name !== SPACE || !LIST) return sp;
      const fileRows = (files, folder, ti) => files.filter(isMd).sort((a, b) => a.file.localeCompare(b.file)).map((f, i) => ({
        id: `s${si}t${ti}f${i}`, name: f.file, text: texts.get((folder ? folder + '/' : '') + f.file) ?? '', bytes: f.size || 0,
      }));
      for (const fo of LIST.folders) sp.tabs.push({ id: `s${si}t${sp.tabs.length}`, name: fo.folder, files: fileRows(fo.files, fo.folder, sp.tabs.length) });
      // A mega tab with no folder of its own yet is its own room, empty, as if its folder were there and empty: never its space's
      // room (MT-Ship4 T11, manager 19:3x). Nothing is made on disk; the Board makes the folder with his first note there.
      if (FOLDER && !LIST.folders.some((fo) => fo.folder === FOLDER)) sp.tabs.push({ id: `s${si}t${sp.tabs.length}`, name: FOLDER, files: [] });
      if (LIST.files.some(isMd)) sp.tabs.push({ id: `s${si}t${sp.tabs.length}`, name: 'Loose notes', files: fileRows(LIST.files, null, sp.tabs.length) }); // i18n-ok: the bubble's own key for a space's loose notes (src/rooms.tsx)
      return sp;
    });
    return { built: new Date().toISOString(), spaces };
  }

  // ---------------------------------------------------------------- 2. the door, answered in the page
  // Which room a door call is for: the room in the page's address now. bubblethings keys its door room by space ("Space/Bubble")
  // and keeps the first `from` it read, so after a room change inside a space its `from` is stale; the address never is.
  const roomNow = () => roomKey() || ROOM;
  // Writes go to the room whose doc the page holds (its last /doc), never to a room it has not read yet: a move or a line made
  // just after a room change lands where it was made (Opus audit 10:3x: seeded rooms share rev 1 and ids like "ink").
  let held = null;
  addEventListener('hashchange', () => dispatchEvent(new Event('megatabs:bubble-pull'))); // read the new room now, not in 1.5 s
  const plan2d = (at, w, h) => ({ x: Math.round(at[0] * 70 - w / 2), y: Math.round(at[1] * 70 - h / 2) });
  const clampAt = (a) => {
    if (!Array.isArray(a) || a.length !== 2 || !a.every(Number.isFinite)) throw Object.assign(new Error('at must be [x, z]'), { code: 'bad' });
    let [x, z] = a;
    const h = Math.hypot(x, z);
    if (h > KEEP_IN) { x *= KEEP_IN / h; z *= KEEP_IN / h; }
    return [Math.round(x * 100) / 100, Math.round(z * 100) / 100];
  };
  const splitRel = (rel) => {
    const p = rel.split('/');
    if (p.length < 2 || p.length > 3 || p.some((s) => !s || s === '..')) throw Object.assign(new Error('a note is Space/file or Space/folder/file'), { code: 'bad' });
    return { space: p[0], folder: p.length === 3 ? p[1] : undefined, file: p.at(-1) };
  };

  // his own day, as the panel and the Board show it (never the UTC one: MT-Check5 R6 #3, MT-Ship4 T12)
  const localDay = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  async function noteNode(rel, id, at) {
    const { space, folder, file } = splitRel(rel);
    if (!/\.md$/i.test(file)) throw Object.assign(new Error('only .md notes'), { code: 'bad' });
    const r = await host('read', { ...where(space, folder), file });
    const body = r.text.replace(/^---[\s\S]*?\n---\n/, '');
    const title = (body.match(/^#\s+(.+)$/m)?.[1] ?? file.replace(/\.md$/i, '')).trim().slice(0, 90);
    const day = rel.match(/(\d{4}-\d{2}-\d{2})/)?.[1] ?? localDay(r.mtime || Date.now());
    const sub = `${rel.split('/').slice(0, -1).join(' › ')} · ${day}`;
    const w = 320;
    const h = 220;
    return { id, type: 'file', file: rel, ...plan2d(at, w, h), width: w, height: h, x3d: { kind: 'file', at, title, sub, preview: body.replace(/^#\s+.+$/m, '').trim().slice(0, 400), ...(/^\s*\|.*\|\s*$\n\s*\|?\s*:?-{3,}/m.test(body) ? { body: body.slice(0, 20000) } : {}) } };   // MT-Narrow5 row 23: a note that holds a table carries its words, so the room can draw the miniature (TF-16)
  }

  // No helper this page can reach (set at start). A Store install never has one: its rooms start empty and live in this
  // browser, so nothing here asks the helper for files that are not there.
  let hostOff = false;

  // First read of a mega tab's room: its model (if its folder has one) straight ahead, and its newest notes, 5 things at most
  async function seed(k, from) {
    const [space, folder] = from.split('/');
    const nodes = [];
    if (!hostOff) await seedFiles(space, folder, nodes);
    nodes.push({ id: 'ink', type: 'text', text: '', x: 0, y: 0, width: 1, height: 1, x3d: { kind: 'sketch', strokes: [], space: 'world' } });
    nodes.forEach((n, i) => { n.x3d.ring = 'far'; n.x3d.slot = i; });
    const doc = { nodes, edges: [], 'x-aidoor': { v: 1, rev: 0, base: 0, room: BubbleStore.mode() === 'disk' ? from + '/Bubble' : k, seededFrom: 'megatabs:' + from } };
    await BubbleStore.put(from, doc, 0);
  }
  async function seedFiles(space, folder, nodes) {
    let models = [];
    try { models = (await host('models', where(space, folder))).models; } catch (e) { if (e.code !== 'bad-request' && e.code !== 'unknown-op' && e.code !== 'no-folder') throw e; } // an older host has no models op: notes only; a mega tab with no folder yet: nothing (T11)
    const m = models.filter((x) => /\.glb$/i.test(x.file)).sort((a, b) => b.size - a.size)[0];
    if (m) {
      const rel = [space, folder, m.file].filter(Boolean).join('/');
      nodes.push({ id: 'model-1', type: 'file', file: rel, ...plan2d(SEED_MODEL, 480, 480), width: 480, height: 480,
        x3d: { kind: 'model', at: SEED_MODEL, src: 'mtdoor:/model?path=' + encodeURIComponent(rel), title: m.file.replace(/\.glb$/i, '').replace(/[-_]+/g, ' ') } });
    }
    const list = space === SPACE && LIST ? LIST : await host('list', { space });
    const files = (folder ? list.folders.find((f) => f.folder === folder)?.files || [] : list.files).filter(isMd).sort(newest);
    const spots = SEED_NOTES; // no model: notes only, and the centre stays empty (manager 10:2x)
    for (const [j, f] of files.slice(0, spots.length).entries()) {
      nodes.push(await noteNode([space, folder, f.file].filter(Boolean).join('/'), `note-${j + 1}`, spots[j]));
    }
  }

  // MT-InRoom's POST /his, as aidoor/serve-door.ts hisRoute: his own notes (add, edit, remove into an archive, restore) and
  // a note's drawing flag. The archive is kept beside the room (BubbleStore.archive: the door's own archive file on disk,
  // "bubble-archive:<Space>/<Mega>" in the browser), never deleted.
  const SECRET = /(\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}|\bAKIA[0-9A-Z]{16}\b|\bgh[pousr]_[A-Za-z0-9]{20,}|\bxox[abprs]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,})/;
  const WHY_REMOVED = 'removed by him in the bubble';
  const bad = (message) => Object.assign(new Error(message), { code: 'bad' });
  async function his(from, doc, b, rev) {
    const op = String(b.op || '');
    const node = (id) => { const n = doc.nodes.find((x) => x.id === String(id)); if (!n) throw bad(`no node ${id}`); return n; };
    const mine = (id) => { const n = node(id); if (n.x3d?.by !== 'him' || n.x3d?.kind === 'sketch') throw bad(`${n.id} is not a thing he made`); return n; };
    const words = (t) => {
      const w = String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, 280);
      if (!w) throw bad('an empty note is not kept');
      if (SECRET.test(w)) throw bad('the note carries text shaped like a key or token; not kept');
      return w;
    };
    if (op === 'add') {
      const text = words(b.text);
      const at = clampAt(b.at);
      const id = 'his-' + crypto.randomUUID().slice(0, 8);
      doc.nodes.push({ id, type: 'text', text, ...plan2d(at, 260, 160), width: 260, height: 160, x3d: { kind: 'note', at, by: 'him', pinned: true } });
      return { id, rev: await BubbleStore.put(from, doc, rev) };
    }
    if (op === 'edit') {
      const n = mine(b.id);
      if (n.x3d.kind !== 'note') throw bad(`${n.id} is not a note he wrote`);
      n.text = words(b.text);
      return { id: n.id, rev: await BubbleStore.put(from, doc, rev) };
    }
    if (op === 'drawing') {
      const n = node(b.id);
      if (!['note', 'file'].includes(n.x3d?.kind)) throw bad(`${n.id} is not a note`);
      if (b.on) n.x3d.drawing = true;
      else delete n.x3d.drawing;
      return { id: n.id, drawing: !!b.on, rev: await BubbleStore.put(from, doc, rev) };
    }
    if (op === 'remove') {
      const n = mine(b.id);
      const edges = doc.edges.filter((e) => e.fromNode === n.id || e.toNode === n.id);
      doc.nodes = doc.nodes.filter((x) => x !== n);
      doc.edges = doc.edges.filter((e) => !edges.includes(e));
      const nr = await BubbleStore.put(from, doc, rev); // archived only once the save went through
      await BubbleStore.archiveAdd(from, { node: n, edges, why: WHY_REMOVED });
      return { removed: n.id, rev: nr };
    }
    if (op === 'restore') {
      const list = await BubbleStore.archive(from);
      const i = list.findLastIndex((e) => e.why === WHY_REMOVED && !e.restored && !doc.nodes.some((x) => x.id === e.node?.id));
      if (i < 0) throw bad('nothing he removed here to put back');
      const e = list[i];
      doc.nodes.push(e.node);
      const ids = new Set(doc.nodes.map((x) => x.id));
      doc.edges.push(...e.edges.filter((x) => ids.has(x.fromNode) && ids.has(x.toNode)));
      const nr = await BubbleStore.put(from, doc, rev);
      await BubbleStore.archiveMark(from, i);
      return { restored: e.node.id, rev: nr };
    }
    throw bad('op must be add, edit, remove, restore or drawing');
  }

  // The AI's things for the page's edge chip (aidoor/bubble.ts aiThings), from the last room the tick read
  let ticked = null;
  const aiThings = (doc) => (doc?.nodes || []).filter((n) => n.x3d?.at && n.x3d.kind !== 'sketch' && n.x3d.by === 'ai')
    .map((n) => ({ id: n.id, act: Number(n.x3d.act) || 0, at: n.x3d.at, kind: n.x3d.kind }));

  // His I key: the AI's last act goes (a thing with its lines, or one line), into the archive; his things are never touched.
  // The same rule as aidoor/bubble.ts bubbleUndo, so it reads the same from the page and from the door.
  // MT-Narrow5 rows 2 + 12: the page may name the thing (its make line's thing, else the focused one); a named thing must be the AI's or made,
  // and the answer carries its title, so the page says "<name> taken out · in the archive" (aidoor/bubble.ts bubbleUndo, the same rule)
  async function aiUndo(from, rev, id) {
    const doc = await BubbleStore.get(from);
    if (!doc) throw bad('no such room');
    if (doc['x-aidoor'].rev !== rev) throw Object.assign(new Error(`stale: room ${from} is at rev ${doc['x-aidoor'].rev}, you read rev ${rev}`), { code: 'stale' });
    const actOf = (x) => Number(x.x3d?.act) || 0;
    const named = id ? doc.nodes.find((n) => n.id === id) : undefined;
    if (id && !(named && (named.x3d?.by === 'ai' || named.x3d?.made))) throw bad(`${id} is not a thing the AI or a maker made`);
    const acts = [...doc.nodes.filter((n) => n.x3d?.by === 'ai').map(actOf), ...doc.edges.filter((e) => e.x3d?.by === 'ai').map(actOf)];
    if (!acts.length && !named) throw bad("nothing of the AI's to undo");
    const last = named ? actOf(named) : Math.max(...acts);
    const node = named || doc.nodes.find((n) => n.x3d?.by === 'ai' && actOf(n) === last) || null;
    const edges = doc.edges.filter((e) => (!named && e.x3d?.by === 'ai' && actOf(e) === last) || (node && (e.fromNode === node.id || e.toNode === node.id)));
    const his = edges.find((e) => e.x3d?.by === 'him');
    if (his) throw bad(`undo would remove his line ${his.id}; it stops here`);
    doc.nodes = doc.nodes.filter((n) => n !== node);
    doc.edges = doc.edges.filter((e) => !edges.includes(e));
    const nr = await BubbleStore.put(from, doc, rev);
    await BubbleStore.archiveAdd(from, { why: 'AI undo', node, edges });
    const title = node ? String(node.x3d?.title ?? node.text ?? node.file?.split('/').pop() ?? node.id).slice(0, 90) : undefined;
    return { undone: node?.id ?? edges.map((e) => e.id).join(','), act: last, rev: nr, ...(title ? { title } : {}) };
  }

  // One small quiet line at the foot of the page (the files-off line's place), one at a time
  function quietLine(key, ...subs) {
    let p = document.querySelector('p.files-off');
    if (!p) { p = document.createElement('p'); p.className = 'files-off'; document.body.append(p); }
    p.dataset.key = key;
    // i18n-keys: bubbleFilesOff bubbleRoomsInBrowser bubbleInkNearlyFull bubbleInkMoved
    p.textContent = chrome.i18n.getMessage(key, subs);
    return p;
  }
  // The ink budget: told once the room's ink passes 90 %, and again whenever old strokes moved to the archive
  let inkTold = false;
  function inkLine(share, moved) {
    if (moved) { quietLine('bubbleInkMoved', String(moved)); inkTold = true; return; }
    if (share >= 0.9 && !inkTold) { quietLine('bubbleInkNearlyFull'); inkTold = true; }
  }

  // ---------------------------------------------------------------- Make (MT-Narrow5 row 11; decide/MAKE-EXTENSION-OPTIONS-1916.md way C)
  // His asks go to the service worker (extension/make.js), which holds the Make helper's native port; the page makes no call itself. Off
  // unless this extension copy holds make.json { on: true } (only the test copy writes it): off, the door answers as it always did.
  let makePort = null;
  let makeSeq = 0;
  const makeWait = new Map();
  function make(args) {
    if (!makePort) {
      makePort = chrome.runtime.connect({ name: 'make' });
      makePort.onMessage.addListener((m) => { const w = makeWait.get(m?.id); if (w) { makeWait.delete(m.id); w(m); } });
      makePort.onDisconnect.addListener(() => { for (const w of makeWait.values()) w({ error: 'offline' }); makeWait.clear(); makePort = null; });
    }
    const id = ++makeSeq;
    return new Promise((ok) => {
      makeWait.set(id, ok);
      makePort.postMessage({ id, ...args });
      setTimeout(() => { if (makeWait.delete(id)) ok({ error: 'offline' }); }, 25000);
    });
  }
  const makeRoom = () => { const [space, folder] = roomNow().split('/'); return { space, ...(folder ? { folder } : {}) }; };
  async function makeDoor(op, args = {}) {
    const r = await make({ op, ...makeRoom(), ...args });
    if (r.error === 'off') return json({ error: 'no local servers from this page' }, 503); // as before the slice
    if (r.error === 'offline') return json({ error: 'the door did not answer' }, 503); // the page keeps his words and says so in one line
    if (r.error === 'paid-off') return json({ error: r.message }, 403);
    if (r.error) return json({ error: r.message || r.error }, 400);
    if (op !== 'asks') return json(r.ask);
    // a done ask names its thing's src: the same blob: the room got at /doc, so the page knows its picture has loaded
    const asks = await Promise.all((r.page.asks || []).map(async (x) => (MADE.test(String(x.src || '')) ? { ...x, src: await madeUrl(x.src).catch(() => x.src) } : x)));
    return json({ ...r.page, asks });
  }
  // A made thing's src is a path in the rooms folder (aidoor/make.ts srcOf): its bytes come from the Make helper (op made) and are shown
  // as a blob:, read once per src. Off, or the helper gone, the src is left as it is (the thing shows its quiet tile).
  const MADE = /^aidoor\/rooms\/(.+?)\.room\.files\/(.+)$/;
  const made = new Map();
  const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', glb: 'model/gltf-binary', bin: 'application/octet-stream', gltf: 'model/gltf+json' };
  // one made file's bytes from the helper (a path inside the room's files folder), in chunks
  async function madeBytes(name) {
    const parts = [];
    for (let offset = 0; ;) {
      const r = await make({ op: 'made', ...makeRoom(), name, offset });
      if (r.error) throw new Error(r.error);
      parts.push(Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0)));
      offset += r.length;
      if (r.done || !r.length) break;
    }
    return parts;
  }
  const typeOf = (name) => TYPES[name.split('.').pop().toLowerCase()] || 'application/octet-stream';
  async function madeUrl(src) {
    const m = String(src).match(MADE);
    if (!m) return null;
    if (!made.has(src)) made.set(src, (async () => {
      const name = m[2].split('/').map(decodeURIComponent).join('/');
      const parts = await madeBytes(name);
      if (!/\.gltf$/i.test(name)) return URL.createObjectURL(new Blob(parts, { type: typeOf(name) }));
      // a found model is several files: each buffer and image the .gltf names beside it comes through the helper as a blob: of its own
      const dir = name.includes('/') ? name.slice(0, name.lastIndexOf('/') + 1) : '';
      const g = JSON.parse(new TextDecoder().decode(await new Blob(parts).arrayBuffer()));
      for (const list of [g.buffers || [], g.images || []]) for (const x of list) {
        if (!x.uri || /^data:/i.test(x.uri)) continue;
        if (/^[a-z][a-z0-9+.-]*:|^\/|(^|\/)\.\.(\/|$)/i.test(x.uri)) throw new Error('a model part left its folder');
        const part = dir + decodeURIComponent(x.uri);
        x.uri = URL.createObjectURL(new Blob(await madeBytes(part), { type: typeOf(part) }));
      }
      return URL.createObjectURL(new Blob([JSON.stringify(g)], { type: 'model/gltf+json' }));
    })().catch((e) => { made.delete(src); throw e; }));
    return made.get(src);
  }
  async function withMade(doc) {
    if (!doc?.nodes?.some((n) => MADE.test(String(n.x3d?.src || '')))) return doc;
    const nodes = await Promise.all(doc.nodes.map(async (n) => {
      if (!MADE.test(String(n.x3d?.src || ''))) return n;
      try { return { ...n, x3d: { ...n.x3d, src: await madeUrl(n.x3d.src) } }; } catch { return n; }
    }));
    return { ...doc, nodes };
  }

  const json = (v, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  const seeding = new Map();

  async function door(url, init) {
    const u = new URL(url);
    const method = (init?.method || 'GET').toUpperCase();
    try {
      if (method === 'GET' && u.pathname === '/doc') {
        const k = u.searchParams.get('room') || '';
        const from = roomNow();
        held = from;
        if (!(await BubbleStore.get(from))) {
          if (!seeding.has(from)) seeding.set(from, seed(k, from).catch((e) => { if (e.code !== 'stale') throw e; }).finally(() => seeding.delete(from)));
          await seeding.get(from);
        }
        return json(shown(await withMade(await BubbleStore.get(from))));
      }
      if (method === 'GET' && u.pathname === '/model') {
        const { space, folder, file } = splitRel(u.searchParams.get('path') || '');
        const parts = [];
        let offset = 0;
        for (;;) {
          const r = await host('model', { ...where(space, folder), file, offset });
          parts.push(Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0)));
          offset += r.length;
          if (r.done || !r.length) break;
        }
        return new Response(new Blob(parts, { type: 'model/gltf-binary' }), { status: 200 });
      }
      // MT-AIBubble's tick, about four times a second: the rev, an AI glide ask for this page, and the AI's things (for the
      // edge chip). On disk the AI door writes the same file (MT-Bridge); a room kept in the browser has no AI (rev only).
      if (method === 'GET' && u.pathname === '/tick') {
        const from = roomNow();
        const t = await BubbleStore.tick(from, u.searchParams.get('pid') || '');
        if (t.rev === null || t.rev === 0) return json({ rev: t.rev, ask: null, ai: [] });
        if (!ticked || ticked.from !== from || ticked.rev !== t.rev) ticked = { from, rev: t.rev, doc: await BubbleStore.get(from) };
        return json({ rev: t.rev, ask: t.ask, ai: aiThings(ticked.doc), gather: t.gather ?? null });
      }
      if (method === 'GET' && u.pathname === '/asks') return makeDoor('asks');
      if (method !== 'POST') return json({ error: 'not found' }, 404);
      const b = JSON.parse(init.body || '{}');
      if (u.pathname === '/ask') return makeDoor('ask', { words: String(b.words ?? '') });
      if (u.pathname === '/ask-drop') return makeDoor('drop', { ask: String(b.id ?? '') });
      if (u.pathname === '/ask-yes') return makeDoor('yes', { ask: String(b.id ?? ''), token: typeof b.token === 'string' ? b.token : undefined }); // refused by a helper with no paid rung; the price token is the page's own
      // His pose (where he looks, what he is in, whether he is busy) and a glide's answer go to the door's side files
      if (u.pathname === '/pose') return json(await BubbleStore.live(roomNow(), { pid: b.pid, pose: b.pose, focus: b.focus, busy: b.busy, input: b.input, hidden: b.hidden }));
      if (u.pathname === '/ask-done') return json(await BubbleStore.askDone(roomNow(), { id: b.id, pid: b.pid, status: b.status, why: b.why }));
      const from = held || roomNow();
      if (u.pathname === '/ai-undo') return json(await aiUndo(from, Number(b.rev), b.id ? String(b.id) : undefined));
      const doc = await BubbleStore.get(from);
      if (!doc) return json({ error: 'no such room' }, 400);
      const rev = Number(b.rev);
      if (u.pathname === '/move') {
        const n = doc.nodes.find((x) => x.id === String(b.id));
        if (!n) return json({ error: `no node ${b.id}` }, 400);
        if (n.x3d?.kind === 'sketch') return json({ error: 'the ink layer does not move' }, 400);
        const at = clampAt(b.at);
        n.x3d = { ...(n.x3d || {}), at, by: 'him', pinned: true };
        Object.assign(n, plan2d(at, n.width, n.height));
        return json({ id: n.id, at, rev: await BubbleStore.put(from, doc, rev) });
      }
      if (u.pathname === '/strokes') {
        const n = doc.nodes.find((x) => x.id === String(b.id));
        if (!n || n.x3d?.kind !== 'sketch') return json({ error: `${b.id} is not a sketch` }, 400);
        if (!Array.isArray(b.strokes)) return json({ error: 'strokes must be a list' }, 400);
        let strokes = b.strokes.map((s) => (Array.isArray(s) ? s.map((v) => Math.round(v * 1000) / 1000) : s));
        // The room's ink has a budget (one native message): past it the oldest strokes go to the room's archive, never
        // dropped; near it he is told in one small line (manager 10:4x)
        const out = [];
        while (strokes.length > 1 && BubbleStore.inkOf(strokes) > BubbleStore.STROKE_BUDGET) out.push(strokes.shift());
        n.x3d.strokes = strokes;
        n.x3d.by = 'him';
        const nr = await BubbleStore.put(from, doc, rev);
        if (out.length) await BubbleStore.archiveAdd(from, { why: 'ink budget: oldest strokes', node: null, edges: [], strokes: out, of: n.id });
        inkLine(BubbleStore.inkOf(strokes) / BubbleStore.STROKE_BUDGET, out.length);
        return json({ id: n.id, rev: nr, ...(out.length ? { archived: out.length } : {}) });
      }
      if (u.pathname === '/bring') {
        const rel = String(b.path || '').replace(/^~?\/?Spaces\//, '');
        const had = doc.nodes.find((x) => x.file === rel);
        if (had) return json({ id: had.id, already: true, rev: doc['x-aidoor'].rev });
        const id = 'note-' + crypto.randomUUID().slice(0, 8);
        const n = await noteNode(rel, id, clampAt(b.at));
        const used = new Set(doc.nodes.filter((x) => x.x3d?.ring === 'far').map((x) => x.x3d.slot));
        let s = 0;
        while (used.has(s)) s++;
        Object.assign(n.x3d, { ring: 'far', slot: s, by: 'him', pinned: true });
        doc.nodes.push(n);
        return json({ id, rev: await BubbleStore.put(from, doc, rev) });
      }
      if (u.pathname === '/his') return json(await his(from, doc, b, rev));
      return json({ error: 'not found' }, 404);
    } catch (e) {
      if (e.code === 'stale' || e.code === 'busy') return json({ error: e.message, stale: true }, 409); // bubblethings re-reads and retries on 409
      if (e.code === 'offline') return json({ error: e.message }, 503);
      return json({ error: String(e.message || e) }, 400);
    }
  }

  const realFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
    if (url.startsWith('mtdoor:')) return door(url, init || (input instanceof Request ? { method: input.method } : undefined));
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(url)) return Promise.resolve(json({ error: 'no local servers from this page' }, 503));
    if (isRemote(url)) { refuse('fetch', url); return Promise.reject(new TypeError('this page loads nothing from the network')); }
    return realFetch(input, init);
  };

  // The panel's Back in room mode: chrome.tabs.goBack skips the room entries (Chrome treats entries made without a user
  // gesture as skippable: "Cannot find a next page in history"), so the panel asks this page and it steps back itself (probe P-a)
  chrome.runtime.onMessage.addListener((m, _sender, reply) => {
    if (m?.type !== 'bubble-back') return false;
    history.back();
    reply({ ok: true });
    return false;
  });

  // ---------------------------------------------------------------- 3. start
  document.title = ROOM.split('/').at(-1) || chrome.i18n.getMessage('extName');
  // MT-Ship5 (manager 20:55): making things (M, MT-Make) has no extension side in this build, so he never meets an ask that
  // waits. This listener is added before the bundle's (same window, capture phase), takes M first and shows one plain line
  // that goes after 3 s; the bundle's ask line never opens and nothing is asked. The Make word is hidden in bubble.html.
  // MT-Narrow5 row 11: a copy whose make.json says on (only the test copy writes it) lets M through to the bundle and shows the word.
  let noMakeTimer = 0;
  let makeOn = false;
  addEventListener('keydown', (e) => {
    if (makeOn || e.key.toLowerCase() !== 'm' || e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (document.querySelector('.reader')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat) return;
    let line = document.querySelector('.no-make');
    if (!line) { line = document.createElement('p'); line.className = 'no-make'; line.setAttribute('role', 'status'); document.body.append(line); }
    line.textContent = 'Making things is not in this build yet';
    clearTimeout(noMakeTimer);
    noMakeTimer = setTimeout(() => line.remove(), 3000);
  }, true);

  globalThis.__MT_ROOM = ROOM;
  (async () => {
    // Make on or off, read before the bundle runs (its M handler and Make word follow it); this extension's own file, never the network
    makeOn = await fetch(chrome.runtime.getURL('make.json'), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => j?.on === true).catch(() => false);
    if (makeOn) document.documentElement.classList.add('make-on');
    try {
      globalThis.__MT_SPACES = await loadTree();
      // Where the room lives: on disk beside the AI door when the host has the room ops, else in this browser (said once)
      if ((await BubbleStore.attach(host)) !== 'disk') quietLine('bubbleRoomsInBrowser');
    } catch (e) {
      // The room still works, kept in this browser. No helper installed (every Store install: Chrome says "not found")
      // is the normal first state, so it says nothing here (Settings names the optional helper). A helper that is
      // installed but failed is his to know about: one quiet line in the corner.
      hostOff = true;
      const none = /not found/i.test(e.message || '');
      globalThis.__MT_SPACES = { spaces: SPACE ? [{ id: 's0', name: SPACE, tabs: FOLDER ? [{ id: 's0t0', name: FOLDER, files: [] }] : [] }] : [] };
      if (!none) {
        console.warn('[bubble] the native host could not be read:', e.message);
        quietLine('bubbleFilesOff');
      }
    }
    document.documentElement.dataset.rooms = BubbleStore.mode(); // for tests and the panel: 'disk' or 'browser'
    const s = document.createElement('script');
    s.src = 'bubble/app.js';
    document.body.append(s);
  })();
})();
