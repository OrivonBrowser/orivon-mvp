# ADR-TBD: A Boltz swap is rebuilt and bounded before the person's coins are locked in it

- **Status:** proposed
- **Date:** 2026-10-31
- **Type:** security / architecture
- **Decided by:** AI recommendation, to be confirmed by the owner at release

## Decision

The Lightning leg of a payment (Bitcoin on chain in, a Lightning invoice paid out) is a submarine swap at Boltz. The browser does not trust a word Boltz says about the swap. It reads the invoice itself, chooses the refund key itself, and, when Boltz answers with a swap, rebuilds both leaves of the swap's Taproot tree from its own payment hash, its own refund key and the key and height Boltz named, compares them byte for byte, and computes the address as the Taproot output of the MuSig2 aggregate of Boltz's key and its own, in that order, tweaked by the tree. A swap whose address differs by one byte is refused before any coins move. The lockup amount, the refund height and the invoice are bounded by what the quote showed.

- **`quote` and `prepare` are split at the money.** `quote` reads the pair's fees and limits and nothing else, so every render of the payment sheet and every ranking tells Boltz nothing of who pays or is paid and reserves no refund key. `prepare`, called only after the person has paid, is the one call that names the invoice, reserves a fresh refund key and asks Boltz for the swap. A sheet that is drawn twice and cancelled creates no swap and uses no key.
- **The address is recomputed, not compared with a claim.** A tree that matches while the address was built on an internal key Boltz holds alone would let it spend by key path without paying the invoice. The local computation is MuSig2 key aggregation of `[Boltz's key, the refund key]`, the order the service uses, tweaked with the root of the two-leaf tree; a key order or a single-key address that differs is refused. The vectors are produced by the service's own library (`src/payments/facilitators/tests/boltz-tree-vectors.json`), including the orders and parities that distinguish the aggregation from a sorted one.
- **Bounds.** The lockup (`expectedAmount`) is at least the invoice and at most the invoice plus the service fee at the pair's percentage (rounded up, as the service rounds) plus its miner fee, read fresh in `prepare`. When that sum differs from the quoted input, `prepare` returns the new amounts before anything is reserved or posted, and the sheet is shown again. The refund height is between 72 and 1152 blocks beyond the tip of the person's own Bitcoin node (*provisional*: the upper end is the 1008-block Taproot swap timeout of the service's sample configuration plus a day; the production figure is unconfirmed). The invoice must be for the network the node serves (`lnbc` on Mainnet only), carry a whole number of satoshis equal to the leg's output, and outlive the time a lockup takes to confirm (three blocks, *provisional*).
- **The refund keys are internal.** A swap's refund key comes from its own chain of the account (`m/84'/coin'/0'/2/index`), kept out of the address lists a site can read. The index is spent when it is reserved, so a swap that fails after the key was sent never reuses it, and the record of the swap (its scripts, keys, height and index) is kept before the target is returned, so a refund can be built later from nothing but the record and the account.
- **The invoice reader is the browser's own.** BOLT 11 is decoded in `src/payments/lightning/bolt11.ts`: bech32 without the 90-character limit, the amount in millisatoshis, strict tagged fields, the payee recovered from the signature and checked against the `n` field when there is one, and unknown required feature bits refused. It is held to the BOLT 11 vectors by an independent verifier (`scripts/vectors/bolt11-vectors.mjs`).
- **The node is the same shape as the THORChain one.** `BOLTZ_NET_0_1` is a `browserOnly` module answered by the built-in node `Boltz (api.boltz.exchange)`, Connection L1, under `local-node:boltz`. A call that creates a swap and fails after the request may have left is a `timeout`, never `unavailable`, so the router does not try another provider and make the swap twice.

## Context

A swap is a contract between the person and a service that is paid to be trusted for a few hours. The service builds the address; the person's coins are locked in whatever that address is. Everything the service sends is a claim, and the only claim worth nothing to check is one the browser can recompute from what it already knows. The service publishes its tree and its key order in its open-source library. The facilitator is the only party that sees both the invoice and the refund key, so it is also the only place where they can be checked against each other.

## Alternatives considered

- **Trusting the address and checking the tree.** Rejected: a tree that is right on an address built for another internal key is a swap Boltz can spend alone.
- **Comparing the address with the one Boltz returns for a second, identical request.** Rejected: it proves consistency and nothing about who can spend.
- **A refund key from the address list a site can read.** Rejected: the key would tie the swap to an address a page knows, and a page that read the list could tell which payments were swaps.
- **Reserving the refund key at `quote`.** Rejected: every render of the sheet would spend an index and tell Boltz a key it never pays.
- **Skipping a malformed field of an invoice, as a lenient reader does.** Rejected for the fields the payment depends on (hash, secret, description, payee): the BOLT 11 vectors list such an invoice as invalid, and a lenient reader would pay an invoice it did not fully read.

## Reasoning

The browser has to be able to stand behind a swap with nothing but the record it kept. Rebuilding the tree and the address, bounding what the service asks for, and keeping the swap before any coins move turns "Boltz is honest" into "Boltz can refuse or delay, and the coins come back after the height we saw". Splitting `quote` from `prepare` keeps the privacy line where the facilitator contract put it: Boltz learns a pair and an amount from ranking, and the invoice only from a person who paid.

## Consequences

- A change to the service's script or key order makes every swap refuse until the browser is updated. That is the intended failure: the coins are never locked in something the browser cannot read.
- A cancelled sheet leaves no trace at Boltz, and a paid one leaves a record on this computer that the refund and the status follow read.
- The window of the refund height is a number taken from the service's sample configuration (1008 blocks for a Taproot swap, plus a day) and not yet from a live quote, so production is unconfirmed; it is *provisional* until a real quote is compared with it.
- The invoice reader carries a maintenance load: BOLT 11 gains a field now and then, and an unknown required one is refused.

## Reversibility

- **Cost to reverse:** moderate. The verification is two durable files over an injected fetch; the record's shape is read by the refund and the status follow, so changing it means a migration of the records kept.
- **What would make us revisit:** the service changing its tree, its key order or its timeout configuration; a Taproot swap format that makes the internal key a fixed unspendable one; a wish to settle through a second service.
