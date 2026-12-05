#!/usr/bin/env bun
// host/make-host.ts (MT-Narrow5 row 11; decide/MAKE-EXTENSION-OPTIONS-1916.md way C, "The first slice"; ISA C96): the Make helper, a
// second native-messaging host (com.megatabs.make) that runs Make in Bun for the extension's rooms. The extension's service worker holds
// its port (extension/make.js) while an ask is open; the room page reaches it through its own door (mtdoor: /ask, /asks, /ask-drop,
// /made). One process imports aidoor/make.ts and aidoor/makerloop.ts as they are, so the rules have one code path with the prototype.
// FIRST SLICE ONLY (manager's row 11 limits): free rungs only, the paid rung is not wired (every yes is refused, no key is read); only the
// test copy installs this host (scripts/test-copy.js --make), with TEST_ONLY=1 (rooms under Test/ only) and MAKE_STUB_ONLY=1 (every
// outbound call goes to the stub libraries on 127.0.0.1:MAKE_STUB_PORT or is refused before it leaves). The Board helper is untouched.
//   launcher: bun host/make-host.ts --rooms <rooms folder> --origin chrome-extension://<id>/   (+ the origin Chrome passes)
// Messages: 4-byte little-endian length + JSON, both ways (Chrome native messaging). Replies carry the request's id; an ask comes back as
// { ask }, the page's read as { page } (connected, count, cap, asks: make.ts pageAsks), an error as { error, message }.
import { createRequire } from "node:module";
import { join, resolve, relative, sep } from "node:path";
import { existsSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
const require = createRequire(import.meta.url);
const { allowedOrigin, startedBy } = require("./origin.js");

const argv = process.argv, arg = (k: string) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : undefined);
const fail0 = (why: string) => { process.stderr.write(`make-host: ${why}\n`); process.exit(2); };
if (!startedBy(argv, allowedOrigin(argv))) fail0("refused: not started by the allowed extension origin");
const ROOMS = arg("--rooms") ? resolve(arg("--rooms")!) : fail0("--rooms <folder> is required (the extension's rooms folder)")!;
// the rules read MT_ROOMS when their modules load: set before the first import of aidoor/*
process.env.MT_ROOMS = ROOMS;
// Island 3: MAKE_PAID=runware wires the paid rung (objects/runware.ts: a price shown before each picture, a $5-a-day cap, the key read only there).
// Without it the first slice stays as it was: no price line ever, an ask that finds nothing free ends with one plain line (make.ts NO_PAID).
const PAID = process.env.MAKE_PAID === "runware";
if (PAID) process.env.MAKE_AI = "runware"; else process.env.MAKE_NO_PAID = "1";
if (process.env.TEST_ONLY !== "1") fail0("refused: the first slice runs only with TEST_ONLY=1 (the test copy)");
const STUB = /^\d{4,5}$/.test(process.env.MAKE_STUB_PORT ?? "") ? process.env.MAKE_STUB_PORT! : null;
// MAKE_LIVE=1 puts the free libraries on (Openverse, Commons, Poly Haven: make.ts ALLOW_HOSTS, https only); otherwise stub libraries only
const LIVE = process.env.MAKE_LIVE === "1";
if (!LIVE && (process.env.MAKE_STUB_ONLY !== "1" || !STUB)) fail0("refused: this helper runs only against stub libraries (MAKE_STUB_ONLY=1 and MAKE_STUB_PORT), or live with MAKE_LIVE=1");
// stub-only: nothing leaves for a real host, whatever the rules would allow; the refusal is logged beside the call's room by make.ts as a failed call
const realFetch = globalThis.fetch;
globalThis.fetch = (async (u: any, init?: any) => {
  const url = String(u?.url ?? u); let ok = false;
  try { const x = new URL(url); ok = (!!STUB && x.protocol === "http:" && x.hostname === "127.0.0.1" && x.port === STUB)
    || (x.protocol === "https:" && ((LIVE && ALLOW_HOSTS.some((r) => r.test(x.hostname))) || (PAID && x.hostname === "api.runware.ai"))); } catch {}
  if (!ok) throw new TypeError("refused: the Make helper reaches only its libraries" + (PAID ? " and the AI picture service" : ""));
  return realFetch(u, init);
}) as typeof fetch;

const { addAsk, pageAsks, dropAsk, yesAsk, beat, ALLOW_HOSTS } = await import("../proto/redesign/clouds3d/aidoor/make");
const { testOnlyRoom } = await import("../proto/redesign/clouds3d/aidoor/room");
const { makerLoop } = await import("../proto/redesign/clouds3d/aidoor/makerloop");

const WHO = `maker#${process.pid}`, CHUNK = 512 * 1024, FILE_CAP = 20 * 1024 * 1024;
const served = new Set<string>();   // rooms this helper answers: named by an ask or a read of asks, or holding open asks at start
const keyOf = (m: any) => { const space = String(m.space ?? ""), folder = m.folder ? String(m.folder) : "";
  if (!space || /[\\/]|^\.\.?$/.test(space) || (folder && /[\\/]|^\.\.?$/.test(folder))) throw Object.assign(new Error("bad room"), { code: "bad-room" });
  return testOnlyRoom(folder ? `${space}/${folder}/Bubble` : `${space}/Bubble`); };

