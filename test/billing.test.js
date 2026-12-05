'use strict';
// Billing (ST-34, island 4): extension/billing.js, billing-config.js, the gate in make.js, and the vendored ExtPay.js.
// Each test runs the real files in their own vm context with a small stand-in for the chrome APIs, fetch and the clock.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const EXT = path.join(__dirname, '..', 'extension');
const read = (f) => fs.readFileSync(path.join(EXT, f), 'utf8');
const ORIGIN = 'chrome-extension://billingtestid/';
const DAY = 24 * 60 * 60 * 1000;

// A worker with billing.js loaded. store: storage.local; billingJson: the copy's billing.json (null = none);
// storeCopy: the manifest has update_url (a Store install); config: replaces billing-config.js; extpay: stands in for ExtPay().
function worker({ billingJson = null, storeCopy = false, config = null, extpay = null } = {}) {
  const local = new Map();
  const calls = { fetch: [], tabs: [], extpayIds: [], getUser: 0 };
  let now = Date.UTC(2026, 11, 4, 20, 0, 0);
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    Promise,
    URL,
    fetch: async (url) => {
      calls.fetch.push(String(url));
      if (String(url) === ORIGIN + 'billing.json' && billingJson) return { json: async () => billingJson };
      throw new TypeError('Failed to fetch');
    },
    chrome: {
      runtime: {
        id: 'billingtestid',
        getURL: (p) => ORIGIN + String(p).replace(/^\//, ''),
        getManifest: () => (storeCopy ? { version: '0.14.0', update_url: 'https://clients2.google.com/service/update2/crx' } : { version: '0.13.0' }),
      },
      storage: {
        local: {
          get: async (k) => (local.has(k) ? { [k]: structuredClone(local.get(k)) } : {}),
          set: async (items) => { for (const [k, v] of Object.entries(items)) local.set(k, structuredClone(v)); },
        },
      },
      tabs: { create: async (o) => { calls.tabs.push(o.url); return { id: calls.tabs.length }; } },
    },
  };
  if (extpay) {
    sandbox.ExtPay = (id) => {
      calls.extpayIds.push(id);
      return {
        getUser: () => { calls.getUser++; return extpay.getUser(); },
        openPaymentPage: async () => { calls.tabs.push('extpay:pay'); },
        openLoginPage: async () => { calls.tabs.push('extpay:login'); },
      };
    };
  }
  const ctx = vm.createContext(sandbox);
  vm.runInContext('Date = class extends Date { constructor(...a) { super(...(a.length ? a : [__now()])); } static now() { return __now(); } };', Object.assign(ctx, { __now: () => now }));
  if (config) vm.runInContext(`const BILLING_CONFIG = Object.freeze(${JSON.stringify(config)});`, ctx);
  else vm.runInContext(read('billing-config.js'), ctx, { filename: 'billing-config.js' });
  vm.runInContext(read('billing.js'), ctx, { filename: 'billing.js' });
  const Billing = vm.runInContext('Billing', ctx);
  return { Billing, calls, local, advance: (ms) => { now += ms; }, ctx };
}
const PRO = { extpayId: 'mega-tabs-test', paid: ['makePaid'], recheckMs: DAY, timeoutMs: 50 };

