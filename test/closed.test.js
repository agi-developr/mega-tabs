'use strict';
// C71 (Recently closed per space) and the Back state of C72, without a real browser: the extension's own background
// code runs against the fake browser. The real Chromium probe is closed-back.chromium.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, ok, url } = require('./harness');

const SPEC = {
  workspaces: {
    'Me · Reading': ['l1', 'l2', 'l3'],
    'Me · Archive': ['c1', 'c2'],
    'Lab · Notes': ['n1', 'n2', 'n3'],   // never close the last tab of a window: that closes the window
  },
};

const tabId = (env, name) => env.b.tabsByUrl(url(name))[0].id;
const close = async (env, name) => {
  await env.b.chrome.tabs.remove(tabId(env, name));
  await env.w.settle();
};
const showWs = async (env, name) => {
  await ok(env.w.request({ type: 'switch', windowId: env.win, wsId: env.ids[name] }));
  await env.w.settle();
};
// { space: ['mega: page'] }, newest first
const lists = async (env) => {
  const p = env.w.eval('megaClosedAll()');
  await env.w.settle();
  const all = JSON.parse(JSON.stringify(await p));
  return Object.fromEntries(Object.entries(all).map(([space, list]) => [space, list.map((e) => `${e.mega}: ${e.url.slice(8, -6)}`)]));
};
const ids = (env) => env.b.windows.flatMap((w) => w.tabs.map((t) => [t.url, t.id])).sort((a, b) => a[1] - b[1]);

test('a tab closed in a shown mega tab is listed under its space, newest first, with its mega tab', async () => {
  const env = await setup(SPEC);
  await showWs(env, 'Me · Reading');
  await close(env, 'l1');
  await close(env, 'l2');
  await showWs(env, 'Me · Archive');
  await close(env, 'c1');
  await showWs(env, 'Lab · Notes');
  await close(env, 'n1');
  assert.deepEqual(await lists(env), { Me: ['Archive: c1', 'Reading: l2', 'Reading: l1'], Lab: ['Notes: n1'] });
});

test('moving tabs by switching writes nothing down', async () => {
  const env = await setup(SPEC);
  await showWs(env, 'Me · Reading');
  await showWs(env, 'Lab · Notes');
  await showWs(env, 'Me · Reading');
  assert.deepEqual(await lists(env), {});
});

test('only web pages are written down', async () => {
  const env = await setup(SPEC);
  const t = await env.b.chrome.tabs.create({ windowId: env.win, url: env.b.origin + 'home.html', active: false });
  await env.w.settle();
  await env.b.chrome.tabs.remove(t.id);
  await env.w.settle();
  assert.deepEqual(await lists(env), {}, 'an extension page is not a closed tab');
});

test('the same page closed twice in one mega tab is one row; 25 per space at most, the newest', async () => {
  const env = await setup(SPEC);
  await showWs(env, 'Me · Reading');
  for (let round = 0; round < 2; round++) {
    const t = await env.b.chrome.tabs.create({ windowId: env.win, url: url('again'), active: false });
    await env.w.settle();
    await env.b.chrome.tabs.remove(t.id);
    await env.w.settle();
  }
  assert.deepEqual((await lists(env)).Me, ['Reading: again']);
  for (let i = 0; i < 30; i++) {
    const t = await env.b.chrome.tabs.create({ windowId: env.win, url: url(`p${i}`), active: false });
    await env.w.settle();
    await env.b.chrome.tabs.remove(t.id);
    await env.w.settle();
  }
  const list = (await lists(env)).Me;
  assert.equal(list.length, 25);
  assert.equal(list[0], 'Reading: p29');
  assert.equal(list[24], 'Reading: p5');
});

test('the list survives a restart of the worker; a tab closed after the worker woke up is still known', async () => {
  const env = await setup(SPEC);
  await showWs(env, 'Lab · Notes');
  await close(env, 'n1');
  await env.w.advance(1000);              // what each tab is reaches storage.session
  env.b.startWorker(null);                // the worker idled out and woke up: its variables are gone
  await env.w.settle();
  assert.deepEqual(await lists(env), { Lab: ['Notes: n1'] });
  await close(env, 'n2');
  assert.deepEqual(await lists(env), { Lab: ['Notes: n2', 'Notes: n1'] });
});

