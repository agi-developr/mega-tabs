'use strict';
// The AI mega tab: the list under ~/Spaces/AI/MEGATAB.md. The file holds the mega tab's identity
// and a short "how this works" text, never a list. The list is computed here, when it is asked for, from door data:
//   - open asks from every mega tab (the rooms folder's .asks.json, host/rooms.js asksList),
//   - task results and documents shown (<room>.room.record.json beside each room file, written by aidoor/bubble.ts).
// The one write under the Spaces folder: <spaces>/AI/MEGATAB.md, made once, never overwritten, and only when the caller asks with create: true (the
// panel and the room do, and only while ai-tab.json is on). With the flag off nothing here is ever asked, so nothing is created.
// The AI tab is a space-level page (~/Spaces/AI/MEGATAB.md), deliberately NOT a mega tab (<space>/<mega tab>/MEGATAB.md): a mega tab would
// make board-sync and the extension create a workspace for it in the user's real Chrome. The list itself is never written anywhere.

const fs = require('node:fs');
const path = require('node:path');

const MAX_ROWS = 20;
const MAX_REC = 64 * 1024;
const SPACE = 'AI';
const FILE = 'MEGATAB.md';
const FIRST_TEXT = `---\nurls:\n---\nWhat the AI left for you: its open asks, its finished task results and the documents it showed you, newest first, each in the mega tab or room where it lives. This list is computed live from the mega tabs and rooms; this file holds no list.\n`;

// The text of the file below its front matter (the same rule as board-sync.js parseMegaTab)
function bodyOf(text) {
  const src = String(text).replace(/\r\n?/g, '\n').replace(/^﻿/, '');
  const m = src.match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)([\s\S]*)$/);
  return (m ? m[2] : src).trim();
}

function createAiTab({ core, room, rooms }) {
  const home = path.resolve(rooms);
  const plainDirs = (dir) => {
    try {
      return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.isSymbolicLink() && !e.name.startsWith('.')).map((e) => e.name);
    } catch {
      return [];
    }
  };
  // every <rooms>/<space>/[<folder>/]Bubble.room.record.json
  function records() {
    const out = [];
    const take = (dir, space, folder) => {
      const f = path.join(dir, 'Bubble.room.record.json');
      let items;
      try {
        const st = fs.lstatSync(f);
        if (!st.isFile() || st.size > MAX_REC) return;
        items = JSON.parse(fs.readFileSync(f, 'utf8')).items;
      } catch {
        return;
      }
      if (!Array.isArray(items)) return;
      const key = [space, folder, 'Bubble'].filter(Boolean).join('/');
      for (const x of items) {
        if (!x || (x.kind !== 'task' && x.kind !== 'doc') || typeof x.title !== 'string' || typeof x.at !== 'number') continue;
        out.push({ kind: x.kind, title: x.title.slice(0, 90), ...(typeof x.text === 'string' ? { text: x.text.slice(0, 140) } : {}), space, mega: folder || '', room: key, ...(typeof x.id === 'string' ? { thing: x.id.slice(0, 40) } : {}), at: x.at });
      }
    };
    for (const space of plainDirs(home)) {
      take(path.join(home, space), space, '');
      for (const folder of plainDirs(path.join(home, space))) take(path.join(home, space, folder), space, folder);
    }
    return out;
  }
  // Makes <spaces>/AI/MEGATAB.md when it is not there. A folder or file already there is left as it is (no overwrite).
  function ensureFile() {
    try {
      core.mkspace(SPACE);
    } catch (e) {
      if (e.code !== 'exists') return;
    }
    try {
      core.create(SPACE, FILE, FIRST_TEXT); // base null: refused with a conflict when the file exists, so a second run writes nothing
    } catch { /* there already, or not writable: read below decides */ }
  }
  // aitab: { exists, how, rows } or { exists: false } when <spaces>/AI/MEGATAB.md is not there (nothing is drawn then). create: true makes it once first.
  function aitab({ create = false } = {}) {
    if (create) ensureFile();
    let how;
    try {
      how = bodyOf(core.read(SPACE, FILE).text);
    } catch {
      return { exists: false, rows: [] };
    }
    const asks = room.asksList().asks.map((a) => ({ kind: 'ask', id: a.id, title: String(a.title).slice(0, 120), space: a.space || '', mega: a.mega || '', room: a.space ? [a.space, a.mega, 'Bubble'].filter(Boolean).join('/') : '', at: Number(a.at) || 0 }));
    // newest first; two rows of one millisecond keep the later-placed one first
    const rows = [...asks, ...records()].map((r, i) => ({ r, i })).sort((a, b) => b.r.at - a.r.at || b.i - a.i).slice(0, MAX_ROWS).map((x) => x.r);
    return { exists: true, how, rows };
  }
  return { aitab };
}

module.exports = { createAiTab, bodyOf };
