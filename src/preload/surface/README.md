# `src/preload/surface/`: `window.orivon`'s page surface

**What lives here.** `orivon.*` for every ordinary tab: `orivon.ts`
(`exposeOrivon()`, shared by `../app.ts` and `../newtab.ts`'s fallback), `control-call.ts` (the call and timeout machinery: `call` on `CONTROL_CHANNEL`, `callOn` on any channel, which the host of an integration uses for its own), `net.ts`, `fetch.ts` (`orivon.fetch`'s head and the read half of its body's port), `socket-bridge-result.ts` (a socket's descriptor and port as the main world's closures, shared with an integration host),
`web.ts`, `use.ts` and `pay.ts` (bridge closures), and `main-world-socket.ts`, the one function serialised into the
main world, with its types in `main-world-bridges.ts`. `main-world-streams.ts` is the second function
serialised into the main world: it builds the socket, server and datagram streams `main-world-socket.ts` hands the page, the `IdentityHandle` of `id.requestIdentity`, and `creditedReadable`, the read stream a socket and a fetch body share.
`main-world-code-stream.ts` is the fourth: it builds the `CodeStream` a handle gives for a function that streams its result, over the closures `use.ts`'s `useStreamBridge` bridged.
`main-world-fetch.ts` is the fifth: it builds the page's `Response` over `fetch.ts`'s closures ([`DESIGN.md`](DESIGN.md)).
`webauthn-probe.ts` is the third: a dev-only shim, compiled out of an ordinary build, that answers the page's `navigator.credentials` WebAuthn calls from a software authenticator in main (`../../main/dev/webauthn-probe-authenticator.ts`).

**What it depends on.** `electron` (via `require`), [`../../contracts/`](../../contracts/) for
types, [`../../main/channels.ts`](../../main/channels.ts) (the parent README's one exception),
[`../orivon-error.ts`](../orivon-error.ts) and [`../ports/`](../ports/).

**What it must never import.** [`../../broker/`](../../broker/), as the parent README says.
Nothing under [`../routed/`](../routed/): its installers are serialised alone and share nothing
with this folder's.

## Design notes

**Why `orivon.ts` is split three ways.** A new `net.*` method grows `net.ts`, not the file every
other capability lives in. `control-call.ts` is a leaf both import, which is how `net.ts` shares
`call()` without a cycle back through `orivon.ts`.

**A budget in `TIMEOUT_MS` whose step has a deadline in the broker sits above that deadline**, so the broker's specific
answer reaches the page and this transport-level `timeout` never replaces it: `net`, `fetch`, `webEvaluate`, `trust` (60 s, over a
`.eth` name the verifier takes up to 25 s to prove and then two provider files at 10 s each, 45 s in all) and `useCall`
(65 s, over `USE_LIMITS.maxCallMs`, the latest deadline the broker sets for a handle call). `grant` waits on a
person, has no deadline below it and is itself the bound. A call that waits for a person or a wallet (`useAsk`, `payAsk`, `compat`,
`useCall` of a function with no deadline) sends `NO_BUDGET`, no clock here (`DESIGN.md`).

**`orivon.pay` reads the click in this world and again in the browser.** `pay.ts` refuses a call when `navigator.userActivation` of the isolated world
is not active, so a call with no click never reaches the browser; the page owns the main world's `Navigator.prototype` and can make that read
true there, which is why this check is not the authority: main spends its own record of the input it saw (`src/main/payments/pay-request.ts`).
`pay.request` answers with the payment's id, and `pay.ts` then follows `pay.status` with long polls whose budget (`payStatus`, 30 s) sits above the
shell's wait (25 s), so a quiet poll comes back as the status it started from and is asked again. The handle the page receives is built in the main
world from the request it copied (own data properties only, each read once, so no getter or toString runs; a Proxy's descriptor trap may run, and what it returns is what is copied) and reads the receipt field by field.

**Why the streams are built in the main world.** `contextBridge` copies a stream built in the
isolated world as a dead, frozen object, so `main-world-socket.ts`'s `installOrivon` runs in the
page and builds real streams over proxied closures
([ADR-0014](../../../docs/decisions/ADR-0014-main-world-streams-via-experimental-api.md)). It
locks `window.orivon`, the one page global that stays locked
([ADR-0021](../../../docs/decisions/ADR-0021-page-globals-carry-the-platform-descriptor.md)).

**The stream builders reach `installOrivon` through a one-shot slot.** `installOrivon` is serialised whole and cannot
import, and it holds no line budget for the three stream builders (`buildSocket`, `buildServer`, `buildUdpSocket`).
`exposeOrivon()` therefore makes two `contextBridge.executeInMainWorld` calls in one synchronous preload turn:
`installStreamBuilders` first, which leaves `makeStreamBuilders` at `target[Symbol.for('orivon.stream-builders')]`
(non-enumerable, configurable), and `installOrivon` immediately after, which reads that property's own value without a
getter, deletes it, and calls it with its `toOrivonError`, `callRevived` and `pageClosed` and the window limits. No page
or extension script gets a turn between the two calls, which `test/capabilities/e2e-stream-builders-slot.test.ts`
measures with a MAIN-world `document_start` extension script on a sandboxed launch. A slot that is missing, is not a
function or throws leaves the install standing and makes `net.connect`, `connectSecure`, `udpBind` and `listen` reject
`denied` before they reach the bridge. When a non-configurable property already sits at the slot's key,
`installStreamBuilders` throws and `exposeOrivon` falls back to its fail-closed surface. `../child-host.ts` calls `installStreamBuilders` on its own isolated target first.

**A `CodeStream` is built in the main world, over bridged closures, and the page's `for await` is the proof.** `contextBridge` drops
symbol-keyed properties and prototypes, so an object the isolated world builds with `Symbol.asyncIterator` reaches the page with no way to be
iterated. `use.ts`'s `useStreamBridge` therefore bridges only a `{ next, cancel }` pair (the request that opens the stream starts at once; each
`next` is one `use.next` read, so nothing is read ahead of the loop), and [`main-world-code-stream.ts`](main-world-code-stream.ts)'s `makeCodeStream`,
run in the page, makes the frozen, null-prototype object with `result`, `cancel` and `Symbol.asyncIterator` over them. The builder reaches
`installOrivon` through a second one-shot slot, `Symbol.for('orivon.code-stream')`, on the same terms as the stream builders' (left by
`installCodeStreamBuilder`, read once by `installOrivon`, deleted in the same synchronous preload turn; `../child-host.ts` and the host document of
an integration, `../integration-host-world.ts`, do the same on their own targets). Without the slot a function that streams throws `denied` at the
call, as a socket does without its builders. `test/integrations/e2e-use-stream.test.ts` iterates a real one with `for await` in a real page, which a
unit test cannot: the unit tests see the object before `contextBridge` has copied it. Reads are taken one at a time in the order made, as an async
iterator's are; leaving the loop is `cancel()`; `result` carries a no-op handler so a page that only iterates raises no unhandled rejection, and a page
that reads it still sees the failure. `result` settles from the reads the page makes, so a page that awaits `result` and never reads the items leaves it
pending: the browser ends the stream at its longest time, and a read after that is `closed`.

**What is wired.** The broker side is
`../../broker/transport/ipc.ts`'s `handleControlRequest`; `fs.readFileSync`, and the page's synchronous
path-based `fs` twin (`Symbol.for('orivon.synchronous')`, no `open`), go over
`SYNC_CONTROL_CHANNEL`
([ADR-0016](../../../docs/decisions/ADR-0016-synchronous-file-reads-are-permitted.md)). `id.requestIdentity` is built in the
main world over `use.request` and `use.call`, below.

**`orivon.use` builds its handles in the main world, from an answer it does not trust.** `use.ts` carries two round
trips: `use.request`, which answers one `{ code, functions }` entry or null per code asked, and `use.call`, which sends a
code, a function name and arguments and nothing that names an origin or a deadline. `installOrivon` turns the answer into
handles: each is frozen, has a null prototype, holds `code` and one guarded async function per name, and is null when
no name survives. Every name is checked again there against the rule the broker applies to a standard's functions
(`src/standards/type-spec.ts`: a lower-case start, letters and digits, at most 64 characters, and none of the reserved
names that reach a prototype or make a handle thenable); `tests/main-world-socket-use.test.ts` compares the copy
installed here with that rule and list. An entry that names another code than the one asked, or that is not a plain
object with its own data fields, is null. The answer is read through own data descriptors with the intrinsics saved at install, never
through a getter or the prototype chain, and a page's list of codes or groups is copied into a fresh list of strings
(at most 64) before it crosses the bridge. A function is guarded like every other member, so a script an extension runs from its own
files (a main-world content script, `chrome.scripting`, a web-accessible script) is refused at `use()` and at a handle's
functions. The filter cannot tell inline code an extension runs in the page's world from the page's own, so it counts it as the page's:
only an app's own page policy stops inline script, and on any other site an extension with access to the page can use what the page holds
by that route (T52, `DESIGN.md`). A page-side call that is abandoned sends `use.cancel` for its pending
request (`control-call.ts` picks the cancel by the method's namespace); the contract gives a handle function no
signal, so nothing abandons one from the page. The broker refuses a `use.call` or `use.stream` under an id the frame still has open
(`../../broker/transport/README.md`), and this side never sends one: every id comes from one counter in `control-call.ts`, and an id a stream
reserves with `reserveRequestId` is spent by the one request that names it, a second naming it failing `invalid` before anything is sent.

**`orivon.id.requestIdentity` is `orivon.use('NOSTR_0_1')` with a handle of its own.** `main-world-socket.ts` asks and reads the answer; the handle is built by `main-world-streams.ts` from the helpers it is passed (the caller guard, the safe reads, the saved `Object.freeze` and `Array.isArray`, and the one call of the code), so it reads no global the page can replace. The kind `'nostr'` is the only one; any other
resolves null before anything is asked. It makes one `use.request` for `public-key` and `sign` of `NOSTR_0_1`, so the rows it
creates are the rows `window.nostr` and `orivon.use` read, and builds an `IdentityHandle` over `use.call`: `publicKey()` is
`getPublicKey`, `signEvent` sends NIP-01's `created_at`, `kind`, `tags` and `content` and no other field (an event naming a key is
`invalid` before the call), and `nip44` is not a member. The broker's `denied` is uniform, so a refused call leaves the handle open;
only a call that was denied because the grant is gone ends it, and it tells a Reject from a withdrawn grant by asking
`getPublicKey` once more, which draws no sheet and no question. A handle whose grant is gone rejects every call and `closed` with
`revoked`; `close()` resolves `closed` and later calls reject `closed`. `exposeFallback` answers the same member with a denied
rejection, so a page that was not given the surface gets the error the rest of `window.orivon` gives.

**`orivon.site` is `orivon.app`.** `installOrivon` builds the frozen `app` object once and puts it on `api` under both
names, so identity holds in a page and in a child host's install. `exposeFallback` builds the denied object once and
exposes it under both names; `contextBridge` copies what it exposes, so identity is not promised there, and every member
still refuses. A Worker forwards `site` paths like any other namespace.

**`main-world-socket.ts`'s `toOrivonError` builds a real `Error`, unlike `../orivon-error.ts`'s
isolated-world twin.** That file's plain-object choice is load-bearing there because a thrown
plain object still has to cross `contextBridge` (which strips a thrown `Error` down to its
`.message`, A152). Everything `main-world-socket.ts` builds is already past that crossing --
`onReadEnd`/`onFatal`/`close`/`readFileSync` all hand a value straight to the page's own stream
controllers or throw it directly -- so `OrivonError extends Error` (`../../contracts/errors.ts`)
can actually hold, and `callRevived` rebuilds a real `Error` from a bridge rejection (which
crosses as a plain object, `../orivon-error.ts`'s own shape, surviving intact per A152) for the
identical reason: nothing it returns crosses `contextBridge` a second time.

**`buildServer`'s `pull()` firing is the one thing this whole lane exists to preserve.**
`highWaterMark: 0` matches the broker's own `entry.connections` exactly
(`handle-contracts.md`'s "TcpServer" section, `capabilities/net.ts`'s own `listen`): each firing
is exactly one unit of accept demand (`../ports/server.ts`'s `reportAccepted`,
`../../broker/transport/relay/accept-pump.ts`'s `handleDemand` one layer down).
`reportAccepted` must never be called from anywhere else, or the broker accepts connections
nobody asked for (`docs/open-questions.md` A185).

**`buildSocket`/`buildUdpSocket`'s `pull()` derive bytes consumed from `desiredSize`, never
track it themselves.** A `ByteLengthQueuingStrategy`/`CountQueuingStrategy`'s own `desiredSize`
already equals `highWaterMark` minus the queue's current size, so the delta since the last
`pull()` is what the app has genuinely drained -- recoverable without duplicating what the
platform already tracks. `desiredSize` is `null` once the controller is no longer readable;
falling back to crediting `0` (never the whole window) means bytes that may be unread are never
credited. `buildUdpSocket`'s outbound `refusals` stream has no such credit window -- a refusal
is reported the instant the broker makes it, and `droppedOutbound` counts every one regardless,
so a full `refusals` queue drops a new refusal rather than growing without bound (A87);
`droppedInbound`/`droppedOutbound` are getters, not values copied once, because they move for
the socket's whole life and `Object.freeze` prevents redefining them, not reading them live.

**Refusing extension code at `window.orivon`.** `main-world-socket.ts`'s
`installOrivon` wraps every page-callable leaf (`guarded`) so a call first attributes its caller
from a stack captured with intrinsics saved at install time, before any page or extension script
has run -- a later main-world tamper cannot reach `RealError`/`Reflect.defineProperty`/etc.
because they are locals, not properties read fresh off `window.Error` on every call. The same
install-time capture saves references to the four `CallSite.prototype` methods `mapFrames` reads
(`getFileName`/`getScriptNameOrSourceURL`/`isEval`/`getEvalOrigin`); every later call goes
through the saved `Reflect.apply` on the saved reference, never a live method lookup, and a live
method that no longer matches the saved one is itself treated as tamper, refused the same way a
frozen `Error.prepareStackTrace` is -- main-world code that obtains its own `CallSite` (its own
`prepareStackTrace`) cannot make a later frame lie about its origin by replacing a prototype
method. V8 defines those methods non-writable and non-configurable, so on Electron 44 the
replacement itself fails (`test/extensions/e2e-extensions-orivon-filter.test.ts` measures it); the
comparison guards an engine that allows it. The frame list is built by an indexed loop into
an array literal, each element written with the saved `Reflect.defineProperty` and a
null-prototype descriptor, and the capture's own descriptors and holder object have no
prototype either: nothing a page can redefine after install (`Array.prototype.constructor`,
`Array[Symbol.species]`, an `Array.prototype` index setter, `Symbol.iterator`, fields on
`Object.prototype`) is consulted between the capture and the decision, so none can swap in a
forged list. The decision, over the CallSites excluding `guarded`'s own frame
(`Error.captureStackTrace`'s second argument does the excluding): refuse if any frame's file
name, script name or eval origin CONTAINS a `chrome-extension://` script (refusing more is
safe); otherwise refuse unless some frame is page code -- checked STARTS-WITH, and only over the
frame's real script URL (`getFileName()`: an `http:`/`https:` URL, or a `blob:` URL whose inner
origin is `http(s)`; on a document that is itself a local file, also a `file:` URL, since every script such a
document loads from `file:` is its own and a web document never has a `file:` frame). Page attribution never reads `scriptNameOrSourceURL` or an eval origin: a
`//# sourceURL=...` comment on string-compiled code (`eval`, `new Function`, a string passed to
`setTimeout`) sets its script name to any value without whitespace, and V8 reports that value as
the eval origin of the code and of every eval nested inside it, so
`//# sourceURL=x(https://app.example/a.js:1:1)` reads exactly like a page eval. String-compiled
code therefore counts as the page's only through the real page frame that called it; those two
fields are read only for the (safely broader) extension check above. Otherwise allow. Refusing when NO frame qualifies either way (rather than only
when one names an extension) is deliberate fail-closed default-deny: a
`setTimeout(orivon.x.bind(...))` scheduled by extension code fires with no caller stack at all,
and a stack that cannot be captured because `Error.prepareStackTrace` was frozen first, or whose
`stackTraceLimit` cannot be raised to `Infinity` for the capture -- frozen at 0, at some other
small value, or otherwise non-configurable, all count identically -- is treated the same way,
since none of these can be told apart from `chrome-extension://` code covering its own tracks.
Measured on Electron 44 at about 5 microseconds a call:
`docs/planning/spike-results/extension-stack-probe.json`'s `mainWorld` entries. This is a
filter, not a sandbox -- what it does not catch is stated in the security model.

**An extension's own page gets `orivon.use` from [`extension-orivon.ts`](extension-orivon.ts), which shares nothing with the
website's installer.** `installExtensionOrivon` is serialised into the main world like `installOrivon`, so it declares every
helper in its own body, but it builds a frozen `{ version, use }` and does not attribute callers: every script on a page of the
extension is the extension's, and the broker derives `chrome-extension://<id>` from the sending frame. It installs only in the
top frame of a `chrome-extension:` page that is not sandboxed and not a service worker, and a failure leaves no `orivon` at all.
The website filter above is unchanged, so a content script in a website's main world is still refused, and one in the isolated
world has no `window.orivon`. `tests/extension-orivon.test.ts` holds its handle logic to the website's.

**A known remaining route: page code that itself evaluates a string an
extension supplies.** If a page exposes an eval gadget of its own -- a function that runs a
string an extension handed it, scheduled by a `setTimeout` the extension controls so the call
has no extension frame on its stack at the moment it runs -- that string executes as the page's
own code, correctly attributed, and `window.orivon` allows it. This is not a gap in the filter:
the code really is running as the page by the time it calls `window.orivon`, the same as any
other case where an extension changes what a page's own script does (ADR-0045's Consequences).
It is stated here because the sourceURL rule above closes a nearby, easily-confused route
(extension code claiming to BE the page) and this one is easy to mistake for the same thing.

**The child host's `orivon` is unfiltered.** `../child-host.ts` calls `installOrivon` with
`attributeCallers` false and a `target` of its own that never leaves the preload's isolated world:
the host script is its only caller, its stack holds no page script's URL for the filter to find, and
neither a page's nor an extension's script can reach an isolated-world object. The filter stays on
for every `installOrivon` that runs in a main world, which is the default.

**`orivon.ts`'s `exposeFallback()` is fail-closed, not merely `net`-less.** It runs when
`contextBridge.executeInMainWorld` is absent or throws -- `main-world-socket.ts`'s `installOrivon`
is the only place a caller is attributed to the page, so an extension's script refused (ADR-0045);
`exposeFallback` crosses `contextBridge.exposeInMainWorld` with no such attribution, and a page and
a MAIN-world extension script reaching a method there are indistinguishable. Every method it
builds (`deniedRejection`/`deniedThrow`) keeps its real shape -- an app's own `typeof
window.orivon.fs.open === 'function'` feature check still passes -- but refuses instead of
forwarding, and it logs once so a silently fail-closed `window.orivon` still shows in devtools.

**`net.connect`'s `signal` is split off in the main world** (`dial` in `main-world-socket.ts`, `ADR-0071`). An `AbortSignal`
cannot cross `contextBridge`, so the isolated side gets a function that registers a listener instead; the abort becomes a
`net.cancel` message for the pending request (`control-call.ts`'s `call`), and the broker answers that request `'closed'`.

**`net.connect`/`net.connectSecure`'s own unwrapped implementations reach `../routed/dial.ts`
through a private symbol on `target`, never through `window.orivon.net`.** `dial.ts` is
serialised into the main world separately from `installOrivon` (`../routed/wire.ts`'s own
header) and calls net.connect from a callback with no page frame of its own -- exactly the shape
the check above refuses by design, so a routed `fetch()`/XHR/WebSocket would fail every dial if
it went through the guarded, page-facing `orivon.net`. `installOrivon` leaves the two
unwrapped closures at `target[Symbol.for('orivon.internal-net')]`, non-enumerable; that key
reaches the global symbol registry the same way `Symbol.for('orivon.routed-network')` already
does (`../routed/README.md`), so it is only ever live for the same short, uninterrupted
synchronous window that slot already relies on -- `../expose-fetch-route.ts`'s own
`exposeFetchRoute()` deletes it (via `../routed/core.ts`'s `releaseRoutedSlot`) before this
tab's own page script gets a turn, on every ordinary tab, whether or not it turns out to be an
app tab.

**`LanguageModel` is two halves with plain data between them.** `language-model.ts` is serialised whole into the main world (so it imports nothing and
runs under `'use strict'`) and builds the class a page sees; `language-model-core.ts` runs in the isolated world and holds each session's
conversation and the round trips to the browser. A session's state sits in a closure `WeakMap` read through natives the installer saved first, so
no property, prototype or getter a page can reach holds the core, a handed-out closure or the slot that carries the caller check; the core answers
`{ ok, value }` or `{ ok: false, error }` because an error thrown across `contextBridge` loses its words. The quota a session reports is the context
of the model it chose, never the site's daily budget, which the page is never told: a spent budget reaches it as `NotAllowedError` in fixed words with
no number (`language-model-errors.ts`). `tests/language-model-reach.test.ts` walks every object reachable from `LanguageModel`, a session, a stream,
an error and an event, and patches the natives a page could patch, to show none of them receives an object of the preload.
