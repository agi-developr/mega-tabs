'use strict';
// Billing (ST-34, island 4): a free tier and a Pro tier, and the one check every paid part asks: Billing.can(feature).
// Loaded into the service worker by importScripts, after vendor/ExtPay.js and billing-config.js.
//
// Where the paid status comes from (mode, read once per worker):
//   mock   - this copy holds billing.json { "mode": "mock" } (only test copies write it): a pretend provider with the same
//            calls as ExtPay; "paying" happens on billing-test.html with no network and no money.
//            billing.json { "mode": "extpay" } with an extpayId set makes an unpacked copy use ExtensionPay (a submit-day check).
//   owner  - an unpacked copy (no update_url in the manifest, as his own copy is): every feature is on, no network.
//   unset  - a Store copy with no extpayId in billing-config.js: every feature is on, no network.
//   extpay - a Store copy with an extpayId: ExtensionPay (Stripe underneath). A user who never opens the payment page
//            has no key, and ExtPay then answers "not paid" without any network call; so a free user's copy makes no
//            request on its own.
// The paid status is cached in storage.local "billing" { paid, plan, checkedAt } and checked again after
// BILLING_CONFIG.recheckMs; when the provider cannot be reached the cached status stands (a paying user offline keeps Pro).
const Billing = (() => {
  const MOCK_PLAN = Object.freeze({ unitAmountCents: 400, currency: 'usd', nickname: 'test', interval: 'month', intervalCount: 1 });
  let modeRead = null; // the promise of the mode, once per worker
  let extpay = null;

  async function readMode() {
    let file = null;
    try { file = await (await fetch(chrome.runtime.getURL('billing.json'), { cache: 'no-store' })).json(); } catch { file = null; }
    if (file?.mode === 'mock') return 'mock';
    // an unpacked copy can try the real provider before the upload; ExtPay marks it development (Stripe test cards)
    if (file?.mode === 'extpay' && BILLING_CONFIG.extpayId) return 'extpay';
    const manifest = chrome.runtime.getManifest?.() ?? {};
    if (!('update_url' in manifest)) return 'owner';
    if (!BILLING_CONFIG.extpayId) return 'unset';
    return 'extpay';
  }
  const mode = () => (modeRead ??= readMode());

  const mockProvider = {
    async getUser() {
      const { billingMock: m } = await chrome.storage.local.get('billingMock');
      const paid = m?.paid === true;
      return { paid, paidAt: paid ? new Date(m.paidAt) : null, plan: paid ? MOCK_PLAN : null };
    },
    async openPaymentPage() { await chrome.tabs.create({ url: chrome.runtime.getURL('billing-test.html'), active: true }); },
    async openLoginPage() { await chrome.tabs.create({ url: chrome.runtime.getURL('billing-test.html'), active: true }); },
  };

  function provider(m) {
    if (m === 'mock') return mockProvider;
    if (m === 'extpay') {
      if (typeof ExtPay !== 'function') throw new Error('ExtPay is not loaded');
      return (extpay ??= ExtPay(BILLING_CONFIG.extpayId));
    }
    return null; // owner and unset never ask a provider
  }

  function withTimeout(promise, ms) {
    let timer = 0;
    const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('the payment provider did not answer')), ms); });
    return Promise.race([promise, late]).finally(() => clearTimeout(timer));
  }

  async function cached() {
    const { billing } = await chrome.storage.local.get('billing');
    return billing && typeof billing.paid === 'boolean' && Number.isFinite(billing.checkedAt) ? billing : null;
  }

  // Ask the provider and store what it says. Throws when the provider fails or answers in a shape we do not know.
  async function refresh() {
    const m = await mode();
    const p = provider(m);
    if (!p) return { paid: false, plan: null, checkedAt: Date.now() };
    const user = await withTimeout(p.getUser(), BILLING_CONFIG.timeoutMs);
    if (!user || typeof user !== 'object' || typeof user.paid !== 'boolean') throw new Error('the payment provider answered in an unknown shape');
    const plan = user.plan && typeof user.plan === 'object' ? user.plan : null;
    const entry = { paid: user.paid, plan: user.paid ? plan : null, checkedAt: Date.now() };
    await chrome.storage.local.set({ billing: entry });
    return entry;
  }

  // The one check. A feature not in BILLING_CONFIG.paid is free; owner and unset copies have everything.
  async function can(feature) {
    if (!BILLING_CONFIG.paid.includes(feature)) return true;
    const m = await mode();
    if (m === 'owner' || m === 'unset') return true;
    let entry = await cached();
    if (!entry || Date.now() - entry.checkedAt > BILLING_CONFIG.recheckMs) {
      try { entry = await refresh(); } catch { /* the provider is unreachable: the cached status stands */ }
    }
    return entry?.paid === true;
  }

  // What the Settings page shows. fresh: ask the provider first (the page asks this after a payment page was opened).
  async function state({ fresh = false } = {}) {
    const m = await mode();
    let entry = await cached();
    let error = null;
    if (m === 'mock' || m === 'extpay') {
      if (fresh || !entry) {
        try { entry = await refresh(); } catch (e) { error = String(e?.message || e); }
      }
    }
    const open = m === 'owner' || m === 'unset';
    const paid = open || entry?.paid === true;
    const features = Object.fromEntries(BILLING_CONFIG.paid.map((f) => [f, paid]));
    return { mode: m, paid: entry?.paid === true, open, plan: entry?.plan ?? null, features, error };
  }

  async function openPage(which) {
    const p = provider(await mode());
    if (!p) throw new Error('billing is not set up in this copy');
    if (which === 'login') await p.openLoginPage();
    else await p.openPaymentPage();
    return true;
  }

  // The pretend checkout's "pay" button (billing-test.html). Refused in every mode but mock, so no message can unlock Pro.
  async function mockPay() {
    if ((await mode()) !== 'mock') throw new Error('not a test copy');
    await chrome.storage.local.set({ billingMock: { paid: true, paidAt: new Date().toISOString() } });
    return refresh();
  }

  return { can, state, refresh, openPage, mockPay };
})();
