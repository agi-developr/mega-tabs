'use strict';
// door-show (serves ISA C84, the AI door): a Claude session shows him something in the room he has open, by real calls through the real door (aidoor/mcp-call.ts).
//   S1 room_show md: the open page shows the document in the reader, full window, opaque
//   S2 Esc (a real key) closes it and the view is exactly where it was
//   S3 while the reader is open, room_show and room_glide answer busy and change nothing on his screen
//   S4 room_glide moves the view slowly (mid-way seen) and a real key stops it: the door answers cancelled, the view stays put
//   S5 room_look since returns what he did after that rev (a real drag)
//   S6 page closed: a plain refusal, nothing written
// Chrome for Testing, throwaway profile, temp spaces and rooms folders, TEST_ONLY=1 (nothing of his is touched).
//   CHROME=<binary> SHOTS=<dir> node --test test/door-show.chromium.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const http = require('node:http');
const { Chromium, waitFor, sleep } = require('./chromium');
const { install } = require('../install-host');

const bin = process.env.CHROME;
const ROOT_DIR = path.join(__dirname, '..');
const CLOUDS = path.join(ROOT_DIR, 'proto', 'redesign', 'clouds3d');
const SHOTS = process.env.SHOTS || path.join(CLOUDS, 'shots', 'door');

function makeRoot() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-door-root-')));
  const brain = path.join(root, 'Test', 'Brain');
  fs.mkdirSync(brain, { recursive: true });
  for (let i = 1; i <= 7; i++) {
    const f = path.join(brain, `note-${i}.md`);
    fs.writeFileSync(f, `# Test note ${i}\n\nA line of test text for note ${i}.\n`);
    const t = new Date(Date.UTC(2026, 0, i));
    fs.utimesSync(f, t, t);
  }
  fs.mkdirSync(path.join(root, 'Test', '50% Room'), { recursive: true });
  fs.writeFileSync(path.join(root, 'Test', '50% Room', 'pct-1.md'), '# Percent room note\n\nA folder with a percent sign.\n');
  fs.mkdirSync(path.join(root, 'Test', 'Other'), { recursive: true });
  fs.writeFileSync(path.join(root, 'Test', 'Other', 'other-1.md'), '# Other room note\n\nA second room.\n');
  return root;
}
const listAll = (dir) => fs.readdirSync(dir, { recursive: true }).map(String).sort();
const evalIn = (b, s, expression) =>
  b.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, s).then((r) => {
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  });
const drag = (b, s, x0, y0, x1, y1) => evalIn(b, s, `(async () => {
  const c = document.querySelector("canvas"), o = { bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0 };
  const at = (x, y, k) => ({ ...o, clientX: x, clientY: y, buttons: k });
  c.dispatchEvent(new PointerEvent("pointermove", at(${x0}, ${y0}, 0))); await new Promise((r) => setTimeout(r, 30));
  c.dispatchEvent(new PointerEvent("pointerdown", at(${x0}, ${y0}, 1)));
  for (let k = 1; k <= 12; k++) { await new Promise((r) => setTimeout(r, 20)); c.dispatchEvent(new PointerEvent("pointermove", at(${x0} + (${x1 - x0}) * k / 12, ${y0} + (${y1 - y0}) * k / 12, 1))); }
  c.dispatchEvent(new PointerEvent("pointerup", at(${x1}, ${y1}, 0))); return performance.now(); })()`);
