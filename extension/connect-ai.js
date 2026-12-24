'use strict';
// "Connect your AI": the card on the notes page, opened from the first screen or from the button beside the folder's name. An
// AI app that can open a folder opens the same one, so there is nothing to install. The card carries the words to paste (they work in
// an empty folder too, and say where Mega Tabs looks for notes), and it says so when another app changes a file.
// The page knows the folder's name, never its full path, so the person opens it in the AI app by hand.

const ConnectAI = (() => {
  const REF = (f) => `${f.folder ? f.folder + '/' : ''}${f.file}`;

  // The files another app wrote between two lists of the same space: new content under a new or a known name. `own` holds the hashes
  // this page wrote itself; content that was already there under another name is a move, not a change. An unreadable file has no hash.
  function changedOutside(before, after, own = new Set()) {
    const known = new Set(before.map((f) => f.hash));
    return after.filter((f) => f.hash && !own.has(f.hash) && !known.has(f.hash)).map(REF);
  }

  // No folder yet: `choose` (the folder picker) is the first step, and the other steps wait for it. `allow` is the name of a folder
  // picked before that the browser wants a yes for again: then `choose` asks for that yes.
  function card({ el, tr, folder, space, copy, close, choose, allow = '' }) {
    const text = tr('connectAiWords', space);
    const said = el('span', { class: 'dim', role: 'status', id: 'connect-copied' });
    const seen = el('span', { id: 'connect-seen', role: 'status' }, tr('connectAiWait'));
    const box = (...kids) => el('section', { id: 'connect-ai', class: 'connect-ai', 'aria-labelledby': 'connect-title' }, el('h2', { id: 'connect-title' }, tr('connectAi')), ...kids);
    const may = el('p', { class: 'dim', id: 'connect-may' }, tr('connectAiMay'), ' ', tr('connectAiBack'));
    const done = el('button', { class: 'quiet', id: 'connect-close', type: 'button', onclick: close }, tr('done'));
    if (!folder) {
      const node = box(allow ? null : el('p', {}, tr('connectAiFolder')), el('p', {}, el('button', { id: 'connect-choose', type: 'button', onclick: choose }, allow ? tr('allowFolder', allow) : tr('chooseFolder'))), may, done);
      return { node, first: 'connect-choose', saw: () => {} };
    }
    const node = box(
      el('ol', {},
        el('li', {}, tr('connectAiOpen', folder)),
        el('li', {}, tr('connectAiPaste'),
          el('blockquote', { id: 'connect-words' }, text),
          el('button', { class: 'quiet', id: 'connect-copy', type: 'button', onclick: async () => {
            said.textContent = '';
            try {
              await copy(text);
              said.textContent = tr('copied');
            } catch {
              said.textContent = tr('copyFailed');
            }
          } }, tr('copy')), ' ', said),
        el('li', {}, seen)),
      may, done);
    return { node, first: 'connect-copy', saw: (name) => { seen.textContent = tr('connectAiSeen', name); seen.className = 'ok'; } };
  }

  return { changedOutside, card };
})();
if (typeof module !== 'undefined') module.exports = ConnectAI;
