'use strict';
// The whole panel at the left edge (Lane Panel, his 12-04 words: "I want this panel to literally disappear at all so I see
// nothing, but when I put my mice to to left side, the entire thing will just pop up"; "the open panel button will keep
// moving ... it will be nice if it will be static"). Edge reveal size `drawer`: nothing at rest; a pointer held still in
// the edge strip brings out sidepanel.html in a frame over the page; a real click in it switches a mega tab; Keep open and
// Settings sit at one spot whatever the lists hold; Keep open opens Chrome's side panel. Each row has a control that fails
// it: the rail of size `hidden` (today's behaviour) or Edge reveal off.
//
// Every click and key here is a real input event through the DevTools protocol (Input.dispatch*), so the browser's own
// routing into the frame and its user-gesture rules apply. The frame is an extension page inside a web page: an
// out-of-process frame with a DevTools target of its own, found by its address.
//
// Like edge.chromium.test.js, it runs a COPY of extension/ whose manifest holds http://127.0.0.1/* from the start (Chrome's
// own <all_urls> question cannot be answered by a test). Screenshots go to shots/drawer/.
//
//   CHROME=<binary> node --test test/edge-drawer.chromium.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { Chromium, waitFor, sleep } = require('./chromium');

const bin = process.env.CHROME;
const SHOTS = path.join(__dirname, '..', 'shots', 'drawer');
const EXT_DIR = path.join(__dirname, '..', 'extension');
const W = 1200;
const H = 760;

// ---------------------------------------------------------------- helpers (the same shapes as edge.chromium.test.js)

