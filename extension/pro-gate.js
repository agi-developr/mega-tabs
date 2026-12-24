'use strict';
// The Pro gate on 3D rooms: the first BILLING_CONFIG.freeRooms rooms a copy opens are free;
// a room past that needs Pro. Spaces and mega tabs are never capped; a room already opened stays open.
// OFF unless this extension copy holds pro-gate.json { "on": true } (test copies write it: scripts/test-copy.js --pro-gate).
// pro-gate.json { "on": true, "preview": true } shows the card past the free rooms whatever the plan (test copies, a look); without preview an owner or
// unset copy (Billing: every feature on) is never gated.
// With it off, decide answers "open" and records nothing: no storage write, no message, no card.
// Loaded by bubble.html (before bubble-boot.js) as the global ProGate; node tests require the same file.
const ProGate = (() => {
  // rooms: the keys of the rooms opened so far, oldest first. paid: Billing says Pro.
  // Returns { lock, rooms, record }: rooms is the list to keep, record says whether it changed.
  function decide({ on, free, rooms, key, paid }) {
    const seen = Array.isArray(rooms) ? rooms : [];
    if (on !== true || !key) return { lock: false, rooms: seen, record: false };
    if (seen.includes(key)) return { lock: false, rooms: seen, record: false };
    if (paid === true || seen.length < free) return { lock: false, rooms: [...seen, key], record: true };
    return { lock: true, rooms: seen, record: false };
  }
  return { decide };
})();
if (typeof module !== 'undefined') module.exports = { ProGate };
