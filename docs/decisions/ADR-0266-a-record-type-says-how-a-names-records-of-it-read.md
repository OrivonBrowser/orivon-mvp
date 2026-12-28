# ADR-0266: A record type says how a name's records of it read

- **Status:** proposed; *provisional* until the owner confirms who says how a name's records read (the browser's own list of record types, below)
- **Date:** 2026-12-11
- **Type:** architecture
- **Decided by:** AI recommendation; the owner's call on who decides which codes and forms mean which network is open, and this builds on the browser's own list
- **Builds on:** [`docs/architecture/standard-boundary-module.md`](../architecture/standard-boundary-module.md) section Record types (the record types and the report a source makes against them)

## Decision

The records of a name that name content (a contenthash, a text record, a resolver's default, a DNSLink value) read through the browser's
record types, which are standards data (`src/standards/record-types/`), and nothing in the core's code says which contenthash code, text
prefix, DNSLink namespace or protocol word belongs to which network. A record type's file, of the format `orivon-record-type/2`, gains
what a record of it needs to be read: the name a person calls it, its text key, whether only a reader that hashes every block itself
checks it, how an id of its content is spelled (one of five spellings: a multiformats CID, a digest of one hash code and length, base64url
bytes, the hash of a file-sharing link, a file pointer), how its keys are spelled, its contenthash codes, its text forms and its DNSLink
namespaces. One synchronous codec, `src/standards/record-reading.ts`, reads and writes records only through that data and imports no network.
A list validator refuses a code, a prefix, a namespace or a protocol word that two types share, when the list loads, so one type's
record can never read as another's.

The codec reads exactly what the readers it replaces read: its units hold every vector of theirs, refusals included ("nothing is repaired"),
and one unit pins the whole table (code, prefix, namespace to type). A later change moves the readers onto the codec and gives a pointer
its generic shape (content or a key, of a record type); this decision adds the data and the codec and changes no reader.

## Context

The model of a name's records is code: the ENSIP-7 codes and the `eth://` text, the text forms by prefix, the DNSLink namespaces, the text
keys, the badges and titles, and the set of types only a block-hashing reader checks are each a table or a `switch` in the core, one per
network, copied by hand in about a dozen places. Record types already exist as data (the identifier forms a source may report), and
`LoadRowDeclaration.record` already says a record type is "one the browser defines". The rule that values come from what integrations
declare or the standards they share ("nothing hardcoded in core") leaves the question of which of the two decides how a name's records read.

## Alternatives considered

- **Each protocol integration declares the codes and forms of the content it reads, in its manifest.** No browser release would be needed
  for a new kind of content. It lost because a name's records are one vocabulary that every resolver and every reader must agree on:
  with this, any installed integration would decide how every name's records read, so codes would need claiming like schemes, an install
  question for each, and a change to the contracts every app is written against. One integration would be able to change what every site loads.
- **Keep the tables in code, one file per network.** Nothing moves, and the integration-code guard keeps counting the names. It lost because
  the core then stays the place a new kind of content is added, in a dozen files at once, and a mistake in one of them reads a record as
  another network's without any check that notices.

## Reasoning

A record type is the one place the browser already says what a kind of content is. Adding how it reads to the same file gives each fact one
home and one validator, and the load-time check turns a typo into a start that fails loudly rather than a record that reads differently.
The data is the browser's, so no site's record and no integration chooses a spelling, and a site's pinned record cannot change what another
site pins or loads. The codec is synchronous and linear in the value; the file is read once.

## Consequences

- A new kind of content needs a browser release (a record type file). This is the price of one vocabulary.
- The record types' JSON files and their index are the one place in the model that names a network; the integration-code guard counts
  no JSON, so no reader of a name's records names one.
- The host's resolvers and typed addresses, the ENS package, the IPFS and Swarm readers and the contenthash writer call the codec, so a record
  they read reads the same in each. Its units hold the values the earlier per-network parsers' tests held, with the refusals, and a digest of
  what the codec reads over a fixed corpus of more than ten thousand values moves only when a reading does. The `.og` package reads its counted
  records by its own table (its README) and writes through the codec; a value it reads can differ at the edges (one slash after a root, an IPNS key given as a CID of another codec).
- The contenthash codes no type reads (three the browser names only to word an unsupported record) are one small file beside the record types.
- No contracts member changes and apps never see a record type, so no app is affected.

## Reversibility

- **Cost to reverse:** high. The readers call the codec and a pointer carries its record type; going back means a table per network again in every reader.
- **What would make us revisit:** the owner answering that integrations, not the browser, say how a name's records read, which would make the
  list a claim an integration makes and needs a contracts change and an install question.
