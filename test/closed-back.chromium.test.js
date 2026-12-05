'use strict';
// C71 (Recently closed per space) and C72 (Back to the last mega tab, "+ New mega tab" on the Spaces home, no front
// matter in the panel's note view), in a real Chromium.
//
//   C71  Tabs closed while a mega tab is shown are listed under its space, newest first, up to 25, in local storage.
//        One click opens the tab again in the mega tab it was closed in. The list survives a restart of the service
//        worker (a full browser restart could not be probed here: this Chrome for Testing build does not come back up
//        on a second launch of the same profile, with any test; storage.local is what keeps the list).
//   C72  A Back control in the panel shows the mega tab shown before this one, across spaces, with no reload.
//        The Spaces home offers "+ New mega tab" for an empty space. The note view of MEGATAB.md hides its front matter.
//
// The panel page is opened as a small window (the real side panel is not scriptable); the Board host is installed for
// the TEST profile only, on a temp folder that stands in for ~/Spaces. His real Chrome and folder are never touched.
//
//   CHROME=<binary> node --test --test-concurrency=1 test/closed-back.chromium.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { Chromium, EXT, waitFor, sleep } = require('./chromium');
const { install } = require('../install-host');
const { sync } = require('../board-sync');

const bin = process.env.CHROME;
const DOCS = path.join(__dirname, '..', 'docs');

function startServer() {
  const hits = new Map();
  const server = http.createServer((req, res) => {
    const name = req.url.slice(1);
    if (name !== 'favicon.ico') hits.set(name, (hits.get(name) || 0) + 1);
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(`<!doctype html><title>Page ${name}</title><p>${name}</p>`);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, hits, base: `http://127.0.0.1:${server.address().port}/` })));
}

const evalIn = (b, s, expression) =>
  b.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, s).then((r) => {
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  });
const inPage = (b, url, expression) => b.withPage(url, (s) => evalIn(b, s, expression));

// Stops the extension's service worker the way Chrome does when it idles; the next call or event starts a new one.
// storage.session stays, the worker's own variables go.
async function restartWorker(b) {
  await b.sw('globalThis.__alive = true;');
  const { targetId } = await b.send('Target.createTarget', { url: `chrome-extension://${b.extId}/stash.html` });
  const { sessionId } = await b.send('Target.attachToTarget', { targetId, flatten: true });
  try {
    await b.send('ServiceWorker.enable', {}, sessionId);
    await b.send('ServiceWorker.stopAllWorkers', {}, sessionId);
  } finally {
    await b.send('Target.closeTarget', { targetId }).catch(() => {});
  }
  await waitFor(async () => assert.equal(await b.sw('return globalThis.__alive === true;'), false, 'the old worker is still running'), { timeout: 15000, interval: 400 });
}