const key = async (b, s, k, code, vk) => {
  await b.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk }, s);
  await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk }, s);
};
async function click(b, s, selector) {
  const r = await evalIn(b, s, `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  assert.ok(r, `no ${selector}`);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await b.send('Input.dispatchMouseEvent', { type, x: r[0], y: r[1], button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 }, s);
}
const probe = (b, s) => evalIn(b, s, 'JSON.stringify(window.__bubbleThingsProbe ? window.__bubbleThingsProbe() : null)').then((t) => JSON.parse(t || 'null'));
const poseOf = (b, s) => evalIn(b, s, 'JSON.stringify(window.__bubbleNav ? window.__bubbleNav.pose() : null)').then((t) => JSON.parse(t || 'null'));
const shoot = async (b, s, name) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const shot = await b.send('Page.captureScreenshot', { format: 'png' }, s, 90000);
  fs.writeFileSync(path.join(SHOTS, name), Buffer.from(shot.data, 'base64'));
  return path.join(SHOTS, name);
};
const same = (a, c) => JSON.stringify(a) === JSON.stringify(c);
const far = (a, c) => Math.hypot(a.pos[0] - c.pos[0], a.pos[1] - c.pos[1], a.pos[2] - c.pos[2]) + Math.abs(a.yaw - c.yaw) + Math.abs(a.pitch - c.pitch);

// The AI door, as an AI session calls it: the real MCP door over stdio, TEST_ONLY on, pointed at the same rooms folder
function door(rooms, root, tool, args) {
  return new Promise((resolve) => {
    execFile('bun', ['aidoor/mcp-call.ts', tool, JSON.stringify(args)], { cwd: CLOUDS, env: { ...process.env, MT_ROOMS: rooms, MT_SPACES: root, TEST_ONLY: '1' } }, (err, out) => {
      let j;
      try { j = JSON.parse(out); } catch { j = { error: String(out || err?.message) }; }
      resolve(j);
    });
  });
}

async function openBubble(b, room) {
  const url = `chrome-extension://${b.extId}/bubble.html?door=mtdoor:#room=${room}`;
  await b.sw('await chrome.tabs.create({ url: args[0], active: true });', url);
  const tg = await waitFor(async () => {
    const { targetInfos } = await b.send('Target.getTargets');
    const x = targetInfos.find((i) => i.type === 'page' && i.url.startsWith(`chrome-extension://${b.extId}/bubble.html`));
    if (!x) throw new Error('no bubble page yet');
    return x;
  }, { timeout: 30000 });
  const s = (await b.send('Target.attachToTarget', { targetId: tg.targetId, flatten: true })).sessionId;
  await b.send('Page.enable', {}, s);
  await b.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 757, deviceScaleFactor: 1, mobile: false }, s);
  await b.send('Page.reload', {}, s);
  await sleep(500);
  const st = await waitFor(async () => {
    const x = await probe(b, s);
    assert.ok(x && x.rev >= 1 && x.count > 0, 'room not loaded: ' + JSON.stringify(x)?.slice(0, 160));
    return x;
  }, { timeout: 60000, interval: 300 });
  return { s, st };
}

