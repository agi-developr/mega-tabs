'use strict';
// C67 and C68 in a real Chromium (Chrome for Testing):
//   C67  "Explain it on my canvas": an outside writer (an AI, here a plain file write) adds cards to a .canvas; they fade in one
//        by one with the camera following; cards render markdown with KaTeX formulas and mermaid diagrams (each bundle loaded
//        only when a card needs it, no network); a link card whose page is already open in a mega tab shows that mega tab with
//        that tab in front: no new tab, no reload.
//   C68  "Open in Cursor" is gone: a control opens the file in the system's default app through the host, and with a picked
//        folder (no host) there is no control. The page asks the host; these tests never let the host start a real program
//        (a spy answers `open`), and ask the real host only for refusals.
//
//   CHROME=<binary> node --test --test-concurrency=1 test/explain.chromium.test.js
//
// Files live in temp folders; the real ~/Spaces is never touched. The native host is installed into the TEST profile only.
// Screenshots (light and dark, mid-animation and finished) go to docs/ and are looked at, not only taken.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { Chromium, EXT, waitFor, sleep, stillExpr } = require('./chromium');
const { install } = require('../install-host');

const bin = process.env.CHROME;
const skip = !bin && 'CHROME is not set';
const SPACE = 'Me';
const DOCS = path.join(__dirname, '..', 'docs');

function startServer() {
  const hits = new Map();
  const server = http.createServer((req, res) => {
    const name = req.url.slice(1);
    if (name !== 'favicon.ico') hits.set(name, (hits.get(name) || 0) + 1);
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(`<!doctype html><title>${name}</title><p>${name}</p>`);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, hits, base: `http://127.0.0.1:${server.address().port}/` })));
}

async function withPrefix(b, prefix, fn) {
  const target = await waitFor(async () => {
    const { targetInfos } = await b.send('Target.getTargets');
    const x = targetInfos.find((i) => i.type === 'page' && i.url.startsWith(prefix));
    if (!x) throw new Error(`no page starting with ${prefix}`);
    return x;
  });
  const { sessionId } = await b.send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
  try {
    return await fn(sessionId);
  } finally {
    await b.send('Target.detachFromTarget', { sessionId }).catch(() => {});
  }
}

// Chrome for Testing on a copy of the extension, a temp stand-in for ~/Spaces. host: false installs no native helper.
async function start(t, { host = true, build, hash = '', before } = {}) {
  const server = await startServer();
  const ext = fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-ext-'));
  fs.cpSync(EXT, ext, { recursive: true });
  fs.rmSync(path.join(ext, 'board-data'), { recursive: true, force: true });
  const spaces = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-spaces-')));
  fs.mkdirSync(path.join(spaces, SPACE), { recursive: true });
  build?.(path.join(spaces, SPACE), spaces, server.base);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-chromium-'));
  const b = new Chromium(bin, profile, ext);
  if (host) install({ id: b.extId, manifestDir: path.join(profile, 'NativeMessagingHosts'), wrapperDir: path.join(profile, 'board-host'), spaces });
  await b.launch({ restore: 'newtab' });
  const win = await waitFor(async () => {
    const { windowWs } = await b.sw("return chrome.storage.session.get('windowWs');");
    const id = Object.keys(windowWs || {})[0];
    assert.ok(id, 'no main window assigned yet');
    return Number(id);
  });
  t.after(async () => {
    await b.kill();
    server.server.close();
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    fs.rmSync(ext, { recursive: true, force: true });
    fs.rmSync(spaces, { recursive: true, force: true });
  });
  const prepared = before ? await before({ b, win, server }) : null; // (e.g. mega tabs the Board is then opened in)
  const base = `chrome-extension://${b.extId}/board.html?space=${SPACE}`;
  await b.sw('await chrome.tabs.create({ windowId: args[0], url: args[1], active: true });', win, base + hash);
  const page = (fn) => withPrefix(b, base, async (s) => {
    await b.send('Emulation.setFocusEmulationEnabled', { enabled: true }, s);
    return fn(s);
  });
  const ev = (expr) => page(async (s) => {
    const r = await b.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, s);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  });
  const x = {
    b, win, prepared, spaces, dir: path.join(spaces, SPACE), server, base, ev, page,
    disk: (n) => fs.readFileSync(path.join(spaces, SPACE, n), 'utf8'),
    count: (sel) => ev(`document.querySelectorAll(${JSON.stringify(sel)}).length`),
    box: async (sel) => (await ev(stillExpr(sel)), JSON.parse(await ev(`(() => { const r = document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect(); return r ? JSON.stringify({ x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2 }) : 'null'; })()`))),
    click: (p) => page(async (s) => {
      await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y, button: 'none', buttons: 0 }, s);
      await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', buttons: 1, clickCount: 1 }, s);
      await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', buttons: 0, clickCount: 1 }, s);
    }),
    room: async (name) => {
      await waitFor(async () => {
        await ev(`document.querySelector('#room-${name}').click(), true`);
        assert.equal(await ev(`document.querySelector('#room-${name}').getAttribute('aria-selected')`), 'true');
      });
    },
    // Runs fn with the page in a media setting (a color scheme, reduced motion); the override lives as long as the session that set it
    inMedia: (features, fn) => page(async (s) => {
      await b.send('Emulation.setEmulatedMedia', { features }, s);
      try {
        return await fn();
      } finally {
        await b.send('Emulation.setEmulatedMedia', { features: [] }, s);
      }
    }),
    shot: (file, { width = 1200, height = 760 } = {}) => page(async (s) => {
      await b.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, s);
      const r = await b.send('Page.captureScreenshot', { format: 'png' }, s);
      await b.send('Emulation.clearDeviceMetricsOverride', {}, s);
      const png = Buffer.from(r.data, 'base64');
      fs.writeFileSync(path.join(DOCS, file), png);
      assert.equal(png.readUInt32BE(16), width);
    }),
    connected: () => waitFor(async () => assert.equal(await ev(`store?.kind`), host ? 'host' : 'folder')),
  };
  return x;
}

