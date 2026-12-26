# `src/broker/transport/`: how a page reaches the broker, and how bytes move

**What lives here.** The Electron IPC front door ([`ipc.ts`](ipc.ts)), its message validation,
the per-origin rate limiter, and the page's synchronous `fs` channel (`readFileSync` and the path-based twin;
`SYNC_CONTROL_CHANNEL`,
[`ADR-0016`](../../../docs/decisions/ADR-0016-synchronous-file-reads-are-permitted.md)).
[`dispatch/`](dispatch/) holds `dispatch()`'s per-capability switch cases; [`relay/`](relay/)
holds the byte path: the credit-window pumps, the sinks, the port registry and the per-kind
relays that wire a pump and a sink to a delivered port.

**What it depends on.** `electron`, [`../index.ts`](../index.ts), [`../handles/`](../handles/),
[`../adapters/`](../adapters/), [`../grants/`](../grants/),
[`../policy/origin.ts`](../policy/origin.ts) and [`src/main/`](../../main/)'s channel and
registry definitions. `dispatch/` and `relay/` do not import each other, and `relay/` imports no
`electron` value, so its tests run under plain Node.

**What it must never import.** `orivon-shim`, [`src/loader/`](../../loader/),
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

**A web context ends with the page that opened it** ([`page-lifetime.ts`](page-lifetime.ts)). It is addressed by id, so no port
dies with the page; left to the idle timer it would go on sending by that page's way while another tab shows the website. A page goes when its main frame commits another document, a failed load's error page
included (`onDocumentReplaced`, which the folder watches end by too), or when it closes or loses its process.

### [`picker-dialog.ts`](picker-dialog.ts): the OS picker's wording

**Folder wording is owner-approved verbatim** (`d-0032`, 2026-09-16): three drafts were proposed,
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
appears, first; `appName`, when present, follows it, cut short and without quotes or brackets (`describeRequester`), never in
its place.

**`createPickPath`'s dialog is parented to the window the person is using** (the focused
`BaseWindow`, else the newest visible one; every shell window is a `BaseWindow`, which `BrowserWindow.getFocusedWindow()`
never returns), not the real sender's own window: `ControlEvent` carries only `senderFrame`, structural-typed for testability
(`ipc.ts`'s own header). The sending page must have been clicked or typed into a moment before
(checked in the preload, and again in the main process by [`picker-press.ts`](picker-press.ts), which spends the press),
so the focused window is, in practice, the sender's own.

**The refusal notice is not drawn here.** `notifyPickRefused` words it and hands it to `ctx.showNotice`, a sink
`src/main/index.ts` publishes (the way `windowForSender` is), because this layer may not import the shell's panel
code. With no sink it only logs.

**`ipc.ts`'s dispatch functions take structural types, not `electron`'s**, so `ipc.test.ts` runs
the whole control channel under plain Node. Importing `electron` at module scope is still safe
there: outside a real Electron process it resolves to a string, so a destructured value is
`undefined` and breaks only if called, and only `brokerIpcSubsystem` calls one.

**Two call-rate budgets, both provisional (A38)** ([`control-limiter.ts`](control-limiter.ts)).
The control bucket covers every call that names a host, a grant or a new resource, `fs.userSelected` (it shows a
dialog) among them, and refuses at once. The handle-I/O budget covers calls on a socket the origin already holds,
and `net.cancel`. It is not an exemption: the in-flight cap bounds how many run at once, not how often, and `close`
and the `net.*` handle calls do not run under it at all (T11b). It paces rather than refuses, and the wait and the
debt are bounded.

**A file call has no rate** ([`file-calls.ts`](file-calls.ts)): programs make one for each small file they touch, and
how many is the app developer's business. The page holds its calls back until a turn is free, and the broker keeps a
line of its own for the calls that reach it past that. Why the line is bounded by bytes and why some calls take turns: [`DESIGN.md`](DESIGN.md).

**An unknown `net.connectSecure` option is refused, not dropped**
([`secure-connect-params.ts`](secure-connect-params.ts)): an option an app believes it set must
never be silently ignored, and `net.listenSecure`'s are checked beside them (`secure-listen-params.ts`, the same caps but a listener's `ca`, 64 KiB). Both calls draw one control token plus one per 4 KiB of credentials beyond the first (`control-limiter.ts`'s `controlCost`).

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
