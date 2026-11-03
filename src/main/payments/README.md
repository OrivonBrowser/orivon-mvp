# `src/main/payments/`: the facilitators a payment is planned over, what the person holds, and the executors that run a confirmed route

**What lives here.** The main-process side of a payment, below the sheet that shows it. `payments-subsystem.ts` builds the services the sheet
and the runner read (`paymentsServices()`): the facilitators the person has on, the assets the planner may ask quotes for, the person's
holdings, and the executor of a facilitator's legs. `facilitator-registry.ts` turns the registry's rows of the payment type that are on, in
the person's order, into facilitators made for the paying site. `direct-transfer-source.ts` is the built-in direct transfer: its row
(`builtin:direct-transfer`, "Direct transfer (built in)"), appended to [`../integrations/builtins/index.ts`](../integrations/builtins/index.ts), and the
facilitator of [`../../payments/facilitators/direct-transfer.ts`](../../payments/facilitators/direct-transfer.ts) over that site's reads.
`holdings.ts` asks the wallet's one balance reader for the first Account's balances, the pinned tokens included. `leg-scores.ts` rates the legs of the routes the planner composed. `executors/` holds the
executors of the direct transfer and of the Boltz swap, and the ports they reach the world through. `boltz-source.ts` is the Boltz facilitator's row and source, and `swap-store.ts` keeps the swaps it made, so a refund survives a restart.

| File | Job |
|---|---|
| `payments-subsystem.ts` | `createPaymentsServices`, `paymentsSubsystem`, `paymentsServices()`, and `providePaymentsEnvironment`, which `src/main/index.ts` calls once the shell exists with the test-network setting and the light client's host |
| `facilitator-registry.ts` | `createFacilitatorRegistry`: the rows that are on, in the person's order; none in a private session |
| `direct-transfer-source.ts` | the direct transfer's row and `FacilitatorSource` |
| `holdings.ts` | `createHoldings`: balances read as `internal:payments` for the paying site; `firstHoldingsAccount` picks the Account the popover shows first |
| `runner.ts` | `createPaymentRunner`: carries a confirmed payment out leg by leg while the browser runs and takes it up again at the next launch; `confirmedPayment` is the only way to make what `begin` accepts |
| `leg-states.ts` | the states of a leg and the only moves between them (`step`), and `eventForPhase`, which turns an executor's phase into a move |
| `in-progress-model.ts` | the stored payment and leg, and the strict reading of the file (untrusted input; a record that does not fit is kept as text) |
| `in-progress-store.ts` | `<userData>/payments/in-progress.json`, written whole and atomically; no folder, no file |
| `prepare-later.ts` | what stands between a later leg and its signature: the earlier leg's delivery, a new quote, the rules of now, the facilitator's `prepare` |
| `payments-view.ts` | the panel as plain data, and Orivon's own words for every reason a payment stops |
| `dev-fake-executor.ts` | the test build's fake facilitators and executors and `__orivonDevPayments`, which starts a payment over them |
| `swap-store.ts` | `openSwapStore`: `<userData>/payments/boltz-swaps.json`, the swaps a Lightning payment made and the next refund key index; a swap is written before the person is asked to lock coins, and the index is written before it is handed out |
| `boltz-source.ts` | the Boltz row (`builtin:boltz-swap`, "Boltz (built in)") and the `FacilitatorSource` of [`../../payments/facilitators/boltz.ts`](../../payments/facilitators/boltz.ts) over that site's reads, with the wallet's refund keys and the swap store |
| `leg-scores.ts` | `createLegScores`: each leg's Web3 Score from the contract its signature is for, and the route's weakest-leg score; `legSubject` |
| `executors/executor.ts` | `LegExecutor` (`start`, `advance`, `adopt`, `refund`), `LegState`, `ConfirmedLeg`, `LegError` |
| `executors/direct-transfer.ts` | `createDirectTransferExecutor`: dispatches a leg to the Ethereum or the Bitcoin half |
| `executors/ethereum-transfer.ts`, `executors/bitcoin-transfer.ts` | the two halves: the checks before a signature, the signature, the held bytes, and what done means |
| `executors/boltz.ts` | `createBoltzExecutor`: checks the kept swap against the leg, locks the exact amount to the swap address, watches the service's word and the chain, ends on the preimage, and takes the coins back through the refund leaf once the time lock has passed |
| `executors/boltz-ports.ts`, `executors/boltz-router-ports.ts` | the chain reads, the service's status and the refund signature the Boltz executor needs, and the ports over the router's internal door (`BTC_NET_0_1`, `BOLTZ_NET_0_1`, `BTC_0_1`) that fill them |
| `executors/nonce-ledger.ts` | Ethereum nonces given out one at a time per paying address and chain |
| `executors/ports.ts` | the ports an executor reaches the world through, so it runs under plain tests with fakes |
| `executors/router-ports.ts` | the ports over the router's internal door and the light client's proven read |

**What it depends on.** `src/payments/` (the planner and the direct transfer), `src/wallet/` (the pinned tokens, the encoders, the readers of a
signed transaction and of a PSBT), the router's internal door, the wallet's readers (`../wallet/wallet-readers.ts`) and the operation score lookup (`../browsing/operation-score.ts`).

**What it must never import.** A site's grants: everything here runs as `internal:payments`, and a page can neither name that principal nor reach an
executor, and it never reads `symbol()` or `decimals()` from a chain.

**Tied to Electron?** Mostly not: the services, the registry, the holdings and the executors are plain TypeScript over injected ports. Only
`payments-subsystem.ts` reads the process (`ctx`).

## Design notes

