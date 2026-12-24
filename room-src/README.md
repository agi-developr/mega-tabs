# Source of the 3D room bundle

`extension/bubble/app.js` is built from the files in this folder, plus the packages pinned in `redesign/map3d/bun.lock`.
The first line of the bundle carries a stamp, `megatabs-bubble-src:<sha256>`: the hash of exactly these sources.

Rebuild it (needs [Bun](https://bun.sh) and Node), starting in this folder:

```sh
cd redesign/map3d && bun install --frozen-lockfile
cd ../clouds3d && ln -s ../map3d/node_modules node_modules
node ext/source-hash.js                                            # prints the hash of these sources
bun build-ext.ts                                                   # rewrites ../../../extension/bubble/ and extension/vendor/LICENSE-bubble-bundle
node ext/source-hash.js --check ../../../extension/bubble/app.js   # prints "room bundle is current"
```

The rebuilt bundle carries the same stamp as the shipped one.

`extension/picks/app.js` (the "pick your forms" page) is built from `redesign/clouds3d/ext/picks-entry.ts`, `src/formdraw.ts` and `ext/build-picks.ts`; its first line stamps their hash:

```sh
cd redesign/clouds3d && bun ext/build-picks.ts            # rewrites ../../../extension/picks/app.js
bun ext/build-picks.ts --check                            # prints "picks bundle is current"
```

Keep this folder where it is (three levels below the repository root): the build and the hash use those relative paths.
