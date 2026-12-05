'use strict';
// C73 in a real Chromium: the edge rail is a column of mood-colored squares, one per space, in the panel's palette
// (light and dark); S, M and L change the squares; pointing at it widens it to show the names and leaving closes it
// again; hidden keeps it away until the pointer rests at the edge; a click goes to the space's last used mega tab,
// or lists its mega tabs and opens nothing; Back returns to the previous mega tab without a reload; reduced motion
// takes the motion away; axe finds nothing serious, light and dark. Screenshots: docs/edge-rail-*.png.
//
// Every click is a real mouse event through the DevTools protocol. The rail lives in a closed shadow root: the
// protocol can see into it, page scripts cannot. The browser loads a COPY of extension/ that holds
// http://127.0.0.1/* from the start (see edge.chromium.test.js for why Chrome's own question cannot be answered).
//
//   CHROME=<binary> node --test --test-concurrency=1 test/edge-rail.chromium.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { Chromium, waitFor, sleep } = require('./chromium');

const bin = process.env.CHROME;
const DOCS = path.join(__dirname, '..', 'docs');
const EXT_DIR = path.join(__dirname, '..', 'extension');
const AXE = fs.readFileSync(path.join(__dirname, 'vendor', 'axe-core', 'axe.min.js'), 'utf8');

// The mood colours as the panel writes them: light set first, then the dark set
const PALETTE = (() => {
  const css = fs.readFileSync(path.join(EXT_DIR, 'sidepanel.css'), 'utf8');
  const all = [...css.matchAll(/--h-(blue|green|amber|rose|violet|none):\s*#([0-9a-f]{6})/gi)].map((m) => [m[1], m[2]]);
  const rgb = (h) => `rgb(${parseInt(h.slice(0, 2), 16)}, ${parseInt(h.slice(2, 4), 16)}, ${parseInt(h.slice(4, 6), 16)})`;
  const set = (rows) => Object.fromEntries(rows.map(([n, h]) => [n, rgb(h)]));
  return { light: set(all.slice(0, 6)), dark: set(all.slice(6, 12)) };
})();

// ---------------------------------------------------------------- helpers

function startServer() {
  const hits = new Map();
  const server = http.createServer((req, res) => {
    const name = req.url.slice(1) || 'index';
    if (name !== 'favicon.ico') hits.set(name, (hits.get(name) || 0) + 1);
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(`<!doctype html><meta charset="utf-8"><title>${name}</title>
<style>body{margin:0;font:17px/1.6 Georgia,serif;color:#222;background:#fff}main{max-width:620px;margin:60px auto;padding:0 24px}
h1{font-size:34px;line-height:1.2;margin:0 0 18px}p{margin:0 0 18px;color:#444}nav{padding:14px 24px;border-bottom:1px solid #eee;font:14px system-ui;color:#888}
@media (prefers-color-scheme:dark){body{background:#151516;color:#ddd}p{color:#b8b8b8}nav{border-color:#2a2a2c}}</style>
<nav>example.test / ${name}</nav><main><h1>How a quiet desk works</h1>
<p>Most of the day is spent in a handful of places. A page that stays open for a week is part of the room, not a tab to hunt for.</p>
<p>Keeping each set of pages together, out of sight until it is needed, leaves the screen calm and the work where it was.</p>
<p>When the answer is a click away, nobody keeps twenty windows open just in case.</p></main>`);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, hits, base: `http://127.0.0.1:${server.address().port}/` })));
}

const evalIn = (b, s, expression, extra = {}) =>
  b.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, ...extra }, s).then((r) => {
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  });

async function attach(b, match) {
  const t = await waitFor(async () => {
    const { targetInfos } = await b.send('Target.getTargets');
    const x = targetInfos.find((i) => i.type === 'page' && match(i.url));
    if (!x) throw new Error('page not found');
    return x;
  });
  const { sessionId } = await b.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
  return { sessionId, targetId: t.targetId };
}
const detach = (b, s) => b.send('Target.detachFromTarget', { sessionId: s.sessionId }).catch(() => {});

