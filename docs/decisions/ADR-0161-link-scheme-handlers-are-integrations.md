# ADR-0161: The app a link opens in is a row of the registry of integrations

- **Status:** accepted; amends [ADR-0072](ADR-0072-a-link-scheme-an-app-declares-opens-in-the-app-the-person-chooses.md) on where the choice is kept and how more than two apps are offered
- **Date:** 2026-10-28
- **Type:** architecture / product
- **Decided by:** owner (a link-scheme handler is an integration; going back to the built-in with none to go back to means asking each time; a pick among more than two candidates is a single-choice list); AI recommendation for the shape below, *provisional* where marked
- **Builds on:** [ADR-0157](ADR-0157-integration-grant-and-per-profile-registry.md) (one registry of integrations for each profile)

## Decision

The app a scheme's links open in is the active row of the scheme's key in the profile's registry of integrations, type
`link-scheme`. The key is exclusive, so one row is active; an app added beside it is idle until the person makes it the
one. Each scheme has a built-in row, **Ask each time**, which is active while no app is chosen: a link then raises the
question, and an app never takes a link because it was added.

**Who is a candidate.** An app the broker has loaded, that holds a grant now, and either lists the scheme in its manifest's
`protocols` (ADR-0072) or is an integration the person installed that declares the scheme. Declaring is still a request:
an installed integration that holds no grant is not offered either.

**An app the person picked in the question has a row of its own making.** Its declaration is `links-<scheme>` (a `+` or `.`
of the scheme written as a hyphen), one scheme, named by the app's address, and it is pinned like any installed row. It
exists only to remember the choice, and the app is a candidate through its manifest as before, so such a row is never
offered as a handler by itself. Taking the choice back (Settings, the site's deletion, the last grant ending) removes that
row. An integration the person installed stays installed and idle, one click back.

**The facade.** `SchemeChoices` keeps `get`, `set`, `forget`, `schemesOf` and `onChange`, now over those rows, so the callers
written against it (the site's deletion, the site archive's export, the permissions list, the switches of a site's panel
and the end of the last grant) change nothing. A private session holds its choices in memory only, as before, and offers the
installed integrations the person allowed there as candidates.

**The question.** One or two candidates are buttons, as in ADR-0072. More than two are a list with one pick, headed
"Open <scheme>: link with": each app by the name it gives itself with its address beneath, then "Your system's app", which
is selected. A box, "Always use the one I pick for <scheme>: links", makes the app picked the default; it never applies to
the system's app. The list holds at most seven apps (*provisional*: the panel's list holds eight rows); the order is the
order the broker loaded them.

**Migration.** The first start that finds `scheme-handlers.json` moves each choice into the registry in one change and
sets the file aside as `scheme-handlers.json.bak`, kept for one version: a browser that goes back finds no file, and the
copy holds what it would have read.

## Context

ADR-0072 kept the choice in a file of its own while the registry of integrations was built to hold every other kind of
provider. Two places for one decision meant the Integrations page could not show or change what a link opens in, and
code that read the file directly could not follow the registry when it changed. The question's two-app limit was a limit of
a row of buttons, which a list does not have.

## Alternatives considered

- **Keep the file and mirror it into the registry.** Two writers of one choice: the Integrations page could set a default
  the file never heard of. Rejected.
- **A built-in row per handler.** An app is not shipped by the browser, and a built-in is never removed, which a choice
  the person takes back must be.
- **No row for "Ask each time"; nothing active means ask.** Works for the choice, but an integration installed for a scheme
  with no active row would become the active one on arrival, which is the declaration winning the default that ADR-0072
  forbids. The row makes the arrival idle.
- **A list for any number of candidates.** One candidate with a list is a question with a radio button to press first;
  buttons are faster for one or two.

## Reasoning

The registry already has the group the choice needs (exclusive, one row active, the old one idle and one click back) and
the way back (the built-in). Reading the choice through the class every caller already uses moves the data without
moving the callers.

## Consequences

An app the person chose appears in the registry as an installed row with a name that is its address; it is listed with the
installed integrations under Link schemes, and uninstalling it takes the choice back. A site's deletion removes the row
because it forgets the choice. A scheme the browser does not route by name gains its built-in row the first time an app is
chosen for it, and keeps it at each start. A downgrade loses the choices made after the migration, as the older version
reads the file the migration set aside; the copy is the way back.

An id that starts with `links-` is the browser's own for a row that only remembers a choice, which is removed, not left idle,
when the choice is taken back. The loader skips a manifest's `link-scheme` entry whose id starts that way on a fresh read and lists
it among the entries it ignored, so the id alone tells a choice row from an installed integration. A manifest the browser pinned
keeps the entry, and the site's page of what it brings does not offer it.

## Reversibility

- **Cost to reverse:** cheap: the facade is the only reader, and the file is kept.
- **What would make us revisit:** a handler the browser ships itself that needs a row of its own beside Ask each time, or
  a person with so many candidates for one scheme that the seven a list holds are not enough.
