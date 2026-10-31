# `src/payments/`: the route planner for a payment

**What lives here.** The vocabulary of a payment route (`types.ts`: the ask, what a person holds, a quote request, a leg, a
route), the two halves of a facilitator (`facilitator.ts`: `quote` for ranking and every render of the sheet, `prepare` for the
moment after Pay), the check on every answer a quoter gives (`check-quote.ts`), the composition of legs into routes
(`compose.ts`), the weakest-leg score (`weakest-leg.ts`), the rules a person sets per payment type (`rules.ts`), the ranking
(`rank.ts`), the decimal-to-base-unit arithmetic they share (`units.ts`) and the clients of the services a facilitator's
network node asks (`clients/`: `thornode.ts`, the THORNode API of THORChain, and `boltz.ts`, the Boltz API for swaps to Lightning, both
over the size cap and time limit of `bounded-fetch.ts`), the Boltz facilitator (`facilitators/`: `boltz.ts` and `boltz-tree.ts`, which rebuilds a
swap's scripts and address from the browser's own keys) and the BOLT 11 invoice reader (`lightning/`). The design is in
[`ADR-TBD-a-payment-route-is-as-trustworthy-as-its-weakest-leg-and-rules-are-allow-and-deny-lists`](../../docs/decisions/ADR-TBD-a-payment-route-is-as-trustworthy-as-its-weakest-leg-and-rules-are-allow-and-deny-lists.md).

**What it depends on.** The pure modules of `src/wallet/`: the pinned token table (`src/wallet/eth/tokens.ts`, the only source of
a token and its decimals) and the encoders it needs from `src/wallet/eth`, the one place that may use `viem`; the Bitcoin address encoder of `src/wallet/btc`; and the
`@scure` and `@noble` libraries that build a Bitcoin script, aggregate MuSig2 keys and read a bech32 string. Nothing else.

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

**The browser checks every answer.** `check-quote.ts` drops a leg whose pair differs from the request, whose output is below the
amount asked, that has expired, or whose mechanism the quoter did not declare. The provider of a leg is the quoter's origin, never
a field of the answer. The work is bounded before any call: a fixed number of quote calls per ask, and a few legs kept per answer.

**Rules are an allow list and a deny list, and the funds that leave pick them.** A route is judged by the rules of the payment type
of its first leg's source, never of the accept, so a page cannot choose which rules apply by listing a different accept.
`ignoreOnce` is a parameter of one call and is never part of the stored rules.

**The ranking is a total order.** `not-rated` is a value of its own in the comparator, a NaN or a missing number is read as the
worst value, and ties end on the route id, so the same routes in any input order rank the same.

**A client reads, it does not judge.** `clients/thornode.ts` and `clients/boltz.ts` turn what the service answers into typed values, with every amount a
`bigint` of the service's own units, or refuses it as malformed under a size cap and a time limit. What those values mean for a
payment is decided by the facilitator that asks through the network node, against what it asked and what the person holds. A
request that names a pair and an amount sends only those two: an address goes into the request when the caller names one.

**A swap is rebuilt before the person's coins are locked in it.** `facilitators/boltz.ts` splits the two halves: `quote` reads only the
pair's fees and limits, so every render of the sheet and every ranking tells Boltz nothing of who pays or is paid and spends no refund
key; `prepare`, after Pay, reads the invoice itself, reserves a fresh refund key, and asks Boltz for the swap. `boltz-tree.ts` rebuilds
both leaves of the tree from the browser's own payment hash, refund key and the key and height Boltz named, compares them byte for
byte, and computes the address as a Taproot output whose internal key is the MuSig2 aggregate of Boltz's key and the person's, in that
order, so an address Boltz could spend by key path is refused. The lockup amount and the refund height are then bounded by what the
quote showed, and the whole swap is kept before the target is returned.
