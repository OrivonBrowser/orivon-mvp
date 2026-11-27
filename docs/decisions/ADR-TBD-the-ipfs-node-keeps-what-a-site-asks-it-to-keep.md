# ADR-TBD: The IPFS node keeps what a site asks it to keep

- **Status:** accepted; *provisional* on the two budgets below (what would settle it: how much a real site keeps, measured on a
  real profile)
- **Date:** 2026-10-26
- **Type:** architecture / privacy
- **Decided by:** owner (`IPFS_0_1` is get, add and a local pin, never announced); AI recommendation for the bounds below
- **Amends:** [ADR-0079](ADR-0079-ipfs-content-is-read-from-orivons-own-node-by-default.md) (the node no longer only reads: it
  also adds and pins when a site asks)

## Context

The owner made `IPFS_0_1` get, add and a local pin. ADR-0079 gave Orivon a read-only node that evicts by least recent use, so
nothing a site added could be kept.

## Decision

Orivon's IPFS node adds bytes and pins a DAG for a site that asks through `IPFS_0_1`, in that site's partition only. It still
never provides to the DHT, never answers a peer's request for a block and listens on loopback only, so what it keeps is
announced to no one.

- **Add.** `POST /orivon/add` turns the body (64 MiB at most, the node's own bound; a site adds at most 1 MiB per call, the verifier host's MAX_ADD_BYTES) into a UnixFS file exactly as `ipfs add --cid-version=1
  --chunker=size-262144` does: raw leaves of 256 KiB under a balanced tree of dag-pb nodes, SHA-256. The verifier host reads the
  bytes back and compares them before the CID is handed to a page, so the node is trusted for availability, as for reads.
- **Pin.** `POST` and `DELETE /orivon/pin/<cid>` and `GET /orivon/pins`. A pin fetches every block under the CID, checks each
  against its CID, and exempts them from eviction. A pin of one partition is never read by another.
- **Two budgets.** One partition's pins hold at most 32 MiB (`--pin-cap-bytes`), and the pins of all partitions together at
  most half of the 1 GiB store (`--store-cap-bytes`), so blocks being fetched or added always have room until they are pinned.
  The cap is a sixteenth of the budget, so no one site can use it up and shut the others out. Over either, the node answers
  507 and pins nothing; the host tells a site whose own cap ran out that its content is over what is kept for one site, and any
  site that meets the shared budget that the space this computer keeps for sites is full.
- **One pin at a time.** The node pins one DAG at a time for every partition and answers 429 to a second. The host gives pins
  turns instead: a site has one pin running or waiting, sites are served in the order they asked, and a turn ends at the deadline
  the caller was given, so a site that pins content nobody serves cannot keep the others' pins from the node (this holds because the node ends a pin whose request is dropped and frees its turn at once; the live spec `src/protocols/ipfs-node/tests/sealed-keys-node.live.test.ts` measures it against the pinned build). A site that waits for its turn spends its own deadline waiting.
- **Advertised, not assumed.** The node names what it can do in `x-orivon-node-features` on `/health` (`add,pin`). The verifier
  host answers `unavailable` to an add or pin when the running node does not advertise it, and Orivon passes `--store-cap-bytes`
  and `--pin-cap-bytes` only to a build whose manifest names `pin`, because a node built without pinning refuses the flags.

## Reasoning

A per-partition cap stops one site from filling the store, and the half-store budget leaves room for blocks being fetched or
added until they are pinned. The build's features are declared in the manifest and probed at `/health` rather than assumed,
because an older node refuses the flag and routes a newer one has.

## Alternatives considered

- **Keep added content as ordinary cache.** Rejected: eviction would drop what the site was told is kept.
- **Announce what is pinned.** Rejected: it would make the person's computer a provider that anyone can ask what it holds, which
  the read-only design exists to avoid.

## Consequences

- The sentence of ADR-0079 that says the node does not pin is replaced by this one: the node reads, and keeps what a site asks
  it to keep, in that site's partition, never announced. The two later-work items it named (serving peers, providing) stay later
  work with their own decision.
- The node's files change, so `resources/ipfs-node/ipfs-node.json` pins a new CID and new hashes. A build that cannot fetch the
  files runs IPFS from gateways, as ADR-0079 says, and answers `unavailable` to an add or pin.
- A person who clears cached data or history loses the pins with the blocks (the node's database is deleted).
- A person who deletes a Web3site in Settings loses what it kept: its pins are let go of and the partition it kept them in is named
  anew (`code:<principal>#<generation>`), because the node has no call that drops a partition and an unpin leaves the blocks as
  cache. The site's next visit finds an empty partition.
- Pins are kept in the node's SQLite database in additive tables, so a profile from before keeps its cache; a later schema version
  change drops the pins with the blocks.

## Reversibility

- **Cost to reverse:** low. Pinning the previous build again in the manifest makes the verifier host answer `unavailable`, because
  that node advertises nothing; the routes of a newer build can stay unused.
- **What would make us revisit:** pins that fill the half-store budget on real profiles, or a site that needs more than 32 MiB.
