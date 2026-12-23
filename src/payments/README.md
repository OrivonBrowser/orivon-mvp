# `src/payments/`: the route planner for a payment

**What lives here.** The vocabulary of a payment route (`types.ts`: the ask, what a person holds, a quote request, a leg, a
route), the two halves of a facilitator (`facilitator.ts`: `quote` for ranking and every render of the sheet, `prepare` for the
moment after Pay, and the optional `checkDestination`, which answers for a payee at Pay before any leg is prepared), the check on every answer a quoter gives (`check-quote.ts`), the composition of legs into routes
(`compose.ts`), whether what a person holds also covers the network fee a leg states (`network-fee.ts`), the weakest-leg score (`weakest-leg.ts`), the rules a person sets per payment type (`rules.ts`), the ranking
(`rank.ts`), the decimal-to-base-unit arithmetic they share (`units.ts`), how an asset of the direct transfer is spelled and read (`assets.ts`), the fee bounds (`fees.ts`), the Ether a leg reserves for its gas (`gas-reserve.ts`), a `fetch` under a size cap and a time limit (`bounded-fetch.ts`),
the direct transfer (`facilitators/direct-transfer.ts`, the same coin or pinned token from the person to the payee with nothing between) and what a transfer is to the browser (`facilitators/transfer.ts`: the fee, the network charge and the payees it refuses), and the BOLT 11 invoice reader (`bolt11.ts`, checked by the vectors of `bolt11-vectors.json`). A swap service's facilitator and client are its package's (`src/packages/`). The part of a third party's facilitator that is pure lives here too: the routes a payment integration declares (`declared-legs.ts`: `swap:ETH>USDC` and the test of a quote against them), the shapes `FACILITATOR_0_2` carries over the integration channel (`facilitator-wire.ts`: a quote request and a quote, read as untrusted values), and the bounds a plan's steps must stay within before anything is signed (`facilitator-steps.ts`: the chain, the contracts the quote named, the value, the approvals of the token that goes in and the waits; every approval of the token is for at most the input, by the token's `approve` or Permit2's, one spender each, and on a leg a token goes in every request but the last is such an approval, *provisional* until a facilitator that needs another earlier call is shown not to move the token) and the contracts a quote may not name as its own (`namesKnownContract`); `readDeposit` reads a Bitcoin deposit. The design is in
[`ADR-TBD-a-payment-route-is-as-trustworthy-as-its-weakest-leg-and-rules-are-allow-and-deny-lists`](../../docs/decisions/ADR-TBD-a-payment-route-is-as-trustworthy-as-its-weakest-leg-and-rules-are-allow-and-deny-lists.md).

**What it depends on.** The pure modules of `src/wallet/`: the pinned token table (`src/wallet/eth/tokens.ts`, the only source of
a token and its decimals) and the encoders it needs from `src/wallet/eth`, the one place that may use `viem`; the Bitcoin address encoder and the coin selection of `src/wallet/btc` (`selectSpend`, the one a payment is built with, so the planner and the wallet agree on what fits); and the
`@scure` and `@noble` libraries that read a bech32 invoice and recover the key that signed it. Nothing else.

**What it must never import.** `electron`, `node:*`, `src/main/`, `src/broker/`, `src/loader/`, or anything that performs I/O. A
quoter, a clock, a price source and the `fetch` of a client are handed in. `src/wallet/` never imports this directory; the direction is one way.

**Tied to Electron?** No: pure data and decisions.

**Owner stream.** `broker`, as for [`src/integrations/`](../integrations/).

**Amounts are `bigint` base units.** A decimal string becomes units with the asset's decimals and is refused when it would have
to be rounded, is zero or does not fit; nothing passes through `Number` or `parseFloat`.

## Design notes

**A quote request names a pair and an amount, nothing else.** `compose.ts` derives every request from the accepts and the list of
supported assets, so the same ask makes the same requests whatever the person holds. Holdings are read only after the quotes have
returned. An address, a refund key or an invoice never goes into a quote; they go to `prepare`, which main calls after Pay.

