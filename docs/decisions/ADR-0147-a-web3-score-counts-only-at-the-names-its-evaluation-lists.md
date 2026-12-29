# ADR-0147: A Web3 Score counts only at the names its evaluation lists

- **Status:** accepted
- **Date:** 2026-10-23
- **Type:** security
- **Decided by:** owner
- **Amends:** [ADR-0054](ADR-0054-a-web3-score-provider-is-any-address-asked-by-hash-bucket.md) (the evaluation gains
  an optional `names` field), [ADR-0056](ADR-0056-an-installed-app-at-a-name-moves-only-when-the-person-accepts.md)
  (a judged level counts at the names its evaluation lists, not at the manifest's `domain`; an update is verified by
  those names; reverses, for an evaluation that lists names, "a manifest-less website can lend its judged level to another name"),
  [ADR-0058](ADR-0058-a-page-asks-the-chosen-web3-score-provider-through-a-declared-grant.md) (the page lookup applies the
  same rule, and accepts `bzz://` addresses)

## Decision

A provider's evaluation of a website may list the names it was judged at, in an optional `names` field of
`orivon-web3-score/1`. Orivon counts a judged level only at one of those names and at the content's own
`ipfs://` or `bzz://` address; at any other address that serves the same files it shows the level it observed, and
says which names the provider judged them for. A local origin in developer mode is exempt, so a person building a
site sees the level before any name lists it; the exemption holds under the transition rule below as well. A reader ignores a name in a form it does not know, and a `names`
field it cannot read, so the evaluation is never lost. `orivon.trust.websiteScore` and the check on an update at a
name use the same rule.

**Transition.** An evaluation that lists no names keeps the manifest-domain rule of ADR-0056 (the level counts at
the host the manifest names, and for content with no manifest wherever it is shown), so a provider that has not
published names loses nothing. This fallback is *provisional* and ends when every evaluation of the provider Orivon
uses by default lists its names.

## Context

ADR-0056 binds a judgement to the `domain` of the manifest inside the content. A website has no manifest, so its
judgement counted wherever the files were served. A name's owner can point a name at any content, so a name that
points at a famous site's content would borrow its level unless the judgement says where it applies. The manifest is also
the app's own assertion, so the app, not the provider, decided where its judgement applied. The provider is the
party that knows what it judged and where; the format let it say nothing about that.

## Alternatives considered

- **Names and the manifest `domain`, both required.** Rejected: a website has no manifest, and an app would need two
  assertions to agree for one fact.
- **Names or the manifest `domain`, either counts.** Rejected: the manifest is self-asserted, so it would let any
  app borrow a judgement by naming the judged host, which is the hole this closes.
- **A new standard, `orivon-web3-score/2`.** Rejected: a version 1 reader would treat the provider as not answering.
  An optional field is ignored by an older Orivon, which keeps the older rule.

## Reasoning

The provider already vouches for the content; one more fact from the same party, where it vouched, costs one
optional field and removes the dependence on what the content says about itself. Counting at the content's own
address as well keeps the one place no one can redirect: the address is the hash.

## Consequences

- An app at its own `ipfs://` address now answers its judged level when its evaluation lists names. Routed callers get
  levels for an `ipfs://` or `bzz://` address whose evaluation lists names, since the own address needs no manifest
  read; a `.eth` name stays unanswered for them.
- A provider must publish its names before the strict rule applies to its evaluations; until it does, the
  transition rule applies and nothing regresses. The official provider's evaluations list their names before the
  fallback is removed.
- A name that moves to new content loses its judged level until the provider judges the new build and lists the
  name. Update consent follows: when the new CID's evaluation lists names, an update is verified only if it lists the
  name the app is shown at; an evaluation that lists no names keeps ADR-0056's manifest-domain check under the
  transition rule.
- A reader that does not know the field (an older Orivon) keeps counting by the manifest's `domain`.
- The format gains one optional field and the contracts' comments change; `src/contracts/` has no signature change.

## Reversibility

- **Cost to reverse:** cheap in Orivon, moderate for providers. A provider that has published `names` keeps a field
  a reader may ignore.
- **What would make us revisit:** names a provider cannot enumerate (a site served from a wildcard of names), or the
  Security score defining levels that bind differently.
