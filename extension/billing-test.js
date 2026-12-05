'use strict';
// The pretend checkout of test copies (billing.js, mode mock): it stands where ExtensionPay's Stripe page stands in a
// Store copy. Its one button tells the background page the test payment went through; the background refuses that
// message in every copy that is not a test copy. No network, no money.
const note = (text) => { document.getElementById('pay-note').textContent = text; };

document.getElementById('pay').addEventListener('click', async (e) => {
  e.target.disabled = true;
  const r = await chrome.runtime.sendMessage({ type: 'billingMockPay' }).catch((err) => ({ ok: false, error: String(err?.message || err) }));
  if (r?.ok && r.result?.paid === true) { note(tr('planPaidDone')); return; }
  e.target.disabled = false;
  note(String(r?.error || tr('noAnswer')).replace(/^Error: /, ''));
});

localize();
