// pin hint: an existing user whose Mega Tabs icon is not pinned never saw the welcome tab (it fires on a fresh install only),
// so the panel says once, in one plain line, where the pin is. Pure but for the chrome object it is handed, so node tests load it.
//   PinHint.check(chromeApi) → true when the line should show: the icon is not on the bar (action.getUserSettings.isOnToolbar === false)
//   and the line was never shown before (storage.local megaPinHintSeen). It writes that flag the moment it answers true: once means once.
const PinHint = (() => {
  const KEY = 'megaPinHintSeen';
  async function check(api) {
    try {
      if (typeof api?.action?.getUserSettings !== 'function') return false;   // an older Chrome: no answer, no line
      const s = await api.action.getUserSettings();
      if (s?.isOnToolbar !== false) return false;                              // pinned (or unknown): never
      const kept = await api.storage.local.get(KEY);
      if (kept?.[KEY] === true) return false;
      await api.storage.local.set({ [KEY]: true });
      return true;
    } catch { return false; }
  }
  return { check, KEY };
})();
if (typeof module !== 'undefined') module.exports = PinHint;