function startServer() {
  const server = http.createServer((req, res) => {
    const name = req.url.slice(1) || 'index';
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(`<!doctype html><meta charset="utf-8"><title>${name}</title>
<style>body{margin:0;font:17px/1.6 Georgia,serif;color:#222;background:#fff}main{max-width:620px;margin:60px auto;padding:0 24px}
h1{font-size:34px;line-height:1.2;margin:0 0 18px}p{margin:0 0 18px;color:#444}nav{padding:14px 24px;border-bottom:1px solid #eee;font:14px system-ui;color:#888}</style>
<nav>example.test / ${name}</nav><main><h1>${name === 'calls' ? 'Archive to make today' : 'How a quiet desk works'}</h1>
<p>Most of the day is spent in a handful of places. A page that stays open for a week is part of the room, not a tab to hunt for.</p>
<p>Keeping each set of pages together, out of sight until it is needed, leaves the screen calm and the work where it was.</p>
<p>When the answer is a click away, nobody keeps twenty windows open just in case.</p></main>`);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}/` })));
}

const evalIn = (b, s, expression, extra = {}) =>
  b.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, ...extra }, s).then((r) => {
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  });

async function attach(b, match, type = 'page') {
  const t = await waitFor(async () => {
    const { targetInfos } = await b.send('Target.getTargets');
    const x = targetInfos.find((i) => i.type === type && match(i.url));
    if (!x) throw new Error(type + ' not found');
    return x;
  });
  const { sessionId } = await b.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
  return { sessionId, targetId: t.targetId };
}
const detach = (b, s) => b.send('Target.detachFromTarget', { sessionId: s.sessionId }).catch(() => {});

function extensionCopy() {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-drawer-ext-'));
  fs.cpSync(EXT_DIR, copy, { recursive: true, filter: (src) => path.basename(src) !== 'board-data' });
  const file = path.join(copy, 'manifest.json');
  const m = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(m.optional_host_permissions, ['<all_urls>']);
  m.host_permissions = ['http://127.0.0.1/*'];
  m.optional_host_permissions = ['http://127.0.0.1/*'];
  fs.writeFileSync(file, JSON.stringify(m));
  process.on('exit', () => fs.rmSync(copy, { recursive: true, force: true }));
  return copy;
}

const mouse = (b, s, type, x, y, extra = {}) =>
  b.send('Input.dispatchMouseEvent', { type, x, y, button: 'none', buttons: 0, ...extra }, s);
const click = async (b, s, x, y) => {
  await mouse(b, s, 'mouseMoved', x, y);
  await mouse(b, s, 'mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 1 });
  await mouse(b, s, 'mouseReleased', x, y, { button: 'left', buttons: 0, clickCount: 1 });
};
const esc = async (b, s) => {
  await b.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, s);
  await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, s);
};

// What the page holds of Mega Tabs: null when nothing; else 'rail' or 'drawer', and the frame's box in the page. The host
// lives in a closed shadow root: page scripts cannot see into it, the DevTools protocol can.
async function edgeOf(b, s) {
  for (let i = 0; ; i++) {
    try {
      const hosted = await evalIn(b, s, `!!document.documentElement.querySelector(':scope > div[style*="2147483647"]')`);
      if (!hosted) return null;
      const { root } = await b.send('DOM.getDocument', { depth: -1, pierce: true }, s);
      const find = (n, fn) => {
        if (fn(n)) return n;
        for (const c of [...(n.children || []), ...(n.shadowRoots || [])]) {
          const f = find(c, fn);
          if (f) return f;
        }
        return null;
      };
      const shadow = find(root, (n) => n.shadowRootType === 'closed');
      if (!shadow) return null;
      const iframe = find(shadow, (n) => n.nodeName === 'IFRAME');
      if (!iframe) return { kind: find(shadow, (n) => n.nodeName === 'NAV') ? 'rail' : 'other' };
      const { model } = await b.send('DOM.getBoxModel', { nodeId: iframe.nodeId }, s);
      const q = model.border;
      const src = (iframe.attributes || [])[(iframe.attributes || []).indexOf('src') + 1];
      return { kind: 'drawer', src, box: { x: q[0], y: q[1], w: q[2] - q[0], h: q[5] - q[1] } };
    } catch (e) {
      if (i >= 3 || !/No node with given id|Could not find node|Cannot find context/.test(e.message)) throw e;
      await sleep(30);
    }
  }
}

async function until(b, s, want, since = Date.now(), timeout = 3000) {
  for (;;) {
    const e = await edgeOf(b, s);
    if (typeof want === 'string' ? e?.kind === want : want ? e : !e) return { e, ms: Date.now() - since };
    if (Date.now() - since > timeout) throw new Error(`waited ${timeout} ms for ${want}, saw ${JSON.stringify(e)}`);
    await sleep(15);
  }
}

const shot = async (b, s, file) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const r = await b.send('Page.captureScreenshot', { format: 'png' }, s);
  fs.writeFileSync(path.join(SHOTS, file), Buffer.from(r.data, 'base64'));
};

// ---------------------------------------------------------------- one browser, in order

test('Edge reveal size drawer: the whole panel out of the left edge, clickable in place, Keep open and Settings at one spot', { skip: !bin && 'CHROME is not set', timeout: 600000 }, async (t) => {
  const { server, base } = await startServer();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-drawer-chromium-'));
  const b = new Chromium(bin, profile, extensionCopy());
  b.contexts = [];
  const receive = b.receive.bind(b);
  b.receive = (msg) => {
    // The isolated worlds of content scripts, announced after Runtime.enable on a page
    if (msg.method === 'Runtime.executionContextCreated') b.contexts.push({ sessionId: msg.sessionId, ...msg.params.context });
    receive(msg);
  };
  await b.launch({ restore: 'newtab' });
  t.after(async () => {
    await b.kill();
    server.close();
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  });
  const win = await waitFor(async () => {
    const { windowWs } = await b.sw("return chrome.storage.session.get('windowWs');");
    const id = Object.keys(windowWs || {})[0];
    assert.ok(id, 'no main window assigned yet');
    return Number(id);
  });

  const setEdge = (v) => b.sw('return MEGA_OPS.setEdge(args[0]);', v);
  const windowWs = () => b.sw('return (await chrome.storage.session.get("windowWs")).windowWs[args[0]];', win);
  const idle = () => waitFor(async () => assert.equal(await b.sw("return !!(await chrome.storage.session.get('pendingSwitch')).pendingSwitch;"), false));
  const ids = async () => Object.fromEntries((await b.sw('return (await chrome.storage.local.get("workspaces")).workspaces.map((w) => [w.name, w.id]);')));
  const panels = () => b.sw("return (await chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] })).length;");
  // The active tab of the window, and a session on it
  const activePage = async () => {
    const url = await waitFor(async () => {
      const [tab] = await b.sw('return chrome.tabs.query({ windowId: args[0], active: true });', win);
      assert.ok(tab?.url?.startsWith(base) && tab.status === 'complete', 'the active tab is not a loaded web page yet: ' + tab?.url);
      return tab.url;
    });
    const s = await attach(b, (u) => u === url);
    await b.send('Page.bringToFront', {}, s.sessionId);
    await b.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false }, s.sessionId);
    return { ...s, url };
  };
  // The frame of the drawer, as its own DevTools target
  const frameSession = () => attach(b, (u) => /^chrome-extension:\/\/[^/]+\/sidepanel\.html\?drawer=1$/.test(u), 'iframe');
  // Rest the pointer in the strip and wait for what comes out
  const bringOut = async (s, kind = 'drawer') => {
    await mouse(b, s.sessionId, 'mouseMoved', 300, 300);
    await sleep(50);
    await mouse(b, s.sessionId, 'mouseMoved', 2, 360);
    const r = await until(b, s.sessionId, kind);
    await sleep(320);   // the slide in, 200 ms
    return r;
  };
  // Centre of an element of the frame, in the page's coordinates (the frame has no border and sits at its box). Read only
  // once the frame has the page's full height: activePage() sets the page to W x H, and a frame still laid out for the
  // window's own height has its foot higher up (seen: Keep open read at y 503 and clicked there, on a space below it).
  const inFrame = async (fs_, box, selector) => {
    const r = await waitFor(async () => {
      assert.equal(await evalIn(b, fs_.sessionId, 'window.innerHeight'), Math.round(box.h), 'the frame is not laid out at its full height yet');
      const x = await evalIn(b, fs_.sessionId, `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
      assert.ok(x && x.w > 0, 'not drawn in the frame yet: ' + selector);
      return x;
    });
    return { x: box.x + r.x + r.w / 2, y: box.y + r.y + r.h / 2, rect: { x: box.x + r.x, y: box.y + r.y, w: r.w, h: r.h } };
  };

  // Two spaces; Me holds Reading and Archive, each with a real web page in it, so a switch lands on a page that can draw
  await b.action('(n) => createWs(n)', 'Me · Reading');
  await b.action('(n) => createWs(n)', 'Me · Archive');
  await b.action('(n) => createWs(n)', 'Study · Reading');
  await idle();
  const id = await ids();
  for (const [name, page] of [['Me · Archive', 'calls'], ['Me · Reading', 'leads']]) {
    await b.action('(w, ws) => showWs(w, ws)', win, id[name]);
    await idle();
    await b.sw('await chrome.tabs.create({ windowId: args[0], url: args[1], active: true });', win, base + page);
    await waitFor(async () => assert.ok(await b.sw('return (await chrome.tabs.query({ windowId: args[0] })).some((t) => t.url === args[1] && t.status === "complete");', win, base + page)));
  }
  // Leave only the page in each mega tab (the empty new tab the engine made goes)
  const dropNewTabs = () => b.sw('const ts = await chrome.tabs.query({ windowId: args[0] }); for (const t of ts) if (!/^http/.test(t.url || t.pendingUrl || "")) await chrome.tabs.remove(t.id).catch(() => {}); return true;', win);
  await dropNewTabs();
  assert.equal(await windowWs(), id['Me · Reading']);

  await t.test('D9 control first: Edge reveal off, nothing registered, nothing on the page however long the pointer rests at the edge', async () => {
    assert.deepEqual(await b.sw('return (await chrome.scripting.getRegisteredContentScripts()).map((s) => s.id);'), []);
    const s = await activePage();
    try {
      await mouse(b, s.sessionId, 'mouseMoved', 2, 360);
      await sleep(900);
      assert.equal(await edgeOf(b, s.sessionId), null);
    } finally {
      await detach(b, s);
    }
  });

  await setEdge({ on: true, side: 'left', size: 'drawer' });
  await waitFor(async () => assert.deepEqual(await b.sw('return (await chrome.scripting.getRegisteredContentScripts()).map((s) => s.id);'), ['megatabs-edge']));

  await t.test('D1: at rest nothing of Mega Tabs is on the page (control: size M draws its rail at rest)', async () => {
    const s = await activePage();
    try {
      await mouse(b, s.sessionId, 'mouseMoved', 600, 400);
      await sleep(900);
      assert.equal(await edgeOf(b, s.sessionId), null, 'size drawer: nothing at rest');
      assert.equal(await b.sw("return (await chrome.runtime.getContexts({})).filter((c) => (c.documentUrl || '').includes('drawer=1')).length;"), 0, 'no frame runs at rest');
      await shot(b, s.sessionId, 'd1-at-rest.png');
      // Control: the same page with size M has a rail at rest, so the probe above can see one
      await setEdge({ on: true, side: 'left', size: 'm' });
      await until(b, s.sessionId, 'rail');
      await setEdge({ on: true, side: 'left', size: 'drawer' });
      await until(b, s.sessionId, false);
    } finally {
      await detach(b, s);
    }
  });

  await t.test('D2: a still pointer in the edge strip brings out the whole panel over the page, full height at the left, its rows hit-testable (control: size hidden brings out the rail of squares, no panel)', async () => {
    const s = await activePage();
    try {
      // Control first
      await setEdge({ on: true, side: 'left', size: 'hidden' });
      await sleep(200);
      const rail = await bringOut(s, 'rail');
      assert.equal(rail.e.kind, 'rail', 'size hidden is today\'s rail, not the panel');
      await esc(b, s.sessionId);
      await until(b, s.sessionId, false);
      await setEdge({ on: true, side: 'left', size: 'drawer' });
      await sleep(200);

      const t0 = Date.now();
      await mouse(b, s.sessionId, 'mouseMoved', 300, 300);
      await mouse(b, s.sessionId, 'mouseMoved', 2, 360);
      const { e, ms } = await until(b, s.sessionId, 'drawer', t0);
      assert.ok(ms >= 250, `it came after ${ms} ms, before the pointer had rested 300 ms`);
      await sleep(320);
      const again = await edgeOf(b, s.sessionId);
      assert.ok(again.box.x <= 0.5 && again.box.y === 0, `at the left edge, from the top: ${JSON.stringify(again.box)}`);
      assert.equal(Math.round(again.box.h), H, 'full height');
      assert.ok(again.box.w >= 300 && again.box.w <= 400, `panel width: ${again.box.w}`);
      assert.match(e.src, /\/sidepanel\.html\?drawer=1$/);
      const f = await frameSession();
      try {
        await waitFor(async () => assert.ok(await evalIn(b, f.sessionId, 'document.querySelectorAll(".mega[data-id]").length >= 2'), 'the mega tab rows are drawn'));
        const texts = await evalIn(b, f.sessionId, '[...document.querySelectorAll(".mega[data-id]")].map((r) => r.textContent)');
        assert.ok(texts.some((x) => x.includes('Archive')) && texts.some((x) => x.includes('Reading')), texts.join(' | '));
        // What the pointer hits at each row's centre is that row, in the page: nothing of the page sits over the panel
        const calls = await inFrame(f, again.box, '.mega[data-id] .name, .mega[data-id]');
        assert.ok(calls.x < again.box.x + again.box.w);
        const hit = await evalIn(b, f.sessionId, `(() => { const r = [...document.querySelectorAll('.mega[data-id]')]; return r.every((x) => { const b = x.getBoundingClientRect(); return x.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)); }); })()`);
        assert.equal(hit, true, 'every row is the top element at its own centre');
        const swaps = await evalIn(b, f.sessionId, '[...document.querySelectorAll("#rail .swap")].map((x) => x.textContent.trim())');
        assert.ok(swaps.some((x) => x.includes('Me')) && swaps.some((x) => x.includes('Study')), swaps.join(' | '));
      } finally {
        await detach(b, f);
      }
      await shot(b, s.sessionId, 'd2-out.png');
    } finally {
      await detach(b, s);
    }
  });

  await t.test('D3: a real click on a mega tab row in the slid-out panel switches the window to it; the panel goes with the page', async () => {
    const s = await activePage();
    try {
      let out = await edgeOf(b, s.sessionId);
      if (!out) out = (await bringOut(s)).e;
      const box = (await edgeOf(b, s.sessionId)).box;
      const f = await frameSession();
      let at;
      try {
        const callsId = id['Me · Archive'];
        at = await inFrame(f, box, `.mega[data-id="${callsId}"]`);
      } finally {
        await detach(b, f);
      }
      assert.equal(await windowWs(), id['Me · Reading']);
      await click(b, s.sessionId, at.x, at.y);
      await waitFor(async () => assert.equal(await windowWs(), id['Me · Archive'], 'the window shows Archive'), { timeout: 8000 });
      await idle();
    } finally {
      await detach(b, s);
    }
    // The page that shows now is Archive' own, and the panel out of its edge marks Archive as the one shown
    const s2 = await activePage();
    try {
      assert.equal(s2.url, base + 'calls');
      const { e } = await bringOut(s2);
      const f = await frameSession();
      try {
        await waitFor(async () => assert.match(await evalIn(b, f.sessionId, `document.querySelector('.mega[data-id="${id['Me · Archive']}"]')?.className || ''`), /\bcurrent\b/));
      } finally {
        await detach(b, f);
      }
      assert.ok(e);
      await shot(b, s2.sessionId, 'd3-switched.png');
    } finally {
      await detach(b, s2);
    }
  });

  await t.test('D4: the pointer away for 400 ms takes it away; Esc in the panel and Esc on the page take it away', async () => {
    const s = await activePage();
    try {
      if (!(await edgeOf(b, s.sessionId))) await bringOut(s);
      const { box } = await edgeOf(b, s.sessionId);
      // Over the panel: it stays
      await mouse(b, s.sessionId, 'mouseMoved', box.x + 200, 300);
      await sleep(700);
      assert.ok(await edgeOf(b, s.sessionId), 'it stays while the pointer is over it');
      // Away
      await mouse(b, s.sessionId, 'mouseMoved', box.x + box.w + 300, 400);
      const away = Date.now();
      await sleep(150);
      assert.ok(await edgeOf(b, s.sessionId), '150 ms after leaving it is still there');
      const gone = await until(b, s.sessionId, false, away);
      assert.ok(gone.ms >= 350 && gone.ms < 1500, `it left after ${gone.ms} ms`);
      // Esc with the focus in the panel (a click on an empty spot of it puts the focus there)
      await bringOut(s);
      const b2 = (await edgeOf(b, s.sessionId)).box;
      await click(b, s.sessionId, b2.x + 200, b2.y + b2.h - 40);
      await sleep(100);
      assert.ok(await edgeOf(b, s.sessionId), 'a click on an empty spot keeps it');
      await esc(b, s.sessionId);
      await until(b, s.sessionId, false, Date.now(), 1500);
      // Esc with the focus on the page
      await click(b, s.sessionId, 800, 500);
      await bringOut(s);
      await esc(b, s.sessionId);
      await until(b, s.sessionId, false, Date.now(), 1500);
    } finally {
      await detach(b, s);
    }
  });

  // Where Keep open and Settings sit, in the page, with the list as it is now
  const footNow = async (s) => {
    await bringOut(s);
    const { box } = await edgeOf(b, s.sessionId);
    const f = await frameSession();
    try {
      await waitFor(async () => assert.ok(await evalIn(b, f.sessionId, 'document.querySelectorAll(".mega[data-id]").length >= 1')));
      await sleep(150);
      const keep = await inFrame(f, box, '#drawer-foot .keep');
      const settings = await inFrame(f, box, '#drawer-foot .settings');
      const texts = await evalIn(b, f.sessionId, '[...document.querySelectorAll("#drawer-foot button")].map((x) => x.textContent.trim())');
      const rows = await evalIn(b, f.sessionId, 'document.querySelectorAll(".mega[data-id]").length');
      const swaps = await evalIn(b, f.sessionId, 'document.querySelectorAll("#rail .swap[data-space]").length');
      const hitKeep = await evalIn(b, f.sessionId, `(() => { const e = document.querySelector('#drawer-foot .keep'); const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })()`);
      return { keep: keep.rect, settings: settings.rect, texts, rows, swaps, hitKeep };
    } finally {
      await detach(b, f);
    }
  };

  await t.test('D5: Keep open and Settings sit at the same spot with 4 mega tabs and with 32, and with 2 spaces and with 14 (control: the rail\'s "Open panel" moves as its list grows)', async () => {
    let short;
    let s = await activePage();
    try {
      short = await footNow(s);
      assert.deepEqual(short.texts, ['Keep open', 'Settings']);
      assert.equal(short.rows, 4, 'Me holds its 4 mega tabs (Reading, Archive and the 2 seeded ones)');
      assert.equal(short.swaps, 2, 'two spaces');
      assert.equal(short.hitKeep, true, 'Keep open is the top element at its centre');
      assert.ok(short.keep.y > H - 200 && short.settings.y > short.keep.y, `at the foot of the column: ${JSON.stringify(short)}`);
      await shot(b, s.sessionId, 'd5-short.png');
      await esc(b, s.sessionId);
      await until(b, s.sessionId, false);
    } finally {
      await detach(b, s);
    }
    // The rail of size hidden, short, for the control
    s = await activePage();
    let railShort;
    try {
      await setEdge({ on: true, side: 'left', size: 'hidden' });
      await sleep(200);
      await bringOut(s, 'rail');
      railShort = await openPanelY(b, s.sessionId);
      await esc(b, s.sessionId);
      await until(b, s.sessionId, false);
    } finally {
      await detach(b, s);
    }
    // 28 more mega tabs in Me and 12 more spaces
    for (let i = 1; i <= 28; i++) await b.action('(n) => createWs(n)', `Me · Lead list ${i}`);
    for (let i = 1; i <= 12; i++) await b.action('(n) => createWs(n)', `Space ${i} · Main`);
    await idle();
    await dropNewTabs();
    s = await activePage();
    try {
      await bringOut(s, 'rail');
      const railLong = await openPanelY(b, s.sessionId);
      assert.notEqual(Math.round(railLong), Math.round(railShort), 'control: the rail\'s Open panel moves as the list grows');
      await esc(b, s.sessionId);
      await until(b, s.sessionId, false);
      await setEdge({ on: true, side: 'left', size: 'drawer' });
      await sleep(200);
      const long = await footNow(s);
      assert.equal(long.rows, 32, `${long.rows} mega tab rows`);
      assert.equal(long.swaps, 14, `${long.swaps} spaces`);
      assert.deepEqual(long.keep, short.keep, 'Keep open did not move');
      assert.deepEqual(long.settings, short.settings, 'Settings did not move');
      assert.equal(long.hitKeep, true, 'Keep open is still the top element at its centre: no list covers it');
      await shot(b, s.sessionId, 'd5-long.png');
    } finally {
      await detach(b, s);
    }
  });

  await t.test('D6: a real click on Keep open opens Chrome\'s side panel and the slid-out panel goes', async (tt) => {
    const s = await activePage();
    try {
      if (!(await edgeOf(b, s.sessionId))) await bringOut(s);
      assert.equal(await panels(), 0, 'no side panel open yet (the frame is not one)');
      const { box } = await edgeOf(b, s.sessionId);
      const f = await frameSession();
      let at;
      try {
        at = await inFrame(f, box, '#drawer-foot .keep');
      } finally {
        await detach(b, f);
      }
      await click(b, s.sessionId, at.x, at.y);
      await waitFor(async () => assert.equal(await panels(), 1, 'the side panel did not open'), { timeout: 8000 }).catch((e) => {
        tt.diagnostic('Chrome refused sidePanel.open() for this click: ' + e.message);
        throw e;
      });
      await until(b, s.sessionId, false, Date.now(), 2000);
      await b.sw('await chrome.sidePanel.close({ windowId: args[0] });', win);
    } finally {
      await detach(b, s);
    }
  });

  await t.test('D7: the frame is the extension\'s own page: an own-only op answers it; the page\'s script is refused the same op (control)', async () => {
    const s = await activePage();
    try {
      await bringOut(s);
      const f = await frameSession();
      try {
        const r = await evalIn(b, f.sessionId, `new Promise((done) => { const p = chrome.runtime.connect({ name: 'mega' }); p.onMessage.addListener((m) => done({ ok: m.ok, n: Array.isArray(m.result) ? m.result.length : typeof m.result })); p.postMessage({ id: 1, type: 'spaces', windowId: ${win} }); })`);
        assert.equal(r.ok, true, 'spaces answers the frame: ' + JSON.stringify(r));
        const st = await evalIn(b, f.sessionId, `chrome.runtime.sendMessage({ type: 'state', windowId: ${win} }).then((r) => r.ok)`);
        assert.equal(st, true, 'background.js answers the frame');
      } finally {
        await detach(b, f);
      }
      // Control: the content script of the same page (its isolated world) is refused 'spaces'
      await b.send('Runtime.enable', {}, s.sessionId);
      const ctx = await waitFor(async () => {
        const c = b.contexts.filter((x) => x.sessionId === s.sessionId && x.origin === `chrome-extension://${b.extId}` && x.auxData?.type === 'isolated').at(-1);
        assert.ok(c, 'no content script world in this page');
        return c;
      }, { timeout: 5000 });
      const refused = await evalIn(b, s.sessionId, `new Promise((done) => { const p = chrome.runtime.connect({ name: 'mega' }); p.onMessage.addListener((m) => done(m)); p.postMessage({ id: 1, type: 'spaces' }); })`, { contextId: ctx.id });
      assert.deepEqual({ ok: refused.ok, error: refused.error }, { ok: false, error: 'not allowed' });
      await esc(b, s.sessionId);
      await until(b, s.sessionId, false);
    } finally {
      await detach(b, s);
    }
  });

  await t.test('D8: on chrome://newtab no extension may draw: nothing comes out of the edge there (the toolbar icon and Option+W still open the panel)', async () => {
    // In a window of its own, so the mega tab windows are left as they are
    const nw = await b.sw('return (await chrome.windows.create({ url: "chrome://newtab/", focused: true, width: 1000, height: 700 })).id;');
    const s = await attach(b, (u) => u.startsWith('chrome://newtab') || u.startsWith('chrome://new-tab-page'));
    try {
      await b.send('Page.bringToFront', {}, s.sessionId);
      await mouse(b, s.sessionId, 'mouseMoved', 300, 300);
      await mouse(b, s.sessionId, 'mouseMoved', 2, 360);
      await sleep(900);
      assert.equal(await edgeOf(b, s.sessionId), null);
    } finally {
      await detach(b, s);
      await b.sw('await chrome.windows.remove(args[0]); return true;', nw);
      // A window opened and closed beside the mega tab windows can leave the main window on an empty new tab (the engine's own
      // handling of windows, not the drawer's): show Archive again for the next row
      await b.action('(w, ws) => showWs(w, ws)', win, id['Me · Archive']);
      await idle();
      await dropNewTabs();
    }
  });

  await t.test('D9: switched off from the setting, the open page stops drawing it and nothing is registered', async () => {
    const s = await activePage();
    try {
      await bringOut(s);
      // The setting and the unregistration land first; then Chrome refuses to drop the host permission this copy holds as a
      // required one (see the top; edge.chromium.test.js shows the same)
      await assert.rejects(setEdge({ on: false, side: 'left', size: 'drawer' }), /You cannot remove required permissions/);
      await until(b, s.sessionId, false);
      assert.deepEqual(await b.sw('return (await chrome.scripting.getRegisteredContentScripts()).map((s) => s.id);'), []);
      await mouse(b, s.sessionId, 'mouseMoved', 300, 300);
      await mouse(b, s.sessionId, 'mouseMoved', 2, 360);
      await sleep(900);
      assert.equal(await edgeOf(b, s.sessionId), null);
    } finally {
      await detach(b, s);
    }
  });
});

// The centre y of the rail's "Open panel" square (size hidden), in the page
async function openPanelY(b, s) {
  const { root } = await b.send('DOM.getDocument', { depth: -1, pierce: true }, s);
  const all = (n, fn, out = []) => {
    if (fn(n)) out.push(n);
    for (const c of [...(n.children || []), ...(n.shadowRoots || [])]) all(c, fn, out);
    return out;
  };
  const attrs = (n) => Object.fromEntries((n.attributes || []).reduce((a, v, i, arr) => (i % 2 ? a : [...a, [v, arr[i + 1]]]), []));
  const open = all(root, (n) => n.nodeName === 'BUTTON' && /\bopen\b/.test(attrs(n).class || ''))[0];
  assert.ok(open, 'the rail has its Open panel square');
  const { model } = await b.send('DOM.getBoxModel', { nodeId: open.nodeId }, s);
  return (model.content[1] + model.content[5]) / 2;
}
