# Design notes: `src/preload/surface/`

Why the code here has the shape it has. Read it only when changing a decision below; [`README.md`](README.md) is the map.

**[`main-world-fetch.ts`](main-world-fetch.ts)'s `installFetchBuilder` is a fourth one-shot slot builder, on the stream builders' terms.**
It leaves `makeFetch` at `target[Symbol.for('orivon.fetch')]` (non-enumerable, configurable), and `installOrivon` reads that own value without a
getter, deletes it and calls it in the same synchronous preload turn, so no script gets a turn while the slot exists. `exposeOrivon()` runs the
three builders before `installOrivon`. A slot that is missing, is not a function or throws leaves the install standing and makes `orivon.fetch`
reject `denied` before it reaches the bridge, which is also what the child host and a Worker get: neither installs the builder. When a
non-configurable property already sits at the slot's key, `installFetchBuilder` throws and `exposeOrivon` falls back to its fail-closed surface.
The builder cannot import, so the stream it puts in a `Response` comes from `creditedReadable`, which `installOrivon` hands it from the stream builders.

**The `Response` is built in the main world, from plain data.** `contextBridge` copies a `Response` as a dead object with no body, and the body's
`MessagePort` must never leave the isolated world (T17), so `fetch.ts` answers the head as data and the read half of the port as closures, and
the builder makes the real `Response`, a real `ReadableStream` over those closures, and three own non-writable, non-configurable properties,
`url`, `redirected` and `checked`, which shadow the platform's `url` accessor. They are not on the prototype, so `clone()` loses them as the
contract says. The handle id that names the port stays in the isolated world: the page is given nothing of the transport.

**What a page passes is read from own data properties, and every object the builder makes is null-prototype or written with `defineProperty`.**
A getter on `Object.prototype` can then supply no option the page did not pass, and a setter there swallows no field the builder sets
(`tests/main-world-fetch.test.ts` plants both). An accessor in `init` is refused `invalid` rather than skipped, since skipping it would change what
the call means (a dropped `method` reads the whole body). The platform members the builder calls on the page's objects, `Response`'s `headers`
getter, `Headers.prototype.append`, `AbortSignal`'s `aborted` getter (which is also the brand check that tells a real signal from an impostor) and
`EventTarget`'s listener methods, are saved at install and reached through `Reflect.apply`.

**A signal aborts the read in two ways, and the line between them is the head.** Before it, the abort sends the isolated world's cancel for the
pending open (`control-call.ts`'s `net.cancel`) and the browser answers the call `closed`. After it, the abort cancels the body and errors the
page's stream with `closed`. An abort that falls between the browser's answer and the builder's next turn counts as before: the page has no head
yet, so the call rejects `closed` and the read is given up. A read whose body ended removes its listener, so a signal that outlives many reads
holds none.

**`fetch.ts` holds what its port sends until the page's stream has registered.** The port is started when `createSocketPort` assigns its listener,
which is before the answer crosses `contextBridge` and the main world builds the stream, so the first chunks and the end can arrive in between.
They are held and replayed in order, and the port is closed once the read has ended.

**The alternative to the stream-builders slot** is to keep the three builders inline and move `buildFile`, `buildWebContext` and
`buildDirectory` out of `installOrivon` instead, which frees about 65 lines. It is the plan only if `test/capabilities/e2e-stream-builders-slot.test.ts`
ever finds the slot readable.
