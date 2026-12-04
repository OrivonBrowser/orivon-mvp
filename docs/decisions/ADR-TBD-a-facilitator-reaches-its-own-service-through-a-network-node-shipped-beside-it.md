# ADR-TBD: A facilitator reaches its own service through a network node shipped beside it

- **Status:** accepted
- **Date:** 2026-10-30
- **Type:** product / architecture
- **Decided by:** owner (a facilitator reaches its service through a Network node beside it); AI recommendation accepted by default (`browserOnly`, the two groups)

## Decision

A payment facilitator is a logic integration: it has no socket of its own. A facilitator whose quotes come from a service of its own (a swap API, an order book) reaches that service through a network code that a Network node ships beside it. THORChain is the first, and `THORNODE_NET_0_1` with the built-in node `THORNode (Nine Realms, Liquify)` is the pattern the Boltz node and the channel of a third-party facilitator follow.

- **The code is the browser's own.** `THORNODE_NET_0_1` is a `browserOnly` module: a site's ask for it reads as an ask for a code nothing defines, and only the browser's own payment code calls it. Were a site allowed the code, any page granted it would make Orivon quote and follow swaps through the node's route identity, which the person's own payments share: the service rate-limits that identity, so a page could starve the person's swaps and tie its own requests to them.
- **Two groups, both reads.** `quote` is `quote(request)`: the pair and the amount of a leg. `status` is `inboundAddresses()` (the vault of each chain with its pauses and fee rates) and `depositStatus(hash)`. Amounts are strings in THORChain's own eight decimals, whatever the asset.
- **A quote names the pair and the amount, and nothing about who pays.** The destination, the refund address and a tolerance are optional fields of the request, put there only by the facilitator's `prepare`, which main calls after the person has paid. The module's `learns` line says so, and so does the privacy inventory. Without a destination THORNode returns no memo, so ranking and every render of the payment sheet carry no address.
- **What the node returns is a claim.** It is rated Connection L1, as the Bitcoin node is: public servers answer and nothing proves what they say. The facilitator builds the memo, the asset and the limit itself and only cross-checks the node's, reads the vaults again before each deposit because vaults churn, and takes a swap as done only when the destination chain shows the payment. `depositStatus` therefore returns the stages and the outbound transactions the node names, and the kind of each from its memo, to be checked there. A score provider's connection subject does not replace the level yet, because a built-in has no content id to publish a subject for; *provisional*, a subject defined for a built-in node would settle it.
- **The node has an identity of its own and serves a site only where the verifier would.** Its fetch is HTTPS over a SOCKS5 route signed in as `local-node:thornode` while the whole browser is on the tunnel and "Use tunnel to run network nodes" is on, and it leaves as the local nodes do beside the tunnel otherwise. A payment made for a website on a tunnel of its own is answered only while the nodes may serve that tunnel, and one made for an app routed through a tunnel is `unavailable`. Both the party that asks and the site or app it asks for are checked (`serve-check.ts`).
- **Where it lives.** `src/payments/clients/thornode.ts` is the durable client over an injected `fetch`: strict parsing, a size cap, a time limit, and a request that is not well formed refused before anything is sent. `src/packages/thorchain/integration/thornode-row.ts` is the node, run in the hidden page of the integration the browser ships (`src/packages/thorchain/`). A test build reaches THORNodes of its own under the operators' real names through `ORIVON_TEST_INTEGRATION_SERVERS`, which compiles out of an ordinary build.

## Context

Spec section 8.5 splits the types by what they can reach: the type that sees the person's data has no network, and the type that has the network sees no secrets. A facilitator sees the person's payments, so it cannot also hold a socket. The browser cannot tell a quote API from an RPC by looking at traffic, so a declared host allowlist would be unenforceable. A network code its site ships as a Network node is enforceable, shows up as a row the person can see and reorder, and carries the person's route underneath.

## Alternatives considered

- **A declared host allowlist for the facilitator.** Rejected: the browser would have to trust the declaration, since it cannot tell a quote API from an RPC. A facilitator with a socket also sees the person's payments, which section 8.5 keeps apart.
- **Letting a site use the code.** Rejected: see the first point above. A need that names a site or an integration use can reopen it.
- **Asking THORNode with `ownFetch` or a site's route.** Rejected, as for the Bitcoin node: both carry an identity that is not the node's, so the service could link the node's requests to a site and a site's to each other.
- **A destination in every quote.** Rejected: ranking asks for a quote of every route and the sheet draws again on each change, so a destination in the request would reach THORNode for routes the person never picks.
- **Labelling the node above Connection L1.** Rejected: nothing checks a public server's answers, and a quote or a memo from a hostile one can name another payee.

## Reasoning

One small module and one built-in node keep the facilitator free of sockets and keep the person's privacy line where the spec put it: THORNode sees the pair and the amount of what the planner prices, and the destination and the deposit's id only once the person has paid. Making the code the browser's own removes the one new way a page could use the node's identity. The facilitator checks every claim of the node, so a hostile node can make a leg unavailable but cannot send the funds elsewhere.

## Consequences

- Every quote the planner asks tells THORNode a pair and an amount, including routes the person never picks. The label and the privacy rows say so.
- A facilitator that needs a service of its own ships a code and a node for it, and the module for that code states what the service learns. The Boltz node follows the same shape, and a third-party facilitator's channel exposes the same quote and prepare.
- The facilitator, not the node, decides whether an answer is acceptable. The node is a transport with a strict reader.

## Reversibility

- **Cost to reverse:** cheap. The node is one entry of one list, the client is one durable file, and the module has no user but the browser's own payments; replacing the service changes the client and the node and nothing a site was written against.
- **What would make us revisit:** a site or integration use for the code, THORChain changing its API or its terms, or a verified source for THORChain's state that would let the node be rated above Connection L1.
