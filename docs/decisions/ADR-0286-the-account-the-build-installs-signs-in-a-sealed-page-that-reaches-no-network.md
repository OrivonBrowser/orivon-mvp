# ADR-0286: The Account the build installs signs in a sealed page that reaches no network

- **Status:** accepted
- **Date:** 2026-12-23
- **Type:** security / architecture
- **Decided by:** owner (the Account is an integration, reaches no network, and a private window signs only when its switch is on); AI recommendation for how the page is held
- **Builds on:** [ADR-0191](ADR-0191-a-third-party-account-signs-over-the-integration-channel-and-reaches-at-most-its-one-transport.md), [ADR-0168](ADR-0168-accounts-crypto-and-address-lists-are-three-layers-over-the-integration-registry.md)

## Decision

Core keeps no key and no recovery phrase. The Account the build installs is the wallet package's (`src/packages/wallet/account/`), an integration like one a
stranger wrote: a hidden page in a session of its own, with no network kind, that keeps phrases in its own storage, sealed under a data key it seals through
`secrets`, holds seeds as bytes while it runs, derives a key for one call and zeroes it, and signs through the handler of the request's payload type. A test
walks the graph of its page scripts into `node_modules` and fails on a network module, `electron` or a package outside `@noble/*`, `@scure/*` and `micro-packed`.
Digests nobody decoded are refused under the paths of Orivon's own coins. The signing log is the browser's.

## Context

A recovery phrase moves money. A process that can open a connection, or a dependency that can, can send it away.

## Alternatives considered

- **Sign in the main process.** Rejected: the phrase and every key would live beside the broker, the windows and every channel.
- **A utility process of core's own.** Rejected: an Account would be a built-in with powers an installed one lacks.
- **A page with a network grant.** Rejected: the thing to prove is the absence of a network.

## Reasoning

The same sealed host that holds a stranger's Account holds Orivon's, so the property is checked once, for every Account, and the person removes the build's
Account as any integration (its phrases with it).

## Consequences

- With no OS keyring nothing is sealed, and a phrase the person imports is held in memory for the run.
- An idle host is ended after ten minutes, and the next signature opens the phrase again.
- The declaration id `account` and the package's address are frozen: the identity that opens sealed phrases is made of them.

## Reversibility

- **Cost to reverse:** expensive: sealed phrases are bound to the Account's principal.
- **What would make us revisit:** a signing scheme whose key never reaches this computer.
