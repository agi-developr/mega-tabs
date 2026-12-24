# Contributing

**English** · [Deutsch](./CONTRIBUTING.de.md) · [Back to the README](./README.md)

## Testing

This copy ships without the automated tests. CI checks the syntax of every script, that every name used is defined (ESLint), `install.sh` (ShellCheck), and that the store package builds:

```bash
npx eslint@10.14.0 extension kwin
bun scripts/release.ts stage --out /tmp/megatabs-export && bun scripts/store-build.ts /tmp/megatabs-export /tmp/megatabs-store
```

If anything in `extension/` changes, raise the version in [`manifest.json`](./extension/manifest.json) and [`metadata.json`](./kwin/metadata.json). Nothing is released by a push: [`tag.yml`](./.github/workflows/tag.yml) is started by hand.

## Structure

- [`extension/`](./extension): the extension (Manifest V3)
  - [`background.js`](./extension/background.js): the service worker, receives events and messages and loads the rest of the background logic:
    [`core.js`](./extension/core.js) (basics), [`switch.js`](./extension/switch.js) (switching), [`backup.js`](./extension/backup.js) (backup),
    [`restore.js`](./extension/restore.js) (restoring from the backup), [`reconcile.js`](./extension/reconcile.js) (reconciliation after a restart),
    [`workspaces.js`](./extension/workspaces.js), [`export-import.js`](./extension/export-import.js), [`autobackup.js`](./extension/autobackup.js) (automatic backup to a file), [`unload.js`](./extension/unload.js) (unloading),
    [`sound.js`](./extension/sound.js) (sound), [`icons.js`](./extension/icons.js) (icons) and [`menus.js`](./extension/menus.js) (context menu)
  - [`popup.html`](./extension/popup.html) / [`popup.js`](./extension/popup.js): the workspace list
  - [`transfer.html`](./extension/transfer.html) / [`transfer.js`](./extension/transfer.js): export and import, [`exchange.js`](./extension/exchange.js): the file format and its validation
  - [`stash.html`](./extension/stash.html) / [`stash.js`](./extension/stash.js): the page that marks a window as a stash
  - [`label.js`](./extension/label.js): the character shown in a workspace's icon
- [`kwin/`](./kwin): KWin script that hides the stash windows
- [`docs/`](./docs): the detailed documentation and the pictures in the README
- [`install.sh`](./install.sh): set up the KWin script and write the key, remove a key with `--remove`, update with `--update`, remove it again with `--uninstall`