function extensionCopy() {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-rail-ext-'));
  fs.cpSync(EXT_DIR, copy, { recursive: true, filter: (src) => path.basename(src) !== 'board-data' });
  const file = path.join(copy, 'manifest.json');
  const m = JSON.parse(fs.readFileSync(file, 'utf8'));
  m.host_permissions = ['http://127.0.0.1/*'];
  m.optional_host_permissions = ['http://127.0.0.1/*'];
  fs.writeFileSync(file, JSON.stringify(m));
  process.on('exit', () => fs.rmSync(copy, { recursive: true, force: true }));
  return copy;
}

const mouse = (b, s, type, x, y, extra = {}) => b.send('Input.dispatchMouseEvent', { type, x, y, button: 'none', buttons: 0, ...extra }, s);
const click = async (b, s, x, y) => {
  await mouse(b, s, 'mouseMoved', x, y);
  await mouse(b, s, 'mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 1 });
  await mouse(b, s, 'mouseReleased', x, y, { button: 'left', buttons: 0, clickCount: 1 });
};

// The rail's root element (.wrap) in the closed shadow root, as an object in the content script's world when
// `world` is given (a protocol call can reach a node there; the page's own scripts cannot)
async function railElement(b, s, world, wantShadow = false) {
  for (let i = 0; ; i++) {
    try {
      const hosted = await evalIn(b, s, `!!document.documentElement.querySelector(':scope > div[style*="2147483647"]')`);
      if (!hosted) return null;
      const { root } = await b.send('DOM.getDocument', { depth: -1, pierce: true }, s);
      const find = (n, fn) => {
        if (fn(n)) return n;
        for (const c of [...(n.children || []), ...(n.shadowRoots || [])]) {
          const f = find(c, fn);
          if (f) return f;
        }
        return null;
      };
      const shadow = find(root, (n) => n.shadowRootType === 'closed');
      const cls = (n) => (n.attributes || [])[(n.attributes || []).indexOf('class') + 1] || '';
      const wrap = shadow && find(shadow, (n) => n.nodeName === 'DIV' && /\bwrap\b/.test(cls(n)));
      if (!wrap) return null;
      const { object } = await b.send('DOM.resolveNode', { nodeId: (wantShadow ? shadow : wrap).nodeId, ...(world ? { executionContextId: world } : {}) }, s);
      return object;
    } catch (e) {
      if (i >= 3 || !/No node with given id|Could not find node|Cannot find context/.test(e.message)) throw e;
      await sleep(30);
    }
  }
}

const INFO = `function () {
  const rect = (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };
  const panel = this.querySelector('.panel');
  const first = panel.querySelector('.lab');
  return JSON.stringify({
    cls: this.className,
    panel: rect(panel),
    panelBg: getComputedStyle(panel).backgroundColor,
    items: [...panel.querySelectorAll('button')].map((b) => ({
      cls: b.className, label: b.getAttribute('aria-label'), text: b.textContent.trim(), disabled: b.disabled,
      current: b.getAttribute('aria-current'), hue: b.dataset.hue || null, box: rect(b), sq: rect(b.querySelector('.sq')),
      color: getComputedStyle(b.querySelector('.sq')).backgroundColor, labW: rect(b.querySelector('.lab')).w,
      labOpacity: getComputedStyle(b.querySelector('.lab')).opacity,
    })),
    fly: this.querySelector('.fly') ? [...this.querySelectorAll('.fly button')].map((b) => ({ text: b.textContent.trim(), box: rect(b) })) : null,
    flyEmpty: !!this.querySelector('.fly .empty'),
    labTransition: getComputedStyle(first).transitionDuration,
    wrapAnimation: getComputedStyle(this).animationName,
    wrapTransition: getComputedStyle(this).transitionDuration,
  });
}`;

async function rail(b, s) {
  const o = await railElement(b, s);
  if (!o) return null;
  const r = await b.send('Runtime.callFunctionOn', { objectId: o.objectId, functionDeclaration: INFO, returnByValue: true }, s);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description);
  return JSON.parse(r.result.value);
}

// Waits until the rail satisfies `ok`; the last reading is the answer
async function railUntil(b, s, ok, what, timeout = 4000) {
  const end = Date.now() + timeout;
  let last = null;
  for (;;) {
    last = await rail(b, s).catch(() => null);
    if (ok(last)) return last;
    if (Date.now() > end) throw new Error(`${what}; last reading: ${JSON.stringify(last)?.slice(0, 600)}`);
    await sleep(40);
  }
}