**The principal.** `internal:payments` is on the internal list (`src/broker/policy/principal.ts`) and is never parsed from a frame or a
payload. The wallet answers it as it answers a site, with the main address, only for a call made through `callInternal` that names the tab it
serves (`InternalCallOptions.sender`); the confirmation sheet then names the site that is paid and never the browser. Every call the ports
make passes `onBehalfOf` set to the paying site's origin, so the tracker names who caused it and the router meters it against that site.

**A route is the person's, and the executor takes only a confirmed one.** `start` takes a `ConfirmedLeg`, which only `confirmedLeg()` makes
and which carries a symbol no message or file can carry. No control method reaches an executor. Before the Account is asked, the executor
checks the decoded recipient and amount against the leg, refuses the zero address and any pinned token contract as the recipient, and
reads the signed bytes again before keeping them.

**Quote and prepare are split.** `quote` carries the pair and the amount and reads the chain and the going fee; it tells nobody who pays or
who is paid. `prepare` runs locally for the direct transfer after Pay and sends nothing.

**A token is a row of the pinned table, never a contract a page named.** An accept asset is a symbol (`USDC`, `USDC@sepolia`); the table gives
the contract and the decimals. An address, a lower-case symbol or a token not in the table is no asset and gets no route.

**Test networks.** A Sepolia asset gets a route only while the developer setting `developer.ethTestnets` is on, and only when the wallet's Ethereum
reads answer on Sepolia, because the transaction is signed for the chain the wallet reads. A route on any other chain than the wallet's is not offered.
The wallet's chain, nonce and fee reads and its signing are for mainnet, and no shipped setting points them at Sepolia, so a build as shipped
offers no Sepolia route; a test build reaches one through the test seam for the Ethereum node (`ORIVON_TEST_ETH_RPC`).

**Fee bounds (provisional).** No route is offered above 500 sat/vB or a `maxFeePerGas` of 500 gwei. The Bitcoin fee the executor accepts is the
PSBT's own inputs minus outputs, with every input amount proven by its previous transaction; a node's figure is never shown. A season of real fees
would settle the bounds.

**Nothing is signed twice.** `LegState` holds the signed bytes and the transaction id before anything is sent. `advance` never signs: it sends the
same bytes again while the network does not know them, and reads what became of them. Ethereum nonces are given out one at a time for each paying
address and chain, so two tabs paying at once never share one, and `adopt` gives a held state's nonce back to the ledger after a restart. A leg the
network finally refuses (its bytes unknown to the node after `REFUSAL_GRACE_MS`) gives its nonce back, so the next payment does not queue behind a gap;
a read that fails in that case leaves the leg as it was.

**A payment in progress.** `runner.ts` keeps a payment's state in `in-progress.json` before the step the state describes, with the signed bytes
of a leg in the same write that moves it to `broadcast`, so after a crash a leg is either sent again from the held bytes or asked for a signature
nobody gave. A later leg is prepared when its turn comes, from what the earlier leg delivered. Its signature is asked on the paying tab while that
tab is on the paying site; otherwise the call carries `background`, and the wallet asks over `orivon://wallet/activity`
(`../wallet/asking-place.ts`). A no to a forward signature fails the payment; a closed sheet parks it until Ask again; a refund that is answered no
stays `refund-pending` and is asked again at the next launch. `resumePayments()` takes the file up once the first window exists. The rules and the
fee pricing come from `providePaymentRules`; with none provided no rule is set. A private session has no file and no runner.

**What done means.**

- Ethereum: the leg is done when the light client reports a receipt of the transaction with status 1, and, for a token, a Transfer log of that token to
  that payee for that amount. A receipt the light client did not check is not read on mainnet (on a test network it is read while the setting is on), so while the light client is off
  a mainnet asset gets no route and nothing is signed for it. A
  receipt of status 0 is a failure, never a receipt. A token that returns false without reverting still shows status 1, so the log is what counts.
- Bitcoin: the leg is done at one confirmation, as the person's Bitcoin node reports it. A transaction the node does not know is sent again, and after
  three days unknown the leg is failed, so a page is never told "paid" for a transaction the mempool dropped. One block is *provisional*; the number
  to settle it is how often a one-block transaction was reorganised away in a season of use.

**A payment is made from the first address of the main group.** The holdings sum the first 20 main addresses of each chain; the executor checks the
paying address's own balance before it asks for a signature and refuses when it does not hold enough, so a person whose funds sit on other
addresses is told so after Pay.

**A leg is rated for the contract its quote names, and the word is the quoter's.** `leg-scores.ts` takes the contract from `Leg.target` and the chain
from the asset the person spends, asks the person's providers for the operation score of that CAIP-10 account (the lookup a confirmation uses, with the same
1.5 second wait and the same lowest-level-on-disagreement rule), and sets `Leg.score`; the route's score is its weakest leg's, so one leg nobody rated leaves
the route "not rated". A Bitcoin or Lightning leg, a coin sent to an address and a target that is not a `0x` address have no subject and are never rated, and a
score a leg came with is dropped. A leg that changes assets is never rated by the token it spends, because the target check alone does not cover that. A built-in facilitator names a contract it pins (the token contract of a direct transfer), but a third-party facilitator's
target is only its claim: the score ranks the route, and the confirmation of the signature rates the contract that is really called. A facilitator that runs a leg
must therefore refuse a transaction for any other contract than the one its quote named, before the person is asked. One lookup is made for each distinct contract
in a call, at most as many as a composed ask can hold (`MAX_LOOKUPS`), and a provider learns the bucket of each, as for a confirmation.

**Private windows.** The built-in wallet is not there, and a payment in progress and its refund path must survive a restart, which a private session never
does. There is no facilitator, no holding and no executor; the sheet says why.

**What is open.** A leg that stops on `failed` or `unavailable` is told to the runner as it is; what a page is told of it is the contract's (`pay.ts`).
