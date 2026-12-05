'use strict';
// The Store newcomer's first minutes (C75; decide/STORE-READY.md "First-use problems", F1 F5 F6 F9 F10), in a real
// Chromium with a throwaway profile, by real input (CDP mouse and keys) where a person would click or type:
//   F1  a first install opens one welcome tab that says where Mega Tabs is and how to open the panel;
//   F5  + New mega tab, a name, Enter: the new mega tab is opened (a click elsewhere only makes it);
//   F6  the site opened next lands in that mega tab, not under Open windows;
//   F9  after a switch that moved the window's tabs away, one quiet line says they are kept, until the next switch;
//   F10 with no helper and no folder, New note asks for the folder instead of a name that can only fail.
// Shots go to $FIRSTUSE_SHOTS (default: a temp folder), never into docs/ or shots/.
//
//   CHROME=<binary> node --test test/firstuse.chromium.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { Chromium, waitFor, sleep } = require('./chromium');
const { install } = require('../install-host');

const bin = process.env.CHROME;
const SHOTS = process.env.FIRSTUSE_SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-firstuse-shots-'));

const evalIn = (b, s, expression) =>
  b.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, s).then((r) => {
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  });

function startServer() {
  const server = http.createServer((req, res) => {
    const name = req.url.slice(1);
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(`<!doctype html><title>${name}</title><p>${name}</p>`);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}/` })));
}

// host: 'real' installs the Board host on a temp spaces folder for this profile only; 'none' installs nothing
async function launch({ host = 'real', keepWelcome = false } = {}) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-firstuse-chromium-'));
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-firstuse-root-')));
  const b = new Chromium(bin, profile);
  b.keepWelcome = keepWelcome;
  if (host === 'real') install({ id: b.extId, manifestDir: path.join(profile, 'NativeMessagingHosts'), wrapperDir: path.join(profile, 'board-host'), spaces: root });
  await b.launch({ restore: 'newtab' });
  const win = await waitFor(async () => {
    const { windowWs } = await b.sw("return chrome.storage.session.get('windowWs');");
    const id = Object.keys(windowWs || {})[0];
    assert.ok(id, 'no main window assigned yet');
    return Number(id);
  });
  const done = async () => {
    await b.kill();
    for (const d of [profile, root]) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  };
  return { b, win, done };
}

async function pageTarget(b, test) {
  return waitFor(async () => {
    const { targetInfos } = await b.send('Target.getTargets');
    const t = targetInfos.find((i) => i.type === 'page' && test(i.url));
    if (!t) throw new Error('no such page yet');
    return t;
  });
}

async function attach(b, targetId) {
  const { sessionId } = await b.send('Target.attachToTarget', { targetId, flatten: true });
  return sessionId;
}

async function shot(b, s, file, width, height) {
  await b.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false }, s);
  await sleep(300);
  const r = await b.send('Page.captureScreenshot', { format: 'png' }, s);
  const out = path.join(SHOTS, file);
  fs.writeFileSync(out, Buffer.from(r.data, 'base64'));
  return out;
}

const mouse = (b, s, type, x, y) =>
  b.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 }, s);
async function clickAt(b, s, selectorExpr) {
  const r = await waitFor(async () => {
    const box = JSON.parse(await evalIn(b, s, `(() => { const e = ${selectorExpr}; if (!e) return 'null'; e.scrollIntoView({ block: 'center' }); const q = e.getBoundingClientRect(); return JSON.stringify({ x: q.left + q.width / 2, y: q.top + q.height / 2 }); })()`));
    assert.ok(box, `nothing to click: ${selectorExpr}`);
    return box;
  });
  await mouse(b, s, 'mouseMoved', r.x, r.y);
  await mouse(b, s, 'mousePressed', r.x, r.y);
  await mouse(b, s, 'mouseReleased', r.x, r.y);
}
async function typeText(b, s, text) {
  await b.send('Input.insertText', { text }, s);
}
async function pressEnter(b, s) {
  await b.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }, s);
  await b.send('Input.dispatchKeyEvent', { type: 'char', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13 }, s);
  await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }, s);
}

const shownName = (b, win) => b.sw("const s = (await chrome.storage.session.get('windowWs')).windowWs; const w = (await chrome.storage.local.get('workspaces')).workspaces; return w.find((x) => x.id === s[args[0]])?.name ?? null;", win);
const rowByName = (name) => `[...document.querySelectorAll('section.space:not(.open) .mega')].find((r) => r.querySelector('.name')?.textContent === ${JSON.stringify(name)})`;

test('F1: a first install opens one welcome tab that says where Mega Tabs is and how to open its panel', { skip: !bin && 'CHROME is not set', timeout: 180000 }, async (t) => {
  const { b, done } = await launch({ host: 'none', keepWelcome: true });
  t.after(done);
  const w = await pageTarget(b, (u) => u === `chrome-extension://${b.extId}/home.html#welcome`);
  const s = await attach(b, w.targetId);
  await waitFor(async () => assert.equal(await evalIn(b, s, "document.readyState === 'complete' && !document.getElementById('welcome').hidden"), true));
  const text = await evalIn(b, s, "document.getElementById('welcome').innerText");
  assert.match(text, /Mega Tabs is installed/);
  assert.match(text, /puzzle piece/);
  assert.match(text, /open its panel/);
  assert.match(text, /\+ New mega tab/);
  t.diagnostic(`shot ${await shot(b, s, 'f1-welcome.png', 1100, 700)}`);
  const { targetInfos } = await b.send('Target.getTargets');
  assert.equal(targetInfos.filter((i) => i.type === 'page' && i.url.endsWith('/home.html#welcome')).length, 1, 'one welcome tab, not more');
  // The setup box stays closed on the welcome tab (it opens only on #setup)
  assert.equal(await evalIn(b, s, "document.getElementById('setup').hidden"), true);
});

