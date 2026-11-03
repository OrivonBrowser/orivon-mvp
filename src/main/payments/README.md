# `src/main/payments/`: the facilitators a payment is planned over, what the person holds, and the executors that run a confirmed route

**What lives here.** The main-process side of a payment, below the sheet that shows it. `payments-subsystem.ts` builds the services the sheet
and the runner read (`paymentsServices()`): the facilitators the person has on, the assets the planner may ask quotes for, the person's
holdings, and the executor of a facilitator's legs. `facilitator-registry.ts` turns the registry's rows of the payment type that are on, in
the person's order, into facilitators made for the paying site. `direct-transfer-source.ts` is the built-in direct transfer: its row
(`builtin:direct-transfer`, "Direct transfer (built in)"), appended to [`../integrations/builtins/index.ts`](../integrations/builtins/index.ts), and the
facilitator of [`../../payments/facilitators/direct-transfer.ts`](../../payments/facilitators/direct-transfer.ts) over that site's reads.
`thorchain-source.ts` is the built-in THORChain: its row (`builtin:thorchain`, "THORChain (built in)") and the facilitator of [`../../payments/facilitators/thorchain.ts`](../../payments/facilitators/thorchain.ts) over the node standard and that site's Ethereum reads.
`holdings.ts` asks the wallet's one balance reader for the first Account's balances, the pinned tokens included. `executors/` holds the
executors of the direct transfer and of THORChain and the ports they reach the world through.

| File | Job |
|---|---|
| `payments-subsystem.ts` | `createPaymentsServices`, `paymentsSubsystem`, `paymentsServices()`, and `providePaymentsEnvironment`, which `src/main/index.ts` calls once the shell exists with the test-network setting and the light client's host |
| `facilitator-registry.ts` | `createFacilitatorRegistry`: the rows that are on, in the person's order; none in a private session |
| `direct-transfer-source.ts` | the direct transfer's row and `FacilitatorSource` |
| `holdings.ts` | `createHoldings`: balances read as `internal:payments` for the paying site; `firstHoldingsAccount` picks the Account the popover shows first |
| `executors/executor.ts` | `LegExecutor` (`start`, `advance`, `adopt`), `LegState`, `ConfirmedLeg`, `LegError` |
| `executors/direct-transfer.ts` | `createDirectTransferExecutor`: dispatches a leg to the Ethereum or the Bitcoin half |
| `executors/ethereum-transfer.ts`, `executors/bitcoin-transfer.ts` | the two halves: the checks before a signature, the signature, the held bytes, and what done means |
| `executors/nonce-ledger.ts` | Ethereum nonces given out one at a time per paying address and chain |
| `executors/ports.ts` | the ports an executor reaches the world through, so it runs under plain tests with fakes |
| `executors/router-ports.ts` | the ports over the router's internal door and the light client's proven read |
| `thorchain-source.ts` | THORChain's row and `FacilitatorSource` |
| `executors/thorchain.ts` | `createThorchainExecutor`: the checks after Pay, the deposit of either chain, and the wait for the payout |
| `executors/thorchain-bitcoin.ts`, `executors/thorchain-ethereum.ts` | the two deposits: the vault first and one data output with the memo for Bitcoin; `depositWithExpiry` on the pinned router, and for a token an exact allowance signed with it and sent first, for Ethereum |
| `executors/thorchain-outbound.ts` | what makes a swap done or refunded: the destination chain showing the payout (or the refund), tied to the deposit by its memo |
| `executors/thorchain-state.ts`, `executors/thorchain-ports.ts`, `executors/thorchain-router-ports.ts` | the state a THORChain leg keeps, the ports it adds to a payment's, and their wiring over the node standard |

**What it depends on.** `src/payments/` (the planner and the direct transfer), `src/wallet/` (the pinned tokens, the encoders, the readers of a
signed transaction and of a PSBT), the router's internal door and the wallet's readers (`../wallet/wallet-readers.ts`).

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

**Private windows.** The built-in wallet is not there, and a payment in progress and its refund path must survive a restart, which a private session never
does. There is no facilitator, no holding and no executor; the sheet says why.

**What is open.** A leg that stops on `failed` or `unavailable` is told to the runner as it is; what a page is told of it is the contract's (`pay.ts`).

**A THORChain leg is done when the destination chain shows the payout.** THORNode's status names the outbound transactions it believes were made; each one is read from the
chain it is on and counts only when it carries the memo that ties it to this deposit (`OUT:` or `REFUND:` and the deposit's id), pays the address the person gave (or, for a
refund, the address the deposit came from) and, for a payout, at least the least amount the person confirmed. For Ethereum the evidence is a receipt the light client checked,
with the pinned router's own `TransferOut` log; for Bitcoin, a transaction the person's node reports in a block, whose id is computed from its bytes. A deposit is taken when the
pinned router logs its `Deposit` for this vault, this asset and this amount. A leg whose payout is not seen stays `confirming`: this build gives no time after which it is called
failed, because the funds may still be in flight; what to tell the page is the runner's. The payout threshold is the memo's limit, so a swap that pays out less is refunded
rather than completed (*provisional*, until a real swap shows how the outbound fee counts against the limit).

**The vaults and the price are read again after Pay.** Vaults churn, so the executor lists the inbound addresses again, asks the final quote with the destination alone (no refund address, which would only bend the node's memo, and no tolerance), and builds the
deposit to the vault listed now; it refuses on a pause, a vault or router it cannot use, a memo of the node's that differs from its own, an amount under the node's minimums, and a price that
now pays less than the person confirmed. A router deposit is valid for ten minutes at most, or until the quote's expiry. A Bitcoin deposit pays the larger of the wallet's rate and THORChain's, and is
refused when the wallet builds anything but the vault first, the one data output and the person's own change, when an input is not the person's own coin (THORChain refunds to the
first input's address), or when the fee is below the rate THORChain asks.

