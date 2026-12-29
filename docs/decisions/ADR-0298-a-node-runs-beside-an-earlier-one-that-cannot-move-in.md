# ADR-0298: A node runs beside an earlier one that cannot move in

- **Status:** accepted
- **Date:** 2026-12-29
- **Type:** architecture
- **Decided by:** Owner (the faults are mended); AI recommendation for how
- **Relates to:** [ADR-0219](ADR-0219-the-swarm-nodes-key-is-a-keystore-whose-password-the-secret-store-seals.md) (a start with no secret store loses nothing, and the node runs)

## Context

The IPFS and Swarm nodes keep their files in their own page's storage. An earlier version kept them in the profile, and the page takes
them over once. A page that could not left its node down, so that no node made a key or a wallet beside one still to be moved in. Three
people met a node that stayed down for no gain:

- one who installed the newer version first, ran the older one on the same profile, and came back: the page's storage holds a node's
  files, the profile holds another's, and no later start changes that;
- one on Linux with no keyring who updates: the browser has nothing to seal the Swarm wallet's password with;
- one whose scanner or backup holds the earlier file at the first start after an update: one refused read ended the move for that run.

## Decision

1. **A page whose storage already holds a node's files runs its node on them.** The earlier files stay in the profile, whole, and the
   report says so at each start. For Swarm "a node's files" means a wallet: what a node with a key for one run left is cleared first.
2. **With no secret store the Swarm node runs with a key for that run**, as ADR-0219 says of any such start. Nothing is recorded or
   removed, and the first start that has a store moves the earlier wallet in.
3. **A file that cannot be read is asked for again for 45 seconds** before the page tells the browser that it could not.
4. **For every other refusal the node still stays down**: a key that does not open, a password the store holds and will not give yet, a
   state file nobody can read.

## Alternatives considered

- **Replace the page's node with the earlier one, or join the two:** either may hold what the person cares for (a wallet, published
  sites), and nothing says which.
- **Ask the person which node to keep:** it is a question about files nobody has seen, before any site opens.
- **Ask for a held file without end:** the page would never say that it could not.

## Consequences

An earlier node left in the profile keeps its wallet and its keys on the disk, and nothing in Orivon opens them: its sites are not
announced and its stamps are not used. The older version still runs on them.

## Reversibility

Cheap: one answer of each page's move (`apart`) and the browser's note of it.
