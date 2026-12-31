# ADR-0300: The default profile gives named sites named permissions, and what the person switches off stays off

- **Status:** accepted
- **Date:** 2026-12-30
- **Type:** security / product
- **Decided by:** owner (that Orivon Search opens with its permissions already granted, for new and existing profiles, `install.id` among them,
  and that the list is a file of the default profile); AI recommendation (the bounds below)
- **Builds on:** [ADR-0012](ADR-0012-fetch-and-cache-precede-consent.md) (a question before a grant), [ADR-0066](ADR-0066-new-profiles-start-from-a-default-profile.md) (the default profile)

## Decision

`resources/default-profile/site-permissions.json` names sites and, for each, the capabilities and the groups of standard codes it is given, the
capabilities written as a manifest writes them. A question one of those sites would raise is answered yes without being drawn: the first visit's,
an update's, `orivon.app.requestGrant`'s and `orivon.use`'s. The list holds one site, `search.orivon.eth`, the Web3 search engine a profile starts with. Unlike the
seeds of a new profile the file is read at every start, so an existing profile has it too.

Four bounds hold:

1. **No more than the list.** One capability, pattern or limit past it, and the whole question is drawn as for any site. So is `orivon.use` for a code or a group past it. The first question offers every group
   of a code the manifest declares, used or not: there the listed ones are given and the others are left for the site to ask for when it uses them.
2. **Only the page the name leads to**: a proven name, and files an integration of the browser read or that were checked against hashes. A web server that answers under the name, or a name a node only
   said, is asked about.
3. **The person's no wins.** A capability switched off or refused, a site whose first question was closed with every switch off, "Ask again" after that included, and a capability or a
   standard's group that was held and is gone are never given back: the site asks, and the person answers. Deleting the site's data, or clearing every
   site's permissions, is a reset, after which the list applies again. A private window starts as a new profile does, so it has the list and none of the profile's refusals.
4. **Nothing hidden.** What is given is an ordinary grant: the key popup and Settings list it, with its switch.

The AI model's group is given with the daily limit any site starts from. No wallet code is on the list.

## Context

The engine a new tab searches with asked for a list of permissions before its first result, in words made for a site the person has never met. Orivon
ships that choice of engine, and the site is published under a name Orivon holds.

## Alternatives considered

- **Write the grants into every profile at the first start.** Registering a site before it was visited makes it read as an app already let in, which
  skips the first visit that pins and checks its files; and every profile would list a site its person never opened.
- **Give the site whatever its manifest declares.** A new version of the site could then widen what it holds with no question and no release of Orivon.
- **Keep the list in the search package, or in code.** A package's listing is about the integrations it adds. The default profile is where what a
  profile starts with is kept.
- **Give back what an existing profile refused.** It would undo an answer the person gave.

## Consequences

- Whoever publishes at a listed name holds the listed permissions on every profile, with no question. That is the reach of the list and no more; the search
  can read whether usage statistics are on, and an id of this computer made for this site alone.
- A permission the site starts to need waits for a release of Orivon, or is asked for.
- An Orivon before this one kept no record of a standard taken back, so one that was is given once more by the first version with the list. A refused capability and a refused site are on record, and stay refused.
- A record of what each listed site has held is kept in the profile (`given-permissions.json`). One that cannot be read means everything is asked about.

## Reversibility

- **Cost to reverse:** cheap. An emptied list gives nothing more; what was given stays, as any grant does.
- **What would make us revisit:** a second site on the list, or a permission on it that reaches the wallet, files or an address the person did not choose.