const T = (id, x, y, w, h, text, extra = {}) => ({ id, type: 'text', x, y, width: w, height: h, text, ...extra });
const writeCanvas = (file, doc) => fs.writeFileSync(file, JSON.stringify(doc, null, '\t'));
const readCanvas = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

// The mega tabs this explanation is about: "Reading" (the one he is on) holds source-a and the Board; "Sources" holds source-b
const megaTabs = async ({ b, win, server }) => {
  const ids = await b.sw(`
    const [win, a, bUrl] = args;
    const one = await userAction(() => createWs('Me · Reading'));
    const two = await userAction(() => createWs('Me · Sources'));
    await userAction(() => switchTo(win, two.id));
    await chrome.tabs.create({ windowId: win, url: bUrl, active: true });
    await userAction(() => switchTo(win, one.id));
    await chrome.tabs.create({ windowId: win, url: a, active: false });
    return { leads: one.id, sources: two.id };`, win, server.base + 'source-a', server.base + 'source-b');
  return ids;
};

// the open tabs, as the browser has them
const tabsNow = (x) => x.b.sw('return (await chrome.tabs.query({})).map((t) => ({ id: t.id, url: t.url || t.pendingUrl, windowId: t.windowId, active: t.active }));');
const shownWs = (x) => x.b.sw('const s = (await chrome.storage.session.get("windowWs")).windowWs; return s[args[0]];', x.win);
const timeOriginOf = (x, prefix) => withPrefix(x.b, prefix, async (s) => (await x.b.send('Runtime.evaluate', { expression: 'performance.timeOrigin', returnByValue: true }, s)).result.value);

// the camera: the viewport transform of the canvas, and where a card is on the page
const camera = (x) => x.ev(`(() => { const m = new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')).transform); return JSON.stringify([+m.e.toFixed(1), +m.f.toFixed(1), +m.a.toFixed(3)]); })()`);
const visibleIds = (x) => x.ev(`JSON.stringify([...document.querySelectorAll('.react-flow__node')].map((n) => n.getAttribute('data-id')))`).then((v) => JSON.parse(v));

// The explanation an AI would write for the Reading mega tab: 5 cards, 4 edges, written in two goes
const FORMULA = 'A lead is worth **LTV** to us:\n\n$$\\mathrm{LTV} = \\frac{\\mathrm{ARPU}}{\\text{churn}}$$\n\nwith $\\mathrm{ARPU}=\\$49$ a month and churn $c = 0.05$, one lead is worth $\\$980$.';
const FLOW = 'The call path\n\n```mermaid\nflowchart LR\n  A[Lead list] --> B{Answers?}\n  B -->|yes| C[Pitch the demo]\n  B -->|no| D[Retry tomorrow]\n```\n';
const explanation = (suffix = '') => {
  const first = [
    T('c1', 0, 0, 330, 150, '# How the Reading tab works\n\nOne list of motels, one call script, one calendar. Everything below is read from the pages in this mega tab.'),
    T('c2', 390, 0, 420, 230, FORMULA),
  ];
  const second = [
    T('c3', 0, 260, 540, 230, FLOW),
    { id: 'c4', type: 'link', x: 600, y: 280, width: 310, height: 72, url: null }, // url filled by the caller (needs the server's port)
    T('c5', 600, 400, 310, 140, '**Where it comes from**\n\nThe numbers are on the [lead list](URL-A). Open the CRM page for the calls.'),
  ];
  const edges = [
    { id: 'e1', fromNode: 'c1', fromSide: 'right', toNode: 'c2', toSide: 'left' },
    { id: 'e2', fromNode: 'c1', fromSide: 'bottom', toNode: 'c3', toSide: 'top' },
    { id: 'e3', fromNode: 'c2', fromSide: 'bottom', toNode: 'c4', toSide: 'top' },
    { id: 'e4', fromNode: 'c4', fromSide: 'bottom', toNode: 'c5', toSide: 'top' },
  ];
  return { first, second, edges, suffix };
};
const withUrls = (e, base) => ({
  ...e,
  second: e.second.map((n) => (n.id === 'c4' ? { ...n, url: base + 'source-b' } : n.id === 'c5' ? { ...n, text: n.text.replace('URL-A', base + 'source-a') } : n)),
});

