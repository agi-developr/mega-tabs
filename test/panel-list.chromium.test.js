'use strict';
// Island 2a, the panel list, in a real Chromium (decided 12-04, answers § b: "notes first, pages below, one list"; closed
// pages fold to one "N closed" row; no extra lines per page). Behind the panel switch: Edge reveal on at size drawer.
//
//   L1  Switch off: the panel's markup is the old head's markup, byte for byte (the old sidepanel.js/.html, from commit
//       5db06b7, sit beside the new ones in the same copy and draw the same state).
//   L2  Switch on: under the open mega tab, its notes, then its pages, then "1 closed"; MEGATAB.md and the other mega
//       tab's notes are not in it. Control: the old head, same state, same switch, draws no such list.
//   L3  A real click on "1 closed" opens the fold: the closed page follows it as one row.
//   L4  A real click on a page row brings that tab to the front of the window.
//   L5  The same list in the panel slid out of the left edge of a web page (size drawer), brought out by the pointer.
//
// The Board host is installed for the TEST profile only, on a temp folder standing in for ~/Spaces. Screenshots go to
// shots/panel-list/.
//
//   CHROME=<binary> node --test --test-concurrency=1 test/panel-list.chromium.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { Chromium, EXT, waitFor, sleep } = require('./chromium');
const { install } = require('../install-host');
const { sync } = require('../board-sync');

const bin = process.env.CHROME;
const SHOTS = path.join(__dirname, '..', 'shots', 'panel-list');
const OLD = '5db06b7';   // the head before Island 2a

