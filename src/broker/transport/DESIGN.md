# Design notes: transport

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**A request may carry no budget (`NO_BUDGET`) only for the methods that wait for a person or a wallet.** `mayCarryNoBudget` in [`control-methods.ts`](control-methods.ts) is a closed
list: `use.request`, `use.call`, `pay.request` and the `compat.*` shims except the event long poll. `isRequestEnvelope` refuses an infinite `timeoutMs` for any other method, so a
file read, a dial, a stream's open or read, a long poll or a capability grant can never be made to wait for ever by a page that sends none. The value is `Infinity` and travels as
such through Electron's structured clone; a timer given it fires at once, so every place that arms one goes through [`armIn`](with-timeout.ts), which arms nothing for it.

**A page cannot lengthen a deadline by sending no budget.** For `use.call` the deadline is the module's own for the function, computed by the broker and handed to the router whatever
the envelope said, so `NO_BUDGET` only removes the outer clock of the page's wait, which a function with a deadline never reaches before its own. A function with no deadline is ended
by its Account's answer, by the page withdrawing it (`use.cancel`, the page leaving), by the person ending it, or by its grant being taken back: the transport still aborts the signal
it gave the router on each of those.

**A question and a shim's request have no clock of the browser's.** `use.request` and the `compat.*` questions end when the person answers or the page leaves. The cut a shim's question
used to have made a slow person look like a decline, and a notice cut by the clock had to leave no mark so that a repeat could draw again; with no clock there is nothing to hide, and a
notice ends when the person closes it or the page leaves.

**`fetch.open` answers the head over the control channel and the body over a port of its own, and runs its checks in the order that tells a page without the grant nothing.** [`dispatch/fetch.ts`](dispatch/fetch.ts) checks the payload's shape, then the `fetch` grant (`denied`, with nothing read and no place taken), then that the shell published a reader and the tab has an id (a fault of the wiring, never an answer, and so after the grant), and only then takes one of the origin's `LIMITS.concurrentFetches` places (`limit`). The reader is asked with the origin of the sending frame, the id of the tab that sent it and the address of that tab's top frame, all read off the event; a payload that names an origin, a tab or a deadline is not read for them.

**The wait for the head runs inside the slot's own operation (`FetchSlot.run`), because a place with no body attached is not a handle a revoke can reach.** The slot files the body under the grant only once there is one. Until then a grant withdrawn while the head is pending would leave the call waiting, and the reader running, for a capability the page no longer holds. `run` rejects `revoked` the moment the cascade reaches it and aborts the signal the reader was handed; `net.cancel` and the request's own budget reach the same signal, so the reader ends on all three. A read that answers after its signal ended is aborted by the work itself, since the call stopped waiting for it. An answer with no body takes no place past its head, so the grant is read once more before it is given.

**A body is ended the same way whoever ends it.** Once the slot holds the body, a revoked grant, an ended session, the body's own end or failure, the page closing its side of the port, the page's document ending (a reload, a crash, the tab closing: the same signal that withdraws a read whose head is pending, which outlives the head, so no one has to trust that the port reports its other end closing) and a port that could not be delivered all run one function: the pump stops (sending the page the reason, unless it left), the read is aborted, the port closes and the place is freed. Only a page's credit is read from the port; a body has no write half, so anything else a page sends there is ignored. The id that tags the port names no handle of the table: it is minted for the delivery, and the page that was handed the port is the only one that sees it.

**A body that fails tells the page the code the reader gave it and the reader's own platform code, and nothing else.** The pump's default takes a platform code from the error's errno, which for an error of the browser's closed set would send the code itself as one; `fetch.open` supplies its own, so a raw error from below the reader is `internal` with no detail.

**A byte range is checked here because the reader sends it as written.** `isFetchOpenParams` takes one range of the forms HTTP defines and nothing else (no list, no spaces or control characters, numbers of at most fifteen digits), so the text that becomes a request header is never a page's free text. The address is judged by the reader; only its length is bounded here.

