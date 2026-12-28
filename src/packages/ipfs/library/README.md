# `src/packages/ipfs/library/`: the IPFS library

**What lives here.** The code that reads IPFS content over trustless HTTP and verifies it: the `DataGatherer` ([`../../../protocols/resolution/`](../../../protocols/resolution/)) in [`gatherer.ts`](gatherer.ts), which hashes
every block against its CID and checks every IPNS record's signature before any of it is used, trusting a source for availability only, and what is under it (CAR and UnixFS reading, the pointer
chain, the checks of a name's record). The protocol itself, its `ipfs` and `ipns` addresses and its two rows of the load order, `node` and `gateways`, are the IPFS package's
([`../`](../README.md)): it answers `PROTOCOL_0_1` over this gatherer, and the browser holds no descriptor of it. A CAR's bytes are written by [`../../../protocols/car/`](../../../protocols/car/README.md), which names no service; [`car-root.ts`](car-root.ts) reads a CAR's header.
[`ADR-0030`](../../../../docs/decisions/ADR-0030-a-eth-name-is-an-origin-served-by-a-verifier.md) is the design, and its 2026-09-26 amendment the gateway scheduling.

A path a site does not have is answered by its `_redirects` file, read by [`redirects.ts`](redirects.ts).

**Not tied to Electron.** Durable. It runs over an injected `fetch` and an injected TXT resolver.

**What it depends on.** [`../../../protocols/resolution/`](../../../protocols/resolution/) and [`../../../protocols/gateways/`](../../../protocols/gateways/); `multiformats`, `@ipld/dag-pb`,
`ipfs-unixfs`, `ipfs-unixfs-exporter` (what a node holds: a file's kind, a folder's entries; a path is walked by [`path-walk.ts`](path-walk.ts)), `@multiformats/murmur3` (the hash a sharded folder is indexed by) and `ipns` (record parsing and signature checks): the primitives beneath Helia, which pulls in a
native module (Rule 8).

**What it must never import.** `electron`, `src/main/`, `src/loader/`, `src/broker/`, another package, and any
`node:*` module. The verifier host gives it a `fetch` that reaches only the configured gateways,
and a TXT resolver.

**Owner stream.** `ens-ipfs`.

**Why it is as it is.** [`DESIGN.md`](DESIGN.md): the blockstore as the whole defence, how a folder without an `index.html` is listed, the node as one endpoint read as a gateway is, DNSLink values as records,
the patient second ask of a block the node could not give, and what the gatherer reports of a load.