function startServer() {
  const server = http.createServer((req, res) => {
    const name = req.url.slice(1) || 'index';
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    const title = { priorities: 'Priorities of imaging AI', papers: 'Papers on CT triage', gone: 'An old search' }[name] || name;
    res.end(`<!doctype html><meta charset="utf-8"><title>${title}</title>
<style>body{margin:0;font:17px/1.6 Georgia,serif;color:#222;background:#fff}main{max-width:620px;margin:60px auto;padding:0 24px}h1{font-size:34px}</style>
<main><h1>${title}</h1><p>A page that stays open for a week is part of the room, not a tab to hunt for.</p></main>`);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}/` })));
}

const evalIn = (b, s, expression) =>
  b.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, s).then((r) => {
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  });
const mouse = (b, s, type, x, y, extra = {}) => b.send('Input.dispatchMouseEvent', { type, x, y, button: 'none', buttons: 0, ...extra }, s);
const click = async (b, s, x, y) => {
  await mouse(b, s, 'mouseMoved', x, y);
  await mouse(b, s, 'mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 1 });
  await mouse(b, s, 'mouseReleased', x, y, { button: 'left', buttons: 0, clickCount: 1 });
};
async function attach(b, match, type = 'page') {
  const t = await waitFor(async () => {
    const { targetInfos } = await b.send('Target.getTargets');
    const x = targetInfos.find((i) => i.type === type && match(i.url));
    if (!x) throw new Error(type + ' not found');
    return x;
  });
  const { sessionId } = await b.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
  return sessionId;
}

test('Panel list: notes, then pages, then "N closed" under the open mega tab, behind the panel switch', { skip: !bin && 'CHROME is not set', timeout: 600000 }, async (t) => {
  const { server, base } = await startServer();
  const ext = fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-list-ext-'));
  fs.cpSync(EXT, ext, { recursive: true, filter: (src) => path.basename(src) !== 'board-data' });
  // The old head's panel beside the new one: same extension, same state, its own two files
  const git = (spec) => execFileSync('git', ['show', spec], { cwd: path.join(__dirname, '..'), maxBuffer: 1 << 24 });
  fs.writeFileSync(path.join(ext, 'sidepanel-old.js'), git(`${OLD}:extension/sidepanel.js`));
  fs.writeFileSync(path.join(ext, 'sidepanel-old.html'), String(git(`${OLD}:extension/sidepanel.html`)).replace('src="sidepanel.js"', 'src="sidepanel-old.js"'));
  // Pages on 127.0.0.1 may hold the edge (Chrome's own <all_urls> question cannot be answered by a test)
  const mf = path.join(ext, 'manifest.json');
  const m = JSON.parse(fs.readFileSync(mf, 'utf8'));
  m.host_permissions = ['http://127.0.0.1/*'];
  m.optional_host_permissions = ['http://127.0.0.1/*'];
  fs.writeFileSync(mf, JSON.stringify(m));

  const spaces = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-list-spaces-')));
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(spaces, rel)), { recursive: true }); fs.writeFileSync(path.join(spaces, rel), text); };
  put('Lab/Research/MEGATAB.md', '---\nurls:\n---\nRead the market, then decide.\n');
  put('Lab/Research/plan.md', '# The plan\n\nThree gates.\n');
  put('Lab/Research/sources.md', '# Sources to read\n\nPapers.\n');
  put('Lab/Ideas/MEGATAB.md', '---\nurls:\n---\nLoose ideas.\n');
  put('Lab/Ideas/not-here.md', '# Not in Research\n');
  sync({ from: spaces, to: ext });

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-list-profile-'));
  const b = new Chromium(bin, profile, ext);
  install({ id: b.extId, manifestDir: path.join(profile, 'NativeMessagingHosts'), wrapperDir: path.join(profile, 'board-host'), spaces });
  await b.launch({ restore: 'newtab' });
  t.after(async () => {
    await b.kill();
    server.close();
    for (const d of [profile, ext, spaces]) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  });

  const win = await waitFor(async () => {
    const { windowWs } = await b.sw("return chrome.storage.session.get('windowWs');");
    const id = Object.keys(windowWs || {})[0];
    assert.ok(id, 'no main window assigned yet');
    return Number(id);
  });
  const idle = () => waitFor(async () => assert.equal(await b.sw("return !!(await chrome.storage.session.get('pendingSwitch')).pendingSwitch;"), false));
  const idOf = (name) => b.sw("return (await chrome.storage.local.get('workspaces')).workspaces.find((w) => w.name === args[0])?.id;", name);
  const mainTabs = () => b.sw('return (await chrome.tabs.query({ windowId: args[0] })).map((t) => ({ id: t.id, url: t.url || t.pendingUrl, status: t.status, active: t.active }));', win);
  const open = async (page) => {
    await b.sw('await chrome.tabs.create({ windowId: args[0], url: args[1], active: true });', win, base + page);
    await waitFor(async () => assert.ok((await mainTabs()).some((x) => x.url === base + page && x.status === 'complete'), `${page} not loaded`));
  };

  // The one-time "your other tabs are kept" line (C75 F9, after the old head) counts as read, so L1 compares the list alone
  await b.sw('await chrome.storage.local.set({ megaKeptSeen: true }); return 1;');
  const newUrl = `chrome-extension://${b.extId}/sidepanel.html?window=${win}`;
  const oldUrl = `chrome-extension://${b.extId}/sidepanel-old.html?window=${win}`;
  for (const url of [newUrl, oldUrl]) {
    await b.sw('await chrome.windows.create({ url: args[0], type: "popup", width: 360, height: 700, focused: false });', url);
    await waitFor(() => b.withPage(url, (s) => evalIn(b, s, 'document.readyState === "complete" || Promise.reject(new Error("loading"))')));
  }
  const ui = (url, expr) => b.withPage(url, (s) => evalIn(b, s, expr));
  await waitFor(async () => assert.ok(await idOf('Lab · Research'), 'the Research mega tab is not made from its file'));

  // The state: Lab · Research shown, two pages open, one closed in it
  await b.action('(id) => showWs(' + win + ', id)', await idOf('Lab · Research'));
  await idle();
  await open('priorities');
  await open('papers');
  await open('gone');
  await sleep(800);   // what each tab is, is written down a moment after it loads
  await b.sw('await chrome.tabs.remove(args[0]);', (await mainTabs()).find((x) => x.url === base + 'gone').id);
  await waitFor(async () => assert.equal((await b.sw('return megaClosedAll();')).Lab?.length, 1));
  // The new-tab page the window started with goes, so the pages are the two we opened
  for (const x of await mainTabs()) if (!x.url.startsWith('http')) await b.sw('await chrome.tabs.remove(args[0]);', x.id);
  await b.sw('const [t] = await chrome.tabs.query({ windowId: args[0], url: args[1] }); await chrome.tabs.update(t.id, { active: true });', win, base + 'priorities');

  const markup = (url) => ui(url, `document.getElementById('spaces').outerHTML`);
  // Both pages settle on the same state: compared until two reads in a row agree (the panel redraws on storage and tabs)
  const settled = async (url) => {
    let last = null;
    return waitFor(async () => {
      const now = await markup(url);
      const same = now === last;
      last = now;
      assert.ok(same && now.includes('Research'), 'still drawing');
      return now;
    }, { timeout: 15000, interval: 500 });
  };

  await t.test('L1: switch off, the panel draws exactly what the old head draws', async () => {
    const edge = await b.sw("return (await chrome.storage.local.get('megaEdge')).megaEdge ?? null;");
    assert.ok(!edge || edge.size !== 'drawer' || !edge.on, 'the switch is off at the start: ' + JSON.stringify(edge));
    const [now, old] = [await settled(newUrl), await settled(oldUrl)];
    assert.ok(old.includes('class="closed"'), 'the old head shows Recently closed for this state');
    assert.ok(!now.includes('mega-list'), 'no list with the switch off');
    assert.equal(now, old, 'switch off: the markup differs from the old head');
  });

  // The switch as Settings sets it: the edge script is registered and put into the open pages too
  await b.sw("return MEGA_OPS.setEdge({ on: true, side: 'left', size: 'drawer' });");

  const listOf = (url) => ui(url, `JSON.stringify([...document.querySelectorAll('.mega-list .item')].map((n) => n.className.replace('item ', '') + ':' + n.textContent))`).then(JSON.parse);

  await t.test('L2: switch on, notes, then pages, then "1 closed"; the old head draws no list (control)', async () => {
    const items = await waitFor(async () => {
      const x = await listOf(newUrl);
      assert.deepEqual(x, ['note:The plan', 'note:Sources to read', 'page active:Priorities of imaging AI', 'page:Papers on CT triage', 'fold:1 closed']);
      return x;
    }, { timeout: 15000, interval: 300 });
    assert.equal(items.length, 5);
    // the list sits right under the current mega tab's row, and nothing else is drawn per page
    assert.equal(await ui(newUrl, `document.querySelector('.mega.current').nextElementSibling.classList.contains('mega-list')`), true);
    assert.equal(await ui(newUrl, `[...document.querySelectorAll('.mega-list .item.page')].every((n) => n.children.length === 1)`), true);
    assert.equal(await ui(newUrl, `!!document.querySelector('section.closed') || !!document.querySelector('.how')`), false, 'Recently closed or the how line still drawn');
    // control: the old head under the same switch
    await settled(oldUrl);
    assert.deepEqual(await listOf(oldUrl), [], 'the old head has a list?');
  });

  const shot = async (url, file, fn) => b.withPage(url, async (s) => {
    await b.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 700, deviceScaleFactor: 2, mobile: false }, s);
    try {
      if (fn) await fn(s);
      await sleep(400);
      const r = await b.send('Page.captureScreenshot', { format: 'png' }, s);
      fs.mkdirSync(SHOTS, { recursive: true });
      fs.writeFileSync(path.join(SHOTS, file), Buffer.from(r.data, 'base64'));
    } finally {
      await b.send('Emulation.clearDeviceMetricsOverride', {}, s);
    }
  });
  const centre = (s, sel) => evalIn(b, s, `(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);

  await t.test('L3: a real click on "1 closed" opens the fold; the closed page follows it as one row', async () => {
    await shot(newUrl, 'l2-list.png');
    await shot(newUrl, 'l3-fold-open.png', async (s) => {
      const c = await centre(s, '.item.fold');
      await click(b, s, c.x, c.y);
      await waitFor(async () => assert.deepEqual((await listOf(newUrl)).slice(-2), ['fold:1 closed', 'closed-page:An old search']));
      await evalIn(b, s, 'document.activeElement?.blur(), true');
    });
    await shot(oldUrl, 'l2-control-old-head.png');
  });

  await t.test('L4: a real click on a page row brings that tab to the front', async () => {
    await b.withPage(newUrl, async (s) => {
      const c = await centre(s, '.item.page:not(.active)');
      await click(b, s, c.x, c.y);
    });
    await waitFor(async () => assert.equal((await mainTabs()).find((x) => x.active)?.url, base + 'papers'));
    await waitFor(async () => assert.equal((await listOf(newUrl))[2], 'page:Priorities of imaging AI'));
  });

  await t.test('L5: the same list in the panel slid out of the left edge of the page', async () => {
    const s = await attach(b, (u) => u === base + 'papers');
    try {
      await b.send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 760, deviceScaleFactor: 1, mobile: false }, s);
      await b.send('Page.bringToFront', {}, s);
      await sleep(600);
      await mouse(b, s, 'mouseMoved', 600, 300);
      await mouse(b, s, 'mouseMoved', 2, 300);
      const frameUrl = (u) => u.startsWith(`chrome-extension://${b.extId}/sidepanel.html`) && u.includes('drawer=1');
      const f = await attach(b, frameUrl, 'iframe');
      const items = await waitFor(async () => {
        const x = JSON.parse(await evalIn(b, f, `JSON.stringify([...document.querySelectorAll('.mega-list .item')].map((n) => n.className.replace('item ', '') + ':' + n.textContent))`));
        assert.equal(x.length, 5, JSON.stringify(x));
        return x;
      }, { timeout: 10000, interval: 300 });
      assert.deepEqual(items.slice(0, 2), ['note:The plan', 'note:Sources to read']);
      assert.equal(items[4], 'fold:1 closed');
      await mouse(b, s, 'mouseMoved', 120, 300);   // the pointer rests over the drawer, so it stays out
      await sleep(500);
      const r = await b.send('Page.captureScreenshot', { format: 'png' }, s);
      fs.mkdirSync(SHOTS, { recursive: true });
      fs.writeFileSync(path.join(SHOTS, 'l5-drawer.png'), Buffer.from(r.data, 'base64'));
    } finally {
      await b.send('Emulation.clearDeviceMetricsOverride', {}, s).catch(() => {});
    }
    assert.deepEqual(b.errors, [], 'unhandled errors in the service worker');
  });
});
