# `src/main/payments/`: the facilitators a payment is planned over, what the person holds, and the executors that run a confirmed route

**What lives here.** The main-process side of a payment, below the sheet that shows it. `payments-subsystem.ts` builds the services the sheet
and the runner read (`paymentsServices()`): the facilitators the person has on, the assets the planner may ask quotes for, the person's
holdings, and the executor of a facilitator's legs. `facilitator-registry.ts` turns the registry's rows of the payment type that are on, in
the person's order, into facilitators made for the paying site. `direct-transfer-source.ts` is the built-in direct transfer: its row
(`builtin:direct-transfer`, "Direct transfer (built in)"), appended to [`../integrations/builtins/index.ts`](../integrations/builtins/index.ts), and the
facilitator of [`../../payments/facilitators/direct-transfer.ts`](../../payments/facilitators/direct-transfer.ts) over that site's reads.
`thorchain-source.ts` is the built-in THORChain: its row (`builtin:thorchain`, "THORChain (built in)") and the facilitator of [`../../payments/facilitators/thorchain.ts`](../../payments/facilitators/thorchain.ts) over the node standard and that site's Ethereum reads.
`uniswap-source.ts` is the built-in Uniswap row (`builtin:uniswap`, "Uniswap (on-chain)"), appended the same way, and the facilitator of
[`../../payments/facilitators/uniswap.ts`](../../payments/facilitators/uniswap.ts) over that site's reads, which include the one `eth_call` that prices a swap, read through the light client's proven read.
`holdings.ts` asks the wallet's one balance reader for the first Account's balances, the pinned tokens included. `leg-scores.ts` rates the legs of the routes the planner composed. `executors/` holds the
executors of the direct transfer, of the Boltz swap, of THORChain and of Uniswap and the ports they reach the world through. `boltz-source.ts` is the Boltz facilitator's row and source, and `swap-store.ts` keeps the swaps it made, so a refund survives a restart. A payment integration the person installed is a facilitator too: `channel-facilitators.ts` makes one from each of the registry's installed payment rows and asks it through the router's internal door as `internal:payments` for the paying site, `facilitator-channel.ts` is the adapter that holds the quote and the steps in memory between the sheet and the executor, and `executors/facilitator-channel.ts` signs the steps it returned and calls a leg done only on a receipt that shows the output token paid to the destination.

