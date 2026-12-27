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
- The CID a reader reports (`cid:<cid>`) is what a Web3 Score provider is asked about, as the CID of bytes the host hashed was, only when the walk marked the answer `verified` and named the reader: the page's evidence is then
  that CID, held to the reader's rating like every limit above. A report nothing marked verified, one that names no reader, and one whose identity the record does not name give no CID to ask about, and the identity score client
  still refuses any `cid:` a source claims (`scoreIdOfReported`). A reader the providers rate Level 1 is not believed, so its page names no CID either (`withoutReadersCheck`).
- A name that leads to a key (`ipns-key`) fixes no content, so the reader's report of the CID the key points at is the reader's word on the name's value as well as on the bytes, and no check of them: the answer stays
  `unchecked` (so it is no check for a service worker's script, a checked read or a load's grants), and the walk names the reader that hashes every block beside it (`ServedFrom.keyedBy`). The page's evidence is that CID with
  the pointers read as not verified (`CidEvidence.keyedBy`), held to the reader's rating, and a first visit pins it `via: 'ipns-key'` with `pointersVerified` false and the reader's row (`ContentAddress.reader`), so the install
  question is asked as for any name and the rating, read when the pin is shown, holds the page: a reader the browser no longer holds, or no longer holds as one that hashes every block, holds it at Level 1. A reader the
  providers rate Level 1 pins nothing (`withoutReadersCheck`, `verifier-requests.ts`). A typed `ipns://` address names no content outright and no name leads to it, so it is not checked and not pinned.
- A typed address whose record type fixes a content id outright (`fixedByRecord`) is known by that id once the walk marked it `verified` and named the reader that checked it (`checkedAddressContent`), as the page of a name
  leading to the same record is: a provider is asked about the id, the reader's rating holds the page, and the Delivery level reads the address as the content's own hash. Any other typed page stays under its address.
- A service worker outlives the source that served it, so a source that declares no identity it hashes (an Arweave or torrent source, which only says which content it sent) installs none on its word alone: only a script
  its app's declared tree names, hashed to that leaf.
