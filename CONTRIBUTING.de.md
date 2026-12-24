# Mitmachen

[English](./CONTRIBUTING.md) · **Deutsch** · [Zurück zur README](./README.md)

## Testen

Diese Kopie enthält keine automatischen Tests. CI prüft die Syntax jedes Skripts, dass jeder benutzte Name definiert ist (ESLint), `install.sh` (ShellCheck) und dass sich das Store-Paket bauen lässt:

```bash
npx eslint@10.14.0 extension kwin
bun scripts/release.ts stage --out /tmp/megatabs-export && bun scripts/store-build.ts /tmp/megatabs-export /tmp/megatabs-store
```

Ändert sich etwas in `extension/`, die Version in [`manifest.json`](./extension/manifest.json) und [`metadata.json`](./kwin/metadata.json) erhöhen. Ein Push veröffentlicht nichts: [`tag.yml`](./.github/workflows/tag.yml) wird von Hand gestartet.

## Aufbau

- [`extension/`](./extension): die Erweiterung (Manifest V3)
  - [`background.js`](./extension/background.js): der Service Worker, nimmt Ereignisse und Nachrichten entgegen und lädt die übrige Hintergrundlogik:
    [`core.js`](./extension/core.js) (Grundlagen), [`switch.js`](./extension/switch.js) (Wechseln), [`backup.js`](./extension/backup.js) (Sicherung),
    [`restore.js`](./extension/restore.js) (Wiederherstellen aus der Sicherung), [`reconcile.js`](./extension/reconcile.js) (Abgleich nach Neustart),
    [`workspaces.js`](./extension/workspaces.js), [`export-import.js`](./extension/export-import.js), [`autobackup.js`](./extension/autobackup.js) (automatische Sicherung als Datei), [`unload.js`](./extension/unload.js) (Entladen),
    [`sound.js`](./extension/sound.js) (Ton), [`icons.js`](./extension/icons.js) (Symbole) und [`menus.js`](./extension/menus.js) (Kontextmenü)
  - [`popup.html`](./extension/popup.html) / [`popup.js`](./extension/popup.js): die Workspace-Liste
  - [`transfer.html`](./extension/transfer.html) / [`transfer.js`](./extension/transfer.js): Export und Import, [`exchange.js`](./extension/exchange.js): das Dateiformat und seine Prüfung
  - [`stash.html`](./extension/stash.html) / [`stash.js`](./extension/stash.js): die Seite, die ein Fenster als Ablage markiert
  - [`label.js`](./extension/label.js): das Zeichen im Symbol eines Workspace
- [`kwin/`](./kwin): KWin-Skript, das die Ablage-Fenster versteckt
- [`docs/`](./docs): die ausführliche Doku und die Bilder der README
- [`install.sh`](./install.sh): KWin-Skript einrichten und den Schlüssel eintragen, mit `--remove` einen Schlüssel austragen, mit `--update` aktualisieren, mit `--uninstall` wieder entfernen