| File | Job |
|---|---|
| `payments-subsystem.ts` | `createPaymentsServices`, `paymentsSubsystem`, `paymentsServices()`, and `providePaymentsEnvironment`, which `src/main/index.ts` calls once the shell exists with the test-network setting and the light client's host |
| `facilitator-registry.ts` | `createFacilitatorRegistry`: the rows that are on, in the person's order; none in a private session |
| `direct-transfer-source.ts` | the direct transfer's row and `FacilitatorSource` |
| `payment-rules-store.ts` | `createPaymentRulesStore`: the rules a person sets per payment type, kept in `payments/rules.json` of the profile folder (memory only in a private session), and `parseRule`, which reads a rule back with only the fields this build knows; a file this build cannot use as a whole is copied beside itself and left as it is (only bytes that are not JSON, once copied, start the rules over), and a change then answers `not-saved` |
| `payment-rules-settings.ts` | `createPaymentRulesSettings`: what the Integrations page may do with the rules, the store's checks plus the ones that need the browser's facts (a rule can name only a facilitator that has a row and a shielding protocol a facilitator that is on offers) |
| `thorchain-source.ts` | THORChain's row and `FacilitatorSource` |
| `uniswap-source.ts` | Uniswap's row and `FacilitatorSource`: a coin and the pinned tokens, never the wrapped coin |
| `facilitator-uses.ts` | `ETHEREUM_USES` and `BITCOIN_USES`: the codes the rows of the built-in facilitators say they use, which the Uses line of their rows and the Health view read |
| `holdings.ts` | `createHoldings`: the Ether and the pinned tokens read as `internal:payments` for the paying site, and the Bitcoin a payment can spend (the coins of the receive address it pays from, of its change address and of the addresses the wallet took for the person's own receiving, a Boltz refund's, each holding with the coins it is made of); `firstHoldingsAccount` picks the Account the popover shows first; `mainAccountName` names the Account that answers for a code, which a Boltz swap keeps |
| `runner.ts` | `createPaymentRunner`: carries a confirmed payment out leg by leg while the browser runs and takes it up again at the next launch, and never begins again a leg whose record says it sent a step; it re-exports the names of `confirmed-payment.ts` |
| `runner-attempts.ts` | what the runner does with a leg whose beginning failed (end it, ask again, or park it until the person asks), and which ended records stay until the person dismisses them |
| `runner-give-up.ts` | `createGiveUps`: the two presses of Dismiss on a payment that holds its address, and the person's word on a payment stuck behind a missing transaction, acted on after the leg's next step: it lets go of the address and never of the payment |
| `runner-problems.ts` | `problemsOf`: the payments the runner lists as problems for the Health view and the panel (a parked leg, a failed leg with a reason that is a fault, a slow payment, a record that could not be read); a first leg that ended for want of its address is no problem, its record tells the person |
| `runner-types.ts` | What `createPaymentRunner` is given (`RunnerDeps`) and what it offers (`PaymentRunner`, `BeginResult`); `runner.ts` re-exports them |
| `confirmed-payment.ts` | `PaymentPlan`, `ConfirmedPayment` and `confirmedPayment`, the only way to make what the runner's `begin` accepts (a Lightning invoice in the all-capitals form of a QR code is kept in lower case), and `isConfirmedPayment`, which `begin` asks |
| `leg-states.ts` | the states of a leg and the only moves between them (`step`), and `eventForPhase`, which turns an executor's phase into a move |
| `in-progress-model.ts` | the stored payment and leg, and the strict reading of the file (untrusted input; a record that does not fit is kept as text, a THORChain leg's swap included) |
| `in-progress-store.ts` | `<userData>/payments/in-progress.json`, written whole and atomically; no folder, no file |
| `prepare-later.ts` | what stands between a later leg and its signature: the earlier leg's delivery, a new quote, the rules of now, the facilitator's `prepare` held to what the payee is owed (a refusal of the payee itself ends the leg as a failed check, never retried, while a failed read of the chain for it is), and the checks a leg that waited for its signature meets again |
| `payment-holds.ts` | which transactions of a payment still hold its address as the nonce ledger knows them, which one it was let go of, and the earlier transaction of an ended leg that no block shows: what the panel words and what a Dismiss may let go, and the transaction of a site that a payment stopped for, which a Let go may let go |
| `runner-site-holds.ts` | what a payment that stopped for its address remembers of what held it (in memory, as the hold is), and the two presses of Let go that stop waiting for a transaction a site sent (a first press is forgotten after 30 seconds) |
| `payments-view.ts` | the panel as plain data, and Orivon's own words for every reason a payment stops, among them a refund that waits for the Account its swap was made with, by name |
| `dev-fake-executor.ts` | the test build's fake facilitators and executors (a Lightning leg among them, whose receipt is a preimage) and `__orivonDevPayments`, which starts a payment over them |
| `swap-store.ts` | `openSwapStore`: `<userData>/payments/boltz-swaps.json` (version 2; version 1 is read as it is), the swaps a Lightning payment made, each with the name of the Account its refund key is of (a swap kept without one is read without it, and its refund line names no Account), the fresh address of the person's own that its refund pays with the path it is derived at (`update` keeps it once, when the refund falls due; a record with none refunds to the address that funded its lockup), and the next refund key index; a swap is written before the person is asked to lock coins, and the index is written before it is handed out. A file it could neither read nor set aside is left as it is and never written over: the store is `blocked()` and is read again at most once a minute, a report note says so, a swap that is due for a refund names that cause, and no swap starts until it can be read |
| `boltz-source.ts` | the Boltz row (`builtin:boltz-swap`, "Boltz (built in)") and the `FacilitatorSource` of [`../../payments/facilitators/boltz.ts`](../../payments/facilitators/boltz.ts) over that site's reads, with the wallet's refund keys and the swap store; it takes no address for the refund, which is chosen when the refund falls due |
| `pay-request.ts` | `createPayRequests`: the gate a page's `orivon.pay` passes (and `beginInternal`, for a payment main built), the sheet or the notice that stands in for it, and the status a page polls |
| `pay-offer.ts` | `readOffer`: a request read into what the sheet shows (each way to be paid with its checked address and invoice) and the `PaymentAsk` planning reads |
| `pay-records.ts` | `createPayRecords`: the payments pages asked for, each readable by its origin alone, with the caps on records and long polls |
| `pay-sheet.ts` | `PaymentSheet`, the one call that shows the routes and settles when the sheet is closed: types only |
| `ask-payment.ts` | `createPaymentSheet`: plans the routes of an offer, keeps them ranked and drops those that would end after the request's deadline (a route of one leg by its expected time, a route with a later leg by its worst case), answers the sheet's select, waive (logged, through the console when no log was given) and pay (refused once the deadline passed), quotes again at Pay, has each later leg's facilitator answer for its payee, prepares the first leg (a first leg prepared for less than the payee is owed is not offered again) and hands the route and the deadline to the runner, says in the sheet's notice which assets cannot pay because of the network fee, or that no way is offered because the fee, or the code at the payee, could not be read (and logs the reason whenever a way is left out), and holds the tab until the last leg's signature is asked |
| `payment-plan.ts` | `planRoutes`, `rankPlanned` and `sameSheet`: the routes of an ask over the services, the Ether a payee's code asks for, read before Pay (`payeeHasCode`), the assets whose routes were held back for the network fee alone (`feeShort`), the rules applied or set aside once, and whether a new quote still shows what the person saw |
| `payment-routes.ts` | the words of a row: the path of the coins, fee, time, grade, the rule line, what a rule a route breaks says, and each leg's custody and "if it stops" lines |
| `install-payment-sheet.ts` | `createShellPaymentSheet`: the shell's window, the tab's slot and the confirmation sheet behind `PaymentSheet` |
| `compat-webln.ts` | `createWeblnCompat`: `window.webln.sendPayment` read as a payment: the invoice decoded and checked here (network, amount in whole satoshis, time left for a lockup to confirm), the ask built from the invoice's own amount, the gate entered through `beginInternal`, and the preimage checked against the invoice's payment hash before the page is told |
| `pay-link.ts` | `createLinkPayer`: a payment that main builds for a `bitcoin:` link, shown in the same sheet as a page's `orivon.pay`, with no page waiting on the answer |
| `install-pay.ts` | `installPay`: wires the gate to the shell's tabs, the pop-up blocker's record of the person's input, the trust the tab's window reads and the question panel, and publishes `ctx.payHost` |
| `leg-scores.ts` | `createLegScores`: each leg's Web3 Score from the contracts its signatures are for, and the route's weakest-leg score; `legSubject`, `legSubjects` |
| `channel-facilitators.ts` | `createChannelFacilitators`: a facilitator for each installed payment row (never a built-in one) while the browser can check a receipt, the assets a row can start a route from, and the steps and status the executor asks for |
| `facilitator-channel.ts` | `createChannelFacilitator`: the quote carries a pair and an amount, `prepare` the destination and refund address, and every answer is read as untrusted; a refused answer strikes the integration with fixed words |
| `executors/facilitator-channel.ts` | `createChannelExecutor`: re-reads the steps against the quote, signs them through the Account, broadcasts itself, and ends the leg only on a verified receipt of the output token to the destination and, for a payout the facilitator names, only when it carries the person's deposit |
| `executors/facilitator-payout.ts` | what a payout must show to count for a leg: the Transfer of the output token to the destination from a contract the quote named, and the deposit's id in a log that contract wrote or in the transaction's input |
| `executors/executor.ts` | `LegExecutor` (`start`, `advance`, `adopt`, `refund`, and `abandon` on an executor that holds bytes to send), `LegState` (its `delivered` is what the leg put in the payee's or the next leg's hands, set by the executor when the leg is done), `ConfirmedLeg`, `LegError` |
| `executors/direct-transfer.ts` | `createDirectTransferExecutor`: dispatches a leg to the Ethereum or the Bitcoin half |
| `executors/ethereum-transfer.ts`, `executors/bitcoin-transfer.ts` | the two halves: the checks before a signature, the signature, the held bytes, and what done means |
| `executors/boltz.ts` | `createBoltzExecutor`: checks the kept swap against the leg, locks the exact amount to the swap address, watches the service's word and the chain, ends on the preimage (before the time lock passed or after), never fails a leg whose lockup may be locked for a missed read, never settles the swap of a lockup of which a send was recorded (at the refund height it sends nothing, since the invoice has lapsed and a late lockup would lock coins for nothing, reads the node at every step, and the swap address only when the node does not know the lockup, opens the refund only once a block has the lockup (the node counts a confirmation, or the swap address lists it with a block's height; bytes alone show none), and gives the leg up as `failed` only `MEMPOOL_GIVE_UP_MS` after the later of the last send and the last time a read found it, after which the swap is kept but Orivon no longer watches it), and takes the coins back through the refund leaf once the time lock has passed, signed with the key the swap was made with. The address it pays is chosen then: the one kept with the record, else a fresh address of the person's own that it asks the wallet for right before the signature, with a deadline and the leg's signal, and keeps in the record first (the wallet makes and spells the address and the executor checks it before the wallet keeps the index; the wallet's signer proves it is the Account's own by its path), else, when the wallet gives none, the address the wallet pays from, with a line in the log that names the address paid and why |
| `executors/boltz-ports.ts`, `executors/boltz-router-ports.ts` | the chain reads, the service's status and the refund signature the Boltz executor needs, and the ports over the router's internal door (`BTC_NET_0_1`, `BOLTZ_NET_0_1`, `BTC_0_1`) that fill them |
| `executors/nonce-ledger.ts` | Ethereum nonces given out one at a time per paying address and chain, on the monotonic clock, and the hold that keeps a payment from the same address waiting while one is signed or sent and not in a block: what a hold is for, how a waiting payment asks the chain whether it is over, the number a leg is stuck behind, and the person's word to let one go |
| `executors/ethereum-holds.ts` | the hold every Ethereum leg keeps on its paying address from its signature until a block shows it, and the hold of an earlier transaction of a leg: how they are taken, renewed after every step, restored at a restart and let go, and how a gap is noticed |
| `site-nonces.ts` | `createSiteNonces`: the nonce ledger as a site's own Ethereum transaction takes it (provided to the wallet's door, `../wallet/site-nonces.ts`): waits for the payments of the address, names the nonce after the floor, holds the address while the person decides and from the signature until a block has the nonce or the node knows none of the transactions signed at it, keeps every transaction signed at one nonce, and takes the nonce only for bytes the network took |
| `executors/uniswap.ts` | `createUniswapExecutor`: prices again, lets Permit2 take exactly the cap when the input is a token, and signs the router call |
| `executors/uniswap-ports.ts` | `createCallPort`: `eth_call` through the light client's proven read for the paying site; an answer it did not prove is no answer |
| `executors/ports.ts` | the ports an executor reaches the world through, so it runs under plain tests with fakes |
| `executors/router-ports.ts` | the ports over the router's internal door and the light client's proven read |
| `executors/thorchain.ts` | `createThorchainExecutor`: the checks after Pay (the vault only as two operators name it), the deposit of either chain, and the wait for the payout |
| `executors/thorchain-bitcoin.ts`, `executors/thorchain-ethereum.ts` | the two deposits: the vault first and one data output with the memo for Bitcoin; `depositWithExpiry` on the pinned router, and for a token an exact allowance signed with it and sent first, for Ethereum |
| `executors/thorchain-outbound.ts` | what makes a swap done or refunded: the destination chain showing the payout (or the refund), tied to the deposit by its memo, and not undone by a bounce the router wrote |
| `executors/thorchain-state.ts`, `executors/thorchain-ports.ts`, `executors/thorchain-router-ports.ts` | the state a THORChain leg keeps, the ports it adds to a payment's, and their wiring over the node standard |