async function inContentScript(b, s, expression) {
  await b.send('Runtime.enable', {}, s.sessionId);
  const ctx = await waitFor(async () => {
    const c = b.contexts.filter((x) => x.sessionId === s.sessionId && x.origin === `chrome-extension://${b.extId}` && x.auxData?.type === 'isolated').at(-1);
    if (!c) throw new Error('no content script in this page');
    return c;
  }, { timeout: 5000 });
  return { ctx, value: await evalIn(b, s.sessionId, expression, { contextId: ctx.id }) };
}

// axe on the rail. Its shadow root is closed, and axe walks only open ones, so the exact markup and style of the
// closed root are copied into an open root in the same page, on top of the original (which is hidden meanwhile), and
// axe runs on that copy. `widened` shows the names (the class the hidden size uses: the same rule that opens the
// names under the pointer).
async function axeOnRail(b, s, widened) {
  const { ctx } = await inContentScript(b, { sessionId: s }, 'window.axe || (0, eval)(' + JSON.stringify(AXE) + '), true');
  const o = await railElement(b, s, ctx.id, true);
  const r = await b.send('Runtime.callFunctionOn', {
    objectId: o.objectId, awaitPromise: true, returnByValue: true, arguments: [{ value: !!widened }],
    functionDeclaration: `async function (widened) {
      const original = document.documentElement.querySelector(':scope > div[style*="2147483647"]');
      const copy = document.createElement('div');
      copy.style.cssText = 'all: initial; position: fixed; z-index: 2147483647; top: 0; left: 0; width: 0; height: 0;';
      const root = copy.attachShadow({ mode: 'open' });
      root.innerHTML = this.innerHTML;
      original.style.visibility = 'hidden';
      document.documentElement.append(copy);
      try {
        const wrap = root.querySelector('.wrap');
        if (widened) wrap.classList.add('hidden');
        await new Promise((r) => setTimeout(r, 350));
        const r = await axe.run(wrap, { resultTypes: ['violations'], runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } });
        return JSON.stringify({ checked: r.passes.length + r.violations.length, found: r.violations.map((v) => ({
          id: v.id, impact: v.impact, help: v.help,
          nodes: v.nodes.slice(0, 4).map((n) => ({ target: n.target.join(' '), why: (n.any[0]?.message || n.all[0]?.message || n.none[0]?.message || '').slice(0, 200) })),
        })) });
      } finally {
        copy.remove();
        original.style.visibility = '';
      }
    }`,
  }, s);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return JSON.parse(r.result.value);
}

// ---------------------------------------------------------------- one browser, in order

