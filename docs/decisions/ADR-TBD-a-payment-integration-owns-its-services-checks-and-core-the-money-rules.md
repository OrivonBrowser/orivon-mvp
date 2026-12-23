# ADR-TBD: A payment integration owns its service's checks, and core the money rules

- **Status:** proposed; accepted with the release of integrations
- **Date:** 2026-12-23
- **Type:** security / architecture
- **Decided by:** owner (services live outside core); AI recommendation accepted by default for the split
- **Builds on:** [ADR-TBD](ADR-TBD-a-third-party-facilitator-quotes-and-plans-legs-over-the-integration-channel-and-the-browser-signs-and-sends.md) (the channel
  and its bounds)

## Decision

A payment route through a service (a swap, a bridge, a Lightning swap) is a `payment` integration. Its page quotes, checks
what its service says (rebuilding a script, comparing several operators, holding a price), writes the steps, and follows the
leg. It holds no key and sends nothing. Core asks the person, has the Account sign, sends, and judges the steps and the
payout by rules that name no service:

- a quote carries a pair and an amount, and the destination is sent once, after Pay;
- every Ethereum call is held to what the quote named, and an approval to the exact input;
- a quote's worst duration is at most 14 days;
- a leg that needs a key of the person's gets the public key at a random index; the page never sees the index;
- what the page needs to follow a leg is a `keep` string core stores with the leg, unread, before anything is signed;
- an address a later step pays is taken by core from the person's wallet, and the signer proves it is the person's;
- a token payout ends a leg only by `Transfer` logs the person's node shows.

Core trusts the page's word in the cases it cannot check without naming the service: that Ether or Bitcoin was delivered in
the transaction it names (core checks only that it is in a block), and that a Lightning invoice was paid (the proof the page
gives is kept unread). Only `window.webln` checks a preimage against the invoice's hash.

Removing the integration leaves its legs stored; adding it again follows them.

Durable or tied to Electron: the channel and the rules are durable (`src/payments/`); asking, signing and sending are tied
to Electron (`src/main/payments/`).

## Context

Checks that know a service's scripts, quorum or fee table are code of that service. Keeping them in core made core change
whenever the service did, and gave a route Orivon ships rights no installed one had.

## Alternatives considered

- **Core keeps the checks of the services Orivon ships.** Rejected: it is the service in core under another name.
- **Core trusts the page for everything after the quote.** Rejected: the person's signature and the destination are what a
  hostile page would aim at, and core can bound both without knowing the service.

## Reasoning

What the person signs, where proceeds go and, for tokens, whether they arrived can be checked by rules that hold for any
service. The rest is the service's own knowledge, and the integration that holds it is shown and scored as one.

## Consequences

- A leg whose payout is not a token is only as honest as its integration. The sheet and the Web3 Score are what the person
  has to judge it by.
- A packaged route and an installed one are held to the same rules.

## Reversibility

- **Cost to reverse:** moderate. The channel is a published surface.
- **What would make us revisit:** a proof core can check for a non-token payout without naming a service.