test('F5 F6 F9: Enter opens a new mega tab, the next site lands in it, and one line says the other tabs are kept', { skip: !bin && 'CHROME is not set', timeout: 300000 }, async (t) => {
  const { server, base } = await startServer();
  const { b, win, done } = await launch({ host: 'real' });
  t.after(async () => { await done(); server.close(); });
  const panelUrl = `chrome-extension://${b.extId}/sidepanel.html?window=${win}`;
  // A page he had open before, so moving the window's tabs away has something to keep
  await b.sw('await chrome.tabs.create({ windowId: args[0], url: args[1], active: true });', win, base + 'earlier');
  await b.sw('await chrome.windows.create({ url: args[0], type: "popup", width: 360, height: 760, focused: true });', panelUrl);
  const p = await attach(b, (await pageTarget(b, (u) => u === panelUrl)).targetId);
  await b.send('Emulation.setFocusEmulationEnabled', { enabled: true }, p);
  await waitFor(async () => assert.ok(await evalIn(b, p, `!!(${rowByName('Reading')})`), 'seeded panel not drawn'));
  const before = await shownName(b, win);

  // Blur path: a name typed, then a click elsewhere: made, and nothing moves
  await clickAt(b, p, "document.querySelector('section.space:not(.open) .add')");
  await waitFor(async () => assert.equal(await evalIn(b, p, "document.activeElement?.matches('input.inline') || false"), true));
  await typeText(b, p, 'Made by blur');
  await clickAt(b, p, "document.querySelector('.space-head .sname')");
  await waitFor(async () => assert.ok(await evalIn(b, p, `!!(${rowByName('Made by blur')})`)));
  await sleep(800);
  assert.equal(await shownName(b, win), before, 'a click elsewhere only makes it: the window stays where it was');

  // F5: + New mega tab, a name, Enter: it is opened
  await clickAt(b, p, "document.querySelector('section.space:not(.open) .add')");
  await waitFor(async () => assert.equal(await evalIn(b, p, "document.activeElement?.matches('input.inline') || false"), true));
  await typeText(b, p, 'Trip planning');
  await pressEnter(b, p);
  await waitFor(async () => assert.equal(await shownName(b, win), 'Me · Trip planning', 'Enter opens the new mega tab'));
  await waitFor(async () => assert.equal(await evalIn(b, p, "document.querySelector('.mega.current .name')?.textContent || ''"), 'Trip planning'));
  // F9: the window's tabs went out of sight: one line under it says they are kept, with the way back
  await waitFor(async () => assert.match(await evalIn(b, p, "document.querySelector('.mega.current ~ .kept')?.textContent || ''"), /Your other tabs are kept/));
  assert.equal(await evalIn(b, p, "!!document.querySelector('.back')"), true, 'Back is on screen');
  t.diagnostic(`shot ${await shot(b, p, 'f5-f9-after-enter.png', 360, 760)}`);

  // F6: the site opened next belongs to Trip planning, not to a card under Open windows
  await b.sw('await chrome.tabs.create({ windowId: args[0], url: args[1], active: true });', win, base + 'trip-site');
  await sleep(1500);
  assert.equal(await shownName(b, win), 'Me · Trip planning', 'the window still shows Trip planning');
  const openCards = JSON.parse(await evalIn(b, p, "JSON.stringify([...document.querySelectorAll('section.space.open .mega .name')].map((n) => n.textContent))"));
  assert.ok(!openCards.some((n) => /trip-site/.test(n)), `the site is not a card under Open windows: ${openCards}`);
  const tripTabs = await b.sw("return (await chrome.tabs.query({ windowId: args[0] })).map((x) => x.url || x.pendingUrl);", win);
  assert.ok(tripTabs.some((u) => u === base + 'trip-site'), 'the site is in the window that shows Trip planning');
  t.diagnostic(`shot ${await shot(b, p, 'f6-after-next-site.png', 360, 760)}`);

  // F9: the next switch ends the line for good
  await clickAt(b, p, rowByName('Reading'));
  await waitFor(async () => assert.equal(await shownName(b, win), 'Me · Reading'));
  await waitFor(async () => assert.equal(await evalIn(b, p, "!!document.querySelector('.kept')"), false));
  assert.equal(await b.sw("return (await chrome.storage.local.get('megaKeptSeen')).megaKeptSeen === true;"), true);

  // The same line with the panel switch on (the new one-list panel), not yet read: under the open mega tab's list
  // (Reading, which has somewhere to go Back to), right below that list
  await b.sw("await chrome.storage.local.set({ megaKeptSeen: false, megaEdge: { on: true, size: 'drawer' } }); return 1;");
  await b.send('Page.reload', {}, p);
  const layout = "JSON.stringify([...document.querySelector('section.space:not(.open)').children].map((c) => c.className))";
  await waitFor(async () => {
    const rows = JSON.parse(await evalIn(b, p, layout));
    const at = rows.indexOf('mega current');
    assert.ok(at >= 0 && rows[at + 1] === 'mega-list' && rows[at + 2] === 'dim kept', rows.join(' | '));
  });
  assert.match(await evalIn(b, p, "document.querySelector('.kept').textContent"), /Your other tabs are kept/);
  t.diagnostic(`shot ${await shot(b, p, 'f9-panel-list.png', 360, 760)}`);
  await clickAt(b, p, rowByName('Archive'));
  await waitFor(async () => assert.equal(await shownName(b, win), 'Me · Archive'));
  await waitFor(async () => assert.equal(await evalIn(b, p, "!!document.querySelector('.kept')"), false, 'the next switch ends it'));
  assert.deepEqual(b.errors, [], 'unhandled errors in the service worker');
});

