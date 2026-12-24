'use strict';
// in a real Chromium: a mega tab the user is not in is discarded after the set minutes, the Back target
// and the shown mega tab stay loaded, and a discarded tab loads again when the user switches back to its mega tab.
// The one-minute alarm is real (it is created, and read back); the wait is shortened by back-dating the time the
// mega tab left the screen, then running the alarm's tick in the service worker.
//
//   CHROME=<binary> node --test --test-concurrency=1 test/megaunload.chromium.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { Chromium, EXT, waitFor } = require('./chromium');

const bin = process.env.CHROME;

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

test('unload: discarded after the time, Back and shown stay loaded, the tab loads again on switch', { skip: !bin && 'CHROME is not set', timeout: 300000 }, async (t) => {
  const { server, hits, base } = await startServer();
  const ext = fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-ext-'));
  fs.cpSync(EXT, ext, { recursive: true });
  fs.rmSync(path.join(ext, 'board-data'), { recursive: true, force: true });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-unload-'));
  const b = new Chromium(bin, profile, ext);
  await b.launch({ restore: 'newtab' });
  t.after(async () => {
    await b.kill();
    server.close();
    for (const d of [profile, ext]) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  });

  const win = await waitFor(async () => {
    const { windowWs } = await b.sw("return chrome.storage.session.get('windowWs');");
    const id = Object.keys(windowWs || {})[0];
    assert.ok(id, 'no main window assigned yet');
    return Number(id);
  });
  const idle = () => waitFor(async () => assert.equal(await b.sw("return !!(await chrome.storage.session.get('pendingSwitch')).pendingSwitch;"), false));
  const mk = async (name) => (await b.sw('return (await createWs(args[0])).id;', name));
  const first = (await b.sw("return (await chrome.storage.local.get('workspaces')).workspaces[0].id;"));
  const B = await mk('Probe · B');
  const C = await mk('Probe · C');
  const show = async (id) => { await b.action('(id) => showWs(' + win + ', id)', id); await idle(); };
  const mainTabs = () => b.sw('return (await chrome.tabs.query({ windowId: args[0] })).map((t) => ({ id: t.id, url: t.url || t.pendingUrl, status: t.status, discarded: t.discarded }));', win);
  const openIn = async (page) => {
    await b.sw('await chrome.tabs.create({ windowId: args[0], url: args[1], active: true });', win, base + page);
    await waitFor(async () => assert.ok((await mainTabs()).some((x) => x.url === base + page && x.status === 'complete'), `${page} not loaded`));
  };
  // The state of a page's tab wherever it is (shown window or stash window)
  const tabOf = (page) => b.sw('return (await chrome.tabs.query({})).filter((t) => (t.url || t.pendingUrl) === args[0]).map((t) => ({ id: t.id, discarded: t.discarded, status: t.status, windowId: t.windowId }))[0];', base + page);

  // One real page in each of A (the first mega tab), B and C; C is shown at the end, B was shown before it
  await openIn('a-page');
  await show(B); await openIn('b-page');
  await show(C); await openIn('c-page');
  await show(first);          // A shown again; C is the Back target; B and C wait in stashes
  await show(C);              // C shown, A is Back target, B has been out of sight since the switch above
  assert.equal((await tabOf('b-page')).discarded, false);

  // Off by default: the tick does nothing even with ancient times
  await b.sw("await chrome.storage.session.set({ stashedAt: { [args[0]]: 1, [args[1]]: 1, [args[2]]: 1 } }); await megaUnloadTick();", first, B, C);
  assert.equal((await tabOf('a-page')).discarded, false, 'discarded while the setting is off');

  // Switch it on through the port op the panel will use; the alarm exists and fires every minute
  assert.equal((await b.sw('return (await MEGA_OPS.megaUnload({ minutes: 10 })).minutes;')), 10);
  const alarm = await b.sw("return chrome.alarms.get('megaUnload');");
  assert.equal(alarm.periodInMinutes, 1);

  // 9 minutes: nothing. 11 minutes: B (not shown, not Back) goes; A is the Back target and C is shown.
  const age = (m) => b.sw("const now = Date.now(); await chrome.storage.session.set({ stashedAt: { [args[0]]: now - args[3] * 60000, [args[1]]: now - args[3] * 60000, [args[2]]: now - args[3] * 60000 }, megaSeenAt: {} }); await megaUnloadTick();", first, B, C, m);
  await age(9);
  assert.equal((await tabOf('b-page')).discarded, false, 'discarded too early');
  await age(11);
  const bTab = await waitFor(async () => { const x = await tabOf('b-page'); assert.equal(x.discarded, true, 'B not discarded'); return x; });
  assert.equal((await tabOf('a-page')).discarded, false, 'the Back target was discarded');
  assert.equal((await tabOf('c-page')).discarded, false, 'the shown mega tab was discarded');
  const before = hits.get('b-page');

  // Back to B: its tab loads again (a new fetch), nothing else moved
  await show(B);
  await waitFor(async () => {
    const x = await tabOf('b-page');
    assert.equal(x.discarded, false);
    assert.equal(x.windowId, win, 'B is not in his window');
  });
  await waitFor(async () => assert.ok(hits.get('b-page') > before, 'B was not fetched again'));
  assert.ok(bTab.id !== undefined);
});

