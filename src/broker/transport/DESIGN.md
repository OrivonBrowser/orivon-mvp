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

**A page leaving ends what it asked, and no timer finds out.** [`page-leaving.ts`](page-leaving.ts) keeps one `AbortSignal` per document of a tab, ended by the tab's `did-navigate` (the main frame committed another document, a reload too),
`render-process-gone` and `destroyed`. `handleControlRequest` holds every request to it: `withTimeout` answers `closed` and aborts the `abandoned` signal handed to the dispatcher, which is the signal the router's call
and the Account's question are made with, and a dial or a `use.request` takes it into its `cancelled` signal. `did-navigate` is used and `did-start-navigation` is not, because a navigation that is cancelled or becomes a
download leaves the document in place; `did-navigate-in-page` (a hash change, a history step inside the document) is ignored for the same reason. A join of two requests (a connect or a notice that a second call waits behind)
is keyed by the document through `CodeGrantCaller.document`, never by the tab, so the page that replaced the one before is never joined to a call whose page is gone. A tab already closed gets an ended document, so a call that
arrives late never starts. A sender that cannot be listened to has a document that never ends, which is how a test's stand-in sender behaves.

**`pay.request` answers with the payment's id and the sheet opens after.** A call whose budget ends while the person reads the sheet
cannot be asked again unaware of it, and `pay.status` is a long poll on the id that the shell ends before the preload's budget does. A
missing host (`ControlCtx.payHost`) is `unavailable`.