test('door-show: Claude shows a document, Esc returns, glide stops on input, busy while reading (S1-S6)', { skip: !bin && 'CHROME not set', timeout: 300000 }, async (t) => {
  const root = makeRoot();
  const spacesBefore = listAll(root);
  const rooms = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-door-rooms-')));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-door-chromium-'));
  const b = new Chromium(bin, profile);
  install({ id: b.extId, manifestDir: path.join(profile, 'NativeMessagingHosts'), wrapperDir: path.join(profile, 'board-host'), spaces: root, rooms });
  await b.launch({ restore: 'newtab' });
  t.after(async () => {
    await b.kill();
    for (const d of [profile, root, rooms]) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  });
  const FILE = path.join(rooms, 'Test', 'Brain', 'Bubble.room.json');
  const disk = () => JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const ROOM = 'Test/Brain/Bubble';

  const { s, st } = await openBubble(b, 'Test/Brain');
  const readerState = () => evalIn(b, s, `(() => { const r = document.querySelector(".reader"); if (!r) return null; const q = r.getBoundingClientRect(), c = getComputedStyle(r);
    return { rect: [q.left, q.top, q.width, q.height], bg: c.backgroundColor, opacity: c.opacity, text: r.innerText.slice(0, 300), win: [innerWidth, innerHeight] }; })()`);
  await sleep(2500); // the first pose reaches the door
  const look0 = await door(rooms, root, 'room_look', { room: ROOM });
  assert.equal(look0.page, 'open', 'the door sees his open page: ' + JSON.stringify(look0).slice(0, 200));
  const pose0 = await poseOf(b, s);
  assert.equal(await readerState(), null, 'no reader before');
  await shoot(b, s, 'door-1-before.png');

  // ---- S1: one call, the room shows a document full window, opaque
  const md = '# Plan for tonight\n\nThree steps, written by Claude.\n\n- first: the door\n- second: the glide\n- third: you read this\n';
  const shown = await door(rooms, root, 'room_show', { room: ROOM, title: 'Plan for tonight', md });
  assert.equal(shown.status, 'done', 'room_show: ' + JSON.stringify(shown));
  await waitFor(async () => assert.ok(await readerState(), 'reader not open yet'), { timeout: 4000, interval: 50 });
  await sleep(600);
  const r1 = await readerState();
  assert.match(r1.text, /Plan for tonight/);
  assert.match(r1.text, /the glide/);
  assert.ok(r1.rect[2] >= r1.win[0] - 2 && r1.rect[3] >= r1.win[1] - 2, 'the reader is full window: ' + JSON.stringify(r1));
  assert.ok(!/, 0\)$/.test(r1.bg) && r1.bg !== 'transparent' && r1.opacity === '1', 'the reader is opaque: ' + r1.bg);
  const shotShown = await shoot(b, s, 'door-2-document-shown.png');
  t.diagnostic(`S1: reader ${JSON.stringify(r1.rect)} in ${JSON.stringify(r1.win)}, bg ${r1.bg}; shot ${shotShown}`);

  // ---- S3: while the reader is open both room_show and room_glide are refused as busy and change nothing
  const busyShow = await door(rooms, root, 'room_show', { room: ROOM, title: 'x', md: '# ZZSECONDDOC' });
  assert.equal(busyShow.status, 'busy', 'show while reading: ' + JSON.stringify(busyShow));
  assert.equal(busyShow.why, 'reading');
  const target = st.things.filter((x) => x.kind === 'file' && !x.whole)[0] || st.things.filter((x) => x.kind === 'file')[0];   // a thing off his screen
  const busyGlide = await door(rooms, root, 'room_glide', { room: ROOM, id: target.id });
  assert.equal(busyGlide.status, 'busy', 'glide while reading: ' + JSON.stringify(busyGlide));
  assert.ok(!(await readerState()).text.includes('ZZSECONDDOC'), 'the open reader still shows the first document');
  assert.ok(same(await poseOf(b, s), pose0), 'the view did not move while reading');
  t.diagnostic(`S3: show -> ${JSON.stringify(busyShow)}; glide -> ${JSON.stringify(busyGlide)}`);

  // ---- S2: a real Esc closes it; the view is where it was
  await key(b, s, 'Escape', 'Escape', 27);
  await waitFor(async () => assert.equal(await readerState(), null, 'reader still open'), { timeout: 3000, interval: 50 });
  await sleep(500);
  assert.deepEqual(await poseOf(b, s), pose0, 'Esc returns to the same view');
  const shotBack = await shoot(b, s, 'door-3-esc-back.png');
  t.diagnostic(`S2: reader gone after Esc, pose identical; shot ${shotBack}`);

  // ---- S7: room_show id opens one of his notes' words in the same reader
  await sleep(1800);
  const idShown = await door(rooms, root, 'room_show', { room: ROOM, id: 'note-2' });
  assert.equal(idShown.status, 'done', 'show id: ' + JSON.stringify(idShown));
  await waitFor(async () => assert.ok(await readerState(), 'reader not open yet'), { timeout: 4000, interval: 50 });
  await sleep(500);
  const r7 = await readerState();
  const n2 = disk().nodes.find((x) => x.id === 'note-2'), num = /note-(\d)\.md/.exec(n2.file)[1];
  assert.match(r7.text, new RegExp('A line of test text for note ' + num), 'note-2 is ' + n2.file + ': ' + r7.text);
  assert.ok(r7.rect[2] >= r7.win[0] - 2 && r7.rect[3] >= r7.win[1] - 2 && r7.bg !== 'transparent', 'full window, opaque: ' + JSON.stringify(r7));
  const shotId = await shoot(b, s, 'door-6-note-opened.png');
  await key(b, s, 'Escape', 'Escape', 27);
  await waitFor(async () => assert.equal(await readerState(), null), { timeout: 3000, interval: 50 });
  await sleep(500);
  assert.deepEqual(await poseOf(b, s), pose0, 'Esc after a note: same view');
  t.diagnostic(`S7: note-2's words in the reader, Esc back to the same view; shot ${shotId}`);

  // ---- S8: busy while he drags a thing (button held) and while he draws
  const cv = (await probe(b, s)).things.find((x) => x.kind === 'file' && x.whole);
  const P = (type, x, y, k) => evalIn(b, s, `(() => { const c = document.querySelector("canvas"); c.dispatchEvent(new PointerEvent("${type}", { bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, clientX: ${x}, clientY: ${y}, buttons: ${k} })); })()`);
  const [cx, cy] = cv.screen; await P('pointermove', cx, cy, 0); await sleep(30); await P('pointerdown', cx, cy, 1);   // he picks the card up and drags it, button still held
  for (let k = 1; k <= 8; k++) { await sleep(20); await P('pointermove', cx + 16 * k, cy + 6 * k, 1); }
  const dragBusy = await door(rooms, root, 'room_show', { room: ROOM, title: 'x', md: '# ZZDRAG' });
  const dragGlide = await door(rooms, root, 'room_glide', { room: ROOM, id: 'note-1' });
  await P('pointerup', cx + 128, cy + 48, 0);
  assert.equal(dragBusy.status, 'busy'); assert.equal(dragBusy.why, 'dragging');
  assert.equal(dragGlide.status, 'busy'); assert.equal(dragGlide.why, 'dragging');
  assert.equal(await readerState(), null, 'nothing opened while he dragged');
  await click(b, s, '.bubble-draw');
  await sleep(300);
  const shotDraw = await shoot(b, s, 'door-7-drawing-busy.png');
  const drawBusy = await door(rooms, root, 'room_show', { room: ROOM, title: 'x', md: '# ZZDRAW' });
  await click(b, s, '.bubble-draw');
  assert.equal(drawBusy.status, 'busy'); assert.equal(drawBusy.why, 'drawing');
  assert.equal(await readerState(), null, 'nothing opened while he drew');
  t.diagnostic(`S8: dragging -> ${JSON.stringify(dragBusy)} / glide ${dragGlide.status}; drawing -> ${JSON.stringify(drawBusy)}; shot ${shotDraw}`);

  // ---- S9: go takes him to another room, at its seat; Back returns the exact view
  await sleep(1800);
  const poseHere = await poseOf(b, s);
  const gone = await door(rooms, root, 'room_show', { room: ROOM, go: 'Test/Other' });
  assert.equal(gone.status, 'done', 'show go: ' + JSON.stringify(gone));
  await waitFor(async () => { assert.equal(await evalIn(b, s, 'location.hash'), '#room=Test/Other'); assert.ok(((await probe(b, s)) || {}).things?.some((x) => /other-1/.test(x.id + (x.file || '') + (x.title || ''))) || (await evalIn(b, s, 'document.body.innerText')).includes('Other room note'), 'new room not loaded'); }, { timeout: 8000, interval: 100 });
  await sleep(1800);
  const shotOther = await shoot(b, s, 'door-8-went-to-other-room.png');
  await evalIn(b, s, 'history.back()'); // the browser's Back: the hash returns to the room he left
  await waitFor(async () => assert.equal(await evalIn(b, s, 'location.hash'), '#room=Test/Brain'), { timeout: 5000, interval: 100 });
  await sleep(2500);
  assert.deepEqual(await poseOf(b, s), poseHere, 'Back returns the exact view');
  const shotBackRoom = await shoot(b, s, 'door-9-back-in-first-room.png');
  t.diagnostic(`S9: go -> Test/Other (shot ${shotOther}); Back -> same pose (shot ${shotBackRoom})`);

  // ---- S9b (audit 5): a folder with a % in its name: go encodes the hash, the room opens, Back returns
  await sleep(1800);
  const pct = await door(rooms, root, 'room_show', { room: ROOM, go: 'Test/50% Room' });
  assert.equal(pct.status, 'done', 'go to a % folder: ' + JSON.stringify(pct));
  await waitFor(async () => { assert.equal(decodeURIComponent(await evalIn(b, s, 'location.hash')), '#room=Test/50% Room'); assert.ok((await evalIn(b, s, 'document.body.innerText')).includes('Percent room note'), 'the % room did not load'); }, { timeout: 8000, interval: 100 });
  await evalIn(b, s, 'history.back()');
  await waitFor(async () => assert.equal(await evalIn(b, s, 'location.hash'), '#room=Test/Brain'), { timeout: 5000, interval: 100 });
  await sleep(2500);
  t.diagnostic('S9b: go to "Test/50% Room" opened it (hash encoded), Back returned');

  // ---- S10 (audit 3): a document Claude shows never makes his page fetch anything from outside
  const hits = [];
  const srv = http.createServer((req, res) => { hits.push(req.url); res.writeHead(200, { 'content-type': 'image/png' }); res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => srv.close());
  const O = 'http://127.0.0.1:' + srv.address().port;
  const remote = ['# Remote things', '', 'visible words', '', '![a](' + O + '/md-img.png)', '', '<img src="' + O + '/raw-img.png">', '', '<div style="width:50px;height:50px;background:url(' + O + '/css.png)">x</div>',
    '', '<svg width="50" height="50"><image href="' + O + '/svg.png" width="50" height="50"/></svg>', '', '<video poster="' + O + '/poster.png" src="' + O + '/v.mp4"></video>', '', '<img srcset="' + O + '/srcset.png 1x">', ''].join('\n');
  await sleep(1800);
  const rs = await door(rooms, root, 'room_show', { room: ROOM, title: 'Remote', md: remote });
  assert.equal(rs.status, 'done', JSON.stringify(rs));
  await waitFor(async () => assert.ok(await readerState(), 'reader not open'), { timeout: 4000, interval: 50 });
  await sleep(2000);
  assert.match((await readerState()).text, /visible words/);
  const html = await evalIn(b, s, 'document.querySelector(".reader").innerHTML');
  assert.ok(!html.includes(O), 'no remote address is left in the reader: ' + html.slice(0, 300));
  assert.deepEqual(hits, [], 'no request left the page for the shown document');
  await shoot(b, s, 'door-10-remote-blocked.png');
  await key(b, s, 'Escape', 'Escape', 27);
  await waitFor(async () => assert.equal(await readerState(), null), { timeout: 3000, interval: 50 });
  t.diagnostic('S10: remote img, raw img, css url, svg image, video, srcset: 0 requests to the local server');

  // ---- S4: a glide moves slowly; a real key stops it
  await sleep(1800); // his last input is older than the 1.5 s quiet window
  const g = door(rooms, root, 'room_glide', { room: ROOM, id: target.id });
  await waitFor(async () => assert.ok(far(await poseOf(b, s), pose0) > 0.3, 'not moving yet'), { timeout: 4000, interval: 20 });
  const midT = (await probe(b, s)).things.find((x) => x.id === target.id);
  const shotMid = await shoot(b, s, 'door-4-glide-mid.png');
  const dc = (p) => Math.hypot(p.screen[0] - 720, p.screen[1] - 378), slid = dc(target) - dc(midT);
  assert.ok(slid > 100, JSON.stringify([target.screen, midT.screen]) + ` the target came toward the middle of his screen by only ${slid.toFixed(0)} px`);
  t.diagnostic(`S4 target ${target.id} came ${slid.toFixed(0)} px closer to the middle of the screen mid-glide: ${JSON.stringify(target.screen)} -> ${JSON.stringify(midT.screen)}`);
  await key(b, s, 'a', 'KeyA', 65);
  const gr = await g;
  assert.equal(gr.status, 'cancelled', 'a key stops the glide: ' + JSON.stringify(gr));
  const stopped = await poseOf(b, s);
  await sleep(600);
  assert.deepEqual(await poseOf(b, s), stopped, 'the view stays where his key stopped it');
  assert.ok(far(stopped, pose0) > 0.02, 'it had moved before it stopped');
  const shotStopped = await shoot(b, s, 'door-5-glide-stopped.png');
  t.diagnostic(`S4: glide cancelled by a key; moved ${far(stopped, pose0).toFixed(3)} from the start; shots ${shotMid}, ${shotStopped}`);

  // ---- S5: he drags a card (real input); room_look since reports it
  const seen = (await door(rooms, root, 'room_look', { room: ROOM })).rev;
  await sleep(1800);
  const card = (await probe(b, s)).things.find((x) => x.kind === 'file' && x.whole);
  assert.ok(card, 'a card is on screen to drag');
  await drag(b, s, card.screen[0], card.screen[1], card.screen[0] + 150, card.screen[1] + 60);
  await waitFor(() => assert.ok(disk()['x-aidoor'].rev > seen, 'his move is not on disk yet'), { timeout: 5000, interval: 50 });
  const since = await door(rooms, root, 'room_look', { room: ROOM, since: seen });
  assert.ok(since.changes && since.changes.since === seen, 'changes block: ' + JSON.stringify(since).slice(0, 200));
  assert.ok(since.changes.things.some((x) => x.id === card.id && x.change === 'moved'), 'his move comes back: ' + JSON.stringify(since.changes.things));
  t.diagnostic(`S5: room_look since ${seen} -> ${JSON.stringify(since.changes.things.map((x) => [x.id, x.change]))}`);

  // ---- S6: page closed: plain refusal, nothing written
  const files = () => listAll(rooms).filter((f) => !f.includes('.history')).join();
  await b.sw('const [tab] = await chrome.tabs.query({}); for (const x of await chrome.tabs.query({})) if (x.url && x.url.includes("bubble.html")) await chrome.tabs.remove(x.id);');
  await sleep(9500); // the pose goes stale after 8 s
  const before = files();
  const closed = await door(rooms, root, 'room_show', { room: ROOM, title: 'x', md: '# nobody here' });
  assert.match(closed.error || '', /page is not open/, 'closed page: ' + JSON.stringify(closed));
  assert.equal(files(), before, 'nothing written into the rooms folder');
  assert.deepEqual(listAll(root), spacesBefore, 'nothing written under the spaces folder');
  t.diagnostic(`S6: ${closed.error}`);
});
