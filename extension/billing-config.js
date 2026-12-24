'use strict';
// Billing settings. The one value to fill at submit time is extpayId: the extension id made on
// extensionpay.com when the account is registered (it links that account's Stripe). Empty means billing is not set up,
// and then every feature stays on: nobody is locked out of something they cannot buy.
// paid lists the features behind Pro; everything else is free. Loaded into the service worker by importScripts.
const BILLING_CONFIG = Object.freeze({
  extpayId: '',
  paid: Object.freeze(['makePaid']),
  freeRooms: 3, // the Pro gate on 3D rooms (pro-gate.js, off unless pro-gate.json says on): this many rooms are free, the next needs Pro
  proPrice: '$7.99', // shown on the room's Pro card; the real price is the plan made on extensionpay.com
  recheckMs: 24 * 60 * 60 * 1000, // a cached paid status older than this is checked again with the provider
  timeoutMs: 10000, // one provider call may take this long before the cached status is used instead
});