test('C73 edge rail: squares in the panel palette, S/M/L, hover, hidden, click, Back, reduced motion, axe, screenshots', { skip: !bin && 'CHROME is not set', timeout: 600000 }, async (t) => {
  const { server, hits, base } = await startServer();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-rail-chromium-'));
  const b = new Chromium(bin, profile, extensionCopy());
  b.contexts = [];
  const receive = b.receive.bind(b);
  b.receive = (msg) => {
    if (msg.method === 'Runtime.executionContextCreated') b.contexts.push({ sessionId: msg.sessionId, ...msg.params.context });
    receive(msg);
  };
  await b.launch({ restore: 'newtab' });
  t.after(async () => {
    await b.kill();
    server.close();
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  });
  const win = await waitFor(async () => {
    const { windowWs } = await b.sw("return chrome.storage.session.get('windowWs');");
    const id = Object.keys(windowWs || {})[0];
    assert.ok(id, 'no main window assigned yet');
    return Number(id);
  });

  const idle = () => waitFor(async () => assert.equal(await b.sw("return !!(await chrome.storage.session.get('pendingSwitch')).pendingSwitch;"), false));
  const windowWs = () => b.sw('return (await chrome.storage.session.get("windowWs")).windowWs[args[0]];', win);
  const wsIds = async () => Object.fromEntries((await b.sw('return (await chrome.storage.local.get("workspaces")).workspaces.map((w) => [w.name, w.id]);')));
  const setEdge = (v) => b.sw('return edgeSet(args[0]);', v);
  // Web pages only: a stash page is how the engine keeps a hidden mega tab, not a page someone opened
  const allTabs = () => b.sw('return (await chrome.tabs.query({})).map((t) => t.url || t.pendingUrl).filter((u) => /^https?:/.test(u));');

  // Four spaces with a mood each. Me has two mega tabs, each with a page; Quiet has a mega tab nobody ever showed.
  const SPACES = [['Me', 'blue', ['Reading', 'Archive']], ['Garden', 'green', ['Herbs']], ['Rest', 'violet', ['Reading']], ['Quiet', 'amber', ['Spare']]];
  for (const [space, , megas] of SPACES) for (const m of megas) await b.action('(n) => createWs(n)', `${space} · ${m}`);
  for (const [space, hue] of SPACES) await b.sw('return megaSetSpaceStyle(args[0], { color: args[1] });', space, hue);
  await idle();
  const ids = await wsIds();
  // A page in each mega tab but Spare: show the mega tab, open the page in it. The last one shown is Reading.
  const pageOf = (mega) => base + mega.toLowerCase();
  for (const [space, , megas] of SPACES) {
    for (const m of megas) {
      if (m === 'Spare') continue;
      await b.sw('await userAction(() => showWs(args[0], args[1]));', win, ids[`${space} · ${m}`]);
      await idle();
      await b.sw('await chrome.tabs.create({ windowId: args[0], url: args[1], active: true });', win, pageOf(m));
      await waitFor(async () => assert.ok(await b.sw('return (await chrome.tabs.query({ windowId: args[0] })).some((t) => t.url === args[1] && t.status === "complete");', win, pageOf(m))));
    }
  }
  assert.equal(await windowWs(), ids['Rest · Reading']);
  // Last used: Archive (Me), Herbs (Garden), Reading (Rest); Quiet has none
  assert.deepEqual(await b.sw('return (await chrome.storage.local.get("lastMega")).lastMega;').then((x) => Object.keys(x).sort()), ['Garden', 'Me', 'Rest']);

  await setEdge({ on: true, side: 'left', size: 'm' });
  const readingUrl = pageOf('Reading');
  const reading = await attach(b, (u) => u === readingUrl);
  t.after(() => detach(b, reading));
  await b.send('Page.bringToFront', {}, reading.sessionId);
  await b.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 700, deviceScaleFactor: 1, mobile: false }, reading.sessionId);
  const R = reading.sessionId;
  const park = () => mouse(b, R, 'mouseMoved', 700, 500);
  const SPACE_NAMES = ['Me', 'Garden', 'Rest', 'Quiet'];
  const squares = (r) => r.items.filter((i) => /\bspace\b/.test(i.cls));

  await t.test('C73: M: one square per space in the panel palette, Back on top, Open panel last; the current space is marked', async () => {
    const r = await railUntil(b, R, (x) => x && squares(x).length === 4, 'the rail has not come');
    assert.equal(r.items[0].label, 'Back');
    assert.equal(r.items.at(-1).label, 'Open panel');
    assert.deepEqual(squares(r).map((i) => i.label), SPACE_NAMES);
    const want = { Me: 'blue', Garden: 'green', Rest: 'violet', Quiet: 'amber' };
    for (const i of squares(r)) {
      assert.equal(i.hue, want[i.label]);
      assert.equal(i.color, PALETTE.light[want[i.label]], `${i.label} is the panel's ${want[i.label]}`);
      assert.equal(Math.round(i.sq.w), 16);
      assert.equal(Math.round(i.sq.h), 16, 'a square');
    }
    assert.deepEqual(squares(r).filter((i) => i.current).map((i) => i.label), ['Rest']);
    assert.ok(r.items[0].sq.y < squares(r)[0].sq.y, 'Back is above the first space');
    assert.ok(r.panel.x < 20, 'at the left edge');
    // Quiet at rest: the names are closed, so the rail is narrow
    assert.ok(r.panel.w < 50, `the rail is ${r.panel.w} px wide at rest`);
    assert.ok(r.items.every((i) => i.labW === 0), 'no name is open');
  });

  await t.test('C73: M: the dark palette follows prefers-color-scheme', async () => {
    await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }, R);
    try {
      const r = await railUntil(b, R, (x) => x && squares(x)[0]?.color === PALETTE.dark.blue, 'the dark colours have not come');
      for (const [name, hue] of [['Me', 'blue'], ['Garden', 'green'], ['Rest', 'violet'], ['Quiet', 'amber']]) {
        assert.equal(squares(r).find((i) => i.label === name).color, PALETTE.dark[hue]);
      }
      assert.equal(r.panelBg, 'rgb(28, 28, 30)');
    } finally {
      await b.send('Emulation.setEmulatedMedia', { features: [] }, R);
    }
  });

  await t.test('C73: S, M and L from Settings change the squares; the open page follows without a reload', async () => {
    const settingsUrl = `chrome-extension://${b.extId}/settings.html`;
    await b.sw('await chrome.windows.create({ url: args[0], type: "popup", width: 760, height: 900, focused: false });', settingsUrl);
    const st = await attach(b, (u) => u === settingsUrl);
    try {
      await waitFor(() => evalIn(b, st.sessionId, 'document.readyState === "complete" && !!document.getElementById("auto").options.length || Promise.reject(new Error("loading"))'));
      assert.equal(await evalIn(b, st.sessionId, 'document.querySelector("input[name=size]:checked").value'), 'm');
      const timeOrigin = await evalIn(b, R, 'performance.timeOrigin');
      const got = {};
      for (const [value, px] of [['s', 12], ['l', 24], ['m', 16]]) {
        await b.send('Page.bringToFront', {}, st.sessionId);
        const at = JSON.parse(await evalIn(b, st.sessionId, `(() => { const e = document.querySelector('input[name=size][value=${value}]'); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2 }); })()`));
        await click(b, st.sessionId, at.x, at.y);
        await waitFor(async () => assert.equal((await b.sw("return (await chrome.storage.local.get('megaEdge')).megaEdge;")).size, value));
        await b.send('Page.bringToFront', {}, R);
        const r = await railUntil(b, R, (x) => x && squares(x).length === 4 && Math.round(squares(x)[0].sq.w) === px, `the squares did not become ${px} px`);
        got[value] = { sq: Math.round(squares(r)[0].sq.w), panelW: Math.round(r.panel.w), panelH: Math.round(r.panel.h) };
        assert.ok(r.items.every((i) => i.box.w >= 24 && i.box.h >= 24), `${value}: every square can be hit (24 px at least)`);
      }
      assert.deepEqual(Object.values(got).map((g) => g.sq), [12, 24, 16]);
      assert.ok(got.s.panelH < got.m.panelH && got.m.panelH < got.l.panelH, `the rail grows with the size: ${JSON.stringify(got)}`);
      assert.equal(await evalIn(b, R, 'performance.timeOrigin'), timeOrigin, 'the page was not reloaded');
      // The setting also names the side and keeps all four choices
      assert.deepEqual(await b.sw("return (await chrome.storage.local.get('megaEdge')).megaEdge;"), { on: true, side: 'left', size: 'm' });
    } finally {
      await detach(b, st);
      await b.sw('for (const w of await chrome.windows.getAll({ populate: true, windowTypes: ["popup"] })) await chrome.windows.remove(w.id);');
      await b.send('Page.bringToFront', {}, R);
    }
  });

  await t.test('C73: pointing at the rail widens it to the names; leaving closes it again', async () => {
    const rest = await rail(b, R);
    const home = squares(rest)[0].sq;
    await mouse(b, R, 'mouseMoved', home.x + home.w / 2, home.y + home.h / 2);
    const open = await railUntil(b, R, (x) => x && x.items.every((i) => i.labW > 20) && x.panel.w > 90, 'the names did not open');
    assert.ok(open.panel.w > rest.panel.w + 60, `${rest.panel.w} -> ${open.panel.w}`);
    assert.deepEqual(squares(open).map((i) => i.text), SPACE_NAMES);
    assert.ok(Math.abs(open.panel.x - rest.panel.x) < 1, 'it widens inward, the edge does not move');
    await park();
    const closed = await railUntil(b, R, (x) => x && x.items.every((i) => i.labW === 0) && x.panel.w < 50, 'it did not close');
    assert.ok(closed.panel.w < 50);
  });

  await t.test('C73: reduced motion: no transition and no animation', async () => {
    const before = await rail(b, R);
    assert.notEqual(before.labTransition, '0s', 'with motion, the names ease open');
    await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }, R);
    try {
      const r = await railUntil(b, R, (x) => x && x.labTransition === '0s', 'the transition was not removed');
      assert.equal(r.wrapTransition, '0s');
      assert.equal(r.wrapAnimation, 'none');
      // The names still open, at once
      const home = squares(r)[0].sq;
      await mouse(b, R, 'mouseMoved', home.x + home.w / 2, home.y + home.h / 2);
      await railUntil(b, R, (x) => x && x.items.every((i) => i.labW > 20), 'the names did not open', 500);
      await park();
      await railUntil(b, R, (x) => x && x.items.every((i) => i.labW === 0), 'the names did not close', 500);
    } finally {
      await b.send('Emulation.setEmulatedMedia', { features: [] }, R);
    }
  });

  await t.test('C73: axe finds nothing serious: rail at rest and widened, light and dark', async () => {
    for (const dark of [false, true]) {
      await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }, R);
      try {
        for (const widened of [false, true]) {
          if (widened) {
            const r = await rail(b, R);
            const home = squares(r)[0].sq;
            await mouse(b, R, 'mouseMoved', home.x + home.w / 2, home.y + home.h / 2);
            await railUntil(b, R, (x) => x && x.items.every((i) => i.labW > 20), 'the names did not open');
            await sleep(250);
          } else {
            await park();
            await railUntil(b, R, (x) => x && x.items.every((i) => i.labW === 0), 'the names did not close');
          }
          const { checked, found } = await axeOnRail(b, R, widened);
          assert.ok(checked > 5, `axe ran ${checked} checks`);
          assert.deepEqual(found, [], `${dark ? 'dark' : 'light'} ${widened ? 'widened' : 'at rest'}: ` + found.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target + ' ' + n.why).join(' | ')}`).join('\n'));
        }
      } finally {
        await b.send('Emulation.setEmulatedMedia', { features: [] }, R);
        await park();
      }
    }
  });

  await t.test('screenshots: S, M, L at rest and M widened, light and dark (docs/edge-rail-*.png)', async () => {
    fs.mkdirSync(DOCS, { recursive: true });
    const shot = async (file) => {
      await sleep(350);   // the names have settled
      const r = await b.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 170, width: 440, height: 360, scale: 2 } }, R);
      fs.writeFileSync(path.join(DOCS, file), Buffer.from(r.data, 'base64'));
    };
    for (const scheme of ['light', 'dark']) {
      await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] }, R);
      const suffix = scheme === 'dark' ? '-dark' : '';
      for (const size of ['s', 'm', 'l']) {
        await setEdge({ on: true, side: 'left', size });
        await railUntil(b, R, (x) => x && squares(x).length === 4 && x.cls.includes(` ${size}`), `size ${size} did not draw`);
        await park();
        await railUntil(b, R, (x) => x && x.items.every((i) => i.labW === 0), 'closed');
        await shot(`edge-rail-${size}${suffix}.png`);
      }
      await setEdge({ on: true, side: 'left', size: 'm' });
      const r = await railUntil(b, R, (x) => x && squares(x).length === 4 && x.cls.includes(' m'), 'size m did not draw');
      const home = squares(r)[1].sq;
      await mouse(b, R, 'mouseMoved', home.x + home.w / 2, home.y + home.h / 2);
      await railUntil(b, R, (x) => x && x.items.every((i) => i.labW > 20), 'the names did not open');
      await shot(`edge-rail-hover${suffix}.png`);
      await park();
      await railUntil(b, R, (x) => x && x.items.every((i) => i.labW === 0), 'closed');
    }
    await b.send('Emulation.setEmulatedMedia', { features: [] }, R);
    for (const f of ['s', 'm', 'l', 'hover'].flatMap((n) => [`edge-rail-${n}.png`, `edge-rail-${n}-dark.png`])) assert.ok(fs.statSync(path.join(DOCS, f)).size > 3000, f);
  });

  await t.test('C73: a click on a space shows its last used mega tab; no page is loaded, no tab is opened', async () => {
    const tabsBefore = await allTabs();
    const hitsBefore = new Map(hits);
    const r = await rail(b, R);
    const motel = squares(r).find((i) => i.label === 'Me').sq;
    await click(b, R, motel.x + motel.w / 2, motel.y + motel.h / 2);
    await waitFor(async () => assert.equal(await windowWs(), ids['Me · Archive'], 'Archive was the last used one of Me'));
    await idle();
    assert.deepEqual((await allTabs()).sort(), tabsBefore.sort(), 'the same tabs, none opened');
    assert.deepEqual(new Map(hits), hitsBefore, 'no page was fetched again');
  });

  await t.test('C73: Back returns to the previous mega tab, across spaces, without a reload', async () => {
    const callsUrl = pageOf('Archive');
    const calls = await attach(b, (u) => u === callsUrl);
    try {
      await b.send('Page.bringToFront', {}, calls.sessionId);
      await b.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 700, deviceScaleFactor: 1, mobile: false }, calls.sessionId);
      const before = await railUntil(b, calls.sessionId, (x) => x && squares(x).length === 4 && !x.items[0].disabled && squares(x).find((i) => i.current)?.label === 'Me', 'the rail on this page does not show Me as the current space and Back ready');
      const origin = await evalIn(b, calls.sessionId, 'performance.timeOrigin');
      const hitsBefore = new Map(hits);
      const back = before.items[0].sq;
      await click(b, calls.sessionId, back.x + back.w / 2, back.y + back.h / 2);
      await waitFor(async () => assert.equal(await windowWs(), ids['Rest · Reading'], 'Back went to the mega tab shown before (Rest)'));
      await idle();
      assert.deepEqual(new Map(hits), hitsBefore, 'no page was fetched again');
      // The pages are the same pages: nothing reloaded
      assert.equal(await evalIn(b, calls.sessionId, 'performance.timeOrigin'), origin);
      assert.equal(await evalIn(b, R, 'performance.timeOrigin') > 0, true);
    } finally {
      await detach(b, calls);
      await b.send('Page.bringToFront', {}, R);
    }
    // And Back again goes forward to Archive, like Alt-Tab
    const r = await railUntil(b, R, (x) => x && !x.items[0].disabled && squares(x).find((i) => i.current)?.label === 'Rest', 'Back is not ready after the first Back');
    await click(b, R, r.items[0].sq.x + r.items[0].sq.w / 2, r.items[0].sq.y + r.items[0].sq.h / 2);
    await waitFor(async () => assert.equal(await windowWs(), ids['Me · Archive']));
    await idle();
    await b.sw('await userAction(() => showWs(args[0], args[1]));', win, ids['Rest · Reading']);
    await idle();
    await b.send('Page.bringToFront', {}, R);
  });

  await t.test('C73: Back has nowhere to go: it is dimmed and does nothing', async () => {
    await b.sw('const s = await chrome.storage.session.get("prevWs"); await chrome.storage.session.set({ prevWs: {} });');
    // A pointer entering the rail asks again
    const r0 = await rail(b, R);
    const sq = squares(r0)[0].sq;
    await mouse(b, R, 'mouseMoved', sq.x + sq.w / 2, sq.y + sq.h / 2);
    const r = await railUntil(b, R, (x) => x && x.items[0].disabled, 'Back was not dimmed');
    assert.equal(r.items[0].disabled, true);
    await click(b, R, r.items[0].sq.x + r.items[0].sq.w / 2, r.items[0].sq.y + r.items[0].sq.h / 2);
    await sleep(300);
    assert.equal(await windowWs(), ids['Rest · Reading'], 'a click on a dimmed Back changed nothing');
    await park();
  });

  await t.test('C73: a space with no last used mega tab lists its mega tabs and opens nothing; Esc closes the list; a choice shows that mega tab', async () => {
    const tabsBefore = await allTabs();
    const hitsBefore = new Map(hits);
    const r0 = await rail(b, R);
    const quiet = squares(r0).find((i) => i.label === 'Quiet').sq;
    await click(b, R, quiet.x + quiet.w / 2, quiet.y + quiet.h / 2);
    const r = await railUntil(b, R, (x) => x && x.fly, 'the list did not come');
    assert.deepEqual(r.fly.map((m) => m.text), ['Spare']);
    assert.equal(await windowWs(), ids['Rest · Reading'], 'nothing was switched');
    assert.deepEqual((await allTabs()).sort(), tabsBefore.sort(), 'nothing was opened');
    assert.deepEqual(new Map(hits), hitsBefore);
    // Esc closes the list and leaves the rail
    await b.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, R);
    await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, R);
    const gone = await railUntil(b, R, (x) => x && !x.fly, 'Esc did not close the list');
    assert.equal(squares(gone).length, 4, 'the rail stays');
    // Again, and a choice
    await click(b, R, quiet.x + quiet.w / 2, quiet.y + quiet.h / 2);
    const again = await railUntil(b, R, (x) => x && x.fly, 'the list did not come again');
    await click(b, R, again.fly[0].box.x + again.fly[0].box.w / 2, again.fly[0].box.y + again.fly[0].box.h / 2);
    await waitFor(async () => assert.equal(await windowWs(), ids['Quiet · Spare']));
    await idle();
    assert.deepEqual((await allTabs()).sort(), tabsBefore.sort(), 'still nothing opened');
    await b.sw('await userAction(() => showWs(args[0], args[1]));', win, ids['Rest · Reading']);
    await idle();
    await b.send('Page.bringToFront', {}, R);
  });

  await t.test('C73: hidden: nothing at the edge until the pointer rests there; it shows with the names and slides away', async () => {
    await setEdge({ on: true, side: 'left', size: 'hidden' });
    await waitFor(async () => assert.equal(await rail(b, R), null));
    await mouse(b, R, 'mouseMoved', 60, 300);
    await sleep(600);
    assert.equal(await rail(b, R), null, 'not outside the strip');
    await mouse(b, R, 'mouseMoved', 2, 300);
    const shown = await railUntil(b, R, (x) => x, 'the rail did not come from the edge');
    assert.ok(shown.cls.includes('hidden'));
    assert.ok(shown.items.every((i) => i.labW > 20), 'with the names');
    assert.deepEqual(squares(shown).map((i) => i.label), SPACE_NAMES);
    const t0 = Date.now();
    await park();
    await railUntil(b, R, (x) => x === null, 'the rail did not leave', 3000);
    assert.ok(Date.now() - t0 >= 380, `it waited ${Date.now() - t0} ms before leaving`);
    // Reduced motion: no slide, gone at once after the wait
    await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }, R);
    try {
      await mouse(b, R, 'mouseMoved', 2, 300);
      await railUntil(b, R, (x) => x, 'the rail did not come');
      assert.equal((await rail(b, R)).wrapAnimation, 'none');
    } finally {
      await b.send('Emulation.setEmulatedMedia', { features: [] }, R);
    }
    await park();
    await railUntil(b, R, (x) => x === null, 'the rail did not leave', 3000);
  });

  await t.test('C73: screenshot of the rail that comes from the edge (hidden mode)', async () => {
    await mouse(b, R, 'mouseMoved', 2, 350);
    await railUntil(b, R, (x) => x && squares(x).some((i) => i.current) && !x.items[0].disabled, 'the rail did not come showing the current space and Back');
    await sleep(350);
    const r = await b.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 170, width: 440, height: 360, scale: 2 } }, R);
    fs.writeFileSync(path.join(DOCS, 'edge-rail-hidden.png'), Buffer.from(r.data, 'base64'));
    await park();
    await railUntil(b, R, (x) => x === null, 'the rail did not leave', 3000);
  });

  await t.test('C73: off: no rail, nothing registered', async () => {
    await setEdge({ on: false, side: 'left', size: 'm' }).catch(() => {});   // this copy cannot let go of its required permission; the setting and script go
    await waitFor(async () => assert.equal(await rail(b, R), null));
    assert.deepEqual(await b.sw('return (await chrome.scripting.getRegisteredContentScripts()).map((s) => s.id);'), []);
  });

  assert.deepEqual(b.errors, [], 'no unhandled error in the service worker');
});
