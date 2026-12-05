'use strict';
// The room as a Chrome Web Store user gets it: no Board helper installed, ever. In Chrome for Testing with a throwaway
// profile that has no NativeMessagingHosts folder:
//   R1  the room opens calm and working: no line about a helper over the page, the hint names the first step (N);
//   R2  a note written with N, a line drawn and a thing moved are kept in this browser (chrome.storage.local);
//   R3  they are all still there after the tab is closed and opened again, and after the browser restarts on the same profile.
// MT_EXT=<an unpacked extension folder> runs it on that build (the Store build: bun scripts/store-build.ts); default: this
// repo's extension/. Needs extension/bubble/app.js.   CHROME=<binary> node --test test/store-room.chromium.test.js
//   SHOTS=<dir> keeps the shots (default: a temp folder, so a run never rewrites a file in the repo)

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Chromium, EXT, waitFor, sleep } = require('./chromium');

const bin = process.env.CHROME;
const EXT_DIR = process.env.MT_EXT ? path.resolve(process.env.MT_EXT) : EXT;
const SHOTS = process.env.SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-store-room-shots-'));
const ROOM = 'Me/Writing';
const KEY = 'bubble:' + ROOM;
const WORDS = 'First note from the store build';

const evalIn = (b, s, expression) =>
  b.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, s).then((r) => {
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  });
const COLLECT = `window.__errs = []; addEventListener('error', (e) => __errs.push('error ' + e.message)); addEventListener('unhandledrejection', (e) => __errs.push('rejection ' + (e.reason && e.reason.message || e.reason)));
  { const ce = console.error.bind(console); console.error = (...a) => { __errs.push('console ' + a.map(String).join(' ').slice(0, 200)); ce(...a); }; }`;
const probe = (b, s) => evalIn(b, s, 'JSON.stringify(window.__bubbleThingsProbe ? window.__bubbleThingsProbe() : null)').then((t) => JSON.parse(t || 'null'));
const stored = (b, s) => evalIn(b, s, `chrome.storage.local.get(${JSON.stringify(KEY)}).then((r) => r[${JSON.stringify(KEY)}] || null)`);
const mouse = (b, s, type, x, y, buttons) => b.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1 }, s);
async function drag(b, s, x0, y0, x1, y1) {
  await mouse(b, s, 'mouseMoved', x0, y0, 0);
  await mouse(b, s, 'mousePressed', x0, y0, 1);
  for (let k = 1; k <= 12; k++) { await sleep(20); await mouse(b, s, 'mouseMoved', x0 + ((x1 - x0) * k) / 12, y0 + ((y1 - y0) * k) / 12, 1); }
  await mouse(b, s, 'mouseReleased', x1, y1, 0);
}
async function click(b, s, selector) {
  const r = await evalIn(b, s, `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  assert.ok(r, `no ${selector}`);
  await mouse(b, s, 'mouseMoved', r[0], r[1], 0);
  await mouse(b, s, 'mousePressed', r[0], r[1], 1);
  await mouse(b, s, 'mouseReleased', r[0], r[1], 0);
}
async function key(b, s, k, code, vk) {
  await b.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }, s);
  if (k.length === 1 || k === 'Enter') await b.send('Input.dispatchKeyEvent', { type: 'char', key: k, code, text: k === 'Enter' ? '\r' : k, windowsVirtualKeyCode: vk }, s);
  await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }, s);
}
const shoot = async (b, s, name) => {
  const shot = await b.send('Page.captureScreenshot', { format: 'png' }, s, 90000);
  fs.writeFileSync(path.join(SHOTS, name), Buffer.from(shot.data, 'base64'));
  return path.join(SHOTS, name);
};

// Opens the room page as the panel's compass does and waits until its room is read (rev 1 or more)
async function openRoom(b) {
  const url = `chrome-extension://${b.extId}/bubble.html?door=mtdoor:#room=${ROOM}`;
  await b.sw('await chrome.tabs.create({ url: args[0], active: true });', url);
  const tg = await waitFor(async () => {
    const { targetInfos } = await b.send('Target.getTargets');
    const x = targetInfos.find((i) => i.type === 'page' && i.url.startsWith(`chrome-extension://${b.extId}/bubble.html`));
    if (!x) throw new Error('no room page yet');
    return x;
  }, { timeout: 30000 });
  const s = (await b.send('Target.attachToTarget', { targetId: tg.targetId, flatten: true })).sessionId;
  await b.send('Page.enable', {}, s);
  await b.send('Page.addScriptToEvaluateOnNewDocument', { source: COLLECT }, s);
  await b.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, s);
  await b.send('Page.reload', {}, s);
  await sleep(500);
  const st = await waitFor(async () => {
    const x = await probe(b, s);
    assert.ok(x && x.rev >= 1, 'the room was not read: ' + JSON.stringify(x)?.slice(0, 200));
    return x;
  }, { timeout: 60000, interval: 300 });
  return { s, st, targetId: tg.targetId };
}
const view = (b, s) => evalIn(b, s, `JSON.stringify({
  lines: [...document.querySelectorAll('p.files-off')].filter((p) => getComputedStyle(p).display !== 'none').map((p) => p.textContent),
  hint: document.body.innerText.includes('N writes a note'),
  rooms: document.documentElement.dataset.rooms,
  errs: window.__errs })`).then(JSON.parse);