test('Recently closed per space, Back to the last mega tab, + New mega tab on home, no front matter in Notes', { skip: !bin && 'CHROME is not set', timeout: 900000 }, async (t) => {
  const { server, hits, base } = await startServer();
  const ext = fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-ext-'));
  fs.cpSync(EXT, ext, { recursive: true });
  fs.rmSync(path.join(ext, 'board-data'), { recursive: true, force: true });
  const spaces = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-spaces-')));
  const mega = (space, name, text) => {
    fs.mkdirSync(path.join(spaces, space, name), { recursive: true });
    fs.writeFileSync(path.join(spaces, space, name, 'MEGATAB.md'), text);
  };
  const file = (urls, body) => `---\nurls:\n${urls.map((u) => `  - ${u}`).join('\n')}\n---\n${body}\n`;
  const HOW = 'Work the pipeline. Move each lead one step.';
  mega('Me', 'Reading', file([], `# How Reading works\n\n${HOW}`));
  mega('Lab', 'Notes', file([], 'Loose notes.'));
  fs.mkdirSync(path.join(spaces, 'Garden'));   // a folder with no mega tab: an empty space
  sync({ from: spaces, to: ext });

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-closed-back-'));
  const b = new Chromium(bin, profile, ext);
  install({ id: b.extId, manifestDir: path.join(profile, 'NativeMessagingHosts'), wrapperDir: path.join(profile, 'board-host'), spaces });
  await b.launch({ restore: 'newtab' });
  t.after(async () => {
    await b.kill();
    server.close();
    for (const d of [profile, ext, spaces]) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  });

  let win;
  const findWindow = async () => {
    win = await waitFor(async () => {
      const { windowWs } = await b.sw("return chrome.storage.session.get('windowWs');");
      const id = Object.keys(windowWs || {})[0];
      assert.ok(id, 'no main window assigned yet');
      return Number(id);
    });
  };
  await findWindow();

  const panelUrl = () => `chrome-extension://${b.extId}/sidepanel.html?window=${win}`;
  const openPanel = async () => {
    await b.sw('await chrome.windows.create({ url: args[0], type: "popup", width: 360, height: 640, focused: false });', panelUrl());
    await waitFor(() => inPage(b, panelUrl(), 'document.readyState === "complete" || Promise.reject(new Error("loading"))'));
  };
  const ui = (expr) => inPage(b, panelUrl(), expr);
  const idle = () => waitFor(async () => assert.equal(await b.sw("return !!(await chrome.storage.session.get('pendingSwitch')).pendingSwitch;"), false));
  const idOf = (name) => b.sw("return (await chrome.storage.local.get('workspaces')).workspaces.find((w) => w.name === args[0])?.id;", name);
  const shownName = () => b.sw("const s = (await chrome.storage.session.get('windowWs')).windowWs; const w = (await chrome.storage.local.get('workspaces')).workspaces; return w.find((x) => x.id === s[args[0]])?.name;", win);
  const show = async (name) => {
    await b.action('(id) => showWs(' + win + ', id)', await idOf(name));
    await idle();
    assert.equal(await shownName(), name);
  };
  const mainTabs = () => b.sw('return (await chrome.tabs.query({ windowId: args[0] })).map((t) => ({ id: t.id, url: t.url || t.pendingUrl, status: t.status }));', win);
  const open = async (page) => {
    await b.sw('await chrome.tabs.create({ windowId: args[0], url: args[1], active: true });', win, base + page);
    await waitFor(async () => assert.ok((await mainTabs()).some((x) => x.url === base + page && x.status === 'complete'), `${page} not loaded`));
  };
  const closeTab = async (page) => {
    await b.sw('await chrome.tabs.remove(args[0]);', (await mainTabs()).find((x) => x.url === base + page).id);
    await waitFor(async () => assert.ok(!(await mainTabs()).some((x) => x.url === base + page), `${page} still open`));
  };
  // What the background keeps: { space: [{ mega, url }] }, newest first
  const closedLists = async () => {
    const all = await b.sw('return megaClosedAll();');
    return Object.fromEntries(Object.entries(all).map(([space, list]) => [space, list.map((e) => `${e.mega}: ${e.url.slice(base.length)}`)]));
  };
  const view = async () => JSON.parse(await ui(`JSON.stringify((() => { const s = document.querySelector('section.space:not(.open)'); return {
    head: s?.querySelector('.space-head span')?.textContent,
    current: [...(s?.querySelectorAll('.mega.current .name') || [])].map((r) => r.textContent),
    closedHead: s?.querySelector('.closed h2')?.textContent || null,
    closed: [...(s?.querySelectorAll('.closed-row') || [])].map((r) => r.querySelector('.ct').textContent + ' | ' + r.querySelector('.cm').textContent),
    back: s?.querySelector('.mode-bar .back')?.title || null,
  }; })())`));
  const clickSpace = async (space) => {
    await ui(`[...document.querySelectorAll('#rail .swap[data-space]')].find((i) => i.dataset.space === ${JSON.stringify(space)}).click(), true`);
    await waitFor(async () => assert.equal((await view()).head, space));
    await idle();
  };
  const png = async (name, { scheme = 'light', url = panelUrl(), width = 360, height = 640, blur = true } = {}) => b.withPage(url, async (s) => {
    await b.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false }, s);
    await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] }, s);
    try {
      if (blur) await evalIn(b, s, 'document.activeElement?.blur(), true');
      await sleep(400);
      const shot = await b.send('Page.captureScreenshot', { format: 'png' }, s);
      fs.mkdirSync(DOCS, { recursive: true });
      fs.writeFileSync(path.join(DOCS, name), Buffer.from(shot.data, 'base64'));
    } finally {
      await b.send('Emulation.setEmulatedMedia', { features: [] }, s);
      await b.send('Emulation.clearDeviceMetricsOverride', {}, s);
    }
  });

  await openPanel();   // the first run seeds the starter space (Me with four mega tabs); the files add Lab
  await waitFor(async () => {
    const n = (await b.sw("return (await chrome.storage.local.get('workspaces')).workspaces.map((w) => w.name);"));
    for (const x of ['Me · Reading', 'Me · Archive', 'Me · Writing', 'Lab · Notes']) assert.ok(n.includes(x), `${x} missing in ${n}`);
  });

  // ---------------------------------------------------------------- C71

  await t.test('C71: tabs closed in two spaces are listed per space, newest first, each with the mega tab it was closed in', async () => {
    await show('Me · Reading');
    await open('keep');   // stays open in Reading through everything below: it must never reload
    await open('l1');
    await open('l2');
    await sleep(700);     // what each tab is, is written down a moment after it loads
    await closeTab('l1');
    await closeTab('l2');
    await show('Me · Archive');
    await open('c1');
    await sleep(700);
    await closeTab('c1');
    await show('Lab · Notes');
    await open('n1');
    await sleep(700);
    await closeTab('n1');
    // Tabs that moved because a mega tab was switched are not "closed": only the four we closed are there
    assert.deepEqual(await closedLists(), {
      Me: ['Archive: c1', 'Reading: l2', 'Reading: l1'],
      Lab: ['Notes: n1'],
    });
    const stored = await b.sw("return (await chrome.storage.local.get('megaClosed')).megaClosed;");
    assert.equal(stored.length, 4);
    assert.ok(stored.every((e) => e.title.startsWith('Page ')), 'the page title is kept: ' + JSON.stringify(stored));
    assert.deepEqual(b.errors, [], 'unhandled errors in the service worker');
  });

  await t.test('C71: not recorded: a page that is not http(s)', async () => {
    const before = JSON.stringify(await closedLists());
    // A page of ours and a plain new tab are not kept
    await b.sw('const t = await chrome.tabs.create({ windowId: args[0], url: args[1] }); await new Promise((r) => setTimeout(r, 900)); await chrome.tabs.remove(t.id);', win, `chrome-extension://${b.extId}/stash.html?x`);
    await sleep(400);
    assert.equal(JSON.stringify(await closedLists()), before, 'an extension page was written down');
  });

  await t.test('C71: the list survives a restart of the service worker; a tab closed after the worker woke up is still known', async () => {
    await open('n2');
    await sleep(900);   // the record of what the tab is reaches storage.session
    await restartWorker(b);
    await waitFor(async () => assert.equal(await b.sw('return typeof megaClosedAll;'), 'function'));
    assert.deepEqual((await closedLists()).Me, ['Archive: c1', 'Reading: l2', 'Reading: l1'], 'the list is back');
    await closeTab('n2');
    await waitFor(async () => assert.deepEqual((await closedLists()).Lab, ['Notes: n2', 'Notes: n1']));
  });

  await t.test('C71: the panel lists them under the space shown; one click opens the tab in its own mega tab; the other tabs are not reloaded', async () => {
    await clickSpace('Me');
    await waitFor(async () => assert.deepEqual((await view()).current, ['Archive']));   // its last used mega tab
    const v = await view();
    assert.equal(v.closedHead, 'Recently closed');
    assert.deepEqual(v.closed, ['Page c1 | Archive', 'Page l2 | Reading', 'Page l1 | Reading']);
    await png('closed-back-panel.png');
    await png('closed-back-panel-dark.png', { scheme: 'dark' });
    const keepOrigin = await inPage(b, base + 'keep', 'performance.timeOrigin');   // keep is in Reading, parked in its stash window now
    const before = new Map(hits);
    await ui(`[...document.querySelectorAll('.closed-row')].find((r) => r.querySelector('.ct').textContent === 'Page l1').click(), true`);
    await waitFor(async () => assert.equal(await shownName(), 'Me · Reading'), { timeout: 15000 });
    await idle();
    await waitFor(async () => assert.ok((await mainTabs()).some((x) => x.url === base + 'l1' && x.status === 'complete')));
    const urls = (await mainTabs()).map((x) => x.url);
    assert.ok(urls.includes(base + 'keep'), 'Reading kept its own tab');
    assert.equal(await inPage(b, base + 'keep', 'performance.timeOrigin'), keepOrigin, 'the other tab of Reading was not reloaded');
    assert.equal(hits.get('l1'), before.get('l1') + 1, 'only the reopened page was fetched');
    for (const k of ['keep', 'l2', 'c1']) assert.equal(hits.get(k), before.get(k), `${k} was fetched again`);
    assert.deepEqual((await closedLists()).Me, ['Archive: c1', 'Reading: l2'], 'the row went');
    await waitFor(async () => assert.deepEqual((await view()).closed, ['Page c1 | Archive', 'Page l2 | Reading']));
  });

  await t.test('C71: more than 25 for a space keeps the newest 25; a mega tab that is deleted has no rows', async () => {
    await b.sw(`
      const { workspaces } = await chrome.storage.local.get('workspaces');
      const ws = workspaces.find((w) => w.name === 'Me · Writing').id;
      const list = Array.from({ length: 30 }, (_, i) => ({ id: 'x' + i, ws, url: 'https://x.test/' + i, title: 'T' + i, at: i }));
      await chrome.storage.local.set({ megaClosed: list });
    `);
    // The next real close trims the stored list
    await open('t1');
    await sleep(700);
    await closeTab('t1');
    await waitFor(async () => assert.equal((await b.sw("return (await chrome.storage.local.get('megaClosed')).megaClosed.filter((e) => e.url.startsWith('https://x.test/')).length;")), 24));
    const all = await b.sw('return megaClosedAll();');
    assert.equal(all.Me.length, 25, 'the space shows 25');
    assert.equal(all.Me[0].url, base + 't1', 'newest first');
    // The panel shows the first five and "Show all 25"
    await waitFor(async () => assert.equal((await view()).closed.length, 5));
    assert.equal(await ui("document.querySelector('.closed-more')?.textContent"), 'Show all 25');
    await ui("document.querySelector('.closed-more').click(), true");
    await waitFor(async () => assert.equal((await view()).closed.length, 25));
    await ui("document.querySelector('.closed-more').click(), true");
    await waitFor(async () => assert.equal((await view()).closed.length, 5));
    // A row of a mega tab that is gone is not shown
    await b.sw("const { megaClosed } = await chrome.storage.local.get('megaClosed'); await chrome.storage.local.set({ megaClosed: [{ id: 'orphan', ws: 'gone', url: 'https://x.test/orphan', title: 'Orphan', at: 99 }, ...megaClosed] });");
    assert.ok(!(await b.sw('return megaClosedAll();')).Me.some((e) => e.id === 'orphan'), 'a deleted mega tab has no rows');
    assert.ok(!JSON.stringify(await b.sw('return megaClosedAll();')).includes('orphan'));
    await b.sw("await chrome.storage.local.remove('megaClosed');");
  });

  // ---------------------------------------------------------------- C72

  await t.test('C72: Back shows the mega tab shown before, across spaces, with no reload; it is not offered with nowhere to go back to', async () => {
    // A new browser session has no previous mega tab (prevWs lives in storage.session): no Back
    await b.sw("await chrome.storage.session.remove('prevWs');");
    await waitFor(async () => assert.equal((await view()).back, null, 'no previous mega tab, no Back'));
    await show('Me · Reading');
    await open('bk');
    const origin = await inPage(b, base + 'bk', 'performance.timeOrigin');
    const before = new Map(hits);
    await clickSpace('Lab');   // A (Me · Reading) to B (Lab · Notes), another space
    await waitFor(async () => assert.equal(await shownName(), 'Lab · Notes'));
    await waitFor(async () => assert.equal((await view()).back, 'Back to Me · Reading'));
    await png('closed-back-back.png');
    await ui("document.querySelector('.mode-bar .back').click(), true");
    await waitFor(async () => assert.equal(await shownName(), 'Me · Reading'), { timeout: 15000 });
    await idle();
    assert.equal(await inPage(b, base + 'bk', 'performance.timeOrigin'), origin, 'the page was not reloaded');
    assert.deepEqual(new Map(hits), before, 'no page was fetched again');
    await waitFor(async () => assert.equal((await view()).back, 'Back to Lab · Notes'), { timeout: 8000 });   // and Back goes forth again
    assert.deepEqual(b.errors, [], 'unhandled errors in the service worker');
  });

  await t.test('C72: the Spaces home offers "+ New mega tab" for an empty space; a typed name makes it and shows it', async () => {
    const homeUrl = `chrome-extension://${b.extId}/home.html?window=${win}`;
    await b.sw('await chrome.tabs.create({ windowId: args[0], url: args[1], active: true });', win, homeUrl);
    await waitFor(() => inPage(b, homeUrl, 'document.querySelector(\'.tile[data-space="Garden"]\') ? true : Promise.reject(new Error("no tile"))'));
    await inPage(b, homeUrl, `document.querySelector('.tile[data-space="Garden"]').click(), true`);
    await waitFor(async () => assert.equal(await inPage(b, homeUrl, "document.getElementById('choose').hidden"), false));
    assert.equal(await inPage(b, homeUrl, "document.querySelector('#choose p').textContent"), 'No mega tabs yet.');
    assert.equal(await inPage(b, homeUrl, "document.querySelector('#choose .add-mega').textContent"), '+ New mega tab');
    assert.ok(!(await b.sw("return (await chrome.storage.local.get('workspaces')).workspaces.map((w) => w.name);")).some((n) => n.startsWith('Garden')), 'choosing the space made nothing');
    await inPage(b, homeUrl, "document.querySelector('#choose .add-mega').click(), true");
    await waitFor(async () => assert.equal(await inPage(b, homeUrl, "!!document.querySelector('#choose input.inline')"), true));
    await png('closed-back-home-empty.png', { url: homeUrl, width: 900, height: 560, blur: false });
    await inPage(b, homeUrl, "(() => { const i = document.querySelector('#choose input.inline'); i.value = 'Plan'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); return true; })()");
    await waitFor(async () => assert.equal(await shownName(), 'Garden · Plan'), { timeout: 15000 });
    await idle();
    await waitFor(async () => assert.ok(!(await b.sw('return (await chrome.tabs.query({})).some((t) => t.url === args[0]);', homeUrl)), 'the home tab closes'));
    assert.deepEqual(b.errors, [], 'unhandled errors in the service worker');
  });

  await t.test('C72: the note view hides the front matter of MEGATAB.md; editing still shows the file as it is', async () => {
    await show('Me · Reading');
    await waitFor(async () => assert.equal((await view()).head, 'Me'));
    await ui("document.querySelector('.mode.notes').click(), true");
    const frameEval = (expr) => ui(`(() => { const f = document.getElementById('notes-frame'); return (async () => { const w = f.contentWindow, d = f.contentDocument; return ${expr}; })(); })()`);
    await waitFor(async () => assert.match(await frameEval("d.querySelector('#doc')?.innerText || ''"), /Work the pipeline\./), { timeout: 15000 });
    const text = await frameEval("d.querySelector('#doc .md')?.innerText || ''");
    assert.ok(!/urls\s*:/.test(text), `a urls: line is shown: ${JSON.stringify(text)}`);
    assert.ok(!/^---/m.test(text) && !(await frameEval("!!d.querySelector('#doc .md hr')")), 'no rule from the front matter');
    assert.equal(await frameEval("d.querySelectorAll('#doc .md h1, #doc .md h2').length > 0"), true, 'the heading of the note is there');
    await png('closed-back-notes.png');
    await png('closed-back-notes-dark.png', { scheme: 'dark' });
    await frameEval("d.getElementById('mode').click(), true");
    await waitFor(async () => assert.match(await frameEval("d.querySelector('#doc textarea')?.value || ''"), /^---\nurls:/), { timeout: 8000 });
    await frameEval("d.getElementById('mode').click(), true");
    await ui("document.querySelector('.mode.tabs').click(), true");
  });
});
