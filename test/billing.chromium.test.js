'use strict';
// Billing (ST-34, island 4) end to end in a real Chromium, test mode: the copy holds billing.json { mode: 'mock' }, so
// the pretend provider stands where ExtensionPay stands in a Store copy. Settings shows the free plan; a real click on
// "Upgrade to Pro" opens the pretend checkout; a real click on its pay button makes the copy Pro; Settings shows Pro
// when it comes back into view; the paid rung of Make is refused before and let through after (Billing.can). The
// control is a copy without billing.json (unpacked = owner): everything on, no upgrade button.
// Screenshots: shots/billing/*.png. No network, no account, no money.
//
//   CHROME=<binary> node --test test/billing.chromium.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Chromium, waitFor } = require('./chromium');

const bin = process.env.CHROME;
const EXT_DIR = path.join(__dirname, '..', 'extension');
const SHOTS = path.join(__dirname, '..', 'shots', 'billing');

function extensionCopy(files) {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-billing-ext-'));
  fs.cpSync(EXT_DIR, copy, { recursive: true, filter: (src) => path.basename(src) !== 'board-data' });
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(copy, name), JSON.stringify(body) + '\n');
  process.on('exit', () => fs.rmSync(copy, { recursive: true, force: true }));
  return copy;
}

const evalIn = (b, s, expression) =>
  b.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, s).then((r) => {
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  });

async function attach(b, url) {
  const t = await waitFor(async () => {
    const { targetInfos } = await b.send('Target.getTargets');
    const x = targetInfos.find((i) => i.type === 'page' && i.url.startsWith(url));
    if (!x) throw new Error(`no page ${url}`);
    return x;
  });
  const { sessionId } = await b.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
  await b.send('Page.enable', {}, sessionId);
  return { s: sessionId, targetId: t.targetId };
}

async function realClick(b, s, selector) {
  const box = await evalIn(b, s, `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e || e.hidden) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  assert.ok(box, `${selector} is shown`);
  const m = (type, extra = {}) => b.send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'none', buttons: 0, ...extra }, s);
  await m('mouseMoved');
  await m('mousePressed', { button: 'left', buttons: 1, clickCount: 1 });
  await m('mouseReleased', { button: 'left', buttons: 0, clickCount: 1 });
}

async function shot(b, s, name) {
  await b.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 520, deviceScaleFactor: 1, mobile: false }, s);
  const r = await b.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 800, height: 520, scale: 1 } }, s);
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.writeFileSync(path.join(SHOTS, name), Buffer.from(r.data, 'base64'));
}

const PLAN = `JSON.stringify({ status: document.getElementById('plan-status').textContent, test: !document.getElementById('plan-test').hidden,
  upgrade: !document.getElementById('plan-upgrade').hidden, manage: !document.getElementById('plan-manage').hidden, login: !document.getElementById('plan-login').hidden })`;
const plan = async (b, s) => JSON.parse(await evalIn(b, s, PLAN));

test('billing in test mode: free, real click to the pretend checkout, pay, Pro; the paid rung of Make follows the one check', { skip: !bin && 'CHROME is not set', timeout: 180000 }, async (t) => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-billing-profile-'));
  const b = new Chromium(bin, profile, extensionCopy({ 'billing.json': { mode: 'mock' }, 'make.json': { on: true } }));
  t.after(async () => { await b.quit().catch(() => b.kill()); fs.rmSync(profile, { recursive: true, force: true }); });
  await b.launch({ restore: 'newtab', lang: 'en' });
  const settingsUrl = `chrome-extension://${b.extId}/settings.html`;
  const makeYes = () => b.sw(`return await Make.handle({ op: 'yes', space: 'Test', ask: 'a1' });`);

  assert.equal(await b.sw(`return await Billing.can('makePaid');`), false, 'not paid: the gate refuses');
  assert.equal((await makeYes()).error, 'paid', 'the paid rung is refused before the helper is started');

  await b.sw(`await chrome.tabs.create({ url: ${JSON.stringify(settingsUrl)} }); return true;`);
  const S = await attach(b, settingsUrl);
  await waitFor(async () => { const p = await plan(b, S.s); if (p.status !== 'Free plan') throw new Error(p.status); });
  assert.deepEqual(await plan(b, S.s), { status: 'Free plan', test: true, upgrade: true, manage: false, login: true });
  await shot(b, S.s, 'billing-1-free.png');

  await realClick(b, S.s, '#plan-upgrade');
  const checkoutUrl = `chrome-extension://${b.extId}/billing-test.html`;
  const C = await attach(b, checkoutUrl);
  await waitFor(async () => { if (!(await evalIn(b, C.s, `document.getElementById('pay').textContent`))) throw new Error('not localized yet'); });
  await shot(b, C.s, 'billing-2-checkout.png');
  await realClick(b, C.s, '#pay');
  await waitFor(async () => { const n = await evalIn(b, C.s, `document.getElementById('pay-note').textContent`); if (n !== 'Paid. You can close this tab.') throw new Error(n); });
  await shot(b, C.s, 'billing-3-paid.png');

  // back to Settings, as a person switching tabs: it asks again when it comes into view
  await b.send('Target.activateTarget', { targetId: S.targetId });
  await waitFor(async () => { const p = await plan(b, S.s); if (p.status !== 'Pro plan') throw new Error(p.status); }, { timeout: 15000 });
  assert.deepEqual(await plan(b, S.s), { status: 'Pro plan', test: true, upgrade: false, manage: true, login: false });
  await shot(b, S.s, 'billing-4-pro.png');

  assert.equal(await b.sw(`return await Billing.can('makePaid');`), true, 'paid: the gate lets it through');
  const after = await makeYes();
  assert.notEqual(after.error, 'paid', 'past the gate: what answers now is the Make helper (not installed in this profile)');
  assert.equal(after.error, 'offline');
});

test('control: a copy without billing.json (unpacked, as his own) has every feature on and offers no upgrade', { skip: !bin && 'CHROME is not set', timeout: 120000 }, async (t) => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-billing-profile-'));
  const b = new Chromium(bin, profile, extensionCopy({}));
  t.after(async () => { await b.quit().catch(() => b.kill()); fs.rmSync(profile, { recursive: true, force: true }); });
  await b.launch({ restore: 'newtab', lang: 'en' });
  assert.equal(await b.sw(`return await Billing.can('makePaid');`), true);
  const settingsUrl = `chrome-extension://${b.extId}/settings.html`;
  await b.sw(`await chrome.tabs.create({ url: ${JSON.stringify(settingsUrl)} }); return true;`);
  const S = await attach(b, settingsUrl);
  await waitFor(async () => { const p = await plan(b, S.s); if (!p.status) throw new Error('empty'); });
  assert.deepEqual(await plan(b, S.s), { status: 'Every feature is on in this copy.', test: false, upgrade: false, manage: false, login: false });
  await shot(b, S.s, 'billing-0-owner.png');
});
