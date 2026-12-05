'use strict';
// A click in the panel is never lost to a redraw (MT-Ship2 T0, ISA C95). The panel redraws itself (every node replaced) on
// each tab created, tab title settled, storage change or focus change; a button replaced between press and release got no
// click at all. Seen as "no room page" after a click on Room; reproduced 5 of 5 by opening a background tab between press and
// release, 0 of 5 after the fix. The redraw now waits for the release and runs right after the click.
//   CHROME=<Chrome for Testing binary> node --test test/panel-press.chromium.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Chromium, waitFor, sleep } = require('./chromium');
const { install } = require('../install-host');

const bin = process.env.CHROME;
// a temp spaces folder with one note in Lab/Brain and the worktree helper for the TEST profile (rooms in a folder inside it)
function withNote(b, profile) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-press-root-')));
  fs.mkdirSync(path.join(root, 'Lab', 'Brain'), { recursive: true });
  fs.writeFileSync(path.join(root, 'Lab', 'Brain', 'note.md'), '# A note\n');
  fs.mkdirSync(path.join(root, '.rooms'));
  install({ id: b.extId, manifestDir: path.join(profile, 'NativeMessagingHosts'), wrapperDir: path.join(profile, 'board-host'), spaces: root, rooms: path.join(root, '.rooms') });
  return root;
}
const evalIn = (b, s, expression) =>
  b.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, s).then((r) => {
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  });
const attach = async (b, targetId) => (await b.send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
const mouse = (b, s, type, [x, y]) => b.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 }, s);
const centre = (b, s, sel) => evalIn(b, s, `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
const roomPages = async (b) => (await b.send('Target.getTargets')).targetInfos.filter((i) => i.type === 'page' && i.url.includes('/bubble.html')).length;

test('a redraw between press and release never swallows a click on Room (MT-Ship2 T0)', { skip: !bin && 'CHROME not set', timeout: 120000 }, async (t) => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-press-chromium-'));
  const b = new Chromium(bin, profile);
  const root = withNote(b, profile); // Room shows only where a room with something in it opens (MT-Ship3 T7)
  await b.launch({ restore: 'newtab' });
  t.after(async () => { await b.kill(); for (const d of [profile, root]) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); });

  const win = await waitFor(async () => { const { windowWs } = await b.sw("return chrome.storage.session.get('windowWs');"); const id = Object.keys(windowWs || {})[0]; assert.ok(id); return Number(id); });
  const panelUrl = `chrome-extension://${b.extId}/sidepanel.html?window=${win}`;
  await b.sw('await chrome.windows.create({ url: args[0], type: "popup", width: 360, height: 700, focused: false });', panelUrl);
  const pt = await waitFor(async () => { const x = (await b.send('Target.getTargets')).targetInfos.find((i) => i.type === 'page' && i.url.startsWith(panelUrl)); assert.ok(x); return x; });
  const ps = await attach(b, pt.targetId);
  await waitFor(() => evalIn(b, ps, 'document.readyState === "complete" || Promise.reject(new Error("loading"))'));
  await evalIn(b, ps, `(async () => { const r = await chrome.runtime.sendMessage({ type: 'create', name: 'Lab · Brain' }); if (!r?.ok) throw new Error(r?.error); })()`);
  const wsId = await b.sw("return (await chrome.storage.local.get('workspaces')).workspaces.find((w) => w.name === 'Lab · Brain').id;");
  await evalIn(b, ps, `(async () => { const r = await chrome.runtime.sendMessage({ type: 'show', windowId: ${win}, wsId: ${JSON.stringify(wsId)} }); if (!r?.ok) throw new Error(r?.error); })()`);
  await waitFor(async () => assert.equal(await evalIn(b, ps, "document.querySelector('.mega.current .name')?.textContent"), 'Brain'));
  await waitFor(async () => assert.ok(await evalIn(b, ps, "!!document.querySelector('button.compass')"), 'Room shows once the helper answers'), { timeout: 10000 });
  await sleep(800); // let the redraws of the show settle

  // 1. Held: a press on empty panel space, a background tab opens (the panel's refresh comes due), the panel is not redrawn
  //    until the release; then it is.
  // mark Room once the panel has been still for 1 s (a redraw BEFORE the press is not what this row is about)
  await waitFor(async () => {
    await evalIn(b, ps, "window.__mark = document.querySelector('button.compass'); 1"); await sleep(1000);
    assert.ok(await evalIn(b, ps, "window.__mark === document.querySelector('button.compass')"), 'the panel is still redrawing');
  }, { timeout: 15000 });
  const empty = await evalIn(b, ps, "(() => { const p = [innerWidth - 12, innerHeight - 12]; const e = document.elementFromPoint(...p); return e && !e.closest('button, a, input') ? p : null; })()");
  assert.ok(empty, 'no empty spot in the panel');
  await mouse(b, ps, 'mouseMoved', empty); await mouse(b, ps, 'mousePressed', empty);
  await b.sw('await chrome.tabs.create({ url: "about:blank", active: false });');
  await sleep(600);
  assert.equal(await evalIn(b, ps, "window.__mark === document.querySelector('button.compass')"), true, 'the panel was redrawn while the press was held');
  await mouse(b, ps, 'mouseReleased', empty);
  await waitFor(async () => assert.equal(await evalIn(b, ps, "window.__mark !== document.querySelector('button.compass') && !!document.querySelector('button.compass')"), true, 'the owed redraw did not run after the release'), { timeout: 3000 });

  // 2. The click on Room: the same background event lands between press and release; the room page still opens
  const room = await centre(b, ps, 'button.compass');
  assert.ok(room, 'no Room button');
  const before = await roomPages(b);
  await mouse(b, ps, 'mouseMoved', room); await mouse(b, ps, 'mousePressed', room);
  await b.sw('await chrome.tabs.create({ url: "about:blank", active: false });');
  await sleep(300);
  await mouse(b, ps, 'mouseReleased', room);
  await waitFor(async () => assert.equal(await roomPages(b), before + 1, 'no room page after the click on Room'), { timeout: 5000, interval: 100 });
  assert.equal(await evalIn(b, ps, 'pressed || redrawOwed'), false, 'the press is released and nothing is owed');
});

