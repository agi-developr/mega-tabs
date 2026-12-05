'use strict';
// AI asks in the panel (Island 2b, ISA C92). In Chrome for Testing, throwaway profile, temp spaces and rooms folders, the real
// helper and the real MCP door: an AI places an ask under a mega tab -> the panel shows a small count on that mega tab's row ->
// his click opens the ask -> he pastes an answer and clicks Send -> the AI's ask_check has his words. A loose window's ask shows
// as an unnamed mega tab at the bottom. With no ask, nothing is drawn.
//   CHROME=<Chrome for Testing binary> SHOTS=<dir> node --test test/asks.chromium.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { Chromium, waitFor, sleep } = require('./chromium');
const { install } = require('../install-host');

const bin = process.env.CHROME;
const SHOTS = process.env.SHOTS || path.join(os.tmpdir(), 'megatabs-asks-shots');
const CLOUDS = path.join(__dirname, '..', 'proto', 'redesign', 'clouds3d');
const evalIn = (b, s, expression) =>
  b.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, s).then((r) => {
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  });
const attach = async (b, targetId) => (await b.send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
const mouse = (b, s, type, [x, y]) => b.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 }, s);
const centre = (b, s, sel) => evalIn(b, s, `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
const click = async (b, s, sel) => { const c = await waitFor(async () => { const p = await centre(b, s, sel); assert.ok(p, sel); return p; }); await mouse(b, s, 'mousePressed', c); await mouse(b, s, 'mouseReleased', c); };
const shoot = async (b, s, name) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const shot = await b.send('Page.captureScreenshot', { format: 'png' }, s, 90000);
  fs.writeFileSync(path.join(SHOTS, name), Buffer.from(shot.data, 'base64'));
  return path.join(SHOTS, name);
};
const door = (rooms, tool, args) => new Promise((resolve) => {
  execFile('bun', ['aidoor/mcp-call.ts', tool, JSON.stringify(args)], { cwd: CLOUDS, env: { ...process.env, MT_ROOMS: rooms } }, (err, out) => {
    let j; try { j = JSON.parse(out); } catch { j = { error: String(out || err?.message) }; }
    resolve(j);
  });
});

test('an ask the door placed shows under its mega tab with a count; opening it shows the ask; his pasted answer reaches the asker', { skip: !bin && 'CHROME not set', timeout: 180000 }, async (t) => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-asks-chromium-'));
  const b = new Chromium(bin, profile);
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-asks-root-')));
  fs.mkdirSync(path.join(root, 'Lab', 'Brain'), { recursive: true });
  fs.mkdirSync(path.join(root, 'Lab', 'Archive'), { recursive: true });
  fs.writeFileSync(path.join(root, 'Lab', 'Brain', 'note.md'), '# A note\n');
  const rooms = path.join(root, '.rooms');
  fs.mkdirSync(rooms);
  install({ id: b.extId, manifestDir: path.join(profile, 'NativeMessagingHosts'), wrapperDir: path.join(profile, 'board-host'), spaces: root, rooms });
  await b.launch({ restore: 'newtab' });
  t.after(async () => { await b.kill(); for (const d of [profile, root]) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); });

  const win = await waitFor(async () => { const { windowWs } = await b.sw("return chrome.storage.session.get('windowWs');"); const id = Object.keys(windowWs || {})[0]; assert.ok(id); return Number(id); });
  const panelUrl = `chrome-extension://${b.extId}/sidepanel.html?window=${win}`;
  await b.sw('await chrome.windows.create({ url: args[0], type: "popup", width: 360, height: 700, focused: false });', panelUrl);
  const pt = await waitFor(async () => { const x = (await b.send('Target.getTargets')).targetInfos.find((i) => i.type === 'page' && i.url.startsWith(panelUrl)); assert.ok(x); return x; });
  const ps = await attach(b, pt.targetId);
  await waitFor(() => evalIn(b, ps, 'document.readyState === "complete" || Promise.reject(new Error("loading"))'));
  for (const name of ['Lab · Brain', 'Lab · Archive']) await evalIn(b, ps, `(async () => { const r = await chrome.runtime.sendMessage({ type: 'create', name: ${JSON.stringify(name)} }); if (!r?.ok) throw new Error(r?.error); })()`);
  const wsId = await b.sw("return (await chrome.storage.local.get('workspaces')).workspaces.find((w) => w.name === 'Lab · Brain').id;");
  await evalIn(b, ps, `(async () => { const r = await chrome.runtime.sendMessage({ type: 'show', windowId: ${win}, wsId: ${JSON.stringify(wsId)} }); if (!r?.ok) throw new Error(r?.error); })()`);
  await waitFor(async () => assert.equal(await evalIn(b, ps, "document.querySelector('.mega.current .name')?.textContent"), 'Brain'));
  await sleep(800);

  // 0. no ask: nothing of asks is drawn
  assert.equal(await evalIn(b, ps, "document.querySelectorAll('.asks-count, .asks, .loose-asks').length"), 0);
  const before = await shoot(b, ps, 'asks-0-none.png');

  // 1. the AI places an ask under Lab / Archive (a mega tab he is not in) and a second under Lab / Brain, and one loose
  const calls = await door(rooms, 'ask_him', { space: 'Lab', mega: 'Archive', title: 'Which phone number do I call from?', body: 'Came from the cold-call lane. It unlocks the first 20 calls.', from: 'lane-door' });
  assert.match(calls.id, /^k/);
  await door(rooms, 'ask_him', { space: 'Lab', mega: 'Brain', title: 'Keep the old note?', from: 'mt-asks' });
  await door(rooms, 'ask_him', { title: 'A window of mine has no mega tab: what is it for?' });
  await waitFor(async () => assert.equal(await evalIn(b, ps, "document.querySelectorAll('.mega:not(.loose) .asks-count').length"), 2), { timeout: 10000 });
  assert.deepEqual(JSON.parse(await evalIn(b, ps, `JSON.stringify([...document.querySelectorAll('.mega:not(.loose)')].filter((r) => r.querySelector('.asks-count')).map((r) => [r.querySelector('.name').textContent, r.querySelector('.asks-count').textContent]))`)), [['Brain', '1'], ['Archive', '1']], 'a count on each mega tab it is about, and on no other row');
  assert.equal(await evalIn(b, ps, "document.querySelector('.loose-asks .name')?.textContent"), 'Unnamed mega tab', 'the loose ask sits under an unnamed mega tab');
  assert.equal(await evalIn(b, ps, "document.querySelectorAll('.ask').length"), 0, 'the asks stay closed until he opens them');
  const closed = await shoot(b, ps, 'asks-1-counts.png');

  // 2. his click on Archive' count opens its ask (real mouse), and the panel did not switch mega tab
  await evalIn(b, ps, "window.__calls = [...document.querySelectorAll('.mega')].find((r) => r.querySelector('.name').textContent === 'Archive'); window.__calls.querySelector('.asks-count').setAttribute('data-pick','calls'); 1");
  await click(b, ps, '.asks-count[data-pick="calls"]');
  await waitFor(async () => assert.equal(await evalIn(b, ps, "document.querySelector('.ask .ask-title')?.textContent"), 'Which phone number do I call from?'));
  assert.match(await evalIn(b, ps, "document.querySelector('.ask .ask-body').textContent"), /unlocks the first 20 calls/);
  assert.equal(await evalIn(b, ps, "document.querySelector('.mega.current .name')?.textContent"), 'Brain', 'opening the ask did not switch mega tab');
  const opened = await shoot(b, ps, 'asks-2-open.png');

  // 3. he pastes his answer (inserted text, as a paste is) and clicks Send
  await click(b, ps, '.ask .ask-answer');
  await b.send('Input.insertText', { text: '+1 415 650 0077, the demo line' }, ps);
  assert.equal(await door(rooms, 'ask_check', { id: calls.id }).then((r) => r.status), 'open', 'typing alone sends nothing');
  await click(b, ps, '.ask .ask-send');
  await waitFor(async () => assert.equal((await door(rooms, 'ask_check', { id: calls.id })).answer, '+1 415 650 0077, the demo line'));
  await waitFor(async () => assert.equal(await evalIn(b, ps, "document.querySelectorAll('.mega:not(.loose) .asks-count').length"), 1), { timeout: 10000 });
  assert.equal(await evalIn(b, ps, "document.querySelectorAll('.ask').length"), 0, 'the answered ask left the panel');
  const after = await shoot(b, ps, 'asks-3-answered.png');

  // 4. with the panel switch on (Island 2a's one list), the open mega tab shows its asks and its list together
  await b.sw("await chrome.storage.local.set({ megaEdge: { on: true, side: 'left', size: 'drawer' } });");
  await waitFor(async () => assert.ok(await evalIn(b, ps, "!!document.querySelector('.mega-list')")), { timeout: 10000 });
  await click(b, ps, '.mega.current .asks-count');
  await waitFor(async () => assert.equal(await evalIn(b, ps, "document.querySelector('.mega.current + .asks .ask-title')?.textContent"), 'Keep the old note?'));
  assert.ok(await evalIn(b, ps, "!!document.querySelector('.mega.current + .asks + .mega-list')"), 'its asks sit between its row and its list');
  const withList = await shoot(b, ps, 'asks-4-with-list.png');
  console.log('shots:', [before, closed, opened, after, withList].join(' '));
});
