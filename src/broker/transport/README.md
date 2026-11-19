# `src/broker/transport/`: how a page reaches the broker, and how bytes move

**What lives here.** The Electron IPC front door ([`ipc.ts`](ipc.ts), wired for production by [`ipc-subsystem.ts`](ipc-subsystem.ts)), its message validation,
the per-origin rate limiter, and the page's synchronous `fs` channel (`readFileSync` and the path-based twin;
`SYNC_CONTROL_CHANNEL`,
[`ADR-0016`](../../../docs/decisions/ADR-0016-synchronous-file-reads-are-permitted.md)).
[`dispatch/`](dispatch/) holds `dispatch()`'s per-capability switch cases; [`relay/`](relay/)
holds the byte path: the credit-window pumps, the sinks, the port registry and the per-kind
relays that wire a pump and a sink to a delivered port.

**What it depends on.** `electron`, [`../index.ts`](../index.ts), [`../handles/`](../handles/),
[`../adapters/`](../adapters/), [`../grants/`](../grants/),
[`../policy/origin.ts`](../policy/origin.ts), [`../policy/standard-code.ts`](../policy/standard-code.ts), [`../use-contracts.ts`](../use-contracts.ts),
[`src/standards/`](../../standards/) (its type checks) and [`src/main/standards/live-registry.ts`](../../main/standards/live-registry.ts) (the production wiring only), and [`src/main/`](../../main/)'s channel and
registry definitions. `dispatch/` and `relay/` do not import each other, and `relay/` imports no
`electron` value, so its tests run under plain Node.

A `PortTransport` may bring its own `deliver`, which `dispatch/net.ts` uses in place of `deliverPort`: `deliverPort` names the frame's site, which is right for a page and wrong for an integration's host (its frame belongs to the site that offered it, and the host is not that site), so the host's own transport
([`src/main/integration-host/net-bridge.ts`](../../main/integration-host/net-bridge.ts)) checks that the frame is the host's main frame instead.

**What it must never import.** [`src/shim/`](../../shim/), [`src/loader/`](../../loader/),
[`src/preload/`](../../preload/) or any renderer code. This directory is the trust boundary;
importing something on the far side of it inverts the trust direction.

**Tied to Electron.** It is the IPC and `MessagePortMain` layer. `relay/` and the limiters are
Electron-free so they test under plain Node, not because they would outlive that transport.

**Owner stream.** `broker`, build step 2.

## The two rules this directory exists to enforce

**Every call is attributed to the origin of the sending frame** (`originFromSenderFrame`), never
to anything the renderer put in the payload (T3). A compromised renderer process can reach this
channel directly, so `method` and `payload` are validated here, not trusted because the preload
is well-behaved.

**Bytes never travel over request/response IPC.** `net.connect` returns a plain descriptor and
separately hands the frame a dedicated port; the read pump and the write sink relay over it, each
bounded by a credit window ([`contracts/ipc.ts`](../../contracts/ipc.ts),
[`handle-contracts.md`](../../../docs/architecture/handle-contracts.md) section Backpressure).

## Design notes

**`dispatch()` is split by capability prefix** (`dispatch/app.ts`, `fs.ts`, `id.ts`, `net.ts`,
...), so a new method grows only its own capability's file. One inline switch in `ipc.ts` is the
failure mode where two compliant PRs push a shared file past the 500-line limit on merge, not on
either branch. `ipc.ts`'s `dispatch()` stays a thin router that narrows `method` to each module's
slice (`Extract<ControlMethod, \`net.${string}\`>`).

**`trust.websiteScore` checks its grant in the broker and runs its lookup from the context.** The score lookup reads
settings and the network, so it lives in `src/main/browsing/` and `dispatch/trust.ts` reaches it through `ctx.websiteScore`,
read live on each call because the shell publishes it after the broker is wired (the shape `RequestGrantCtx` has). The
grant check comes first, so an app without `trust.score` learns nothing, not even whether a provider is chosen.

**`ControlEvent` lives in [`relay/port-transport.ts`](relay/port-transport.ts).** `dispatch/net.ts`
needs it and must not import `ipc.ts`, which imports `dispatchNet`: that is a cycle. `ipc.ts`
re-exports it.

**`net.cancel` withdraws a pending dial** ([`pending-dials.ts`](pending-dials.ts), `ADR-0071`). A `net.connect` or
`net.connectSecure` request is findable by its id from the moment it arrives, even while the limiter holds it, under the
sending frame and the origin derived for it; a frame cancels only what it began. The dial's `AbortSignal` goes to the
broker, which answers the request `'closed'`. A `signal` in the payload of either call is never read.