test('store room: no helper, the room opens calm and keeps a note, a line and a move across close and restart (R1-R3)', { skip: !bin && 'CHROME not set', timeout: 300000 }, async (t) => {
  assert.ok(fs.existsSync(path.join(EXT_DIR, 'bubble', 'app.js')), `${EXT_DIR}/bubble/app.js is missing`);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-store-room-'));
  const b = new Chromium(bin, profile, EXT_DIR);
  await b.launch({ restore: 'newtab' });
  t.after(async () => { await b.kill(); fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); });
  const hosts = path.join(profile, 'NativeMessagingHosts'); // Chrome may make the folder; it must hold no helper
  assert.deepEqual(fs.existsSync(hosts) ? fs.readdirSync(hosts) : [], [], 'the profile has no helper');

  // R1: calm first state
  let { s, targetId } = await openRoom(b);
  await sleep(2500); // the clouds settle; a late line would be on screen by now
  const v1 = await view(b, s);
  const shot1 = await shoot(b, s, 'store-room-1-first.png');
  t.diagnostic(`R1 first state: ${JSON.stringify(v1)}; shot ${shot1}`);
  assert.deepEqual(v1.lines, [], 'no line about a helper a Store user never heard of');
  assert.equal(v1.hint, true, 'the hint names the first step: N writes a note');
  assert.equal(v1.rooms, 'browser');
  assert.deepEqual(v1.errs, [], 'no page error');

  // R2: a note with N
  await click(b, s, 'canvas'); // focus the page as his first click would
  await sleep(300);
  await key(b, s, 'n', 'KeyN', 78);
  await waitFor(async () => assert.equal(await evalIn(b, s, "document.activeElement?.className || ''"), 'bubble-writer'), { timeout: 5000 });
  await b.send('Input.insertText', { text: WORDS }, s);
  await key(b, s, 'Enter', 'Enter', 13);
  const note = await waitFor(async () => {
    const n = (await stored(b, s))?.nodes.find((x) => x.x3d?.by === 'him' && x.x3d?.kind === 'note');
    assert.ok(n, 'the note is not kept yet');
    assert.equal(n.text, WORDS);
    return n;
  }, { timeout: 15000 });
  // a line
  await click(b, s, '.bubble-draw');
  await sleep(300);
  await drag(b, s, 160, 240, 440, 300);
  await waitFor(async () => assert.equal((await stored(b, s)).nodes.find((x) => x.x3d?.kind === 'sketch').x3d.strokes.length, 1), { timeout: 15000 });
  await click(b, s, '.bubble-draw');
  await sleep(1500);
  // a move: the note, dragged across the floor
  const st2 = await waitFor(async () => {
    const x = await probe(b, s);
    const th = x.things.find((y) => y.id === note.id);
    assert.ok(th && th.screen[2], 'the note is not on screen yet');
    return x;
  }, { timeout: 15000 });
  const th = st2.things.find((y) => y.id === note.id);
  await drag(b, s, th.screen[0], th.screen[1], th.screen[0] + 150, th.screen[1] + 60);
  const moved = await waitFor(async () => {
    const n = (await stored(b, s)).nodes.find((x) => x.id === note.id);
    assert.notDeepEqual(n.x3d.at, note.x3d.at, 'the move is not kept yet');
    return n.x3d.at;
  }, { timeout: 15000 });
  await sleep(1500);
  const shot2 = await shoot(b, s, 'store-room-2-note-line-move.png');
  assert.deepEqual((await view(b, s)).errs, [], 'no page error after writing, drawing and moving');
  t.diagnostic(`R2 note ${note.id} "${WORDS}", 1 line, moved ${JSON.stringify(note.x3d.at)} -> ${JSON.stringify(moved)}; shot ${shot2}`);

  const same = async (s3, when) => {
    const x = await waitFor(async () => {
      const p = await probe(b, s3);
      assert.ok(p && p.things.some((y) => y.id === note.id), `${when}: the note is not there`);
      return p;
    }, { timeout: 30000, interval: 300 });
    assert.deepEqual(x.things.find((y) => y.id === note.id).at, moved, `${when}: the note is where he moved it`);
    assert.equal(x.strokes, 1, `${when}: the line is there`);
    assert.equal((await stored(b, s3)).nodes.find((y) => y.id === note.id).text, WORDS, `${when}: the words are his`);
  };

  // R3a: close the tab, open the room again
  await b.send('Target.closeTarget', { targetId });
  await sleep(800);
  ({ s, targetId } = await openRoom(b));
  await same(s, 'after close and reopen');

  // R3b: restart the browser on the same profile
  await b.quit(); // as from the menu, so the profile is written as a user's would be
  // An extension the DevTools pipe loaded is not brought back by this Chrome for Testing on its own (closed-back.chromium.test.js
  // names the same limit); --load-extension of the same folder gives it the same id, so it meets its own profile storage again
  await b.launch({ restore: 'newtab', extra: [`--load-extension=${b.ext}`] });
  ({ s, targetId } = await openRoom(b));
  await same(s, 'after a browser restart');
  await sleep(2000);
  const v3 = await view(b, s);
  const shot3 = await shoot(b, s, 'store-room-3-after-restart.png');
  assert.deepEqual(v3.lines, [], 'still no helper line');
  assert.deepEqual(v3.errs, [], 'no page error after the restart');
  t.diagnostic(`R3 kept after close+reopen and after a browser restart; shot ${shot3}`);
});
