'use strict';
// Startet einen echten Chromium mit der Erweiterung und steuert ihn über das DevTools-
// Protokoll (--remote-debugging-pipe, ohne Abhängigkeiten). Die Erweiterung wird über
// ihren Service Worker bedient: Dort laufen dieselben Funktionen wie bei einer
// Nachricht aus dem Popup, und dort werden Fenster, Tabs und Speicher abgefragt.

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const EXT = path.join(__dirname, '..', 'extension');

// ID einer entpackt geladenen Erweiterung: SHA-256 des öffentlichen Schlüssels aus dem
// Manifest, ohne Schlüssel des Pfads, Hex-Ziffern als a–p
function extIdOf(dir) {
  const { key } = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const src = key ? Buffer.from(key, 'base64') : fs.realpathSync(dir);
  return [...crypto.createHash('sha256').update(src).digest('hex').slice(0, 32)]
    .map((c) => String.fromCharCode(97 + parseInt(c, 16)))
    .join('');
}
const EXT_ID = extIdOf(EXT);

// The real extension folder may hold board-data/ (git-ignored, synced from the real ~/Spaces).
// Tests must not act on it (mega tabs from the user's files would open the user's real sites), so a test
// browser started on EXT loads a copy without it.
function cleanCopyOf(dir) {
  const copy = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'megatabs-ext-clean-'));
  fs.cpSync(dir, copy, { recursive: true, filter: (src) => path.basename(src) !== 'board-data' });
  process.on('exit', () => fs.rmSync(copy, { recursive: true, force: true }));
  return copy;
}

// macOS ignores ozone, so the browser runs --headless=new there unless MT_VISIBLE=1
const headlessMac = () => process.platform === 'darwin' && process.env.MT_VISIBLE !== '1';

// Headless macOS Chrome takes its UI language from the app's own preferences domain (AppleLanguages), not from
// --lang, and it dies on the -AppleLanguages command-line words the headful launch uses. So: write the language
// into the preferences of the bundle that bin lives in (Chrome for Testing; never the user's Chrome, which is another
// bundle) and remove it again at exit. Every launch sets or clears it, so a crash cannot leave a stale language.
function macLanguage(bin, lang) {
  const app = /^(.*?\.app)\//.exec(bin)?.[1];
  if (!app) return;
  const { execFileSync } = require('node:child_process');
  let id;
  try {
    id = execFileSync('/usr/bin/defaults', ['read', path.join(app, 'Contents', 'Info'), 'CFBundleIdentifier'], { encoding: 'utf8' }).trim();
  } catch {
    return;
  }
  const defaults = (...a) => {
    try {
      execFileSync('/usr/bin/defaults', a, { stdio: 'ignore' });
    } catch {}
  };
  if (lang) {
    defaults('write', id, 'AppleLanguages', '-array', lang);
    defaults('write', id, 'AppleLocale', lang);
    if (!macLanguage.armed) {
      macLanguage.armed = true;
      process.on('exit', () => {
        defaults('delete', id, 'AppleLanguages');
        defaults('delete', id, 'AppleLocale');
      });
    }
  } else {
    defaults('delete', id, 'AppleLanguages');
    defaults('delete', id, 'AppleLocale');
  }
}

// A page expression (a promise) that resolves once the canvas viewport and the element sel have stood still for 5
// frames, or after 5 s. The canvas fits its cards to the window a moment after they are on screen (and moves its
// camera to cards an AI adds); a mouse aimed at a card that is still moving lands on the pane. Headless frames
// are slower than a window's, so tests read a position only after this, never after a guess of milliseconds.
const stillExpr = (sel) => `new Promise((done) => {
  const read = () => JSON.stringify([document.querySelector('.react-flow__viewport')?.style.transform, document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect().toJSON()]);
  let last, same = 0; const end = Date.now() + 5000;
  const tick = () => { const now = read(); same = now === last ? same + 1 : 0; last = now; if (same >= 5 || Date.now() > end) done(true); else requestAnimationFrame(tick); };
  tick();
})`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Wiederholt fn, bis es nicht mehr wirft. Wirft nach timeout den letzten Fehler.
async function waitFor(fn, { timeout = 20000, interval = 250 } = {}) {
  const end = Date.now() + timeout;
  for (;;) {
    try {
      return await fn();
    } catch (e) {
      if (e.final || Date.now() > end) throw e;
    }
    await sleep(interval);
  }
}

