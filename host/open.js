'use strict';
// The one place the host starts another program: it asks the system to open ONE file in the app the person has chosen
// for that kind of file (macOS `open`, Linux `xdg-open`). No shell is involved (execFile with an argument list), and the
// file is always the absolute path of one the caller has already checked (a plain file of a known kind). The one app
// ever named is the browser that runs this helper (macOS), found from the helper's own parent processes.
// Nothing here reads a network or a file's content.

const { execFile } = require('node:child_process');

// What starts the system's own opener, by platform. A platform that is not here is refused, never guessed.
const OPENERS = { darwin: 'open', linux: 'xdg-open' };

// The browsers a file may be handed to. Any other app above the helper (a terminal in development) never gets it.
const BROWSERS = new Set([
  'Google Chrome', 'Google Chrome Beta', 'Google Chrome Dev', 'Google Chrome Canary', 'Google Chrome for Testing', 'Chromium',
  'Brave Browser', 'Brave Browser Beta', 'Brave Browser Nightly', 'Microsoft Edge', 'Microsoft Edge Beta', 'Microsoft Edge Dev',
  'Microsoft Edge Canary', 'Vivaldi', 'Opera', 'Arc',
]);
const MAX_PARENTS = 8;
const WALK_MS = 3000; // the whole walk up the parents, well inside the time the page waits for an answer

// One process's parent and executable path, from the system's `ps`
function psParent(pid, run) {
  return new Promise((resolve, reject) => {
    run('/bin/ps', ['-o', 'ppid=,comm=', '-p', String(pid)], { timeout: 3000, windowsHide: true }, (err, stdout) => {
      const m = err ? null : String(stdout).match(/^\s*(\d+)\s+(\S.*?)\s*$/);
      if (m) resolve({ ppid: Number(m[1]), comm: m[2] });
      else reject(err ?? new Error('ps gave no process'));
    });
  });
}

// The outermost .app around the nearest ancestor that is in one, when that app is a browser (a browser's own helper apps
// are nested inside it); null otherwise, also when the lookup fails.
async function browserAbove(pid, parentOf, walkMs) {
  let timer;
  let late = false;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => { late = true; reject(new Error('the parent walk took too long')); }, walkMs);
  });
  try {
    for (let i = 0; i < MAX_PARENTS && pid > 1 && !late; i++) {
      const { ppid, comm } = await Promise.race([parentOf(pid), limit]);
      const app = comm.match(/^(\/.*?\.app)\//)?.[1];
      if (app) return BROWSERS.has(app.slice(app.lastIndexOf('/') + 1, -'.app'.length)) ? app : null;
      pid = ppid;
    }
  } catch {
    return null; // an unreadable or slow parent means no known browser: the default app opens the file
  } finally {
    clearTimeout(timer);
  }
  return null;
}

// makeOpener({ platform, run, ppid, parentOf }) -> async (absPath, { reveal, browser }?) => void | { inBrowser: true }.
// browser asks for a tab in the browser that runs the helper (macOS); without one, or when that open fails, the file opens
// as it would without it. `run` is execFile; tests pass a recorder and their own parent lookup.
function makeOpener({ platform = process.platform, run = execFile, ppid = process.ppid, parentOf = (pid) => psParent(pid, run), walkMs = WALK_MS } = {}) {
  const command = Object.hasOwn(OPENERS, platform) ? OPENERS[platform] : null;
  const start = (args) =>
    new Promise((resolve, reject) => {
      run(command, args, { timeout: 10000, windowsHide: true }, (err) => {
        if (err) reject(Object.assign(new Error(`${command} failed: ${err.code ?? err.message}`), { code: 'open-failed' }));
        else resolve();
      });
    });
  return async (abs, { reveal = false, browser = false } = {}) => {
    if (!command) throw Object.assign(new Error(`opening a file is not supported on ${platform}`), { code: 'unsupported' });
    if (typeof abs !== 'string' || !abs.startsWith('/')) throw Object.assign(new Error('not an absolute path'), { code: 'bad-name' });
    if (browser && !reveal && platform === 'darwin') {
      const app = await browserAbove(ppid, parentOf, walkMs);
      if (app) {
        try {
          await start(['-a', app, abs]);
          return { inBrowser: true };
        } catch {
          // the browser did not take it: the default app below, whose failure is the one reported
        }
      }
    }
    // "--" ends the options for xdg-open, so a path can never be read as one. macOS `open` takes the absolute path
    // as it is: a path that starts with "/" cannot look like an option either.
    await start(platform === 'darwin' ? (reveal ? ['-R', abs] : [abs]) : ['--', reveal ? abs.replace(/\/[^/]*$/, '') || '/' : abs]);
  };
}

// Marks a file the helper wrote as downloaded (com.apple.quarantine on macOS; other systems have no such mark), so the system asks before it runs or
// opens anything risky. Starts `xattr` with an argument list, no shell; a failure throws, and the caller then does not hand the file to any app.
function quarantine(abs, { platform = process.platform, run = execFile } = {}) {
  return new Promise((resolve, reject) => {
    if (platform !== 'darwin') return resolve();
    run('/usr/bin/xattr', ['-w', 'com.apple.quarantine', `0081;${Math.floor(Date.now() / 1000).toString(16)};Megatabs;`, abs], { timeout: 5000, windowsHide: true }, (err) => (err ? reject(err) : resolve()));
  });
}

module.exports = { makeOpener, quarantine, OPENERS };