### `compat.*` ([`dispatch/compat.ts`](dispatch/compat.ts), [`compat-validation.ts`](compat-validation.ts))

**A shim has no authority of its own.** `compat.ethereum`, `compat.bitcoin` and `compat.nostr` carry `{ method, params? }` (the method at most 64
characters, the params an object or array of at most 256 KiB, and for `compat.bitcoin` 360 KB, the room a base64 PSBT of the largest
size the wallet reads needs) and nothing else: an origin, a caller or a deadline in the payload makes it `invalid`. Each handler is
main's (`ctx.compat.ethereum`, `ctx.compat.bitcoin`, `ctx.compat.nostr`, read live like the rest of `ControlCtx`; a method with no handler is
`unavailable`, and one shim's handler never answers another's method), and it is handed tools that act
only as the origin of the sending frame: the ordinary code question (`use.request`), one call of a granted code (`use.call`), and a
revoke, plus a hold on the frame's question place for a notice the shim shows instead of a question. A grant, a decline, a per-frame
question lock and a deadline therefore mean what they mean for `orivon.use`, and the question is cut at `COMPAT_ASK_MS` on its own clock.
A notice is a question that was never put, so it has the question's end and the question's marks: `noticeSignal` ends it at `COMPAT_ASK_MS`
or when the page stops waiting, `decline` records the Not now the person's own would have, only when the person closed the notice and never when the clock cut it, as a
question cut by the clock leaves no mark (for the rest of the visit, while the page is still on the origin), and `declined` says that a repeat would draw nothing, so a page cannot tell a window with no Account by how a repeat
or a long wait ends. The reply
carries the shim's own error code inside a successful control result, because the control error codes are a closed set (a number for `window.ethereum`, one of the browser's code words for `window.nostr`). The budget
the page's side gives the call exceeds `COMPAT_ASK_MS`, the sign deadline and the broadcast together, and twice `COMPAT_ASK_MS` and the sign deadline for a `window.nostr` request that joined an open question, and `abandoned` is checked by the
handler before it sends.

**`compat.awaitEvent` is a long poll that main ends itself.** It takes no payload and answers the events owed to the sending page, or
null. The wait is main's: it ends at 25 s by main's own clock (the `timeoutMs` of the envelope is never the length of a wait, so a
renderer asking for two billion milliseconds pins nothing), when the tab starts another document or goes, or when the same tab
starts another wait, and then it answers null, as `app.nextOpenUrl` does. Only a tab's top frame may wait. The preload sends no
abandon message for it, and it stays on the control bucket. The handler is `ctx.compat.ethereumEvents`; the events it answers
are for the origin of the sending frame alone.

