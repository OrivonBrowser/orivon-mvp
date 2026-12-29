# ADR-0157: An integration's grant is its own record, and each profile keeps one registry of integrations

- **Status:** accepted; amends [ADR-0042](ADR-0042-each-profile-and-each-private-session-is-a-process-of-its-own.md) on what a private session copies, and applies [ADR-0097](ADR-0097-an-extension-the-person-allows-in-private-windows-runs-there-as-a-copy.md)'s model to every integration. Amended by [ADR-0253](ADR-0253-an-integration-holds-the-grants-a-site-holds.md): an integration's capability kinds are grants in the one ledger, beside the shell's record; and by [ADR-0233](ADR-0233-preinstalled-sites.md): a built-in package the build carries as a packet is removable
- **Date:** 2026-10-27
- **Type:** architecture / security
- **Decided by:** owner (per profile; an installed integration runs in a private window only on the person's switch; every built-in is an integration that can be turned off, and one the browser's code describes is never removed; the Account follows the same switch); AI recommendation for the model below and for every risk number, which are *provisional*
- **Builds on:** [ADR-0144](ADR-0144-sites-reach-integrations-through-standard-codes.md) (sites reach integrations through standard codes), [ADR-0156](ADR-0156-four-risk-levels-and-softening-by-web3-score.md) (one risk table)

## Decision

What a person accepts for an integration is a record of the shell's own, never a `CapabilityKind`. It is asked at
install and at update and at no other moment, and a profile keeps one registry of every integration it has, built in
or installed.

- **The grant record.** One per installed integration, keyed by its principal `integration:<origin>#<declarationId>`:
  the origin, the declaration id, the type, the scope, each grant listed at install with its risk, whether it is
  optional and whether it is on, each code the integration uses with the groups granted, the providers the person chose
  for those codes for this integration alone, the conformance run made at install, and when it was given. The
  principal is built with `integrationPrincipal` and never by joining strings, and a record whose principal is not the
  one its origin and id make is refused when read.
- **Changing a group afterwards.** Orivon asks only at install and update, but the person may later turn one group of a
  code the integration uses on or off in its entry on the Integrations page, and only there. The record and the broker
  change together for that group alone: a budget the person set on another group, what was used today, a provider
  chosen for a code and the integration's other rows stay as they were, and a change that cannot be kept in both leaves
  both as they were. A group the integration cannot do without is not a switch, and neither is a group that an install
  of its type would not offer.
- **Pinned.** The record holds the SHA-256 of the declaration the person accepted and, once the offering site's bundle
  is pinned for it, that bundle's hash. Every consumer reads the pinned declaration snapshot, never the site's current
  manifest. A change to either is ignored until the person accepts it again at an update.
