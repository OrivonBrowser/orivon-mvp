# ADR-TBD: A Lightning swap is taken back by its time lock and proved by its claim on chain

- **Status:** proposed
- **Date:** 2026-11-03
- **Type:** security / architecture
- **Decided by:** AI recommendation, to be confirmed by the owner at release (the owner chose the script-path refund)

## Decision

The coins of a Boltz swap come back only through the swap's refund leaf, after the swap's refund height, signed by the person's own refund key. The Account signs no MuSig2 partial signature, so Boltz cannot claim cooperatively: it claims through the claim leaf, and that puts the preimage on chain. The browser ends a Lightning leg when the lockup is spent through the claim leaf with a preimage whose sha256 is the payment hash of the invoice it read itself, and for no other reason.

- **The leg ends on the chain, not on Boltz's word.** Boltz is asked where the swap is (`invoice.paid`, `transaction.claim.pending`, `transaction.claimed` are the three words that send the executor to look). The leg is `done` only when the transaction that spent the lockup is read from the person's Bitcoin node, its id is the one asked for, its witness is the claim leaf's, and its preimage hashes to the payment hash. A word without that, or a claim with another preimage, leaves the leg `confirming` and the refund armed. A Boltz that cannot be reached delays only the word: the executor asks it less often (a minute, doubling to fifteen) and reads the chain meanwhile. Nothing that Boltz says or fails to say moves a leg to `failed`, and neither does a missed read of the person's own node: once a lockup's bytes may have gone out, the leg is failed only at the refund height, and only when neither the node nor the swap address's own list holds the lockup.
- **The refund is built from the kept record alone.** The record the facilitator kept before the address was returned holds the payment hash, the two keys, the height and the index of the refund key. The executor rebuilds the tree, the output and the address from those four things and refuses a record that disagrees with its own rebuilding. The refund spends the one outpoint of the person's own signed lockup, sets `nLockTime` to the height and `nSequence` to `0xfffffffd`, carries the refund leaf and its control block, and pays the first address of the person's own Bitcoin list. The tip is read from the person's own node, never from Boltz. The list of coins at the swap address is a check and not a gate: an address crowded with coins cannot be listed, and a refund of a spent coin cannot confirm, so a list that cannot be read does not hold the signature back. The refund is signed only when the main Bitcoin Account gives the refund key of the record; with another Account main, the refund stays due and waits, and the coins stay refundable once that Account is main again. *Provisional*: the panel's words for this wait do not yet name the Account.
- **The signer refuses everything else with those keys.** The refund keys are on a chain of the first account that no address list reaches (`m/84'/coin'/0'/2/index`). The Bitcoin Account signs a `btc-swap-refund` payload only: it reads the PSBT, checks that the leaf is the refund leaf of the key at that path and that the time lock and the sequence are the leaf's, and signs the script-path digest. The ordinary PSBT payload refuses any input with a leaf script, and a path on the refund chain is no path it signs. The two calls that reach those keys (`swapRefundKey`, `signSwapRefund`) are in `browserOnly` groups of `BTC_0_1`, so a page is denied them whoever it is.
- **The lockup is checked once more before it is signed.** The amount is exactly the one the record names, the output goes to the rebuilt address, at least 36 blocks remain before the height (*provisional*), the invoice outlives the confirmation time, the wallet gives back the refund key of the record, and no coins were sent to the swap before. Otherwise the leg is refused and nothing is signed. The same two limits are checked again before a signed lockup is sent for the first time, and before one the node forgot is sent again, so a lockup held across a relaunch or an outage, or dropped from a mempool, is never sent once the invoice has lapsed or too few blocks remain.
- **The refund is asked of the person, always.** With a tab open it is asked there; with none (the tab closed, or the next launch) it is asked over the wallet's activity page as "A payment in progress". An answer of no, or a sheet that closes, leaves the leg `refund-pending` and asked again from the panel and at the next launch, never in a loop. A refund signed once is held in the leg's state, sent again until it has a confirmation, and never signed a second time: the leg is `refunded` only when the refund is confirmed, so a refund that the network drops or a late claim that replaces it is seen, not assumed.
- **The swap file.** The kept swaps and the next refund index are in `<userData>/payments/boltz-swaps.json`, written whole and atomically, read strictly, and a record that does not fit is kept as text and never acted on. A refundable swap is never dropped to make room: only a settled one, oldest first, and a full file refuses a new swap.

## Context

A submarine swap can end three ways: Boltz pays and claims, Boltz and the person sign a cooperative refund, or the person waits for the height. The cooperative ways need the person's MuSig2 partial signature, which is a signature over a transaction the person has not read, asked of a service that is paid to be trusted for a few hours. The owner chose to give the service no such signature. What is left is a refund that waits up to the swap's whole window, and a claim that Boltz makes in the open.

## Alternatives considered

- **Cooperative claim and cooperative refund.** Rejected by the owner: they hand a partial signature to the counterparty, and the Account would need a MuSig2 signing path of its own.
- **Ending the leg on `invoice.paid`.** Rejected: it would make a word of the service the proof of a payment. The preimage on chain is a proof nobody but the payee and Boltz could produce.
- **Taking the preimage from Boltz's API.** Rejected for the same reason, and because the status module would then carry a secret.
- **A refund address Boltz supplies.** Rejected: the destination of the person's coins is never something the service says.
- **A fresh address of the person's own list for the refund.** *Provisional*, the owner's call: the threat model asks for it, and this build pays the first address of the list, the one that funded the lockup, because the refund payload pins its payee to the address of the funding input. A fresh address would not link the refund to the lockup on chain; it needs the payload to accept any address the decoder confirms as the person's own. What would settle it: the owner's answer.

## Reasoning

Every input that decides where the person's coins go is something the browser held before the lockup was signed, or a transaction the person's own node shows. That makes the refund independent of the service, and the end of the leg unforgeable by it.

## Consequences

- A swap that fails after the lockup returns the coins only at the refund height, which can be days away (the upper bound is 1152 blocks). The panel says so; there is no earlier way back without the cooperative signature.
- A claim that lands after the height, while the leg is `refund-pending`, ends the leg paid: the refund finds the claim on chain, with the preimage of the invoice, and the runner's table has a `refund-pending` to `done` move for it. A claim locks nothing again, so a resumed refund still never locks funds a second time.
- A third-party Account refuses every PSBT payload, so a Lightning leg fails before any coins are locked when the person's Account is one.
- The executor reads the swap address's history and a transaction's bytes through `BTC_NET_0_1`, which reveals to the person's Bitcoin node that the browser follows that address. It is the address the node would see in the broadcast anyway.

## Reversibility

- **Cost to reverse:** moderate. The signer, the module members and the swap file's shape are what a cooperative path would change; the executor's end condition would stay the same.
- **What would make us revisit:** Boltz offering a refund that needs no partial signature before the height; a wish for an Account that signs MuSig2.