// A recorder that runs in the page (a timer every 16 ms, so the timing is the page's own and not the test's round trips):
// every change of which cards are on screen or where the camera is becomes { t, ids, cam }
const record = (x) => x.ev(`(() => {
  clearInterval(window.__recT);
  window.__rec = [];
  const t0 = performance.now();
  let last = '';
  window.__recT = setInterval(() => {
    const ids = [...document.querySelectorAll('.react-flow__node')].map((n) => n.getAttribute('data-id'));
    const m = new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')).transform);
    const cam = [m.e.toFixed(1), m.f.toFixed(1), m.a.toFixed(3)].join();
    if (ids.join() + '|' + cam !== last) { last = ids.join() + '|' + cam; window.__rec.push({ t: Math.round(performance.now() - t0), ids, cam }); }
  }, 16);
  return true;
})()`);
const recorded = async (x) => JSON.parse(await x.ev('(() => { clearInterval(window.__recT); return JSON.stringify(window.__rec); })()'));
const appearedAt = (rec, id) => rec.find((r) => r.ids.includes(id))?.t;

// ---------------------------------------------------------------------------------------------------------------
// C67
// ---------------------------------------------------------------------------------------------------------------

test('C67: an outside writer\'s cards fade in one by one with the camera following; formulas and diagrams render from bundles loaded only when needed; a link card shows the tab where it is already open', { skip, timeout: 400000 }, async (t) => {
  const x = await start(t, {
    build: (dir) => {
      fs.writeFileSync(path.join(dir, 'README.md'), '# Me space\n\nNotes for the space.\n');
      writeCanvas(path.join(dir, 'Explain.canvas'), { nodes: [], edges: [] });
      writeCanvas(path.join(dir, 'Explain dark.canvas'), { nodes: [], edges: [] });
    },
    hash: '#Explain.canvas',
    before: megaTabs,
  });
  await x.connected();
  const mega = x.prepared;
  assert.equal(await shownWs(x), mega.leads, 'the Board is in the mega tab Reading');
  assert.ok((await tabsNow(x)).some((tab) => /board\.html/.test(tab.url) && tab.windowId === x.win), 'in his window');
  await waitFor(async () => assert.equal(await x.ev(`!!canvasHandle`), true), { timeout: 15000 });
  // Every request the Board page makes, from now on (a session that stays attached to it)
  const reqs = [];
  const orig = x.b.receive.bind(x.b);
  x.b.receive = (m) => (m.method === 'Network.requestWillBeSent' && reqs.push(m.params.request.url), orig(m));
  const netSession = await withPrefix(x.b, x.base, async () => null).catch(() => null);
  const { targetInfos } = await x.b.send('Target.getTargets');
  const boardTarget = targetInfos.find((i) => i.type === 'page' && i.url.startsWith(x.base));
  const { sessionId: net } = await x.b.send('Target.attachToTarget', { targetId: boardTarget.targetId, flatten: true });
  await x.b.send('Network.enable', {}, net);
  t.after(() => x.b.send('Target.detachFromTarget', { sessionId: net }).catch(() => {}));
  void netSession;
  const file = path.join(x.dir, 'Explain.canvas');
  const E = withUrls(explanation(), x.server.base);
  const all = [...E.first, ...E.second];

  await t.test('before any card needs them, neither KaTeX nor mermaid is loaded (a flat canvas pays for neither)', async () => {
    assert.equal(await x.ev('typeof globalThis.MegatabsKatex'), 'undefined');
    assert.equal(await x.ev('typeof globalThis.MegatabsMermaid'), 'undefined');
    assert.equal(await x.ev(`[...document.scripts].some((s) => /vendor\\/(katex|mermaid)\\.js$/.test(s.src))`), false);
    assert.equal(await x.ev(`[...document.scripts].some((s) => /canvas3d\\.js$/.test(s.src))`), false);
  });

  const mark = fs.statSync(file).mtimeMs;
  let story;

  await t.test('first write: two cards and an edge appear one after the other, the camera moves to them, the formula is drawn by KaTeX, mermaid is still not loaded', async () => {
    const cam0 = await camera(x);
    await record(x);
    writeCanvas(file, { nodes: E.first, edges: [E.edges[0]] });
    await waitFor(async () => assert.equal(await x.count('.react-flow__node'), 2));
    await sleep(900);
    story = await recorded(x);
    // order: c1 before c2, not both at once
    assert.ok(appearedAt(story, 'c1') !== undefined && appearedAt(story, 'c2') - appearedAt(story, 'c1') >= 100, `c1 shows, then c2: ${JSON.stringify(story.map((s) => [s.t, s.ids.join('+')]))}`);
    assert.notEqual(await camera(x), cam0, 'the camera moved');
    // KaTeX: loaded now, drew the display and the inline formulas, the money stayed money
    await waitFor(async () => assert.ok((await x.count('.cv-md .katex')) >= 4, 'formulas drawn'), { timeout: 10000 });
    assert.equal(await x.count('.cv-md .katex-display'), 1, 'one display formula');
    assert.match(await x.ev(`document.querySelector('[data-id="c2"] .katex-mathml annotation').textContent`), /\\mathrm\{LTV\} = \\frac/);
    assert.match(await x.ev(`document.querySelector('[data-id="c2"] .cv-md').textContent`), /\$/, 'an escaped dollar is still a dollar');
    assert.equal(await x.ev('typeof globalThis.MegatabsKatex'), 'object');
    assert.equal(await x.ev('typeof globalThis.MegatabsMermaid'), 'undefined', 'no card has a diagram yet');
    // the font is really there (the stylesheet names it, the file is the extension's own)
    await waitFor(async () => assert.equal(await x.ev(`document.fonts.check('16px KaTeX_Main')`), true), { timeout: 10000 });
  });

  await t.test('second write: three more cards (a diagram, a link, a note with a link) arrive in file order, 100 ms or more apart, the camera follows each, and the last view holds every card', async () => {
    writeCanvas(file, { nodes: all, edges: E.edges });
    await record(x);
    writeCanvas(file, { nodes: all, edges: E.edges });
    await waitFor(async () => assert.equal(await x.count('.react-flow__node'), 5), { timeout: 12000 });
    await sleep(900);
    const seen = await recorded(x);
    const at = (id) => appearedAt(seen, id);
    assert.ok(seen.some((r) => r.ids.length === 3) && seen.some((r) => r.ids.length === 4), `three, then four, then five cards on screen: ${JSON.stringify(seen.map((r) => r.ids.length))}`);
    assert.ok(at('c3') < at('c4') && at('c4') < at('c5'), `file order: ${JSON.stringify(['c3', 'c4', 'c5'].map(at))}`);
    assert.ok(at('c4') - at('c3') >= 100 && at('c5') - at('c4') >= 100, `one by one, not at once: ${JSON.stringify(['c3', 'c4', 'c5'].map(at))}`);
    t.diagnostic(`three cards appeared at ${JSON.stringify(['c3', 'c4', 'c5'].map(at))} ms after the write; the camera had ${new Set(seen.map((s) => s.cam)).size} positions`);
    // the camera followed: several different positions while they arrived
    const cams = new Set(seen.map((s) => s.cam));
    assert.ok(cams.size >= 4, `the camera moved while the cards arrived: ${cams.size} positions`);
    // the edges come with their cards (4 in all, none to a card that is not shown)
    await waitFor(async () => assert.equal(await x.count('.react-flow__edge'), 4));
    // at rest every card is inside the pane
    const pane = await x.box('.react-flow');
    for (const n of all) {
      const b = await x.box(`.react-flow__node[data-id="${n.id}"]`);
      assert.ok(b.x >= pane.x - 1 && b.y >= pane.y - 1 && b.x + b.w <= pane.x + pane.w + 1 && b.y + b.h <= pane.y + pane.h + 1, `${n.id} is in view: ${JSON.stringify(b)} in ${JSON.stringify(pane)}`);
    }
    // the file is what the writer wrote: five cards, nothing lost to the fade-in, nothing rewritten
    assert.equal(readCanvas(file).nodes.length, 5);
    assert.deepEqual(readCanvas(file).nodes.map((n) => n.id), ['c1', 'c2', 'c3', 'c4', 'c5']);
    assert.equal(await x.ev('canvasHandle.session.dirty'), false, 'nothing unsaved');
    assert.ok(fs.statSync(file).mtimeMs >= mark);
  });

  await t.test('the diagram: mermaid loaded when its card arrived, drew an SVG in the page\'s colors with the flowchart\'s labels; no request left the page', async () => {
    assert.equal(await x.ev('typeof globalThis.MegatabsMermaid'), 'object');
    await waitFor(async () => assert.equal(await x.count('[data-id="c3"] .cv-diagram svg'), 1), { timeout: 20000 });
    const txt = await x.ev(`document.querySelector('[data-id="c3"] .cv-diagram').textContent`);
    for (const label of ['Lead list', 'Answers?', 'Pitch the demo', 'Retry tomorrow']) assert.ok(txt.includes(label), `the diagram says ${label}: ${txt}`);
    assert.equal(await x.count('[data-id="c3"] pre'), 0, 'the source block was replaced by the picture');
    assert.ok((await x.count('[data-id="c3"] .cv-diagram svg g.node')) >= 4, 'the four nodes are drawn');
    assert.equal(await x.count('.cv-diagram-note'), 0);
    // No network: every resource the page loaded is the extension's own
    const urls = [...new Set(reqs)];
    assert.ok(urls.length >= 3, `requests seen: ${urls.length}`);
    assert.deepEqual(urls.filter((u) => !/^(chrome-extension|data|blob):/.test(u)), [], 'every request is for a file of the extension');
    assert.ok(urls.some((u) => /vendor\/mermaid\.js$/.test(u)), 'mermaid.js was fetched (from the extension)');
    assert.ok(urls.some((u) => /vendor\/katex\/fonts\/.*\.woff2$/.test(u)), 'a KaTeX font was fetched (from the extension)');
    assert.deepEqual([...x.server.hits.keys()].sort(), ['source-a', 'source-b'], 'the only pages the server was asked for are the two tabs the test opened');
  });

  await t.test('calm in light and dark: finished frames of the explanation (docs/explain-done*.png)', async () => {
    await x.inMedia([{ name: 'prefers-color-scheme', value: 'light' }], async () => {
      await sleep(400);
      await x.shot('explain-done.png');
    });
    await x.inMedia([{ name: 'prefers-color-scheme', value: 'dark' }], async () => {
      await sleep(1500); // the diagram is drawn again in the dark palette
      await waitFor(async () => assert.equal(await x.count('[data-id="c3"] .cv-diagram svg'), 1));
      assert.equal(await x.ev(`getComputedStyle(document.body).backgroundColor`), 'rgb(28, 28, 30)', 'the page is in its dark colors');
      await x.shot('explain-done-dark.png');
    });
  });

  await t.test('a link card whose page is open in another mega tab: the click shows that mega tab with that tab in front; no new tab, no reload, the Board stays loaded', async () => {
    const before = await tabsNow(x);
    const bTab = before.find((tab) => tab.url === x.server.base + 'source-b');
    assert.ok(bTab && bTab.windowId !== x.win, 'source-b is in the stash window of Sources');
    const originB = await timeOriginOf(x, x.server.base + 'source-b');
    const originBoard = await x.ev('performance.timeOrigin');
    const hitsB = x.server.hits.get('source-b');
    assert.equal(hitsB, 1);
    const a = await x.box('[data-id="c4"] a.cv-open');
    await x.click({ x: a.cx, y: a.cy });
    await waitFor(async () => assert.equal(await shownWs(x), mega.sources), { timeout: 10000 });
    const after = await tabsNow(x);
    // (the one tab the engine adds is the stash page of the mega tab he just left: its container, not a page)
    const pages = (tabs) => tabs.filter((tab) => !/\/stash\.html/.test(tab.url));
    assert.equal(pages(after).length, pages(before).length, 'no new tab');
    assert.deepEqual(pages(after).map((tab) => tab.id).sort(), pages(before).map((tab) => tab.id).sort(), 'the same tabs');
    const nowB = after.find((tab) => tab.id === bTab.id);
    assert.deepEqual([nowB.windowId, nowB.active], [x.win, true], 'the tab is in his window and in front');
    assert.equal(await timeOriginOf(x, x.server.base + 'source-b'), originB, 'source-b was not reloaded');
    assert.equal(x.server.hits.get('source-b'), hitsB, 'the server saw no second request');
    await waitFor(async () => assert.equal(await x.ev('performance.timeOrigin'), originBoard), { timeout: 5000 }); // the Board page is in the stash of Reading now, loaded
    // back on Reading, a markdown link in a card to a page that is open in the mega tab he is on: that tab comes to the front
    await x.b.sw('await userAction(() => switchTo(args[0], args[1]));', x.win, mega.leads);
    await waitFor(async () => assert.equal(await shownWs(x), mega.leads));
    await x.b.sw('const tabs = await chrome.tabs.query({ windowId: args[0] }); await chrome.tabs.update(tabs.find((x) => /board\\.html/.test(x.url)).id, { active: true });', x.win);
    const tabs1 = await tabsNow(x);
    const link = await x.box('[data-id="c5"] a');
    await x.click({ x: link.cx, y: link.cy });
    await waitFor(async () => assert.equal((await tabsNow(x)).find((tab) => /source-a/.test(tab.url)).active, true), { timeout: 10000 });
    assert.equal((await tabsNow(x)).length, tabs1.length, 'no new tab for a link in a note either');
    assert.equal(x.server.hits.get('source-a'), 1);
  });

  await t.test('a link card whose page is open nowhere opens as a new tab, as before', async () => {
    await x.b.sw('const tabs = await chrome.tabs.query({ windowId: args[0] }); await chrome.tabs.update(tabs.find((x) => /board\\.html/.test(x.url)).id, { active: true });', x.win);
    const doc = readCanvas(file);
    doc.nodes.push({ id: 'c6', type: 'link', x: 480, y: 600, width: 320, height: 72, url: x.server.base + 'source-new' });
    const n = (await tabsNow(x)).length;
    writeCanvas(file, doc);
    await waitFor(async () => assert.equal(await x.count('[data-id="c6"]'), 1), { timeout: 8000 });
    const a = await x.box('[data-id="c6"] a.cv-open');
    await x.click({ x: a.cx, y: a.cy });
    await waitFor(async () => assert.equal((await tabsNow(x)).length, n + 1), { timeout: 10000 });
    await waitFor(async () => assert.equal(x.server.hits.get('source-new'), 1));
  });

  await t.test('the mid-animation frames (docs/explain-mid*.png): the same explanation arriving into a fresh canvas, caught with three of five cards shown', async () => {
    for (const scheme of ['light', 'dark']) {
      const name = scheme === 'dark' ? 'Explain dark.canvas' : 'Explain.canvas';
      const f = path.join(x.dir, name);
      await x.inMedia([{ name: 'prefers-color-scheme', value: scheme }], async () => {
        if (scheme === 'light') {
          writeCanvas(f, { nodes: [], edges: [] });
          await waitFor(async () => assert.equal(await x.count('.react-flow__node'), 0), { timeout: 8000 });
        } else {
          await x.ev(`openCanvas('Explain dark.canvas', true), true`);
          await waitFor(async () => assert.equal(await x.ev(`canvasFile`), 'Explain dark.canvas'), { timeout: 8000 });
          await waitFor(async () => assert.equal(await x.count('.react-flow__node'), 0));
        }
        await sleep(500);
        writeCanvas(f, { nodes: all.map((n) => ({ ...n, id: `${n.id}${scheme}` })), edges: E.edges.map((e) => ({ ...e, id: e.id + scheme, fromNode: e.fromNode + scheme, toNode: e.toNode + scheme })) });
        await waitFor(async () => assert.ok((await visibleIds(x)).length >= 3), { timeout: 12000, interval: 20 });
        await x.shot(scheme === 'dark' ? 'explain-mid-dark.png' : 'explain-mid.png');
        await waitFor(async () => assert.equal(await x.count('.react-flow__node'), 5), { timeout: 12000 });
        await sleep(800);
      });
    }
  });

  await t.test('less motion: with prefers-reduced-motion every card is there at once, in view, and none fades', async () => {
    await x.inMedia([{ name: 'prefers-reduced-motion', value: 'reduce' }], async () => {
      await x.ev(`openCanvas('Explain.canvas', true), true`);
      await waitFor(async () => assert.equal(await x.ev(`canvasFile`), 'Explain.canvas'));
      const f = path.join(x.dir, 'Explain.canvas');
      writeCanvas(f, { nodes: E.first, edges: [E.edges[0]] });
      await waitFor(async () => assert.equal(await x.count('.react-flow__node'), 2), { timeout: 8000 });
      const doc = { nodes: [...E.first, ...E.second.slice(0, 2).map((n) => ({ ...n, id: n.id + 'm' }))], edges: [E.edges[0]] };
      await record(x);
      writeCanvas(f, doc);
      await waitFor(async () => assert.equal(await x.count('.react-flow__node'), 4), { timeout: 8000 });
      await sleep(300);
      const seen = await recorded(x);
      assert.ok(seen.every((s) => s.ids.length === 2 || s.ids.length === 4), `no cards in between: ${JSON.stringify(seen.map((s) => s.ids.length))}`);
      assert.equal(await x.count('.react-flow__node.cv-enter'), 0, 'nothing is marked to fade');
    });
  });
});