test('a reopen shows the mega tab the tab was closed in and opens it there; the other tabs keep their ids and the row goes', async () => {
  const env = await setup(SPEC);
  await showWs(env, 'Me · Reading');
  await close(env, 'l1');
  await showWs(env, 'Lab · Notes');
  const before = ids(env);
  const row = JSON.parse(JSON.stringify(await (async () => { const p = env.w.eval('megaClosedAll()'); await env.w.settle(); return p; })())).Me[0];
  const p = env.w.eval(`MEGA_OPS.reopenClosed({ windowId: ${env.win}, id: ${JSON.stringify(row.id)} })`);
  await env.w.settle();
  assert.equal((await p).wsId, env.ids['Me · Reading']);
  assert.equal(env.b.session.data.windowWs[env.win], env.ids['Me · Reading'], 'the window shows the mega tab it was closed in');
  const here = env.b.windows.find((w) => w.id === env.win).tabs.map((t) => t.url);
  assert.ok(here.includes(url('l1')), 'the tab is open again');
  assert.ok(here.includes(url('l2')) && here.includes(url('l3')), 'its mega tab keeps its other tabs');
  for (const [u, id] of before) assert.equal(ids(env).find(([x]) => x === u)?.[1], id, `${u} got a new id (it was reloaded)`);
  assert.deepEqual(await lists(env), {}, 'the row went');
  assert.deepEqual(env.b.errors, []);
});

test('reopening a row of a mega tab that is gone answers an error and opens nothing', async () => {
  const env = await setup(SPEC);
  await showWs(env, 'Lab · Notes');
  await close(env, 'n1');
  const p = env.w.eval(`MEGA_OPS.reopenClosed({ windowId: ${env.win}, id: 'nope' })`);
  await env.w.settle();
  await assert.rejects(p, /./);
});

test('state carries Back: the mega tab shown before, across spaces; the back message returns there without reloading', async () => {
  const env = await setup(SPEC);
  const state = async () => JSON.parse(JSON.stringify((await ok(env.w.request({ type: 'state', windowId: env.win }))).back));
  await showWs(env, 'Me · Archive');
  await showWs(env, 'Me · Archive');   // the same mega tab again: nothing to go back to
  assert.notEqual((await state())?.id, env.ids['Me · Archive'], 'Back never points at the mega tab that is shown');
  await showWs(env, 'Me · Reading');
  await showWs(env, 'Lab · Notes');
  assert.deepEqual(await state(), { id: env.ids['Me · Reading'], name: 'Me · Reading' });
  const before = ids(env);
  await ok(env.w.request({ type: 'back', windowId: env.win }));
  await env.w.settle();
  assert.equal(env.b.session.data.windowWs[env.win], env.ids['Me · Reading']);
  assert.deepEqual(await state(), { id: env.ids['Lab · Notes'], name: 'Lab · Notes' }, 'Back goes forth again');
  for (const [u, id] of before) assert.equal(ids(env).find(([x]) => x === u)?.[1], id, `${u} was reloaded`);
  assert.deepEqual(env.b.calls.filter((c) => c.name === 'tabs.update' && c.args[1] && 'url' in c.args[1]), [], 'no tab was navigated');
});

test('a new mega tab in a space: made, shown, the home tab closes; a taken or bad name is refused', async () => {
  const env = await setup(SPEC);
  const home = await env.b.chrome.tabs.create({ windowId: env.win, url: env.b.origin + 'home.html', active: true });
  await env.w.settle();
  const run = async (space, name, closeTab) => {
    const p = env.w.eval(`MEGA_OPS.newMega({ windowId: ${env.win}, space: ${JSON.stringify(space)}, name: ${JSON.stringify(name)}, closeTab: ${closeTab || 'undefined'} })`);
    await env.w.settle();
    return p;
  };
  const r = await run('Garden', 'Plan', home.id);
  const made = env.b.local.data.workspaces.find((w) => w.name === 'Garden · Plan');
  assert.ok(made, 'Garden · Plan exists');
  assert.equal(r.wsId, made.id);
  assert.equal(env.b.session.data.windowWs[env.win], made.id, 'shown');
  assert.equal(env.b.windows.flatMap((w) => w.tabs).some((t) => t.id === home.id), false, 'the home tab is closed');
  await assert.rejects(run('Garden', 'plan'), /./, 'taken (any case)');
  await assert.rejects(run('Garden', ''), /./);
  await assert.rejects(run('Garden', 'a · b'), /./);
  assert.equal(env.b.local.data.workspaces.filter((w) => w.name.startsWith('Garden')).length, 1);
});

test('the record of what each tab is keeps only tabs that are still open (it does not grow all session)', async () => {
  const env = await setup(SPEC);
  await showWs(env, 'Me · Reading');
  const gone = await env.b.chrome.tabs.create({ windowId: env.win, url: url('gone'), active: false });
  await env.w.settle();
  await env.b.chrome.tabs.remove(gone.id);
  await env.w.settle();
  await env.b.chrome.tabs.create({ windowId: env.win, url: url('later'), active: false });   // the next change writes the record again
  await env.w.advance(1000);
  const kept = Object.keys(env.b.session.data.megaTabs || {}).map(Number);
  const open = new Set(env.b.windows.flatMap((w) => w.tabs.map((t) => t.id)));
  assert.ok(kept.length > 0);
  assert.deepEqual(kept.filter((id) => !open.has(id)), [], 'a closed tab is still in the record');
});