`compat.webln` carries `{ method: 'sendPayment', params: { invoice } }` (the invoice 1 to 4096 characters, the same cap the BOLT 11
decoder holds) or `{ method: 'status', params: { id, since? } }` (`since` is `asking` or `paying`), exact keys and nothing else. Its handler
(`ctx.compat.webln`) carries `payGrant` in its tools (every shim's tools do; only this handler uses it), the site's right to ask for a payment, acquired through
the same path as `orivon.pay`'s (`acquirePayGrant`), so the question is asked once per site and the shim holds no grant of its own. The
payment itself enters the payment gate through its internal entry (`src/main/payments/compat-webln.ts`).

### `use.request`, `use.call` and `use.cancel` ([`dispatch/use.ts`](dispatch/use.ts), [`use-validation.ts`](use-validation.ts))

**The browser owns the deadline, the caller and the depth.** `use.call` carries `{ code, fn, args }` and nothing else: a
field that names a deadline, an origin, a caller or a depth makes the call `invalid`. The broker's `authorize` computes the
deadline from the module (`deadlineMs`, never above `USE_LIMITS.maxCallMs`), the caller is the principal derived from the
sending frame, and the call enters the router as depth 1. The message's `timeoutMs` is only the outer bound that withdraws
the page's wait. The transport holds the router to the deadline too: the signal it gives the router aborts at the deadline,
on `use.cancel`, when the outer bound passes, and when the call's group stops being granted
(`UseAuthorization.signal`: a revoke, the end of an Only this time grant, forgetting the site); the call answers `timeout`,
`closed` or `denied` then even if the router ignores
its signal, so an in-flight slot (16 per code) is never held by a router that never answers.

**`ask: false` answers from what the site holds.** A `use.request` that carries `ask: false` (the only value the validator takes) opens no question and records nothing: it is answered with the handles of the codes when the site already holds the groups it names and no held-again question is due, and with `null` for every code otherwise, whether the code was never asked, was declined or has no provider. `LanguageModel.availability()` uses it to learn whether the grant is held without ever asking.

**No provider is consulted before the person answers.** `use.request` plans without a provider, asks once for every code
that needs it (one `askCodeGrant` call for the whole request), records the answer, and only then asks the router whether a
code has a provider. A code with no handle for any reason (nobody defines it, nobody provides it, or it was declined earlier
in the visit) is `null`, so a repeat tells a page nothing a first answer did not. A fresh Not now is `denied`, with no
`platformCode`, and it ends all asking for the visit: every code asked afterwards that is not already granted in full is
`null` with no question, whatever its spelling (a profile, a lower minor, a code nobody defines). With something to ask and
nothing to ask it, the request is `unavailable`.

**A broad group given while the files were checked is asked about again when a page that came over plain HTTP uses it.** After the request's own question,
`askForCodes` asks `ctx.heldUse` (`HeldUse` in [`../use-contracts.ts`](../use-contracts.ts)) whether the sender's document came over plain HTTP and the person
holds a group of the codes asked for that the load of a server's files would ask about. If so it asks the person, taking the frame's place for a question as the
request's own question does, before any handle is built. A no (`refused`) is answered as a fresh Not now is: `denied`, no `platformCode`, the codes
taken back declined for the visit. A yes leaves the groups kept as given under plain HTTP (`confirmGivenUnder`), so the same page is not asked twice; groups the person
switched off are taken back, and a code left with no group is declined and answers `null`. A page that left while the question was open is `closed` and nothing is
declined. The broker only holds the frame to the question and reads the answer: what counts as plain HTTP, which groups are held and the question itself are
main's (`src/main/consent/held-use.ts`), and an extension is never asked. `use.call` is not asked again: a handle already built is used as it was given.

**One question per frame.** A frame has at most one question open: a `use.request` that would ask while the frame's earlier
question is unanswered is `limit`, so the person's queue of questions is never filled by a page. The place is held until the
asker settles, even if the request's own outer bound has passed, so an asker must settle when its `abandoned` signal aborts.
A request that needs no question is not held back.

**Shape before routing, with a bounded walk.** `isUseCallParams` measures the arguments with `measureClonedBytes`, which does
not recurse and stops at 65,536 values, 32 levels, a cycle, a value reached twice, or anything a structured clone cannot
produce, so the size check is not itself a way to spend the main process's time. A byte view counts as the whole buffer behind
it, once per buffer: a structured clone carries that buffer, so a one-byte view over a large one is as big as the buffer.

**A result is checked twice before the page sees it.** The declared shape (`checkResult`; a malformed answer is
`unavailable`), then the rules the type language cannot state (`answerRuleBroken`: an `ETH_NET_0_1` `call` answer sets
exactly one of `data`, `revert` and `offchainLookup`, and none or two is `invalid`).

**`use.cancel` rides the handle budget, like `net.cancel`**, so a page whose control bucket is spent can still free its
in-flight calls. [`pending-uses.ts`](pending-uses.ts) is a second instance of the pending-dials table: a frame cancels only a
call it began, and the two kinds never reach each other.

**A `use.call` or `use.stream` cannot take an id its frame still has open.** A cancel and a read name a request by its id, so two
requests under one id would leave the first without its answer, its items or its cancel. `reusedIdKind`
([`dispatch/use-stream.ts`](dispatch/use-stream.ts)) is asked in `handleControlRequest` before the request is registered, in the same turn as
the registration, and finds an id in the table of pending uses (a call, or a stream still being opened) or in the table of open streams, so a
call and a stream share one set of ids. The second request is `invalid` and never reaches the router or takes a place among the calls in flight;
the first is left as it was and settles by its own end, and an id is free again once it has. Ids are the frame's and the origin's, so another frame
may use the same one. The refusal draws nothing from the origin's budget and is counted for `orivon://report` by the method alone
(`PortTransport.onReusedId`; the production wiring notes it in [`request-id-notes.ts`](../../main/diagnostics/request-id-notes.ts)). The table of
open streams also never replaces a stream it holds, whoever called it. The page's own preload never sends an id twice (one counter, and an id it
names was reserved and is spent as it is sent), so a refusal here means a renderer that does not run the preload. Dials have the same table and
are not held to this.

