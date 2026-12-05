'use strict';
// ISA C11b (tightens C4 + C11): a mega tab made from <space>/<mega tab>/MEGATAB.md stays gone after
// it is closed, and its URLs never reopen, when the sync runs again (relaunch or panel open).
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, ok, url } = require('./harness');

const SPEC = { workspaces: { A: ['a1', 'a2'] } };
const apply = async (env, list) => {
  const p = env.w.eval(`applyMegaTabs(${JSON.stringify(list)})`);
  await env.w.settle();
  return JSON.parse(JSON.stringify(await p));
};
const wsByName = (env, name) => env.b.local.data.workspaces.find((w) => w.name === name);
const allUrls = (env) => env.b.windows.flatMap((w) => w.tabs.map((t) => t.url)).filter((u) => !u.startsWith(env.b.origin));
const savedUrls = (env, id) => {
  const b = env.b.local.data.backup?.[id] || {};
  return [...(b.shown || []), ...(b.stash || []), ...(b.later || [])].map((e) => e.url);
};

const NAME = 'Assets · B Useful';
const FILE = [{ space: 'Assets', mega: 'B Useful', urls: [url('fireworks'), url('cognee'), url('pioneer')], body: '' }];

test('reshow (a): a tab he closes inside a file-made mega tab stays closed after the next sync', async () => {
  const env = await setup(SPEC);
  const { b, w, win } = env;
  await apply(env, FILE);
  const ws = wsByName(env, NAME);
  await ok(w.request({ type: 'switch', windowId: win, wsId: ws.id }));
  const t = b.tabsByUrl(url('fireworks'))[0];
  await b.chrome.tabs.remove(t.id);
  await w.settle();
  assert.deepEqual(await apply(env, FILE), { made: 0, opened: 0 });
  assert.equal(allUrls(env).filter((u) => u === url('fireworks')).length, 0);
  assert.deepEqual(b.errors, []);
});

test('reshow (b): a file-made mega tab he closes is not made again by the next sync, and its URLs do not come back', async () => {
  const env = await setup(SPEC);
  const { b, w } = env;
  await apply(env, FILE);
  const ws = wsByName(env, NAME);
  assert.ok(ws, 'made from the file');
  await ok(w.request({ type: 'delete', wsId: ws.id }));
  await w.settle();
  assert.equal(wsByName(env, NAME), undefined, 'closed');
  // Relaunch or panel open: the same MEGATAB.md is still on disk
  const r = await apply(env, FILE);
  assert.equal(wsByName(env, NAME), undefined, 'the closed mega tab came back');
  assert.deepEqual(r, { made: 0, opened: 0 });
  assert.deepEqual(b.errors, []);
});

test('reshow (c): after he closes it, a NEW URL in the file brings the mega tab back with only that URL', async () => {
  const env = await setup(SPEC);
  const { b, w } = env;
  await apply(env, FILE);
  const ws = wsByName(env, NAME);
  await ok(w.request({ type: 'delete', wsId: ws.id }));
  await w.settle();
  const next = [{ ...FILE[0], urls: [...FILE[0].urls, url('fresh')] }];
  const r = await apply(env, next);
  const back = wsByName(env, NAME);
  assert.ok(back, 'a changed file is new work, so the mega tab returns');
  assert.deepEqual(savedUrls(env, back.id), [url('fresh')], 'only the new URL, never the ones he finished');
  assert.deepEqual(r, { made: 1, opened: 1 });
  assert.deepEqual(b.errors, []);
});

test('reshow (d): undo of the close restores it, and the sync then leaves it alone', async () => {
  const env = await setup(SPEC);
  const { b, w } = env;
  await apply(env, FILE);
  const ws = wsByName(env, NAME);
  await ok(w.request({ type: 'delete', wsId: ws.id }));
  await w.settle();
  await ok(w.request({ type: 'undoDelete' }));
  await w.settle();
  assert.ok(wsByName(env, NAME), 'undo brings it back');
  assert.deepEqual(await apply(env, FILE), { made: 0, opened: 0 });
  assert.equal(b.local.data.workspaces.filter((x) => x.name === NAME).length, 1);
  assert.deepEqual(b.errors, []);
});

test('reshow (e): the recently-closed list (C71) and the closed mega tab record live side by side; neither erases the other', async () => {
  const env = await setup({ workspaces: { 'Lab · Notes': ['n1', 'n2', 'n3'] } });
  const { b, w, win } = env;
  // A C71 row: a tab closed inside a shown mega tab
  const lab = wsByName(env, 'Lab · Notes');
  await ok(w.request({ type: 'switch', windowId: win, wsId: lab.id }));
  await w.settle();
  await b.chrome.tabs.remove(b.tabsByUrl(url('n1'))[0].id);
  await w.settle();
  const listed = async () => {
    const p = w.eval('megaClosedAll()');
    await w.settle();
    return JSON.parse(JSON.stringify(await p));
  };
  assert.equal((await listed()).Lab?.length, 1, 'C71 row written');
  // A file-made mega tab, closed, then two syncs
  await apply(env, FILE);
  await ok(w.request({ type: 'delete', wsId: wsByName(env, NAME).id }));
  await w.settle();
  await apply(env, FILE);
  await apply(env, FILE);
  assert.equal(wsByName(env, NAME), undefined, 'closed mega tab stays closed');
  assert.ok(Array.isArray(b.local.data.megaClosed), 'the C71 list is still a list');
  assert.equal((await listed()).Lab?.length, 1, 'the C71 row is still listed');
  // Another C71 close after the retire must not erase the closed record
  await b.chrome.tabs.remove(b.tabsByUrl(url('n2'))[0].id);
  await w.settle();
  assert.equal((await listed()).Lab?.length, 2);
  await apply(env, FILE);
  assert.equal(wsByName(env, NAME), undefined, 'still closed after a C71 write');
  assert.deepEqual(b.errors, []);
});
