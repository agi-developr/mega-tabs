'use strict';
// The side swap (C69, F13, F4, F5) and Notes in the panel (C70, F10, F3, panel half), in a real Chromium.
//
//   C69  Spaces are buttons down the side of the panel, no dropdown. Each has a colour from a small calm palette
//        (stored per space) and an editable label (work, learn and rest are suggestions). One click shows the
//        space's LAST USED mega tab; a space with none shows its mega tabs to choose from and opens nothing
//        (the "I click Me and I get Cal" surprise). Settings can hide the how-it-works line.
//   C70  "Notes" in the panel shows the Board page itself (board.html?space=..&compact=1) beside the side swap, at
//        360 px, opened on the how-it-works file (MEGATAB.md) of the mega tab shown, editable in place.
//
// The panel page is opened as a small window (the real side panel is not scriptable); the Board host is installed for
// the TEST profile only, on a temp folder that stands in for ~/Spaces. His real Chrome and folder are never touched.
//
//   CHROME=<binary> node --test --test-concurrency=1 test/swap.chromium.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { Chromium, EXT, waitFor, sleep } = require('./chromium');
const { install } = require('../install-host');
const { sync } = require('../board-sync');

const bin = process.env.CHROME;
const DOCS = path.join(__dirname, '..', 'docs');
const AXE = fs.existsSync(path.join(__dirname, 'vendor', 'axe-core', 'axe.min.js')) ? fs.readFileSync(path.join(__dirname, 'vendor', 'axe-core', 'axe.min.js'), 'utf8') : '';
const HUES = ['blue', 'green', 'amber', 'rose', 'violet'];

function startServer() {
  const hits = new Map();
  const server = http.createServer((req, res) => {
    const name = req.url.slice(1);
    if (name !== 'favicon.ico') hits.set(name, (hits.get(name) || 0) + 1);
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(`<!doctype html><title>${name}</title><p>${name}</p>`);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, hits, base: `http://127.0.0.1:${server.address().port}/` })));
}

const evalIn = (b, s, expression) =>
  b.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, s).then((r) => {
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  });
const inPage = (b, url, expression) => b.withPage(url, (s) => evalIn(b, s, expression));

