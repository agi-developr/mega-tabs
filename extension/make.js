'use strict';
// Make in the room (MT-Narrow5 row 11; decide/MAKE-EXTENSION-OPTIONS-1916.md way C, "The first slice"; ISA C96). Loaded into the service
// worker by importScripts. The room page (bubble-boot.js, its door's /ask, /asks, /ask-drop, /made) opens a port named "make" to here; this
// file holds the one native port to the Make helper (com.megatabs.make, host/make-host.ts) and keeps it open while any ask it has seen is
// open, reading those rooms' asks itself every 2 s, so an ask ends even after its room tab closed. With no open ask for 10 s it lets the
// helper go. The extension itself makes no network call: the helper does the making.
// OFF unless this extension copy holds make.json with { "on": true } (only scripts/test-copy.js --make writes it, into its own throwaway
// copy); off, every call answers { error: 'off' } and nothing native is started.
const Make = (() => {
  const HOST = 'com.megatabs.make';
  const OPEN = ['asked', 'working', 'price', 'full'];
  let on = null; // null until read once
  let port = null;
  let seq = 0;
  const wait = new Map();
  const rooms = new Map(); // "space/folder" -> { space, folder } with an open ask
  let timer = 0;
  let idleSince = 0;

  async function isOn() {
    if (on === null) {
      try { on = (await (await fetch(chrome.runtime.getURL('make.json'), { cache: 'no-store' })).json())?.on === true; } catch { on = false; }
    }
    return on;
  }
  function native() {
    if (port) return port;
    port = chrome.runtime.connectNative(HOST);
    port.onMessage.addListener((m) => {
      const w = m && wait.get(m.id);
      if (!w) return;
      wait.delete(m.id);
      w(m);
    });
    port.onDisconnect.addListener(() => {
      const why = chrome.runtime.lastError?.message || 'the Make helper ended';
      for (const w of wait.values()) w({ error: 'offline', message: why });
      wait.clear();
      port = null;
    });
    return port;
  }
  function call(type, args) {
    const p = native();
    const id = ++seq;
    return new Promise((ok) => {
      wait.set(id, ok);
      p.postMessage({ id, type, ...args });
      setTimeout(() => { if (wait.has(id)) { wait.delete(id); ok({ error: 'offline', message: 'the Make helper did not answer' }); } }, 20000);
    });
  }
  const keyOf = (r) => r.space + '/' + (r.folder || '');
  const note = (r, page) => {
    const open = (page?.asks || []).some((a) => OPEN.includes(a.status));
    if (open) rooms.set(keyOf(r), { space: r.space, folder: r.folder });
    else rooms.delete(keyOf(r));
  };
  // while an ask is open: read its room's asks every 2 s (the helper serves them; this keeps the port and the worker alive)
  function keep() {
    if (timer) return;
    timer = setInterval(async () => {
      if (rooms.size) idleSince = 0;
      else if (!idleSince) idleSince = Date.now();
      if (idleSince && Date.now() - idleSince > 10000) { clearInterval(timer); timer = 0; idleSince = 0; port?.disconnect(); port = null; return; }
      for (const r of [...rooms.values()]) { const a = await call('asks', r); if (a.page) note(r, a.page); }
    }, 2000);
  }
  async function handle(m) {
    if (!(await isOn())) return { error: 'off' };
    const r = { space: String(m.space || ''), ...(m.folder ? { folder: String(m.folder) } : {}) };
    let a;
    if (m.op === 'ask') { a = await call('ask', { ...r, words: m.words }); if (a.ask) rooms.set(keyOf(r), r); }
    else if (m.op === 'asks') { a = await call('asks', r); if (a.page) note(r, a.page); }
    else if (m.op === 'drop') a = await call('drop', { ...r, ask: m.ask });
    else if (m.op === 'made') a = await call('made', { ...r, name: m.name, offset: m.offset });
    else if (m.op === 'yes') { // the paid rung: a Pro feature (billing.js), then the helper's own price token and $5/day cap checks
      if (!(await Billing.can('makePaid'))) return { error: 'paid' };
      a = await call('yes', { ...r, ask: m.ask, token: m.token }); // refused by a helper with no paid rung (paid: false)
    }
    else return { error: 'bad-op' };
    keep();
    return a;
  }
  chrome.runtime.onConnect.addListener((p) => {
    if (p.name !== 'make') return;
    // only this extension's own pages (the room page); a content script or another extension never reaches the helper
    if (p.sender?.id !== chrome.runtime.id || !String(p.sender?.url || '').startsWith(chrome.runtime.getURL(''))) { p.disconnect(); return; }
    p.onMessage.addListener(async (m) => { const res = await handle(m).catch((e) => ({ error: 'offline', message: String(e?.message || e) })); try { p.postMessage({ ...res, id: m.id }); } catch { /* the page closed */ } });
  });
  return { handle };
})();
