'use strict';
// C73, the parts that need no browser: the rail uses the panel's palette (the two copies of the colours are the same,
// light and dark), it respects prefers-reduced-motion, a page script may ask only the questions the rail needs, and
// Settings offers S, M, L and hidden.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const EXT = path.join(__dirname, '..', 'extension');
const read = (f) => fs.readFileSync(path.join(EXT, f), 'utf8');

// The six mood colours in the order they are written: the light set, then the dark set
const hues = (src) => [...src.matchAll(/--h-(blue|green|amber|rose|violet|none):\s*(#[0-9a-fA-F]{3,8})/g)].map((m) => [m[1], m[2].toLowerCase()]);

test('C73: the rail takes its mood colours from the panel, light and dark', () => {
  const panel = hues(read('sidepanel.css'));
  const rail = hues(read('edge-content.js'));
  assert.equal(panel.length, 12, 'sidepanel.css: six light and six dark colours');
  assert.deepEqual(rail, panel, 'edge-content.js has the same colours in the same order (light, then dark)');
});

test('C73: the rail stands still under prefers-reduced-motion, and never prints', () => {
  const src = read('edge-content.js');
  assert.match(src, /@media \(prefers-reduced-motion: reduce\)[^}]*transition: none[^}]*animation: none/s);
  assert.match(src, /@media print/);
  assert.match(src, /matchMedia\('\(prefers-reduced-motion: reduce\)'\)/, 'the slide away is skipped, not only styled away');
});

test('C73: a script in a web page may ask the rail questions only: edgeRail, edgeGo, edgeBack (and the old state, show, openPanel)', () => {
  const src = read('edge.js');
  assert.match(src, /for \(const type of \['edgeRail', 'edgeGo', 'edgeBack'\]\) MEGA_PUBLIC\.add\(type\)/);
  const content = read('edge-content.js');
  const asked = new Set([...content.matchAll(/\bask\('([A-Za-z]+)'/g)].map((m) => m[1]));
  assert.deepEqual([...asked].sort(), ['edgeBack', 'edgeGo', 'edgeRail', 'openPanel', 'show']);
  // Back is the engine's own call (switchToLast): no second memory of the previous mega tab lives here
  assert.match(src, /switchToLast\(/);
  assert.match(src, /prevWs/);
});

test('C73: the rail never opens a URL by itself', () => {
  const content = read('edge-content.js');
  const edge = read('edge.js');
  for (const f of [content, edge]) {
    assert.ok(!/tabs\.create|windows\.create|window\.open|location\s*[.=]|createWs\(/.test(f), 'no call that opens a page or makes a mega tab');
  }
});

test('C73: Settings offers small, medium, large, hidden and the whole panel (drawer); the choice is kept with the side', () => {
  const html = read('settings.html');
  const values = [...html.matchAll(/name="size" value="(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(values, ['s', 'm', 'l', 'hidden', 'drawer']);
  for (const k of ['edgeSize', 'edgeSizeS', 'edgeSizeM', 'edgeSizeL', 'edgeSizeHidden', 'edgeSizeDrawer']) assert.match(html, new RegExp(`data-i18n="${k}"`));
  assert.match(read('settings.js'), /size: size\(\)/);
  assert.match(read('edge.js'), /EDGE_SIZES = \['s', 'm', 'l', 'hidden', 'drawer'\]/);
  assert.match(read('edge-content.js'), /\['s', 'm', 'l', 'hidden', 'drawer'\]\.includes/);
});
