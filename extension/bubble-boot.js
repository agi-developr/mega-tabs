'use strict';
// The bubble page: the 3D room of one mega tab, as a page of this extension, with no server.
// Address: bubble.html?door=mtdoor:#room=<Space>/<Mega tab>   (the panel's compass opens it; a hash change is a room change)
// 1. Before the bubble's code runs, this reads the room tree of the current space from the Board's native host (ops
//    spaces, list, read, models, model; nothing is written to ~/Spaces) and hands it over as globalThis.__MT_SPACES.
// 2. The bubble talks to its "door" with fetch (src/bubblethings.tsx, ?door=). Here every mtdoor: URL is answered in the
//    page: the room doc from BubbleStore (bubble-store.js), first read seeded from the mega tab's own files (its model if
//    it has one, else notes only; at most 5 things), moves, brought notes and strokes saved with the door's rev rule,
//    and the model's bytes read from the host.
// 3. Then it loads bubble/app.js (built by room-src/redesign/clouds3d/build-ext.ts).

(() => {
  // ---------------------------------------------------------------- 0. nothing is loaded from the network
  // The room page loads only this extension's own files and what comes through the helper (mtdoor:). A picture, sound or
  // model whose src is anywhere else is never requested: the room shows it as a quiet tile with its title (shown, at the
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
  // HTML put into the page: a remote image becomes its alt text, a remote media src, srcset, poster or style url is dropped.
  // A note's own picture ("pic.png", "img/a.png": a relative path that stays inside the note's folder) is never asked of
  // the extension: its src is held back and its bytes come from the helper (op `picture`, read-only), shown as a blob:
  // An absolute path, a "..", or anything but a picture shows its alt text and is never requested.
  // The template is inert (nothing in it loads); only what is left goes into the page.
  const html = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
  const asAlt = (el) => {
    const alt = el.getAttribute('alt') || '';
    if (!alt) { el.remove(); return; }
    const sp = document.createElement('span'); sp.className = 'mt-blocked'; sp.textContent = alt; el.replaceWith(sp);
    // two refused pictures side by side keep their alt texts apart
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
  const REMOTE_KINDS = new Set(['image', 'model', 'voice', 'video']);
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
  const PILE_MAX_BYTES = 200000; // a pile skips a file past this many bytes, as the door does (aidoor/bubble.ts NOTE_MAX_BYTES)
  const SEED_MODEL = [0, -16];
  const arc = (deg, r) => [Math.round(Math.sin((deg * Math.PI) / 180) * r * 100) / 100, Math.round(-Math.cos((deg * Math.PI) / 180) * r * 100) / 100];
  const SEED_NOTES = [arc(-17, 9.8), arc(21, 13.2), arc(-34, 17.5), arc(36, 12.4)]; // four depths, nearest 9.8, furthest 17.5, not two ranks
  const KEEP_IN = 31;

  // ---------------------------------------------------------------- the native host, one port for the page's life
  let port = null;
  let seq = 0;
  const wait = new Map();
  function host(type, args = {}) {
    // no permission for the helper (the Store build until it is asked for): answered like a helper that is not installed
    if (!port && typeof chrome.runtime.connectNative !== 'function') return Promise.reject(Object.assign(new Error('Specified native messaging host not found.'), { code: 'offline' }));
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
  // A note of the user's: any .md but MEGATAB.md, the mega tab's own settings file (urls + how it works), never a card in the room,
  // the drawer or the notes the user brings. The file and the panel are untouched.
  const isMd = (f) => f.kind === 'md' && /\.md$/i.test(f.file) && !/(^|\/)MEGATAB\.md$/i.test(f.file);
  const newest = (a, b) => (b.mtime || 0) - (a.mtime || 0) || a.file.localeCompare(b.file);
  let LIST = null; // the host's list of the current space

  // the AI mega tab (~/Spaces/AI/MEGATAB.md) stands first among the spaces and its room lists what the helper computes for it
  // (open asks, task results, documents shown), when this copy holds ai-tab.json { "on": true }. OFF otherwise: the tree is exactly as before.
  const aiOn = fetch(chrome.runtime.getURL('ai-tab.json'), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => j?.on === true).catch(() => false);
  // The form picker: the table flags of this copy (vol-table.json, big-table.json, the files
  // aidoor/table.ts reads) and the rooms the picker runs in when first seeded. form-picker.json { "rooms": [...] } widens the list;
  // without it, no room. Every other room seeds exactly as before.
  const flagFile = (f) => fetch(chrome.runtime.getURL(f), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const FORMS = globalThis.MTFormPick; // form-pick.js, loaded before this file
  const FORM_ROOMS_DEFAULT = []; // the allowlist lives in the gitignored form-picker.json, never in shipped code
  const tableFlags = Promise.all([flagFile('vol-table.json'), flagFile('big-table.json'), flagFile('form-picker.json')]).then(([v, b, p]) => ({
    vol: v?.on === true, big: b?.on === true,
    rooms: Array.isArray(p?.rooms) && p.rooms.every((x) => typeof x === 'string') ? p.rooms : FORM_ROOMS_DEFAULT,
  }));
  async function aiFiles() {
    const t = await host('aitab', { create: true }).catch(() => null);
    if (!t?.exists) return null;
    const kindOf = { ask: 'ask', task: 'task', doc: 'document' };
    return t.rows.map((r, i) => {
      const where = [r.space, r.mega].filter(Boolean).join(' / ');
      const text = `# ${r.title}\n\n${kindOf[r.kind] || r.kind} · ${where || 'no mega tab'} · ${new Date(r.at).toLocaleString()}\n\n${r.text || ''}\n`; // i18n-ok: data from the door, the room's own card text
      return { id: `ai${i}`, name: `${r.title}`, text, bytes: text.length, room: r.room };
    });
  }
  async function loadTree() {
    const on = await aiOn;
    if (on) await host('aitab', { create: true }).catch(() => null); // the helper makes ~/Spaces/AI/MEGATAB.md once; nothing is made with the flag off
    let names = (await host('spaces')).spaces.map((s) => s.name);
    if (!on) names = names.filter((n) => n !== 'AI'); // the AI space is a folder only the AI tab uses: off, it is not a space of the room
    const ai = on && names.includes('AI');
    if (ai) names = ['AI', ...names.filter((n) => n !== 'AI')];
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
      // room. Nothing is made on disk; the Board makes the folder with the user's first note there.
      if (FOLDER && !LIST.folders.some((fo) => fo.folder === FOLDER)) sp.tabs.push({ id: `s${si}t${sp.tabs.length}`, name: FOLDER, files: [] });
      if (LIST.files.some(isMd)) sp.tabs.push({ id: `s${si}t${sp.tabs.length}`, name: 'Loose notes', files: fileRows(LIST.files, null, sp.tabs.length) }); // i18n-ok: the bubble's own key for a space's loose notes (src/rooms.tsx)
      return sp;
    });
    if (ai && SPACE === 'AI') {
      const rows = (await aiFiles()) || [];
      const sp = spaces.find((x) => x.name === 'AI');
      if (sp && rows.length) sp.tabs.push({ id: `s0t${sp.tabs.length}`, name: 'Loose notes', files: rows }); // i18n-ok: the bubble's own key for a space's loose notes: the rows stand in the AI space's own room
    }
    return { built: new Date().toISOString(), spaces };
  }

  // ---------------------------------------------------------------- 2b. the Pro gate (pro-gate.js; OFF unless pro-gate.json says on)
  // The first BILLING_CONFIG.freeRooms rooms this copy opens are free (storage.local proRooms keeps their keys); opening a room
  // past them shows a full-window card instead, until Billing says Pro. With the gate off none of this reads, writes or asks.
  let gateOn = false;
  let gatePreview = false; // pro-gate.json { on, preview }: the card shows past the free rooms whatever the plan (test copies, a look)
  const opened = new Set(); // rooms this page has already let through
  let cardEl = null;
  let cardWatch = 0;
  const ask = (msg) => chrome.runtime.sendMessage(msg).then((r) => { if (!r?.ok) throw new Error(r?.error || 'no answer'); return r.result; });
  async function allowed(key) {
    if (!gateOn || !key || opened.has(key)) return true;
    // Billing's own rule: an owner or unset copy has every feature on, so it is never gated (preview shows the card anyway).
    // Billing not answering (the service worker restarting) lets the room through, records nothing and is not remembered.
    let paid = false;
    if (!gatePreview) {
      const st = await ask({ type: 'billingState' }).catch(() => null);
      if (!st) return true;
      if (st.open === true) { opened.add(key); return true; } // once per page, so door ticks do not ask again
      paid = st.paid === true;
    }
    const free = BILLING_CONFIG.freeRooms;
    const { proRooms } = await chrome.storage.local.get('proRooms');
    const d = ProGate.decide({ on: true, free, rooms: proRooms, key, paid });
    if (d.record) await chrome.storage.local.set({ proRooms: d.rooms });
    if (!d.lock) opened.add(key);
    return !d.lock;
  }
  function hideCard() {
    clearInterval(cardWatch);
    cardWatch = 0;
    cardEl?.remove();
    cardEl = null;
    const root = document.getElementById('root');
    if (root) root.inert = false;
  }
  // The card: what Pro gives, its price, an upgrade button (Billing's own payment page), a way back. onPaid runs once the
  // provider says Pro (the page asks again every 3 s while the card is up, as Settings does).
  function showCard(key, onPaid) {
    hideCard();
    const t = (k, ...subs) => chrome.i18n.getMessage(k, subs);
    const make = (tag, cls, text) => { const e = document.createElement(tag); e.className = cls; if (text) e.textContent = text; return e; };
    cardEl = make('div', 'pro-card');
    cardEl.setAttribute('role', 'dialog');
    cardEl.setAttribute('aria-modal', 'true');
    cardEl.setAttribute('aria-labelledby', 'pro-card-title');
    const sheet = make('div', 'pro-sheet');
    const title = make('h1', 'pro-title', t('proGateTitle', String(BILLING_CONFIG.freeRooms)));
    title.id = 'pro-card-title';
    const up = make('button', 'pro-up', t('proGateUpgrade'));
    up.type = 'button';
    up.id = 'pro-upgrade';
    const back = make('button', 'pro-back', t('proGateBack'));
    back.type = 'button';
    back.id = 'pro-back';
    const note = make('p', 'pro-note');
    note.id = 'pro-note';
    note.setAttribute('role', 'status');
    const row = make('div', 'pro-row');
    row.append(up, back);
    sheet.append(title, make('p', 'pro-body', t('proGateBody')), make('p', 'pro-price', t('proGatePrice', BILLING_CONFIG.proPrice)), row, note);
    cardEl.append(sheet);
    document.body.append(cardEl);
    document.getElementById('root').inert = true;
    up.addEventListener('click', () => {
      note.textContent = '';
      ask({ type: 'billingOpen', page: 'pay' }).then(() => {
        clearInterval(cardWatch);
        cardWatch = setInterval(async () => {
          const paid = !gatePreview && (await ask({ type: 'billingState', fresh: true }).then((s) => s.paid === true, () => false));
          if (paid && (await allowed(key))) { hideCard(); onPaid?.(); }
        }, 3000);
      }).catch(() => { note.textContent = t('proGateSoon'); }); // billing is not set up in this copy: nothing opens
    });
    back.addEventListener('click', () => { if (history.length > 1) history.back(); else window.close(); });
    up.focus();
  }
  // A room change inside the page (the bundle follows the hash itself): the card goes up over the room, or comes down.
  addEventListener('hashchange', async () => {
    if (!gateOn) return;
    const key = roomKey() || ROOM;
    const ok = await allowed(key);
    if ((roomKey() || ROOM) !== key) return; // moved on again while this was asked
    if (ok) { hideCard(); boot(); } else showCard(key, boot);
  });

  // ---------------------------------------------------------------- 2. the door, answered in the page
  // Which room a door call is for: the room in the page's address now. bubblethings keys its door room by space ("Space/Bubble")
  // and keeps the first `from` it read, so after a room change inside a space its `from` is stale; the address never is.
  const roomNow = () => roomKey() || ROOM;
  // Writes go to the room whose doc the page holds (its last /doc), never to a room it has not read yet: a move or a line made
  // just after a room change lands where it was made.
  let held = null;
  addEventListener('hashchange', () => dispatchEvent(new Event('megatabs:bubble-pull'))); // read the new room now, not in 1.5 s
  const plan2d = (at, w, h) => ({ x: Math.round(at[0] * 70 - w / 2), y: Math.round(at[1] * 70 - h / 2) });
  // from: where the thing the user moves stands now; the same rule as the page's (aidoor/bubblegeom.ts keepWithin): never pulled in from further out
  const clampAt = (a, from) => {
    if (!Array.isArray(a) || a.length !== 2 || !a.every(Number.isFinite)) throw Object.assign(new Error('at must be [x, z]'), { code: 'bad' });
    let [x, z] = a;
    const h = Math.hypot(x, z), far = Math.max(KEEP_IN, from ? Math.hypot(from[0], from[1]) : 0);
    if (h > far) { x = (x * far) / h; z = (z * far) / h; }
    return [Math.round(x * 100) / 100, Math.round(z * 100) / 100];
  };
  const splitRel = (rel) => {
    const p = rel.split('/');
    if (p.length < 2 || p.length > 3 || p.some((s) => !s || s === '..')) throw Object.assign(new Error('a note is Space/file or Space/folder/file'), { code: 'bad' });
    return { space: p[0], folder: p.length === 3 ? p[1] : undefined, file: p.at(-1) };
  };

  // the user's own day, as the panel and the Board show it (never the UTC one)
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
    return { id, type: 'file', file: rel, ...plan2d(at, w, h), width: w, height: h, x3d: { kind: 'file', at, title, sub, preview: body.replace(/^#\s+.+$/m, '').trim().slice(0, 400), ...(/^\s*\|.*\|\s*$\n\s*\|?\s*:?-{3,}/m.test(body) ? { body: body.slice(0, 20000) } : {}) } };   // a note that holds a table carries its words, so the room can draw the miniature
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
  // A thing a folder asks for by one line of its own MEGATAB.md front matter, `model: muon`: the muon sensor with two sliders (src/models.ts kind "muon", live: true; the
  // sliders themselves need the models switch, models.json {"on":true}; without it the thing is the still drawing). It stands to the right of the 3D site, both in view from the start
  // seat. Exactly this spec, so no number comes from the folder: the same object buildModelSpec({ kind: "muon", live: true }) builds (test/muon-seed.test.js and
  // forms-specs/muonseed.test.ts hold the two equal). A folder with no such line, or with another word there, seeds exactly as before.
  const SEED_MODEL_THINGS = {
    muon: { at: [5.22, -10.25], spec: { id: 'model-muon', kind: 'model', model: 'muon', p: { depth_m: 500, target_size_m: 20 }, from: 'built-in calculator', live: true, title: 'Muon sensor and a hollow' } },
  };
  async function seedModelThing(space, folder, list) {
    const mine = folder ? list.folders.find((f) => f.folder === folder)?.files || [] : list.files;
    const mt = mine.find((f) => f.file === 'MEGATAB.md');
    if (!mt) return null;
    let text = '';
    try { text = (await host('read', { ...where(space, folder), file: mt.file })).text || ''; } catch { return null; }
    const front = text.replace(/\r\n?/g, '\n').match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/)?.[1] ?? '';
    const kind = front.match(/^model[ \t]*:[ \t]*([A-Za-z0-9_-]+)[ \t]*$/m)?.[1];
    const t = kind && Object.prototype.hasOwnProperty.call(SEED_MODEL_THINGS, kind) ? SEED_MODEL_THINGS[kind] : null;
    if (!t) return null;
    return { id: t.spec.id, type: 'text', text: t.spec.title, ...plan2d(t.at, 600, 520), width: 600, height: 520, x3d: { kind: 'drawing', at: t.at, title: t.spec.title, spec: t.spec } };
  }
  async function seedFiles(space, folder, nodes) {
    let models = [];
    try { models = (await host('models', where(space, folder))).models; } catch (e) { if (e.code !== 'bad-request' && e.code !== 'unknown-op' && e.code !== 'no-folder') throw e; } // an older host has no models op: notes only; a mega tab with no folder yet: nothing
    const m = models.filter((x) => /\.glb$/i.test(x.file)).sort((a, b) => b.size - a.size)[0];
    if (m) {
      const rel = [space, folder, m.file].filter(Boolean).join('/');
      nodes.push({ id: 'model-1', type: 'file', file: rel, ...plan2d(SEED_MODEL, 480, 480), width: 480, height: 480,
        x3d: { kind: 'model', at: SEED_MODEL, src: 'mtdoor:/model?path=' + encodeURIComponent(rel), title: m.file.replace(/\.glb$/i, '').replace(/[-_]+/g, ' ') } });
    }
    const list = space === SPACE && LIST ? LIST : await host('list', { space });
    const files = (folder ? list.folders.find((f) => f.folder === folder)?.files || [] : list.files).filter(isMd).sort(newest);
    const thing = await seedModelThing(space, folder, list);
    if (thing) nodes.push(thing);
    const spots = SEED_NOTES; // no model: notes only, and the centre stays empty
    const flags = await tableFlags;
    const picking = flags.rooms.includes([space, folder].filter(Boolean).join('/'));
    if (!picking) {
      for (const [j, f] of files.slice(0, spots.length).entries()) nodes.push(await noteNode([space, folder, f.file].filter(Boolean).join('/'), `note-${j + 1}`, spots[j]));
      return;
    }
    // A picking room: the files the picker turns into a table are placed first (newest first among them), the newest notes fill the rest,
    // the room cap (spots) unchanged. The probe reads at most PICK_PROBE_MAX of the newest md files.
    const PICK_PROBE_MAX = 60, tables = [], notes = [];
    for (const f of files.slice(0, PICK_PROBE_MAX)) {
      const n = await noteNode([space, folder, f.file].filter(Boolean).join('/'), 'probe', spots[0]);
      const p = formOf(n, flags);
      (p.x3d.kind === 'table' ? tables : notes).push(p);
      if (tables.length >= spots.length) break;
    }
    for (const [j, n] of [...tables, ...notes].slice(0, spots.length).entries()) {
      n.id = `note-${j + 1}`; n.x3d.at = spots[j]; Object.assign(n, plan2d(spots[j], n.width, n.height));
      if (n.x3d.table?.inline) { n.x3d.table.inline.id = n.id; n.x3d.table.id = n.id; n.x3d.table.file = `${n.id}.table.json`; }
      nodes.push(n);
    }
  }
  // The form a seeded note takes (form-pick.js): an md whose table is the note becomes one table thing, its cells kept inside the room doc
  // (x3d.table.inline) in the shape the AI door's check asks of a table (aidoor/room.ts:77: id, file, dims, size, title); its md stays one
  // click away (file + body: the second click reads it). Any other note stays the note it was.
  function formOf(n, flags) {
    if (!n.x3d.body) return n; // noteNode carries the words only when the note holds a table
    const p = FORMS.pickForm({ file: n.file, text: n.x3d.body }, flags);
    if (p?.form !== 'volume' && p?.form !== 'sheet') return n;
    const t = FORMS.tableOf(p.rows, p.form, { id: n.id, title: n.x3d.title });
    return { ...n, x3d: { ...n.x3d, kind: 'table', table: { id: t.id, file: `${t.id}.table.json`, dims: t.dims, size: FORMS.sizeOf(t), title: t.title, from: n.file, inline: t } } };
  }
  // GET /table for a table the seed made: the answer tableForPage gives (aidoor/table.ts), from the room doc; null when this room holds no such table
  function inlineTable(doc, id, have) {
    const t = (doc?.nodes ?? []).find((x) => x.x3d?.kind === 'table' && x.x3d.table?.id === id && x.x3d.table.inline)?.x3d.table.inline;
    if (!t) return null;
    if (have.rev !== null && Number(have.rev) === t.rev) return { same: true, rev: t.rev };
    return { table: t, view: null };
  }

  // POST /his, as aidoor/serve-door.ts hisRoute: the user's own notes (add, edit, remove into an archive, restore) and
  // a note's drawing flag. The archive is kept beside the room (BubbleStore.archive: the door's own archive file on disk,
  // "bubble-archive:<Space>/<Mega>" in the browser), never deleted.
  const SECRET = /(\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}|\bAKIA[0-9A-Z]{16}\b|\bgh[pousr]_[A-Za-z0-9]{20,}|\bxox[abprs]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,})/;
  const WHY_REMOVED = 'removed by him in the bubble';
  // What U can put back: the user removed it, it is not put back, and it is not in the room. Restore and "Removed (N)" use this one test
  const goneFrom = (doc) => (e) => e.why === WHY_REMOVED && !e.restored && e.node && !doc.nodes.some((x) => x.id === e.node.id);
  // how many things U can still put back, over the current archive and the ones kept aside; one thing kept twice counts once
  async function removedCount(from, doc) {
    const page = await BubbleStore.archivePage(from), lists = [page.list];
    for (let k = 0; k < page.asides; k++) lists.push((await BubbleStore.archivePage(from, k)).list);
    return new Set(lists.flat().filter(goneFrom(doc)).map((e) => e.node.id)).size;
  }
  const bad = (message) => Object.assign(new Error(message), { code: 'bad' });
  async function his(from, doc, b, rev) {
    const op = String(b.op || '');
    const node = (id) => { const n = doc.nodes.find((x) => x.id === String(id)); if (!n) throw bad(`no node ${id}`); return n; };
    const mine = (id) => { const n = node(id); if (n.x3d?.by !== 'him' || n.x3d?.kind === 'sketch') throw bad(`${n.id} is not a thing the user made`); return n; };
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
      if (n.x3d.kind !== 'note') throw bad(`${n.id} is not a note the user wrote`);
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
      const n = node(b.id);   // any placed thing is removed the same way (archive first), whoever placed it (a node with no by is one too); only the ink layer is refused
      if (n.x3d?.kind === 'sketch') throw bad(`${n.id} is the ink layer, not a thing to remove`);
      const edges = doc.edges.filter((e) => e.fromNode === n.id || e.toNode === n.id);
      // the copy U puts back is kept FIRST; if the helper refuses it (too big for its archive), nothing is taken out.
      // A save that then fails (stale) leaves an archive entry for a thing still in the room, which restore skips (it restores only what is gone).
      // a remove retried after a stale save finds its copy already kept (same thing, not put back) and keeps no second one
      const same = JSON.stringify(n);
      let kept = false;
      try { kept = (await BubbleStore.archive(from)).some((e) => e.why === WHY_REMOVED && !e.restored && JSON.stringify(e.node) === same); } catch { /* unread: keep a copy */ }
      if (!kept) {
        try { await BubbleStore.archiveAdd(from, { node: n, edges, why: WHY_REMOVED }); }
        catch (e) { throw bad(`not taken out: a copy to put back could not be kept (${e.message || e})`); }
      }
      doc.nodes = doc.nodes.filter((x) => x !== n);
      doc.edges = doc.edges.filter((e) => !edges.includes(e));
      return { removed: n.id, rev: await BubbleStore.put(from, doc, rev) };
    }
    if (op === 'restore') {
      // the current archive first, then the ones kept aside when it filled, newest first
      const gone = goneFrom(doc);
      let page = await BubbleStore.archivePage(from), i = page.list.findLastIndex(gone);
      for (let k = 0; i < 0 && k < page.asides; k++) {
        const p = await BubbleStore.archivePage(from, k);
        const j = p.list.findLastIndex(gone);
        if (j >= 0) { i = j; page = { ...page, list: p.list }; }
      }
      if (i < 0) throw bad('nothing the user removed here to put back');
      const e = page.list[i];
      const ids0 = new Set([...doc.nodes.map((x) => x.id), e.node.id]);
      const back = (e.edges || []).filter((x) => ids0.has(x.fromNode) && ids0.has(x.toNode));
      // it must fit the room, as a drop must
      const after = roomBytes({ ...doc, nodes: [...doc.nodes, e.node], edges: [...doc.edges, ...back] });
      if (after > ROOM_KEEP) throw bad(`this room is full: putting ${String(e.node.title || e.node.text || e.node.id).slice(0, 40)} back would make it ${Math.ceil(after / 1024)} KB of ${Math.round(ROOM_KEEP / 1024)} KB; take something out first`);
      doc.nodes.push(e.node);
      doc.edges.push(...back);
      const nr = await BubbleStore.put(from, doc, rev);
      await BubbleStore.archiveMark(from, e);   // by identity, not by index
      return { restored: e.node.id, rev: nr };
    }
    // F5: a line the user draws by hand between two things, and takes back (the user's own lines only), as serve-door.ts hisRoute
    if (op === 'link') {
      const a = node(b.a), c = node(b.b);
      if (a.id === c.id) throw bad('a line needs two different things');
      if (a.x3d?.kind === 'sketch' || c.x3d?.kind === 'sketch') throw bad('the ink layer takes no line');
      if (doc.edges.some((e) => (e.fromNode === a.id && e.toNode === c.id) || (e.fromNode === c.id && e.toNode === a.id))) throw bad(`${a.id} and ${c.id} are already linked`);
      const id = 'his-line-' + crypto.randomUUID().slice(0, 8);
      doc.edges.push({ id, fromNode: a.id, toNode: c.id, x3d: { by: 'him' } });
      return { id, rev: await BubbleStore.put(from, doc, rev) };
    }
    if (op === 'unlink') {
      const e = doc.edges.find((x) => x.id === String(b.id));
      if (!e) throw bad(`no line ${b.id}`);
      if (e.x3d?.by !== 'him') throw bad(`${e.id} is not a line the user drew`);
      doc.edges = doc.edges.filter((x) => x !== e);
      return { unlinked: e.id, rev: await BubbleStore.put(from, doc, rev) };
    }
    throw bad('op must be add, edit, remove, restore, drawing, link or unlink');
  }

  // F5: a file the user drops on the room, as aidoor/serve-door.ts dropRoute, but kept inside the room file as a data: address (this room
  // has no folder of its own to hold files). The whole room must fit one native message (1 MB), so a file is kept up to DROP_MAX_EXT bytes; a
  // bigger one is refused with the reason. Its kind comes from its first bytes (dropKind, the same rule as aidoor/dropkind.ts).
  // 150 KB a file (its archive copy for U must fit the helper's 256 KB side write), and the whole room under ROOM_KEEP (the helper's
  // room is at most 900 KB in one native message; dropped files, notes and ink share it)
  const DROP_MAX_EXT = 150 * 1024;
  // with the helper, a file past DROP_MAX_EXT is kept beside the room (BubbleStore.keep) up to DROP_MAX_BIG, always as a file square
  const DROP_MAX_BIG = 100 * 1024 * 1024;
  globalThis.__MT_DROP_MAX = DROP_MAX_EXT;   // the page's own check uses this room's limit; raised to DROP_MAX_BIG once the helper is attached (bigDrops)
  // The page checks one limit for every file of a drop, by size, before it reads any of it. A drop whose too-big files are all pictures, models or videos
  // (those stay at 150 KB, as before) is held to 150 KB for that drop, so nothing big is read into memory for a refusal that is coming; otherwise the big limit stands.
  const PIC_NAME = /\.(png|jpe?g|gif|webp|glb|gltf|mp4|webm)$/i;
  const bigDrops = () => {
    if (!BubbleStore.canKeep?.()) return;
    globalThis.__MT_DROP_MAX = DROP_MAX_BIG;
    addEventListener('drop', (e) => {   // capture phase: before the page's own drop handler reads the limit
      const over = [...(e.dataTransfer?.files ?? [])].slice(0, 4).filter((f) => f.size > DROP_MAX_EXT);
      globalThis.__MT_DROP_MAX = over.length && over.every((f) => PIC_NAME.test(f.name)) ? DROP_MAX_EXT : DROP_MAX_BIG;
    }, true);
  };
  const VIDEO_BRANDS = new Set(['isom', 'iso2', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'M4V ', 'dash']);
  // files: every file that is not a picture, a .glb or an mp4/webm video is an attachment (a calm square with its name, type and size that
  // opens in the system's own app through the helper). A HEIC photo, an m4a sound or an iPhone .mov (ISO media of another brand) is one too.
  const dropKind = (b) => {
    const at = (i, ...v) => v.every((x, j) => b[i + j] === x), txt = (i, t) => at(i, ...[...t].map((c) => c.charCodeAt(0)));
    if (at(0, 0x89, 0x50, 0x4e, 0x47)) return { kind: 'image', mime: 'image/png' };
    if (at(0, 0xff, 0xd8, 0xff)) return { kind: 'image', mime: 'image/jpeg' };
    if (txt(0, 'GIF8')) return { kind: 'image', mime: 'image/gif' };
    if (txt(0, 'RIFF') && txt(8, 'WEBP')) return { kind: 'image', mime: 'image/webp' };
    if (txt(0, 'glTF')) return { kind: 'model', mime: 'model/gltf-binary' };
    if (txt(4, 'ftyp') && VIDEO_BRANDS.has(String.fromCharCode(...b.slice(8, 12)))) return { kind: 'video', mime: 'video/mp4' };
    if (at(0, 0x1a, 0x45, 0xdf, 0xa3)) return { kind: 'video', mime: 'video/webm' };
    return { kind: 'attachment', mime: 'application/octet-stream' };
  };
  // the same two rules as aidoor/dropkind.ts fileExt / fileName
  const fileExt = (name) => (/\.([A-Za-z0-9]{1,8})$/.exec(String(name ?? '').trim())?.[1] ?? '').toLowerCase();
  const fileName = (name) => String(name ?? '').split(/[\\/]/).pop().replace(/[^\p{L}\p{N} .,()'+&@#_-]/gu, '').replace(/^\.+/, '').trim().slice(-80) || 'file';
  const ROOM_KEEP = 880 * 1024, ROOM_SPARE = 120 * 1024;   // compact room JSON bytes: the helper's 900 KB, less a margin; drops leave 120 KB to draw and write in
  const roomBytes = (doc) => new TextEncoder().encode(JSON.stringify(doc)).length;
  async function dropped(from, doc, b, rev) {
    const data = typeof b.data === 'string' ? b.data.replace(/[^A-Za-z0-9+/=]/g, '') : '';
    const size = Math.floor((data.length * 3) / 4) - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
    if (!size) throw bad('an empty file is not kept');
    const kindHead = size > DROP_MAX_EXT ? dropKind(Uint8Array.from(atob(data.slice(0, 24)), (c) => c.charCodeAt(0))) : null;
    if (size > DROP_MAX_EXT && BubbleStore.canKeep?.() && kindHead.kind === 'attachment') {   // the helper keeps it beside the room; the node holds a reference, never a data: address
      if (size > DROP_MAX_BIG) throw bad(`too big to keep: ${Math.ceil(size / 1048576)} MB, at most ${DROP_MAX_BIG / 1048576} MB`);
      const name = fileName(b.name), id = 'his-file-' + crypto.randomUUID().slice(0, 8), at = clampAt(b.at);
      const src = await BubbleStore.keep(from, id, data, size);
      doc.nodes.push({ id, type: 'text', text: name, ...plan2d(at, 260, 160), width: 260, height: 160, x3d: { kind: 'attachment', at, by: 'him', pinned: true, src, title: name, name, ext: fileExt(name), size } });
      try { return { id, kind: 'attachment', rev: await BubbleStore.put(from, doc, rev) }; } catch (e) {
        doc.nodes.pop();
        const now = await BubbleStore.get(from).catch(() => undefined);   // an answer that timed out may still have been saved: then its node points at this file, which stays
        if (now === null || (now && !now.nodes.some((n) => n.id === id))) await BubbleStore.keepDiscard(from, id).catch(() => {});
        throw e;
      }
    }
    if (size > DROP_MAX_EXT && BubbleStore.canKeep?.() && kindHead.kind !== 'attachment') throw bad(`too big to keep in this room: ${Math.ceil(size / 1024)} KB; pictures, models and videos are limited to ${DROP_MAX_EXT / 1024} KB`);
    if (size > DROP_MAX_EXT) throw bad(`too big to keep in this room: ${Math.ceil(size / 1024)} KB, at most ${DROP_MAX_EXT / 1024} KB without the helper`);
    const head = Uint8Array.from(atob(data.slice(0, 24)), (c) => c.charCodeAt(0)), what = dropKind(head), att = what.kind === 'attachment', name = fileName(b.name);
    const title = att ? name : String(b.name ?? '').replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[\s_]+/g, ' ').replace(/[^\p{L}\p{N} .,()'-]/gu, '').trim().slice(0, 80) || what.kind;
    const id = 'his-file-' + crypto.randomUUID().slice(0, 8), at = clampAt(b.at);
    doc.nodes.push({ id, type: 'text', text: title, ...plan2d(at, 260, 160), width: 260, height: 160, x3d: { kind: what.kind, at, by: 'him', pinned: true, src: `data:${what.mime};base64,${data}`, title, ...(att ? { name, ext: fileExt(name), size } : {}) } });
    const total = roomBytes(doc), keep = ROOM_KEEP - ROOM_SPARE;
    if (total > keep) { doc.nodes.pop(); throw bad(`too big for this room: with ${title} it would be ${Math.ceil(total / 1024)} KB; a room keeps ${Math.round(keep / 1024)} KB of things (and room to draw); take something out or use a smaller file`); }
    return { id, kind: what.kind, rev: await BubbleStore.put(from, doc, rev) };
  }

  // The AI's things for the page's edge chip (aidoor/bubble.ts aiThings), from the last room the tick read
  let ticked = null;
  const aiThings = (doc) => (doc?.nodes || []).filter((n) => n.x3d?.at && n.x3d.kind !== 'sketch' && n.x3d.by === 'ai')
    .map((n) => ({ id: n.id, act: Number(n.x3d.act) || 0, at: n.x3d.at, kind: n.x3d.kind }));

  // The user's I key: the AI's last act goes (a thing with its lines, or one line), into the archive; the user's things are never touched.
  // The same rule as aidoor/bubble.ts bubbleUndo, so it reads the same from the page and from the door.
  // rows 2 + 12: the page may name the thing (its make line's thing, else the focused one); a named thing must be the AI's or made,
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
    // The I key names one thing: that one goes and nothing else, also out of a topic's room, and it goes as X takes a thing out, so U and
    // "Put back" bring it back with its lines and its stop on the path. Only an undo that names nothing takes the whole last act.
    if (named) {
      const hisLine = doc.edges.find((e) => e.x3d?.by === 'him' && (e.fromNode === id || e.toNode === id));
      if (hisLine) throw bad(`undo would remove a line the user drew, ${hisLine.id}; it stops here`);
      const title = String(named.x3d?.title ?? named.text ?? named.file?.split('/').pop() ?? id).slice(0, 90);
      const r = await his(from, doc, { op: 'remove', id }, rev);
      return { undone: r.removed, act: actOf(named), rev: r.rev, title };
    }
    const last = Math.max(...acts);
    const node = doc.nodes.find((n) => n.x3d?.by === 'ai' && actOf(n) === last) || null;
    // a batch is one act (the door's bubbleUndo): one undo takes out all its things that are still the AI's. One the user moved is the user's (/move) and stays, and a topic's path keeps its stop
    const batch = node?.x3d?.batch;
    const nodes = batch ? doc.nodes.filter((n) => n === node || (n.x3d?.batch === batch && n.x3d.by === 'ai')) : node ? [node] : [];
    const gone = new Set(nodes.map((n) => n.id));
    const edges = doc.edges.filter((e) => (e.x3d?.by === 'ai' && actOf(e) === last) || gone.has(e.fromNode) || gone.has(e.toNode));
    const hisEdge = edges.find((e) => e.x3d?.by === 'him');
    if (hisEdge) throw bad(`undo would remove a line the user drew, ${hisEdge.id}; it stops here`);
    doc.nodes = doc.nodes.filter((n) => !gone.has(n.id));
    doc.edges = doc.edges.filter((e) => !edges.includes(e));
    if (batch && doc['x-aidoor'].topic?.batch === batch) {
      if (doc.nodes.some((n) => n.x3d?.batch === batch)) doc['x-aidoor'].path = (doc['x-aidoor'].path || []).filter((p) => !gone.has(p.id));
      else { delete doc['x-aidoor'].topic; delete doc['x-aidoor'].path; }
    }
    const nr = await BubbleStore.put(from, doc, rev);
    await BubbleStore.archiveAdd(from, { why: 'AI undo', node, ...(nodes.length > 1 ? { nodes, batch } : {}), edges });
    const title = nodes.length > 1 ? `${nodes.length} things` : node ? String(node.x3d?.title ?? node.text ?? node.file?.split('/').pop() ?? node.id).slice(0, 90) : undefined;
    return { undone: nodes.map((n) => n.id).join(',') || edges.map((e) => e.id).join(','), act: last, rev: nr, ...(title ? { title } : {}) };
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

  // ---------------------------------------------------------------- Make
  // The user's asks go to the service worker (extension/make.js), which holds the Make helper's native port; the page makes no call itself. Off
  // unless this extension copy holds make.json { on: true } (development copies only): off, the door answers as it always did.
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
    if (r.error === 'offline') return json({ error: 'the door did not answer' }, 503);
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
  // a table the AI placed through the door (room_table) keeps its cells and the AI's last view beside the room; the Make helper
  // reads them as it reads a made picture (read only: with Make off, or no such thing in the room, there is no table)
  async function doorTable(doc, id, have) {
    if (!/^[\w-]{1,40}$/.test(id) || !doc?.nodes?.some((x) => x.x3d?.kind === 'table' && x.x3d.table?.id === id)) return null;
    const read = async (name) => JSON.parse(await new Blob(await madeBytes(name)).text());
    const t = await read(`${id}.table.json`).catch(() => null);
    if (!t) return null;
    const view = await read(`${id}.table.view.json`).catch(() => null);
    if (have.rev !== null && Number(have.rev) === t.rev && (have.seq ?? '') === (view?.seq ?? '')) return { same: true, rev: t.rev };
    return { table: t, view };
  }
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
    const topic = doc?.['x-aidoor']?.topic, scenery = Array.isArray(topic?.scenery) ? topic.scenery : [];
    if (!doc?.nodes?.some((n) => MADE.test(String(n.x3d?.src || ''))) && !scenery.length) return doc;
    // a stage's scenery is models of the room too, kept beside its things
    const stood = await Promise.all(scenery.map(async (x) => { try { return { ...x, src: (await madeUrl(x?.src)) ?? x.src }; } catch { return x; } }));
    const nodes = await Promise.all(doc.nodes.map(async (n) => {
      if (!MADE.test(String(n.x3d?.src || ''))) return n;
      try { return { ...n, x3d: { ...n.x3d, src: await madeUrl(n.x3d.src) } }; } catch { return n; }
    }));
    return { ...doc, nodes, ...(stood.length ? { 'x-aidoor': { ...doc['x-aidoor'], topic: { ...topic, scenery: stood } } } : {}) };
  }

  const json = (v, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  const seeding = new Map();

  // The yes to the helper arrives while this room is open (Settings, the notes page or the panel asked): see BubbleStore.adopt. When
  // Chrome gives a running page no way to the helper, the page starts anew, once nothing is being saved and no line is being drawn
  let saving = 0;
  let pressed = false;
  for (const [type, on] of [['pointerdown', true], ['pointerup', false], ['pointercancel', false]]) addEventListener(type, () => { pressed = on; }, true);
  chrome.permissions?.onAdded?.addListener(async (p) => {
    if (!p?.permissions?.includes('nativeMessaging')) return;
    const has = () => typeof chrome.runtime.connectNative === 'function';
    for (let i = 0; i < 5 && !has(); i++) await new Promise((r) => setTimeout(r, 100));
    if (has()) return BubbleStore.adopt(host, held || roomNow()).then(() => dispatchEvent(new Event('megatabs:bubble-pull')), (e) => console.warn('[bubble] going over to the helper', e.message));
    for (let still = 0; still < 3; still = saving || pressed ? 0 : still + 1) await new Promise((r) => setTimeout(r, 100));
    location.reload();
  });
  async function door(url, init) {
    const post = String(init?.method).toUpperCase() === 'POST';
    if (post) saving++;
    try { return await doorOf(url, init); } finally { if (post) saving--; }
  }

  async function doorOf(url, init) {
    const u = new URL(url);
    const method = (init?.method || 'GET').toUpperCase();
    // the Pro gate (section 2b): a room past the free ones is not read, seeded or written until Pro (402); off: nothing here runs
    if (gateOn && !(await allowed(roomNow()))) return json({ error: 'pro' }, 402);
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
      if (method === 'GET' && u.pathname === '/removed') {   // how many things the user took out that U would still put back
        const from = roomNow(), doc = await BubbleStore.get(from);
        if (!doc) return json({ removed: 0 });
        return json({ removed: await removedCount(from, doc) });
      }
      if (u.pathname === '/table') {   // a table the form picker seeded (formOf); its cells come from the user's file, so the room keeps no edits of its own
        if (method !== 'GET') return json({ error: 'this table shows a file: edit the file itself' }, 409);
        const doc = await BubbleStore.get(roomNow()), id = u.searchParams.get('id') || '', have = { rev: u.searchParams.get('rev'), seq: u.searchParams.get('seq') };
        const r = inlineTable(doc, id, have) || await doorTable(doc, id, have);
        return r ? json(r) : json({ error: 'no such table in this room' }, 404);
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
      // tick, about four times a second: the rev, an AI glide ask for this page, and the AI's things (for the
      // edge chip). On disk the AI door writes the same file; a room kept in the browser has no AI (rev only).
      if (method === 'GET' && u.pathname === '/tick') {
        const from = roomNow();
        const t = await BubbleStore.tick(from, u.searchParams.get('pid') || '');
        if (t.rev === null || t.rev === 0) return json({ rev: t.rev, ask: null, ai: [] });
        if (!ticked || ticked.from !== from || ticked.rev !== t.rev) ticked = { from, rev: t.rev, doc: await BubbleStore.get(from) };
        return json({ rev: t.rev, ask: t.ask, ai: aiThings(ticked.doc), gather: t.gather ?? null, tasks: t.tasks ?? [] });
      }
      // the room's walk (x-aidoor.walk, written by the door's room_walk), for the user's page: open it, or bring it back after a reload
      if (method === 'GET' && u.pathname === '/walk') { const w = (await BubbleStore.get(roomNow()))?.['x-aidoor']?.walk ?? null; if (!w) return json(null); const m = await BubbleStore.walkSeen(roomNow(), { read: true }).catch(() => null); return json(m?.seen ? { ...w, seen: true } : w); }   // seen = the user finished or dismissed this walk (the door keeps it, so a page without localStorage is not offered it again)
      // a pile's files as its folder (Space/Folder) holds them now, through the helper's list and read; count=1 answers the count only
      if (method === 'GET' && u.pathname === '/pile') {
        const id = u.searchParams.get('id') || '';
        const n = (await BubbleStore.get(roomNow()))?.nodes?.find((x) => x.id === id && x.x3d?.kind === 'pile');
        if (!n) return json({ error: `no pile ${id} in this room` }, 400);
        const [space, folder, more] = String(n.x3d.folder || '').split('/');
        if (!space || !folder || more !== undefined) return json({ error: 'a pile folder is Space/Folder' }, 400);
        const fo = (await host('list', { space })).folders.find((x) => x.folder === folder);
        const md = (fo?.files || []).filter(isMd).sort((a, b) => a.file.localeCompare(b.file)).slice(0, 200);
        const names = md.map((f) => f.file);
        if (u.searchParams.get('count') === '1') return json({ id, count: names.length });
        const files = [];
        const skipped = [];
        // the same files the door's pileRead refuses: over PILE_MAX_BYTES (the door's NOTE_MAX_BYTES), or text shaped like a key or token (SECRET)
        for (const { file, size } of md) {
          if (!(size <= PILE_MAX_BYTES)) { skipped.push(file); continue; } // fails closed when the listing has no size
          try {
            const r = await host('read', { ...where(space, folder), file });
            const t = r.text;
            if (!(r.size <= PILE_MAX_BYTES) || SECRET.test(t)) { skipped.push(file); continue; } // the file may have grown since the listing
            files.push({ id: `${id}/${file}`, name: file, text: t.length > MAX_TEXT ? t.slice(0, MAX_TEXT) : t, bytes: t.length });
          } catch { skipped.push(file); }
        }
        return json({ id, title: String(n.x3d.title || n.text || folder), folder: `${space}/${folder}`, files, ...(skipped.length ? { skipped } : {}) });
      }
      if (method === 'GET' && u.pathname === '/asks') return makeDoor('asks');
      if (method !== 'POST') return json({ error: 'not found' }, 404);
      const b = JSON.parse(init.body || '{}');
      if (u.pathname === '/ask') return makeDoor('ask', { words: String(b.words ?? '') });
      if (u.pathname === '/ask-drop') return makeDoor('drop', { ask: String(b.id ?? '') });
      if (u.pathname === '/ask-yes') return makeDoor('yes', { ask: String(b.id ?? ''), token: typeof b.token === 'string' ? b.token : undefined }); // refused by a helper with no paid rung; the price token is the page's own
      // The user's pose (where the user looks, what the user is in, whether the user is busy) and a glide's answer go to the door's side files
      if (u.pathname === '/pose') return json(await BubbleStore.live(roomNow(), { pid: b.pid, pose: b.pose, focus: b.focus, busy: b.busy, input: b.input, hidden: b.hidden, frames: b.frames === true }));
      if (u.pathname === '/check') return json(await BubbleStore.checkNote(roomNow(), { walk: b.walk, item: b.item, answer: b.answer, right: b.right })); // one check answer, right or missed
      if (u.pathname === '/walk-seen') return json(await BubbleStore.walkSeen(roomNow(), { walk: String(b.id ?? '') }));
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
        const at = clampAt(b.at, n.x3d?.at);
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
        // dropped; near it the user is told in one small line
        const out = [];
        while (strokes.length > 1 && BubbleStore.inkOf(strokes) > BubbleStore.STROKE_BUDGET) out.push(strokes.shift());
        n.x3d.strokes = strokes;
        // the room as a whole must fit (dropped files share it); past ROOM_KEEP the oldest strokes go to the archive too,
        // and the user is told by the ink line below; the newest stroke the user just drew is never the one that goes
        while (strokes.length > 1 && roomBytes(doc) > ROOM_KEEP) out.push(strokes.shift());
        if (roomBytes(doc) > ROOM_KEEP) return json({ error: `this room is full (${Math.ceil(roomBytes(doc) / 1024)} KB of ${Math.round(ROOM_KEEP / 1024)} KB): take something out to draw more` }, 400);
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
      if (u.pathname === '/drop') return json(await dropped(from, doc, b, rev));
      if (u.pathname === '/open') return json(await BubbleStore.openFile(from, String(b.id ?? ''))); // files: the helper opens the kept file in its default app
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
  // gesture as skippable: "Cannot find a next page in history"), so the panel asks this page and it steps back itself
  chrome.runtime.onMessage.addListener((m, _sender, reply) => {
    if (m?.type !== 'bubble-back') return false;
    history.back();
    reply({ ok: true });
    return false;
  });

  // ---------------------------------------------------------------- 3. start
  document.title = ROOM.split('/').at(-1) || chrome.i18n.getMessage('extName');
  // making things has no extension side in this build, so the user never meets an ask that
  // waits. This listener is added before the bundle's (same window, capture phase), takes M first and shows one plain line
  // that goes after 3 s; the bundle's ask line never opens and nothing is asked. The Make word is hidden in bubble.html.
  // a copy whose make.json says on (development copies only) lets M through to the bundle and shows the word.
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
  let booted = false;
  async function boot() {
    if (booted) return;
    booted = true;
    // Make on or off, read before the bundle runs (its M handler and Make word follow it); this extension's own file, never the network
    makeOn = await fetch(chrome.runtime.getURL('make.json'), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => j?.on === true).catch(() => false);
    if (makeOn) document.documentElement.classList.add('make-on');
    // learning room: the check at the end of a walk shows only in a copy whose learn.json says on (off by default; only a test copy writes it)
    if (await fetch(chrome.runtime.getURL('learn.json'), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => j?.on === true).catch(() => false)) document.documentElement.dataset.learn = 'on';
    // F3 pick your forms: off unless this copy's picks.json says on; then one quiet link in the top corner opens the page (picks.html)
    fetch(chrome.runtime.getURL('picks.json'), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => {
      if (j?.on !== true) return;
      const a = document.createElement('a');
      a.className = 'picks-link'; a.href = chrome.runtime.getURL('picks.html'); a.target = '_blank'; a.textContent = 'Pick your forms';
      a.style.cssText = 'position:fixed;inset-inline-end:22px;top:128px;margin:0;font:13px/1.4 -apple-system,Helvetica,sans-serif;color:#8a847a;z-index:20;text-decoration:none';
      document.body.append(a);
    }).catch(() => {});
    BubbleStore.know(host); // first: without a helper the next line fails, and one installed later is found at a save (bubble-store.js put)
    try {
      globalThis.__MT_SPACES = await loadTree();
      // Where the room lives: on disk beside the AI door when the host has the room ops, else in this browser (said once)
      if ((await BubbleStore.attach(host)) !== 'disk') quietLine('bubbleRoomsInBrowser');
      else bigDrops();
    } catch (e) {
      // The room still works, kept in this browser. No helper installed (every Store install: Chrome says "not found")
      // is the normal first state, so it says nothing here (Settings names the optional helper). A helper that is
      // installed but failed is the user's to know about: one quiet line in the corner.
      hostOff = true;
      const none = /not found/i.test(e.message || '');
      globalThis.__MT_SPACES = { spaces: SPACE ? [{ id: 's0', name: SPACE, tabs: FOLDER ? [{ id: 's0t0', name: FOLDER, files: [] }] : [] }] : [] };
      if (!none) {
        console.warn('[bubble] the native host could not be read:', e.message);
        quietLine('bubbleFilesOff');
      }
    }
    const tf = await tableFlags; // the page draws a table thing only with its flag on (src/vol3d.tsx volFlagOn, src/sheet2d.tsx bigFlagOn)
    if (tf.vol) document.documentElement.dataset.volTable = 'on';
    if (tf.big) document.documentElement.dataset.bigTable = 'on';
    // The three room features that had only an address flag (src/formvol3d.tsx systemVolOn / formVolOn, src/previewcard.ts previewOn): each stands on in a copy that
    // holds its own file with { "on": true } (system-vol.json, forms-vol.json, preview-card.json), set here before the bundle below reads it. No file: nothing set.
    for (const [file, key] of [['system-vol.json', 'systemVol'], ['forms-vol.json', 'formsVol'], ['preview-card.json', 'previewCard']]) {
      if ((await flagFile(file))?.on === true) document.documentElement.dataset[key] = 'on';
    }
    document.documentElement.dataset.rooms = BubbleStore.mode(); // for tests and the panel: 'disk' or 'browser'
    const s = document.createElement('script');
    s.src = 'bubble/app.js';
    document.body.append(s);
  }
  // The Pro gate is read once, before anything is: a room past the free ones waits behind its card, and nothing is loaded for it
  (async () => {
    const gateFile = await fetch(chrome.runtime.getURL('pro-gate.json'), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    gateOn = gateFile?.on === true;
    gatePreview = gateOn && gateFile?.preview === true;
    if (gateOn && !(await allowed(ROOM))) { showCard(ROOM, boot); return; }
    boot();
  })();
})();
