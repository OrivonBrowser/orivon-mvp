# ADR-TBD: A protocol's report of an identity is believed up to its own level

- **Status:** proposed (draft); accepted with the release of integrations
- **Date:** 2026-12-05
- **Type:** security
- **Decided by:** AI recommendation accepted by default
- **Builds on:** [ADR-TBD](ADR-TBD-orivon-fetch-reads-any-address-the-way-a-tab-loads-it.md) (a read by address walks only rows whose content was checked)
- **Relates to:** the record-identity check of `src/standards/record-identity.ts`, and the cap a source lends a page (`src/trust/website-level.ts`)

## Decision

When an installed protocol declares a record type as its `identity` (the IPFS or Swarm content ids its addresses stand for), the identity its rows report for content of that type counts as the check of the bytes,
as the identity a row reports for Arweave, torrent or EthFS content already does. It counts as that integration's word and no more: the walk names the row on the answer (`ServedFrom.checkedBy`), and a page's
trust is held to the lowest of that row's rating and the other limits the page has. A reader nobody has rated lends Level 2, one rated Level 1 lends Level 1, one rated Level 4 lends its whole level.
The same holds for a typed address (`ipfs://<cid>`): the walk of the person's rows names the row, and only when the identity it reported is the one the address itself names (the address is the value of an identifier form the
record type fixes by the record, `checkAddressReport`). A row that reported none, or another identity, leaves the page not checked.

## Context

The host hashes every block its own gatherers read, so a source's report of an identity for IPFS or Swarm content said nothing the host had not already checked, and was never taken as a check. Once a protocol
integration reads those records (the package that ships IPFS is one), the host hashes nothing of what it reads, and a read by address, which takes only checked content, could never be answered. Taking the
declaration alone as proof would let any installed protocol that declares `identity: 'ipfs'` turn its word on bytes the browser never hashed into content verified without limit.

## Alternatives considered

- **Believe the declaration, uncapped.** Rejected: a protocol's own claim to check its bytes then outranks everything a provider says of it.
- **Never believe a reader's word for IPFS or Swarm content.** Rejected: the shipped reader is such a protocol, so no page could load from it as checked, and a read by address could not use the person's own rows.
- **Believe it only for readers a provider rated Level 4.** Rejected for now: a person with no provider would see every IPFS page as unchecked, and the existing rule for the other record types (the level a row's rating allows) already says how much a reader's word is worth.

## Reasoning

One rule for every record type whose identity the host does not hash: the reader's word is the check, and what it is rated at limits what is shown. The cap is the one a page already has for the row that served it, the
integration it read through and the resolver that chose its record, so a reader's rating changes the level shown the same way theirs do; naming the row on the answer keeps the limit when an integration's
address answer would otherwise stand in front of the served row.

## Consequences

- The shield and the Web3 Score page name an unrated reader as the cap on a page it checked, as for any row.
- A reader rated Level 1 holds its pages at Level 1.
- *Provisional*: a read by address (`orivon.fetch`, the `fetch` of a record) carries no level, so it takes the verifier's word that the content was checked, whatever the reader is rated at. A rating gate on those reads, made in main
  from the row `ServedFrom.checkedBy` names, would settle it; it needs the owner's threshold (Level 1 only, or a rated reader only).

## Reversibility

- **Cost to reverse:** cheap (one field on the answer and one limit in the page's trust).
- **What would make us revisit:** a provider rating readers by what they check, which would let a read by address ask for the same rating.