test('the shipped config: one provider id, empty until the account exists; makePaid is the one paid feature', () => {
  const { ctx } = worker();
  const c = vm.runInContext('BILLING_CONFIG', ctx);
  assert.equal(c.extpayId, '');
  assert.deepEqual([...c.paid], ['makePaid']);
  assert.ok(Object.isFrozen(c) && Object.isFrozen(c.paid));
  // the id is written in exactly one place in the extension
  const hits = fs.readdirSync(EXT).filter((f) => f.endsWith('.js') && /extpayId\s*:\s*'/.test(read(f)));
  assert.deepEqual(hits, ['billing-config.js']);
});

test('owner copy (unpacked, as his own): every feature is on, no provider is asked, nothing leaves but the billing.json read', async () => {
  const w = worker({ extpay: { getUser: async () => { throw new Error('must not be asked'); } } });
  assert.equal(await w.Billing.can('makePaid'), true);
  const s = await w.Billing.state({ fresh: true });
  assert.equal(s.mode, 'owner');
  assert.equal(s.open, true);
  assert.equal(s.features.makePaid, true);
  assert.equal(w.calls.getUser, 0);
  assert.deepEqual(w.calls.fetch, [ORIGIN + 'billing.json']);
  await assert.rejects(w.Billing.mockPay(), /not a test copy/);
  await assert.rejects(w.Billing.openPage('pay'), /not set up/);
});

test('Store copy with no provider id yet: every feature stays on (nobody locked out of something they cannot buy)', async () => {
  const w = worker({ storeCopy: true });
  assert.equal(await w.Billing.can('makePaid'), true);
  assert.equal((await w.Billing.state()).mode, 'unset');
});

test('billing.json { mode: "extpay" } lets an unpacked copy try the real provider, only once an id is set', async () => {
  const off = worker({ billingJson: { mode: 'extpay' } });
  assert.equal((await off.Billing.state()).mode, 'owner', 'no id yet: still the owner copy');
  const on = worker({ billingJson: { mode: 'extpay' }, config: PRO, extpay: { getUser: async () => ({ paid: false }) } });
  assert.equal(await on.Billing.can('makePaid'), false);
  assert.equal((await on.Billing.state()).mode, 'extpay');
});

test('a free feature never asks anyone, in any mode', async () => {
  const w = worker({ storeCopy: true, config: PRO, extpay: { getUser: async () => ({ paid: false }) } });
  assert.equal(await w.Billing.can('switchTabs'), true);
  assert.equal(w.calls.getUser, 0);
});

test('test mode end to end with the pretend provider: free, open the checkout, pay, Pro', async () => {
  const w = worker({ billingJson: { mode: 'mock' } });
  assert.equal(await w.Billing.can('makePaid'), false, 'not paid yet');
  let s = await w.Billing.state({ fresh: true });
  assert.equal(s.mode, 'mock');
  assert.equal(s.paid, false);
  assert.equal(s.features.makePaid, false);
  await w.Billing.openPage('pay');
  assert.deepEqual(w.calls.tabs, [ORIGIN + 'billing-test.html']);
  const paid = await w.Billing.mockPay();
  assert.equal(paid.paid, true);
  assert.equal(paid.plan.interval, 'month');
  assert.equal(await w.Billing.can('makePaid'), true);
  s = await w.Billing.state();
  assert.equal(s.paid, true);
  assert.equal(s.features.makePaid, true);
});

test('ExtensionPay copy: a free user is refused, a paying user passes; the status is cached for a day, then asked again', async () => {
  let user = { paid: false, plan: null };
  const w = worker({ storeCopy: true, config: PRO, extpay: { getUser: async () => user } });
  assert.equal(await w.Billing.can('makePaid'), false);
  assert.deepEqual(w.calls.extpayIds, ['mega-tabs-test'], 'the provider is made from the one config value');
  user = { paid: true, plan: { unitAmountCents: 400, currency: 'usd', interval: 'month' } };
  assert.equal(await w.Billing.can('makePaid'), false, 'cached for a day: no new question yet');
  assert.equal(w.calls.getUser, 1);
  assert.equal((await w.Billing.state({ fresh: true })).paid, true, 'Settings asks fresh after the payment page');
  assert.equal(await w.Billing.can('makePaid'), true);
  assert.equal(w.calls.getUser, 2);
  // a cancelled subscription: ExtPay says paid false; noticed at the next daily check
  user = { paid: false, plan: null };
  w.advance(DAY - 1000);
  assert.equal(await w.Billing.can('makePaid'), true, 'inside the day the cache stands');
  w.advance(2000);
  assert.equal(await w.Billing.can('makePaid'), false, 'after a day it is asked again');
  assert.equal(w.calls.getUser, 3);
  await w.Billing.openPage('pay');
  await w.Billing.openPage('login');
  assert.deepEqual(w.calls.tabs, ['extpay:pay', 'extpay:login']);
  await assert.rejects(w.Billing.mockPay(), /not a test copy/, 'the pretend pay button cannot unlock a real copy');
});

test('provider down, hanging, or answering nonsense: the cached status stands, and with no cache it is "not paid"', async () => {
  let mode = 'ok';
  const w = worker({
    storeCopy: true,
    config: PRO,
    extpay: {
      getUser: () => (mode === 'ok' ? Promise.resolve({ paid: true }) : mode === 'down' ? Promise.reject(new Error('offline')) : mode === 'hang' ? new Promise(() => {}) : Promise.resolve({ paid: 'yes' })),
    },
  });
  assert.equal(await w.Billing.can('makePaid'), true);
  for (mode of ['down', 'hang', 'nonsense']) {
    w.advance(DAY + 1);
    assert.equal(await w.Billing.can('makePaid'), true, `${mode}: a paying user keeps Pro`);
    const s = await w.Billing.state({ fresh: true });
    assert.equal(s.paid, true);
    assert.ok(s.error, `${mode}: Settings says what went wrong`);
  }
  const fresh = worker({ storeCopy: true, config: PRO, extpay: { getUser: () => Promise.resolve(null) } });
  assert.equal(await fresh.Billing.can('makePaid'), false);
  assert.equal(fresh.local.has('billing'), false, 'a bad answer is never stored');
});

test('make.js: the paid rung asks Billing.can first; refused, the Make helper is never started', async () => {
  for (const allowed of [false, true]) {
    const native = [];
    let handler = null;
    const sandbox = {
      console, setTimeout, clearTimeout, setInterval: () => 1, clearInterval: () => {},
      fetch: async () => ({ json: async () => ({ on: true }) }),
      Billing: { can: async (f) => { assert.equal(f, 'makePaid'); return allowed; } },
      chrome: {
        runtime: {
          id: 'x', getURL: (p) => ORIGIN + p, lastError: null,
          onConnect: { addListener: (fn) => { handler = fn; } },
          connectNative: (h) => {
            native.push(h);
            const port = { onMessage: { addListener: (fn) => { port.reply = fn; } }, onDisconnect: { addListener: () => {} }, postMessage: (m) => port.reply({ id: m.id, ok: true }), disconnect: () => {} };
            return port;
          },
        },
      },
    };
    const ctx = vm.createContext(sandbox);
    vm.runInContext(read('make.js'), ctx, { filename: 'make.js' });
    assert.ok(handler, 'make.js listens for the room page');
    const res = await vm.runInContext('Make', ctx).handle({ op: 'yes', space: 'Test', ask: 'a1' });
    if (allowed) { assert.deepEqual(native, ['com.megatabs.make']); assert.equal(res.ok, true); }
    else { assert.equal(res.error, 'paid'); assert.deepEqual(native, []); }
  }
});

test('the vendored ExtPay.js: its license is on file, and a user who never opened the payment page gets "not paid" with no network call', async () => {
  const js = read('vendor/ExtPay.js');
  assert.match(js, /^var ExtPay = \(function \(\) \{/);
  assert.match(js, /https:\/\/extensionpay\.com/, 'the release build (not the localhost dev build)');
  assert.ok(!js.includes('localhost:3000'));
  const lic = read('vendor/LICENSE-extpay-lgpl-3.0');
  assert.match(lic, /GNU LESSER GENERAL PUBLIC LICENSE/);
  assert.match(lic, /72155c0a8796a67c925ebeded887d71168969568dd41cf6ffb990f2df8dc7ccf/);
  const sha = require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(EXT, 'vendor', 'ExtPay.js'))).digest('hex');
  assert.equal(sha, '72155c0a8796a67c925ebeded887d71168969568dd41cf6ffb990f2df8dc7ccf', 'unmodified upstream file');

  const fetched = [];
  const sync = new Map();
  const area = { get: (k, cb) => { const keys = Array.isArray(k) ? k : [k]; const o = Object.fromEntries(keys.filter((x) => sync.has(x)).map((x) => [x, sync.get(x)])); cb ? cb(o) : null; return Promise.resolve(o); }, set: (o, cb) => { for (const [k, v] of Object.entries(o)) sync.set(k, v); cb?.(); return Promise.resolve(); } };
  const ev = () => ({ addListener: () => {}, removeListener: () => {}, hasListener: () => false });
  const sandbox = {
    console, setTimeout, clearTimeout, Promise, Proxy, Reflect, WeakMap, Object, Error, TypeError, Symbol, Date, JSON, Array,
    fetch: async (u) => { fetched.push(String(u)); throw new Error('no network in this test'); },
    chrome: { runtime: { id: 'billingtestid', lastError: undefined, getManifest: () => ({ manifest_version: 3 }), onMessage: ev(), sendMessage: () => Promise.resolve() }, storage: { sync: area, local: area } },
  };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(js, ctx, { filename: 'ExtPay.js' });
  const user = await vm.runInContext('ExtPay("mega-tabs-test").getUser()', ctx);
  assert.equal(user.paid, false);
  assert.deepEqual(fetched, [], 'no request to extensionpay.com for a free user');
});

test('the pretend checkout page and Settings only use translated texts and the messages the background answers', () => {
  const bg = read('background.js');
  for (const type of ['billingState', 'billingOpen', 'billingMockPay']) assert.ok(bg.includes(`case '${type}':`), `background answers ${type}`);
  assert.match(bg, /'vendor\/ExtPay\.js',\s*'billing-config\.js',\s*'billing\.js',\s*'make\.js'/, 'billing loads before make.js, which asks it');
  assert.match(read('billing-test.js'), /type: 'billingMockPay'/);
  assert.match(read('settings.js'), /type: 'billingOpen', page/);
});
