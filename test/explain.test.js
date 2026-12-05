'use strict';
// C67 without a browser: the formulas and diagrams in a card (canvas/src/rich.mjs) and the service worker's "show the tab
// this link is already open in" (extension/linkfocus.js) against the fake browser. The Chromium half is
// test/explain.chromium.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setup, url } = require('./harness');

const rich = () => import('../canvas/src/rich.mjs');
const TOKENS = /[\uE000\uE001]/g;

// ---------------------------------------------------------------- formulas and diagrams in a card

test('extractMath: $...$, $$...$$, \\(...\\) and \\[...\\] are formulas; money, escaped dollars and code are not', async () => {
  const { extractMath, fillMath } = await rich();
  const f = (md) => {
    const r = extractMath(md);
    return { md: r.md.replace(TOKENS, '|'), math: r.math };
  };
  assert.deepEqual(f('Energy $E = mc^2$ here.'), { md: 'Energy |0| here.', math: [{ tex: 'E = mc^2', display: false }] });
  assert.deepEqual(f('$$\\int_0^1 x^2\\,dx = \\tfrac13$$').math, [{ tex: '\\int_0^1 x^2\\,dx = \\tfrac13', display: true }]);
  assert.deepEqual(f('a\n$$\nx = \\frac{-b}{2a}\n$$\nb').math, [{ tex: 'x = \\frac{-b}{2a}', display: true }], 'display math may span lines');
  assert.deepEqual(f('\\(a_1\\) and \\[b_2\\]').math.map((m) => [m.tex, m.display]).sort(), [['a_1', false], ['b_2', true]]);
  // not formulas
  for (const money of ['It costs $5 and $10.', 'between $20,000 and $30,000', 'price $5 and $6 $', 'a \\$x\\$ b', 'just one $ sign', '$ spaced $', '$$']) {
    assert.deepEqual(extractMath(money), { md: money, math: [] }, money);
  }
  // code keeps its dollars: a span, a fenced block, a tilde fence, an unclosed fence
  assert.deepEqual(f('`$x$` and $y$').math.map((m) => m.tex), ['y']);
  assert.deepEqual(f('```js\n$a$ $b$\n```\n$z$').math.map((m) => m.tex), ['z']);
  assert.deepEqual(f('~~~\n$a$\n~~~\n$z$').math.map((m) => m.tex), ['z']);
  assert.deepEqual(f('```\n$a$ never closed').math, []);
  // fillMath: KaTeX's output goes where the token was; without KaTeX the source stays, escaped, in a <code>
  const r = extractMath('A $x<y$ and $$z$$');
  assert.equal(fillMath('<p>' + r.md + '</p>', r.math, { render: (tex, d) => `[${d ? 'D' : 'I'}:${tex}]` }), '<p>A [I:x<y] and [D:z]</p>');
  assert.equal(fillMath('<p>' + r.md + '</p>', r.math, null), '<p>A <code class="cv-tex">x&lt;y</code> and <div class="cv-tex"><code>z</code></div></p>');
  assert.equal(fillMath('<p>plain</p>', [], null), '<p>plain</p>');
});

test('diagramSources: the ```mermaid fences of a card, in order, and nothing else', async () => {
  const { diagramSources } = await rich();
  assert.deepEqual(diagramSources('x\n```mermaid\ngraph TD\nA-->B\n```\ntext\n~~~mermaid\nsequenceDiagram\nA->>B: hi\n~~~\n```js\nnot a diagram\n```'), ['graph TD\nA-->B', 'sequenceDiagram\nA->>B: hi']);
  assert.deepEqual(diagramSources('no fences here'), []);
  assert.deepEqual(diagramSources(undefined), []);
});

// ---------------------------------------------------------------- link cards: show the tab it is already open in

const SPEC = { workspaces: { A: ['a1', 'a2'], B: ['b1', 'b2'] } };
const focus = async (env, address, windowId = env.win) => {
  const p = env.w.eval(`MEGA_OPS.focusLink(${JSON.stringify({ windowId, url: address })})`);
  await env.w.settle();
  return JSON.parse(JSON.stringify(await p)); // out of the worker's realm
};
const tabIds = (env) => env.b.windows.flatMap((w) => w.tabs.map((t) => [t.url, t.id])).sort((a, b) => a[1] - b[1]);
const touched = (env, from) => env.b.calls.slice(from).filter((c) => ['tabs.create', 'tabs.remove', 'tabs.reload', 'tabs.discard', 'windows.create', 'windows.remove'].includes(c.name) || (c.name === 'tabs.update' && 'url' in (c.args[1] || {})));

test('focusLink: a page open in the mega tab he is on comes to the front; nothing opens, closes or reloads', async () => {
  const env = await setup(SPEC);
  const { b } = env;
  const before = tabIds(env);
  const mark = b.calls.length;
  const r = await focus(env, url('a2'));
  assert.deepEqual([r.found, r.switched, r.ws], [true, false, env.ids.A]);
  assert.equal(b.tabsByUrl(url('a2'))[0].active, true, 'the tab is in front');
  assert.deepEqual(touched(env, mark), []);
  assert.deepEqual(tabIds(env), before, 'the same tabs with the same ids');
  assert.deepEqual(b.errors, []);
});