// ---- native messaging framing
const send = (o: object) => { const b = Buffer.from(JSON.stringify(o)), h = Buffer.alloc(4); h.writeUInt32LE(b.length, 0); process.stdout.write(Buffer.concat([h, b])); };
async function handle(m: any) {
  const id = m?.id;
  try {
    switch (m?.type) {
      case "ping": return send({ id, ok: true, ops: ["ask", "asks", "drop", "made", ...(PAID ? ["yes"] : [])], paid: PAID });
      // the helper beats for the room before it answers, so the page's first read already finds a maker connected (never a "no maker" flash)
      case "ask": { const k = keyOf(m); served.add(k); await beat(WHO, [...served]); return send({ id, ask: await addAsk(k, String(m.words ?? "")) }); }
      case "asks": { const k = keyOf(m); const p: any = await pageAsks(k, PAID); /* the price token goes to his page only (the extension's room page), as the door does for an allowed Origin */ if (p.asks?.some((a: any) => ["asked", "working", "price", "full"].includes(a.status))) served.add(k); return send({ id, page: p }); }
      case "drop": { const k = keyOf(m); return send({ id, ask: await dropAsk(k, String(m.ask ?? "")) }); }
      case "yes": { if (!PAID) return send({ id, error: "paid-off", message: "AI pictures are switched off here · nothing was charged" });
        return send({ id, ask: await yesAsk(keyOf(m), String(m.ask ?? ""), typeof m.token === "string" ? m.token : undefined) }); }
      case "made": {   // a made file's bytes for the page (src aidoor/rooms/<room>.room.files/<name>), in chunks under Chrome's 1 MB message cap
        const k = keyOf(m), name = String(m.name ?? ""), dir = join(ROOMS, ...k.split("/")) + ".room.files", f = resolve(dir, name);
        // a path inside the room's files folder (a found model keeps its parts in a folder of its own); no dot segment, never out of the folder
        if (!name || name.startsWith("/") || name.split("/").some((p) => !p || p.startsWith(".")) || relative(dir, f).split(sep)[0] === "..") throw Object.assign(new Error("bad name"), { code: "bad-name" });
        const s = await stat(f).catch(() => null); if (!s?.isFile() || s.size > FILE_CAP) throw Object.assign(new Error("no such made file"), { code: "missing" });
        const off = Math.max(0, Number(m.offset) || 0), b = new Uint8Array(await Bun.file(f).slice(off, off + CHUNK).arrayBuffer());
        return send({ id, data: Buffer.from(b).toString("base64"), length: b.byteLength, size: s.size, done: off + b.byteLength >= s.size });
      }
      default: return send({ id, error: "bad-op", message: "unknown op" });
    }
  } catch (e: any) { return send({ id, error: e?.code === undefined || typeof e.code === "number" ? "refused" : String(e.code), message: String(e?.message ?? e).slice(0, 300) }); }
}
async function readLoop() {
  let buf = Buffer.alloc(0);
  for await (const chunk of Bun.stdin.stream()) {
    buf = Buffer.concat([buf, Buffer.from(chunk)]);
    while (buf.length >= 4) { const n = buf.readUInt32LE(0); if (buf.length < 4 + n) break; const body = buf.subarray(4, 4 + n); buf = buf.subarray(4 + n);
      let m: any = null; try { m = JSON.parse(body.toString("utf8")); } catch { send({ error: "bad-json" }); continue; } void handle(m); }
  }
  process.exit(0);   // Chrome closed the port: the helper ends (an open ask is taken back by whoever next reads it, make.ts expireAsks)
}

// ---- at start: rooms under Test/ that hold open asks (a helper killed mid-ask gives them back on the next connect)
async function openRoomsAtStart() {
  const walk = async (d: string): Promise<string[]> => { const out: string[] = []; for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
    const p = join(d, e.name); if (e.isDirectory()) { if (!e.name.endsWith(".room.files") && !e.name.endsWith(".room.history")) out.push(...(await walk(p))); } else if (e.name.endsWith(".room.asks.json")) out.push(p); } return out; };
  if (!existsSync(join(ROOMS, "Test"))) return;
  for (const f of await walk(join(ROOMS, "Test"))) { const k = relative(ROOMS, f).split(sep).join("/").replace(/\.room\.asks\.json$/, "");
    try { const asks = JSON.parse(await Bun.file(f).text()).asks ?? []; if (asks.some((a: any) => ["asked", "working", "price", "full"].includes(a.status))) served.add(testOnlyRoom(k)); } catch {} }
}
await openRoomsAtStart();
const loop = makerLoop(WHO, () => [...served], { done: () => {}, fail: (line) => process.stderr.write(`make-host: ${line}\n`) });
setInterval(() => { if (served.size) beat(WHO, [...served]).catch(() => {}); }, 3000);
void readLoop();
for (;;) { try { await loop.serve(); } catch (e) { process.stderr.write(`make-host: ${String((e as Error)?.message ?? e).slice(0, 200)}\n`); } await Bun.sleep(700); }
