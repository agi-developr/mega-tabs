'use strict';
// the project glance: how a space's project is going, computed now from real files, never stored.
//   glance {space} -> { space, now, repo: { name }|null, last: ms|null, lastFrom: 'git'|'file'|null,
//                       moved: { files, commits, recent: [text] }, handoff: { file, open, done, blocked, needs, lines: [text] }|null,
//                       alarm: bool, reasons: ['blocked'|'needs-him'|'quiet'] }
// Sources, all read-only: the space's own .md/.canvas files (host/core.js list: names and mtimes), a HANDOFF*.md or START-HERE*.md at the
// top level of the space folder, and that repo's logs/HEAD (the clone's own record of each commit with its time and
// subject). The repo is the REAL space folder itself, when it holds a .git directory (no parent folder is searched).
// LINKS follow core.js's own rule: a space that links to a folder under ~/Spaces or ~/Projects is read like a real one, so a
// linked repo shows its name, commit subjects (from its .git/logs/HEAD) and handoff. A link that leaves those roots, a link in a dot name, a
// .git that is itself a link or a file, or a logs folder that is a link, is not read; a handoff or log must be a regular file with one hard
// link, opened with O_NOFOLLOW (core.js's own rule). The AI door does not use this helper and follows no ~/Projects link (aidoor/reads.ts).
// The helper never starts a program and has no network (the host contract in test/host.test.js: only host/open.js starts one), so git itself is
// not run; commits are those this clone recorded. Every number is a count of real lines, files or commits; a source that is missing gives
// null or 0, never a guess. A handoff is read at most 64 KB, and only counts and at most 3 short lines of it leave the helper.

const fs = require('node:fs');
const path = require('node:path');

const WEEK = 7 * 24 * 3600 * 1000;
const QUIET_MS = 14 * 24 * 3600 * 1000; // open work and nothing moved for this long: the project went quiet
const MAX_DOC = 64 * 1024;
const MAX_LOG = 4 * 1024 * 1024;
const HANDOFF = /^(HANDOFF|START-HERE)[^/]*\.md$/i;
const BLOCKED = /\b(blocked|blocker)\b/i;
const NEEDS = /\b(needs his|waiting on him|his (call|yes|word))\b/i;

// The text of a plain file: no symlink (O_NOFOLLOW), one hard link, a regular file, at most `cap` bytes; null otherwise
function readPlain(file, cap) {
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  } catch { return null; }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.nlink > 1 || st.size > cap) return null;
    const buf = Buffer.alloc(st.size);
    let n = 0;
    while (n < st.size) {
      const r = fs.readSync(fd, buf, n, st.size - n, n);
      if (r <= 0) break;
      n += r;
    }
    return { text: buf.subarray(0, n).toString('utf8'), mtime: st.mtimeMs };
  } catch { return null; } finally { fs.closeSync(fd); }
}
const isPlainDir = (p) => { try { const st = fs.lstatSync(p); return st.isDirectory() && !st.isSymbolicLink(); } catch { return false; } };

// The repo of a real folder: the folder itself must hold a .git that is a plain directory (nothing above it: a parent repo is not this project)
function repoAt(d) {
  return isPlainDir(path.join(d, '.git')) ? { top: d, gitDir: path.join(d, '.git') } : null;
}
// logs/HEAD lines: "<old> <new> <name> <email> <unix-time> <tz>\t<action>: <subject>"; a commit's action starts with "commit"
function commitsOf(gitDir) {
  if (!isPlainDir(path.join(gitDir, 'logs'))) return [];
  const f = readPlain(path.join(gitDir, 'logs', 'HEAD'), MAX_LOG);
  if (!f) return [];
  const out = [];
  for (const line of f.text.split('\n')) {
    const m = /^\S+ \S+ .*? (\d{9,11}) [+-]\d{4}\tcommit[^:]*: (.*)$/.exec(line);
    if (m) out.push({ at: Number(m[1]) * 1000, subject: m[2] });
  }
  return out;
}

const trim = (s) => String(s).replace(/\s+/g, ' ').replace(/^[-*>#\s]+(\[[ xX]\]\s*)?/, '').trim().slice(0, 120);

function createGlance({ core }) {
  function handoffOf(dirs) {
    let best = null;
    for (const d of dirs) {
      let names = [];
      try { names = fs.readdirSync(d); } catch { continue; }
      for (const n of names) {
        if (!HANDOFF.test(n)) continue;
        const f = readPlain(path.join(d, n), MAX_DOC); // a symlink, a hard-linked or a too big file is skipped
        if (!f) continue;
        const rank = /^HANDOFF/i.test(n) ? 1 : 0; // a handoff outranks a start page; then the newest
        if (!best || rank > best.rank || (rank === best.rank && f.mtime > best.mtime)) best = { text: f.text, file: n, mtime: f.mtime, rank };
      }
    }
    if (!best) return null;
    let open = 0, done = 0, blocked = 0, needs = 0;
    const lines = [];
    for (const raw of best.text.split(/\r?\n/)) {
      if (/^\s*[-*]\s+\[ \]/.test(raw)) open++;
      else if (/^\s*[-*]\s+\[[xX]\]/.test(raw)) done++;
      const b = BLOCKED.test(raw), n = NEEDS.test(raw);
      if (b) blocked++;
      if (n) needs++;
      if ((b || n) && lines.length < 3) lines.push(trim(raw));
    }
    return { file: best.file, mtime: best.mtime, open, done, blocked, needs, lines };
  }

  function glance(space) {
    core.validSpace(space);
    const now = Date.now();
    const dir = core.spaceDir(space); // the real space folder; a linked one only when the link rule in core.js allows it
    const listed = core.list(space);
    const files = [...listed.files, ...listed.folders.flatMap((f) => f.files)].filter((f) => !/^MEGATAB\.md$/i.test(f.file) && f.file !== 'CLOSED.md');
    const fileMoved = files.filter((f) => now - f.mtime <= WEEK);
    const fileLast = files.reduce((m, f) => Math.max(m, f.mtime), 0);

    const repo = repoAt(dir);
    let commits = 0, gitLast = 0;
    const recent = [];
    if (repo) {
      const all = commitsOf(repo.gitDir);
      for (const c of all) gitLast = Math.max(gitLast, c.at);
      for (const c of all.slice().reverse().filter((x) => now - x.at <= WEEK).sort((a, b) => b.at - a.at)) { commits++; if (recent.length < 3) recent.push(trim(c.subject)); }
    }
    const hand = handoffOf([dir]);

    const last = Math.max(fileLast, gitLast) || null;
    const reasons = [];
    if (hand?.blocked) reasons.push('blocked');
    if (hand?.needs) reasons.push('needs-him');
    if (hand?.open && last && now - last > QUIET_MS) reasons.push('quiet');
    return {
      space, now,
      repo: repo ? { name: path.basename(repo.top) } : null,
      last, lastFrom: last ? (gitLast >= fileLast ? 'git' : 'file') : null,
      moved: { files: fileMoved.length, commits, recent },
      handoff: hand ? { file: hand.file, open: hand.open, done: hand.done, blocked: hand.blocked, needs: hand.needs, lines: hand.lines } : null,
      alarm: reasons.length > 0, reasons,
    };
  }
  return { glance };
}

module.exports = { createGlance };