**What it depends on.** `src/payments/` (the planner and the direct transfer), `src/wallet/` (the pinned tokens, the encoders, the readers of a
signed transaction and of a PSBT), the router's internal door, the wallet's readers (`../wallet/wallet-readers.ts`), the operation score lookup (`../browsing/operation-score.ts`), and the reader of the
integrations stores' files (`../integrations/stored-file.ts`), which the rules file is read through, and `src/broker/adapters/atomic-write.ts` (the rules file).

**What it must never import.** A site's grants: everything here runs as `internal:payments`, and a page can neither name that principal nor reach an
executor, and it never reads `symbol()` or `decimals()` from a chain.

**Tied to Electron?** Mostly not: the services, the registry, the holdings and the executors are plain TypeScript over injected ports. Only
`payments-subsystem.ts` reads the process (`ctx`).

## Design notes

**A page's payment passes one gate, in this order** (`pay-request.ts`). The person's input is read and spent the moment the call arrives, before anything is awaited, so
a pop-up in the window of the question or the trust read cannot take the same click; a call refused before any sheet is shown, unless the person turned it down, gives the click back, so a page that falls back to opening a window on it may. The sender is a normal tab showing a secure page
(an app's hidden child host is not a tab, and a plain-`http:` page is not secure: each is answered `unavailable` with no question and no sheet). Then the request reads, the tab has no sheet open
(`limit`), the browser saw a click or key press in that tab (`denied`: one input, one sheet), and the site holds its right to ask.

**The payment belongs to the document that made the call.** From the moment the call arrives (before anything is awaited) until the sheet is answered, the gate watches the tab for a main-frame commit of another document (`watchDocument` in `install-pay.ts`: `did-navigate`, which a reload is and a hash change or `pushState` is not, and the tab's contents going). A commit ends the call `closed` with no sheet, answers a payment already begun like one the person turned down (`denied`), and withdraws a sheet that is open. A script that reloads its own tab from a checked source and asks at once is caught by this, whichever of the trust reads below the commit lands in. `window.webln.sendPayment` and a `bitcoin:` link enter the same gate through `beginInternal` and are held to it too.

**A page whose files nothing checked reaches the sheet, marked.** The trust of the tab is read twice, once as the call arrives (before anything is awaited) and again once the person has answered the question, and either read saying unprotected marks the sheet, so a page cannot clear the mark by what the tab shows when the second read is made. Each read asks whether an unprotected mount served the document the tab shows, an `https:`
name loaded through its `content.http` record. That is read from the record the tab keeps of the document, and the records of the other tabs of its session at that origin, which the verifier's own word on its answers fills (`../verifier/document-loads.ts`), so the site's mount being made again cannot undo it; a tab with no record goes by the mount, through the trust of that tab,
`servedUnprotected` in [`../browsing/site-trust.ts`](../browsing/site-trust.ts); a trust that cannot be read counts as unprotected. The result goes to the sheet as `PaymentSheetInput.unprotected`. The sheet
(`ask-payment.ts`) sets `unprotected` on its spec and draws the page at the risk of a rule set aside, so the confirmation sheet shows the red Unprotected mark the address bar uses, a line saying the files came from a server nothing could check, a red risk word and stripe, and a Pay that takes two presses. The person decides. The two presses are
*provisional*: no owner decision sets them beyond reading the mark's red as a red sheet. The call is checked to be still wanted and the tab still on the page after each wait, so a page that has left meanwhile
is shown no sheet. A payment main builds for the page, `window.webln.sendPayment` and a `bitcoin:` link the person follows (`pay-link.ts`, through `beginInternal`), passes this gate and takes this mark too: a link on an unprotected page opens the marked sheet at once, since a link carries no right of a site to ask. The call then answers with the payment's id and the sheet opens after it, so a page whose call timed out cannot ask again unaware of the first sheet.
The input is the browser's record of what reached the tab, never `navigator.userActivation`, which the page can rewrite in its own world.

**Every payment that ends unpaid before the person confirmed a route ends `denied`**, whether they closed the sheet, nothing could pay it or
the window is private, and a page reads `asking` until then. A route the person confirmed reads `paying`, then `paid` with a receipt main
checked, or `failed`. An id that is unknown, another origin's or no longer kept reads as a payment that ended unpaid, so a stranger learns
nothing from asking. Where there is no sheet to show, the person is told so and the payment ends the same way. The kept records and the long
polls are capped per origin (*provisional*: no owner decision sets the numbers).

**A fiat price is offered in a dollar coin only.** The ask carries a way to be paid when its asset is the unit of the price, or when a dollar
price is paid in USDC (one to one, *provisional*); any other fiat price waits for a price source, so such a way is read and kept for the sheet
but not planned.

**The principal.** `internal:payments` is on the internal list (`src/broker/policy/principal.ts`) and is never parsed from a frame or a
payload. The wallet answers it as it answers a site, with the main address, only for a call made through `callInternal` that names the tab it
serves (`InternalCallOptions.sender`); the confirmation sheet then names the site that is paid and never the browser. Every call the ports
make passes `onBehalfOf` set to the paying site's origin, so the tracker names who caused it and the router meters it against that site.

**A route is the person's, and the executor takes only a confirmed one.** `start` takes a `ConfirmedLeg`, which only `confirmedLeg()` makes
and which carries a symbol no message or file can carry. No control method reaches an executor. Before the Account is asked, the executor
checks the decoded recipient and amount against the leg, refuses the zero address and any pinned token contract as the recipient, and
reads the signed bytes again before keeping them.

**Quote and prepare are split.** `quote` carries the pair and the amount and reads the chain and the going fee; it tells nobody who pays or
who is paid, and it serves the ranking and every draw of the sheet. `prepare` runs after Pay (locally for the direct transfer, sending nothing),
and a prepared leg that differs from the one shown in a fee, an amount or a contract draws the sheet again and waits for a new Pay. What the payee is owed holds at the
first leg as at every other: a first leg prepared for less than the next leg takes in (or, for a route of one leg, than the output the person confirmed) is not drawn again
as the quote but read again as a changed price, so a second Pay never starts a payment that pays the payee less. A facilitator may also answer for a payee before it is
prepared (`checkDestination`, sending the address to no service), and Pay asks it for every later leg first, so a payee a later leg would refuse (a contract that cannot take
THORChain's Ether, the zero address, a token contract) is refused while nothing has moved.

**The payment sheet keeps its rows in main.** The sheet's page is sent text and opaque row ids (`r1`, `r2`, ...) and answers with one of
those ids; a press for any other id, for a row main dimmed or for a row other than the selected one is dropped. A dimmed row can be selected
only after `Pay without the rule this once`, which is its own message: main logs it, ranks the routes again with that rule left out and keeps
that fact with the payment, and the person's rules are never changed. A quote that comes within half a minute of its end is asked again at
Pay, and what the person pays is the sheet that was shown last: any change of the row, the rules or the price draws the sheet again and
starts its guard over. A rule set aside once makes the press a double press. Each leg's signature is a sheet of its own (`Step 1 of 2: sign
the swap`, from the payment that holds the tab and only while one of its legs is asked: a leg of another payment asked over that tab carries no step line), asked by the runner with the facts of its bytes; the tab is held for the payment from Pay to the last leg's signature, so a
request the page raises meanwhile is asked after the route, never as one of its steps. Nothing the page does ends the hold: a navigation
cancels the requests it had made, a request it raises afterwards is held in turn, and a payment parked for its signature keeps the tab, so no
sheet of the page can be asked ahead of a leg's. The sheet is not drawn again over a document that replaced the asking one, and each sheet of a
held tab returns the keyboard to the window's chrome when it closes, so the page's focus events tell it nothing of the legs.

**A row ends at the shortened destination address.** The last leg pays the address the accept names (an invoice, for Lightning) and an
earlier leg pays the person's own address; the full address is under Details, and the asker appears in the header alone.

**A token is a row of the pinned table, never a contract a page named.** An accept asset is a symbol (`USDC`, `USDC@sepolia`); the table gives
the contract and the decimals. An address, a lower-case symbol or a token not in the table is no asset and gets no route.

**A swap through Uniswap is one router call, and an allowance is never more than the cap.** The leg's `input` is the most the person agreed to pay (the quote
plus 0.5%) and its `output` is exactly the amount the payee is owed. A coin is wrapped inside the call and the unused part comes back to the payer in the same
call. A token first lets Permit2 take exactly the cap and Permit2 let the router take it until the quote ends: two transactions that `start` signs, sends and
waits for in turn (each is confirmed by the person and harmless to repeat, since one is made only when the chain shows the allowance short), so a nonce is
never read before the previous transaction is mined. Only the router call is held unsent, so a restart cannot sign the value-moving transaction twice. The
cap is not max: Permit2's allowance to the router ends with the quote, and what a swap leaves of the token's allowance to Permit2 stays until it is spent or revoked. The executor prices again before it signs and refuses a price
above the cap the person confirmed; when the price is lower now, the wrap, the allowances and the router call's limit are that price and its 0.5%, never the older cap. Both executors share one nonce ledger, so a payment of Uniswap and a direct transfer from one address never sign the same nonce.
The quote and the allowances a swap is capped by are read through the light client's proven read and never through the router's order of nodes, so a node the person put above the light client cannot choose what the swap may spend: an answer the client did not check gives no quote.

**Test networks.** A Sepolia asset gets a route only while the developer setting `developer.ethTestnets` is on, and only when the wallet's Ethereum
reads answer on Sepolia, because the transaction is signed for the chain the wallet reads. A route on any other chain than the wallet's is not offered.
The wallet's chain, nonce and fee reads and its signing are for mainnet, and no shipped setting points them at Sepolia, so a build as shipped
offers no Sepolia route; a test build reaches one through the test seam for the Ethereum node (`ORIVON_TEST_ETH_RPC`). The holdings of a network the wallet's reads are not on are not read, and
the log says so in constant words, so orivon://report tells a holding not read from none held.

**Fee bounds (provisional).** No route is offered above 500 sat/vB or a `maxFeePerGas` of 500 gwei. The Bitcoin fee the executor accepts is the
PSBT's own inputs minus outputs, with every input amount proven by its previous transaction; a node's figure is never shown. A season of real fees
would settle the bounds.

**A route is offered only when what the person holds also covers the network fee.** A facilitator never sees the holdings, so a leg states what the network will charge for it
(`Leg.network`: a Bitcoin rate and the size of a memo output, or an amount of gas in the asset the gas is paid in), and `composeRoutes` holds the route back after the quotes return
when the holding covers the input and not the charge of every leg on top (`fundingOf` in [`../../payments/network-fee.ts`](../../payments/network-fee.ts)). The person holds the gas of a later
leg in that leg's own asset, with a margin above the fee read at plan (below), beside the first input where they share one, because what an earlier leg delivers is the input of the next and no more.
The Ether and the tokens counted are those of the one address every Ethereum executor pays from, the first address of the main group (`ethereumPaying` in `holdings.ts`), since an executor pays from that address
alone and compares its balance there at its turn: Ether at another of the person's addresses is not counted, and what an earlier leg delivers goes to the paying address. Only the browser's own facilitators
state one: the wire reading of an installed facilitator's quote carries none, and the adapter of an installed row (`facilitator-channel.ts`) states the gas of its steps itself from the
person's node (`ethereumFees`), and states none, so the leg is not offered, while that fee cannot be read or is above what the browser pays. A Bitcoin leg is checked by the wallet's own coin
selection (`selectSpend` in `src/wallet/btc/btc-build.ts`) over the coins the holding carries, at the quote's rate rounded up to a whole satoshi per virtual byte and with the payee priced as the
largest output, a Taproot one; the executor's `signPayment` asks the same selection of the coins it reads, at the exact rate and with the real payee, so it never refuses a payment the sheet offered,
and the 25 funding transactions and 100 inputs of `buildableCoins` bound both alike (a test pins the boundary). A Bitcoin leg after the first is priced from the coins it will spend: the coin an
earlier leg delivered and the coins the person already holds. The build refuses coins at addresses of both kinds, so a holding made of both has no coins to price and is not offered a Bitcoin payment.

**The Ether a leg reserves is the most its executor would ever sign.** The rule is one function, `gasReserve` (`../../payments/gas-reserve.ts`; its figures are in `../../payments/fees.ts`), and is
*provisional*: a season of real payments would settle the caps. Nothing is sent to a node about a payment before the person presses Pay, so the planner never estimates a payment's gas: it reserves the
cap each executor signs under, at the fee cap, and the executor, which estimates after Pay, refuses before any transaction of the leg (an allowance included) when what the paying address holds does not
cover the whole leg at what it will sign. A way to pay that was offered is therefore refused at Pay for its fee only when the fee has risen since, and no allowance or step is paid for when the leg cannot be finished. The planner reserves a leg
after the first at a margin above the fee it read (`LATER_LEG_FEE_MARGIN_PERCENT`, 50 percent and *provisional*: the legs before it take from a minute to an hour or two, and `fees.ts` gives the reason), for
Ether and for Bitcoin, and the leg's executor accepts any fee its balance covers, so a rise within the margin is paid; above it the payment is parked, not ended (`fee-not-covered`, below), and the first
leg, refused before anything has moved, is reserved at the fee as read. What each row signs, and what the planner reserves:

| Leg | The planner reserves, on top of the input, at the fee cap | The executor signs, and requires before the first transaction |
|---|---|---|
| Ether to an account | 26,250 gas (21,000 and a quarter) | The node's estimate and a quarter more, never above 150,000 |
| Ether to a contract | 150,000 gas, for the route of one leg to a payee whose code the person's node shows (a payee that cannot be read is reserved as a contract) | The same estimate and quarter, up to 150,000 |
| A token to the payee | 150,000 gas, the cap of a transfer | The same, from the same estimate |
| Uniswap, paid in Ether | 700,000 gas, the cap of the router call | The call's estimate and a quarter more, up to 700,000, simulated at its turn |
| Uniswap, paid in a token | 700,000 gas and 150,000 for each of the two allowances, even when the allowances are already given | The swap is capped at 700,000 and each allowance still missing at 150,000, all of it required before the first allowance is sent |
| Boltz lockup | A Bitcoin leg at the rate the quote read | The same selection, at the rate it reads |
| THORChain, from Ether | 250,000 gas for an Ether deposit, 320,000 for a token deposit and its allowance | The deposit's estimate and a quarter more, up to 250,000, and the allowance |
| THORChain, from Bitcoin | A Bitcoin leg at the higher of the wallet's rate and the vault's, rounded up, with the 80-byte memo output the deposit may carry | The same selection, with the memo it builds |
| An installed row | 500,000 gas for each transaction it signs, only while the fee can be read | 500,000 gas for each step, all required before the first is sent |

The payee is known to the planner only through the offer. The one read made for it before Pay is the code at its address (`eth_getCode`, which carries the
payee's address and not the paying address or the amount), asked once for each asset the payee is paid in, through the light client's proven read on the network that asset is on (a payee paid on Sepolia is read from Sepolia's own servers, a payee paid on mainnet from the servers of row 4 of `docs/privacy/outbound-requests.md`), and only for a route whose last leg is a plain transfer of Ether: a route of one leg
reserves the contract figure for a payee that holds code, and a route of several legs to a payee that holds code, or whose code cannot be read, is not offered (`ComposeResult.unpriced`), because
the earlier legs would move the funds before the last could be reserved. The `fee` line of a row on the sheet is the estimate of what the legs will cost, which is lower than what they reserve.

When a way to pay is not offered for the fee alone, the sheet says so (`feeShortWords`): beside the ways that are offered, beside the words for rules that dim every row or a deadline that has
passed, and as the notice when none is; when the fee is paid in an asset other than the one the way leaves from, it names that asset. Beside every such word the sheet says that of Ether and tokens only
what the paying address holds counts, names that address in its short form when the wallet gave it, and says to send what is held elsewhere to it from the wallet page (`payingAddressWords`), since an
executor pays from that address alone. When no way to pay is offered because the fee could not be read, or a payee's code could not be, the sheet says that in its place (`unpricedWords`), and the log
records the reason whether or not a way is offered. When the person presses Pay, the network fee of every step after the first is asked of its facilitator again (`fee-recheck.ts`), because those steps are
paid at the fee of their own turn: a fee already past the margin, or one that cannot be read, draws the sheet again with words and sends nothing, while the funds are still the person's.

A payment the executor refuses at Pay for its fee stops with a reason of its own, and the person is told which of four things is the matter: the paying address does not hold enough of the coin the fee is
paid in (`FeeNotCovered`), does not hold enough of the token the step pays (`FeeNotCovered` with `short: 'input'`), the fee could not be read, or the fee is above what Orivon pays (`FeeOutOfBounds`).
When it is the first leg, nothing has moved and the payment ends; its record is the person's own business and is not listed against a service. When it is a later leg, the earlier legs have moved the funds to
the paying address, so the payment is parked as `address-held` is, for every one of the four: the row says which it is, and that adding to the paying address, or waiting for the fee to fall or be readable,
and then using Ask again carries on. A payment that waits for its fee, with no signature due, does not hold its tab: the page's next request is shown, and a new signature request on that tab opens its own
sheet beside the wait; Ask again takes the tab again, and only while the tab is still on the site that paid. A park that waits for a signature on the tab (a sheet the person closed, or an earlier payment from the
address that was not sent) keeps it, so the page cannot ask its own request first. A payment parked before a signature, whichever of those it waits for, ends by itself as `wait-lapsed` when its site stops accepting
it (a timer that `lapse` in `runner.ts` fires, and that the next check or launch finds again), and its words never offer Ask again past the deadline; a refund park and a park for a missing executor are not ended that
way. `wait-lapsed` reads as the deadline passing but is kept as a reason of its own, because the wait was the person's and no service is listed as stuck for it, before or after a relaunch; a payment the deadline
reaches while a step is asked, or that is asked again or found by a launch past it, ends as `deadline-passed` and is listed. The reason reaches the log and orivon://report in words that carry no
address or amount, and the log says that the steps before it were sent.

**Nothing is signed twice.** `LegState` holds the signed bytes and the transaction id before anything is sent. `advance` never signs: it sends the
same bytes again while the network does not know them, and reads what became of them. Ethereum nonces are given out one at a time for each paying
address and chain, so two tabs paying at once never share one, and `adopt` gives a held state's nonce back to the ledger after a restart. A leg the
network finally refuses (its bytes refused and unknown to the node a `REFUSAL_GRACE_MS` after the last send recorded, or after signing when none is recorded)
gives its nonce back, so the next payment does not queue behind a gap; a read that fails in that case leaves the leg as it was.

**Every Ethereum leg holds its address from its signature until a block shows it** (`executors/ethereum-holds.ts`): a direct transfer of Ether or of a token, a swap on
Uniswap, a leg of an installed facilitator and a THORChain deposit. The ledger's readers ask for the balance and the transaction count at the latest block, which do
not count a transaction that is only signed or sent, so a payment let in from the address meanwhile would sign behind a nonce that is a gap if the earlier
transaction never goes, or read a balance the earlier one still has to take. It waits instead, for at most `HOLD_WAIT_MS`, for the earlier payment to go through, and
ends saying so when that time passes. A node refuses a transfer of Ether the balance cannot cover, but mines a token transfer the balance cannot cover as a revert,
so for a token the hold is the only guard. The hold lasts a grace and a margin past the latest of the leg's validity, its last send recorded and the time of the
step that gave it; every step gives it again, so a leg that stays signed or sent because its reads fail keeps the address. It ends at a block (the leg is `confirming`
or `done`), when the leg fails or is given up (`abandon`, or the runner letting go of it with `release`), or when it runs out. `adopt` holds the address again for a leg
taken up at a restart that is signed or sent and not in a block, and the hold then runs out a grace and a margin after the launch if no step follows. Every time in the
ledger, a hold's end and a wait's, is read on the monotonic clock the executors give (`options.monotonic`), so a wall clock set forward ends no hold.

**An earlier transaction of a leg holds the address on its own** (`holdStep` in `executors/ethereum-holds.ts`). An allowance, and a call that moves no Ether in a leg
that takes Ether in, is sent from `start`, before the leg's own transaction. From its send it holds its address and its nonce until the chain shows it: the chain's
transaction count passes its nonce, or the network no longer knows it a grace after the send (then its nonce goes back when it was the last one taken). The hold does
not end with the leg's quote or the leg, since the chain may still take the transaction. A payment from the address that waits for it asks the chain every
`PROBE_EVERY_MS` whether the hold is over, reads the balance of the address only then, so that it counts what the transaction spent, and is told which payment holds
the address, which its line in the panel names. The runner keeps the transaction on the leg's record (`StoredLeg.pending`: the chain, the address, the nonce, the
transaction id and the time of the send) from the send until a block shows it, and hands it to the executor at a launch (`LegExecutor.adoptStep`), which takes the
nonce back and holds the address again; it needs only the chain and the shared ledger, so the direct transfer's executor does it for a leg whose own facilitator is gone. The
allowance of a THORChain deposit that ended unsent while the network holds it is held the same way, and the ended leg's own state names it (`earlierStep` in
`payment-holds.ts`). A transaction the chain neither shows nor drops holds the address for at most 72 hours. The panel of a payment that ended with such a transaction says it
may not be in a block yet and that a payment from the address waits for it; Dismiss, pressed twice, stops that wait, and the transaction may still be mined later.

**A leg that waits behind a transaction nothing is known at can be let go of its address.** After every step of a leg that is sent and not in a block, the executor compares the
chain's transaction count with the leg's nonce. When the count is lower, no transaction the ledger tracks is at the nonce it stands at (a hold, or a payment let go that is
still followed) and the count is not another nonce of the same leg, a transaction is missing from the address, and the ledger notes it (`NonceLedger.behind`); the count only
moves up, so a leg that stands behind it for `GAP_AFTER_MS` is stuck. The panel then says so, naming the number the payment cannot go on without, and offers Dismiss; the line
of a payment that waits for the address names the stuck payment and says to dismiss it. A transaction at that number that Orivon does not track (a send from outside Orivon, or
from the same Account in another wallet) cannot be told from a missing one when it is only underpriced: the panel says the number is one Orivon did not send, made outside
Orivon or no longer knows of, and the next payment that takes it replaces that transaction or is refused as underpriced. Dismiss on a payment that holds its address is pressed
twice: the first press says what it does, and the second is acted on after the leg's next step, and only if the leg is still sent and still stuck then (a block that showed it
meanwhile, or a gap that closed, drops the word of the person; so does the end of a stuck spell the first press waited through). The payment is let go of its address and never
of itself, because it is signed and may be mined at any time: `NonceLedger.letGo` ends the leg's hold (its earlier transaction, if it sent one, goes first, given the missing number as `behind`) and remembers its id,
so the leg's next steps hold nothing, keeps its nonce spoken for so that no later payment is signed at it, and puts the floor back to the missing number when no other hold is
on it or past it, so the next payment from the address signs the missing number and the one after it passes the leg. Every nonce a payment chooses goes through
`NonceLedger.free`, the one read from the chain, the floor and the one after a step of its own alike, so none is signed at a nonce a payment let go may still be mined at; the
allowance of a THORChain deposit is let go with the deposit, and only the transaction named by its id ends its entry (`unhold`). The runner goes on with the payment: it ends paid when a
block shows the transaction, and failed (`given-up`, listed for a report) only when the network drops it, which for a payment let go means the chain's count is past its nonce with no
receipt for it, never that a server does not know it, and the site is told nothing before then. A payment let go counts toward the sixteen the file keeps and not toward the four that
run at once, and its card names the way out: a transaction at the missing number sent from the address in another wallet. Any later payment from the
address that takes the missing number lets the leg through, so the panel says so in plain words, and that paying the site again may pay twice. Each let go logs its nonce and
the missing number in constant words, with no address and no amount. A payment let go has no Dismiss of its own and is followed to a block or a drop; a relaunch forgets that it
was let go, so the leg holds the address again and a payment from the address waits two minutes and ends as held for the address until the leg has waited ten more minutes behind the
number, which is safe for money because nothing is signed behind the number meanwhile. Dismiss on an ended payment whose transaction holds the address
hands that transaction's nonce back when it was the last one taken, so the next payment may be signed with the same number and only one of the two is mined; its words say so.

**A site's own transaction takes its nonce from the same ledger** (`site-nonces.ts`). A site's `eth_sendTransaction` signs through the wallet, whose Crypto reads the count at the latest block, so left to
itself it would sign at the nonce of a payment that is sent and not in a block and replace it. The wallet's door asks the ledger for the nonce instead: inside the ledger's turn, after
the holds are let go or run out, the nonce is the higher of the node's count and the floor. The wallet is given the number and nothing else, and a payment's own signature does not come through the door.
The floor rises only for bytes the network took: the door holds the address for the sheet (`UNCONFIRMED_HOLD_MS`, 90 seconds, never the call's own deadline), then from the signature on, and takes the nonce
(`take`) when the send is told to have been taken and the nonce was the free one when it was placed or every nonce below it is taken (a nonce the page named above the free one, sent while the one below it is not taken,
may sit behind a gap that is never filled, so its nonce is not taken: the transaction stays tracked, a payment fills the gap, and a block that has it takes it). Once a send is told taken the hold only tracks the transaction (a passive hold: `heldAt` counts it, the nonce is spoken for, and the probe ends it) and no payment waits for it, since the payments go on behind it at the next nonce. A send the network certainly did not take lets the address go and leaves the floor where it was. A send that ended with no answer, a denied or revoked send
(a Disconnect while the call ran), and a signature whose send is never told (a native app that sends the bytes itself) leave the floor where it was and keep the address held, and the chain says when it is over, as it does
for a leg's hold (`ethereum-holds.ts`): every hold of the door carries a probe that a payment, or a site's transaction, that waits asks every `PROBE_EVERY_MS`. The hold goes when the node's count passes the nonce (a block has the
transaction, and the nonce is taken then, so a node that later shows a lower count does not give it to a payment), or when the node knows none of the transactions signed at the nonce a grace after the last was signed or after the
end of a send with no answer (`UNCONFIRMED_HOLD_MS` again), so a nonce is never left behind with nothing to fill it. The grace counts from the signature, so the time the sheet was open adds to what a payment begun before it waits:
for bytes the node never learns of, that payment can wait past what a payment waits for a hold (`HOLD_WAIT_MS`), end with the words of the hold, and leave the hold let go for the next. While the node knows a transaction signed at the nonce and no block has it, the
address stays held for as long as a leg's does, and a payment that waits for it ends with the words of the hold (`address-held`), never by signing at the nonce and replacing the transaction; once the send was told taken, nothing is waited for, and the nonce is still never handed to a payment that replaces the transaction. The probe is asked as the payments ask,
for the site that made the transaction, and it trusts the node: a node that says it does not know a transaction it holds, or a native app that sends through a relay the person's node never sees, lets the hold go after the grace, and a
payment may then sign at the nonce. A node that cannot be asked keeps the hold, and one line in the log says so for each hold, without the address or an amount.

Every transaction signed at one nonce is kept, because a speed-up of a transaction is another transaction at its nonce: a speed-up that the person rejects, or that is signed and never sent, leaves the first one's hold in force, and the hold
ends only when none of them is known to the node (a send told as taken or not taken ends that transaction's part alone). A nonce the page names is let past the holds of this door alone, which is what makes a speed-up, a cancel or the
next transaction of an app possible: it is held (the sheet, then the signature) when it is the next free nonce, which a payment would take, or the one above nonces that are all held, and takes the floor when its send is told to have been
taken once the nonces below it are; past a gap nothing is held, and it never lowers the floor. A payment that is going on for the address (it has read its nonce and not taken it, as while its own sheet is open), or that holds any nonce, is not let past: a page that fills
its nonce from the node's count names exactly the nonce such a payment is about to take or holds, so the page waits as any other transaction does (`WAIT_FOR_ADDRESS_MS`) and is answered `limit` when it is still in the way. The ledger gives the door
the two reads for that (`working`, `holdsOf`). A transaction with no nonce named takes the next nonce the ledger gives (`free`), past the nonces a payment that was let go of its address is still followed at and the ones a sent site transaction is tracked at, so none of them is signed over; a page that names that nonce is told it replaces a transaction. A hold the person let go of, or that ran out, takes the door's transactions at its nonce with it: a late end of one of them holds nothing again, a late signature holds its own transaction alone, and a payment that
made its own hold at the nonce meanwhile keeps it, since the ledger keeps a probe only for the hold that was given it.

**A payment that stopped for a transaction a site sent can be let go of the wait.** The runner keeps, in memory, what held the address of a payment that stopped for it (`AddressHeldError.holder`); while the ledger still holds that
transaction and no payment of the file owns it, the panel offers Let go beside Dismiss (or Ask again), with words that a payment from the address may then replace the site's transaction and that the wait is kept in memory only and ends when
Orivon restarts. The first press shows that and is forgotten after 30 seconds (`ARMED_MS`) if no second follows, the second calls the ledger's `letGo`, and main honours it only for the payment and the action the panel last offered; a line in the log says it was done, without the transaction or the address.

**A leg whose record says it sent a step is never begun again** (`runner-attempts.ts`). A swap on Uniswap whose token needs an allowance, and a leg of an installed
facilitator that takes a token in (the earlier steps of such a leg are allowances of that token), send those transactions from `start`, before the leg returns its own. The runner is told of each before
it is sent (`ConfirmedLeg.sent`), keeps it in the leg's record in `in-progress.json`, and takes the record back to what went out before when the network refused the
send; a record that cannot be kept sends nothing. A leg with such a record is not begun again by a retry, by the second attempt over the wallet's page, by the
parking of a later leg or by the person's Ask again, since a second beginning signs and sends those transactions a second time: it ends, and the panel says what
was sent and that the payment itself was not. A record that tells the person something (a leg done, a transaction sent or held, a payment that ended for want of its
address) is never evicted to make room for a new payment; when every record of the file tells something or a run still owns it, a new payment is refused (`BeginResult`
reason `full`) with words that say to dismiss the payments that stopped, and four payments running at once are the other limit (`busy`, with its own words). A payment
that ended for want of its address and sent nothing leaves one record for its payer, amount and unit, the latest, so retries cannot fill the file. A record the disk
refuses before a step is sent sends nothing and ends the leg at once as a failed check; the person is not asked to sign again for nothing. A leg ended without being
begun again (`interrupted`) is logged and listed among the problems, so a report shows why a payment stopped after a transaction of it went out.

**A send whose outcome is not known is not a send that did not happen.** A send that timed out (`PortError` kind `unknown`, which the router's `closed`
at a quit and an answer it could not read also map to) may have reached the node, so the shared steps of the direct transfers
(`executors/ethereum-transfer.ts`, `executors/bitcoin-transfer.ts`) stamp every send they try or the node takes on the leg as `broadcastAt`, and the grace
counts from the stamp (`sentLately`): the next send being refused ("already known") while the node's index does not list the bytes yet neither ends the leg as
refused or dropped, nor gives its nonce back, nor lets `abandon` end it as never sent, until a grace has passed since the last send recorded. The same holds
for a resend of a leg already sent: one that timed out is stamped, and so is one the node took, since a lagging index then says the bytes are unknown while a
refusal says the nonce is used. A send that failed with `unavailable` sent nothing and leaves no stamp. A step that sent and timed out reads the node in the
same step (a first send that was mined is paid, not left waiting), and sends no more in it. The stamp is saved only when the step returns, so a quit that cuts a
send off loses it: every grace therefore counts from the later of the stamp (or signing, when none is recorded) and the launch of the executor, and it also counts from the
last send this process tried, on a monotonic clock (`performance.now`; `Graces` in `executors/executor.ts`). `sentLately` is true while either clock is inside the grace, so a wall clock
set forward cannot end a grace early and one set back only makes it longer. A relaunch waits one grace before it calls anything refused, dropped or never sent; for the same reason
`LegExecutor.release`, which all four Ethereum executors (the direct transfer, Uniswap, the installed-facilitator channel and THORChain) answer through `releaseHold`, hands a leg's nonces back only when it was signed in this launch and no send of it is recorded (a stamp, a read that found it, or a send
this process tried). A Bitcoin transaction the node does not list is sent again before it is given up on, and is given up
on only `MEMPOOL_GIVE_UP_MS` after the later of the last send recorded and the last time a read found it (`seenAt`, moved at most every `SEEN_STEP_MS`, 0
confirmations included), never in a step that sent or whose resend timed out. While sends keep timing out the leg waits with no bound of its own: with a
deadline, abandon ends it a grace after the last send recorded; without one it waits until a send is answered.

**A payment in progress.** `runner.ts` keeps a payment's state in `in-progress.json` before the step the state describes, with the signed bytes
of a leg in the same write that moves it to `broadcast`, so after a crash a leg is either sent again from the held bytes or asked for a signature
nobody gave. A later leg is prepared when its turn comes, from what the earlier leg delivered, and goes on only if it pays the payee what was confirmed (`pays-less` otherwise); a leg that waited for its signature meets the facilitator, rule and quote checks again before it is asked. The request's deadline is kept with the payment: the runner asks no signature at or after it (`deadline-passed`). Held bytes are not sent once the deadline has passed unless the network already has them (`LegExecutor.abandon`, on every executor that holds bytes to send: it answers whether the network knows the txid, and a leg it does not know, past the grace a node needs to show a pending transaction, ends with what it reserved handed back, a nonce or a swap; when the network cannot say, or inside the grace, the leg waits and sends nothing; a Boltz lockup of which a send was recorded is never given up and its swap never settled, whatever the node says: the leg stays polled, so that a block that has the lockup late is found at the refund height and the refund is signed from the kept swap; the time after which an executor will not send on its own, a THORChain deposit's ten minutes, a Uniswap quote's end, a Boltz invoice's, only ends a leg sooner). The deadline's timer is armed for at most the longest delay a timer counts and armed again when it wakes early. Its signature is asked on the paying tab while that
tab is on the paying site; otherwise the call carries `background`, and the wallet asks over `orivon://wallet/activity`
(`../wallet/asking-place.ts`), which is also where a later leg is asked at once when its sheet on the tab closed with no answer. A no to a forward signature fails the payment; a closed sheet parks it until Ask again; a refund that is answered no
stays `refund-pending` and is asked again at the next launch; a refund due while another Account is main is not asked at all (`RefundAccountError`): it waits as `waiting-refund-account`, the panel names the Account the swap was made with and says to make it the main Account and press Ask again, and no way to sign with an Account that is not main exists; one whose lockup the chain shows claimed ends the payment paid. `resumePayments()` takes the file up once the first window exists. The rules and the
fee pricing come from `providePaymentRules`; with none provided no rule is set. A private session has no file and no runner.

**What done means.**

- Ethereum: the leg is done when the light client reports a receipt of the transaction with status 1, and, for a token, a Transfer log of that token to
  that payee for that amount. A receipt the light client did not check is not read on mainnet (on a test network it is read while the setting is on), so while the light client is off
  a mainnet asset gets no route and nothing is signed for it. A
  receipt of status 0 is a failure, never a receipt. A token that returns false without reverting still shows status 1, so the log is what counts.
- Bitcoin: the leg is done at one confirmation, as the person's Bitcoin node reports it. A transaction the node does not know is sent again, and after
  three days unknown the leg is failed, so a page is never told "paid" for a transaction the mempool dropped. One block is *provisional*; the number
  to settle it is how often a one-block transaction was reorganised away in a season of use.

**A leg of an installed facilitator is done when the person's node shows the output reach the destination for the person's deposit.** In the person's own
transaction that is a Transfer log of the output token. In a transaction the facilitator's `status` names it is that Transfer too, sent by a contract the quote
named (never a pinned token, and a quote that names Permit2, a router or quoter or batcher Orivon's decoders pin, or a pinned token other than the one paid in, is
dropped), mined at a block no earlier than the person's, not the payout that ended another leg, and carrying the id of the person's own deposit transaction: whole
in a topic or in the data of a log a contract the quote named wrote, or in the transaction's input. The input is read through the light client's proven read of
`eth_getTransactionByHash` (`ports.eth.input`, the one read added for this, listed as proven in `eth-rpc-params.ts`) and counts only when the client checked it.
Another payer's transfer to the same payee carries none of this, so it never ends the leg. A payout that does not carry the id leaves the leg `confirming`, and the
runner raises its slow-payment card for a leg that does not end. The payouts that ended legs are read back from the file of payments at each launch, finished legs
included, before any leg is carried on. A facilitator that pays by a contract of its own writes the deposit's id when it pays; one that pays from an account puts it
in the payout's input.

**A payment is made from the first address of the main group.** The holdings count the Ether and the tokens of that address alone (read by the reads an executor makes at its turn, on the network of the payment, and
none while the wallet's Ethereum reads answer on another chain), and the Bitcoin
of the paying address, its change address and the addresses the wallet took for the person's own receiving (a Boltz refund's, unless a separate group holds the index),
which is all a payment can build from, so the planner offers no route it could not pay and a refunded coin funds the next payment. The payment that spends a
refund's coin names its index to the sealed signer, which derives the key and signs only when it is the key the input's script pays to; the change still goes to the
change address of the paying address. The holdings do not ask the balance reader for Ether or for Bitcoin
at all: only the paying address's reads and the spendable reader do, and the balance reader is asked for neither, and it reads the paying address, its change address and those refund addresses and no other. The coins counted are the largest ones one payment can prove and fit: the
funding transaction of each P2WPKH input is read for the build, at most 25 of them (the bound counts a Taproot input's transaction too, though the build reads none for it), and a transaction has at most 100 inputs, so the holdings and the
executor take the same set (`buildableCoins`) and count no coin that one build cannot prove or fit. Each Bitcoin holding carries those coins (`Holding.coins`, when they are all at addresses of one kind a build pays from), because whether the network fee is also covered depends on how many inputs the amount takes (see "A route is offered only when what the person holds also covers the network fee"). A refund address that cannot be read, because the node did
not answer, the limit on the paying site's reads was reached or the 16 reads in flight that the payments share across sites were taken, holds nothing in that read; the paying address and its change address must be read or the read fails.
Each node read has its own deadline, and the holdings' whole read of the coins has one budget of the same length: a refund address a slow node has not answered by then holds nothing, and the paying address and its change address must still be read. The executor reads the same coins before it asks for a signature and refuses when they do not hold
enough, so a person whose funds sit on addresses a payment cannot spend is told so after Pay.

**A leg is rated for the contracts its signatures are for, and the word is the quoter's.** `leg-scores.ts` takes the contract from `Leg.target` and the chain
from the asset the person spends, and for a token swapped through the Uniswap router adds Permit2, whose allowance to the router the leg signs and which outlives the swap; it asks the person's providers for the operation score of each contract's CAIP-10 account (the lookup a confirmation uses, with the same
1.5 second wait and the same lowest-level-on-disagreement rule), and sets `Leg.score`; the route's score is its weakest leg's, so one leg nobody rated leaves
the route "not rated". A leg is as good as the lowest of its contracts, and "not rated" when any of them is. A Bitcoin or Lightning leg, a coin sent to an address and a target that is not a `0x` address have no subject and are never rated, and a
score a leg came with is dropped. A leg that changes assets is never rated by the token it spends, because the target check alone does not cover that. A built-in facilitator names a contract it pins (the token contract of a direct transfer), but a third-party facilitator's
target is only its claim: the score ranks the route, and the confirmation of the signature rates the contract that is really called. A facilitator that runs a leg
must therefore refuse a transaction for any other contract than the one its quote named, before the person is asked. One lookup is made for each distinct contract
in a call, at most as many as a composed ask can hold (`MAX_LOOKUPS`), and a provider learns the bucket of each, as for a confirmation.

**Private windows.** The built-in wallet is not there, and a payment in progress and its refund path must survive a restart, which a private session never
does. There is no facilitator, no holding and no executor; the sheet says why.

**What is open.** A leg that stops on `failed` or `unavailable` is told to the runner as it is; what a page is told of it is the contract's (`pay.ts`).

**A THORChain leg is done when the destination chain shows the payout.** THORNode's status names the outbound transactions it believes were made; each one is read from the
chain it is on and counts only when it carries the memo that ties it to this deposit (`OUT:` or `REFUND:` and the deposit's id), pays the address the person gave (or, for a
refund, the address the deposit came from) and, for a payout, at least the least amount the person confirmed. For Ethereum the evidence is a receipt the light client checked,
with the pinned router's own `TransferOut` log; for Bitcoin, a transaction the person's node reports in a block, whose id is computed from its bytes. A deposit is taken when the
pinned router logs its `Deposit` for this vault, this asset and this amount. The router sends Ether with a 2300-gas stipend and, when a contract refuses it, hands it back to the vault and still
writes the payout, so an Ether payout to an address that holds code is refused at `prepare` and again before the deposit is signed (`ports.code`, read through the light client and taken only when it checked
the answer), and a payout the same receipt shows the router took back is not one (*provisional*: whether the pinned router writes `TransferFailed` is settled by a mainnet-fork run). A leg whose payout is not seen stays `confirming`: this build gives no time after which it is called
failed, because the funds may still be in flight; what to tell the page is the runner's. The payout threshold is the memo's limit, so a swap that pays out less is refunded
rather than completed (*provisional*, until a real swap shows how the outbound fee counts against the limit).

**A THORChain deposit goes to a vault two independent operators name.** The inbound addresses are asked of every THORNode operator (`../../payments/clients/thornode-operators.ts`, through the node standard: `THORNODE_NET_0_1` answers the vaults with the operators that named each) and `vaultFor` offers a chain's vault only to a deposit that at least two operators named with the same address and, for Ethereum, the same router. So the facilitator (a quote, then `prepare` after Pay) and the executor before it builds or signs refuse a chain the operators differ on, one an operator does not list, one only one operator vouches for, and a pause either reports; the payout chain's vault is held to the same, and one operator that does not answer leaves no vault, which the executor retries as a service that did not answer. A deposit held after it was signed, Bitcoin or Ethereum, is checked once more before the first send (`heldDepositDoubt` in `thorchain-checks.ts`): it is sent only while the operators still name its vault (and router) and neither chain is paused, ends unsent otherwise, and waits, sending nothing, while fewer than two operators agree, and a stop inside the grace of the last send recorded waits as well, for the network may be about to show the bytes. That grace counts from the later of the send, or of signing when none is recorded, and the launch of the executor, and from the last send this process tried on a monotonic clock too, for a process can end between a first send and its save and a wall clock can be set. An Ethereum deposit that is signed and not sent, or sent and not yet in a block, holds its address on Ethereum mainnet (`nonce-ledger.ts`): a payment of any kind begun from that address waits, before it signs anything, until a block shows the deposit or it has ended, or the hold runs out (a grace and a minute past the later of the deposit's validity, the last send recorded and the last step that left it signed or sent, so the step that ends the leg has had its turn and a deposit whose reads keep failing keeps the address). It lasts to the block because the readers give the balance of the latest block, which does not count a deposit that is only sent. A payment queued behind another payment's turn on the address waits for that turn. Either wait reads as waiting for an earlier payment, not for a signature, and two minutes after its call it ends with a reason of its own (`address-held`: a first leg's record stays in the panel until dismissed and is no problem of any service, a later leg is parked with it), because a later nonce taken behind an unsent one is stuck if the deposit never goes. The allowances and the swap of one Uniswap leg, and the steps of one leg of an installed facilitator, are one turn of the ledger, held through their sends and receipt waits, so a hold cannot be put between them, and each, like a direct transfer and a deposit, reads at its turn the quote's time and the balance of the paying address (a swap also its price and allowances), so a payment that waited meets what the one before it changed. A leg that sent a transaction ahead of its own (an allowance, an earlier step) and then ended keeps its record, which says what was sent. A Bitcoin deposit holds no such address. The fee rate THORChain asks of a Bitcoin deposit is the lower of the operators' figures. The quote and a deposit's status come from the first operator that answers, and the next is asked only when an ask to that one fails. A disagreement is logged with what each operator said (the report's log carries it).

**The vaults and the price are read again after Pay.** Vaults churn, so the executor lists the inbound addresses again, asks the final quote with the destination alone (no refund address, which would only bend the node's memo, and no tolerance), and builds the
deposit to the vault listed now; it refuses on a pause, a vault or router it cannot use, a memo of the node's that differs from its own, an amount under the node's minimums, and a price that
now pays less than the person confirmed. A router deposit is valid for ten minutes at most, or until the quote's expiry. A Bitcoin deposit pays the larger of the wallet's rate and THORChain's (the lower of the operators' figures), and is
refused when the wallet builds anything but the vault first, the one data output and the person's own change, when an input is not the person's own coin (THORChain refunds to the
first input's address), or when the fee is below the rate THORChain asks.

**The rules are the person's, kept apart from the registry.** The registry keeps which facilitators there are, their order and their switches; the rules
for each payment type are another file, because a rule is not a row. `PaymentsServices.rules()` and `priority()` are what a ranking reads: the rules of the
funds that leave, and the person's order of every facilitator row, on or off, so a facilitator turned on again takes the place it had. A rule is set or
cleared one kind at a time (`ruleSettings.set`), and the answer is `saved`, `invalid` (a rule the store would not read back, a facilitator with no row,
a fee limit of zero, a protocol no facilitator offers) or `not-saved`; nothing changes unless it is `saved`. A fee limit is always in dollars with up
to two decimals and above zero, because a limit of zero would break every route (a transfer always costs something) and the rule fails closed.
A private session has no stored rules and sets none: payments are not available there.