**A page leaving ends what it asked, and no timer finds out.** [`page-leaving.ts`](page-leaving.ts) keeps one `AbortSignal` per document of a tab, ended by the tab's `did-navigate` (the main frame committed another document, a reload too), by a failed load that put the runtime's error page in its place (`did-fail-provisional-load`, which is how that commit is heard),
`render-process-gone` and `destroyed`. `handleControlRequest` holds every request to it: `withTimeout` answers `closed` and aborts the `abandoned` signal handed to the dispatcher, which is the signal the router's call
and the Account's question are made with, and a dial or a `use.request` takes it into its `cancelled` signal. `did-navigate` is used and `did-start-navigation` is not, because a navigation that is cancelled or becomes a
download leaves the document in place; `did-navigate-in-page` (a hash change, a history step inside the document) is ignored for the same reason. A join of two requests (a connect or a notice that a second call waits behind)
is keyed by the document through `CodeGrantCaller.document`, never by the tab, so the page that replaced the one before is never joined to a call whose page is gone. A tab already closed gets an ended document, so a call that
arrives late never starts. A sender that cannot be listened to has a document that never ends, which is how a test's stand-in sender behaves.

**A frame below the top frame has no document of its own here, because it sends no call.** The tab's preload runs in the top frame only (`nodeIntegrationInSubFrames` is off), so a frame below it has no `orivon`
and no wallet provider; and the control channel refuses any sender that is not the top frame of its `WebContents` (`isAttributedSession`, `../policy/origin.ts`) before a call is begun, held or dispatched,
whatever its method. A script of a frame of the page's own origin (a plain frame or a `srcdoc` one) can still call its parent's API; that call is sent by the top frame, and the browser cannot tell it from the page's own,
so it is held to the page's document and a frame that navigates or is removed ends nothing. Following `did-frame-navigate` for a frame's own document would add a listener for a sender that never exists.
`tests/ipc-subframe-sender.test.ts` pins the refusal for every method; `test/integrations/e2e-frames-below-the-top-call-as-the-page.test.ts` pins the rest in the real shell.

**`pay.request` answers with the payment's id and the sheet opens after.** A call whose budget ends while the person reads the sheet
cannot be asked again unaware of it, and `pay.status` is a long poll on the id that the shell ends before the preload's budget does. A
missing host (`ControlCtx.payHost`) is `unavailable`.

**`net.cancel` withdraws a pending dial** ([`pending-dials.ts`](pending-dials.ts), `ADR-0071`). A `net.connect` or
`net.connectSecure` request is findable by its id from the moment it arrives, even while the limiter holds it, under the
sending frame and the origin derived for it; a frame cancels only what it began. The dial's `AbortSignal` goes to the
broker, which answers the request `'closed'`. A `signal` in the payload of either call is never read.

**`use.request`: one question per frame.** A frame has at most one question open: a `use.request` that would ask while the frame's earlier
question is unanswered is `limit`, so the person's queue of questions is never filled by a page. The place is held until the
asker settles, even if the request's own outer bound has passed, so an asker must settle when its `abandoned` signal aborts.
A request that needs no question is not held back.

**`use.request` waits once for a code the page holds, never for one it does not.** A restored page that asks at load can reach the router before a provider whose rows are read at start has been added, so `request` asks the router (`UseRouter.settling`) about each code the page was given (a group of it, among the groups the request names) and waits for the answers as far as the request's own end: its time, or its page leaving. A code the page was not given (never asked, declined, or a group it did not name) is `null` at once and never asked about, so how long a request takes says nothing of what is installed. The report line of a wait names the codes waited for and how it ended, never the asker and never a code a site defined, whose name carries the site that defined it.

**`ask: false` answers from what the site holds.** A `use.request` that carries `ask: false` (the only value the validator takes) opens no question and records nothing: it is answered with the handles of the codes when the site already holds the groups it names and no held-again question is due, and with `null` for every code otherwise, whether the code was never asked, was declined or has no provider. `LanguageModel.availability()` uses it to learn whether the grant is held without ever asking.

**Only a secure page can ask.** A page whose origin is plain `http:` to a name that is not this computer is answered `unavailable` before the question is drawn
(`isSecurePageOrigin` in [`../policy/origin.ts`](../policy/origin.ts): `https:`, a local file, or `http:` to `localhost` or a loopback address pass). Its script is
written by whoever is on the way to it, and with the script the address a payment is made to; the browser's gate (`src/main/payments/pay-request.ts`) checks the
same line again, so a payment main builds for a page is held to it too. The gate reads one more thing the transport cannot: whether the files of a page under an `https:`
name came over plain HTTP with nothing checking them (a `.eth` name loaded through its `content.http` record), from the browser's own trust for that tab, read as the call arrives and again once the question is
answered, either read marking the sheet. The payment also belongs to the document that made the call: a commit of another document in the tab (a reload included) before the call has its id ends it `closed` with no sheet, a payment already begun reads `denied`, and a sheet that is open is withdrawn. Such a page is not turned away: the sheet wears the red Unprotected mark and takes two presses, and the person decides.

