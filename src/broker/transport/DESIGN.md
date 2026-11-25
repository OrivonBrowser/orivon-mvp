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

**A body is ended the same way whoever ends it.** Once the slot holds the body, a revoked grant, an ended session, the body's own end or failure, the page closing its side of the port and a port that could not be delivered all run one function: the pump stops (sending the page the reason, unless it left), the read is aborted, the port closes and the place is freed. Only a page's credit is read from the port; a body has no write half, so anything else a page sends there is ignored. The id that tags the port names no handle of the table: it is minted for the delivery, and the page that was handed the port is the only one that sees it.

**A body that fails tells the page the code the reader gave it and the reader's own platform code, and nothing else.** The pump's default takes a platform code from the error's errno, which for an error of the browser's closed set would send the code itself as one; `fetch.open` supplies its own, so a raw error from below the reader is `internal` with no detail.

**A byte range is checked here because the reader sends it as written.** `isFetchOpenParams` takes one range of the forms HTTP defines and nothing else (no list, no spaces or control characters, numbers of at most fifteen digits), so the text that becomes a request header is never a page's free text. The address is judged by the reader; only its length is bounded here.
