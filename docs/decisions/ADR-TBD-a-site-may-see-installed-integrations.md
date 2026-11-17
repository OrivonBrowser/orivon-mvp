# ADR-TBD: A site may see which integrations are installed, and know this browser on its own origin

- **Status:** proposed (draft)
- **Date:** 2026-11-17
- **Type:** architecture (contracts) / security
- **Decided by:** owner (the two grants, both medium risk, and that the id needs usage statistics); AI recommendation
  for the shape of each answer and the other bounds below, which are *provisional*
- **Builds on:** [ADR-0058](ADR-0058-a-page-asks-the-chosen-web3-score-provider-through-a-declared-grant.md) (`trust.score`, the grant this one is
  shaped on), [ADR-0004](ADR-0004-telemetry.md) (usage statistics and the install ID)

## Decision

Two capability kinds a site declares in its manifest (`capabilities.integrations.list`, `capabilities.install.id`) and asks for with
`orivon.app.requestGrant`, each a medium risk (5 of 10), each a row of its own in the site's popup and in Settings, Web3sites, with the
same words, icon and switch as every other row, and each refused `denied` until it is granted:

- `integrations.list` opens `orivon.integrations.installed()`: one entry for each package or single integration the browser holds,
  built-ins included, `{ package, name, version?, sha256?, types, members, source?, builtIn }`. `package` is the manifest's reverse-DNS
  `id` (`orivon.<name>` for a built-in), `name` the title its manifest gave it, `version` and `sha256` the version and the bundle's root
  hash the browser holds, `types` the distinct integration types its members implement, `members` how many, `source` where it was
  installed from (`ipfs://`, `bzz://` or the offering origin). A built-in carries no `version`, `sha256` or `source`: it moves with the
  browser. Nothing else is in an answer: no grant, setting, per-site data or order the person chose. The row reads "See which
  integrations you have installed".
- `install.id` opens `orivon.app.clientId()`: `HMAC-SHA256(key = the install id, message = the asking origin)` as 64 lower-case
  hex characters. The row reads "Know this browser on this site" and carries a line saying it needs usage statistics. With usage
  statistics off, withdrawn after being accepted, or in a private window, the call rejects `unavailable`, the code the contracts already
  use for "not available now".

The namespace `orivon.integrations` is new and holds only `installed()` here; a later `install()` joins it and the list needs no change.
`clientId()` sits on `orivon.app` beside `manifest()` and `requestGrant()`, since it is a fact about the caller's own install.

## Context

A site that lists integrations has to say which ones the person already has and offer a login tied to this browser, and no page can do
either: `INTEGRATION_LIST_0_1` serves dashboards only, and the install ID lives inside usage statistics (`src/telemetry/install-id.ts`),
made only after the person accepts them. The owner's calls were that a site may ask for the list as a grant "rated risk medium", and that
who has no usage statistics on will not have an id to publish interactions with.

## Alternatives considered

- **The raw install ID.** It is the same on every site, so two sites could join what a person did on each, and it is the key the
  statistics server holds the person's reports under. Lost on cross-site correlation (T9's rule: per-origin values).
- **A random id per origin kept in the profile.** Needs no statistics, but a second profile or a reinstall is a new person to every
  site, and the browser would hold one more identifier file to protect, export and delete. Lost on that cost: the install ID already
  names the computer and the person can erase it.
- **One grant for both reads.** A site that wants to mark what is installed does not need an id, and one that wants an id does not
  need the list. Lost because the first grant would carry more than the site asked for.
- **A list with grants and settings so a store can show "Update" or "Disabled".** Reads what the person chose and which sites hold
  which rights, which no store needs to draw a button. Lost on what it would tell a site about the person.
- **A new error code for "statistics are off".** `unavailable` already means "not available now", and a new code would tell a page
  something a page cannot do anything with. Lost as a contract cost for no new behaviour.

## Reasoning

The list is facts about the browser, not about the person: names and versions of what any page of the same store could name. It is still
a fingerprint of the person's taste, so it is a grant and not a default, medium and not low, and a built-in's version is left out because
it only says which build runs. The hash and the source are what let a site tell "this exact bundle" from a lookalike of the same name.

The id is an HMAC of the origin under the install ID, so it is stable (the install ID is derived from the computer and is the same across
restarts and profiles), different for every origin (two sites cannot join their values), and one-way (the install ID never leaves the
browser, so nothing but this browser can compute the value for a given origin). An origin and a key are the inputs; the session, the
time and the page are not, so a page cannot ask for another site's value by asking differently.

Usage statistics gate the id because the install ID exists only once the person accepted them: it is read from the computer after an
acceptance and never before, and a withdrawal removes the right to use it. Reading it fresh on each call, from the system-wide consent,
means a withdrawal in one profile reaches the others at once and never leaves a cached id answering. A private window has no statistics
and so no id. The call is refused `denied` before the statistics are consulted, so a site that was never granted learns nothing of
whether they are on.

## Consequences

- Two kinds are added to `CapabilityKind` and to `Capabilities` (`integrations.list`, `install.id`), one namespace to `Orivon`, one
  member to `OrivonApp`, one contracts file (`installed.ts`) and two control methods. Every app written for Orivon sees them as
  optional members of the same shape.
- A package's `name` is self-asserted by the site that offered it, so a page shows it as claimed, as the browser's own pages do.
- The id changes when the install ID does: a different computer, or a computer whose identifier the system rewrites. A site must treat it
  as a hint for a login, never as a proof of who the person is.
- A person who turns usage statistics off loses every login that depends on the id until they turn them on, and the grant row says so.
- `src/telemetry/` gains one read-only export (`liveInstallId`) and nothing that sends or counts.
- Release items: an ADR number, the changelog lines for the two kinds and the namespace, a decision-log row, catalogue rows, and an
  identifier entry in the security model.

## Reversibility

- **Cost to reverse:** expensive once a site relies on either answer; cheap before. Removing a member of the contract costs every app
  that calls it.
- **What would make us revisit:** a site found to join per-origin ids through the list's hashes and sources; a second source of a stable
  per-computer value that does not depend on usage statistics; or an `install()` whose prompt needs a field the list does not carry.
