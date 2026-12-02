# ADR-0118: A manifest may list the other names that serve its content, and the provider decides where a judgement applies

- **Status:** accepted
- **Date:** 2026-12-01
- **Type:** security
- **Decided by:** owner for the rule that the provider, not the manifest, decides where a judgement applies; AI recommendation for the field's shape and limits

## Decision

`Manifest.otherDomains` is an optional list of ENS names or DNS hosts, in URL host spelling, that serve the same content as the
manifest's `domain`: `share.orivon.eth` beside `share.orivonstack.eth`, both pointing at one IPNS name. It holds at most 15 entries,
each passing the same host rule as `domain`; it is allowed only beside `domain`; no entry repeats `domain` or another entry. A
manifest that breaks any of these is rejected ([`domain.ts`](../../src/loader/manifest/domain.ts)).

The list is the app's own claim and changes nothing Orivon does. The app's home stays `domain`: installs, updates, grants and storage
stay with it and with each origin, and Orivon counts a judged level only at `domain`, as [ADR-0056](ADR-0056-an-installed-app-at-a-name-moves-only-when-the-person-accepts.md)
says. A Web3 Score provider may read the list from the manifest of content it judges, check that each name serves that content, and
record it. Where a judgement applies is the provider's decision, made by its own check; the manifest cannot place one.
[`domainBinding`](../../src/trust/domain-binding.ts) does not read the list, and a host named only there stays `other-home`.

## Context

One Web3site is often served at several names with the same content, which point at one IPNS name. A provider that judges the
content has no way to learn those names from the content itself, so it either judges the one name it was asked about or guesses.
The manifest is a leaf of the content address and already names the home, so it is where an app can say what else serves it.

## Alternatives considered

- **Orivon counts a judged level at every name the manifest declares.** Rejected: the manifest is written by the content's
  publisher, so a judged site could declare a lookalike name and borrow its judgement there. That is the case ADR-0056's single
  `domain` closes, and a list would reopen it with a longer line of entries. The provider checks that each name serves the
  content, and Orivon trusts what the provider records, not what the manifest says.
- **A list in the provider's own file format instead of the manifest.** Rejected: the names are a fact about the app, they belong
  to its publisher and move with its versions, and a provider that judges a CID can read them from the manifest it already fetches.
- **No limit on the list, or a looser host rule.** Rejected: the field is read by a provider and by a parser run on every start of
  every installed app. 15 names is more than any app has asked for, and a host that does not pass the `domain` rule could not be
  compared to an origin's host as a plain string.
- **Several homes.** Rejected: an origin keys an app's grants and storage (ADR-0056), so a second home would be a second app with
  one set of files. The extra names are names for the content, not places where an install lives.

## Reasoning

The manifest may say what the publisher knows, which names serve the content. It may not decide what Orivon trusts, which is what a
provider's check settles. Keeping the field out of `domainBinding` makes that a property of the code and not of a convention: a test
pins that a host listed only in `otherDomains` stays `other-home`. The list costs a parser rule and a type, and no rule of trust
changes.

## Consequences

- A provider that does not read the field behaves as before. A provider that reads it can record and judge each name it has checked.
- At a listed name the same files still show as unverified in Orivon, since Orivon counts a judged level only at `domain`. Counting
  one at another name would be a separate decision, and it would rest on the provider's own record of that name, never on the list.
- An older Orivon ignores the field (an unknown top-level field is left out and named in `ignoredFields`), so a manifest that
  carries it still installs there.
- A publisher can list a name it does not control. Nothing follows from it: no provider is obliged to accept it, and Orivon acts on
  none of it.

## Reversibility

- **Cost to reverse:** moderate: the field is part of the contract apps write against, so removing it needs a *Changed for apps*
  line; the parser change is one function and the list is read by nothing in Orivon.
- **What would make us revisit:** a provider that needs more than a list of hosts to check a name (a signature over the list, a
  record per name), or a case where Orivon must act on a name's relation to the content rather than leave it to the provider.
