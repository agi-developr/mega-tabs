'use strict';
// MT-Ship2/3 T1 (ISA C95): the room page requests nothing from the network.
// A room file in the temp rooms folder holds a picture, a model and a sound whose src is https; a note holds a markdown
// image, a raw <img> and a srcset with https addresses. With the room open and the reader on that note:
//   - 0 requests to a URL that is not this extension's own (CDP Network domain on the room page, from a reload on)
//   - 0 page errors; the three remote things stand as quiet tiles (kind text) that keep their titles; the note's remote
//     images show their alt text
//   - run twice: with bubble.html's Content-Security-Policy, and with that meta removed from a temp copy of the extension,
//     so the page's own guards alone must hold (manager condition 3). With the CSP on, a CSP violation counts as a miss
//     of the guards too.
// Every host name resolves to nothing in this browser (--host-resolver-rules), so a miss can never reach the net.
// Set-up as bubble-steady: Chrome for Testing, throwaway profile, temp spaces and rooms folders, the worktree's host
// installed for the TEST profile only. His Chrome, ~/Spaces and his rooms are never touched.
//   CHROME=<binary> node --test test/remote-src.chromium.test.js       SHOTS=<dir> keeps the shots

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Chromium, waitFor, sleep } = require('./chromium');
const { install } = require('../install-host');

const bin = process.env.CHROME;
const EXT = path.join(__dirname, '..', 'extension');
const BUNDLE = path.join(EXT, 'bubble', 'app.js');
const CSP = /<meta http-equiv="Content-Security-Policy"[^>]*>\s*/;
// a plain-colour PNG, w x h, made here (zlib only): the note's own pictures, big enough to see in a shot
function makePng(w, h, [r, g, bl]) {
  const zlib = require('node:zlib');
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td)); return Buffer.concat([len, td, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3).map((_, i) => [r, g, bl][i % 3])]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(h).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}
const PNG = makePng(160, 90, [46, 125, 200]); // beside the note: blue
const PNG_SUB = makePng(160, 90, [220, 140, 40]); // in its subfolder: orange