test('focusLink: a page open in another mega tab shows that mega tab with that tab in front; the tab keeps its id and nothing reloads', async () => {
  const env = await setup(SPEC);
  const { b, win } = env;
  const before = tabIds(env);
  const b2 = b.tabsByUrl(url('b2'))[0];
  assert.notEqual(b.windows.find((w) => w.id === b2.windowId).id, win, 'b2 is in the stash window of B');
  const mark = b.calls.length;
  const r = await focus(env, url('b2'));
  assert.deepEqual([r.found, r.switched, r.ws, r.tabId], [true, true, env.ids.B, b2.id]);
  const now = b.tabsByUrl(url('b2'))[0];
  assert.equal(now.windowId, win, 'b2 is in his window now');
  assert.equal(now.active, true);
  assert.equal(b.session.data.windowWs[win], env.ids.B, 'his window shows mega tab B');
  assert.equal(b.tabsByUrl(url('a1')).length, 1, 'A is still loaded, in its stash');
  assert.deepEqual(touched(env, mark), [], 'no tab created, closed, reloaded or navigated');
  assert.deepEqual(tabIds(env), before, 'every tab still exists with its id');
  assert.deepEqual(b.errors, []);
});

test('focusLink: same page means same host, path and query; a #fragment and a trailing slash do not count; other pages and non-web addresses find nothing', async () => {
  const env = await setup(SPEC);
  const { b } = env;
  const mark = b.calls.length;
  assert.equal((await focus(env, url('a1') + '#section')).found, true, 'a fragment is the same page');
  assert.equal((await focus(env, 'https://a1.test')).found, true, 'a missing trailing slash is the same page');
  assert.equal((await focus(env, 'https://A1.test/')).found, true, 'the host is not case sensitive');
  for (const no of ['https://a1.test/other', 'https://a1.test/?x=1', 'http://a1.test/', 'https://nowhere.test/', 'javascript:alert(1)', 'file:///etc/passwd', 'chrome://settings', 'not a url', '']) {
    assert.deepEqual(await focus(env, no), { found: false }, no);
  }
  assert.deepEqual(touched(env, mark), []);
  await assert.rejects(env.w.eval(`Promise.resolve().then(() => MEGA_OPS.focusLink({ windowId: ${env.win}, url: 42 }))`), /not a web address/);
  assert.deepEqual(b.errors, []);
});

test('focusLink: only this extension\'s own pages may ask (a web page\'s script may not)', async () => {
  const env = await setup(SPEC);
  assert.equal(env.w.eval(`MEGA_PUBLIC.has('focusLink')`), false);
  assert.equal(env.w.eval(`typeof MEGA_OPS.focusLink`), 'function');
  const bg = fs.readFileSync(path.join(__dirname, '..', 'extension', 'background.js'), 'utf8');
  assert.match(bg, /'megatabs\.js',\s*'linkfocus\.js',/, 'loaded by importScripts after megatabs.js');
});

// ---------------------------------------------------------------- the shipped prompt

test('prompts/explain-on-canvas.md: tells an AI what the Board draws and how to write the file; its JSON examples are valid cards', async () => {
  const text = fs.readFileSync(path.join(__dirname, '..', 'prompts', 'explain-on-canvas.md'), 'utf8');
  for (const must of ['@modelcontextprotocol/server-filesystem', '`write_file`', 'x-strokes', '```mermaid'.replace('```', '`'), '$$', 'layout: elk', 'MEGATAB.md', '"type": "link"', 'fromNode', 'valid JSON']) {
    assert.ok(text.includes(must), `the prompt says ${must}`);
  }
  // every inline JSON object in the prompt parses, and what is a card is a valid JSON Canvas node
  const { parse } = await import('../canvas/src/jsoncanvas.mjs');
  const objects = [...text.matchAll(/`(\{"id"[^`]*)`/g)].map((m) => m[1].replace(/"\.\.\."/g, '"x"'));
  assert.ok(objects.length >= 2, `${objects.length} JSON examples`);
  for (const o of objects) {
    const v = JSON.parse(o);
    const isEdge = 'fromNode' in v;
    const doc = isEdge ? { nodes: [{ id: v.fromNode, type: 'text', text: 'a', x: 0, y: 0, width: 10, height: 10 }, { id: v.toNode, type: 'text', text: 'b', x: 0, y: 0, width: 10, height: 10 }], edges: [v] } : { nodes: [v], edges: [] };
    assert.doesNotThrow(() => parse(JSON.stringify(doc)), o);
  }
  // it names no product the person must have, only the stock server
  assert.doesNotMatch(text, /megatabs-mcp/i);
});
