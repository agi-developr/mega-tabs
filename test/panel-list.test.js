'use strict';
// Island 2a, the panel list (decided 12-04, answers § b): inside the open mega tab the panel shows its notes first, then
// its pages, as one list; closed pages fold to one "N closed" row; nothing extra per page. Behind the panel switch
// (Edge reveal on at size drawer); with the switch off the panel draws what it drew before.
//
// The order, the fold and the switch are pure (extension/panel-list.js); the drawing is checked in
// test/panel-list.chromium.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const PanelList = require('../extension/panel-list.js');

const EXT = path.join(__dirname, '..', 'extension');
const STASH = 'chrome-extension://abc/stash.html';

// A host `list` reply as host/core.js gives it: MEGATAB.md first in a folder, then the rest by name
const reply = {
  space: 'Lab',
  files: [{ file: 'README.md', kind: 'md', title: 'Space readme' }],
  folders: [
    { folder: 'Research', files: [
      { file: 'MEGATAB.md', kind: 'md', title: 'Research' },
      { file: 'a-plan.md', kind: 'md', title: 'The plan' },
      { file: 'board.canvas', kind: 'canvas', title: 'board' },
      { file: 'big.md', kind: 'md', title: 'big', unreadable: 'too-large' },
      { file: 'z-ideas.md', kind: 'md', title: '' },
    ] },
    { folder: 'Other', files: [{ file: 'x.md', kind: 'md', title: 'Not mine' }] },
  ],
};

test('2a switch: on only for Edge reveal on at size drawer', () => {
  assert.equal(PanelList.isOn({ on: true, side: 'left', size: 'drawer' }), true);
  assert.equal(PanelList.isOn({ on: true, side: 'right', size: 'drawer' }), true);
  for (const off of [undefined, null, {}, 'drawer', { on: false, size: 'drawer' }, { on: true, size: 'm' }, { on: true, size: 'hidden' },
    { on: 'true', size: 'drawer' }, { on: true }]) {
    assert.equal(PanelList.isOn(off), false, JSON.stringify(off));
  }
});

test('2a notes: the .md files in the mega tab folder, never MEGATAB.md, a canvas, an unreadable file or another folder', () => {
  assert.deepEqual(PanelList.notesOf(reply, 'Research'), [
    { file: 'a-plan.md', folder: 'Research', title: 'The plan' },
    { file: 'z-ideas.md', folder: 'Research', title: 'z-ideas' },   // no title: the name without .md
  ]);
  assert.deepEqual(PanelList.notesOf(reply, 'Missing'), []);
  assert.deepEqual(PanelList.notesOf(null, 'Research'), []);
  assert.deepEqual(PanelList.notesOf({ folders: 'x' }, 'Research'), []);
  assert.deepEqual(PanelList.notesOf(reply, ''), []);
});

test('2a pages: the window tabs in tab order, without pinned tabs and the stash marker', () => {
  const tabs = [
    { id: 3, index: 2, title: 'Third', url: 'https://c.test/' },
    { id: 1, index: 0, title: 'Pinned', url: 'https://p.test/', pinned: true },
    { id: 2, index: 1, title: '', url: 'https://b.test/', active: true },
    { id: 9, index: 3, title: 'stash', url: STASH + '#ws1' },
    { id: 4, index: 4, pendingUrl: 'https://d.test/' },
  ];
  assert.deepEqual(PanelList.pagesOf(tabs, STASH), [
    { id: 2, title: 'https://b.test/', url: 'https://b.test/', active: true },
    { id: 3, title: 'Third', url: 'https://c.test/', active: false },
    { id: 4, title: 'https://d.test/', url: 'https://d.test/', active: false },
  ]);
  assert.deepEqual(PanelList.pagesOf(null, STASH), []);
});

test('2a closed: only the tabs closed in this mega tab', () => {
  const closed = { Lab: [{ id: 'c1', ws: 'w1', url: 'u1' }, { id: 'c2', ws: 'w2', url: 'u2' }, { id: 'c3', ws: 'w1', url: 'u3' }], Other: [{ id: 'c4', ws: 'w1' }] };
  assert.deepEqual(PanelList.closedOf(closed, 'Lab', 'w1').map((e) => e.id), ['c1', 'c3']);
  assert.deepEqual(PanelList.closedOf(closed, 'Nope', 'w1'), []);
  assert.deepEqual(PanelList.closedOf(null, 'Lab', 'w1'), []);
});

test('2a order: every note, then every page, then one "N closed" row; nothing else per page', () => {
  const notes = PanelList.notesOf(reply, 'Research');
  const pages = PanelList.pagesOf([{ id: 7, index: 1, title: 'B' }, { id: 6, index: 0, title: 'A' }], STASH);
  const closed = [{ id: 'c1', ws: 'w1', url: 'u1', title: 'Gone 1' }, { id: 'c2', ws: 'w1', url: 'u2', title: 'Gone 2' }];
  const items = PanelList.build({ notes, pages, closed });
  assert.deepEqual(items.map((i) => i.kind + ':' + (i.title ?? i.count)), ['note:The plan', 'note:z-ideas', 'page:A', 'page:B', 'closed:2']);
  // one item per note and per page: the list is never longer than notes + pages + 1
  assert.equal(items.length, notes.length + pages.length + 1);
});

test('2a fold: closed pages are one row until it is opened; opened, they follow it one row each, newest first', () => {
  const closed = [{ id: 'c1', title: 'New' }, { id: 'c2', title: 'Old' }];
  const shut = PanelList.build({ pages: [{ id: 1, title: 'P' }], closed });
  assert.deepEqual(shut.map((i) => i.kind), ['page', 'closed']);
  assert.equal(shut[1].count, 2);
  assert.equal(shut[1].open, false);
  const open = PanelList.build({ pages: [{ id: 1, title: 'P' }], closed, open: true });
  assert.deepEqual(open.map((i) => i.kind + ':' + (i.title ?? i.count)), ['page:P', 'closed:2', 'closed-page:New', 'closed-page:Old']);
  assert.equal(open[1].open, true);
  // nothing closed: no row at all, open or not
  assert.deepEqual(PanelList.build({ notes: [{ file: 'a.md', title: 'a' }], open: true }).map((i) => i.kind), ['note']);
  assert.deepEqual(PanelList.build(), []);
});

test('2a wiring: the panel loads panel-list.js first, and draws the list only behind the switch', () => {
  const html = fs.readFileSync(path.join(EXT, 'sidepanel.html'), 'utf8');
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(srcs.includes('panel-list.js') && srcs.indexOf('panel-list.js') < srcs.indexOf('sidepanel.js'), srcs.join(','));
  const js = fs.readFileSync(path.join(EXT, 'sidepanel.js'), 'utf8');
  assert.match(js, /panelOne = PanelList\.isOn\(kept\.megaEdge\)/);
  assert.match(js, /if \(panelOne\) \{\s*if \(ws\.id === state\.current[^\n]*megaList\(/);
  assert.match(js, /const gone = panelOne \? null : closedSection\(view\)/);
});
