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
[`file-turns.ts`](../../shared/file-turns.ts)): a call that waits there has sent no message and its time has not
started. The broker's line is the defence against a page that gets past its preload.
A whole-file write (`fs.writeFile`) is the exception: it is sent in the turn it was asked, because a page may wait for
the file to appear without returning to its event loop (a synchronous write past the blocking channel's size), where no
answer arrives to hand a turn on. It still takes the page's large turn, past the bound, so later reads and listings
wait in the page as before; it waits behind any call already waiting; and one page has at most 128 writes and 256 MiB
of them unanswered this way, past which a write waits its turn like any call. Its time limit is as many times longer
as the large calls sent ahead of it would have taken.

A listing and a whole-file read or write can each cost the main thread a tenth of a second, so only two run at once
for one origin and the others wait their turn, while small calls go past them.

**A picked folder's calls have a line of their own.** A call keeps its turn until it settles, also after its caller
stopped waiting, so reads on a network drive that no longer answers never give theirs back: such a drive stops its own
line, the picked folders', and that stays. A call on an open handle names no folder, so it is in the app's own line,
also for a file opened in a picked folder. What waits is counted in bytes over both lines, so an app that has 512 MiB of
writes waiting for such a drive is refused a write to its own files until they give up.

**What waits is bounded in bytes, not in number**, because a waiting call keeps its payload in the browser's process.
Each counts as a few kilobytes beside its data (a small view counts the whole buffer it keeps alive), and a call whose caller has stopped waiting leaves the line at once.

**A file open that waited longer than its page lived is refused.** An origin's handles are closed once, when its last
page goes, and nothing would close one opened after that. Every other call in line still runs, so what a page wrote
just before it closed is kept.

**The synchronous channel has no line**, and takes no turn, because the renderer is blocked until it is answered: a page has one such
call at a time, and only its main frame has the channel. A page that gets past its preload is not blocked, so that is checked
([`sync-turns.ts`](sync-turns.ts)): each answer carries a ticket, and only the call that shows it runs. Nothing is timed or
counted, so a page that waits for its answers is never slowed (ADR-0132 has the measurements).
