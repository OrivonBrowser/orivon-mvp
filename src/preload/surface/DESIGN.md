# Design notes: surface

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**`NO_BUDGET` is how the page says "the person or the wallet ends this", never "ignore the deadline".** A question (`use.request`, `pay.request`) and a wallet shim's request
(`compat.ethereum`, `compat.bitcoin`, `compat.nostr`, `compat.webln`) always send it: each waits for a person, and then for an Account, for as long as they take, and a clock here
would only turn a slow answer into a refusal. [`control-call.ts`](control-call.ts)'s `raceTimeout` arms no timer for a budget that is not finite, because a timer given `Infinity`
fires at once.

**`use.call` sends no budget only for the functions its code lists as having no deadline.** The broker's `use.request` answer carries, per code, the names of its non-streaming
functions whose module gives no deadline (`CodeHandleSpec.noDeadline`); [`use.ts`](use.ts) keeps them per code and picks `NO_BUDGET` for those and `TIMEOUT_MS.useCall` for every
other function. The list is a convenience for the page's own wait, not a grant of time: the broker applies the module's deadline to a function that has one whatever the envelope
says, so a page that changed the list, or the budget, would only lose its own transport-level `timeout`. A stream, a long poll, a dial, a file and a grant keep the bound they have.
`tests/use.test.ts` keeps `useCall` above `USE_LIMITS.maxCallMs`, so the broker's own `timeout` always reaches the page first.

**[`main-world-fetch.ts`](main-world-fetch.ts)'s `installFetchBuilder` is a fourth one-shot slot builder, on the stream builders' terms.**
It leaves `makeFetch` at `target[Symbol.for('orivon.fetch')]` (non-enumerable, configurable), and `installOrivon` reads that own value without a
getter, deletes it and calls it in the same synchronous preload turn, so no script gets a turn while the slot exists. `exposeOrivon()` runs the
three builders before `installOrivon`. A slot that is missing, is not a function or throws leaves the install standing and makes `orivon.fetch`
reject `unavailable` before it reaches the bridge, which is also what the child host gets, since it installs no builder. A Worker never reaches this file: its client
(`../../shim/worker/orivon-client.ts`) rejects `unavailable` itself and sends nothing, as `orivon.pay` answers `unavailable` from a forked child. A page with no capability
surface at all (`exposeFallback`) rejects `denied`. When a
non-configurable property already sits at the slot's key, `installFetchBuilder` throws and `exposeOrivon` falls back to its fail-closed surface.
The builder cannot import, so the stream it puts in a `Response` comes from `creditedReadable`, which `installOrivon` hands it from the stream builders.

**The `Response` is built in the main world, from plain data.** `contextBridge` copies a `Response` as a dead object with no body, and the body's
`MessagePort` must never leave the isolated world (T17), so `fetch.ts` answers the head as data and the read half of the port as closures, and
the builder makes the real `Response`, a real `ReadableStream` over those closures, and three own non-writable, non-configurable properties,
`url`, `redirected` and `checked`, which shadow the platform's `url` accessor. They are not on the prototype, so `clone()` loses them as the
contract says. The handle id that names the port stays in the isolated world: the page is given nothing of the transport.

**What a page passes is read from own data properties, and every object the builder makes at call time is null-prototype or written with `defineProperty`.**
A getter on `Object.prototype` can then supply no option the page did not pass, and a setter there swallows no field the builder sets
(`tests/main-world-fetch.test.ts` plants both). That covers the stream hooks (`creditedReadable` reads `onError`, `onCancel` and `onSettled` off the object it is given),
the options of each error it makes (`toOrivonError` reads `platformCode`), the payload sent to the browser and the pieces of the body's link, and every loop over a
list is indexed, so a replaced `Array.prototype[Symbol.iterator]` is never run. An accessor in `init` is refused `invalid` rather than skipped, since skipping it would change what
the call means (a dropped `method` reads the whole body). The platform members the builder calls on the page's objects, `Response`'s `headers`
getter, `Headers.prototype.append`, `AbortSignal`'s `aborted` getter (which is also the brand check that tells a real signal from an impostor) and
`EventTarget`'s listener methods, are saved at install and reached through `Reflect.apply`.

**A body the page dropped unread is collected, and the read is given up, because the isolated world reaches its stream weakly once the window is full.**
The isolated world keeps the two callbacks `fetch.ts` hands it (data and end) for as long as the body's port is open, and through them the whole stream: a registry watching the stream
would never see it collected, and the browser, which stops sending at the window, would hold the read's place until the page left. So `linkBody` gives the isolated world two
forwarders that reach the stream through a `cell`: strongly while the bytes sent and not yet credited back are fewer than the window (a page reading, or about to read, and a pending
read that nothing else keeps alive), through a `WeakRef` alone once they reach it. A `FinalizationRegistry` entry on the object the stream's own pull and cancel keep alive then runs
`giveUp`, which cancels the read and takes the abort listener off the page's signal. The listener reaches the stream through the same cell. The strong half cannot be dropped: a
slowly read body that nothing else holds would be collected under the page's pending `read()`. The registry's held value is made apart from the stream and from `link`, because it is
held for the life of the page and a closure shares its context with every other closure of its function. `tests/main-world-fetch-gc.test.ts` holds both halves.
The routed `fetch` (`../routed/core.ts`) needs no weak half: it reads its socket only inside a pull, so between pulls nothing outside the page reaches its stream.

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

**A frame named after the document alone is never page code, because a content script can run code that V8 names that way.** An inline `<script>` the parser read is named
after the document's address without its fragment, and an inline handler attribute after the address the document was opened at, fragment included (measured on Electron 44).
A content script cannot run an inline `<script>` of its own in the main world (its isolated world's policy stops it, and so it does for a `blob:` or `data:` script), but it can set
a handler attribute and click it, and the handler runs as the document's own code. The filter drops the name of any frame that is the document's, at the address it was opened at
and at the one it has now (`history.pushState` moves it), before it looks for a script the page loaded, so a call whose stack holds only such frames is refused and one that also
passes through a loaded file is not. A page that calls `orivon` from an inline script alone is refused too, and starts from a file it serves instead. A document that is itself a local
file keeps its own inline scripts: the filter counts nothing else there. The routes that stay open are the ones that carry a file's address: a `<script src>` from a host the page's
policy allows (T52). Frames with no name at all (a string timer, an inline script a script inserted) stay as they were: they hold no page frame, so a call made only from them is refused.
