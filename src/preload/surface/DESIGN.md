# Design notes: surface

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**`NO_BUDGET` is how the page says "the person or the wallet ends this", never "ignore the deadline".** A question (`use.request`, `pay.request`) and a page door's call
(`door.request`) always send it: each waits for a person, and then for an Account, for as long as they take, and a clock here
would only turn a slow answer into a refusal. [`control-call.ts`](control-call.ts)'s `raceTimeout` arms no timer for a budget that is not finite, because a timer given `Infinity`
fires at once.

**`use.call` sends no budget only for the functions its code lists as having no deadline.** The broker's `use.request` answer carries, per code, the names of its non-streaming
functions whose module gives no deadline (`CodeHandleSpec.noDeadline`); [`use.ts`](use.ts) keeps them per code and picks `NO_BUDGET` for those and `TIMEOUT_MS.useCall` for every
other function. The list is a convenience for the page's own wait, not a grant of time: the broker applies the module's deadline to a function that has one whatever the envelope
says, so a page that changed the list, or the budget, would only lose its own transport-level `timeout`. A stream, a long poll, a dial, a file and a grant keep the bound they have.
`tests/use.test.ts` keeps `useCall` above `USE_LIMITS.maxCallMs`, so the broker's own `timeout` always reaches the page first.

**`orivon.fetch` is built from the shared slot like the rest, and is the one member a surface may lack.** `installOrivon` makes it from
`makeFetch`; the child host does not install that builder, so its `orivon.fetch` rejects `unavailable` before it reaches the bridge. A Worker
never reaches this file: its client (`worker/orivon-client.ts` of `orivon-shim`) rejects `unavailable` itself and sends nothing, as
`orivon.pay` answers `unavailable` from a forked child. A page with no capability surface at all (`exposeFallback`) rejects `denied`.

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
would never see it collected, and the browser, which stops sending at the window, would hold the read's place until the page left. So `linkBody` ([`main-world-fetch-body.ts`](main-world-fetch-body.ts)) gives the isolated world two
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

**Inline code counts as the page's own, and no frame is dropped for being named after the document.** V8 names an inline `<script>` the parser read after the document's address
without its fragment, and an inline handler attribute after the address the document was opened at, fragment included (measured on Electron 44). On that engine a content script's own
inline `<script>` did not run in the main world, but it can set a handler attribute and click it, and the filter then sees a frame no different from the site's own inline
code. Dropping every frame so named would protect little: code still reaches the filter through a frame of a file the page loaded (a callback, a getter, a chunk array's `push`,
an `await`), through inline code of another document of the same origin (an iframe, a popup) and through an address the page moved to and back from with `history.replaceState`. It would
also break every caller that is inline alone: a single-file dApp, an `ethereum.on` listener written inline. So the filter stays one rule, a loaded script's address or an extension's, and
the route is an accepted risk (T52, `ADR-TBD-a-site-that-holds-a-code-grant-is-served-no-script-policy`).

**A UDP socket's writes and reads cross the bridge in batches.** Each crossing of `contextBridge` copies its arguments one
by one, and a message to the broker follows, so `gatherSends` packs what the page writes in one go and `unpackInto` takes
apart what comes. "In one go" is `onceQuiet`: 16 microtasks with nothing further, since a stream hands over a chunk every few,
and all of it within the turn, so nothing waits for a timer. `write` copies the bytes at once, so the page may use its
buffer again when it is answered, and an arriving datagram gets a buffer of its own, so the page may keep or transfer it.
The outbound window is counted here (`onSettled` gives room back) and enforced by the broker. A datagram the format cannot
say (a port, a TTL or a length out of range) goes alone, for the broker to refuse by its own rules.

**Refusals have no credit window.** `buildUdpSocket`'s outbound `refusals` stream has no such credit window -- a refusal
is reported the instant the broker makes it, and `droppedOutbound` counts every one regardless,
so a full `refusals` queue drops a new refusal rather than growing without bound (A87);
`droppedInbound`/`droppedOutbound` are getters, not values copied once, because they move for
the socket's whole life and `Object.freeze` prevents redefining them, not reading them live.

**A known remaining route: page code that itself evaluates a string an
extension supplies.** If a page exposes an eval gadget of its own -- a function that runs a
string an extension handed it, scheduled by a `setTimeout` the extension controls so the call
has no extension frame on its stack at the moment it runs -- that string executes as the page's
own code, correctly attributed, and `window.orivon` allows it. This is not a gap in the filter:
the code really is running as the page by the time it calls `window.orivon`, the same as any
other case where an extension changes what a page's own script does (ADR-0045's Consequences).
It is stated here because the sourceURL rule above closes a nearby, easily-confused route
(extension code claiming to BE the page) and this one is easy to mistake for the same thing.

**A function sent to the main world is strict there.** `executeInMainWorld` sends a function's text
alone, and a sloppy function can be reached by code it calls (`.caller`, a stack's `CallSite`), which
would hand page or extension code what the caller check wraps. So each installer says `'strict in the
page'` first in its body, which `scripts/build/bundles/strict-in-page-plugin.ts` turns into a
`'use strict'` the built text carries. A new installer says it too, and joins `SURFACE_BUILDERS` or the list in
`tests/main-world-socket.test.ts`.