test('Settings: the Memory select starts at never and writes megaUnloadMin', { skip: !bin && 'CHROME is not set', timeout: 300000 }, async (t) => {
  const ext = fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-ext-'));
  fs.cpSync(EXT, ext, { recursive: true });
  fs.rmSync(path.join(ext, 'board-data'), { recursive: true, force: true });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-unload-set-'));
  const b = new Chromium(bin, profile, ext);
  await b.launch({ restore: 'newtab' });
  t.after(async () => {
    await b.kill();
    for (const d of [profile, ext]) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  });
  const url = `chrome-extension://${b.extId}/settings.html`;
  const ev = (s, expression) => b.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, s).then((r) => {
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  });
  await b.sw('await chrome.windows.create({ url: args[0], type: "popup", width: 760, height: 700, focused: false });', url);
  await b.withPage(url, async (s) => {
    const sel = () => ev(s, "(() => { const e = document.getElementById('mega-unload'); return { value: e.value, options: [...e.options].map((o) => o.textContent) }; })()");
    await waitFor(async () => assert.equal((await sel()).options.length, 6));
    const first = await sel();
    assert.equal(first.value, '0', 'not off by default');
    assert.equal(first.options[0], 'never');
    assert.equal(await b.sw("return (await chrome.storage.local.get('megaUnloadMin')).megaUnloadMin;"), undefined);
    // A real change event from a real selection
    await ev(s, "(() => { const e = document.getElementById('mega-unload'); e.value = '10'; e.dispatchEvent(new Event('change', { bubbles: true })); return true; })()");
    await waitFor(async () => assert.equal(await b.sw("return (await chrome.storage.local.get('megaUnloadMin')).megaUnloadMin;"), 10));
    await waitFor(async () => assert.ok(await b.sw("return !!(await chrome.alarms.get('megaUnload'));"), 'alarm not set'));
    await ev(s, "(() => { const e = document.getElementById('mega-unload'); e.value = '0'; e.dispatchEvent(new Event('change', { bubbles: true })); return true; })()");
    await waitFor(async () => assert.equal(await b.sw("return (await chrome.storage.local.get('megaUnloadMin')).megaUnloadMin;"), 0));
    await ev(s, "(() => { const e = document.getElementById('mega-unload'); e.value = '15'; e.dispatchEvent(new Event('change', { bubbles: true })); return true; })()");
    await waitFor(async () => assert.equal(await b.sw("return (await chrome.storage.local.get('megaUnloadMin')).megaUnloadMin;"), 15));
    const shot = await b.send('Page.captureScreenshot', { format: 'png' }, s);
    fs.mkdirSync('/tmp/mega-unload-shots', { recursive: true });
    fs.writeFileSync('/tmp/mega-unload-shots/settings-memory.png', Buffer.from(shot.data, 'base64'));
  });
});
