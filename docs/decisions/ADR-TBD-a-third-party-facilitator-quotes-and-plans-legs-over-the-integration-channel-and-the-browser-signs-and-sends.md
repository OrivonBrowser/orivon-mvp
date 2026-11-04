# ADR-TBD: A third-party facilitator quotes and plans legs over the integration channel, and the browser signs and sends

- **Status:** accepted
- **Date:** 2026-11-03
- **Type:** security / architecture
- **Decided by:** AI recommendation accepted by default

## Decision

A site can offer payment routes to the person who installs it. The integration is a `payment` item that declares the legs it can carry out (`swap:ETH>USDC`) and speaks `FACILITATOR_0_1`, a code with a quote group, a prepare group and a status group. The browser asks it, and the browser alone signs, sends and judges the result.

- **The quote carries a pair and an amount.** Before the person has pressed Pay, the facilitator is sent the asset it takes in, the asset it pays out and the amount, and nothing else: not the paying site, not the destination, not the person's addresses or balances, not the order. It answers with a leg in the same shape the built-in facilitators give, which the planner checks as it checks theirs. The page that answers cannot learn who asked: the router hands a hosted page only the depth and the deadline of a call.
- **The destination goes over after Pay, once.** `prepare` carries the destination and the refund address and returns the steps to sign. The steps are kept for that one confirmed leg and discarded when it ends.
- **The facilitator's steps are bounded by the quote.** A step is a transaction on the chain of the asset the person pays, to a contract the quote named, with a value at most the input (the sum of the values, for Ether; none, for a token) and data that is either the call the quote named or an `approve` of the input token to a named contract that is not a token, for at most the input. Any other call of a pinned token, any call on Permit2, any call whose selector hands out a right over a holding (`approve`, `increaseAllowance`, `setApprovalForAll`, `transfer`, `transferFrom`, `permit`, Permit2's `approve`) on a contract that is not that one bounded approval, a signature of a message or of typed data, a second chain and a step after a wait are refused. The number of steps is fixed at quote time. A refused plan is refused whole: nothing of it is signed, and the integration is struck for a malformed answer with fixed words, never its own.
- **Orivon's decoder writes every fact the person reads.** The facilitator's words (its name for the route, its refund promise) are shown only where the sheet shows a provider's words, as the integration's own, and the signature sheet describes the bytes it is asked to sign from the browser's decoders alone.
- **The browser, not the facilitator, decides when a leg is done.** The leg ends done only when a receipt, read through the person's own node and checked by the light client, shows `Transfer` logs of the pinned output token to the destination that add up to at least the quoted output. The transaction may be the person's own or the one the facilitator's `status` names, provided it is not older than the person's. A `failed` from the facilitator ends the leg with Orivon's own words. A status that cannot be checked leaves the leg waiting.
- **The install gate lifts for payment, on a narrow footing.** A payment item is the logic class with no network, it may read codes and call its sibling node's code, and it may write only through codes its prompt names. It cannot name the person's keys or payments (`ETH_0_1` is the code the browser signs through; a payment that uses it is refused). A declared leg the browser cannot carry out refuses the whole install.
- **No facilitator in a private window.** A payment item is never carried into a private session, whatever its record says, and the registry builds none there.

## Context

The built-in facilitators (a direct transfer, Uniswap, THORChain) were all written and bounded by Orivon. A person who wants a route Orivon does not ship has no way to add one, and a site that runs a swap service has no way to offer it. The integration channel already lets a hosted page answer a standard's functions, and the payments planner already ranks, checks and runs a leg for any `Facilitator` and `LegExecutor` it is given.

The risk is what a third party can ask the browser to sign. A swap contract is not a vault: it takes the person's funds and pays out later, and a hostile or hacked facilitator can name a contract that keeps them, ask for an unlimited allowance for its own address, or report a swap paid that never arrived so that the next leg spends on a claim. The answer cannot be to make the facilitator trustworthy, so it is to bound what it can make the person sign and to take no word of it for what was received.

