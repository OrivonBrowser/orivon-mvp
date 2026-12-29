# ADR-0189: A Boltz swap is rebuilt and bounded before the person's coins are locked in it

- **Status:** proposed
- **Date:** 2026-10-31
- **Type:** security / architecture
- **Decided by:** AI recommendation, to be confirmed by the owner at release

## Decision

The Lightning leg of a payment (Bitcoin on chain in, a Lightning invoice paid out) is a submarine swap at Boltz. The Boltz package (`src/packages/boltz/`) does not trust a word Boltz says about the swap. It reads the invoice itself, locks to a key of the person's Account that the browser chose, and, when Boltz answers with a swap, rebuilds both leaves of the swap's Taproot tree from its own payment hash, its own refund key and the key and height Boltz named, compares them byte for byte, and computes the address as the Taproot output of the MuSig2 aggregate of Boltz's key and its own, in that order, tweaked by the tree. A swap whose address differs by one byte is refused before any coins move. The lockup amount, the refund height and the invoice are bounded by what the quote showed.

- **`quote` and `prepare` are split at the money.** `quote` reads the pair's fees and limits and nothing else, so drawing the payment sheet tells Boltz nothing of who pays or is paid. `prepare`, called only after the person has paid, names the invoice and asks Boltz for the swap. `check` runs at Pay.
- **The address is recomputed, not compared with a claim.** The local computation is MuSig2 key aggregation of `[Boltz's key, the refund key]`, the order the service uses, tweaked with the root of the two-leaf tree (`lock-tree.ts`; vectors from the service's own library in `integration/tests/lock-tree-vectors.json`).
- **Bounds.** The lockup is at least the invoice and at most the quoted ceiling; when the price has changed, `prepare` returns the new amounts with no step and the sheet is shown again. The refund height is 72 to 1152 blocks beyond the tip of the person's own Bitcoin node (*provisional*: the upper end is the 1008-block swap timeout of the service's sample configuration plus a day). The invoice is for the network the node serves and outlives the time a lockup takes to confirm (30 minutes, *provisional*).
- **The refund key is the leg's.** The browser takes a random index under 2^31 on the Account's leg-key chain (`m/84'/coin'/0'/2/index`), which no address list reaches, stores it with the leg, and gives the page the public key alone. There is no counter and no file of keys.
- **The record is on disk before anything is signed.** What the page needs to follow and refund the swap (network, id, payment hash, claim and refund keys, height, lock, amount, address) is the leg's `keep`, which the browser stores unread.
- **The invoice reader** (`src/payments/bolt11.ts`) is held to the BOLT 11 vectors by an independent verifier (`scripts/guards/vectors/bolt11-vectors.mjs`).
- **The node is the package's.** `BOLTZ_NET_0_1` is answered by the node of the same package, which talks to `api.boltz.exchange`.

## Context

A swap is a contract between the person and a service that is paid to be trusted for a few hours. The service builds the address; the person's coins are locked in whatever that address is. Everything the service sends is a claim, and the only claim worth nothing to check is one the browser can recompute from what it already knows. The service publishes its tree and its key order in its open-source library. The facilitator is the party that sees both the invoice and the refund key, so it is where they are checked against each other; core holds no lock and no Boltz code ([ADR-0280](ADR-0280-a-payment-integration-owns-its-services-checks-and-core-the-money-rules.md)).

## Alternatives considered

- **Trusting the address and checking the tree.** Rejected: a tree that is right on an address built for another internal key is a swap Boltz can spend alone.
- **Comparing the address with the one Boltz returns for a second, identical request.** Rejected: it proves consistency and nothing about who can spend.
- **A refund key from the address list a site can read.** Rejected: the key would tie the swap to an address a page knows, and a page that read the list could tell which payments were swaps.
- **The rebuild in core.** Rejected: core would hold one service's scripts and change with them.
- **Skipping a malformed field of an invoice, as a lenient reader does.** Rejected for the fields the payment depends on (hash, secret, description, payee): the BOLT 11 vectors list such an invoice as invalid, and a lenient reader would pay an invoice it did not fully read.

## Reasoning

A swap has to be something its owner can stand behind with nothing but the record kept. Rebuilding the tree and the address, bounding what the service asks for, and keeping the swap before any coins move turns "Boltz is honest" into "Boltz can refuse or delay, and the coins come back after the height we saw". Splitting `quote` from `prepare` keeps the privacy line where the facilitator contract put it: Boltz learns a pair and an amount from ranking, and the invoice only from a person who paid.

## Consequences

- A change to the service's script or key order makes every swap refuse until the package is updated. That is the intended failure: the coins are never locked in something the package cannot read.
- A cancelled sheet leaves no trace at Boltz, and a paid one leaves a record on this computer that the refund and the status follow read.
- The window of the refund height is a number taken from the service's sample configuration (1008 blocks for a Taproot swap, plus a day) and not yet from a live quote, so production is unconfirmed; it is *provisional* until a real quote is compared with it.
- The invoice reader carries a maintenance load: BOLT 11 gains a field now and then, and an unknown required one is refused.

## Reversibility

- **Cost to reverse:** moderate. The record's shape is read by the refund and the status follow of swaps already made, so changing it means reading the old version too.
- **What would make us revisit:** the service changing its tree, its key order or its timeout configuration; a Taproot swap format that makes the internal key a fixed unspendable one; a wish to settle through a second service.
