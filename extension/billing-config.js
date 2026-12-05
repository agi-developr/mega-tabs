'use strict';
// Billing settings (ST-34, island 4). The one value to fill at submit time is extpayId: the extension id made on
// extensionpay.com when the account is registered (it links that account's Stripe). Empty means billing is not set up,
// and then every feature stays on: nobody is locked out of something they cannot buy.
// paid lists the features behind Pro; everything else is free. Loaded into the service worker by importScripts.
const BILLING_CONFIG = Object.freeze({
  extpayId: '',
  paid: Object.freeze(['makePaid']),
  recheckMs: 24 * 60 * 60 * 1000, // a cached paid status older than this is checked again with the provider
  timeoutMs: 10000, // one provider call may take this long before the cached status is used instead
});
