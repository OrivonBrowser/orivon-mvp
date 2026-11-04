# ADR-TBD: A THORChain swap is deposited with the browser's own memo and done when the destination chain shows it

- **Status:** accepted
- **Date:** 2026-10-31
- **Type:** security / architecture
- **Decided by:** AI recommendation accepted by default

## Decision

A THORChain leg of a payment route (Bitcoin for Ether or USDC, or either for Bitcoin) is built and judged by the browser, not by THORNode.

- **The browser writes the memo.** `=:ASSET:DESTINATION:LIMIT`, from the pinned asset table, the destination the person gave and a limit 1% under the quote's expected amount, with no affiliate. The memo THORNode returns with the final quote is compared with it and never used.
- **The router is pinned.** A deposit from Ethereum goes to `depositWithExpiry` on the one router address pinned for the chain in `src/wallet/eth/decoders/thorchain-router.ts`, and a router that a quote or the vault list names which is not that one gives no route. The same table lets the signature sheet read a call to it as a deposit to THORChain, and read any other call to a router as an unknown contract.
- **A token deposit signs an exact allowance with it.** The allowance is the amount deposited, signed with the deposit on the next nonce and sent first, so the router can pull what the person confirmed and nothing is left over.
- **Vaults are read again after Pay.** The deposit goes to the vault listed then, and the leg is refused on a pause, an unusable vault, a price that now pays less than the person confirmed, or an amount under the node's dust threshold or recommended minimum.
- **A Bitcoin deposit has a fixed shape.** The vault is output 0, one data output carries the memo (at most 80 bytes, so a USDC memo uses the short form the pinned table shows names that contract alone), the rest is the person's own change, every input is the person's own coin because THORChain refunds to the first input's address, and the fee is at least THORChain's rate.
- **Done means the destination chain shows it.** THORNode only names outbound transactions. Each is read from its chain and counts when it carries `OUT:` or `REFUND:` and the deposit's id as its memo, pays the address the person gave (or the address the deposit came from, for a refund), and for a payout at least the least amount confirmed. Ethereum evidence is a receipt the light client checked with the pinned router's own `TransferOut` log, without a `TransferFailed` of the router for the same payee and memo (*provisional*: whether the pinned router writes that event is settled by a mainnet-fork run).
- **An Ether payout does not go to a contract.** The router sends Ether with a 2300-gas stipend and, when the payee refuses it, hands it back to the vault and still writes the payout. The destination's code is read through the light client when the leg is prepared and again before the deposit is signed, and a payout of Ether to an address that holds code (a proxy wallet, or an account that delegates to code) is refused. A token payout is not read, because the router reverts when a token transfer fails.

## Context

THORNode is a public server whose answers nothing proves (Connection L1). A hostile or intercepted one can return a memo that pays another address, an affiliate with a fee, a limit of 0, a look-alike token or a router it controls, and can report a swap done with an outbound transaction that does not exist, which would let the next leg of a route spend money that never arrived.

## Alternatives considered

- **Use the memo and router the quote returns.** Rejected: each is a field a hostile node can set to pay itself.
- **Refuse the vault the quote returns and use the one `inbound_addresses` lists.** Rejected as a remedy: both answers come from the same single, unproven server, so the trust moves and does not go away.
- **Take the swap as done when THORNode says its outbound is signed.** Rejected: see Context; the runner would start the next leg on a claim.
- **Approve the router for an unlimited amount, once.** Rejected: the router is then trusted with every later balance of the token, for a saving of one signature.
- **Cache the inbound addresses.** Rejected: THORChain retires vaults and tells integrators never to cache them; funds sent to a retired vault are lost.

## Reasoning

The memo, the asset, the destination, the limit and the router are written by the browser or checked against a table it holds, so a node that lies about them makes a leg unavailable and cannot send the funds elsewhere. The vault is the one field that decides where funds go and is taken on the node's word: it is checked for its shape (a well-formed address of the chain) and read again after Pay, but a well-formed address of an attacker's passes. A Bitcoin deposit then pays that address directly, an Ether deposit is forwarded to it by the pinned router, and a USDC deposit is credited to it. This build accepts that exposure, *provisionally*; the mitigation is to require the same inbound addresses from at least two independent THORNode operators before the signature, and it is an open question for the owner. Tying done to the destination chain keeps a route's later legs from spending on a claim.

## Consequences

- The router address and the layouts of its `Deposit` and `TransferOut` events are pinned in code, and a change of either by THORChain stops Ethereum legs until a release updates them.
- A swap whose payout is below the memo's limit is refunded by THORChain, and the leg ends failed with the refund seen on chain.
- A leg whose payout is never seen stays confirming; this build sets no time after which it fails.
- A Bitcoin payout is recognised only from a transaction whose one data output is exactly `OUT:` and the deposit's id, so a payout batched with others under another memo is not recognised.

## Reversibility

- **Cost to reverse:** cheap for the checks, moderate for the pins: the router is one table row and the events two constants, and a replacement is one release.
- **What would make us revisit:** a real swap showing that the outbound fee counts against the limit so that a good swap is refunded, THORChain changing its router or memo forms, or a batched Bitcoin payout seen in use.