- A reader rated Level 1 holds its pages at Level 1.
- A read by address (`orivon.fetch`, the `fetch` of a record) carries no level, so the reader's rating decides the one yes or no it gives. The host names the reader whose word is the only check of the bytes (`ServedFrom.checkedBy`)
  on the answer, and main asks the person's providers about that row on each read (`readerWordCounts`, nothing kept between reads). A reader rated Level 1 makes the read not `checked` (`orivon.fetch`, for a file and for the 404 of
  a path the checked root lacks) or `unavailable` (the `fetch` of a record, as when no row's content was checked). A reader nobody rated, one still being asked about and one the registry cannot name count, as they lend a page
  Level 2; a reader rated Level 2 or above counts. Decided from the row's rating alone, never from an id, a scheme or a package. The walk is not asked to pass the row over: a mount is kept across reads, and a rating that moves
  between two reads must decide the second.
- A page's code read of content (`byRows`, the `get`, `list` and `stat` of a content handle) reaches the row the order names by the row's claim handle, never by the words it is shown under, and takes the same gate before
  it mounts: the host asks main (`reader-word`, answered with `reader-word-answer`) whether the word of each row the person has On counts, in their order, and main answers with `readerWordCounts`, the function and the rating
  source `orivon.fetch` is held to. A row whose word does not count (a reader rated Level 1) is passed over, the read answers `unverifiable` when none counts, and an ask main does not answer counts as a word that does not count.
- A code read passes over a row that does not say it checks the content (`checksIdentity`: a row another integration brought with an `endpoint` never does), and refuses a mount whose reported identity is not the one the address
  names, or that reports none, as a source that sent what failed its check, as the walk of a typed address does for a page: the bar of a page's walk and of a fetch's `checked`.
- The grants a page holds and the words Site info says of it follow the same rule as the page's `x-orivon-loaded-under` word: a page whose bytes a reader checked is `unchecked-https`, and Site info says it was not checked,
  while the reader's word does not count (`checkerWordCounts` in `main/verifier/reader-word.ts`, asked by Site info at each question and by the grant record for a page no tab shows a document of). A tab's grants are recorded
  under the word its document loaded under, which gates nothing on the page shown and only decides which grants a later load nobody checked asks about again (`checked` is the strict record). A page that loaded under `unchecked-https` is recorded `checked` when its bytes are vouched for at the grant: for a claimed scheme's page when the integration that
  served it was uncapped at the load or is at the grant, for any other page when the reader that checked it counts at the grant. Site info says what the rating is now, and the two can differ until the tab loads again. The host's header is the same rule asked through the host's own
  question: afresh for a document, a frame and a service worker's script, from the last five seconds for the other files of a page (below). The reader stays named on the evidence, so its rating still caps the page.
- Only a read the shell makes for a page (`orivon.fetch`) is told which reader checked the bytes (`x-orivon-checked-by`). The request stamp of a website session sets the fetch-read mark on such a read alone, and every request a page
  makes itself, in a website session or in an embedded page, has the mark removed with the rest of the verifier's marks (`withoutVerifierMarks`), so a page's own `fetch()` never learns which reader the person installed and placed first.
- A document on screen keeps the word it loaded under. A reader the person's providers rate Level 1 afterwards leaves that open tab's grants as recorded until the tab loads again, and a reader whose first verdict takes longer than
  the 3 s a read waits is `pending`, which counts as unrated: a document it served meanwhile is `checked` for the tab's life. Both follow from option A below and from keeping a document's word fixed while it is shown.
- The host keeps main's answer about a reader for a row for five seconds (at most 256 rows) and shares one question among the files of a page waiting for it, so a page of many files costs main one question a row. It keeps no answer main did not
  give, drops them when the person's load order or the claimed schemes change and when the host process restarts, and an answer main gives after the host was replaced, or for another row than the one asked about, settles nothing.
  Nothing tells the host that a rating moved, so what outlives the answer is never taken from what was kept: a document, a frame, a service worker's script and a principal's code read ask main afresh (a code read at every file its kept mount serves), and a reader rated Level 1 a moment ago
  is seen by the next of them. A file of a page that takes the kept answer cannot raise its document's word (only the main frame's answer is recorded as a document's), and `orivon.fetch` asks main again whatever the host said.
- The verifier's 404 for a path the found content lacks carries the same word as the files of that content (`x-orivon-loaded-under`, to a read made for a page alone), so it is `checked` only for a root a counted reader or Orivon's own hashing
  vouched for: the 404 of a Level-1 reader's root, or of a mount nothing checked, is not. A lookup the host makes through main (the addresses of a name, a reader's word) is settled only by an answer that names what it asked about, and not by one
  meant for the host before it.
- The hold on a page follows the same rule: a site that holds a grant given while its files were checked is held back from a page its integration serves, and a page a reader checked against its address
  lifts that hold only while the reader's word counts. The host asks main about the row that checked the page when the page is mounted (`wordLiftsHold`) and at every document (`reheldOnWord`), through the question the
  document's own word is asked with, so a reader rated Level 1 holds the page as one nothing checked is, the next document after the rating falls included. An ask that fails, a host with no way to ask and a mount stopped
  meanwhile are a word that does not count. The page of a key is lifted of the hold by the word of the reader that read it (`ServedFrom.keyedBy`): that reader checked the key's signature as it hashed the blocks, and a
  grant given on the page is recorded as given while something vouched for its bytes by that same word (`checkerWordCounts`), so holding the next load of the page called the page the person allowed an unchecked one. The
  answer stays `unchecked` for everything else the bullet on keys above names. A page of a name (or of a typed DNS name) whose record leads to the same content is mounted by the name's walk, and every document of it is held the same way (`reheldOnWord`), over the transport of the row that served it.
- *Provisional* (an open question to the owner, option A built): the threshold is "every reader except one rated Level 1". The shipped IPFS reader is unrated for a person with no Web3 Score provider (a built-in's level comes only
  from the providers' verdict on its identity, and an unrated source lends Level 2), so a stricter rule, B "a rated reader only", would turn `checked` off for every IPFS fetch by that person, which public main answers checked
  today. B is one comparison in `readerWordCounts` and a changed unit. C, a `checkedLevel` on the answer for the app to judge, is a change to `src/contracts/`, released as its own public PR first, and would leave the gate to the app.

## Reversibility

- **Cost to reverse:** cheap (one field on the answer and one limit in the page's trust).
- **What would make us revisit:** a provider rating readers by what they check, which would let a read by address ask for the same rating.
