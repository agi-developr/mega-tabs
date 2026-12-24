// The line at the top of the side panel and of Settings while the browser refuses to save what is open (backup.js keeps the reason as
// backupError in session storage and takes it away with the next save that works). Without it saving stops and nobody is told.
// Both pages hold <p id="save-failing" hidden>. In the panel it has a button to Settings, where Export is.
(() => {
  const line = document.getElementById('save-failing');
  const show = async () => {
    const { backupError: e } = await chrome.storage.session.get('backupError');
    line.hidden = !e;
    if (!e) return line.replaceChildren();
    const since = new Date(e.since).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
    const parts = [tr('saveFailing', since)];
    if (!document.body.classList.contains('settings')) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'quiet';
      b.textContent = tr('settingsPage');
      b.addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('settings.html') }));
      parts.push(' ', b);
    }
    line.replaceChildren(...parts);
  };
  chrome.storage.onChanged.addListener((ch, area) => { if (area === 'session' && ch.backupError) show().catch(() => {}); });
  show().catch(() => {});
})();
