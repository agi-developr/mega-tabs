'use strict';
// Island 5: a mega tab he is not in is unloaded after the set minutes (megaunload.js). Off by default;
// the shown mega tab, the Back target and tabs playing sound stay loaded; a discarded tab comes back on switch.

const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, check, ok, where } = require('./harness');

const SPEC = {
  pinned: ['p1'],
  workspaces: { A: ['a1', 'a2'], B: ['b1', 'b2'], C: ['c1', 'c2'] },
};
const ALL = { ...SPEC.workspaces, pinned: SPEC.pinned };
const MIN = 60000;

const discarded = (env, names) => names.map((n) => !!where(env, n).tab.discarded);
const discards = (b) => b.calls.filter((c) => c.name === 'tabs.discard').length;
const ops = (env, expr) => env.w.eval(`MEGA_OPS.${expr}`);
const toWs = (env, id) => ok(env.w.request({ type: 'switch', windowId: env.win, wsId: id }));

test('off by default: no alarm, nothing is discarded however long it waits', async () => {
  const env = await setup(SPEC);
  const { b, w, ids } = env;
  assert.equal(JSON.stringify(await ops(env, 'megaUnload({})')), JSON.stringify({ minutes: 0, choices: [0, 5, 10, 15, 30, 60] }));
  await toWs(env, ids.B);
  await toWs(env, ids.C);
  await w.advance(240 * MIN);
  assert.equal(b.alarms.has('megaUnload'), false);
  assert.equal(discards(b), 0);
});

test('a setting that is not a choice is refused and changes nothing', async () => {
  const env = await setup(SPEC);
  await assert.rejects(ops(env, 'megaUnload({ minutes: 7 })'), /not a choice/);
  assert.equal((await ops(env, 'megaUnload({})')).minutes, 0);
});

test('timer: unloaded after 10 minutes, not before; shown mega tab and Back target stay loaded', async () => {
  const env = await setup(SPEC);
  const { b, w, ids } = env;
  await ops(env, 'megaUnload({ minutes: 10 })');
  assert.ok(b.alarms.has('megaUnload'));
  await toWs(env, ids.B); // A is stashed, and is the Back target
  await toWs(env, ids.C); // B is the Back target now; A is neither shown nor Back
  await w.advance(9 * MIN);
  assert.deepEqual(discarded(env, ['a1', 'a2', 'b1', 'b2', 'c1', 'c2']), [false, false, false, false, false, false], 'too early');
  await w.advance(2 * MIN);
  assert.deepEqual(discarded(env, ['a1', 'a2']), [true, true], 'A is past 10 minutes');
  assert.deepEqual(discarded(env, ['b1', 'b2']), [false, false], 'Back target stays loaded');
  assert.deepEqual(discarded(env, ['c1', 'c2']), [false, false], 'shown mega tab stays loaded');
  assert.equal(where(env, 'p1').tab.discarded || false, false, 'pinned tab stays loaded');
  check(env, ALL);
  // Switching on to A makes C the Back target and B neither shown nor Back: B goes after its 10 minutes
  await toWs(env, ids.A);
  await w.advance(11 * MIN);
  assert.deepEqual(discarded(env, ['b1', 'b2']), [true, true]);
  assert.deepEqual(discarded(env, ['c1', 'c2']), [false, false], 'C is the Back target now');
});

test('Back target: with a switch to C and back to B the mega tab left is Back and stays loaded', async () => {
  const env = await setup(SPEC);
  const { w, ids } = env;
  await ops(env, 'megaUnload({ minutes: 5 })');
  await toWs(env, ids.B);
  await w.advance(30 * MIN);
  assert.deepEqual(discarded(env, ['a1', 'a2']), [false, false], 'A is the Back target the whole time');
  assert.deepEqual(discarded(env, ['b1', 'b2']), [false, false]);
  check(env, ALL);
});

test('sound: a tab that plays sound is skipped, one silent for less than the setting too', async () => {
  const env = await setup(SPEC);
  const { b, w, ids } = env;
  await ops(env, 'megaUnload({ minutes: 5 })');
  b.setAudible(where(env, 'a2').tab.id, true);
  b.setAudible(where(env, 'a1').tab.id, true);
  await toWs(env, ids.B);
  await toWs(env, ids.C);
  await w.advance(3 * MIN);
  b.setAudible(where(env, 'a1').tab.id, false); // went silent 3 minutes in
  await w.advance(4 * MIN); // 7 minutes since A left; a1 silent for only 4
  assert.deepEqual(discarded(env, ['a1', 'a2']), [false, false], 'playing or recently silent tab discarded');
  await w.advance(2 * MIN); // a1 silent for 6
  assert.deepEqual(discarded(env, ['a1']), [true]);
  assert.deepEqual(discarded(env, ['a2']), [false], 'a2 still plays');
  check(env, ALL);
});

test('turning the setting off stops the alarm and nothing is discarded afterwards', async () => {
  const env = await setup(SPEC);
  const { b, w, ids } = env;
  await ops(env, 'megaUnload({ minutes: 5 })');
  await toWs(env, ids.B);
  await toWs(env, ids.C);
  await ops(env, 'megaUnload({ minutes: 0 })');
  assert.equal(b.alarms.has('megaUnload'), false);
  await w.advance(60 * MIN);
  assert.equal(discards(b), 0);
});

test('a discarded mega tab comes back on switch: its tabs are shown again, nothing is lost', async () => {
  const env = await setup(SPEC);
  const { w, ids } = env;
  await ops(env, 'megaUnload({ minutes: 5 })');
  await toWs(env, ids.B);
  await toWs(env, ids.C);
  await w.advance(7 * MIN);
  assert.deepEqual(discarded(env, ['a1', 'a2']), [true, true]);
  await toWs(env, ids.A);
  await w.settle();
  const a = where(env, 'a1');
  assert.ok(a.tab.url.includes('a1.test'));
  assert.equal(a.tab.windowId, env.win, 'A is in his window again');
  check(env, ALL);
});

test('the pure rule: Back ids and ids younger than the minutes are never due', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../extension/megaunload.js'), 'utf8');
  const due = new Function(`${src.match(/function megaUnloadDue[\s\S]*?\n}\n/)[0]}; return megaUnloadDue;`)();
  const now = 1_000_000;
  const seen = { a: now - 11 * MIN, b: now - 11 * MIN, c: now - 9 * MIN };
  assert.deepEqual(due({ stashIds: ['a', 'b', 'c'], backIds: ['b'], seen, now, minutes: 10 }), ['a']);
  assert.deepEqual(due({ stashIds: ['a', 'x'], backIds: [], seen, now, minutes: 10 }), ['a'], 'unknown id counts from now');
});