// WCAG contrast of two css colours as the browser reports them ("rgb(r, g, b)")
const lum = (rgb) => {
  const [r, g, b] = rgb.match(/[\d.]+/g).slice(0, 3).map(Number).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('Side swap and Notes in the panel: last used mega tab, nothing opened by itself, colours, labels, how line, compact Notes', { skip: !bin && 'CHROME is not set', timeout: 600000 }, async (t) => {
  const { server, hits, base } = await startServer();
  const ext = fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-ext-'));
  fs.cpSync(EXT, ext, { recursive: true });
  fs.rmSync(path.join(ext, 'board-data'), { recursive: true, force: true });
  const spaces = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-spaces-')));
  const mega = (space, name, text) => {
    fs.mkdirSync(path.join(spaces, space, name), { recursive: true });
    fs.writeFileSync(path.join(spaces, space, name, 'MEGATAB.md'), text);
  };
  const file = (urls, body) => `---\nurls:\n${urls.map((u) => `  - ${u}`).join('\n')}\n---\n${body}\n`;
  const HOW = 'Work the pipeline. Move each lead one step.';
  mega('Me', 'Reading', file([], `# How Reading works\n\n${HOW}`));
  // Lab has two mega tabs, never used; the first, "Cal", holds a page of its own. Clicking Lab must not open it.
  mega('Lab', 'Cal', file([base + 'cal'], 'The calendar.'));
  mega('Lab', 'Notes', file([], 'Loose notes.'));
  fs.mkdirSync(path.join(spaces, 'Garden'));
  fs.writeFileSync(path.join(spaces, 'Me', 'README.md'), '# Me\n\nA note.\n');
  sync({ from: spaces, to: ext });

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-swap-'));
  const b = new Chromium(bin, profile, ext);
  install({ id: b.extId, manifestDir: path.join(profile, 'NativeMessagingHosts'), wrapperDir: path.join(profile, 'board-host'), spaces });
  await b.launch({ restore: 'newtab' });
  t.after(async () => {
    await b.kill();
    server.close();
    for (const d of [profile, ext, spaces]) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  });
  const win = await waitFor(async () => {
    const { windowWs } = await b.sw("return chrome.storage.session.get('windowWs');");
    const id = Object.keys(windowWs || {})[0];
    assert.ok(id, 'no main window assigned yet');
    return Number(id);
  });

  const panelUrl = `chrome-extension://${b.extId}/sidepanel.html?window=${win}`;
  await b.sw('await chrome.windows.create({ url: args[0], type: "popup", width: 360, height: 640, focused: false });', panelUrl);
  await waitFor(() => inPage(b, panelUrl, 'document.readyState === "complete" || Promise.reject(new Error("loading"))'));
  const ui = (expr) => inPage(b, panelUrl, expr);
  const names = () => b.sw("return (await chrome.storage.local.get('workspaces')).workspaces.map((w) => w.name);");
  const shownName = () => b.sw("const s = (await chrome.storage.session.get('windowWs')).windowWs; const w = (await chrome.storage.local.get('workspaces')).workspaces; return w.find((x) => x.id === s[args[0]])?.name;", win);
  const idle = () => waitFor(async () => assert.equal(await b.sw("return !!(await chrome.storage.session.get('pendingSwitch')).pendingSwitch;"), false));
  const stored = () => b.sw("return (await chrome.storage.local.get('spaceStyle')).spaceStyle || {};");
  const view = async () => JSON.parse(await ui(`JSON.stringify((() => { const s = document.querySelector('section.space:not(.open)'); return {
    head: s?.querySelector('.space-head span')?.textContent, mood: s?.querySelector('.space-head .mood')?.textContent || '',
    rows: [...(s?.querySelectorAll('.mega') || [])].map((r) => r.querySelector('.name').textContent),
    current: [...(s?.querySelectorAll('.mega.current .name') || [])].map((r) => r.textContent),
    pick: s?.querySelector('.pick')?.textContent || '', empty: s?.querySelector('.empty')?.textContent || '',
  }; })())`));
  const swapBtn = (space) => `[...document.querySelectorAll('#rail .swap[data-space]')].find((i) => i.dataset.space === ${JSON.stringify(space)})`;
  const clickSpace = async (space) => {
    await ui(`${swapBtn(space)}.click(), true`);
    await waitFor(async () => assert.equal((await view()).head, space));
    await idle();
  };
  const clickRow = async (name) => {
    await ui(`[...document.querySelectorAll('section.space:not(.open) .mega')].find((r) => r.querySelector('.name').textContent === ${JSON.stringify(name)}).click(), true`);
    await waitFor(async () => assert.deepEqual((await view()).current, [name]));
    await idle();
  };
  const mainTabs = () => b.sw('return (await chrome.tabs.query({ windowId: args[0] })).map((t) => ({ url: t.url || t.pendingUrl, status: t.status }));', win);

  // The window starts on a mega tab of Me with a page of its own
  await waitFor(async () => {
    const n = await names();
    for (const x of ['Me · Reading', 'Me · Archive', 'Lab · Cal', 'Lab · Notes']) assert.ok(n.includes(x), `${x} missing in ${n}`);
  });
  const leads = await b.sw("return (await chrome.storage.local.get('workspaces')).workspaces.find((w) => w.name === 'Me · Reading')?.id;");
  await b.action(`(id) => showWs(${win}, id)`, leads);
  await idle();
  await b.sw('await chrome.tabs.create({ windowId: args[0], url: args[1], active: true });', win, base + 'm1');
  await waitFor(async () => assert.ok((await mainTabs()).some((x) => x.url === base + 'm1' && x.status === 'complete')));
  await waitFor(async () => assert.equal((await view()).head, 'Me'));

  // ---------------------------------------------------------------- F5: a click on a space

  await t.test('F5, C69: a space never used is not switched to its first mega tab: its mega tabs are listed, nothing is opened', async () => {
    assert.equal(await shownName(), 'Me · Reading');
    assert.equal(hits.get('cal'), undefined);
    assert.equal(((await b.sw("return (await chrome.storage.local.get('lastMega')).lastMega || {};"))).Lab, undefined, 'Lab was never used');
    await clickSpace('Lab');
    const v = await view();
    assert.deepEqual(v.rows, ['Cal', 'Notes'], 'its mega tabs are the choices');
    assert.deepEqual(v.current, [], 'none is current');
    assert.match(v.pick, /Pick a mega tab to open it, or start a new one\./);
    assert.equal(await ui("document.querySelector('#rail .swap.current')?.dataset.space"), 'Lab', 'the side button says which space is shown');
    assert.equal(await shownName(), 'Me · Reading', 'the window stayed where it was');
    await sleep(800);
    assert.equal(hits.get('cal'), undefined, 'its page was not opened');
    assert.ok(!(await mainTabs()).some((x) => x.url === base + 'cal'));
  });

  await t.test('C69: choosing a mega tab shows it (its page opens, by that click); from then on a click on the space lands on it', async () => {
    await clickRow('Cal');
    assert.equal(await shownName(), 'Lab · Cal');
    await waitFor(async () => assert.equal(hits.get('cal'), 1));
    await clickSpace('Me');
    assert.equal(await shownName(), 'Me · Reading', 'one click: the last used mega tab of Me');
    assert.deepEqual((await view()).current, ['Reading']);
    const before = new Map(hits);
    await clickSpace('Lab');
    assert.equal(await shownName(), 'Lab · Cal', 'one click: the last used mega tab of Lab, not its first by chance');
    assert.deepEqual((await view()).current, ['Cal']);
    await clickSpace('Me');
    assert.deepEqual(new Map(hits), before, 'no page was fetched again');
  });

  await t.test('C69: a mega tab used last that was closed: the click lists the rest and does not land on another one', async () => {
    // Lab's last used mega tab is Cal; while he works in Me it is closed (from the Spaces list, a command, anywhere)
    await clickSpace('Me');
    await clickRow('Archive');
    const calId = await b.sw("return (await chrome.storage.local.get('workspaces')).workspaces.find((w) => w.name === 'Lab · Cal')?.id;");
    assert.equal((await b.sw("return (await chrome.storage.local.get('lastMega')).lastMega;")).Lab, calId, 'Cal is the last used one of Lab');
    await ui(`chrome.runtime.sendMessage({ type: 'delete', wsId: ${JSON.stringify(calId)} }).then((r) => r.ok), true`);
    await waitFor(async () => assert.ok(!(await names()).includes('Lab · Cal')));
    await idle();
    await clickSpace('Lab');
    const v = await view();
    assert.deepEqual(v.rows, ['Notes']);
    assert.deepEqual(v.current, []);
    assert.match(v.pick, /Pick a mega tab/);
    assert.equal(await shownName(), 'Me · Archive');
    await clickSpace('Me');
    assert.equal(await shownName(), 'Me · Archive');
  });

  await t.test('C69: a folder with no mega tab shows the empty state, and still makes nothing by itself', async () => {
    const before = await names();
    await clickSpace('Garden');
    assert.equal((await view()).empty, 'No mega tabs yet. + New mega tab');
    assert.deepEqual(await names(), before);
    assert.equal(await shownName(), 'Me · Archive');
    await clickSpace('Me');
  });

  // ---------------------------------------------------------------- colours and labels

  const openCard = async () => {
    if (!(await ui("!!document.querySelector('.mood-card')"))) await ui("document.querySelector('.dot').click(), true");
    await waitFor(async () => assert.equal(await ui("!!document.querySelector('.mood-card')"), true));
  };
  const pickColor = async (h) => {
    await openCard();
    await ui(`document.querySelector('.sw[data-pick="${h}"]').click(), true`);
    await waitFor(async () => assert.equal(await ui(`document.querySelector('.sw[aria-checked="true"]')?.dataset.pick`), h));
  };
  const typeLabel = async (text) => {
    await openCard();
    await ui(`(() => { const i = document.querySelector('.mood-input'); i.value = ${JSON.stringify(text)}; i.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  };

  await t.test('C69: the colour card holds a small calm palette plus "no colour"; the seed space starts blue, a new space takes the next free colour', async () => {
    assert.equal((await stored()).Me?.color, 'blue', 'Me starts blue');
    assert.equal(await ui(`document.querySelector('#rail .swap[data-space="Me"]').dataset.hue`), 'blue');
    assert.match((await view()).mood, /^Work$/, 'blue suggests "Work"');
    await openCard();
    const sw = JSON.parse(await ui(`JSON.stringify([...document.querySelectorAll('.swatches .sw')].map((s) => ({ pick: s.dataset.pick, role: s.getAttribute('role'), name: s.getAttribute('aria-label'), on: s.getAttribute('aria-checked') })))`));
    assert.deepEqual(sw.map((x) => x.pick), [...HUES, 'none']);
    assert.deepEqual(sw.map((x) => x.name), ['Blue', 'Green', 'Amber', 'Rose', 'Violet', 'No color']);
    assert.ok(sw.every((x) => x.role === 'radio'));
    assert.deepEqual(sw.filter((x) => x.on === 'true').map((x) => x.pick), ['blue']);
    assert.equal(await ui("document.querySelector('.swatches').getAttribute('role')"), 'radiogroup');
    // A new space takes the first colour nothing uses: green, then amber
    await ui("document.querySelector('.dot').click(), true");
    for (const [name, hue] of [['Zen', 'green'], ['Kite', 'amber']]) {
      await ui("document.querySelector('#rail .swap.add').click(), true");
      await waitFor(async () => assert.equal(await ui("!!document.querySelector('.space-field input.inline')"), true));
      await ui(`(() => { const i = document.querySelector('.space-field input.inline'); i.value = ${JSON.stringify(name)}; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); return true; })()`);
      await waitFor(async () => assert.equal((await view()).head, name));
      assert.equal((await stored())[name].color, hue, `${name} took ${hue}`);
      await idle();
    }
  });

  await t.test('C69: a colour is picked, kept per space, and shown on its button, its dot and the wash of the panel; labels are editable', async () => {
    await clickSpace('Me');
    await pickColor('violet');
    assert.equal((await stored()).Me.color, 'violet');
    assert.equal(await ui(`document.querySelector('#rail .swap[data-space="Me"]').dataset.hue`), 'violet');
    assert.equal(await ui(`document.querySelector('.dot').dataset.hue`), 'violet');
    assert.equal(await ui(`document.getElementById('col').dataset.hue`), 'violet');
    // The other spaces keep theirs
    assert.equal((await stored()).Zen.color, 'green');
    assert.equal(await ui(`document.querySelector('#rail .swap[data-space="Zen"]').dataset.hue`), 'green');
    // violet has no suggestion; a label of his own
    assert.equal((await view()).mood, '', 'no suggestion for violet');
    await typeLabel('Deep focus');
    await waitFor(async () => assert.equal((await view()).mood, 'Deep focus'));
    assert.equal((await stored()).Me.label, 'Deep focus');
    // Back to a colour with a suggestion: his label stays his
    await pickColor('green');
    assert.equal((await view()).mood, 'Deep focus');
    // Clearing the label leaves no label (the suggestion does not come back by itself); typing the suggestion goes back to following the colour
    await typeLabel('');
    await waitFor(async () => assert.equal((await view()).mood, ''));
    assert.equal((await stored()).Me.label, '');
    await typeLabel('Learn');
    await waitFor(async () => assert.equal((await view()).mood, 'Learn'));
    assert.equal('label' in (await stored()).Me, false, 'the suggestion is not stored: it follows the colour');
    await pickColor('amber');
    assert.equal((await view()).mood, 'Rest', 'amber suggests "Rest"');
    await pickColor('blue');
    assert.equal((await view()).mood, 'Work');
    // No colour at all
    await pickColor('none');
    assert.equal((await stored()).Me?.color, undefined);
    assert.equal(await ui(`document.querySelector('#rail .swap[data-space="Me"]').dataset.hue`), 'none');
    await pickColor('blue');
    // The label is limited to 24 characters
    await typeLabel('x'.repeat(40));
    await waitFor(async () => assert.equal((await stored()).Me.label.length, 24));
    await typeLabel('');
    await ui("document.querySelector('.dot').click(), true");
  });

  await t.test('C69: only the palette is accepted by the extension; a bad colour or name stores nothing', async () => {
    const before = JSON.stringify(await stored());
    const call = (args) => ui(`mega('setSpaceStyle', ${JSON.stringify(args)}).then(() => 'stored', (e) => e.message)`);
    assert.match(await call({ space: 'Me', color: 'red' }), /unknown color/);
    assert.match(await call({ space: 'Me', color: '#ff0000' }), /unknown color/);
    assert.ok(await call({ space: '', color: 'blue' }));
    assert.notEqual(await call({ space: '', color: 'blue' }), 'stored');
    assert.equal(JSON.stringify(await stored()), before);
    // A page that is not ours cannot ask for it: the port answers a page or script only what is on the public list
    assert.equal(await b.sw("return ['setSpaceStyle', 'spaceStyles', 'swapSpace'].some((x) => MEGA_PUBLIC.has(x));"), false);
  });

  await t.test('C69: renaming a space takes its colour and label along', async () => {
    await clickSpace('Kite');
    await typeLabel('Weekend');
    await waitFor(async () => assert.equal((await stored()).Kite.label, 'Weekend'));
    await ui("document.querySelector('.dot').click(), true");
    await ui(`${swapBtn('Kite')}.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true })), true`);
    await waitFor(async () => assert.equal(await ui("!!document.querySelector('.space-field input.inline')"), true));
    await ui(`(() => { const i = document.querySelector('.space-field input.inline'); i.value = 'Kites'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); return true; })()`);
    await waitFor(async () => assert.ok((await stored()).Kites));
    assert.deepEqual((await stored()).Kites, { color: 'amber', label: 'Weekend' });
    assert.equal((await stored()).Kite, undefined);
    await waitFor(async () => assert.equal((await view()).head, 'Kites'));
    assert.equal((await view()).mood, 'Weekend');
    assert.equal(await ui(`document.querySelector('#rail .swap[data-space="Kites"]').dataset.hue`), 'amber');
    await clickSpace('Me');
  });

  await t.test('C69: every colour keeps its letter readable (4.5:1) and shows against the panel (3:1), light and dark', async () => {
    const probe = `JSON.stringify(['blue', 'green', 'amber', 'rose', 'violet', 'none'].map((h) => {
      const n = document.createElement('span'); n.className = 'swap'; n.dataset.hue = h; n.innerHTML = '<span class="disc">M</span>'; document.body.append(n);
      const d = n.querySelector('.disc'); const cs = getComputedStyle(d);
      const out = { h, fill: cs.backgroundColor, ink: cs.color, page: getComputedStyle(document.body).backgroundColor }; n.remove(); return out; }))`;
    for (const scheme of ['light', 'dark']) {
      const rows = await b.withPage(panelUrl, async (s) => {
        await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] }, s);
        try { return JSON.parse(await evalIn(b, s, probe)); } finally { await b.send('Emulation.setEmulatedMedia', { features: [] }, s); }
      });
      assert.equal(rows.length, 6);
      for (const r of rows) {
        assert.ok(contrast(r.fill, r.ink) >= 4.5, `${scheme} ${r.h}: letter ${r.ink} on ${r.fill} is ${contrast(r.fill, r.ink).toFixed(2)}`);
        assert.ok(contrast(r.fill, r.page) >= 3, `${scheme} ${r.h}: ${r.fill} against the page ${r.page} is ${contrast(r.fill, r.page).toFixed(2)}`);
      }
      assert.equal(new Set(rows.map((r) => r.fill)).size, 6, `${scheme}: six different colours`);
    }
  });

  await t.test('C69: keyboard: the side buttons come first in the Tab order and Arrow keys walk them; Esc closes the colour card', async () => {
    await clickSpace('Me');
    await b.withPage(panelUrl, async (s) => {
      await b.send('Emulation.setFocusEmulationEnabled', { enabled: true }, s);
      await evalIn(b, s, `${swapBtn('Me')}.focus(), true`);
      const key = (k, code, vk) => b.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }, s).then(() => b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }, s));
      await key('ArrowDown', 'ArrowDown', 40);
      const second = await evalIn(b, s, 'document.activeElement.dataset.space');
      assert.notEqual(second, 'Me', 'the arrow moved to the next space');
      await key('ArrowUp', 'ArrowUp', 38);
      assert.equal(await evalIn(b, s, 'document.activeElement.dataset.space'), 'Me');
      // Esc closes the colour card and puts the focus back on its dot
      await evalIn(b, s, "document.querySelector('.dot').click(), true");
      await waitFor(async () => assert.equal(await evalIn(b, s, "!!document.querySelector('.mood-card')"), true));
      await key('Escape', 'Escape', 27);
      await waitFor(async () => assert.equal(await evalIn(b, s, "!!document.querySelector('.mood-card')"), false));
      assert.equal(await evalIn(b, s, "document.activeElement.className"), 'dot');
    });
  });

  // ---------------------------------------------------------------- F4: the how-it-works line

  await t.test('F4: the how-it-works line is shown by default and Settings has a toggle that hides it and brings it back', async () => {
    await clickSpace('Me');
    await clickRow('Reading');
    await waitFor(async () => assert.equal(await ui("document.querySelector('.how')?.textContent || ''"), HOW));
    const settingsUrl = `chrome-extension://${b.extId}/settings.html`;
    await b.sw('await chrome.tabs.create({ windowId: args[0], url: args[1], active: false });', win, settingsUrl);
    await waitFor(async () => assert.equal(await inPage(b, settingsUrl, "document.getElementById('how-on')?.checked"), true), { timeout: 10000 });
    assert.equal(await inPage(b, settingsUrl, "document.querySelector('label.row:has(#how-on) span').textContent"), 'Show the how-it-works line under the current mega tab');
    await inPage(b, settingsUrl, "document.getElementById('how-on').click(), true");
    await waitFor(async () => assert.equal(await b.sw("return (await chrome.storage.local.get('megaShowHow')).megaShowHow;"), false));
    await waitFor(async () => assert.equal(await ui("document.querySelectorAll('.how').length"), 0), { timeout: 5000 });
    assert.deepEqual((await view()).current, ['Reading'], 'the mega tab itself is untouched');
    await inPage(b, settingsUrl, "document.getElementById('how-on').click(), true");
    await waitFor(async () => assert.equal(await ui("document.querySelector('.how')?.textContent || ''"), HOW), { timeout: 5000 });
    await b.sw('await chrome.tabs.remove((await chrome.tabs.query({ url: args[0] })).map((t) => t.id));', settingsUrl);
  });

  // ---------------------------------------------------------------- C70: Notes in the panel

  const frameEval = (expr) => ui(`(() => { const f = document.getElementById('notes-frame'); return (async () => { const w = f.contentWindow, d = f.contentDocument; return ${expr}; })(); })()`);
  const notes = () => ui("document.querySelector('.mode.notes').click(), true");
  const tabsMode = () => ui("document.querySelector('.mode.tabs').click(), true");

  await t.test('C70: Notes shows the Board in the panel, compact, at 360 px, on the how-it-works file of the mega tab shown', async () => {
    assert.equal(await ui("document.getElementById('notes-frame')"), null, 'no frame in Tabs mode');
    await ui("document.querySelector('.mode.notes').click(), true");
    await waitFor(async () => assert.equal(await ui("!!document.getElementById('notes-frame')"), true));
    const src = await ui("document.getElementById('notes-frame').src");
    assert.equal(src, `chrome-extension://${b.extId}/board.html?space=Me&compact=1#Reading/MEGATAB.md`);
    assert.equal(await ui("document.querySelector('.mode.notes').getAttribute('aria-pressed')"), 'true');
    assert.equal(await ui("document.querySelector('.mode.tabs').getAttribute('aria-pressed')"), 'false');
    assert.equal(await b.sw("return (await chrome.storage.local.get('megaPanelMode')).megaPanelMode;"), 'notes', 'the mode is kept');
    assert.equal(await ui('document.querySelectorAll(".mega").length'), 0, 'the mega tab list gives way to Notes');
    // The page is the Board itself: its list and the how-it-works file open
    await waitFor(async () => assert.equal(await frameEval("d.querySelectorAll('#list .file').length >= 2"), true));
    await waitFor(async () => assert.match(await frameEval("d.querySelector('#doc')?.innerText || ''"), /Work the pipeline\./));
    assert.equal(await frameEval("d.querySelector('#list .file.current')?.title"), 'Reading/MEGATAB.md');
    // 360 px (the test browser's popup is as wide as its window, so the width is set the way a side panel has it):
    // the side swap takes 68, the Board takes the rest, and nothing runs off the side
    const w = await b.withPage(panelUrl, async (s) => {
      await b.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 640, deviceScaleFactor: 1, mobile: false }, s);
      try {
        await sleep(500);
        return JSON.parse(await evalIn(b, s, `(() => { const f = document.getElementById('notes-frame'); const r = f.getBoundingClientRect(); return JSON.stringify({
          panel: document.documentElement.clientWidth, rail: document.getElementById('rail').getBoundingClientRect().width, frame: r.width, h: r.height,
          panelScroll: document.documentElement.scrollWidth, boardWidth: f.contentDocument.documentElement.clientWidth, boardScroll: f.contentDocument.documentElement.scrollWidth,
          list: f.contentDocument.getElementById('list').getBoundingClientRect().width, doc: f.contentDocument.getElementById('doc').getBoundingClientRect().width,
        }); })()`));
      } finally {
        await b.send('Emulation.clearDeviceMetricsOverride', {}, s);
      }
    });
    t.diagnostic(`panel ${w.panel} px: side swap ${w.rail}, Board ${w.frame} x ${w.h}; its list ${w.list}, its note ${w.doc}`);
    assert.equal(w.panel, 360);
    assert.ok(w.frame >= 270 && w.frame <= w.panel - w.rail + 1, `the Board gets what the side swap leaves (${w.frame})`);
    assert.ok(w.h >= 300, `and a tall column (${w.h})`);
    assert.ok(w.panelScroll <= w.panel, 'the panel does not scroll sideways');
    // The Board's own narrow layout (board.js ?compact=1): the page fits the frame, light and dark
    assert.match(fs.readFileSync(path.join(EXT, 'board.js'), 'utf8'), /compact/, 'board.js honours ?compact=1');
    assert.ok(w.boardScroll <= w.boardWidth + 1, `the Board does not scroll sideways at this width (${w.boardScroll} > ${w.boardWidth})`);
    assert.ok(w.boardWidth <= 292 + 1 && w.list >= w.boardWidth - 1, `the list is a strip across the top, not a column (${w.list} of ${w.boardWidth})`);
  });

  await t.test('C70: the Board page at 292 px, light and dark: no space header, a slim file picker, the note and the canvas use the full width, nothing scrolls sideways', async () => {
    fs.writeFileSync(path.join(spaces, 'Me', 'Plan.canvas'), JSON.stringify({ nodes: [{ id: 'a', type: 'text', text: 'Plan', x: 0, y: 0, width: 180, height: 80 }], edges: [] }));
    const boardUrl = `chrome-extension://${b.extId}/board.html?space=Me&compact=1#Reading/MEGATAB.md`;
    const W = 292;
    // The page is a tab of its own (the page remembers its open file in the address, so it is found by its start)
    const tabId = await b.sw('return (await chrome.tabs.create({ url: args[0], active: false })).id;', boardUrl);
    const onBoard = async (fn) => {
      const target = await waitFor(async () => {
        const { targetInfos } = await b.send('Target.getTargets');
        const x = targetInfos.find((i) => i.type === 'page' && i.url.startsWith(boardUrl.split('#')[0]));
        assert.ok(x, 'the Board page is not there yet');
        return x;
      });
      const { sessionId } = await b.send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
      try { return await fn(sessionId); } finally { await b.send('Target.detachFromTarget', { sessionId }).catch(() => {}); }
    };
    for (const [scheme, suffix] of [['light', ''], ['dark', '-dark']]) {
      await onBoard(async (s) => {
        const ev = (x) => evalIn(b, s, x);
        await b.send('Page.navigate', { url: 'about:blank' }, s); // each scheme starts on the note again
        await sleep(200);
        await b.send('Page.navigate', { url: boardUrl }, s);
        await sleep(300);
        await b.send('Emulation.setDeviceMetricsOverride', { width: W, height: 640, deviceScaleFactor: 2, mobile: false }, s);
        await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] }, s);
        try {
          const fits = async (what) => {
            const m = JSON.parse(await ev('JSON.stringify({ w: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth, bodyScroll: document.body.scrollWidth })'));
            assert.equal(m.w, W);
            assert.ok(m.scroll <= m.w && m.bodyScroll <= m.w, `${scheme}, ${what}: no sideways scroll (${JSON.stringify(m)})`);
          };
          await waitFor(async () => assert.match(await ev("document.querySelector('#doc')?.innerText || ''"), /Work the pipeline\./));
          // The Board's own space header is gone; the file list is one slim picker; the note has the width
          assert.equal(await ev("getComputedStyle(document.getElementById('space-name')).display"), 'none', 'the space name is left to the panel');
          assert.equal(await ev("document.getElementById('pick').getBoundingClientRect().height < 40 && document.getElementById('pick').offsetWidth > 200"), true, 'a slim picker across the top');
          assert.equal(await ev("document.getElementById('pick-name').textContent"), await ev("document.querySelector('#list .file.current .title').textContent"), 'the picker names the open file');
          assert.equal(await ev("document.getElementById('files').offsetParent"), null, 'the list is folded away');
          assert.ok(await ev("document.getElementById('list').getBoundingClientRect().height") < 110, 'the top strip is slim');
          { const dw = await ev("document.getElementById('doc').getBoundingClientRect().width"); assert.ok(dw >= W - 1, `the note gets the full width (${dw})`); }
          await fits('note');
          // The picker opens the list; choosing a file closes it
          await ev("document.getElementById('pick').click(), true");
          assert.equal(await ev("document.getElementById('pick').getAttribute('aria-expanded') + ':' + (document.getElementById('files').offsetParent !== null)"), 'true:true');
          await fits('picker open');
          await ev("[...document.querySelectorAll('#files .file')].find((x) => x.title === 'README.md').click(), true");
          await waitFor(async () => assert.match(await ev("document.getElementById('doc').innerText"), /A note\./));
          assert.equal(await ev("document.getElementById('files').offsetParent"), null, 'picking a file folds the list');
          assert.equal(await ev("document.getElementById('pick-name').textContent"), await ev("document.querySelector('#list .file.current .title').textContent"));
          // Editing in place keeps the width
          await ev("document.getElementById('mode').click(), true");
          await waitFor(async () => assert.equal(await ev("!!document.querySelector('#doc .overtype-container textarea, #doc textarea.overtype-input')"), true));
          assert.ok(await ev("document.querySelector('#doc textarea').getBoundingClientRect().right") <= W, 'the editor fits');
          await fits('editor');
          await ev("document.getElementById('mode').click(), true");
          await waitFor(async () => assert.equal(await ev("!document.querySelector('#doc textarea')"), true));
          await ev("document.getElementById('pick').click(), [...document.querySelectorAll('#files .file')].find((x) => x.title === 'Reading/MEGATAB.md').click(), true");
          await waitFor(async () => assert.match(await ev("document.getElementById('doc').innerText"), /Work the pipeline\./));
          // The picture of the note, as it will be in the panel
          await ev('document.activeElement?.blur(), true');
          await sleep(300);
          const shot = await b.send('Page.captureScreenshot', { format: 'png' }, s);
          const png = Buffer.from(shot.data, 'base64');
          assert.equal(png.readUInt32BE(16), W * 2, 'PNG is 292 px at 2x');
          fs.writeFileSync(path.join(DOCS, `side-notes-compact${suffix}.png`), png);
          // Canvas: the toolbar wraps inside the frame instead of running off it
          await ev("document.getElementById('room-canvas').click(), true");
          await waitFor(async () => assert.equal(await ev("!!document.querySelector('#canvas .cv-tools') && !!document.querySelector('#canvas .react-flow__node')"), true), { timeout: 15000 });
          await sleep(500);
          const c = JSON.parse(await ev(`JSON.stringify((() => { const r = document.querySelector('#canvas .cv-tools').getBoundingClientRect(); const c = document.getElementById('canvas').getBoundingClientRect();
            return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, canvasW: c.width, canvasH: c.height, buttons: [...document.querySelectorAll('#canvas .cv-tools button')].every((x) => x.getBoundingClientRect().right <= ${W} + 0.5 && x.getBoundingClientRect().left >= 0) }; })())`));
          assert.ok(c.left >= 0 && c.right <= W && c.buttons, `the canvas toolbar stays inside the frame (${JSON.stringify(c)})`);
          assert.ok(c.canvasW >= W - 1 && c.canvasH >= 300, `and the canvas has the room (${c.canvasW} x ${c.canvasH})`);
          await fits('canvas');
          if (process.env.MEGA_SHOTS) fs.writeFileSync(path.join(process.env.MEGA_SHOTS, `canvas-compact${suffix}.png`), Buffer.from((await b.send('Page.captureScreenshot', { format: 'png' }, s)).data, 'base64'));
          // axe on the compact page, canvas room
          await ev(`window.axe || (0, eval)(${JSON.stringify(AXE)}), true`);
          const bad = JSON.parse(await ev("(async () => JSON.stringify((await axe.run(document, { resultTypes: ['violations'] })).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id + ': ' + v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(', '))))()"));
          assert.deepEqual(bad, [], `axe, ${scheme}, compact Board`);
        } finally {
          await b.send('Emulation.setEmulatedMedia', { features: [] }, s);
          await b.send('Emulation.clearDeviceMetricsOverride', {}, s);
        }
      });
    }
    await b.sw('await chrome.tabs.remove(args[0]).catch(() => {});', tabId);
  });

  await t.test('C70: the how-it-works text edits in place in the panel and is saved to MEGATAB.md; the panel redraws without reloading the frame', async () => {
    const mt = path.join(spaces, 'Me', 'Reading', 'MEGATAB.md');
    const before = fs.readFileSync(mt, 'utf8');
    await frameEval("d.querySelector('#mode').click(), true");
    await waitFor(async () => assert.equal(await frameEval("!!d.querySelector('#doc .overtype-container')"), true));
    const origin = await frameEval('w.performance.timeOrigin');
    await b.withPage(panelUrl, async (s) => {
      await evalIn(b, s, "(() => { const f = document.getElementById('notes-frame'); f.contentWindow.focus(); const t = f.contentDocument.querySelector('textarea.overtype-input'); t.focus(); t.setSelectionRange(t.value.length, t.value.length); return true; })()");
      await b.send('Input.insertText', { text: 'Typed in the panel.\n' }, s);
    });
    await waitFor(async () => assert.equal(fs.readFileSync(mt, 'utf8'), before + 'Typed in the panel.\n'), { timeout: 3000, interval: 100 });
    // The panel draws again (a refresh, a setting): the frame and what he typed stay
    await ui("render(), refresh(), true");
    await sleep(400);
    assert.equal(await frameEval('w.performance.timeOrigin'), origin, 'the Board frame was not reloaded');
    assert.match(await frameEval("d.querySelector('textarea.overtype-input')?.value || ''"), /Typed in the panel\./);
    // Done, and back to Tabs: the frame is dropped (nothing keeps watching the folder from a hidden panel)
    await frameEval("d.querySelector('#mode').click(), true");
    await tabsMode();
    await waitFor(async () => assert.equal(await ui("document.getElementById('notes-frame')"), null), { timeout: 3000 });
  });

  await t.test('C70: swapping space in Notes mode shows that space\'s Notes; the mode follows; Tabs brings the list back', async () => {
    await ui("document.querySelector('.mode.notes').click(), true");
    await waitFor(async () => assert.equal(await ui("!!document.getElementById('notes-frame')"), true));
    await clickSpace('Zen');
    await waitFor(async () => assert.match(await ui("document.getElementById('notes-frame').src"), /board\.html\?space=Zen&compact=1/));
    await waitFor(async () => assert.match(await frameEval("d.getElementById('space-name')?.textContent || ''"), /Zen/));
    await clickSpace('Lab');
    await waitFor(async () => assert.match(await ui("document.getElementById('notes-frame').src"), /board\.html\?space=Lab&compact=1$/), { timeout: 5000 });
    assert.equal(await ui("document.getElementById('notes-frame').src.includes('#')"), false, 'Lab has no mega tab shown: no file is picked for it');
    await waitFor(async () => assert.match(await frameEval("d.getElementById('space-name')?.textContent || ''"), /Lab/));
    await tabsMode();
    await waitFor(async () => assert.equal(await ui('document.querySelectorAll(".mega").length > 0'), true));
    assert.equal(await ui("document.getElementById('notes-frame')"), null);
    assert.equal(await b.sw("return (await chrome.storage.local.get('megaPanelMode')).megaPanelMode;"), 'tabs');
    await clickSpace('Me');
  });

  // ---------------------------------------------------------------- accessibility and looking at it

  const axe = async (scheme) => b.withPage(panelUrl, async (s) => {
    await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] }, s);
    try {
      await evalIn(b, s, `window.axe || (0, eval)(${JSON.stringify(AXE)}), true`);
      return JSON.parse(await evalIn(b, s, `(async () => JSON.stringify((await axe.run(document, { resultTypes: ['violations'] })).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => ({ id: v.id, nodes: v.nodes.slice(0, 3).map((n) => n.target.join(' ') + ': ' + (n.any[0]?.message || n.all[0]?.message || '')) }))))()`));
    } finally {
      await b.send('Emulation.setEmulatedMedia', { features: [] }, s);
    }
  });

  const shoot = (file, scheme) => b.withPage(panelUrl, async (s) => {
    await b.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 640, deviceScaleFactor: 2, mobile: false }, s);
    await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] }, s);
    await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 }, s);
    await evalIn(b, s, 'document.activeElement?.blur(), true');
    await sleep(400);
    const r = await b.send('Page.captureScreenshot', { format: 'png' }, s);
    await b.send('Emulation.setEmulatedMedia', { features: [] }, s);
    await b.send('Emulation.clearDeviceMetricsOverride', {}, s);
    fs.mkdirSync(DOCS, { recursive: true });
    const png = Buffer.from(r.data, 'base64');
    fs.writeFileSync(path.join(DOCS, file), png);
    assert.equal(png.readUInt32BE(16), 720, 'PNG is 360 px at 2x');
  });

  await t.test('screenshots and axe: the side swap, the colour card, the choose state and Notes, light and dark', async () => {
    // Four spaces, four moods
    await ui("(async () => { for (const [s, c] of [['Me', 'blue'], ['Lab', 'green'], ['Zen', 'amber'], ['Kites', 'violet'], ['Garden', 'rose']]) await mega('setSpaceStyle', { space: s, color: c, label: null }); await refresh(); })()");
    await clickSpace('Me');
    await clickRow('Reading');
    for (const [scheme, suffix] of [['light', ''], ['dark', '-dark']]) await shoot(`side-swap${suffix}.png`, scheme);
    // The colour card
    await openCard();
    for (const [scheme, suffix] of [['light', ''], ['dark', '-dark']]) {
      await shoot(`side-swap-colors${suffix}.png`, scheme);
      assert.deepEqual(await axe(scheme), [], `axe, ${scheme}, colour card open`);
    }
    await ui("document.querySelector('.dot').click(), true");
    // A space with mega tabs but none shown yet
    await clickSpace('Lab');
    await b.action('(n) => createWs(n)', 'Lab · Cal');
    await waitFor(async () => assert.deepEqual((await view()).rows, ['Notes', 'Cal']));
    assert.deepEqual((await view()).current, [], 'none shown yet');
    for (const [scheme, suffix] of [['light', ''], ['dark', '-dark']]) {
      await shoot(`side-swap-choose${suffix}.png`, scheme);
      assert.deepEqual(await axe(scheme), [], `axe, ${scheme}, choose state`);
    }
    // Notes
    await clickSpace('Me');
    await notes();
    await waitFor(async () => assert.match(await frameEval("d.querySelector('#doc')?.innerText || ''"), /Work the pipeline\./));
    for (const [scheme, suffix] of [['light', ''], ['dark', '-dark']]) {
      await shoot(`side-notes${suffix}.png`, scheme);
      assert.deepEqual(await axe(scheme), [], `axe, ${scheme}, Notes mode`);
    }
    await tabsMode();
    await waitFor(async () => assert.equal(await ui("document.getElementById('notes-frame')"), null));
    for (const [scheme, suffix] of [['light', ''], ['dark', '-dark']]) assert.deepEqual(await axe(scheme), [], `axe, ${scheme}, Tabs mode`);
    assert.deepEqual(b.errors, [], 'unhandled errors in the service worker');
  });
});