- **One registry per profile.** Each row has a type, a key, an origin, an order and a state, and a row is addressed
  by its id and its key, because one declaration listing several codes has a row for each. The state is `on`, `off`,
  `ask` or `idle`. Three kinds of group decide how rows of one type and key behave:
  - **Exclusive:** one row is active. A crypto integration per code, a tunnel per scope, the dashboard, a link scheme
    per scheme. A row added to a key that has an active one is idle, and replacing the active row ('Replace your
    Bitcoin support from X with Y?') leaves the old one installed and idle, one click back.
  - **Ordered with fallback:** rows are tried in the person's order. A network node per code, a name resolver per
    namespace, a data gatherer per record type, the Web3 Score providers. A new row lands below the last row of its
    key and never moves one above it.
  - **Additive:** every row on is available. Accounts, address lists, payments, extensions, libraries, standards,
    catalogues, search. An address list keeps one default per crypto code and search keeps one: the list a site gets
    unless the person picks another. The first row of such a key becomes the default.
- **Back to the built-in.** An exclusive key goes back to its built-in; where it has none, nothing is active, and a
  link scheme then asks each time. An ordered key turns its built-ins on and moves them above every installed row.
- **A built-in row core describes is turned off, never removed.** Every built-in is an integration like any other: it can be replaced,
  reordered, switched and allowed in private windows. The registry refuses to remove one whatever asks (the domain
  command, a site's Delete, an uninstall, a revocation-list entry, which turns it off at most), so a person can never
  lock themselves out of the ecosystem. A built-in package the build carries as a packet is no row core describes: it is an
  added integration from its first start, and is removed like any (ADR-0233, pre-installed sites), then added again from its site.
- **Health.** An integration is `working`, `starting`, `needs setup` (with the reason and, when one code is missing,
  that code), `failing` (with the reason, since when and how many strikes) or `off`.
- **Cycles.** An installed integration's declaration lists the codes it provides and uses, and the browser refuses an
  install that closes a cycle, built-ins included. A use the integration can do without counts, because the call can be
  made. An address list and a standard provide no code: neither answers calls under a code.
- **Risk numbers.** An integration's grant is read through the one risk table, by type: network node 5, data gatherer 5,
  Web3 Score provider 6, catalogue 2, search 4, dashboard 10, link scheme 4, name resolver 6, tunnel 9, standard 7,
  extension 9 for every site and 5 for a list, account 10, crypto 8, address list 5, payment 6, library 1, and keeping
  the integration running with no tab open 6. These are *provisional*: the first integration of each type installed
  from a real site settles them, and the account, crypto, address-list and payment rows are refined in that table and
  nowhere else.
- **Verified implementation.** The badge is shown when every conformance vector that ran passed and at least one
  passed vector expected a value or a shape. A run that passed only refusals installs, shows how many tests passed,
  and does not show the badge. *Provisional* until the owner says whether the badge may rest on refusals.

## Private windows

An installed integration runs in a private window only when its 'Allow in private windows' switch is on. The switch
is off by default and is set in a normal window; a private window changes nothing. Every Account follows its switch,
including those that keep keys on this computer and the built-in one; an Account the Web3site brings for itself works
there with no switch. Any other built-in runs there unless the person turns its switch off. Payments stay unavailable
there, because a payment in progress and its way back must survive a restart.

A private session copies, in place of nothing, the person's built-in order and state and, for each installed
integration that is allowed and not off, its grant record and the code grants of its integration principal, never a
site's. A third-party Account's copy also gets a copy of its own storage, so the same keys sign there; the copy goes
with the session and a key made there is lost with it. The built-in Account with the switch on signs from the same
keystore, with no key material copied. The private session keeps every change in memory.

A private window does no more than the person chose. Where the installed integration they had active for a currency or a
tunnel stays behind, or the built-in they had active is kept out of private windows by its own switch, the built-in that
sat idle beside it stands in, so the code has a provider there; where they had nothing active, the private window has
nothing active either. The copy names the groups where an installed row stays behind. *Provisional*
until the owner says whether a person who switched the active row off expects a private window to offer the built-in
anyway.

## Install prompt and bundle pin

An install is one question, asked after the checks and before any write. The checks read what the integration claims:
a score provider answers in the Web3 Score format within 15 seconds, a catalogue's feed parses, a search address can be
searched with, a standard's module is the file the site declared by hash and validates, and a WebAssembly decoder it
carries passes its own vectors in the decoder host. The question lists a row for each grant of the integration itself
and each group of each code it uses, the required rows without a switch, the site's score and the tests that ran.
Only Add to browser adds anything; Cancel, Escape and a closed tab add nothing and leave no file.

What is written, and in what order, so that a failure leaves the browser as it was: the site's bundle, the standard in
the live registry, the code grants of each integration's principal (marked as asked at install), each grant record, and
the registry rows last, as one change. A failing step takes back the ones before it. Installs and removals of a profile
run one at a time.

The record keeps the hash of the declaration shown to the person, the hash of the bundle pinned for it and the
conformance run with its time. A site that later declares something else changes nothing: the pinned declaration runs
until an update is accepted, and adding it again is refused with that reason.

An integration that runs from files of its site (a standard's module, a decoder, a panel, a page or a runner) runs from
a bundle pinned for the integrations of that site: one bundle for each offering origin, fetched, verified and pinned by
the loader at the root the plan read, in a store of its own below the profile's `integrations/`. It is never the site's
own pinned app, so the site's own update and the deletion of that app neither move nor break it. The bundle's hash is
recorded in every record of the site's integrations added in the same step. An install that would pin another bundle
for a site whose installed integrations run one is refused ('Update the integrations of <site> first') until an
update, which asks in the same question, replaces it. A private session is given a copy of the bundle with the
integrations that need it.

Removal ends the integration's host first and waits for it, then forgets the integration principal's code grants, its
rows and record, takes every principal's grants on the standard's code (the site's, other sites' and integrations') and the
standard itself out of the live registry and, once no integration of the site remains, removes the bundle. A bundle that
cannot be removed leaves the removal done and is reported as not released. A built-in is never removed by any of these
paths.

A standard is defined while its integration is installed, whether the integration is on or off, and is put back at each
start on the same rule. The decoder's vectors each expect facts, so a standard whose decoder passed them counts them all
as answers.

The question's use rows follow the grant rows with no sub-heading 'Uses from your browser': the question has no field for
a heading over a run of rows. Adding one is a shell change of its own, with a visual state, and belongs to the install
page and the settings list that read the same record.

## Context

Three things were decided at once and none is cheap to change once integrations exist. A grant that is a capability
kind would sit in the per-origin ledger with the site's own grants and be answered at every use; an integration is
installed by the person once and judged then. A registry kept per feature (scheme choices, the IPFS source, the search
list, the score address, the tunnel) cannot say what a person's order means across types. And the private-window model
of ADR-0097 already answers what a person expects of a password manager or a content blocker; the same expectation
holds for an Account or a Web3 Score provider.

## Alternatives considered

- **A capability kind per integration type.** Rejected: capability grants are per origin and asked at use, and an
  integration is neither an origin nor asked at use. (Amended by [ADR-0253](ADR-0253-an-integration-holds-the-grants-a-site-holds.md): the ledger keys an integration's principal too,
  and the kinds a declaration lists are asked once, at install.)
- **One registry per installation.** Rejected: a profile is the unit of what a person has chosen (ADR-0042), and two
  profiles would otherwise share an Account or a node order.
- **Remove a built-in the person does not want.** Rejected for the rows core describes: a person who removed the only resolver or crypto
  implementation could not recover without a reinstall. Turning it off keeps the choice and the way back. (Amended by ADR-0233,
  pre-installed sites: a packet is removable, and its page names what is missing, as for any integration removed.)
- **Built-ins always run in private windows.** Rejected for the Account, whose keys a person may not want a private
  window to sign with, and for the rest it is the default rather than a rule.
- **Count only mandatory uses in the cycle check.** Rejected: an optional use is still called, so a chain through one
  can close and loop.

## Reasoning

A record of the shell's own keeps what was accepted, with its hash, apart from what a site later says. One registry
with three group kinds turns the many ad hoc lists into rows a single page can order, and it keeps the router's
question ("who answers this key?") to one function.

## Consequences

- Every surface that lists, orders or switches integrations reads and edits the registry model, and the router asks it
  who answers a key.
- An update that changes the declaration or the bundle asks again; until then the old snapshot runs.
- A person can turn every built-in off. The browser then has nothing for that job, and the page says what is missing.
- The risk numbers and the verified-badge rule are provisional and listed here so a later change edits one table.

## Reversibility

- **Cost to reverse:** moderate for the registry (the stored rows are versioned), expensive for the principal form,
  which every integration's grants are keyed on.
- **What would make us revisit:** an integration type whose rows do not fit one of the three group kinds; or the first
  real Account integration showing that the private-window copy of its storage is unusable.
