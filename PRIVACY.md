# Privacy Policy: Mega Tabs

Effective: see the date of the last commit that changed this file. Publisher: the maintainers of this repository. Contact: open an issue in this repository.

## In short

- No data leaves your device. Mega Tabs makes no network requests of its own.
- No account, no cloud, no analytics, no ads, no tracking, no sale or sharing of data.
- Everything it keeps is on your computer, and you can delete it.

## What Mega Tabs stores, and where

| Data | Why | Where it lives |
| --- | --- | --- |
| Names of your spaces and mega tabs, their order, and settings | To show and switch them | Chrome's extension storage on your device |
| The tabs in each mega tab: web address, title, pinned state, tab group name and colour | To park tabs when you switch away and bring them back, and to rebuild after a browser restart | Chrome's extension storage on your device |
| Notes (`.md`) and canvases (`.canvas`) | The Board feature | Plain files in the folder you choose, on your disk |
| A copy of the last text of each note the notes page has listed (`.md` notes up to 512 KB) | So a note that another app, such as an AI app, changed or deleted can be put back | The browser's own database for the extension, on your device. When another app changes or deletes a note, its earlier words are kept for 30 days and cleared the next time the notes page looks after that. Removing the extension erases these copies |
| Optional automatic backup of your workspaces | So a crash or reinstall does not lose them | Up to 10 backup files, the oldest replaced first, in a helium-workspaces folder in your Downloads, only if you turn the backup on |
| The last 3 saved states of your workspaces and their tab lists | So a wrong restore after a restart can be undone | Chrome's extension storage on your device |
| Web address and title of each open tab | So a tab you close can be listed in Recently closed | Chrome's session storage for the extension, on your device; cleared when the browser quits |
| Recently closed tabs: web address and title of the last 25 tabs closed in each space | So one click reopens a tab you closed | Chrome's extension storage on your device |
| An unsaved note draft | So a reload, a closed tab or a browser restart does not lose what you were typing | The browser tab's session storage, with a copy in Chrome's extension storage on your device; both are removed when the note is saved |
| A random key, and the folder you chose (a browser handle to it, not its contents) | The key marks the windows it parks; the folder is remembered so you pick it once | Chrome's extension storage and the browser's own database, on your device |
| Time of the last visit to each mega tab, when you turn on "unload idle mega tabs" (off by default) | To free memory: a mega tab you have not opened for the minutes you set is unloaded by the browser (tabs.discard); its tabs stay listed and reload when you open it | Chrome's session storage for the extension, on your device |
| Two yes/no flags: the welcome and the "your other tabs are kept" hints have been seen | So each hint shows once and not again | Chrome's extension storage on your device |

Mega Tabs reads the address and title of your open tabs because it cannot park and restore tabs without them. It does not read page content, passwords, form data or cookies.

## Limited use

The use of information received from Google APIs will adhere to the Chrome Web Store User Data Policy, including the Limited Use requirements. See https://developer.chrome.com/docs/webstore/program-policies/limited-use. In plain words: what Mega Tabs reads is used only to show, park and restore your tabs and notes for you. It is not sold, not sent to anyone, not used for ads or credit checks, and no person reads it.

## What leaves your device

Mega Tabs sends nothing. These are the cases to know:

- A link in a note opens a web page in a browser tab when you click it. That is your browser visiting that page, not Mega Tabs sending data.
- "Open" hands a file path to your computer to open in its default app, through the optional helper. Without the helper the button is not shown.
- "Connect your AI" gives you words to copy. You open your own AI app in the folder you chose. That app can read, change and delete what is in that folder, and may send it to its maker, under its own terms. Mega Tabs does not contact the app.
- Images that point to the web inside a note are not loaded, so a note cannot make your browser call out.

## The 3D room and the edge switcher

The room is a page inside the extension that draws your notes and cards in 3D. Its files (one JSON file per room) are kept in your browser's extension storage, or on your disk when the optional file helper is installed; the room makes no network requests and loads no code from the internet. The edge switcher is off until you turn it on; then Chrome asks for access to all websites, and the extension draws a slim bar on pages and passes your clicks to Mega Tabs. If you pick the larger size, the bar opens the Mega Tabs panel over the page. It reads and stores no page content.

## The optional file helper

Some setups use a small helper program that Chrome starts to read and write your note and canvas files. It talks to the extension only through Chrome, accepts only this extension's ID, and contains no network code. With it:

- It lists, reads, writes, renames, searches and watches the `.md` and `.canvas` files in the `Spaces` folder in your home folder. What you delete there moves to a `.trash` folder inside it.
- It reads pictures and 3D models that sit beside your notes, and saves the cover picture you choose for a space.
- When you close a tab that is a card in a mega tab, it writes the date and the web address into a `CLOSED.md` file in that space.
- It keeps your 3D rooms, files you drop into a room, and the forms you picked in an app-data folder named `Megatabs`, outside your notes folder.
- "Open" hands a file to the default app for it. For that, the helper looks up which browser started it.
- If a space is a link to a project folder, it can read that project's file dates and the titles of its commits, to say how the project is going.

It refuses paths that leave these folders, except a link you made yourself to a folder it allows. If you do not install it, nothing changes about what is said above.

## Third-party code

Mega Tabs bundles these libraries inside the package: marked, DOMPurify, OverType, KaTeX, Mermaid, React Flow with React, and the 3D canvas libraries (three.js with 3d-force-graph). They run locally and make no requests. The extension loads and runs no code from the internet.

## Your choices

- Delete a space or mega tab inside the extension.
- Delete your notes and canvases: they are ordinary files in your folder. The copies described above are kept as the table says; removing the extension erases them.
- Remove the extension: Chrome deletes its stored workspaces, tab lists and note copies. Files in your notes folder and any backup file in Downloads stay until you delete them. If you installed the helper, its `Megatabs` app-data folder stays too.

## Children

Mega Tabs collects no personal information from anyone, including children.

## Changes

If this policy changes, the new text goes at this URL with a new effective date, and the release notes say so.

## Source

The code is published under GPL-3.0 or later in this repository, so every statement above can be checked.