// restore: 'last' = „Dort weitermachen, wo ich aufgehört habe“, 'newtab' = „Neuer Tab“.
// Der Entwicklermodus ist an wie bei jedem, der die Erweiterung entpackt lädt; ohne ihn
// deaktiviert Chromium sie beim Neuladen.
function setPrefs(profile, restore) {
  const file = path.join(profile, 'Default', 'Preferences');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let prefs = {};
  try {
    prefs = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {}
  prefs.session = { ...prefs.session, restore_on_startup: restore === 'last' ? 1 : 5 };
  prefs.extensions = { ...prefs.extensions, ui: { ...prefs.extensions?.ui, developer_mode: true } };
  // Downloads (die automatische Sicherung) landen im Testprofil, ohne Rückfrage
  prefs.download = { ...prefs.download, default_directory: path.join(profile, 'Downloads'), prompt_for_download: false };
  fs.writeFileSync(file, JSON.stringify(prefs));
}

class Chromium {
  // ext: Ordner der Erweiterung. Ändert sich ihre ID (Schlüssel im Manifest ergänzt), vor
  // attachWorker() extId neu setzen.
  constructor(bin, profile, ext = EXT) {
    this.bin = bin;
    this.profile = profile;
    this.ext = ext === EXT ? cleanCopyOf(EXT) : ext;
    this.extId = extIdOf(this.ext);
  }

  // Startet den Browser mit dem Profil. Beim ersten Start wird die Erweiterung wie über
  // „Entpackte Erweiterung laden“ installiert, danach lädt Chromium sie beim Start aus dem
  // Profil, vor der Sitzungswiederherstellung, wie bei einer normalen Installation.
  // (--load-extension lädt sie dagegen erst nach den Fenstern und nur für einen Start.)
  // extra: more flags after the defaults (scripts/test-copy.js --headless adds a 127.0.0.1 debugging port beside the pipe)
  async launch({ restore = 'last', lang, extra = [] } = {}) {
    setPrefs(this.profile, restore);
    const args = [
      `--user-data-dir=${this.profile}`,
      '--remote-debugging-pipe',
      '--enable-unsafe-extension-debugging',
      // Ubuntu ab 23.10 (auch die CI) erlaubt die Sandbox ohne Zusatzrechte nicht;
      // geladen werden nur die eigenen Testseiten von 127.0.0.1
      '--no-sandbox',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-search-engine-choice-screen',
      '--password-store=basic',
      '--use-mock-keychain',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-sync',
      '--window-size=1200,800',
      ...extra,
    ];
    // The browser's UI language, which Chrome hands to chrome.i18n (the translated pages follow it)
    // (headless Chrome reads the extra -Apple* words as more start URLs and exits: "Multiple targets are not supported";
    // there the language goes through macLanguage())
    if (headlessMac()) macLanguage(this.bin, lang);
    if (lang) args.push(`--lang=${lang}`, `--accept-lang=${lang}`, ...(process.platform === 'darwin' && !headlessMac() ? ['-AppleLanguages', `(${lang})`, '-AppleLocale', lang] : []));
    // Ohne Bildschirm unsichtbar, aber sonst wie ein normaler Browser (anders als
    // --headless beendet er sich z. B., wenn das letzte Fenster geschlossen wird)
    if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) args.push('--ozone-platform=headless');
    // macOS ignores ozone: without this every test opens a real window that takes the user's screen and focus
    if (headlessMac()) args.push('--headless=new', '--window-position=-32000,-32000');
    const proc = spawn(this.bin, args, { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
    this.proc = proc;
    this.log = '';
    proc.stderr.on('data', (d) => (this.log = (this.log + d).slice(-200000)));
    this.exited = new Promise((r) => proc.once('exit', (code, sig) => r({ code, sig })));
    this.expectedExit = false;
    this.exited.then(({ code, sig }) => {
      this.fail('Browser beendet');
      // Per-file guard: a browser that died on its own fails the pending call at once (above). A test that
      // never reaches its cleanup would still leave its servers open and the file waiting; so the file
      // ends, loudly, a short time later. (A test that closed the last window on purpose calls waitExit()
      // within a moment; that sets expectedExit.)
      setTimeout(() => {
        if (this.expectedExit || this.proc !== proc) return;
        console.error(`megatabs test guard: the browser died by itself (${sig || `code ${code}`}); the last stderr:\n${this.log.slice(-1500)}`);
        setTimeout(() => {
          if (this.proc !== proc || this.expectedExit) return;
          console.error('megatabs test guard: the file is still running 30 s after its browser died; ending it');
          process.exit(1);
        }, 30000).unref();
      }, 2000).unref();
    });
    this.id = 0;
    this.pending = new Map();
    this.errors ??= [];
    this.worker = null;
    proc.stdio[3].on('error', () => {});
    let buf = Buffer.alloc(0);
    proc.stdio[4].on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      for (let i; (i = buf.indexOf(0)) >= 0; buf = buf.subarray(i + 1)) this.receive(JSON.parse(buf.subarray(0, i).toString('utf8')));
    });
    await this.send('Target.setDiscoverTargets', { discover: true });
    if (!this.installed) {
      const { id } = await this.send('Extensions.loadUnpacked', { path: this.ext });
      if (id !== this.extId) throw new Error(`unerwartete Erweiterungs-ID ${id}`);
      this.installed = true;
      if (!this.keepWelcome) await this.closeWelcome();
    }
    await this.attachWorker();
    await this.enableDeveloperMode();
  }

  // a first install opens home.html#welcome; tests start from the browser as it was before it (a test that
  // checks the welcome tab sets keepWelcome). Also needed after a reload that changes the extension ID: Chrome counts
  // that as a new install.
  async closeWelcome() {
    await waitFor(async () => {
      const { targetInfos } = await this.send('Target.getTargets');
      const w = targetInfos.find((t) => t.type === 'page' && t.url.endsWith('/home.html#welcome'));
      if (!w) throw new Error('no welcome tab yet');
      await this.send('Target.closeTarget', { targetId: w.targetId });
    }, { timeout: 5000 }).catch(() => {});
  }

  // Neuere Chrome-Versionen ignorieren den Eintrag in den Preferences beim ersten Start und
  // deaktivieren die entpackte Erweiterung beim Neuladen (unsupportedDeveloperExtension).
  // Den Schalter „Entwicklermodus“ der Seite chrome://extensions setzen wir deshalb selbst.
  async enableDeveloperMode() {
    const { targetId } = await this.send('Target.createTarget', { url: 'chrome://extensions' });
    try {
      const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
      await waitFor(async () => {
        const r = await this.send(
          'Runtime.evaluate',
          {
            expression: `new Promise((ok) => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }, () => ok(true)))`,
            awaitPromise: true,
            returnByValue: true,
          },
          sessionId,
        );
        if (r.exceptionDetails) throw new Error('chrome://extensions noch nicht bereit');
      });
    } finally {
      await this.send('Target.closeTarget', { targetId }).catch(() => {});
    }
  }

  receive(msg) {
    if (msg.id && this.pending.has(msg.id)) {
      const { resolve, reject, method } = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      if (msg.error) reject(new Error(`${method}: ${msg.error.message}`));
      else resolve(msg.result);
    } else if (msg.method === 'Target.detachedFromTarget' && msg.params.sessionId === this.worker?.sessionId) {
      this.worker.detached = true;
    } else if (msg.method === 'Runtime.exceptionThrown' && msg.sessionId === this.worker?.sessionId) {
      // Unbehandelte Fehler im Service Worker
      this.errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
    }
  }

  send(method, params = {}, sessionId, timeout = 30000) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      if (this.proc.exitCode !== null || this.proc.signalCode) return reject(new Error(`${method}: Browser beendet`));
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method}: keine Antwort nach ${timeout} ms`));
      }, timeout);
      const done = (fn) => (v) => (clearTimeout(timer), fn(v));
      this.pending.set(id, { resolve: done(resolve), reject: done(reject), method });
      this.proc.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    });
  }

  fail(why) {
    for (const { reject, method } of this.pending.values()) reject(new Error(`${method}: ${why}`));
    this.pending.clear();
  }

  // Verbindet sich mit dem Service Worker der Erweiterung, nach dem Neuladen mit dem
  // neuen, sobald die Verbindung zum alten getrennt ist
  async attachWorker() {
    const target = await waitFor(async () => {
      const { targetInfos } = await this.send('Target.getTargets');
      if (this.worker && !this.worker.detached && targetInfos.some((x) => x.targetId === this.worker.targetId)) {
        throw new Error('alter Service Worker läuft noch');
      }
      const t = targetInfos.find((x) => x.type === 'service_worker' && x.url === `chrome-extension://${this.extId}/background.js`);
      if (!t) throw new Error('Service Worker der Erweiterung nicht gefunden');
      return t;
    });
    const { sessionId } = await this.send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
    this.worker = { targetId: target.targetId, sessionId };
    await this.send('Runtime.enable', {}, sessionId);
    await this.send('Runtime.runIfWaitingForDebugger', {}, sessionId);
  }

  // Wertet expr (async-Funktionsrumpf) im Service Worker aus und gibt das Ergebnis zurück
  async sw(body, ...args) {
    const expression = `(async (...args) => { ${body} })(...${JSON.stringify(args)})`;
    const r = await this.send(
      'Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true },
      this.worker.sessionId,
    );
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    }
    return r.result.value;
  }

  // Führt fn mit einer DevTools-Sitzung der Seite mit dieser Adresse aus
  async withPage(url, fn) {
    const t = await waitFor(async () => {
      const { targetInfos } = await this.send('Target.getTargets');
      const x = targetInfos.find((i) => i.type === 'page' && i.url === url);
      if (!x) throw new Error(`keine Seite mit ${url}`);
      return x;
    });
    const { sessionId } = await this.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
    try {
      return await fn(sessionId);
    } finally {
      await this.send('Target.detachFromTarget', { sessionId }).catch(() => {});
    }
  }

  // Wertet expression in der Seite aus
  inPage(url, expression) {
    return this.withPage(url, (s) => this.send('Runtime.evaluate', { expression }, s));
  }

  // Zahl der Einträge im Verlauf der Seite
  historyOf(url) {
    return this.withPage(url, async (s) => (await this.send('Page.getNavigationHistory', {}, s)).entries.length);
  }

  // Wie das Popup: dieselbe Aktion, die runtime.onMessage für diese Nachricht ausführt
  action(code, ...args) {
    return this.sw(`return userAction(() => (${code})(...args));`, ...args);
  }

  // Beenden wie über das Menü
  async quit() {
    this.expectedExit = true;
    this.send('Browser.close').catch(() => {});
    await this.waitExit();
  }

  // Beenden, ohne den Browser darum zu bitten, etwa nach dem Schließen des letzten Fensters
  async waitExit(timeout = 20000) {
    this.expectedExit = true;
    const r = await Promise.race([this.exited, sleep(timeout).then(() => null)]);
    if (!r) {
      this.proc.kill('SIGKILL');
      await this.exited;
      throw new Error(`Browser hat sich nach ${timeout / 1000} s nicht beendet`);
    }
    if (r.code !== 0) throw new Error(`Browser endete mit ${r.sig || `Code ${r.code}`}`);
    return r;
  }

  // Am Ende: beenden, notfalls hart
  async kill() {
    this.expectedExit = true;
    if (this.proc && this.proc.exitCode === null && this.proc.signalCode === null) {
      this.send('Browser.close').catch(() => {});
      await this.waitExit(5000).catch(() => {});
    }
  }
}

module.exports = { Chromium, EXT, EXT_ID, extIdOf, waitFor, sleep, headlessMac, stillExpr };
