# ADR-0152: Score identifiers are widened to Arweave and torrent content

- **Status:** accepted
- **Date:** 2026-10-26
- **Type:** product
- **Decided by:** owner (the Web3 Score gains identifiers for content that is neither IPFS nor a DDOC bundle);
  AI recommendation for the exact forms below
- **Amends:** [ADR-0054](ADR-0054-a-web3-score-provider-is-any-address-asked-by-hash-bucket.md) (the identifier
  types a provider is asked about)

## Decision

A Web3 Score identifier may also be `arw:<transaction id>` (43 characters of base64url), `btmh:<multihash>`
(`1220` and 64 lowercase hex characters: a torrent's SHA-256 info-hash) or `btih:<info-hash>` (40 lowercase hex
characters: a torrent's older SHA-1 info-hash). The client parses each form exactly and treats any other spelling
as no identifier, so it asks nobody. The `cid` and `sha256` types and the bucket rule are unchanged.

A data source that is neither IPFS nor Swarm reports what its bytes are as a `ContentIdentity`, the text of one of
these identifiers; the IPFS and Swarm sources keep reporting a root as `{ kind, cid }`. The score client accepts a
reported identity only in the types `arw`, `btmh` and `btih`, so no source can report a `cid:` or `sha256:`
identifier a provider has rated. The page lookup, the website level and the Web3 Score page name the type of the
identifier they show.

A reported identity reaches the shell from the verifier host as `{ identity }`, a non-empty string of at most 128
characters that carries no `kind`. The shell treats it as no content evidence: it is shown as the page's Content
row, and a pin refuses it, because a pin records an IPFS or Swarm CID.

## Context

Arweave and torrent sources give a page an identity the record fixes, but the standard knew only a CID and a
bundle hash, so a page loaded from either could never have a judged level. The torrent v1 hash is SHA-1 only, an
older hash that is cheaper to collide; it is kept as its own type so a provider can say which hash it judged.

## Alternatives considered

- **One `torrent` type for both hashes.** Rejected: the value would need a second tag to say which hash it is, and
  a v1 hash could be mistaken for a v2 one.
- **Converting an Arweave id or an info-hash to a CID.** Rejected: the core would need each protocol's hashing, and
  the CID would name bytes the Arweave or torrent network never served under that address.
- **Letting a source report any `<type>:<value>`.** Rejected: an Arweave source could then claim an IPFS CID a
  provider has rated.

## Reasoning

A new type is data a provider may or may not know. The change is additive and each form is fixed-length, so a
mismatch is detected by shape alone and fails closed.

## Consequences

- A provider that knows a type may publish entries for it; a provider that does not has no entry, which shows as
  "no score". An older client never asks for the new types.
- `docs/architecture/web3-score-provider.md` gains three rows, which is a change to the public format.
- A source reporting a `btih` identity is judged on a SHA-1 hash; whether a level is capped for that is the
  source-reports rule's to decide, not this record's.

## Reversibility

- **Cost to reverse:** cheap. The types are additive; removing one leaves entries a client no longer asks for.
- **What would make us revisit:** a collision attack on SHA-1 that makes `btih` identities unfit to carry a judged
  level.