**A web context ends with the page that opened it** ([`page-leaving.ts`](page-leaving.ts)). It is addressed by id, so no port
dies with the page; left to the idle timer it would go on sending by that page's way while another tab shows the website.

## Pricing file calls

**Calls on a held handle have a budget of their own**, because a database that writes one `fs.write` a record (nedb, as FreeTube uses it) spent the whole control bucket in one load,
after which its own writes and any `net.connect` answered `'limit'`.

**Nothing about a file call is paced.** What holds one back is how busy the browser is: only a few of one origin's run
at once (eight, ADR-0132 has the measurements), far under the in-flight cap, so a flood of them never makes the
broker's own queue refuse one. The page holds the line first ([`control-call.ts`](../../preload/surface/control-call.ts),
[`file-turns.ts`](../../shared/file-turns.ts)): a call that waits there has sent no message. The broker's line is the defence against a page that gets past its preload.
A whole-file write (`fs.writeFile`) is the exception: it is sent in the turn it was asked, because a page may wait for
the file to appear without returning to its event loop (a synchronous write past the blocking channel's size), where no
answer arrives to hand a turn on. It still takes the page's large turn, past the bound, so later reads and listings
wait in the page as before; it waits behind any call already waiting; and one page has at most 128 writes and 256 MiB
of them unanswered this way, past which a write waits its turn like any call.

**A file call has no time limit.** It waits for its disk, however busy the computer is, as a program's call waits on its
system. Giving up would be a wrong answer: the call may still be carried out, and an app told that its file could not be
opened or removed stops half way through its work. What ends one is its answer, or the page leaving. A lost message must not
hold a page for ever either, so every 15 seconds a page asks which of the calls it has waited that long for the browser still
has ([`file-calls-held.ts`](file-calls-held.ts)); one it does not have fails with `internal`, and is never sent again, since it may have been carried out.

A listing and a whole-file read or write can each cost the main thread a tenth of a second, so only two run at once
for one origin and the others wait their turn, while small calls go past them.

**A picked folder's calls have a line of their own.** A call keeps its turn until it settles, so reads on a network drive that no longer answers never give theirs back: such a drive stops its own
line, the picked folders', and that stays. A call on an open handle names no folder, so it is in the app's own line,
also for a file opened in a picked folder. What waits is counted in bytes over both lines, so an app that has 512 MiB of
writes waiting for such a drive is refused a write to its own files.

**What waits is bounded in bytes, not in number**, because a waiting call keeps its payload in the browser's process.
Each counts as a few kilobytes beside its data (a small view counts the whole buffer it keeps alive), and a call whose caller has stopped waiting leaves the line at once.

**A file open that waited longer than its page lived is refused.** An origin's handles are closed once, when its last
page goes, and nothing would close one opened after that. Every other call in line still runs, so what a page wrote
just before it closed is kept.

**The synchronous channel has no line**, and takes no turn, because the renderer is blocked until it is answered: a page has one such
call at a time, and only its main frame has the channel. A page that gets past its preload is not blocked, so that is checked
([`sync-turns.ts`](sync-turns.ts)): each answer carries a ticket, and only the call that shows it runs. Nothing is timed or
counted, so a page that waits for its answers is never slowed (ADR-0132 has the measurements).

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

### `door.*` ([`dispatch/door.ts`](dispatch/door.ts), [`door-validation.ts`](door-validation.ts), [`compat-validation.ts`](compat-validation.ts))

**A page door has no authority of its own.** `door.request` carries `{ door, method, args }` and `door.wait` carries `{ door }`, exact keys and nothing else: an origin, a caller or a deadline in
the payload makes it `invalid`. The handler is main's (`ctx.compat.doors`, read live like the rest of `ControlCtx`; with none it is `unavailable`), and it is handed tools
(`dispatch/page-tools.ts`) that act only as the origin of the sending frame: the ordinary code question (`use.request`), one call of a granted code (`use.call`), a revoke, the right to ask for a
payment (`acquirePayGrant`, as `orivon.pay` takes it), and a hold on the frame's question place for a notice shown instead of a question. A grant, a decline, a per-frame question lock and a
deadline therefore mean what they mean for `orivon.use`, and the question waits for the person: no clock of the browser cuts it. A notice is a question that was never put, so it has the
question's end and the question's marks: `noticeSignal` ends it when the page stops waiting, `decline` records the Not now the person's own would have (for the rest of the visit, while the page
is still on the origin), and `declined` says that a repeat would draw nothing, so a page cannot tell a window with no Account by how a repeat or a long wait ends. The reply carries the door's own
error code inside a successful control result, because the control error codes are a closed set. The page's side gives the call no budget (`NO_BUDGET`, see DESIGN.md): it ends when main answers,
the page withdraws it or the page leaves.