test('C67: a diagram that cannot be drawn keeps its source and says why; a formula that does not parse stays on screen; the elk layout (not shipped) is refused the same way', { skip, timeout: 300000 }, async (t) => {
  const x = await start(t, {
    build: (dir) => writeCanvas(path.join(dir, 'Bad.canvas'), {
      nodes: [
        T('d1', 0, 0, 360, 200, 'Broken\n\n```mermaid\nthis is not a diagram at all\n```'),
        T('d2', 400, 0, 360, 140, 'A bad formula $\\frac{1$ and a good one $x^2$.'),
        T('d3', 0, 240, 360, 220, '```mermaid\n---\nconfig:\n  layout: elk\n---\nflowchart LR\n  A --> B\n```'),
      ],
      edges: [],
    }),
    hash: '#Bad.canvas',
  });
  await x.connected();
  await waitFor(async () => assert.equal(await x.count('.react-flow__node'), 3), { timeout: 15000 });
  await waitFor(async () => assert.equal(await x.count('.cv-diagram-note'), 2), { timeout: 30000 });
  for (const id of ['d1', 'd3']) {
    assert.equal(await x.count(`[data-id="${id}"] pre code.language-mermaid`), 1, `${id}: the source is still there`);
    assert.equal(await x.count(`[data-id="${id}"] .cv-diagram svg`), 0);
    assert.match(await x.ev(`document.querySelector('[data-id="${id}"] .cv-diagram-note').textContent`), /^This diagram could not be drawn \(.+\)\.$/);
  }
  assert.match(await x.ev(`document.querySelector('[data-id="d3"] .cv-diagram-note').textContent`), /elk layout is not part of this build/);
  await waitFor(async () => assert.equal(await x.count('[data-id="d2"] .katex'), 1), { timeout: 10000 }); // the good one
  assert.equal(await x.count('[data-id="d2"] .katex-error'), 1, 'the formula that does not parse shows as an error, not a crash');
  assert.match(await x.ev(`document.querySelector('[data-id="d2"] .cv-md').textContent`), /A bad formula/);
  assert.equal(await x.count('.cv-fail'), 0, 'the room did not fall over');
  assert.equal(await x.ev(`canvasHandle.session.dirty`), false);
});

