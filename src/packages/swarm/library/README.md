# `src/packages/swarm/library/`: the Swarm library

**What lives here.** The Swarm package's own reading and verifying code: the reference and its CID spelling ([`reference.ts`](reference.ts)), the chunk checks ([`chunk.ts`](chunk.ts)), the file joiner ([`joiner.ts`](joiner.ts)), the Mantaray manifest reader ([`mantaray.ts`](mantaray.ts)), the feed reader and writer ([`feed.ts`](feed.ts), [`feed-update.ts`](feed-update.ts)) and the `DataGatherer`
([`../../../protocols/resolution/`](../../../protocols/resolution/)) that loads every record naming Swarm content, a `.eth` name's included ([`gatherer.ts`](gatherer.ts)). It reads a reference or a feed over
the Bee API's `/chunks` route, and a file's leaves over `/bytes`, and hashes every chunk against its
address before any of it is used.
A site is a Mantaray manifest over a chunk tree; a feed is a topic and an owner whose signed
updates name the content's newest root. [`ADR-0077`](../../../../docs/decisions/ADR-0077-swarm-content-is-verified-chunk-by-chunk-from-a-local-node.md)
is the design; [`ADR-0099`](../../../../docs/decisions/ADR-0099-a-swarm-files-leaves-are-read-together-and-checked-one-by-one.md)
adds the leaves read together.

**Not tied to Electron.** Durable. It runs over an injected `fetch`.

**What it depends on.** [`../../../protocols/resolution/`](../../../protocols/resolution/), [`../../../protocols/gateways/`](../../../protocols/gateways/) (the
scheduling every content-addressed protocol shares), `multiformats`, `@noble/hashes` (the keccak-256
of [`chunk.ts`](chunk.ts)'s chunk tree), `@noble/curves` (the secp256k1 signature of [`feed-update.ts`](feed-update.ts)) and `viem`
(signature recovery, hex conversion, the manifest's hashes).

**What it must never import.** `electron`, `src/main/`, `src/loader/`, `src/broker/`, any `node:*`
module, and another package. The package's reader ([`../reader/row.ts`](../reader/row.ts)) gives it a `fetch` that reaches only the
node's loopback port the declaration lists; with none, a mount fails as `unavailable` and nothing is asked.

Why the code has its shape, and what it does at each hop: [`DESIGN.md`](DESIGN.md).
