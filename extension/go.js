// The door page: it hands its own address and its own tab to the worker (megatabs.js, op 'go'), which shows the project, opens
// the asked page and closes this tab. Nothing is decided here and nothing is opened here.
const q = new URLSearchParams(location.search);
const say = document.getElementById('say');
const show = (e) => { say.textContent = String(e?.message || e || ''); };

chrome.tabs.getCurrent().then((tab) => {
  const port = chrome.runtime.connect({ name: 'mega' });
  port.onMessage.addListener((m) => {
    if (m?.id !== 'go') return;
    if (!m.ok) show(m.error);   // the worker closes this tab itself; this line is for an answer that says no
    port.disconnect();
  });
  port.onDisconnect.addListener(() => show(chrome.runtime.lastError));
  port.postMessage({ id: 'go', type: 'go', n: q.get('n'), t: Number(q.get('t')), url: q.get('url'), space: q.get('space'), mega: q.get('mega'), tabId: tab?.id, windowId: tab?.windowId });
}, show);
