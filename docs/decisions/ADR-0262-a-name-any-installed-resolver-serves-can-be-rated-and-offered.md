# ADR-0262: A name any installed resolver serves can be rated and offered

- **Status:** accepted
- **Date:** 2026-12-10
- **Type:** architecture
- **Decided by:** owner
- **Amends:** [ADR-0058](ADR-0058-a-page-asks-the-chosen-web3-score-provider-through-a-declared-grant.md) (the address forms
  `websiteScore` and `<orivon-mark of>` read), [ADR-0158](ADR-0158-catalogue-feeds-are-content-addressed-and-matched-locally.md)
  (the address of a catalogue entry)

## Decision

The browser's core names no top-level domain when it rates or offers a site. A name is read as a name when the browser's name
router says a name resolver the person has on serves it now, and by nothing else.

- **A score is asked for any such name.** `orivon.trust.websiteScore` and `<orivon-mark of>` read `https://<name>` and a bare
  `<name>` for a name a resolver serves (`.eth` is one such domain, as any other a resolver declares), besides `ipfs://` and
  `bzz://`. The name is resolved to its content through the person's name resolvers as a tab's load resolves a name, in a
  partition of the caller's own, never by a second path. The record an installed site pinned does not steer that read, so for a
  site installed from a text record the level can be for the content another record names. A name no resolver serves names
  nothing: the answer is `level: null` and no provider is asked.
- **A score stays bound to the name it was given for.** The rule of
  [ADR-0147](ADR-0147-a-web3-score-counts-only-at-the-names-its-evaluation-lists.md) is unchanged: a level counts at the names the
  evaluation lists and at the content's own address.
- **A catalogue entry may be at any name.** The `address` of an entry in an `orivon-catalogue/1` feed is `ipfs://<cid>` or a
  name under any top-level domain (`ipfs://<name>` and `https://<name>` read as the name), not only `.eth`. The format keeps its
  name: a feed that lists only `.eth` names reads as it did, and an older reader leaves out the entries at other names.
- **An entry at a name is offered and rated only while a resolver serves it.** A resolver serves a name when the group the name
  router routes the name through holds a name resolver the person has on, asked ahead of the built-in engine: the group of the
  name's own top-level domain when the person has one, else the group of every other name. A group that holds a domain has the
  last word: a resolver of every other name never serves a name whose own group has none on. A resolver that is off, stopped or
  revoked does not, nor does one below the engine row, nor a group whose engine row is off with no resolver on above it, nor a
  table that could not be read. A name the router hands no resolver is never served: the special-use names (`.localhost`,
  `.test`, `.invalid`, which holds the folder names of unpacked integrations, and the other names `RESERVED_TOP_LEVEL_DOMAINS`
  lists) and addresses. Scores are bound to content, so a name served through the group of every other name earns a level only
  by the evaluation listing it or the content's manifest naming it, as any name does. Reading a feed checks the name by the one name rule
  (`nameRefusal` of `src/standards/dns-name.ts`): lower-case labels that a URL parser reads back as the same host, under a top-level
  domain that is not reserved, so a special-use name listed above is dropped when the feed is read and is not kept. Which resolver
  serves a name is not asked there; the catalogue service leaves out an entry whose name no resolver serves before any score is asked
  for, so such an entry is neither rated nor offered. It stays in the file the feed was kept as, and is offered again when a resolver
  that serves it is added. A feed kept by an earlier reader of the format is fetched again, since that reader left out the entries it could
  not read.

## Context

The core kept three `.eth` tests from the time `.eth` was the only name the browser served: the caller a catalogue's score lookup
is made as, the function that resolved a name for a score, and the pattern a catalogue entry's address had to match. A name
another resolver serves could be opened in a tab but not offered in a catalogue or rated by it, which is a Rule 25 leftover: the
core knew one integration's top-level domain. A page's `websiteScore` already read the address table for the names it accepted.

## Alternatives considered

- **A list of top-level domains in the catalogue format.** Rejected: the browser would carry a table of names that the
  installed resolvers already say.
- **Accept any name and offer it.** Rejected: an entry at a name nothing serves cannot be added, and a score lookup for it would
  ask a provider about a name this browser cannot open.
- **A second resolver path for scores.** Rejected: a name rated through other means than the one a tab loads it with can be
  rated for content the tab would not show.
- **Never count the group of every other name.** Rejected: a resolver placed for every other name is a resolver like any
  other, and a score is bound to content hashes, so an ordinary web address a feed lists earns a level only through that
  binding, never through the feed.

## Reasoning

The address table is the one place that says which names a person's resolvers serve, and a tab already reads it. Reading it for a
score and for a catalogue entry makes both follow a resolver the person adds or turns off, with no change in the core.

## Consequences

- A feed entry at a name that no resolver serves is kept and read but never offered; a person who adds a resolver sees it
  appear.
- An older browser reads a feed's `.eth` entries only.
- The rows of the score and the catalogue read in `test/app-behaviours/catalogue.md` say a name a resolver serves.

## Reversibility

- **Cost to reverse:** cheap
- **What would make us revisit:** a resolver whose names a tab opens but whose content a score cannot be bound to the name.
