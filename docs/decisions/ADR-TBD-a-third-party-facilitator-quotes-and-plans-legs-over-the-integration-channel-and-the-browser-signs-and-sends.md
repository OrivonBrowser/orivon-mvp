# ADR-TBD: A third-party facilitator quotes and plans legs over the integration channel, and the browser signs and sends

- **Status:** accepted
- **Date:** 2026-11-03
- **Type:** security / architecture
- **Decided by:** AI recommendation accepted by default

## Decision

A site can offer payment routes to the person who installs it. The integration is a `payment` item that declares the legs it can carry out (`swap:ETH>USDC`) and speaks `FACILITATOR_0_2`, a code whose page answers `quote`, `check`, `prepare`, `status` and `next`, asked by the browser alone. A route Orivon ships is the same kind of integration, held to the same rules. The browser asks it, and the browser alone signs, sends and judges the result.

- **The quote carries a pair and an amount.** Before the person has pressed Pay, the facilitator is sent the asset it takes in, the asset it pays out and the amount, and nothing else: not the paying site, not the destination, not the person's addresses or balances, not the order. It answers with a leg, which the planner checks as it checks the built-in direct transfer's. The page that answers cannot learn who asked: the router hands a hosted page only the depth and the deadline of a call.
- **The destination goes over after Pay, once.** `prepare` carries the destination and the refund address and returns the steps to sign. The steps are kept for that one confirmed leg and discarded when it ends.
- **The facilitator's steps are bounded by the quote.** A leg is Ethereum calls on the chain of the asset the person pays, or a Bitcoin deposit to an address the page gives, and may ask one more step later (a spend of coins locked to the leg's key). An Ethereum call goes to a contract the quote named, moves at most the input (the sum of the values, for Ether), and an approval, by the token's own `approve` or Permit2's, is of the input token, to a named spender, for at most that amount and not past the quote's end. Any other call of a pinned token, a signature of a message or of typed data, and a second chain are refused, and the number of signatures is fixed at quote time (at most four). A refused plan is refused whole and the integration is struck for a malformed answer with fixed words, never its own. A facilitator may name a public router and send it any calldata in the last request: the person's sheet, decoded by the browser, is the check there.
- **A quote names contracts that are the facilitator's own.** A quote that names Permit2, a pinned token other than the one that goes in, or a contract the browser uses for its own reads is dropped: those contracts act for other people.
- **The facilitator writes no fact of a signature.** The facilitator's words (its name for the route, its refund promise) are shown only where the sheet shows a provider's words, as the integration's own, and the signature sheet shows the installed Crypto's reading of the bytes it is asked to sign, under the Crypto's name.
- **The browser decides what it can check.** A token payout ends a leg only when a receipt, read through the person's own node and checked by the light client, shows `Transfer` logs of the pinned output token to the destination for at least the quoted output; a transaction the facilitator's `status` names counts only when it carries the id of the person's deposit. Ether and Bitcoin outputs end on the transaction the facilitator names being in a block, and a paid Lightning invoice on the proof the facilitator gives, which the browser keeps unread ([ADR-TBD](ADR-TBD-a-payment-integration-owns-its-services-checks-and-core-the-money-rules.md)). A `failed` or a `returned` from the facilitator is taken; a status that cannot be checked leaves the leg waiting.
- **The install gate lifts for payment, on a narrow footing.** A payment item is the logic class with no network, it may read codes and call its sibling node's code, and it may write only through codes its prompt names. It cannot name the person's keys or payments (`ETH_0_1` is the code the browser signs through; a payment that uses it is refused). A declared leg the browser cannot carry out refuses the whole install.
- **No facilitator in a private window.** A payment item is never carried into a private session, whatever its record says, and the registry builds none there.

## Context

A person who wants a route Orivon does not ship has no way to add one, and a site that runs a swap service has no way to
offer it. The integration channel already lets a hosted page answer a standard's functions, and the payments planner ranks,
checks and runs a leg for any `Facilitator` and `LegExecutor` it is given.

The risk is what a third party can ask the browser to sign. A swap contract is not a vault: it takes the person's funds and
pays out later, and a hostile or hacked facilitator can name a contract that keeps them, ask for an unlimited allowance for
its own address, or report a swap paid that never arrived so that the next leg spends on a claim. The answer cannot be to
make the facilitator trustworthy, so it is to bound what it can make the person sign.

## Alternatives considered

- **Let the facilitator return a finished transaction for the browser to sign without reading it.** Rejected: that is a signing oracle for any site that can be installed.
- **Send the destination with the quote.** Rejected: every quote request would carry the person's address to every installed facilitator, including the ones that are not chosen.
- **Sign what the facilitator asks, and let the signature sheet's decoding carry the person's check.** Rejected as the only check: the sheet sees a call to an unknown contract and cannot say that it is not the one the quote named. The bounds are checked first, and the sheet is the person's second look.
- **Accept the facilitator's `status` as the end of a leg.** Rejected: see Context.
- **Allow message and typed-data signing, for services that use permits.** Rejected for now: a typed-data signature is a spending authority the sheet does not yet decode for these shapes. A route that needs it is not offered.
- **Allow a facilitator to name routes of any chain.** Rejected for now: Ether on mainnet, the pinned tokens, Bitcoin and Lightning are the assets the browser's executors cover; the declared legs outside them refuse the install, so the person is told at install and not at payment.

## Reasoning

A route from a stranger is bounded by what the browser checks itself: what it signs, where the proceeds must land, and,
for a token, whether they landed. None needs the stranger to be honest. What remains is the exposure the person accepts by
choosing the route: that the contract the quote named keeps the funds (the sheet says "not rated" and ranks the route after
the browser's own), that an approval stays set if the person declines the last signature (the allowance is the exact input),
and that a payout the browser cannot read is only as true as the facilitator's word.

## Consequences

- The bounds in `src/payments/facilitator-steps.ts` are *provisional*: a facilitator that needs a shape they refuse (a
  multicall that approves and swaps, a permit) will show which bound to widen, and each widening is a change with a test.
- A person who signs an approval and declines the next signature is left with an allowance of the input to the named
  spender. The sheet shows the approval as what it is; the browser does not revoke on the person's behalf.
- A token payout made by another party's transaction counts only when it carries the id of the person's deposit, and one
  payout cannot end two legs. A payout that does not carry it leaves the leg waiting, and the slow-payment card the runner
  raises is the person's signal.
- A facilitator is asked for quotes only while the browser can check a receipt, which needs the light client on.
- A facilitator that is removed while a leg of its own is under way leaves that leg stored: the runner asks nothing until it
  is added again.
- Every installed facilitator answers a quote on every payment sheet, within the planner's time limits, and a slow one costs
  the sheet its wait.
- Orivon holds a test facilitator and a test node beside it (`test/apps/integrations/swap-facilitator/`) so the path runs in
  the end-to-end suite without a real service.

## Reversibility

- **Cost to reverse:** moderate. The code and its module are a published surface once an app is written for it, and the install gate's lift is one table row.
- **What would make us revisit:** a real facilitator that needs a shape the bounds refuse, a route whose payout is not a token transfer, a case of the sheet showing a facilitator's wording as a fact, or a leg that stays parked after its facilitator was removed often enough to need a way out.
