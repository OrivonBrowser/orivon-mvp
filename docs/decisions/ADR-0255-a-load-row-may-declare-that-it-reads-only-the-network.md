# ADR-0255: A load row may declare that it reads only the network

- **Status:** provisional
- **Date:** 2026-12-05
- **Type:** security / architecture
- **Decided by:** owner (a tunnel's website reads IPFS through the public gateways over the tunnel, and never through a node); AI recommendation for the field below, *provisional*: the owner's call is whether a row declares it or the browser infers it
- **Builds on:** [ADR-0224](ADR-0224-an-integration-can-serve-the-pages-of-an-address-scheme.md) (the `protocol` type and the rows it brings)

<!-- Copy into docs/decisions/ with the release's number. -->

## Decision

`LoadRowDeclaration` gains `networkOnly?: true`: the row's reads go only to servers over the network on the route of the load, never to a program on this
computer. `true` is the only accepted value.

The browser decides whether a row reaches a program on this computer from the declaration and the row, never from an id, a scheme or a package: a row of a declaration that
connects to a loopback address reaches it unless the row says `networkOnly`. A website on a tunnel of its own is read through a row that reaches it only while the nodes run
through that tunnel; a `networkOnly` row is read for it whatever the nodes do. On that route the declaration's instance is refused every loopback connection and every
listener (a datagram bind that receives is one), so a row that says it reads only the network and does not still cannot reach a node, and a node is never started for it. The same holds for a declaration that reaches
a program on this computer when its own host leaves by the website's tunnel: the call is answered by the instance, whose loopback is gated, and never by the own host's, which is not. Every instance is put to sleep when whether
the nodes serve a tunnel's websites changes, so nothing it opened under the old answer stays open.

## Why no existing field was enough

The reach was read per declaration (`reachesNode`), and one declaration may serve two rows that differ in it (a node's row and a gateways row of one reader). The declaration's
`capabilities` list the sockets of the whole page, so they cannot tell the rows apart; the row's `place`, `mode` and `id` say where and how it is tried, not what it reaches, and
naming one of them for this would be an id in the core. The smallest addition that says it is one flag on the row.

## Consequences

- A declaration that never says `networkOnly` behaves as before: every row of a declaration that reaches a loopback address is refused on such a route.
- The flag only relaxes a refusal the browser enforces a second way (the instance's loopback gate), so a wrong flag costs the integration its own reads and never reaches a node.
- Catalogue row `row-declares-it-reads-only-the-network`.