// MT-Ship4 T10: a note's own pictures come through the helper; beside the note and in a subfolder they show, a ".." path, an
// absolute one, a link that points outside the note's folder, a .png that is not a picture and a .pdf show their alt text, and
// none of them is ever requested (not from the extension, not from the net)
const LOCAL_SHOWN = ['a local picture', 'in a subfolder'];
const LOCAL_ALT = ['climbs out', 'absolute', 'a link out', 'not a picture', 'a pdf'];
function makeRoot() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-remote-root-')));
  const away = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-remote-away-'))); // outside Spaces
  fs.writeFileSync(path.join(away, 'secret.png'), PNG);
  const brain = path.join(root, 'Lab', 'Brain');
  fs.mkdirSync(brain, { recursive: true });
  for (let i = 1; i <= 3; i++) {
    const f = path.join(brain, `note-${i}.md`);
    fs.writeFileSync(f, `# Test note ${i}\n\nA line of test text for note ${i}.\n`);
    const t = new Date(Date.UTC(2026, 0, i));
    fs.utimesSync(f, t, t);
  }
  fs.writeFileSync(path.join(brain, 'pic.png'), PNG);
  fs.mkdirSync(path.join(brain, 'img'));
  fs.writeFileSync(path.join(brain, 'img', 'a.png'), PNG_SUB);
  fs.writeFileSync(path.join(root, 'Lab', 'up.png'), PNG); // in the space, outside the note's folder
  fs.symlinkSync(path.join(away, 'secret.png'), path.join(brain, 'out.png'));
  fs.writeFileSync(path.join(brain, 'fake.png'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  fs.writeFileSync(path.join(brain, 'paper.pdf'), '%PDF-1.4');
  fs.writeFileSync(path.join(brain, 'remote.md'), [
    '# Remote pictures', '',
    'Before the pictures.', '',
    '![a remote chart](https://pictures.invalid/chart.png)', '',
    '<img src="https://pictures.invalid/raw.png" alt="a raw remote picture">', '',
    '<img srcset="https://pictures.invalid/set.png 2x" alt="a srcset picture">', '',
    '![a local picture](pic.png)', '',
    '![in a subfolder](img/a.png)', '',
    '![climbs out](../up.png)', '',
    '![absolute](/pic.png)', '',
    '![a link out](out.png)', '',
    '![not a picture](fake.png)', '',
    '![a pdf](paper.pdf)', '',
    'After the pictures.', '',
  ].join('\n'));
  return { root, away };
}
const evalIn = (b, s, expression) =>
  b.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, s).then((r) => {
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  });
async function pageTarget(b, prefix) {
  return waitFor(async () => {
    const { targetInfos } = await b.send('Target.getTargets');
    const x = targetInfos.find((i) => i.type === 'page' && i.url.startsWith(prefix));
    if (!x) throw new Error(`no page starting with ${prefix}`);
    return x;
  }, { timeout: 30000 });
}
const attach = async (b, targetId) => (await b.send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
const mouse = (b, s, type, x, y, button = 'none', buttons = 0) => b.send('Input.dispatchMouseEvent', { type, x, y, button, buttons, clickCount: type === 'mouseMoved' ? 0 : 1 }, s);
async function clickSel(b, s, selector) {
  const r = await evalIn(b, s, `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  assert.ok(r, `no ${selector}`);
  await mouse(b, s, 'mouseMoved', r[0], r[1]); await mouse(b, s, 'mousePressed', r[0], r[1], 'left', 1); await mouse(b, s, 'mouseReleased', r[0], r[1], 'left', 0);
}
const probe = (b, s) => evalIn(b, s, 'JSON.stringify(window.__bubbleThingsProbe ? window.__bubbleThingsProbe() : null)').then((t) => JSON.parse(t || 'null'));
// before any page script: page errors and CSP violations
// (a picture that fails to load is not a page error: it is kept apart, with its address, in __resErrs)
const COLLECT = `(() => { window.__errs = []; window.__csp = []; window.__resErrs = [];
  addEventListener('error', (e) => { if (e.target && e.target !== window && e.target.tagName) __resErrs.push(e.target.tagName + ' ' + (e.target.currentSrc || e.target.src || '')); else __errs.push('error ' + e.message); }, true);
  addEventListener('unhandledrejection', (e) => __errs.push('rejection ' + (e.reason && e.reason.message || e.reason)));
  document.addEventListener('securitypolicyviolation', (e) => __csp.push(e.violatedDirective + ' ' + e.blockedURI));
  { const ce = console.error.bind(console); console.error = (...a) => { __errs.push('console ' + a.map(String).join(' ').slice(0, 200)); ce(...a); }; }
})();`;

const REMOTE = [
  { id: 'remote-pic', kind: 'image', src: 'https://pictures.invalid/kitten.jpg', title: 'Remote kitten', at: [-3.2, -4.6] },
  { id: 'remote-model', kind: 'model', src: 'https://models.invalid/robot.glb', title: 'Remote robot', at: [3.2, -4.6] },
  { id: 'remote-voice', kind: 'voice', src: 'https://sounds.invalid/hello.mp3', title: 'Remote hello', at: [0, -6.2] },
];

async function run(t, { csp }) {
  assert.ok(fs.existsSync(BUNDLE), 'extension/bubble/app.js is missing: run bun build-ext.ts in proto/redesign/clouds3d');
  const { root, away } = makeRoot();
  const rooms = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-remote-rooms-')));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-remote-chromium-'));
  let ext;
  if (!csp) {
    // a temp copy of the extension with the CSP meta removed: the guards alone
    ext = fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-remote-ext-'));
    fs.cpSync(EXT, ext, { recursive: true, filter: (src) => path.basename(src) !== 'board-data' });
    const html = fs.readFileSync(path.join(ext, 'bubble.html'), 'utf8');
    assert.match(html, CSP, 'bubble.html carries the CSP meta');
    fs.writeFileSync(path.join(ext, 'bubble.html'), html.replace(CSP, ''));
  }
  const b = ext ? new Chromium(bin, profile, ext) : new Chromium(bin, profile);
  install({ id: b.extId, manifestDir: path.join(profile, 'NativeMessagingHosts'), wrapperDir: path.join(profile, 'board-host'), spaces: root, rooms });
  await b.launch({ restore: 'newtab', extra: ['--host-resolver-rules=MAP * ~NOTFOUND'] });
  t.after(async () => { await b.kill(); for (const d of [profile, root, away, rooms, ext].filter(Boolean)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); });
  const own = `chrome-extension://${b.extId}/`;

  // the panel, the mega tab Lab · Brain, a real click on Room: the room opens as an extension page
  const win = await waitFor(async () => { const { windowWs } = await b.sw("return chrome.storage.session.get('windowWs');"); const id = Object.keys(windowWs || {})[0]; assert.ok(id); return Number(id); });
  const panelUrl = `${own}sidepanel.html?window=${win}`;
  await b.sw('await chrome.windows.create({ url: args[0], type: "popup", width: 360, height: 700, focused: false });', panelUrl);
  const ps = await attach(b, (await pageTarget(b, panelUrl)).targetId);
  await waitFor(() => evalIn(b, ps, 'document.readyState === "complete" || Promise.reject(new Error("loading"))'));
  await evalIn(b, ps, `(async () => { const r = await chrome.runtime.sendMessage({ type: 'create', name: 'Lab · Brain' }); if (!r?.ok) throw new Error(r?.error); })()`);
  const wsId = await b.sw("return (await chrome.storage.local.get('workspaces')).workspaces.find((w) => w.name === 'Lab · Brain').id;");
  await evalIn(b, ps, `(async () => { const r = await chrome.runtime.sendMessage({ type: 'show', windowId: ${win}, wsId: ${JSON.stringify(wsId)} }); if (!r?.ok) throw new Error(r?.error); })()`);
  await waitFor(async () => assert.equal(await evalIn(b, ps, "document.querySelector('.mega.current .name')?.textContent"), 'Brain'));
  await waitFor(async () => assert.ok(await evalIn(b, ps, "!!document.querySelector('button.compass')"), 'Room shows once the helper answers'), { timeout: 10000 });
  await clickSel(b, ps, 'button.compass');
  const tg = await pageTarget(b, `${own}bubble.html`);
  const s = await attach(b, tg.targetId);
  await b.send('Page.enable', {}, s);
  await b.send('Page.addScriptToEvaluateOnNewDocument', { source: COLLECT }, s);
  await b.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, s);
  // first open seeds the room from the folder (rev 1 on disk)
  const FILE = path.join(rooms, 'Lab', 'Brain', 'Bubble.room.json');
  await waitFor(() => { assert.ok(fs.existsSync(FILE)); assert.ok(JSON.parse(fs.readFileSync(FILE, 'utf8'))['x-aidoor'].rev >= 1); }, { timeout: 60000, interval: 300 });
  await sleep(1500);

  // the room file gains a remote picture, model and sound (as a door write would leave it: rev + 1)
  const doc = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  for (const r of REMOTE) doc.nodes.push({ id: r.id, type: 'text', text: '', x: 0, y: 0, width: 260, height: 160, x3d: { kind: r.kind, at: r.at, src: r.src, title: r.title, by: 'ai' } });
  doc['x-aidoor'].rev += 1;
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(doc, null, 2)); fs.renameSync(FILE + '.tmp', FILE);
  const fileBefore = fs.readFileSync(FILE, 'utf8');

  // every request of the room page from the reload on
  const reqs = [];
  const orig = b.receive.bind(b);
  b.receive = (m) => { if (m.sessionId === s && m.method === 'Network.requestWillBeSent') reqs.push(m.params.request.url); return orig(m); };
  await b.send('Network.enable', {}, s);
  await b.send('Page.reload', {}, s);
  await sleep(500);
  const st = await waitFor(async () => {
    const p = await probe(b, s);
    assert.ok(p && p.things.some((x) => x.id === 'remote-voice'), 'not loaded: ' + JSON.stringify(p)?.slice(0, 200));
    return p;
  }, { timeout: 60000, interval: 500 });
  await sleep(3000);

  // the three remote things stand as quiet tiles that keep their titles
  const kinds = Object.fromEntries(st.things.filter((x) => x.id.startsWith('remote-')).map((x) => [x.id, x.kind]));
  assert.deepEqual(kinds, { 'remote-pic': 'text', 'remote-model': 'text', 'remote-voice': 'text' }, 'remote things are text tiles');
  const shownDoc = JSON.parse(await evalIn(b, s, `fetch('mtdoor:/doc?room=' + encodeURIComponent('Lab/Brain/Bubble')).then((r) => r.text()).catch((e) => JSON.stringify({ err: String(e) }))`));
  const titles = shownDoc.nodes ? Object.fromEntries(shownDoc.nodes.filter((n) => n.id.startsWith('remote-')).map((n) => [n.id, [n.text, n.x3d.title, n.x3d.remote, 'src' in n.x3d]])) : shownDoc;
  t.diagnostic('the page sees: ' + JSON.stringify(titles));
  for (const r of REMOTE) assert.deepEqual(titles[r.id], [r.title, r.title, r.kind, false], `${r.id}: a tile with its title, no src`);

  // the reader on the note with the remote pictures
  await evalIn(b, s, `(() => { const b = document.querySelector('.note-row button.read[aria-label="Read remote.md"]'); if (!b) throw new Error('no read button: ' + [...document.querySelectorAll('.note-row button.read')].map((x) => x.getAttribute('aria-label'))); b.click(); return 1; })()`);
  const reader = await waitFor(async () => {
    const r = JSON.parse(await evalIn(b, s, `JSON.stringify((() => { const a = document.querySelector('.reader-body article'); if (!a) return null;
      return { text: a.textContent, blocked: [...a.querySelectorAll('.mt-blocked')].map((x) => x.textContent), imgs: [...a.querySelectorAll('img')].map((i) => ({ alt: i.getAttribute('alt'), src: i.getAttribute('src'), srcset: i.getAttribute('srcset'), loaded: i.complete && i.naturalWidth > 0, w: i.naturalWidth })) }; })())`));
    assert.ok(r && /After the pictures/.test(r.text), 'the reader shows the note');
    for (const alt of LOCAL_SHOWN) assert.ok(r.imgs.some((i) => i.alt === alt && /^blob:/.test(i.src || '') && i.loaded), `${alt}: not shown yet`);
    for (const alt of LOCAL_ALT) assert.ok(r.blocked.includes(alt), `${alt}: no alt text yet`);
    return r;
  }, { timeout: 15000 });
  await sleep(1500);
  t.diagnostic('reader: ' + JSON.stringify(reader));
  assert.ok(reader.blocked.includes('a remote chart'), 'the markdown remote image shows its alt text');
  assert.ok(reader.blocked.includes('a raw remote picture'), 'the raw remote <img> shows its alt text');
  assert.ok(reader.blocked.includes('a srcset picture'), 'an <img> with only a remote srcset shows its alt text');
  assert.match(reader.text, /a raw remote picture\s+a srcset picture/, 'two refused pictures side by side keep their alt texts apart');
  assert.equal(reader.imgs.some((i) => /^(https?:)?\/\//i.test(i.src || '') || /\/\//.test(i.srcset || '')), false, 'no remote src left in the reader');
  // T10: the note's own pictures show (a blob: made from the helper's bytes); the refused ones are alt text, not an img
  assert.deepEqual(reader.imgs.map((i) => [i.alt, /^blob:/.test(i.src || ''), i.loaded, i.w]), LOCAL_SHOWN.map((a) => [a, true, true, 160]), 'the only pictures in the reader are the note\'s own two, loaded');

  const dir = process.env.SHOTS;
  if (dir) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `remote-reader-${csp ? 'csp' : 'guards'}.png`), Buffer.from((await b.send('Page.captureScreenshot', { format: 'png' }, s, 90000)).data, 'base64'));
    await evalIn(b, s, `document.querySelector('.reader button[aria-label="Close"]')?.click(); 1`); await sleep(1500);
    fs.writeFileSync(path.join(dir, `remote-room-${csp ? 'csp' : 'guards'}.png`), Buffer.from((await b.send('Page.captureScreenshot', { format: 'png' }, s, 90000)).data, 'base64'));
  }

  const outside = reqs.filter((u) => !u.startsWith(own) && !/^(data|blob|mtdoor):/i.test(u));
  const blocked = await evalIn(b, s, 'window.__mtBlocked');
  const errs = await evalIn(b, s, 'window.__errs');
  const cspHits = await evalIn(b, s, 'window.__csp');
  t.diagnostic(`${csp ? 'CSP on' : 'CSP removed, guards alone'}: ${reqs.length} requests, ${outside.length} outside; refused by the guards: ${JSON.stringify(blocked)}; CSP violations ${JSON.stringify(cspHits)}`);
  assert.ok(reqs.length > 0, 'the recorder saw the page load (else 0 outside proves nothing)');
  assert.deepEqual(outside, [], 'no request to a non-extension URL');
  assert.deepEqual(cspHits, [], 'the guards refused everything before the CSP had to');
  assert.deepEqual(errs, [], 'no page error');
  const resErrs = await evalIn(b, s, 'window.__resErrs');
  t.diagnostic(`pictures that did not load: ${JSON.stringify(resErrs)}`);
  assert.deepEqual(resErrs, [], 'no picture failed to load');
  const asked = reqs.filter((u) => /\/(pic|a|up|out|fake|secret)\.png|paper\.pdf/i.test(u));
  assert.deepEqual(asked, [], 'no note picture was requested by address (they come through the helper)');
  for (const [why, what] of [['note-pic-refused', '../up.png'], ['note-pic-refused', '/pic.png'], ['note-pic-refused', 'paper.pdf'], ['note-pic-outside', 'out.png'], ['note-pic-bad-image', 'fake.png']]) {
    assert.ok(blocked.includes(`${why} ${what}`), `${what} refused as ${why}: ${JSON.stringify(blocked)}`);
  }
  for (const r of REMOTE) assert.ok(blocked.some((x) => x.includes(r.src)), `${r.id} refused at the door view`);
  // the room file keeps its src: the view changed, not the file
  assert.equal(fs.readFileSync(FILE, 'utf8'), fileBefore, 'the room file is unchanged by looking');
}

test('the room page requests nothing from the network, with its CSP (T1, C95)', { skip: !bin && 'CHROME not set', timeout: 240000 }, (t) => run(t, { csp: true }));
test('the room page requests nothing from the network, CSP removed: the guards alone (T1, C95)', { skip: !bin && 'CHROME not set', timeout: 240000 }, (t) => run(t, { csp: false }));
