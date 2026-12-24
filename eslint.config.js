'use strict';
// Prüft, dass jeder benutzte Name definiert ist (no-undef), aufgerufen in ci.yml mit
// npx eslint extension kwin. Ein Tippfehler oder eine umbenannte Funktion fiele sonst erst
// zur Laufzeit auf, in selten genommenen Zweigen womöglich nie (#195).
//
// Die Skripte der Erweiterung teilen sich je Umgebung einen globalen Gültigkeitsbereich: der
// Service Worker alles, was background.js per importScripts lädt (und was ein so geladenes
// Skript selbst nachlädt, etwa edge.js aus megatabs.js), jede Seite ihre <script>-Tags. Geprüft
// wird deshalb jede Umgebung als Ganzes, ihre Skripte in der Reihenfolge des Ladens
// zusammengefügt. Ein Fehler erscheint bei der letzten Datei der Umgebung
// (background.js, popup.js, …); steht er in einer anderen, nennt die Meldung sie vorn.

const fs = require('node:fs');
const path = require('node:path');

const EXT = path.join(__dirname, 'extension');

// Was eine Umgebung über die Sprache hinaus bereitstellt und die Skripte benutzen. Meldet
// die Prüfung einen Namen, den es dort wirklich gibt, gehört er hierher.
// kept.js sets MegatabsKept on globalThis (worker and pages) and checks module with typeof
const common = ['chrome', 'console', 'fetch', 'history', 'setTimeout', 'clearTimeout', 'URL', 'URLSearchParams', 'setInterval', 'clearInterval', 'Blob', 'TextEncoder', 'TextDecoder', 'btoa', 'atob', 'crypto', 'navigator', 'OffscreenCanvas', 'BroadcastChannel', 'MegatabsKept', 'module'];
const ENV = {
  // ExtPay: set by vendor/ExtPay.js, which background.js imports and the check skips
  worker: [...common, 'importScripts', 'ExtPay'],
  page: [...common, 'document', 'window', 'location', 'CSS', 'sessionStorage', 'localStorage', 'marked', 'DOMPurify', 'OverType', 'globalThis', 'MegatabsStorage', 'performance'],
  // edge-content.js läuft als Content Script in der Seite, in deren eigener Welt (window und document der Seite)
  content: [...common, 'document', 'window', 'location', 'matchMedia'],
  kwin: ['workspace', 'readConfig'],
};
// Was nur eine bestimmte Seite braucht, weil ihre Skripte es setzen oder benutzen (Seite → Namen)
const PAGE_EXTRA = {
  // storage.js setzt MegatabsStorage auf globalThis; das module-Feld prüft es mit typeof selbst
  'board.html': ['module', 'MegatabsStorage', 'NodeFilter', 'Range', 'Highlight'],
  // bubble-boot.js answers the bubble's fetch calls in the page and loads bubble/app.js (built, git-ignored)
  // pro-gate.js checks module with typeof; the img/media/source and Element checks guard what the bubble app hands it
  'bubble.html': ['Response', 'Request', 'addEventListener', 'dispatchEvent', 'Event', 'module', 'Element', 'HTMLImageElement', 'HTMLMediaElement', 'HTMLSourceElement'],
  // panel-list.js checks module with typeof; tour.js follows its target every frame and places its card by innerHeight
  'sidepanel.html': ['module', 'addEventListener', 'queueMicrotask', 'parent', 'HTMLInputElement', 'requestAnimationFrame', 'cancelAnimationFrame', 'innerHeight'],
  // picks/app.js is a built bundle
  'picks.html': ['addEventListener'],
};
// Namen, die eine geteilte Datei benutzt, die es aber nicht in jeder Umgebung gibt, in der
// sie geladen wird: Umgebung → Datei → Namen
const ALLOW = {
  // localize() setzt die Texte einer Seite, der Service Worker ruft es nie auf
  // edge.js hands edgeSayGone to executeScript: its body runs in the web page, never in the worker
  worker: { 'i18n.js': ['document'], 'edge.js': ['document', 'Event'] },
};

const read = (f) => fs.readFileSync(f, 'utf8');

