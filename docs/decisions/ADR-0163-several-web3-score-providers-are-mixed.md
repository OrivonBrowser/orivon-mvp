# ADR-0163: Several Web3 Score providers are mixed: one voice to show, agreement to unlock

- **Status:** accepted
- **Date:** 2026-10-28
- **Type:** product
- **Decided by:** owner (d-0856: Attila only by default, mixing on; the level shown is the first
  provider's, a later one only when the first did not answer; what a mix may unlock needs agreement);
  AI recommendation for the mechanics below
- **Amends:** [ADR-0054](ADR-0054-a-web3-score-provider-is-any-address-asked-by-hash-bucket.md) (one provider
  chosen in Settings becomes the providers the registry of integrations has on)

## Decision

The Web3 Score providers are rows of the registry of integrations, in the person's order: Orivon's own, Attila, and
any the person installs. A provider that is on is asked about every page, each through a client of its own, so what one
provider served is never taken for another's. The level shown is the first provider in the order that judged the page,
and it is named. A provider that is unreachable, has no score, or is still being asked is passed over, and the shield
keeps asking while the first one is pending.

What a mix may unlock needs agreement. The softening of a high-risk colour (ADR-0156-four-risk-levels-and-softening-by-web3-score)
reads a Level 4 only when the first provider in the order judged it and no provider warns; a Level 4 from a later
provider never loosens anything. An update at a name is verified by the first provider alone. `web3.scoreMix`, on by
default, turns the mix off: only the first provider is asked, so a second one learns nothing.

The Settings row `web3.scoreProvider` is gone, so the registry is the one writer of the list. A profile that held a value
in it is read once into the registry at each start while the file still holds it: the official address changes nothing;
an empty value turns Attila off; any other becomes the installed "Your provider", the only provider on, with Attila
installed and off, and its "Allow in private windows" switch on (the setting it replaces applied to private windows).
The key leaves the file once the registry keeps that row across a restart. An address the registry cannot keep (a provider
on this computer, a plain-http address, an `ipfs://` address with a path) stays in the file, and the row is rebuilt at each
start.

## Context

One provider was one text setting. Orivon's own provider is the only one that exists, but a second is the point of the
standard: any address can publish. Showing is cheap, since a wrong level shown can be read and compared; unlocking is where a
dishonest provider does damage, since it loosens a prompt on its word alone. So showing takes one voice and unlocking takes
the one the person trusts most, with nobody objecting.

## Alternatives considered

- **Take the lowest level of all providers.** Rejected: one provider that rates everything low would hide a good site, and
  the person's order would mean nothing.
- **Take the level most providers give.** Rejected: providers that share a method would outvote one that looked at the site.
- **Keep the setting beside the registry.** Rejected: two writers of one list disagree, and a custom provider has to replace
  Attila, which only the registry can say for both.
- **Migrate once and delete the key.** Rejected: a provider on this computer is held in memory by the registry and would be
  lost at the first restart, which would send a developer's profile back to Attila.

## Reasoning

The order is the only ranking the person gave. Reading it for what is shown and for what is unlocked, with a different
bar for each, costs one rule and keeps a provider that is newly added from changing a colour on its own.

## Consequences

- Each provider on learns the bucket and the address of every page looked up, as the one provider did (row 10 of
  `docs/privacy/outbound-requests.md`). Turning the mix off or a provider off stops its requests.
- Lookups multiply by the number of providers on. The page lookup keeps its limit per caller, and the cache per provider
  and per caller (ADR-0058).
- No cap is set on the number of providers, built-in or installed. Each one multiplies the lookups of a page by one; the person
  weighs that in installing it, and the page lookup's own limit per caller still bounds a page that asks about many sites.
- A private window asks Attila as its copy of the choices says, and the installed providers the person allowed there.
- A warning from any provider shows, named, and a Security level is the lowest any provider gave: both are optional fields of a
  website evaluation (`docs/architecture/web3-score-provider.md` section Warnings and security), read into the mix. A warning
  keeps a mix from unlocking, and so does a provider still being asked, since it may yet warn; a warning is shown at every
  address the page is shown, whether or not the evaluation's names list it. Warnings from names rather than content (a list of
  known phishing names) have no field yet. The Security levels are provisional.

## Reversibility

- **Cost to reverse:** moderate. The registry rows and the mix are internal; the format of a provider's files is unchanged.
- **What would make us revisit:** a provider that publishes a level most people find wrong while first in someone's order,
  or a need to rank by something other than the person's order.
