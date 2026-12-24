'use strict';
// <space>/CLOSED.md, the plain file of cards the user closed by hand. One reader and one address normaliser for the
// helper (core.js) and board-sync.js.
//
// A line is "- <date> <mega tab> <url>": the card is closed in that one mega tab. "- <date> <url>" (older lines, and lines
// the user types themselves, even a bare address or words before the address) closes it in every mega tab of the space. Text before
// the address counts as a mega tab only when a mega tab of that name exists in the space (`isMega`); any other text is the user's
// own words and the line is space-wide.

// The identity of an address: scheme, lowercase host (and port), the path without a trailing slash, the query; never the
// #fragment. "https://Example.com/Keys/#x" and "https://example.com/Keys" are one card. In the path only the bytes that
// stand for themselves (letters, digits and - . _ ~) are decoded, so %7e is ~ but %2F stays %2F and /a%2Fb is not /a/b, nor
// /a%3Fb the same card as /a?b; every other escape keeps its bytes with upper-case hex.
function urlKey(u) {
  try {
    const x = new URL(String(u).trim());
    const p = x.pathname.replace(/%([0-9A-Fa-f]{2})/g, (m, h) => {
      const c = String.fromCharCode(parseInt(h, 16));
      return /[A-Za-z0-9\-._~]/.test(c) ? c : `%${h.toUpperCase()}`;
    });
    return `${x.protocol}//${x.host}${p.replace(/\/+$/, '')}${x.search}`;
  } catch {
    return String(u).trim().replace(/#.*$/, '').replace(/\/+$/, '');
  }
}

// What is written to the file: the address without #fragment, without a login, without a trailing slash. A fragment
// (an #access_token=... after a sign-in) never reaches ~/Spaces.
function cleanUrl(u) {
  const x = new URL(String(u).trim());
  x.hash = '';
  x.username = '';
  x.password = '';
  return x.href.replace(/\/$/, '');
}

const LINE = /^- (\d{4}-\d{2}-\d{2})(?: (.*?))? (https?:\/\/\S+)\s*$/;

// The cards on one line: [{ mega, url }]; mega '' = every mega tab of the space. isMega(name): is there such a mega tab here
function entriesOf(line, isMega) {
  const m = LINE.exec(line);
  if (m) {
    const mega = (m[2] || '').trim();
    return [{ mega: mega && isMega(mega) ? mega : '', url: m[3] }];
  }
  return (line.match(/https?:\/\/\S+/g) || []).map((url) => ({ mega: '', url }));
}

const parseClosed = (text, isMega) => String(text || '').split('\n').flatMap((l) => entriesOf(l, isMega));

// The addresses (as urlKey) closed in one mega tab of the space: its own lines and the space-wide ones
function closedFor(text, mega, isMega) {
  const out = new Set();
  for (const e of parseClosed(text, isMega)) if (e.mega === '' || e.mega === mega) out.add(urlKey(e.url));
  return out;
}

module.exports = { urlKey, cleanUrl, entriesOf, parseClosed, closedFor };
