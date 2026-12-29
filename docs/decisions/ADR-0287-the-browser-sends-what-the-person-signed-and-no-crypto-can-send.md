# ADR-0287: The browser sends what the person signed, and no Crypto can send

- **Status:** accepted
- **Date:** 2026-12-23
- **Type:** security / architecture
- **Decided by:** AI recommendation accepted by default
- **Builds on:** [ADR-0288](ADR-0288-the-installed-crypto-reads-and-checks-a-request-and-core-does-not.md)

## Decision

No Crypto holds a code that can send. The browser sends a signed payment itself (`src/main/wallet/broadcast-signed.ts`): exactly the bytes the signature was
finished into (`signed-bytes.ts`), through the person's nodes of the code the Crypto's `sends` names for it, the next node only when one could not be
reached, and never again by itself. Only bytes a signature of this launch, or the payments file of an earlier one, produced are sent. A site sends its own
transaction under its own grant.

## Context

A Crypto with a broadcast function could put a transaction of its own choosing on a network with the person's authority. It would also keep an Account's
panel from being drawn: beside an Account, a code that can send is a way out of the sealed page (`src/main/integration-host/account-panel.ts`).

## Alternatives considered

- **The Crypto declares the broadcast group as an optional use and sends.** Rejected: it could send what nobody signed, and the Account of its package would lose its panel.
- **A `send` function in the coin rules.** Rejected for the same reason.
- **Core naming the node code of each coin.** Rejected: core would name a chain again.

## Reasoning

The declaration names where a signed transaction of the coin goes, which is data; the browser does the sending, which is authority. The one check core needs
is that the bytes are the ones it saw signed.

## Consequences

- A Crypto with no `sends` entry for a coin cannot make browser payments of it.
- A send whose outcome is not known is `unknown` and is never read as refused.
- The install and Replace questions of a Crypto carry no line about sending.

## Reversibility

- **Cost to reverse:** moderate: a Crypto would be given a send function and the reach rule loosened.
- **What would make us revisit:** a coin whose transaction cannot be sent as one function that takes its bytes.