### `use.stream`, `use.next` and `use.cancel` of a stream ([`dispatch/use-stream.ts`](dispatch/use-stream.ts))

**A function that streams its result is read one item at a time, when the page asks.** `use.stream` carries `{ code, fn, args }` and answers
once the router's provider has sent a first item (or ended); the stream is then kept for the frame that opened it, under the id of the request,
and each `use.next` (`{ requestId }`) is one read of it, so the provider is read only as fast as the page reads and no item is buffered ahead of
it. A read answers `{ done: false, value }` for an item and `{ done: true, value }` once for the final value, after which the stream is gone. A
stream that is not there (it ended, was cancelled, was cut off, or another frame or origin opened it) is `closed`, the same for all of them, so a page learns
nothing about a stream it did not open and never takes the end of one for a final value. A read that throws drops the stream.

**The stream is one call in flight, the same caller, depth and page as `use.call`, and ends in four ways.** The place among the 16 per code is
held from `use.stream` to the end. It ends when the page reads its final value or a failure, when the page sends `use.cancel` for the request id
(also while the first item is still awaited, which is `closed`), when the sending frame has left the origin (a timer checks every five seconds,
so a closed tab frees the provider within seconds), and at `USE_LIMITS.maxStreamMs` from the start. The broker owns no timer for an item that
does not come: the router ends the stream `timeout` after `streamIdleMs` or the function's deadline, whichever is shorter, and the read throws it.

**A grant taken back ends it `denied`.** The signal the broker gives the router aborts with a `denied` error when `UseAuthorization.signal`
fires, which is how the router ends the stream `denied` rather than `closed`; a read that finds the grant gone throws `denied` and delivers
nothing, even for an item the provider had already sent. `use.next` rides the handle-I/O budget with `use.cancel` and not the control bucket (the
pacing limiter in [`control-limiter.ts`](control-limiter.ts)), because a page that reads one item per request would spend, in a second, the bucket
every other call of the page shares; `use.stream` is a control call like `use.call`.

### `pay.request` and `pay.status` ([`dispatch/pay.ts`](dispatch/pay.ts), [`pay-validation.ts`](pay-validation.ts), [`pay-host.ts`](pay-host.ts))

`orivon.pay` crosses here as two methods and is decided in `src/main/payments/`. The transport checks the shape of the request
(`isPayRequestParams`: the request and nothing else, an amount, one to eight ways to be paid, every string within a bound), derives the
origin from the frame, and hands the host the sending WebContents, a `stillOn` for the page that asked, and a `grant` it calls once it
has decided to show a sheet. The payload holds no origin, tab or permission, and a key it does not name is `invalid`.

**Only a secure page can ask.** A page whose origin is plain `http:` to a name that is not this computer is answered `unavailable` before the question is drawn
(`isSecurePageOrigin` in [`../policy/origin.ts`](../policy/origin.ts): `https:`, a local file, or `http:` to `localhost` or a loopback address pass). Its script is
written by whoever is on the way to it, and with the script the address a payment is made to; the browser's gate (`src/main/payments/pay-request.ts`) checks the
same line again, so a payment main builds for a page is held to it too. The gate reads one more thing the transport cannot: whether the files of a page under an `https:`
name came over plain HTTP with nothing checking them (a `.eth` name loaded through its `content.http` record), from the browser's own trust for that tab, read as the call arrives and again once the question is
answered, either read marking the sheet. The payment also belongs to the document that made the call: a commit of another document in the tab (a reload included) before the call has its id ends it `closed` with no sheet, a payment already begun reads `denied`, and a sheet that is open is withdrawn. Such a page is not turned away: the sheet wears the red Unprotected mark and takes two presses, and the person decides.

**The site's right to ask is drawn here and held by the host.** `grant` asks the person through the question `use.request` draws (one
question per frame at a time, an answer recorded only while the page is still on its origin) for the `request` group of `PAY_0_1`,
then checks it as a call of the module's one function, so a refusal, a Not now and a taken-back right all read `denied`. What it
returns holds the call's slot until the host releases it and aborts its signal when the right is taken back, so a sheet that is open is
withdrawn unconfirmed. It also carries `standardOff`, which reads whether the person has switched the payments standard off: a state and not an end of the signal, since a
switch keeps the right held. The host reads it at each change of the person's switches and withdraws a sheet that is open the same way, telling the person why. Registering a provider for `PAY_0_1` would let `use.call` reach the code with no click, no tab and no sheet, so none is
registered and `use.request` hands out no handle for it.

