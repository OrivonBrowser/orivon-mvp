# ADR-TBD: A THORChain swap is deposited with the browser's own memo and done when the destination chain shows it

- **Status:** accepted
- **Date:** 2026-10-31
- **Type:** security / architecture
- **Decided by:** AI recommendation accepted by default; the vault's two-operator agreement is the owner's decision

## Decision

A THORChain leg of a payment route (Bitcoin for Ether or USDC, or either for Bitcoin) is built and judged by the browser, not by THORNode.

- **The browser writes the memo.** `=:ASSET:DESTINATION:LIMIT`, from the pinned asset table, the destination the person gave and a limit 1% under the quote's expected amount, with no affiliate. The memo THORNode returns with the final quote is compared with it and never used.
- **The router is pinned.** A deposit from Ethereum goes to `depositWithExpiry` on the one router address pinned for the chain in `src/wallet/eth/decoders/thorchain-router.ts`, and a router that a quote or the vault list names which is not that one gives no route. The same table lets the signature sheet read a call to it as a deposit to THORChain, and read any other call to a router as an unknown contract.
- **A token deposit signs an exact allowance with it.** The allowance is the amount deposited, signed with the deposit on the next nonce and sent first, so the router can pull what the person confirmed and nothing is left over.
- **A vault is deposited to only when two independent operators name it.** The vaults (`inbound_addresses`) are asked of every THORNode operator in the list in `src/payments/clients/thornode-operators.ts`, and a chain has a vault only when every operator that answers names the same address and, for Ethereum, the same router, with at least two operators run by different parties answering. A chain they differ on, or one an operator does not list, has none; a pause either operator reports shows; fewer than two answering is no answer. The check sits where the vault is chosen (`vaultFor`), so the quote and the preparation after the person presses Pay pass it, and so does the executor before it builds or signs. It holds for the chain the swap pays out on as well, for a payout on a chain the operators disagree about is not a payout to rely on. A deposit signed and held before it is sent, on either chain, is checked again by `heldDepositDoubt` (the vault, for Ethereum the router too, and a pause on either chain of the swap): it goes only while the operators still name the vault it pays, ends unsent when they name another one or a chain is paused, and waits, with nothing sent, while fewer than two of them agree or a read fails, until the deposit's validity runs out. A stop inside the grace of a send that was tried waits as well, for the network may be about to show the bytes, and the leg ends unsent only if they stay unknown after it. While a deposit is signed and not sent, no other payment is begun from its address: a later nonce taken behind an unsent one is stuck if the deposit never goes. A disagreement is written to the log with what each operator said, and the node's row counts a read of the vaults on which they differ on a chain this build pays as a strike of its own kind (three inside ten minutes make the row failing, and an answer to a quote does not clear them). The quote and the status of a deposit may come from one operator, the first that answers (the next is asked only when an ask to the first fails, whether no reply, a server error or a reply that is not an answer, so a deposit the first has not seen is not asked of the second): they are checked against the vault and against the destination chain. The independence of the two operators in the list, and that Liquify's gateway answers without a key, are *provisional*: a practice test against the real operators settles them.
- **The fee a Bitcoin deposit must pay is the lower of the operators' rates.** The vault's fee rate is only a floor under what the wallet pays (the larger of the two applies), so one operator that names a very high rate must not be able to raise the fee: the agreed rate is the smaller of the figures given, and an operator that gives none gives no floor. The outbound fee and the dust threshold are the larger of the figures, for those only make a swap unavailable.
- **Vaults are read again after Pay.** The deposit goes to the vault the operators name then, and the leg is refused on a pause, an unusable vault, a price that now pays less than the person confirmed, or an amount under the node's dust threshold or recommended minimum.
- **A Bitcoin deposit has a fixed shape.** The vault is output 0, one data output carries the memo (at most 80 bytes, so a USDC memo uses the short form the pinned table shows names that contract alone), the rest is the person's own change, every input is the person's own coin because THORChain refunds to the first input's address, and the fee is at least THORChain's rate (the lower of the operators').
- **Done means the destination chain shows it.** THORNode only names outbound transactions. Each is read from its chain and counts when it carries `OUT:` or `REFUND:` and the deposit's id as its memo, pays the address the person gave (or the address the deposit came from, for a refund), and for a payout at least the least amount confirmed. Ethereum evidence is a receipt the light client checked with the pinned router's own `TransferOut` log, without a `TransferFailed` of the router for the same payee and memo (*provisional*: whether the pinned router writes that event is settled by a mainnet-fork run).
- **An Ether payout does not go to a contract.** The router sends Ether with a 2300-gas stipend and, when the payee refuses it, hands it back to the vault and still writes the payout. The destination's code is read through the light client when the leg is prepared and again before the deposit is signed, and a payout of Ether to an address that holds code (a proxy wallet, or an account that delegates to code) is refused. A token payout is not read, because the router reverts when a token transfer fails.

## Context

THORNode is a public server whose answers nothing proves (Connection L1). A hostile or intercepted one can return a memo that pays another address, an affiliate with a fee, a limit of 0, a look-alike token or a router it controls, and can report a swap done with an outbound transaction that does not exist, which would let the next leg of a route spend money that never arrived.

## Alternatives considered

- **Use the memo and router the quote returns.** Rejected: each is a field a hostile node can set to pay itself.
- **Refuse the vault the quote returns and use the one `inbound_addresses` lists.** Rejected as a remedy: both answers come from the same single, unproven server, so the trust moves and does not go away.
- **Take the vault two operators agree on by majority.** Rejected: an operator that names another vault than the others is a reason to offer no swap, not one to outvote; funds sent to a wrong vault are lost.
- **Count two servers of one operator as two.** Rejected: the agreement is worth what the independence of the parties is, so an operator counts once however many servers it runs.
- **Take the swap as done when THORNode says its outbound is signed.** Rejected: see Context; the runner would start the next leg on a claim.
- **Approve the router for an unlimited amount, once.** Rejected: the router is then trusted with every later balance of the token, for a saving of one signature.
- **Cache the inbound addresses.** Rejected: THORChain retires vaults and tells integrators never to cache them; funds sent to a retired vault are lost.

## Reasoning

The memo, the asset, the destination, the limit and the router are written by the browser or checked against a table it holds, so a node that lies about them makes a leg unavailable and cannot send the funds elsewhere. The vault is the one field that decides where funds go and that the browser cannot derive: a Bitcoin deposit pays that address directly, an Ether deposit is forwarded to it by the pinned router, and a USDC deposit is credited to it, and a well-formed address of an attacker's passes every check of shape. So it is taken only where two independent operators name it, and read again after Pay. A single dishonest or intercepted node can then make a swap unavailable but cannot redirect one. What remains is two operators that collude, or one attacker who sits in front of both; the list is chosen for independent parties, and a list of fewer than two offers no swap at all. Tying done to the destination chain keeps a route's later legs from spending on a claim.

## Consequences

- The router address and the layouts of its `Deposit` and `TransferOut` events are pinned in code, and a change of either by THORChain stops Ethereum legs until a release updates them.
- A swap needs every operator that answers to name the same vault. While THORChain rotates its vaults the operators can differ for a moment, and a swap asked then is unavailable until they agree. With one operator in the list there is no swap: adding an operator is a change to `thornode-operators.ts` and to the places that name the hosts the browser reaches.
- A swap whose payout is below the memo's limit is refunded by THORChain, and the leg ends failed with the refund seen on chain.
- A leg whose payout is never seen stays confirming; this build sets no time after which it fails.
- A Bitcoin payout is recognised only from a transaction whose one data output is exactly `OUT:` and the deposit's id, so a payout batched with others under another memo is not recognised.

## Reversibility

- **Cost to reverse:** cheap for the checks, moderate for the pins: the router is one table row and the events two constants, and a replacement is one release.
- **What would make us revisit:** a real swap showing that the outbound fee counts against the limit so that a good swap is refunded, THORChain changing its router or memo forms, a batched Bitcoin payout seen in use, or vault rotations that keep two operators apart for long enough to make swaps unavailable in use.
