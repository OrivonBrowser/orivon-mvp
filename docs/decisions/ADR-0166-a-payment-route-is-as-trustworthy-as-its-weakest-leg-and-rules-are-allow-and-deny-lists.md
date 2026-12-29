# ADR-0166: A payment route is as trustworthy as its weakest leg, and a person's rules are allow and deny lists

- **Status:** proposed
- **Date:** 2026-10-29
- **Type:** architecture
- **Decided by:** owner for the principles (facilitators are ranked by the person; privacy protocols are a rule, not a type);
  AI recommendation for the planner's shape and for the readings marked provisional below

## Decision

The browser composes a payment from **legs** that facilitators offer, in `src/payments/`, a pure directory with no Electron.

1. **Legs and routes.** A facilitator is asked for a leg by an asset pair and an amount (`LegRequest`), and answers with legs
   that carry a fee, an expiry, a duration, a custody model and what happens if the leg fails. The browser chains up to three
   legs into a route, asking backwards from the payee so that each leg is asked to deliver what the leg after it needs. At
   most twenty routes are kept. A route expires with its earliest leg. A facilitator may state which pairs it serves
   (`serves(from, to)`, a pure read of what it supports and never of the person's holdings): a pair it does not serve is not
   asked, so a quote call is spent only where an answer is possible. An ask is read for at most eight accepts, and an accept
   that repeats an asset of an earlier one is refused (`too-many` and `duplicate`), so a page cannot widen the requests the
   facilitators receive.
2. **Quote and prepare are two calls.** `quote(LegRequest)` carries the pair and the amount only and serves ranking and every
   render of the sheet. `prepare(leg, { destination, refund })` is called by main after Pay and before the leg's first signature
   (for a later leg, when the runner reaches it). Direct transfer and Uniswap implement `prepare` locally and send nothing that
   carries an address; Boltz and THORChain send the destination only then. A prepared answer is compared with the quoted leg:
   for the first leg a changed amount, fee or contract re-shows the sheet and waits for a new Pay; for a later leg the person's
   rules are checked again and a broken rule stops the leg. The channel of a third-party facilitator exposes the same two calls.
3. **The request does not depend on the holdings.** The requests are derived from the accepts and a list of supported assets;
   the person's holdings are read after the quotes return. The set of pairs asked therefore tells a facilitator nothing about
   who is paying.
4. **Every answer is checked, whoever gave it.** A leg is dropped when its pair differs from the request, its output is below
   the amount asked, its quote has expired, or its mechanism is not one the quoter declared. The provider is the quoter's
   origin. A quote is trusted for five minutes at most. The work is bounded before any call: a fixed number of quote calls
   per ask and a few legs kept per answer.
5. **A route's score is its weakest leg.** A leg's score comes from the Web3 Score providers' operation axis. Any leg nobody has
   rated makes the route `not rated`; the sheet then shows the leg's inputs (custody, time locks, who can stop it) and never a
   guessed number.
6. **Rules are allow and deny lists, all off by default**, kept per payment type: never custodial, at most a fee, prefer
   Lightning, only these facilitators, always shield through a protocol. The rule set is picked by the payment type of the funds
   that leave the person's wallet (the source's code and kind), never by the accept. A rule that cannot be evaluated breaks the
   route, and the evaluation fails closed: a fee that cannot be priced in the ask's unit breaks the fee limit, and a rule whose
   inputs are missing or malformed breaks the route rather than passing it. `ignoreOnce` names rule kinds to set aside for one
   ask; it is a parameter of one call, never stored.
7. **Ranking** is the person's facilitator order, then the prefer-lightning rule, then the weakest-leg score with `not rated`
   below every rated route, then the fee, then the expected time, then the route id, so the order is total. A route that breaks
   a rule the person has not set aside is listed after every route that does not. Direct transfer is first only because the
   default facilitator order starts with it: the order is data, and the person's drag always wins.

Custody has four values: `none`, `time-locked`, `network` (the funds sit with a network of validators the person did not
choose, as in THORChain's vaults) and `custodial`.

## Context

Decisions 7 and 8 of the Integrations exploration: payment integrations are facilitators that offer legs, the browser composes
them and the person keeps the choice; privacy protocols are a rule per payment type, not an integration type. Facilitators cannot
be asked with the person's balances, because a quote request would then fingerprint what they hold. Quotes cost a network
call each, so the work is bounded.

## Alternatives considered

- **Build the requests from the holdings** (ask only for pairs the person can fund). Cheaper, but the pairs asked would reveal
  the assets held to every facilitator, including third parties.
- **Send the destination and a refund key with the quote.** One call instead of two, but the quote would carry an address, a key
  or an invoice to a facilitator before the person has paid, and a sheet render or a Cancel would create state at the facilitator.
- **Let a quoter state its own provider and score.** Rejected: an answer is a claim, and the origin and the score are the
  browser's to attach.
- **Score a route by its average.** Rejected: a chain is as trustless as its worst step.
- **Rank rule-breaking routes by priority along with the rest.** Rejected: the default route would then be one that breaks a
  rule the person set, and the sheet would need a second filter to avoid paying it.

## Reasoning

The planner is the part of payments that outlives any one facilitator, so it is pure and sits behind the injected quoters; a
facilitator can be replaced without touching it. Integer arithmetic in base units, with a refusal where a value would have to
be rounded, keeps the amount the payee receives at least the amount asked.

## Consequences

- Never-custodial refuses `network` as well as `custodial`. This is **provisional**: with it, a person who set the rule cannot
  pay through THORChain; the owner can narrow it to `custodial` alone, which changes one line and one test.
- A leg's custody, protocol and time locks are what the facilitator declares. A third-party facilitator can declare falsely, so
  the rules that read them (never custodial, always shield) are only as strong as that declaration, and the operation score is
  what the person's providers judge. The sheet shows the declared inputs next to the score.
- Compose asks every quoter every supported pair, backwards, up to the cap of quote calls. A long list of supported assets or
  many quoters can reach the cap and leave some pairs unasked; the result says so.
- Lightning is its own code (`LN_0_1`). A holding of a code with no payment type is never offered as a source.

## Reversibility

- **Cost to reverse:** moderate. The planner is internal, but the quote/prepare split is a contract with every facilitator,
  built-in or not.
- **What would make us revisit:** the first third-party facilitator that needs the destination to quote, or a ported app that
  needs more than three legs.