// Die Skripte, die eine Datei per importScripts lädt, in Ladereihenfolge, und was die wiederum
// lädt: megatabs.js lädt edge.js (sein importScripts steht am Ende der Datei), also gehört edge.js
// in den Service Worker und wird mit ihm geprüft. Fremdcode unter vendor/ (ExtPay.js) wird nicht
// geprüft, wie bei den Seiten.
const loaded = (file) => [...read(file).matchAll(/importScripts\(([^)]*)\)/g)].flatMap((m) =>
  [...m[1].matchAll(/'([^']+)'/g)].flatMap((n) => {
    const f = path.join(EXT, n[1]);
    if (f.includes(path.sep + 'vendor' + path.sep)) return [];
    return [f, ...loaded(f)];
  }));

// Umgebungen: letzte Datei → { env, Dateien in Ladereihenfolge, zusätzliche Namen }
const contexts = new Map();
{
  // edge-content.js: Chrome registers it as a content script (edge.js), and board.html and bubble.html load it too.
  // It is checked once, on its own; left in a page's list it would be the last file and take that page's place.
  const content = path.join(EXT, 'edge-content.js');
  const bg = path.join(EXT, 'background.js');
  contexts.set(bg, { env: 'worker', files: [...loaded(bg), bg] });
  for (const html of fs.readdirSync(EXT).filter((f) => f.endsWith('.html'))) {
    const files = [...read(path.join(EXT, html)).matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map((m) => path.join(EXT, m[1])).filter((f) => !f.includes(path.sep + 'vendor' + path.sep) && f !== content);
    if (files.length) contexts.set(files.at(-1), { env: 'page', files, extra: PAGE_EXTRA[html] ?? [] });
  }
  contexts.set(content, { env: 'content', files: [content] });
}
// Jede Datei, die zu einer Umgebung gehört (und dort mitgeprüft wird)
const member = new Set([...contexts.values()].flatMap((c) => c.files));

// Fügt die Skripte einer Umgebung zu einem zusammen und ordnet die Meldungen danach wieder
// ihrer Datei und Zeile zu.
const parts = new Map();
const processor = {
  meta: { name: 'umgebung' },
  preprocess(text, filename) {
    const ctx = contexts.get(filename);
    if (!ctx) return [];
    let line = 1;
    const list = ctx.files.map((f) => {
      const src = f === filename ? text : read(f);
      const part = { file: f, start: line, src: src.endsWith('\n') ? src : `${src}\n` };
      line += part.src.split('\n').length - 1;
      return part;
    });
    parts.set(filename, { env: ctx.env, list });
    return [{ text: list.map((p) => p.src).join(''), filename: 'umgebung.js' }];
  },
  postprocess(messages, filename) {
    const ctx = parts.get(filename);
    parts.delete(filename);
    if (!ctx) {
      if (member.has(filename)) return [];
      // Sonst bliebe die Datei ungeprüft
      return [{ ruleId: null, severity: 2, line: 1, column: 1, message: 'Weder background.js noch eine Seite lädt diese Datei. Ihre Umgebung gehört in eslint.config.js.' }];
    }
    const { env, list } = ctx;
    const allowed = (m, file) => m.ruleId === 'no-undef' && ALLOW[env]?.[path.basename(file)]?.some((n) => m.message.startsWith(`'${n}' `));
    return messages.flat().flatMap((m) => {
      const part = list.findLast((p) => p.start <= m.line);
      const shift = (n) => (n === undefined ? n : n - part.start + 1);
      if (allowed(m, part.file)) return [];
      const message = part.file === filename ? m.message : `${path.basename(part.file)}: ${m.message}`;
      return [{ ...m, line: shift(m.line), endLine: shift(m.endLine), message }];
    });
  },
  supportsAutofix: false,
};

const globals = (names) => Object.fromEntries(names.map((n) => [n, 'readonly']));
const rules = { 'no-undef': 'error' };
const options = (env, extra = []) => ({ languageOptions: { ecmaVersion: 'latest', sourceType: 'script', globals: globals([...ENV[env], ...extra]) }, rules });
const rel = (f) => path.relative(__dirname, f);

module.exports = [
  { files: ['extension/**/*.js'], ignores: ['extension/**/*.js/*', 'extension/vendor/**', 'extension/bubble/**'], processor },
  // Für den zusammengefügten Block und die letzte Datei selbst: Ist der Block gleich der Datei
  // (eine Umgebung aus nur einem Skript), prüft ESLint ihn mit deren Konfiguration
  ...[...contexts].map(([entry, { env, extra }]) => ({ files: [rel(entry), `${rel(entry)}/*`], ...options(env, extra) })),
  { files: ['kwin/**/*.js'], ...options('kwin') },
];