**`pay.request` answers with the payment's id and the sheet opens after.** A call whose budget ends while the person reads the sheet
cannot be asked again unaware of it, and `pay.status` is a long poll on the id that the shell ends before the preload's budget does. A
missing host (`ControlCtx.payHost`) is `unavailable`.

### [`control-methods.ts`](control-methods.ts) and [`control-ctx.ts`](control-ctx.ts)

`control-methods.ts` is the closed set of method names `CONTROL_CHANNEL` accepts (`ControlMethod`,
`isControlMethod`). `control-ctx.ts` is what the channel reads, live, from the subsystem context
(`ControlCtx`). Both are re-exported by `ipc-validation.ts`, which keeps the payload shapes and their validators.

### [`sender-caller.ts`](sender-caller.ts): the page that asked

`senderCaller` builds, from the sending WebContents and never from a payload, what a question about a request needs to
know: the window holding the tab, whether the tab is still on the origin that asked, an identity to compare, and the
contents the question is drawn in. `app.requestGrant` and `use.request` both take it. `use.request` records an answer only
while `stillOn` holds when the answer arrives, so a person who answered looking at another page granted nothing, and a
tab that closed leaves no this-time row behind.

### [`picker-dialog.ts`](picker-dialog.ts): the OS picker's wording

**The folder wording is the owner-approved one** (`d-0032`, 2026-09-16; "This Web3site" stands where it said "This app", under the site wording rule): three drafts were proposed,
and the owner chose the strongest, on the reasoning that "read and write" understated what a
folder grant really lets an app do. `message`'s "including files you add to it later" is the
load-bearing phrase -- the thing people misread about a folder pick -- and is not trimmed for
length. File/multi-file wording follows the same voice but is DERIVED, not separately
owner-reviewed word for word: `../../main/permissions/permissions.ts`'s `describePickedPath`
carries the identical reasoning for why it says "change" rather than claim a delete a `FileHandle`
cannot perform. `message` is macOS-only (Electron's own `OpenDialogOptions` doc) but passed
unconditionally, since Electron silently ignores it elsewhere rather than erroring (confirmed
against Electron's own docs, context7, 2026-09-16); the delete warning is repeated in `title`, the
one field every platform's own folder/file dialog renders.

**`origin`, never just `appName`, is what names the requester.** The original wording named no
origin at all, and a registered app's self-declared `appName` is the app's own claim about itself
-- an attacker origin can declare whatever friendly name it likes. `origin` is derived from the
sender's frame (T3) and cannot be spoofed the way a manifest's `name` can, so it is what actually
appears; `appName`, when present, is added alongside it, never in its place.

**`createPickPath`'s dialog is parented to the window the person is using** (the focused
`BaseWindow`, else the newest visible one; every shell window is a `BaseWindow`, which `BrowserWindow.getFocusedWindow()`
never returns), not the real sender's own window: `ControlEvent` carries only `senderFrame`, structural-typed for testability
(`ipc.ts`'s own header). A page can only reach this call with a fresh user activation (checked in
the isolated-world preload before the IPC is even sent), so the focused window is, in practice,
the sender's own -- a real cross-window fix belongs with `ControlEvent` gaining the sender's
`WebContents`, which the session lane's own attribution work may already add.

**The refusal notice is not drawn here.** `notifyPickRefused` words it and hands it to `ctx.showNotice`, a sink
`src/main/index.ts` publishes (the way `windowForSender` is), because this layer may not import the shell's panel
code. With no sink it only logs.

**An extension frame may make `use.*` calls and nothing else.** `handleControlRequest` derives the caller from the sender frame
(`callerKeyFromSenderFrame`, else `extensionPrincipalOf` with the session's "this extension is loaded" predicate) and for an
extension principal refuses every method that does not start `use.`, as it refuses a frame it cannot attribute. The check that
a site's call comes from its tab's own session does not apply to an extension, which has no site. `dispatch/use.ts` never asks
the person for an extension: a code it holds no group of resolves `null`.

**`ipc.ts`'s dispatch functions take structural types, not `electron`'s**, so `ipc.test.ts` runs
the whole control channel under plain Node. `ipc.ts` imports no `electron` value: [`ipc-subsystem.ts`](ipc-subsystem.ts)
holds the production wiring (`brokerIpcSubsystem`, the real `MessageChannelMain`) and is the only file of the control channel's core that does; [`picker-dialog.ts`](picker-dialog.ts) is the OS picker's own `electron` file.

**Two call-rate budgets, both provisional (A38)** ([`control-limiter.ts`](control-limiter.ts)).
The control bucket covers every call that names a path, a host, a grant or a new resource, and
`fs.readFileSync` shares it. The handle-I/O budget covers calls on a handle the origin already
holds. It is separate because a database writing one `fs.write` per record (nedb, as FreeTube
uses it) spent the whole control bucket in one load, after which its own writes and any
`net.connect` answered `'limit'`. It is not an exemption: the in-flight cap bounds how many run
at once, not how often, and `close` and the `net.*` handle calls do not run under it at all
(T11b). It paces rather than refuses, because an error fails the app's write stream; the wait
and the debt are bounded. Still open under A38: a burst of path calls can starve an unrelated
`app.grants()` poll.

**An unknown `net.connectSecure` option is refused, not dropped**
([`secure-connect-params.ts`](secure-connect-params.ts)): an option an app believes it set must
never be silently ignored.

### The unlink hook: why teardown does not wait for `closed`

`HandleTable.onUnlink` (`../handles/handles.ts`), a record's `unlink` field
(`../handles/handle-store.ts`) and `socket.onUnlink(...)` (`relay/socket.ts`) are one mechanism.
`closeTree()` unlinks a handle synchronously, then awaits `destroy`; for a clean close that is
`socket.end(cb)`, which never settles against a peer that stops reading. Everything gated on
`closed` (pump, sink, port, `PortRegistry` slot) then stays live, and nothing can find the record
to close it. The mechanism and the measurement are in `open-questions.md` A84.

**Both halves are needed.** The hook makes teardown immediate; `destroySocket`'s
`CLOSE_DRAIN_TIMEOUT_MS` (`../adapters/node-adapters.ts`) makes `destroy` always settle. Without
the deadline `closed` never settles; without the hook the registry slot still waits on it.

**The relay acts on only some reasons, and this is load-bearing.** `'closed'` and
`'sessionEnded'` flush, so the relay leaves them to settle through `closed`: tearing down at
unlink cancels the read stream, which destroys the whole socket (`socket-streams.ts`) and drops
its write queue (8 MiB queued, 8 MiB lost, measured). `'revoked'`, `'aborted'` and `'failed'` destroy
the socket anyway, so teardown is immediate. The listener receives the `CloseReason`, not the
code, because `'sessionEnded'` and `'revoked'` share code `'revoked'`. Pinned by
`relay/tests/socket.test.ts` and `../adapters/tests/socket-drain.test.ts`.

**The slot goes in the same pass.** `net.close`/`setNoDelay`/`setKeepAlive` look the socket up in
`PortRegistry`, which knows no grants; releasing the slot as the handle unlinks is what stops
them reaching a revoked socket (A70). `code` is undefined for an app-initiated close, so the wire
message is unchanged.

**[`relay/datagram.ts`](relay/datagram.ts) tears down on every reason, deliberately.** A UDP
socket has no write queue to lose: `send` hands a datagram to the OS or refuses it. Waiting would
only hold the slot and the port past the grant. Read this and the TCP branch as a pair before
"fixing" either; `relay/tests/datagram.test.ts` pins all five reasons.

### `relay/port-pump.ts`: the read-side byte pump

The read half of the credit window; `relay/socket.ts` wires a real port to it. Credit is clamped
to the window and a non-finite or negative figure is ignored, because the renderer's report is
not trusted: a `CreditMessage` of `Infinity` would keep the pump reading the OS socket forever,
defeating TCP backpressure to the peer, and `NaN` poisons the counter for good.

### `relay/port-sink.ts`: the write-side byte pump

The credit window run backwards: the broker grants the renderer a byte window to post into,
because a `MessagePortMain` has no `pause()` or drain (T11b). Why there is no sequence number and
why the heartbeat exists: `handle-contracts.md` section Backpressure: write direction. An ack flushes at
`CREDIT_COALESCE_BYTES` or when nothing else is outstanding, so a lone slow write is never held
back by coalescing. The `writer.close()` trap is at the call.

### `relay/socket.ts`: wiring one socket's pump and sink to its port

It is handed an already-delivered port, so `ipc.ts` keeps only the security-relevant part.
Registering and releasing the socket's registry slot live here together, because every path that
ends a socket (clean close, revoke, a window violation, the port closing, or both directions
ending cleanly) must free the same slot.

### `relay/port-messages.ts`: validating messages on a socket's port

Shape validation at this trust boundary, as `ipc-validation.ts` does for `CONTROL_CHANNEL`.