## Alternatives considered

- **Let the facilitator return a finished transaction for the browser to sign without reading it.** Rejected: that is a signing oracle for any site that can be installed.
- **Send the destination with the quote.** Rejected: every quote request would carry the person's address to every installed facilitator, including the ones that are not chosen.
- **Sign what the facilitator asks, and let the signature sheet's decoding carry the person's check.** Rejected as the only check: the sheet sees a call to an unknown contract and cannot say that it is not the one the quote named. The bounds are checked first, and the sheet is the person's second look.
- **Accept the facilitator's `status` as the end of a leg.** Rejected: see Context.
- **Allow message and typed-data signing, for services that use permits.** Rejected for now: a typed-data signature is a spending authority the sheet does not yet decode for these shapes. A route that needs it is not offered.
- **Allow a facilitator to name routes of any chain.** Rejected for now: Ether on mainnet and the pinned tokens are the assets the browser's executors and receipt checks cover; the declared legs outside them refuse the install, so the person is told at install and not at payment.

## Reasoning

A route from a stranger is as safe as the three things the browser checks itself: what it signs, where the proceeds must land, and whether they landed. None of the three needs the stranger to be honest. What remains is the exposure the person accepts by choosing the route: that the contract the quote named keeps the funds (the sheet says "not rated" and ranks the route after the browser's own), and that an approval signed for a contract stays set if the person declines the last signature (the allowance is the exact input and the route's contract is named in the quote, so the exposure is that one amount to that one named contract). The built-in routes are ranked by what the browser can verify; a route it can verify less is shown after them and says so.

## Consequences

- The bounds in `src/payments/facilitator-steps.ts` are *provisional*: a facilitator that needs a shape they refuse (a permit, a multicall that approves and swaps) will show which bound to widen, and each widening is a change to those tables with a test.
- A person who signs an approval and declines the next signature is left with an allowance of the input to the named contract. The sheet shows the approval as what it is; the browser does not revoke on the person's behalf.
- The leg's evidence is token `Transfer` logs of the pinned output token. A route that pays Ether, or a token outside the pinned table, is not offered. A route whose payout is made in several transactions counts only the person's own transaction or the one `status` names. A transaction `status` names counts only when it is not the person's own, is mined at a block no earlier than the person's, and holds one `Transfer` of the output token to the destination for at least the quoted amount that was sent by a contract the quote named and was not already the payout that ended another leg (the pair of transaction id and the position of the event is recorded on the leg that it ended). A facilitator therefore cannot end a leg with another payer's transfer to the same destination, or with one payout for two payments. What remains is a payout from a named contract that was made for someone else, which the contract's own honesty bounds; a payout that comes from an address the quote did not name leaves the leg waiting.
- An installed facilitator is asked for quotes only while the browser can check a receipt, which needs the light client on. With it off the sheet lists none of its routes, as it lists none of Uniswap's or THORChain's, because a payment that could never be confirmed is not offered.
- A facilitator that is removed while a leg of its own is under way leaves that leg parked: the state stays on disk and the runner does not ask the removed facilitator anything.
- Every installed facilitator answers a quote on every payment sheet, within the planner's time limits, and a facilitator that is slow costs the sheet its wait.
- Orivon holds a test facilitator and a test node beside it (`test/apps/integrations/swap-facilitator/`) so the whole path runs in the end-to-end suite without a real service. Its signing sheet is covered up to the signature; the receipt that ends a leg is covered by unit tests, because the light client cannot prove a mainnet receipt in the test build.

## Reversibility

- **Cost to reverse:** moderate. The code and its module are a published surface once an app is written for it, and the install gate's lift is one table row.
- **What would make us revisit:** a real facilitator that needs a shape the bounds refuse, a route whose payout is not a token transfer, a case of the sheet showing a facilitator's wording as a fact, or a leg that stays parked after its facilitator was removed often enough to need a way out.