**A leg states the network fee it will cost, and the planner keeps it back from what it offers.** `Leg.network` is `{kind: 'bitcoin', rate, dataBytes?}` (satoshis per virtual byte, rounded up by
`btcPricedRate`, the rate the quote's own fee used; `dataBytes` is the size of the one data output a memo adds) or `{kind: 'gas', asset, amount, contractAmount?}` (the Ether the leg reserves, in the
asset the gas is paid in; `contractAmount` is the larger figure a payee that holds code needs, for a leg that pays the payee itself). The Ether a leg reserves is the most gas its executor would ever
sign, at the fee cap, and that rule is one function, `gasReserve` in `gas-reserve.ts`: the executor requires at most that sum before it sends the first transaction of the leg (it compares the balance with its own signing cap at the fee it reads at its
turn, and does not call `gasReserve`), so a way to pay that was offered is refused at Pay for its fee only when the fee has since risen past what was reserved, and nothing is paid for a step the rest
cannot follow. A leg after the first is reserved `LATER_LEG_FEE_MARGIN_PERCENT` above the fee read at plan, for Ether and for Bitcoin alike (`fees.ts` says why and that the figure is *provisional*), because
it is paid at the fee of its own turn, after the earlier legs have moved the funds; a rise within the margin is paid, and above it, or when the fee cannot be read or is above the bounds below, the payment waits for the person to add to the paying address or for the fee to fall or be readable. The fee of each such leg is asked of its facilitator again when the person presses Pay (`laterFeeRise` in `src/main/payments/fee-recheck.ts`), so a rise past the margin is found before the first leg moves anything.
The figures (`fees.ts`) are *provisional*. What goes to a node before the person presses Pay is the reads of what the paying address holds, the going fee, the code at the payee and the Uniswap quote, which names the
two tokens and the amount asked (`docs/privacy/outbound-requests.md` row 4): none is a request of its own that carries the paying address together with the payee or the amount, and they leave in one burst, so a
server that serves them all can link them. The reserve is a cap that needs no read of the payment. A facilitator never sees the holdings, so it states the cost and `composeRoutes`
reads it after the quotes return: `fundingOf` (`network-fee.ts`) adds up, for the whole route, the first leg's input and every leg's gas by the asset each is paid in, and says `funded`, `short` (the
holding does not cover the first input) or `fee` (it covers the input and not the total, naming the asset the fee is paid in). What an earlier leg delivers is exactly the input of the next, so the
person holds the gas of every later leg in that leg's own asset, with its margin, beside the first input where the two share one, and holds it at the one address every executor pays from: the
holdings count that address alone. A `fee` route is not offered and its asset is listed in `ComposeResult.feeShort`
(`FeeShortfall`: the asset the way would leave from and the asset its fee is paid in) unless another route from it is. `check-quote.ts` reads `network` strictly and drops a leg that states a malformed
one; `facilitator-wire.ts` does not read it at all, so an installed facilitator's quote carries none unless the browser's own adapter adds it. A Bitcoin charge depends on how many inputs the amount
takes, so `Holding.coins` carries the coins a Bitcoin holding is made of and `bitcoinCovers` runs the wallet's selection over them with the payee priced as a Taproot output, the largest, and a memo
as the data output it is; a holding with no coins is one coin of its whole balance (`singleCoin`), and coins at addresses of both kinds a build pays from are no holding at all, since the wallet's build
refuses a mix. A Bitcoin leg after the first is priced from the coins it would spend: the coin an earlier leg delivered, which is the leg's input, and the coins the person already holds, by the same
selection and the same dust rule. A leg that states none is judged by its input alone.

A quote names no payee, so a leg that pays one is reserved for the payee that needs the most: an account at a plain transfer, a contract at the cap of a transfer (`contractAmount`). `composeRoutes`
asks `ComposeInput.payeeHasCode` once for each asset the payee is paid in, which sends the payee's address, and the network of that asset, to the light client's servers and nothing else (a payee paid on a test network is read
on that network): a route of one leg is reserved for what the payee
is, and a route of several legs whose last leg pays a contract, or a payee that cannot be read, is not offered (`ComposeResult.unpriced`: `payee-contract`, `payee-unreadable`), because the earlier
legs would have moved the funds before the last could be reserved. A quote whose fee cannot be read at all (`FeeUnreadable`) is counted as `dropped['fee-unreadable']` and `unpriced` says so. The
words of `unpriced` appear only when no way to pay is offered, and the log always records them.

**A facilitator may say which pairs it serves.** `serves(from, to)` is a pure read of what the facilitator supports, checked before a quote call is
counted, so the set of requests is the same whatever the person holds. The direct transfer serves exactly one asset to itself: a coin or a pinned token,
and a test network's asset only while test networks are on. An ask is read for at most eight accepts (`MAX_ACCEPTS`); the rest are refused as `too-many`,
and an accept that repeats an asset is refused as `duplicate`.

**The browser checks every answer.** `check-quote.ts` drops a leg whose pair differs from the request, whose output is below the
amount asked, that has expired, or whose mechanism the quoter did not declare. The provider of a leg is the quoter's origin, never
a field of the answer. The work is bounded before any call: a fixed number of quote calls per ask, and a few legs kept per answer.

**Rules are an allow list and a deny list, and the funds that leave pick them.** A route is judged by the rules of the payment type
of its first leg's source, never of the accept, so a page cannot choose which rules apply by listing a different accept.
A rule that cannot be evaluated breaks the route: evaluation fails closed. `ignoreOnce` is a parameter of one call and is never part of the stored rules.

**The ranking is a total order.** `not-rated` is a value of its own in the comparator, a NaN or a missing number is read as the
worst value, and ties end on the route id, so the same routes in any input order rank the same.

**The direct transfer names an asset by its symbol, and a token only by the pinned table.** `assets.ts` spells mainnet's `ETH` and `USDC` as themselves and
a test network's as `USDC@sepolia`, so the same symbol on two networks is two assets. `readDirectAsset` finds a token by symbol and chain in
`src/wallet/eth/tokens.ts` and takes the contract and the decimals from there: a contract address, a lower-case symbol or an unpinned token is no asset, and
no `symbol()` or `decimals()` is ever read from a chain. `fees.ts` holds the bounds above which no route is offered (500 sat/vB, a `maxFeePerGas` of 500 gwei;
*provisional*, a season of real fees would settle them), so a node that answers an absurd rate is a node with no route and never a payment at that rate.
