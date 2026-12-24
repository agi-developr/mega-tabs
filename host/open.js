'use strict';
// The one place the host starts another program: it asks the system to open ONE file in the app the person has chosen
// for that kind of file (macOS `open`, Linux `xdg-open`). No shell is involved (execFile with an argument list), no
// name of an app is written anywhere, and the only argument is the absolute path of a file core.openTarget() has
// already checked (inside ~/Spaces, a plain file, a safe kind). Nothing here reads a network or a file's content.

const { execFile } = require('node:child_process');

// What starts the system's own opener, by platform. A platform that is not here is refused, never guessed.
const OPENERS = { darwin: 'open', linux: 'xdg-open' };

// makeOpener({ platform, run }) -> async (absPath) => void. `run` is execFile; tests pass a recorder.
function makeOpener({ platform = process.platform, run = execFile } = {}) {
  const command = Object.hasOwn(OPENERS, platform) ? OPENERS[platform] : null;
  return (abs) =>
    new Promise((resolve, reject) => {
      if (!command) return reject(Object.assign(new Error(`opening a file is not supported on ${platform}`), { code: 'unsupported' }));
      if (typeof abs !== 'string' || !abs.startsWith('/')) return reject(Object.assign(new Error('not an absolute path'), { code: 'bad-name' }));
      // "--" ends the options for xdg-open, so a path can never be read as one. macOS `open` takes the absolute path
      // as it is: a path that starts with "/" cannot look like an option either.
      run(command, platform === 'darwin' ? [abs] : ['--', abs], { timeout: 10000, windowsHide: true }, (err) => {
        if (err) reject(Object.assign(new Error(`${command} failed: ${err.code ?? err.message}`), { code: 'open-failed' }));
        else resolve();
      });
    });
}

module.exports = { makeOpener, OPENERS };