// The hold can never leave the panel stale or stuck (manager 16:55): every way a press can end is driven; each ends with the
// panel redrawn to the current state within the 5 s fallback. "Redrawn" = the first rail button is a new node.
test('the press hold never leaves the panel stale or stuck: release outside, held 10 s, row drag, right button, pen, touch, keys, blur', { skip: !bin && 'CHROME not set', timeout: 180000 }, async (t) => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-press-chromium-'));
  const b = new Chromium(bin, profile);
  const root = withNote(b, profile); // Room shows only where a room with something in it opens (MT-Ship3 T7)
  await b.launch({ restore: 'newtab' });
  t.after(async () => { await b.kill(); for (const d of [profile, root]) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); });
  const win = await waitFor(async () => { const { windowWs } = await b.sw("return chrome.storage.session.get('windowWs');"); const id = Object.keys(windowWs || {})[0]; assert.ok(id); return Number(id); });
  const panelUrl = `chrome-extension://${b.extId}/sidepanel.html?window=${win}`;
  await b.sw('await chrome.windows.create({ url: args[0], type: "popup", width: 360, height: 700, focused: false });', panelUrl);
  const pt = await waitFor(async () => { const x = (await b.send('Target.getTargets')).targetInfos.find((i) => i.type === 'page' && i.url.startsWith(panelUrl)); assert.ok(x); return x; });
  const ps = await attach(b, pt.targetId);
  await waitFor(() => evalIn(b, ps, 'document.readyState === "complete" || Promise.reject(new Error("loading"))'));
  // the panel as he has it: the visible, focused page. A hidden headless popup runs no frames, and Chrome hands mouse moves
  // over on frames, so a drag there starts only at the release (seen: drag.on stayed false for 6 s of moves)
  await b.send('Emulation.setFocusEmulationEnabled', { enabled: true }, ps);
  await b.send('Page.bringToFront', {}, ps);
  t.diagnostic('panel page: ' + await evalIn(b, ps, 'document.visibilityState + " " + document.hasFocus()'));
  for (const name of ['Lab · Brain', 'Lab · Notes', 'Lab · Archive']) await evalIn(b, ps, `(async () => { const r = await chrome.runtime.sendMessage({ type: 'create', name: ${JSON.stringify(name)} }); if (!r?.ok) throw new Error(r?.error); })()`);
  const wsId = await b.sw("return (await chrome.storage.local.get('workspaces')).workspaces.find((w) => w.name === 'Lab · Brain').id;");
  await evalIn(b, ps, `(async () => { const r = await chrome.runtime.sendMessage({ type: 'show', windowId: ${win}, wsId: ${JSON.stringify(wsId)} }); if (!r?.ok) throw new Error(r?.error); })()`);
  await waitFor(async () => assert.equal(await evalIn(b, ps, "document.querySelector('.mega.current .name')?.textContent"), 'Brain'));
  await sleep(800);
  const mark = () => evalIn(b, ps, "window.__mark = document.querySelector('#rail button'); !!window.__mark");
  const redrawn = () => evalIn(b, ps, "!!document.querySelector('#rail button') && window.__mark !== document.querySelector('#rail button')");
  const tabCount = () => b.sw('return (await chrome.tabs.query({})).length;');
  const due = async () => { const n = await tabCount(); await b.sw('await chrome.tabs.create({ url: "about:blank", active: false });'); await waitFor(async () => assert.equal(await tabCount(), n + 1)); await sleep(500); };
  const settled = async (what, within) => { const t0 = Date.now(); await waitFor(async () => assert.equal(await redrawn(), true, what + ': the panel was not redrawn'), { timeout: within, interval: 100 }); return Date.now() - t0; };
  const empty = await evalIn(b, ps, "(() => { const p = [innerWidth - 12, innerHeight - 12]; const e = document.elementFromPoint(...p); return e && !e.closest('button, a, input') ? p : null; })()");
  assert.ok(empty, 'no empty spot in the panel');
  const rows = [];

  // a press released outside the panel's page
  await mark(); await mouse(b, ps, 'mouseMoved', empty); await mouse(b, ps, 'mousePressed', empty); await due();
  assert.equal(await redrawn(), false, 'outside: redrawn while held');
  await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: -40, y: -40, button: 'left', buttons: 0, clickCount: 1 }, ps);
  rows.push(`release outside: redrawn ${await settled('outside', 5500)} ms after the release`);

  // a press held 10 s with no release: freed by the 5 s fallback, then released at 10 s with nothing left owed
  await mark(); await mouse(b, ps, 'mousePressed', empty); const held = Date.now(); await due();
  assert.equal(await redrawn(), false, 'held: redrawn at once');
  await settled('held 10 s', 6000); rows.push(`held 10 s: redrawn ${Date.now() - held} ms after the press`);
  await sleep(Math.max(0, 10000 - (Date.now() - held))); await mouse(b, ps, 'mouseReleased', empty);
  assert.equal(await evalIn(b, ps, 'pressed'), false);

  // a row drag held past the fallback: the dragged row is never redrawn under the pointer; the drop reorders and redraws
  const order = () => evalIn(b, ps, "[...document.querySelectorAll('.mega[data-id] .name')].map((e) => e.textContent).join(',')");
  const before = await order();
  const r1 = await centre(b, ps, '.mega[data-id]'), r3 = await evalIn(b, ps, "(() => { const a = [...document.querySelectorAll('.mega[data-id]')]; const r = a[a.length - 1].getBoundingClientRect(); return [r.left + r.width / 2, r.bottom - 2]; })()");
  await evalIn(b, ps, "window.__row = document.querySelector('.mega[data-id]'); 1");
  // the redraw comes due while the press is still a press, then the drag starts and is held past the fallback
  await mouse(b, ps, 'mouseMoved', r1); await mouse(b, ps, 'mousePressed', r1); await due();
  for (let i = 1; i <= 6; i++) await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r1[0], y: r1[1] + i * 5, button: 'left', buttons: 1 }, ps);
  await due(); await sleep(5500);
  assert.equal(await evalIn(b, ps, "document.contains(window.__row) && window.__row.classList.contains('dragging')"), true, 'drag: the dragged row was redrawn under the pointer');
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r3[0], y: r3[1], button: 'left', buttons: 1 }, ps);
  await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r3[0], y: r3[1], button: 'left', buttons: 0, clickCount: 1 }, ps);
  await waitFor(async () => assert.notEqual(await order(), before, 'drag: the order did not change'), { timeout: 5000 });
  rows.push(`row drag 6 s past a due redraw: row kept, order ${before} -> ${await order()}`);

  // the right button is not held (no click to protect)
  await mark(); await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: empty[0], y: empty[1], button: 'right', buttons: 2, clickCount: 1 }, ps); await due();
  rows.push(`right button: redrawn while pressed (${await settled('right button', 1500)} ms)`);
  await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: empty[0], y: empty[1], button: 'right', buttons: 0, clickCount: 1 }, ps);

  // a pen press is held like a mouse press
  await mark(); await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: empty[0], y: empty[1], button: 'left', buttons: 1, clickCount: 1, pointerType: 'pen' }, ps); await due();
  assert.equal(await redrawn(), false, 'pen: redrawn while held');
  await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: empty[0], y: empty[1], button: 'left', buttons: 0, clickCount: 1, pointerType: 'pen' }, ps);
  rows.push(`pen: redrawn ${await settled('pen', 1500)} ms after the release`);

  // a touch is held like a mouse press and released by its end. CDP touch input gets no answer in this headless popup
  // (Input.dispatchTouchEvent timed out twice, with and without touch emulation), so the touch pointer events are dispatched
  // in the page: the hold reads only pointerdown/up/cancel and the button, never the pointer type
  const touch = (type) => evalIn(b, ps, `document.elementFromPoint(${empty[0]}, ${empty[1]}).dispatchEvent(new PointerEvent('${type}', { pointerType: 'touch', isPrimary: true, button: ${type === 'pointerdown' ? 0 : -1}, clientX: ${empty[0]}, clientY: ${empty[1]}, bubbles: true })); 1`);
  await mark(); await touch('pointerdown'); await due();
  assert.equal(await redrawn(), false, 'touch: redrawn while held');
  await touch('pointerup');
  rows.push(`touch (page-dispatched pointer events): redrawn ${await settled('touch', 1500)} ms after the end`);
  await mark(); await touch('pointerdown'); await due(); await touch('pointercancel');
  rows.push(`touch cancelled: redrawn ${await settled('touch cancel', 1500)} ms after the cancel`);

  // the window losing focus mid-press frees the hold (a blur event: headless has no second focused window to move to)
  await mark(); await mouse(b, ps, 'mousePressed', empty); await due();
  assert.equal(await redrawn(), false, 'blur: redrawn while held');
  await evalIn(b, ps, "dispatchEvent(new Event('blur')); 1");
  rows.push(`blur: redrawn ${await settled('blur', 1500)} ms after it`);
  await mouse(b, ps, 'mouseReleased', empty);

  // keys: Enter and Space on Room open the room (no press, nothing held)
  for (const [k, code] of [['Enter', 'Enter'], [' ', 'Space']]) {
    await b.sw('const t = (await chrome.tabs.query({ windowId: args[0] })).find((x) => !(x.url || "").includes("bubble.html")); await chrome.tabs.update(t.id, { active: true });', win);
    // the panel redraws once for that switch (room mode off): focus Room after it, as a person tabs to it after seeing it
    await waitFor(async () => assert.ok(await evalIn(b, ps, "!document.querySelector('.room-crumbs') && !!document.querySelector('button.compass')")), { timeout: 5000 });
    await sleep(300);
    await evalIn(b, ps, "document.querySelector('button.compass').focus(); 1");
    await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: k === 'Enter' ? 13 : 32, ...(k === 'Enter' ? { text: '\r' } : { text: ' ' }) }, ps);
    await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: k === 'Enter' ? 13 : 32 }, ps);
    await waitFor(async () => assert.match(await b.sw('return (await chrome.tabs.query({ windowId: args[0], active: true }))[0].url;', win), /bubble\.html/, code + ': the room did not come forward'), { timeout: 5000 });
    rows.push(`${code} on Room: the room is in front`);
  }
  assert.equal(await evalIn(b, ps, 'pressed'), false, 'nothing held at the end');
  for (const r of rows) t.diagnostic(r);
});
