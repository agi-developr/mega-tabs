'use strict';
// AI asks to him, under their mega tab (Island 2b, ISA C92): the helper's file, the door's tools, and the two together.
// No browser; temp folders only. The door half runs the real MCP door (bun aidoor/mcp-call.ts) against the same rooms folder.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { createRooms } = require('../host/rooms');
const { createCore, HostError } = require('../host/core');

const CLOUDS = path.join(__dirname, '..', 'proto', 'redesign', 'clouds3d');
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const code = (fn) => { try { fn(); } catch (e) { assert.ok(e instanceof HostError, e.stack); return e.code; } return 'no error'; };
const door = (rooms, tool, args) => new Promise((resolve) => {
  execFile('bun', ['aidoor/mcp-call.ts', tool, JSON.stringify(args)], { cwd: CLOUDS, env: { ...process.env, MT_ROOMS: rooms, TEST_ONLY: '' } }, (err, out) => {
    let j; try { j = JSON.parse(out); } catch { j = { error: String(out || err?.message) }; }
    resolve(j);
  });
});
function setup() {
  const root = tmp('megatabs-asks-root-'), home = tmp('megatabs-asks-rooms-');
  fs.mkdirSync(path.join(root, 'Me'));
  return { root, home, r: createRooms({ core: createCore({ root }), rooms: home }), done: () => fs.rmSync(root, { recursive: true, force: true }) || fs.rmSync(home, { recursive: true, force: true }) };
}

test('helper: an ask waits under its mega tab, never doubles, and the first answer stays', () => {
  const s = setup();
  try {
    assert.deepEqual(s.r.asksList(), { asks: [], count: 0 });
    const a = s.r.asksPlace({ space: 'Me', mega: 'Reading', title: 'Is Stripe connected?', body: 'Unlocks billing', from: 'ai#1' }).ask;
    assert.equal(s.r.asksPlace({ space: 'Me', mega: 'Reading', title: 'Is Stripe connected?' }).again, true);
    s.r.asksPlace({ title: 'A loose one' }); // a window that belongs to no mega tab
    const list = s.r.asksList().asks;
    assert.deepEqual(list.map((x) => [x.space, x.mega, x.title]), [['Me', 'Reading', 'Is Stripe connected?'], ['', '', 'A loose one']]);
    assert.equal(code(() => s.r.asksAnswer({ id: a.id, text: '   ' })), 'bad-request');
    assert.equal(code(() => s.r.asksAnswer({ id: 'nope', text: 'x' })), 'no-ask');
    assert.equal(s.r.asksAnswer({ id: a.id, text: 'Yes, live mode' }).ask.answer, 'Yes, live mode');
    const again = s.r.asksAnswer({ id: a.id, text: 'No' });
    assert.deepEqual([again.already, again.ask.answer], [true, 'Yes, live mode']);
    assert.deepEqual(s.r.asksList().asks.map((x) => x.title), ['A loose one'], 'an answered ask leaves the list');
    // names are plain names; a mega tab needs its space
    for (const bad of [{ space: '../x', title: 't' }, { space: 'Me', mega: 'a/b', title: 't' }, { mega: 'Reading', title: 't' }, { space: 'Me', title: '' }]) {
      assert.equal(code(() => s.r.asksPlace(bad)), bad.title === '' ? 'bad-request' : bad.mega && !bad.space ? 'bad-request' : 'bad-name');
    }
    assert.ok(!fs.readdirSync(s.root + '/Me').length, 'nothing written under Spaces');
    assert.ok(!fs.readdirSync(s.home).some((n) => n.endsWith('.tmp') || n.endsWith('.lock')), 'no temp or lock file left');
  } finally { s.done(); }
});

test('helper: at most 50 asks wait at once', () => {
  const s = setup();
  try {
    for (let i = 0; i < 50; i++) s.r.asksPlace({ space: 'Me', mega: 'Reading', title: 'q' + i });
    assert.equal(code(() => s.r.asksPlace({ space: 'Me', mega: 'Reading', title: 'one more' })), 'full');
  } finally { s.done(); }
});

test('door and helper together: the AI places an ask, the panel lists it by mega tab, his answer reaches the AI; the door cannot answer', async () => {
  const s = setup();
  try {
    const placed = await door(s.home, 'ask_him', { space: 'Me', mega: 'Reading', title: 'Which list first?', body: 'The cold email batch waits on it', from: 'lane-door' });
    assert.match(placed.id, /^k/);
    const again = await door(s.home, 'ask_him', { space: 'Me', mega: 'Reading', title: 'Which list first?' });
    assert.equal(again.id, placed.id, 'the same open ask is not doubled');
    await door(s.home, 'ask_him', { title: 'Loose window question' });
    const listed = s.r.asksList().asks; // what the panel reads
    assert.deepEqual(listed.map((a) => [a.space, a.mega, a.from]), [['Me', 'Reading', 'lane-door'], ['', '', 'ai']]);
    assert.deepEqual(await door(s.home, 'ask_check', { id: placed.id }), { id: placed.id, status: 'open' });
    s.r.asksAnswer({ id: placed.id, text: 'The 38-trade list' }); // his answer, pasted in the panel
    const got = await door(s.home, 'ask_check', { id: placed.id });
    assert.deepEqual([got.status, got.answer], ['answered', 'The 38-trade list']);
    // the door has no way to answer, and refuses secrets and bad names
    assert.match((await door(s.home, 'ask_him', { title: 'key', body: 'sk-ant-abcdefghijklmnopqrstuvwxyz' })).error, /key or token/);
    assert.match((await door(s.home, 'ask_him', { space: '../x', title: 't' })).error, /plain name/);
    assert.match((await door(s.home, 'ask_him', { mega: 'Reading', title: 't' })).error, /needs its space/);
    assert.match((await door(s.home, 'ask_check', { id: 'nope' })).error, /no such ask/);
    assert.match((await door(s.home, 'ask_him', { title: 't', answer: 'mine' })).error, /unknown argument/);
  } finally { s.done(); }
});