// ---------------------------------------------------------------------------------------------------------------
// C68
// ---------------------------------------------------------------------------------------------------------------

// What the page asked the storage for: `open` is answered by a spy, never forwarded (a real host would start a real app)
const spyOpen = (x) => x.ev(`(() => { window.__opened = []; const o = store.call.bind(store); window.__real = o; store.call = (t, a) => (t === 'open' ? (window.__opened.push(a), Promise.resolve({})) : o(t, a)); return true; })()`);
const opened = async (x) => JSON.parse(await x.ev('JSON.stringify(window.__opened)'));

test('C68 with the host: "Open in Cursor" is gone; Open asks the host for the system\'s own app, for notes, canvases and file cards; kinds that could run get no control; the host refuses them too', { skip, timeout: 300000 }, async (t) => {
  const x = await start(t, {
    build: (dir) => {
      fs.writeFileSync(path.join(dir, 'README.md'), '# Readme\n\nHello.\n');
      fs.mkdirSync(path.join(dir, 'Reading'));
      fs.writeFileSync(path.join(dir, 'Reading', 'MEGATAB.md'), '# How Reading works\n');
      fs.writeFileSync(path.join(dir, 'run.command'), 'echo hi\n');
      writeCanvas(path.join(dir, 'Board.canvas'), {
        nodes: [
          { id: 'f1', type: 'file', x: 0, y: 0, width: 260, height: 72, file: 'README.md' },
          { id: 'f2', type: 'file', x: 0, y: 120, width: 260, height: 72, file: 'Reading/MEGATAB.md' },
          { id: 'f3', type: 'file', x: 0, y: 240, width: 260, height: 72, file: 'photo.png' },
          { id: 'f4', type: 'file', x: 0, y: 360, width: 260, height: 72, file: 'run.command' },
          { id: 'f5', type: 'file', x: 0, y: 480, width: 260, height: 72, file: 'deep/er/file.md' },
        ],
        edges: [],
      });
    },
  });
  await x.connected();
  await spyOpen(x);

  await t.test('Notes: one Open control in the document bar; no text anywhere in the Board names Cursor', async () => {
    await waitFor(async () => assert.equal(await x.count('#open-default'), 1));
    assert.equal(await x.ev(`document.querySelector('#open-default').textContent`), 'Open');
    assert.equal(await x.ev(`document.querySelector('#open-default').title`), 'Open this file in your default app');
    assert.equal(await x.count('.doc-bar a[href^="cursor:"]'), 0);
    assert.equal(/cursor/i.test(await x.ev(`document.body.innerText + ' ' + [...document.querySelectorAll('[title],[aria-label]')].map((e) => e.title + e.getAttribute('aria-label')).join(' ')`)), false, 'no "Cursor" on the page');
    await x.ev(`document.querySelector('#open-default').click(), true`);
    await waitFor(async () => assert.deepEqual(await opened(x), [{ space: SPACE, file: 'README.md' }]));
  });

  await t.test('Canvas: file cards open in the default app (a file in a mega tab folder with its folder); a kind that could run and a path two levels down are only names', async () => {
    await x.room('canvas');
    await waitFor(async () => assert.equal(await x.count('.react-flow__node'), 5));
    assert.equal(await x.count('.cv-file[data-file="README.md"] button.cv-open'), 1, 'a top-level note still opens in Notes');
    for (const f of ['Reading/MEGATAB.md', 'photo.png']) assert.equal(await x.count(`.cv-file[data-file="${f}"] button.cv-open`), 1, f);
    for (const f of ['run.command', 'deep/er/file.md']) {
      assert.equal(await x.count(`.cv-file[data-file="${f}"] button.cv-open`), 0, `${f}: no control`);
      assert.equal(await x.count(`.cv-file[data-file="${f}"] a`), 0);
      assert.equal(await x.count(`.cv-file[data-file="${f}"] span.cv-open`), 1, `${f}: a plain name`);
    }
    assert.equal(await x.count('a[href^="cursor:"]'), 0);
    await x.ev(`document.querySelector('.cv-file[data-file="Reading/MEGATAB.md"] button.cv-open').click(), true`);
    await x.ev(`document.querySelector('.cv-file[data-file="photo.png"] button.cv-open').click(), true`);
    await waitFor(async () => assert.deepEqual((await opened(x)).slice(1), [{ space: SPACE, folder: 'Reading', file: 'MEGATAB.md' }, { space: SPACE, file: 'photo.png' }]));
  });

  await t.test('the real host: it opens nothing that could run and nothing outside the space (these are refused before any program starts)', async () => {
    // asked of the REAL host, with names that could start nothing even if a check were missing (a file that does not exist)
    const ask = (args) => x.ev(`window.__real('open', ${JSON.stringify({ space: SPACE, ...args })}).then(() => 'opened', (e) => e.code)`);
    assert.equal(await ask({ file: 'nothing.command' }), 'bad-type');
    assert.equal(await ask({ file: '../README.md' }), 'bad-name');
    assert.equal(await ask({ file: 'missing.md' }), 'gone');
    assert.equal(await ask({ file: 'README.md', folder: '..' }), 'bad-name');
    assert.equal(await x.ev(`window.__opened.length`), 3, 'the spy saw only the three clicks: nothing else reached it');
  });
});