test('F10: with no helper and no folder, New note asks for the folder instead of failing', { skip: !bin && 'CHROME is not set', timeout: 180000 }, async (t) => {
  const { b, done } = await launch({ host: 'none' });
  t.after(done);
  const url = `chrome-extension://${b.extId}/board.html?space=Me`;
  await b.sw('await chrome.tabs.create({ url: args[0], active: true });', url);
  const s = await attach(b, (await pageTarget(b, (u) => u === url)).targetId);
  await waitFor(async () => assert.match(await evalIn(b, s, "document.body.innerText"), /Files are off/));
  // Headless has no native folder dialog: the picker is replaced by one that records the ask and is closed
  await evalIn(b, s, "(window.__asked = 0, MegatabsStorage.folderKeep.pick = async () => { window.__asked++; throw new Error('closed'); }, true)");
  await clickAt(b, s, "document.getElementById('new')");
  await waitFor(async () => assert.equal(await evalIn(b, s, 'window.__asked'), 1, 'New note asked for the folder'));
  assert.equal(await evalIn(b, s, "!!document.getElementById('new-name')"), false, 'no name box that could only fail');
  assert.match(await evalIn(b, s, "document.getElementById('new').title"), /choose a folder/i);
  t.diagnostic(`shot ${await shot(b, s, 'f10-board-files-off.png', 1100, 700)}`);
});