**`door.wait` is a long poll that main ends itself.** It answers the events owed to the sending page, or null. The wait is main's: it ends by main's own clock (the `timeoutMs` of the envelope is
never the length of a wait), when the tab starts another document or goes, or when the same tab starts another wait of that door. Only a tab's top frame may wait. The preload sends no abandon
message for it, and it stays on the control bucket. The events it answers are for the origin of the sending frame alone.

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
A frame has at most one question open: a `use.request` that would ask while its earlier one is unanswered is `limit` ([DESIGN.md](DESIGN.md)).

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

**The site's right to ask is drawn here and held by the host.** `grant` asks the person through the question `use.request` draws (one
question per frame at a time, an answer recorded only while the page is still on its origin) for the `request` group of `PAY_0_1`,
then checks it as a call of the module's one function, so a refusal, a Not now and a taken-back right all read `denied`. What it
returns holds the call's slot until the host releases it and aborts its signal when the right is taken back, so a sheet that is open is
withdrawn unconfirmed. Registering a provider for `PAY_0_1` would let `use.call` reach the code with no click, no tab and no sheet, so none is
registered and `use.request` hands out no handle for it.

### [`control-methods.ts`](control-methods.ts) and [`control-ctx.ts`](control-ctx.ts)

`control-methods.ts` is the closed set of method names `CONTROL_CHANNEL` accepts (`ControlMethod`,
`isControlMethod`). `control-ctx.ts` is what the channel reads, live, from the subsystem context
(`ControlCtx`). Both are re-exported by `ipc-validation.ts`, which keeps the payload shapes and their validators.

### [`sender-caller.ts`](sender-caller.ts) and [`page-leaving.ts`](page-leaving.ts): the page that asked

`senderCaller` builds, from the sending WebContents and never from a payload, what a question about a request needs to
know: the window holding the tab, whether the tab is still on the origin that asked, the contents the question is drawn in
and the `document` that asked, which keys what a page may join. `app.requestGrant` and `use.request` take it; `use.request`
records an answer only while `stillOn` holds when it arrives. `documentOf(sender)` is one signal per document of a tab,
ended by a commit of another document (an error page too, never a hash change), `render-process-gone` and `destroyed`; every control request is
held to it in `ipc.ts`, so a page that leaves ends what it asked.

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

**An extension frame may make `use.*` calls and nothing else.** `handleControlRequest` derives the caller from the sender frame
(`callerKeyFromSenderFrame`, else `extensionPrincipalOf` with the session's "this extension is loaded" predicate) and for an
extension principal refuses every method that does not start `use.`, as it refuses a frame it cannot attribute. The check that
a site's call comes from its tab's own session does not apply to an extension, which has no site. `dispatch/use.ts` never asks
the person for an extension: a code it holds no group of resolves `null`.

**`ipc.ts`'s dispatch functions take structural types, not `electron`'s**, so `ipc.test.ts` runs
the whole control channel under plain Node. `ipc.ts` imports no `electron` value: [`ipc-subsystem.ts`](ipc-subsystem.ts)
holds the production wiring (`brokerIpcSubsystem`, the real `MessageChannelMain`) and is the only file of the control channel's core that does; [`picker-dialog.ts`](picker-dialog.ts) is the OS picker's own `electron` file.

**Two call-rate budgets, both provisional (A38)** ([`control-limiter.ts`](control-limiter.ts)).
The control bucket covers every call that names a host, a grant or a new resource, `fs.userSelected` (it shows a
dialog) among them, and refuses at once. The handle-I/O budget, for calls on a socket, a stream or a worker the origin
already holds, paces instead; the wait and the debt are bounded. It is not an exemption: the in-flight cap bounds how
many run at once, not how often, and `close` and the `net.*` handle calls do not run under it at all (T11b).

**A file call has no rate** ([`file-calls.ts`](file-calls.ts)): the page holds its calls back until a turn is free, and
the broker keeps a line of its own, bounded by bytes. Why: [`DESIGN.md`](DESIGN.md).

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
only hold the slot and the port past the grant; `relay/tests/datagram.test.ts` pins all five
reasons. Datagrams go in batches: [`relay/DESIGN.md`](relay/DESIGN.md).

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