test('C68 with a picked folder (no host): there is no Open control and a file card is a plain name', { skip, timeout: 300000 }, async (t) => {
  const x = await start(t, { host: false });
  await waitFor(async () => assert.equal(await x.count('#choose-folder'), 1), { timeout: 15000 });
  const opfs = (body) => x.ev(`(async () => { const root = await navigator.storage.getDirectory(); const spaces = await root.getDirectoryHandle('Spaces', { create: true }); const dir = async (path) => { let d = spaces; for (const p of path.split('/').filter(Boolean)) d = await d.getDirectoryHandle(p, { create: true }); return d; }; const write = async (p, text) => { const parts = p.split('/'); const name = parts.pop(); const d = await dir(parts.join('/')); const h = await d.getFileHandle(name, { create: true }); const w = await h.createWritable(); await w.write(text); await w.close(); }; ${body} })()`);
  await opfs(`
    await write('Me/README.md', '# Readme\\n\\nIn the picked folder.\\n');
    await write('Me/Board.canvas', ${JSON.stringify(JSON.stringify({ nodes: [{ id: 'f1', type: 'file', x: 0, y: 0, width: 260, height: 72, file: 'photo.png' }, { id: 'f2', type: 'file', x: 0, y: 120, width: 260, height: 72, file: 'Reading/MEGATAB.md' }, { id: 'l1', type: 'link', x: 300, y: 0, width: 260, height: 72, url: 'https://example.com/a' }], edges: [] }))});
    return true;`);
  await x.ev(`(async () => { const root = await navigator.storage.getDirectory(); const spaces = await root.getDirectoryHandle('Spaces'); window.showDirectoryPicker = async () => spaces; return true; })()`);
  await x.ev(`document.querySelector('#choose-folder').click(), true`);
  await x.connected();
  await waitFor(async () => assert.equal(await x.count('#doc .md h1'), 1), { timeout: 15000 });
  assert.equal(await x.ev('canOpen'), false);
  assert.equal(await x.count('#open-default'), 0, 'no Open control in Notes');
  await x.room('canvas');
  await waitFor(async () => assert.equal(await x.count('.react-flow__node'), 3), { timeout: 15000 });
  assert.equal(await x.count('#open-default'), 0);
  for (const f of ['photo.png', 'Reading/MEGATAB.md']) {
    assert.equal(await x.count(`.cv-file[data-file="${f}"] span.cv-open`), 1, `${f} is a plain name`);
    assert.equal(await x.count(`.cv-file[data-file="${f}"] button, .cv-file[data-file="${f}"] a`), 0);
  }
  assert.equal(await x.count('a[href^="cursor:"]'), 0);
  assert.equal(/cursor/i.test(await x.ev('document.body.innerText')), false);
  assert.equal(await x.count('.cv-link a.cv-open'), 1, 'a link card is still a link');
});
