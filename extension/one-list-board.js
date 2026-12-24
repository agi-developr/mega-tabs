// The Board page's side of one place to navigate (one-list.js). With the switch on (one-list.json) the page draws no
// list of its own and the open note has its width; the side panel lists the files. Here: a way back to that list, what the
// panel asks of the page (show a match, open the editor, choose a folder), and rename and delete of the file open here.
// Uses board.js's own functions; loaded after it. Off, nothing here does anything.

(() => {
  const FRESH_MS = 15000;
  const WAIT_MS = 5000;
  const ANSWER_MS = 300;   // a list on screen says so at once
  const CHANNEL = 'megatabs-one-list';
  let windowId = null;

  const until = async (ok, ms) => {
    const end = Date.now() + ms;
    while (!ok() && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
    return ok();
  };

  async function follow(ask) {
    if (ask.folder) return banner(el('div', { class: 'off' }, chooseButton()));
    if (!(await until(() => !!store, WAIT_MS))) return;
    const canvas = /\.canvas$/i.test(ask.key);
    // a page still loading may be opening this very file from its address; an open one is not waited for
    await until(() => !!current && (current !== ask.key || canvas || !!doc), 1500);
    const shown = current === ask.key && room === (canvas ? 'canvas' : 'notes') && (canvas || !!doc);
    if (!shown || ask.node) {
      await refreshList();
      if (canvas && room !== 'canvas') await switchRoom('canvas', ask.key);
      else if (canvas) await openCanvas(ask.key, true, ask);
      else if (room !== 'notes') await switchRoom('notes', ask.key);
      else await openFile(ask.key, true);
    }
    if (canvas || doc?.key !== ask.key) return;
    if (ask.q) showMatch(ask.q);
    if (ask.edit) {
      startEdit();
      const ta = doc.editor?.textarea;
      if (ta) ta.setSelectionRange(ta.value.length, ta.value.length);
    }
  }

  // The window is asked each time: a page loaded in a parking window is later moved to the user's
  const here = async () => (windowId = (await chrome.windows.getCurrent()).id);

  function listen() {
    let taken = 0;
    const take = async (ask) => {
      if (!ask || ask.space !== space || ask.at === taken || Date.now() - ask.at > FRESH_MS) return;
      taken = ask.at;
      if (ask.windowId !== (await here())) return;
      await chrome.storage.session.remove('oneListAsk');
      await follow(ask);
    };
    const failed = (e) => alertBar(String(e.message || e));
    chrome.storage.onChanged.addListener((changes, area) => { if (area === 'session') take(changes.oneListAsk?.newValue).catch(failed); });
    chrome.storage.session.get('oneListAsk').then((r) => take(r.oneListAsk)).catch(failed);

    const channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = async ({ data }) => {
      if (!data || data.space !== space || (data.op !== 'rename' && data.op !== 'delete')) return;
      const canvas = room === 'canvas' && canvasFile === data.key;
      if (!canvas && doc?.key !== data.key) return;
      const f = find(data.key, canvas ? canvases : files);
      if (!f) return;
      channel.postMessage({ id: data.id, claim: true });
      let result;
      try {
        result = data.op === 'rename' ? { message: await doRename(f, data.to) } : await doDelete(f, true);
      } catch (e) {
        result = { message: String(e.message || e) };
      }
      channel.postMessage({ id: data.id, done: true, result });
    };
  }

  // Is a list on screen in this window: the side panel's, or the drawer's on this page? Each answers for itself
  // (Chrome's list of side panels names no window)
  function listed() {
    return new Promise((resolve) => {
      const id = crypto.randomUUID();
      const channel = new BroadcastChannel(CHANNEL);
      const end = (v) => { clearTimeout(timer); channel.close(); resolve(v); };
      const timer = setTimeout(() => end(false), ANSWER_MS);
      channel.onmessage = ({ data }) => { if (data?.id === id && data.listed) end(true); };
      channel.postMessage({ id, op: 'listed', windowId });
    });
  }

  // One click to the list while none is on screen
  function listButton() {
    // chrome.sidePanel.open must be the first thing after the click: the window id is the one last read
    const button = el('button', { id: 'show-list', class: 'quiet', type: 'button', onclick: () => chrome.sidePanel.open({ windowId }).then(look, (e) => alertBar(String(e.message || e))) }, tr('filesLabel'));
    button.hidden = true;
    document.body.append(button);
    let looking = false;
    async function look() {
      if (looking || document.hidden) return;
      looking = true;
      try {
        await here();
        const seen = await listed();
        button.hidden = seen;
      } finally {
        looking = false;
      }
    }
    look().catch(() => { button.hidden = false; });
    setInterval(() => look().catch(() => { button.hidden = false; }), 1000);
  }

  (async () => {
    if (compact) return;   // the panel's own Notes frame keeps its picker
    const on = await fetch(chrome.runtime.getURL('one-list.json'), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => j?.on === true).catch(() => false);
    if (!on) {
      // The zoom panel lists the files too: a rename or delete there asks the Board that has the file open to save it first
      const zoom = await fetch(chrome.runtime.getURL('panel-zoom.json'), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => j?.on === true).catch(() => false);
      if (zoom) { await here(); listen(); }
      return;
    }
    document.body.classList.add('one-list');
    await here();
    listButton();
    listen();
  })().catch((e) => alertBar(String(e.message || e)));
})();
