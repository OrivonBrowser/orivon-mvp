# ADR-0242: An integration can be loaded from a folder through the install everybody gets

- **Status:** proposed (draft); accepted with the release of integrations
- **Date:** 2026-11-19
- **Type:** product / security
- **Decided by:** owner (build it alongside the developer kit, so a developer never has to clone Orivon to try an
  integration in a real browser); AI recommendation for the origin, the install and the persistence below
- **Builds on:** the install every integration goes through
  ([`docs/architecture/integrations.md`](../architecture/integrations.md) section Where an install starts)
- **Relates to:** T13c in [`security-model.md`](../architecture/security-model.md), whose rule for install origins this
  decision leaves as it is

## Decision

The person turns on **Unpacked integrations** (setting `developer.unpackedIntegrations`, off by default, drawn in Settings,
Developer and at the head of Integrations > Unpacked) and picks a folder holding a site's files. The browser reads the
folder once into memory and hands the files to the one install the integrations of a site go through, as if a site served
them at `https://<slug>.unpacked.invalid`. The slug is the folder's name and the first eight hex digits of the hash of its
real path, so two folders never share an origin. `.invalid` is a name no site can hold and no resolver routes. The install
runs its own plan, checks, question and ordered writes over those files; only the lookup of a public address is not run, as
for a pre-installed site, because a folder has none.

- What runs is the copy the install pinned, never the live folder. Reload reads the folder again and takes what it
  declares now: an entry it no longer declares is removed once the person says so, the entries already loaded go through
  the update path (a script that changed alone asks nothing, a declaration that asks for more asks the update question),
  and an entry it gained goes through the install, which asks for those alone. Files that fail a check leave what runs
  as it was.
- The question names the source as a folder on this computer that no site publishes.
- An integration loaded from a folder has the identity of any pinned install, `integration:<origin>#<declaration id>`, the origin being the address the folder is served at,
  with no provider rating it and no verified publisher. It runs in a private window only while its own 'Allow in private windows' switch is
  on, as an installed integration does (off until the person turns it on), from a copy of the pinned files that the window is given; a private window holds
  no folder and adds, reloads or removes none. The update watch never asks
  the network about it.
- The install is the one route that accepts the origin: the plan refuses an unpacked origin unless the deps the unpacked
  runner makes say a folder is being installed, and nothing a request carries can set that.
- The folders loaded are written down in `integrations/unpacked.json` in the profile and the rows and records persist as an
  https site's do. A folder whose first add was refused is kept for the run only, so it has a card that says why and a
  Reload that tries again, and a relaunch forgets it. Nothing is read from a folder until the person adds or reloads it.
- With the switch off every `unpacked.*` command answers that the feature is off, and a profile that never turned it on
  holds no file, origin or row.

## Context

Ordinary builds refuse every install origin that is not https (`src/loader/fetch/install-origin.ts`, T13c). A developer who
wrote an integration for the Orivon Store had one way to try it in a real browser: run Orivon from source with a made-up
`.eth` name mapped to a loopback address at launch, which means cloning the repository, building it, and restarting for each
name. The developer kit ships integrations written outside the team, so trying one in the browser people actually use has to
need no clone and no restart, and must not weaken anything a site's integration meets.

The facts that bound the choice: every check an integration meets at install (the plan by type and hosting, the fetch and
the hash tree, the module hash, the standards' tests run in a sealed host, the question) is written against a site's files at
an origin; the bundle hash is over the files the manifest lists and is origin independent; three places treat
`orivon.invalid` as a built-in (`install-plan.ts`, `registry-identity.ts`, `claimed-schemes.ts`); and `check:dev-grant-absent`
exists so that no ordinary build holds a test seam that grants.

## Alternatives considered

- **Loopback `http` under a switch.** Rejected: it changes T13c (grants persist on no loopback origin, and rows there are
  memory-only), so a folder's integration would be re-asked at every launch and the rule for the whole browser would need a
  hole cut in it for one feature. A server must also be running and keeps the live files in play.
- **A developer `.eth` name mapped at launch.** Rejected: one restart for each name, and only a build run from source can map
  it, which is the clone the feature exists to avoid.
- **A reserved origin under `orivon.invalid`.** Rejected: three places treat that host as a built-in, so each would need an
  exception that a folder's integration could then ride on; a name of its own under `.invalid` takes none of them.
- **Promoting a test seam** (the install's `skipRunnableGate` or the dev-grant hook). Rejected: it would weaken
  `check:dev-grant-absent`, the guard that keeps every such seam out of ordinary builds, and an integration that skips the
  checks proves nothing about how it installs for a person.
- **Serving the live folder.** Rejected: what runs would differ from what the person was asked about, and an edit between the
  question and the run would change an integration the person had already accepted.
- **A mode that loads without the question.** Rejected: the person is the one who answers it, and the answer is what a grant
  is. A developer sees the same question their users will see, which is part of what is being tried.

## Reasoning

The folder reaches the install as files at an origin, which is what the install already reads, so every check runs on it
unchanged and a developer sees the checks their users' install will run. The origin is https, so the install's rule for
origins applies to it as to any site's, and the one addition (a refusal of the unpacked name unless the unpacked runner
asked) narrows what is accepted, never widens it. Nothing here is a seam: it is a product switch the person turns on in
Settings, and a build with the switch off behaves as a build without the feature. Serving the pinned copy keeps the
question and the run about the same bytes, and printing the bundle hash on the card lets a developer compare it with the
one the developer kit prints for the same files.

## Consequences

- The install has a fourth entry point, beside the key popup's Uses page, Add from a site and the sheet that finds a
  provider for a code.
- One additive refusal in the install plan (`unsafe-origin` for an unpacked origin unless the runner sets its flag), one
  optional field in the question (the source), `IntegrationUpdates.reload`, a per-profile file, a Settings key, a view with a
  line in the Integrations index (the index's pixel baselines move), and a Developer row.
- A folder's integration holds a grant like an installed one, from the install's question, and carries no rating, so a
  folder cannot lend a site a level it did not earn.
- The unpacked origin is the one https origin the browser serves from memory, to the install alone, with no resolver and no
  certificate. Three tests pin that the install is the one route that accepts it: `install-plan-unpacked.test.ts` (the plan
  refuses the name at any depth, and for a single declaration, unless the plan's own deps carry the flag),
  `origin-refused-outside-runner.test.ts` (the install runner, handed a folder's real files with every dep of the folder's
  runner but the flag, refuses, and asks, pins and writes nothing) and `no-reach.test.ts` (no file a request travels through
  into the install names the folder's runner or sets the flag). A tab's navigation to the name is not part of what they pin.
- A folder that changes or goes missing is shown on its card (changed since the last load, not found), and what runs stays
  the pinned copy until Reload.
- A refused try is kept per folder with its reason and detail and reaches `orivon://report`, so a developer's problem can be
  read without a debugger, including the refusal of a folder that never loaded.
- The developer kit hashes the files the manifest lists, as the install pins them; a folder holding more files than the
  manifest lists has the same hash as without them.

## Reversibility

- **Cost to reverse:** moderate. The code is a runner, a setting, a view and a file in the profile; removing the feature
  needs a migration that drops the rows served at `*.unpacked.invalid` from the registry and its records, which the
  removal of a folder already does one at a time.
- **What would make us revisit:** a way found for a page, a message or an address to name an unpacked origin from outside the
  install; or a second way to load an integration that people use in place of it (such as a packaged developer build that
  accepts a folder directly), which would make this one the weaker of two.
