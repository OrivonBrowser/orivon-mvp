# ADR-0257: A protocol's report of an identity is believed up to its own level

- **Status:** proposed (draft); accepted with the release of integrations
- **Date:** 2026-12-05
- **Type:** security
- **Decided by:** AI recommendation accepted by default
- **Builds on:** [ADR-0244](ADR-0244-orivon-fetch-reads-any-address-the-way-a-tab-loads-it.md) (a read by address walks only rows whose content was checked)
- **Relates to:** the record-identity check of `src/standards/record-identity.ts`, and the cap a source lends a page (`src/trust/website-level.ts`)

## Decision

When an installed protocol declares a record type as its `identity` (the IPFS or Swarm content ids its addresses stand for), the identity its rows report for content of that type is the check of the bytes,
as the identity a row reports for Arweave, torrent or EthFS content is. An installed integration is trusted in what it does: its rating caps the level shown and nothing else. The walk names the row on the answer (`ServedFrom.checkedBy`), and a page's
shown level is the lowest of that row's rating and the other limits the page has. A reader nobody has rated lends Level 2, one rated Level 1 lends Level 1, one rated Level 4 lends its whole level.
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

One rule for every record type whose identity the host does not hash: the reader's word is the check, and what it is rated at limits what is shown, and only what is shown. The cap is the one a page already has for the row that served it, the
integration it read through and the resolver that chose its record, so a reader's rating changes the level shown the same way theirs do; naming the row on the answer keeps the limit when an integration's
address answer would otherwise stand in front of the served row.

## Consequences

- The shield and the Web3 Score page name an unrated reader as the cap on a page it checked, as for any row.
- The CID a reader reports (`cid:<cid>`) is what a Web3 Score provider is asked about, as the CID of bytes the host hashed was, only when the walk marked the answer `verified` and named the reader: the page's evidence is then
  that CID, held to the reader's rating like every limit above. A report nothing marked verified, one that names no reader, and one whose identity the record does not name give no CID to ask about, and the identity score client
  still refuses any `cid:` a source claims (`scoreIdOfReported`).
- A name that leads to a key (`ipns-key`) fixes no content, so the reader's report of the CID the key points at is the reader's word on the name's value as well as on the bytes, and no check of them: the answer stays
  `unchecked` (so it is no check for a service worker's script, a checked read or a load's grants), and the walk names the reader that hashes every block beside it (`ServedFrom.keyedBy`). The page's evidence is that CID with
  the pointers read as not verified (`CidEvidence.keyedBy`), held to the reader's rating, and a first visit pins it `via: 'ipns-key'` with `pointersVerified` false and the reader's row (`ContentAddress.reader`), so the install
  question is asked as for any name and the rating, read when the pin is shown, holds the page: a reader the browser no longer holds, or no longer holds as one that hashes every block, holds it at Level 1. A typed `ipns://` address names no content outright and no name leads to it, so it is not checked and not pinned.
- A typed address whose record type fixes a content id outright (`fixedByRecord`) is known by that id once the walk marked it `verified` and named the reader that checked it (`checkedAddressContent`), as the page of a name
  leading to the same record is: a provider is asked about the id, the reader's rating holds the page, and the Delivery level reads the address as the content's own hash. Any other typed page stays under its address.
- A service worker outlives the source that served it, so a source that declares no identity it hashes (an Arweave or torrent source, which only says which content it sent) installs none on its word alone: only a script
  its app's declared tree names, hashed to that leaf.
- A reader rated Level 1 holds the shown level of its pages at Level 1.
- No load, hold, question, grant record, read, pin or word in Site info depends on how a reader is rated, or on nobody having rated it. `orivon.fetch`, a record's `fetch` and a page's code read take the reader's word as the check, and the host asks no one about a row between the name's answer and the page's first byte.
- A read by address carries no level, so it is `checked` when the walk named a checking row and the identity it reported is the address's own. A code read passes over a row that does not say it checks the content (`checksIdentity`: a row another integration brought with an `endpoint` never does), and refuses a mount whose reported identity is not the one the address names, or that reports none, as a source that sent what failed its check, as the walk of a typed address does for a page: the bar of a page's walk and of a fetch's `checked`.
- A page an integration serves is never held back. The hold is for a web server's own files (the `https` and `http` rows), and for a record a node or a name resolver that proves nothing gave. A grant given on a page an integration served is recorded `checked`, so a later load of the same site from its own web server asks about it.

## Reversibility

- **Cost to reverse:** cheap (one field on the answer and one limit in the page's trust).
- **What would make us revisit:** a provider rating readers by what they check, which would let a read by address ask for the same rating.
