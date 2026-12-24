// Mega tabs: "show the tab this link is already open in", the service worker side. Loaded by background.js
// (importScripts) after megatabs.js, which makes the `mega` port and MEGA_OPS; this file adds one op to it, `focusLink`,
// the way edge.js adds its own, so no existing file needed a new message case.
//
// A link card on the Canvas (or a link inside a card) asks: is this page open in one of my mega tabs? If it is, that mega
// tab is shown and that tab comes to the front: no new tab, no reload. Where the tab can be:
//   - in a window that shows a mega tab now   -> that window comes forward and the tab is made active
//   - in a mega tab's stash window            -> the user's own window shows that mega tab (the engine's `showWs`: tabs are
//                                                 moved between windows, nothing reloads), then the tab is made active
//   - nowhere                                 -> { found: false } and the page opens the link as a new tab, as before
// "The same page" is the same scheme, host, path (a trailing slash does not count) and query; the #fragment does not.
// Only this extension's own pages may ask (MEGA_PUBLIC does not list it), and only for a web address.

function linkKey(address) {
  try {
    const u = new URL(String(address));
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}${u.search}`;
  } catch {
    return null;
  }
}

// { found: false } or { found: true, ws, tabId, switched }. Run inside userAction, so it never overlaps a switch.
async function focusLink(windowId, address) {
  const want = linkKey(address);
  if (!want) return { found: false };
  const s = await sess();
  const { stash, mains } = await scan();
  const stashWs = new Map([...stash].map(([ws, w]) => [w.id, ws]));
  const hits = [];
  for (const w of [...mains, ...stash.values()]) {
    const shown = mains.includes(w);
    for (const t of w.tabs || []) {
      if (isStashTab(t) || linkKey(urlOf(t)) !== want) continue;
      hits.push({ tab: t, win: w, shown, ws: shown ? s.windowWs[w.id] : stashWs.get(w.id) });
    }
  }
  // The window the page is in first, then any window that shows a mega tab, then a stash
  const hit = hits.find((h) => h.shown && h.win.id === windowId) || hits.find((h) => h.shown) || hits[0];
  if (!hit) return { found: false };
  if (hit.shown) {
    await chrome.windows.update(hit.win.id, { focused: true });
    await chrome.tabs.update(hit.tab.id, { active: true });
    return { found: true, ws: hit.ws, tabId: hit.tab.id, switched: false };
  }
  const into = mains.some((w) => w.id === windowId) ? windowId : mains[0]?.id;
  if (into === undefined || !hit.ws) return { found: false };
  await showWs(into, hit.ws); // moves the tabs between windows; nothing reloads
  await chrome.tabs.update(hit.tab.id, { active: true });
  return { found: true, ws: hit.ws, tabId: hit.tab.id, switched: true };
}

Object.assign(MEGA_OPS, {
  focusLink: (m) => {
    if (typeof m.url !== 'string' || m.url.length > 4096) throw new Error('not a web address');
    return userAction(() => focusLink(m.windowId, m.url));
  },
});
