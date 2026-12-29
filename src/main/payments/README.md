# `src/main/payments/`: the facilitators a payment is planned over, what the person holds, and the executors that run a confirmed route

**What lives here.** The main-process side of a payment, below the sheet that shows it: the services the sheet and the runner read,
the facilitators, holdings and leg scores, and the executors that run a confirmed route (`executors/`). The money of a coin is its
installed Crypto's (`../wallet/crypto-money.ts`), the Account signs and the browser sends ([`DESIGN.md`](DESIGN.md)).

| File | Job |
|---|---|
| `payments-subsystem.ts` | `createPaymentsServices`, `paymentsSubsystem`, `paymentsServices()` |
| `facilitator-registry.ts` | `createFacilitatorRegistry`: the rows that are on, in the person's order; none in a private session |
| `payment-rules-store.ts` | `createPaymentRulesStore` |
| `payment-rules-settings.ts` | `createPaymentRulesSettings` |
| `holdings.ts` | `createHoldings`: the Ether and the pinned tokens read as `internal:payments` for the paying site |
| `runner.ts` | `createPaymentRunner`: carries a confirmed payment out leg by leg while the browser runs and takes it up again at the next launch |
| `runner-attempts.ts` | what the runner does with a leg whose beginning failed (end it, ask again, or park it until the person asks) |
| `runner-adopt.ts` | `tellExecutors`: at a launch, before any leg is carried on, every executor is told of the payouts and Bitcoin sends of the file (`adoptEnded`) |
| `runner-dismiss.ts` | `createDismiss`: the person's Dismiss of one entry |
| `runner-give-up.ts` | `createGiveUps`: the person's word on a payment that holds its address |
| `deadline-timer.ts` | the runner's clock: `afterMs`, a timer that never keeps the process alive |
| `runner-lapse.ts` | `createLapses`: the end of a payment parked before its signature at the deadline of its site, armed when the payment parks and cancelled when it goes on, is dismissed or the runner stops |
| `runner-watch.ts` | `createKeptWatch`: at the start of each launch and then every `WATCH_INTERVAL_MS` |
| `runner-problems.ts` | `problemsOf`: the payments listed as problems for the Health view and the panel |
| `runner-types.ts` | What `createPaymentRunner` is given (`RunnerDeps`) and what it offers (`PaymentRunner`, `BeginResult`) |
| `runner-files.ts` | `createFileNotes`: what the runner says of the file of payments in progress when it cannot use it or has set it aside |
| `pending-payments.ts` | `pendingPayments`: the stored payments that have a Bitcoin transaction the ledger of sends holds and no node showed, or that a node showed after the site was told the payment had failed (marked `late`), each as the site it was made for, the address its last step pays, the amount, the transaction and the address that sent it |
| `earlier-payments.ts` | `earlierPayments`: what the payment sheet says of those payments |
| `confirmed-payment.ts` | `confirmedPayment`, the only way to make what the runner's `begin` accepts |
| `leg-states.ts` | the states of a leg and the only moves between them (`step`) |
| `carried-legs.ts` | earlier legs through `PaymentCarry`; `leg-notes.ts`: a facilitator leg's members |
| `in-progress-model.ts` | the stored payment and leg |
| `in-progress-store.ts` | `<userData>/payments/in-progress.json`, written whole and atomically with every record it keeps and every key of the file it does not know |
| `prepare-later.ts` | what stands between a later leg and its signature |
| `address-wait-words.ts` | the panel's words for a held address: waiting for an earlier payment, or a site's request that waited for the person |
| `payment-holds.ts` | which transactions of a payment still hold its address as the nonce ledger knows them |
| `runner-site-holds.ts` | what a payment that stopped for its address remembers of what held it (a transaction, or a request of a site; in memory, as the hold is), and the two presses of Let go that stop waiting for a transaction a site sent (a pair like the two of a Dismiss: a second press made at once starts it over, and a first press is forgotten after `DISMISS_ARM_MS`) |
| `payments-view.ts` | the panel as plain data, and Orivon's own words for every reason a payment stops, among them a refund that waits for the Account its payment's key was made with |
| `payment-title.ts` | `titleOf`: what a stored payment is called in the panel |
| `dev-fake-executor.ts` | the test build's fake facilitators and executors (a Lightning leg among them, whose receipt is a preimage) and `__orivonDevPayments` |
| `kept-file.ts` | what the stores share: the entries an earlier version kept as text, where a file this build cannot use is copied or set aside (`copyVerified`, `moveAside`, `moveAsideKeeping`: a free name, or the copy of the same bytes already there), the byte order mark read past, repeated members, the copies listed oldest first (`oldestFirst`), and the fixed words a report is given (`keptWords`). A file past what a copy of this build holds (`MAX_FILE_BYTES`) is set aside under a name of its own without being read to compare it. Scan: [`../integrations/kept-list.ts`](../integrations/kept-list.ts) |
| `pay-request.ts` | `createPayRequests`: the gate a page's `orivon.pay` passes (and `beginInternal`, for a payment main built, and for the one `own` send of the wallet page), the sheet or the notice that stands in for it, and the status a page polls |
| `own-send.ts` | `createOwnSends`: the door the wallet page's send form starts a payment through (`../wallet/send-door.ts`) |
| `own-send-sheet.ts` | what an own send is to the sheet |
| `pay-offer.ts` | `readRequest`: what the browser alone reads of a request |
| `network-cost.ts` | `createPrices`: what the moves of a payment cost, as the active Crypto of the coin prices them (`cost`), or undefined when nobody can say |
| `payee-judge.ts` | `payeeJudge`: whether an address can be paid, as the active Crypto of its coin says (`recipient`), or nobody can say |
| `pay-records.ts` | `createPayRecords`: the payments pages asked for, each readable by its origin alone |
| `pay-sheet.ts` | `PaymentSheet`, the one call that shows the routes and settles when the sheet is closed: types only |
| `ask-payment.ts` | `createPaymentSheet`: plans the routes of an offer, keeps them ranked and drops those that would end after the request's deadline (a route of one leg by its expected time, a route with a later leg by its worst case), answers the sheet's select, waive (logged, through the console when no log was given) and pay (refused once the deadline passed), quotes again at Pay, has each later leg's facilitator answer for its payee, prepares the first leg (a first leg prepared for less than the payee is owed is not offered again) and hands the route and the deadline to the runner, says in the sheet's notice which assets cannot pay because of the network fee, or that no way is offered because the fee, or the code at the payee, could not be read (and logs the reason whenever a way is left out), holds the tab until the last leg's signature is asked |
| `ask-payment-spec.ts` | `specOf`: the confirmation spec the payment sheet is asked with (an own send is asked as `Your wallet`, `send <amount>`, with its rows: Amount, Paid to, Account, Answered by, Proof): who asks and for how much (read from the offer by the browser, never by the page), a Lightning-only amount written in satoshis, the Unprotected mark, and the sheet's frame |
| `payment-plan.ts` | `planRoutes`, `rankPlanned` and `sameSheet` |
| `payment-routes.ts` | the words of a row: the coins and the amount paid, fee, time, grade, rules |
| `install-payment-sheet.ts` | `createShellPaymentSheet`: the shell's window, the tab's slot and the confirmation sheet behind `PaymentSheet` |
| `pay-link.ts` | `createPaymentLinks`: a followed link, read by its scheme's active row (`link-answer.ts` checks it) and paid |
| `install-pay.ts` | `installPay`: wires the gate to the shell's tabs, the pop-up blocker's record of the person's input, the trust the tab's window reads and the question panel |
| `install-wallet-payments.ts` | `installWalletPayments`, which `index.ts` calls once the windows exist |
| `leg-scores.ts` | `createLegScores`: each leg's Web3 Score from the contracts its signatures are for |
| `channel-facilitators.ts` | `createChannelFacilitators` |
| `facilitator-channel.ts` | `createChannelFacilitator` |
| `executors/facilitator-channel.ts` | `createChannelExecutor`: signs Ethereum calls within the quote, or one Bitcoin deposit |
| `leg-names.ts` | the two spellings of a stored leg, each kept |
| `executors/facilitator-payout.ts` | how such a leg ends: a payout proved on the chain, an invoice by its proof |
| `executors/executor.ts` | `LegExecutor` (`start`, `advance`, `adopt`, `refund`, `abandon` on an executor that holds bytes to send, and `watch` on one whose failed legs keep a send to read the chain for), the words a Bitcoin send is ended or given up with (`SUPERSEDED_FAILURE`, `MAY_ARRIVE_FAILURE`), the `ending` code a leg keeps beside them, which is what a hold or a watch is keyed on (with the codes of endings an earlier version kept, told and never watched), `SUPERSEDED_CONFIRMATIONS` and `WATCH_INTERVAL_MS` (*provisional*, each), `LegState` (its `delivered` is what the leg put in the payee's or the next leg's hands, set by the executor when the leg is done), `ConfirmedLeg`, `LegError` |
| `executors/crypto-port.ts` | `createCryptoPort`: the `ChainPort` of every leg, read for the paying site |
| `executors/move-signer.ts` | A move priced and signed through its coin's Crypto |
| `executors/planned-steps.ts` | The fee of a step after one sent |
| `executors/chain-transfer.ts` | the sender of a transfer and of a deposit, over a `ChainPort` |
| `executors/unresolved-sends.ts` | `createUnresolvedSends`, shared by every executor that sends coins with no line (Bitcoin) |
| `executors/log-labels.ts`, `executors/payment-scope.ts` | `createLabels`, which names a send or a swap in a line of the log by a number of the launch |
| `executors/place-ledger.ts` | Ethereum nonces given out one at a time per paying address and chain, on the monotonic clock |
| `executors/place-holds.ts` | the hold every Ethereum leg keeps on its paying address from its signature until a block shows it |
| `site-nonces.ts` | `createSiteNonces`: the nonce ledger as a site's own Ethereum transaction takes it (for `../wallet/site-nonces.ts`) |
| `executors/ports.ts` | the ports an executor reaches the world through, so it runs under plain tests with fakes |
| `executors/expected-payout.ts` | what a leg must pay out, and to whom |
| `executors/router-ports.ts` | the ports over the router's internal door and the light client's proven read |

**What it depends on.** `src/payments/` (the planner and a transfer's rules), the money of the installed Cryptos (`../wallet/crypto-money.ts`), the router's internal door, the wallet's readers (`../wallet/wallet-readers.ts`), the operation score lookup (`../browsing/operation-score.ts`), and the reader of the
integrations stores' files (`../integrations/stored-file.ts`), which the rules file is read through, the scan that keeps what a file's lists hold and this build cannot read (`../integrations/kept-list.ts`, `../integrations/unread-rows.ts`), `src/standards/decoders/hidden-characters.ts` (which characters a request's reference may not hold), and `src/broker/adapters/atomic-write.ts` (the rules file).

**What it must never import.** A site's grants: everything here runs as `internal:payments`, and a page can neither name that principal nor reach an
executor, and it never reads `symbol()` or `decimals()` from a chain.

**Tied to Electron?** Mostly not: the services, the registry, the holdings and the executors are plain TypeScript over injected ports. Only
`payments-subsystem.ts` reads the process (`ctx`).

**Why it is so** is in [`DESIGN.md`](DESIGN.md): read it only when changing a decision there.
