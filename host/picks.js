'use strict';
// "Pick your forms" (serves): two drawn thinking forms side by side, the user taps the better one. This file is the
// only place the picks live and the only place the pairs are read. Both sit in the picks folder (default beside the rooms
// folder in the app-data folder; --picks <dir> in tests), outside the extension bundle, outside ~/Spaces and outside any repo:
//   <picks>/pairs.json   written by `bun aidoor/picks.ts pairs`: { v: 1, pairs: [[idA, idB], ..], forms: { id: { name, spec } } }
//                        (generic library forms only: no fit number, no word of the user's)
//   <picks>/picks.json   written here: { v: 1, picks: [{ win, lose, at }], skips: [{ a, b, at }] }
// The AI door (aidoor/forms.ts) reads picks.json: a picked form ranks above the form it was picked over.
//   picksnext {}                 -> { pair: { a: {id,name,spec}, b: {id,name,spec} } | null, picked, skipped, left, total }
//   picksput {a, b, win}         -> { picked, skipped, left }    win = a, b (the id picked) or 'skip'
// Nothing is deleted; a pair already answered is not shown again; no network, no child processes.

const fs = require('node:fs');
const path = require('node:path');
const { HostError } = require('./core');

const MAX_FILE = 8 * 1024 * 1024;
const MAX_PICKS = 20000;
const ID = /^[a-z0-9][a-z0-9-]{0,79}$/;

// withLock: the rooms code's lock (host/rooms.js withLock): a pick is read, checked and written under it, so two helper processes never lose a tap
function createPicks({ dir, withLock = (file, fn) => fn() }) {
  const home = path.resolve(dir);
  const pairsFile = path.join(home, 'pairs.json');
  const picksFile = path.join(home, 'picks.json');

  function readJson(abs) {
    let st;
    try {
      st = fs.lstatSync(abs);
    } catch {
      return null;
    }
    if (st.isSymbolicLink() || !st.isFile()) throw new HostError('not-file', 'a picks file must be a plain file');
    if (st.size > MAX_FILE) throw new HostError('too-large', 'the picks file is too large');
    try {
      return JSON.parse(fs.readFileSync(abs, 'utf8'));
    } catch {
      throw new HostError('bad-picks', 'the picks file is not JSON');
    }
  }
  const pairsDoc = () => {
    const d = readJson(pairsFile);
    if (!d) return null;
    if (!Array.isArray(d.pairs) || !d.forms || typeof d.forms !== 'object') throw new HostError('bad-picks', 'pairs.json is not a pairs file');
    return d;
  };
  const picksDoc = () => {
    const d = readJson(picksFile) || {};
    return { v: 1, picks: Array.isArray(d.picks) ? d.picks : [], skips: Array.isArray(d.skips) ? d.skips : [] };
  };
  const key = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const answered = (doc) => new Set([...doc.picks.map((p) => key(p.win, p.lose)), ...doc.skips.map((s) => key(s.a, s.b))]);
  const counts = (pd, doc) => {
    const seen = answered(doc);
    return { picked: doc.picks.length, skipped: doc.skips.length, left: pd ? pd.pairs.filter(([a, b]) => !seen.has(key(a, b))).length : 0, total: pd ? pd.pairs.length : 0 };
  };

  function next() {
    const pd = pairsDoc();
    const doc = picksDoc();
    const c = counts(pd, doc);
    if (!pd) return { pair: null, ...c };
    const seen = answered(doc);
    const hit = pd.pairs.find(([a, b]) => !seen.has(key(a, b)) && pd.forms[a] && pd.forms[b]);
    if (!hit) return { pair: null, ...c };
    const one = (id) => ({ id, name: String(pd.forms[id].name ?? id), spec: pd.forms[id].spec });
    return { pair: { a: one(hit[0]), b: one(hit[1]) }, ...c };
  }

  function put(m) {
    const { a, b, win } = m || {};
    if (typeof a !== 'string' || typeof b !== 'string' || !ID.test(a) || !ID.test(b) || a === b) throw new HostError('bad-request', 'a and b are two different form ids');
    if (win !== a && win !== b && win !== 'skip') throw new HostError('bad-request', 'win is a, b or "skip"');
    const pd = pairsDoc();
    if (!pd || !pd.pairs.some(([x, y]) => key(x, y) === key(a, b))) throw new HostError('no-pair', 'that pair is not in pairs.json');
    fs.mkdirSync(home, { recursive: true });
    return withLock(picksFile, () => {
      const doc = picksDoc();
      if (!answered(doc).has(key(a, b))) {
        if (doc.picks.length + doc.skips.length >= MAX_PICKS) throw new HostError('too-large', 'too many picks');
        const at = new Date().toISOString();
        if (win === 'skip') doc.skips.push({ a, b, at });
        else doc.picks.push({ win, lose: win === a ? b : a, at });
        const tmp = `${picksFile}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(doc) + '\n', { mode: 0o600 });
        fs.renameSync(tmp, picksFile);
      }
      const { picked, skipped, left } = counts(pd, doc);
      return { picked, skipped, left };
    });
  }

  return { next, put };
}

// Where the picks live when the launcher names no folder: beside the rooms folder (aidoor/forms.ts reads the same place)
function defaultPicks(os = require('node:os')) {
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'Megatabs', 'picks');
  return path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'megatabs', 'picks');
}

module.exports = { createPicks, defaultPicks };
