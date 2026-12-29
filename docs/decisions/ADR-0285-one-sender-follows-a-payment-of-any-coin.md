# ADR-0285: One sender follows a payment of any coin

- **Status:** accepted
- **Date:** 2026-12-23
- **Type:** architecture
- **Decided by:** AI recommendation accepted by default
- **Builds on:** [ADR-0287](ADR-0287-the-browser-sends-what-the-person-signed-and-no-crypto-can-send.md)

## Decision

The browser's payments send, send again, follow and end a payment of any coin through one port (`src/main/payments/executors/chain-port.ts`,
`crypto-port.ts`, `chain-transfer.ts`). What became of a transaction is the `look` of the active Crypto, and where it stands among the transactions of its
address is its `place`; the ledger of numbers (`place-ledger.ts`) is the browser's and names no chain. A Crypto is never handed bytes to send.

## Context

A sender for each chain put two chains in the runner and needed a third for every coin after them.

## Alternatives considered

- **A sender for each coin in its package.** Rejected: the Crypto would hold the send, and each one would carry the rules that keep a payment from being made twice.
- **The Crypto reporting only a final state.** Rejected: holds, resends and the give-up rules need what the chain shows at each step.

## Reasoning

The rules that keep a person from paying twice (held bytes never signed again, `unknown` never treated as refused, a number in line kept until the
transaction is proven dead) belong in one place, and need only what a `look` answers.

## Consequences

- What a chain shows of a send is the Crypto's word. A transaction this wallet signed that no node showed is never believed to have taken the coins of another.
- A Crypto that does not answer has said nothing: the payment waits.
- A Crypto with no `money` functions cannot make browser payments; a site's single transaction of it is signed unplaced, and a series of it is refused.

## Reversibility

- **Cost to reverse:** expensive: the payment rules would be copied into each coin.
- **What would make us revisit:** a coin whose payments have no order among themselves and no single transaction to follow.
