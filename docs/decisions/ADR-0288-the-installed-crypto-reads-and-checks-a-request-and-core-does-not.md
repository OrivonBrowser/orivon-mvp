# ADR-0288: The installed Crypto reads and checks a request, and core does not

- **Status:** accepted
- **Date:** 2026-12-23
- **Type:** security / architecture
- **Decided by:** owner (every built-in service is an integration); AI recommendation for what core keeps
- **Builds on:** [ADR-0252](ADR-0252-every-built-in-service-is-an-integration-and-core-holds-none.md), [ADR-0168](ADR-0168-accounts-crypto-and-address-lists-are-three-layers-over-the-integration-registry.md)

## Decision

The active Crypto of a coin alone says what a request is. Its `prepare` says what a call is (an answer, a signature, a cipher, several signatures, a
record the browser keeps, more keys), its `read` answers the facts, the risk, the subjects to rate and the warnings the person reads, and its `finish`
says whether the Account's answer is the signature. Core reads no byte of any coin and spells no address. The Crypto's words are drawn under its name.

Core keeps which site asks, the grant, the address choice, the sheet and its frame, the press, the asking of the Account, the scores, the signing log and
the strikes, and four rules for every Crypto:

- The bytes the Account signs are the array `read` was handed.
- A function that uses a key gives its caller only what `finish` made of the Account's answer, after a sheet and a press.
- A path outside the coin's key lists, or a payload type outside the coin's short list (`src/standards/coins/coins.json`), is refused.
- A site's request nobody could read is drawn as unreadable and asked at Severe, and a payment of the browser's own is then not asked; a Crypto that says no risk is asked at High.

A coin a site defines for itself has no Crypto: the browser draws it as unreadable and severe, and checks its digest signature itself.

## Context

Core read every request a second time and checked every answer first, so a Crypto a person installed was held to what core knew of three coins, and a
fourth coin could not exist without a change to core. The reading that decides what a person confirms has to be the reading of the code they installed.

## Alternatives considered

- **A second reading in core beside the Crypto's.** Rejected: core would have to know every coin, which is what the integration system removes, and two
  readings that disagree leave the person to guess which is right.
- **Core checking each signature for every coin it knows.** Rejected for the same reason: the check is per payload type and per coin.
- **Trusting the Crypto with the sheet, the press or the choice of address.** Rejected: those are what make a wrong reading recoverable and a hostile
  Crypto unable to sign by itself.

## Reasoning

What a Crypto cannot do is sign: it holds no key, and every signature needs a press on the browser's own sheet over the bytes it was handed. What it can do
is describe them wrongly, which is why installing one is a High row that says it answers the coin for every site, and why Replace is a second press.

## Consequences

- A signing sheet is as honest as the installed Crypto. With a stranger's, no second reading of Orivon's warns of what it hides.
- A Crypto that answers `bad-signature` is that Crypto's word about the Account: the sheet names it, and neither is struck.
- What a plan or a series may carry (storage alone, say) is the Crypto's to say in `prepare`; that it is one confirmation, all or none and sent in order is core's.
- Installing a Crypto tests the published address vectors and no signature.
- Replace and an update compare the address of every connected site and refuse a change that would move one.

## Reversibility

- **Cost to reverse:** expensive: core would take back a reader for each coin.
- **What would make us revisit:** a way to check a Crypto's reading that needs no knowledge of the coin in core, such as a second installed Crypto read side by side.
