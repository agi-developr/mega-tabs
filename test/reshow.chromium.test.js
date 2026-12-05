'use strict';
// ISA C11b in a real Chromium: a mega tab made from a MEGATAB.md file, closed from the panel, is not made again
// by the next sync after the service worker restarts (the stand-in for a relaunch: this Chrome for Testing build does
// not come back up on a second launch of the same profile, see closed-back.chromium.test.js); only a URL added to the
// file afterwards brings it back, holding just that URL. Throwaway profile and a temp folder for ~/Spaces.
//
//   CHROME=<binary> node --test --test-concurrency=1 test/reshow.chromium.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { Chromium, EXT, waitFor, sleep } = require('./chromium');
const { sync } = require('../board-sync');

const bin = process.env.CHROME;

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

async function restartWorker(b) {
  await b.sw('globalThis.__alive = true;');
  const { targetId } = await b.send('Target.createTarget', { url: `chrome-extension://${b.extId}/stash.html` });
  const { sessionId } = await b.send('Target.attachToTarget', { targetId, flatten: true });
  try {
    await b.send('ServiceWorker.enable', {}, sessionId);
    await b.send('ServiceWorker.stopAllWorkers', {}, sessionId);
  } finally {
    await b.send('Target.closeTarget', { targetId }).catch(() => {});
  }
  await waitFor(async () => assert.equal(await b.sw('return globalThis.__alive === true;'), false, 'the old worker is still running'), { timeout: 15000, interval: 400 });
}

test('C11b: a closed file-made mega tab stays closed after a worker restart and re-sync; a new URL brings back only itself', { skip: !bin && 'CHROME is not set', timeout: 300000 }, async (t) => {
  const { server, hits, base } = await startServer();
  const ext = fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-ext-'));
  fs.cpSync(EXT, ext, { recursive: true });
  fs.rmSync(path.join(ext, 'board-data'), { recursive: true, force: true });
  const spaces = fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-spaces-'));
  const mega = (name, urls) => {
    fs.mkdirSync(path.join(spaces, 'Lab', name), { recursive: true });
    fs.writeFileSync(path.join(spaces, 'Lab', name, 'MEGATAB.md'), `---\nurls:\n${urls.map((u) => `  - ${base}${u}`).join('\n')}\n---\nTest.\n`);
  };
  mega('Finished', ['p1', 'p2', 'p3']);
  mega('Keep', ['k1']);
  sync({ from: spaces, to: ext });

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'megatabs-chromium-'));
  const b = new Chromium(bin, profile, ext);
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
  const ws = () => b.sw("return (await chrome.storage.local.get('workspaces')).workspaces;");
  const byName = async (n) => (await ws()).find((w) => w.name === n);
  const saved = (id) => b.sw('const { backup } = await chrome.storage.local.get("backup"); const e = backup?.[args[0]] || {}; return [...(e.shown || []), ...(e.stash || []), ...(e.later || [])].map((x) => x.url);', id);
  const panelUrl = `chrome-extension://${b.extId}/sidepanel.html?window=${win}`;
  const openPanel = async () => {
    await b.sw('await chrome.windows.create({ url: args[0], type: "popup", width: 360, height: 640, focused: false });', panelUrl);
    await waitFor(() => b.inPage(panelUrl, 'document.readyState === "complete" || Promise.reject(new Error("loading"))'));
  };

  await t.test('the file makes "Lab · Finished" holding its 3 URLs', async () => {
    await waitFor(async () => assert.ok(await byName('Lab · Finished'), 'not made yet'));
    const f = await byName('Lab · Finished');
    await waitFor(async () => assert.deepEqual((await saved(f.id)).map((u) => u.slice(base.length)).sort(), ['p1', 'p2', 'p3']));
  });

  await t.test('closing it from the panel removes it', async () => {
    await openPanel();
    const f = await byName('Lab · Finished');
    await b.inPage(panelUrl, `chrome.runtime.sendMessage({ type: 'delete', wsId: ${JSON.stringify(f.id)} }).then(() => true)`);
    await waitFor(async () => assert.equal(await byName('Lab · Finished'), undefined));
  });

  await t.test('after a worker restart and a re-sync (panel open + file poll), it is not made again and no URL is fetched', async () => {
    await restartWorker(b);
    await openPanel(); // the panel open runs the MEGATAB sync (the `seed` message)
    await sleep(5000); // the worker also polls megatabs.json every 2 s
    assert.equal(await byName('Lab · Finished'), undefined, 'the closed mega tab came back');
    assert.ok(await byName('Lab · Keep'), 'the other file-made mega tab is untouched');
    for (const p of ['p1', 'p2', 'p3']) assert.equal(hits.get(p), undefined, `${p} was fetched`);
    const st = await b.sw("return chrome.storage.local.get(['megaFileClosed', 'megaClosed']);");
    assert.deepEqual(Object.keys(st.megaFileClosed || {}), ['Lab · Finished']);
    assert.ok(st.megaClosed === undefined || Array.isArray(st.megaClosed), 'the C71 list stays a list');
  });

  await t.test('screenshot: the panel lists Keep and not Finished', async () => {
    const png = await b.withPage(panelUrl, async (s) => {
      await b.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 640, deviceScaleFactor: 2, mobile: false }, s);
      const r = await b.send('Page.captureScreenshot', { format: 'png' }, s);
      await b.send('Emulation.clearDeviceMetricsOverride', {}, s);
      return Buffer.from(r.data, 'base64');
    });
    const out = path.join(__dirname, '..', 'decide', 'c11b-panel.png');
    fs.writeFileSync(out, png);
    const text = (await b.inPage(panelUrl, 'document.body.innerText')).result.value;
    assert.match(text, /Keep/);
    assert.doesNotMatch(text, /Finished/);
  });

  await t.test('a URL added to the file after the close brings it back holding only that URL', async () => {
    mega('Finished', ['p1', 'p2', 'p3', 'p4']);
    sync({ from: spaces, to: ext });
    await waitFor(async () => assert.ok(await byName('Lab · Finished'), 'not back yet'), { timeout: 20000, interval: 500 });
    const f = await byName('Lab · Finished');
    await waitFor(async () => assert.deepEqual((await saved(f.id)).map((u) => u.slice(base.length)), ['p4']));
    for (const p of ['p1', 'p2', 'p3']) assert.equal(hits.get(p), undefined, `${p} was fetched`);
  });
});
