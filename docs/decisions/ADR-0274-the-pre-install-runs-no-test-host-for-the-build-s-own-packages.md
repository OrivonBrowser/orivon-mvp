# ADR-0274: The pre-install runs no test host for the packages the build carries, and the build's tests run their vectors

- **Status:** proposed
- **Date:** 2026-12-21
- **Type:** architecture
- **Decided by:** owner ("The Integrations are all already checked whether pre-installed or during Integration installation, no check is really needed."); the line between what stays and what goes is the AI's recommendation, accepted by default
- **Builds on:** [ADR-0233](ADR-0233-preinstalled-sites.md) (the packages the build carries are added at a profile's first start through the install an Add takes)

## Decision

The pre-install adds the packages the build carries through the install a person's Add takes, with one thing changed in the runner it is given, where its start asks for it:
it starts no test host for an integration of those packages. A start makes every check by default (`testHosts` of `src/main/preinstalled/start.ts`), and the install
subsystem asks for the change in two starts alone: the pass that adds the packages the build carries (a profile's first start, and each later start for a packet the
profile's record does not hold as added, such as one new to an existing profile) and the background rounds that try again what that pass left refused. The runner learns that an
integration came with the build from one field, `carriedByBuild`, which only that start sets, for the origin of a package the build lists and only for a site read from the
packet store the build embedded; a person's Add, an update, a Try again on a name resolver, the vendored sites' pass and a site a test hands in by folder never get it and make every check.

What a carried integration still meets: its files are refused unless they hash to what the build embedded; the plan's refusals; a standard's file, hash,
validation and code; a decoder's file, hash and limits; the name contracts' declared shape; the search address and the catalogue feed; and, for an
Address list, its fit to the coin's keys and to the lists the profile already offers. What it does not meet: the vectors of the codes a page or a component provides,
a decoder's vectors, and the Crypto and Address list tests, which are the steps that start a host.
Nor does it meet the chain read of the contracts a name resolver declares: at a first start the light client has no head, so the read cannot succeed, and nothing
rests on its answer, since the signing sheet checks the same contracts again each time it is asked to sign a call to one.

Two values the hosts' answers used to give are supplied by the build. The description an Address list is pinned under (which the wallet compares every later answer with)
is declared by the package's listing (`PacketListing.describes`), computed from the same table the list's page answers from. The grant record's test count is left
absent, and the integration's list row, its hero chip and its page read "Came with this browser" in the place of "Verified implementation". The pass's log line says beside a try that it was checked by the build.

The vectors move to the build's tests: a spec runs every packet the build carries with `ORIVON_TEST_PACKET_CHECKS=full` (a test-build switch) and fails when one is refused,
and holds each Address list's declared description equal to the one its page answered, for every list the packages list.

## Context

The extraction made each built-in service a package that a first start installs through the full install. That install starts each page or component integration in a test host
and runs its standard's vectors through it, one host after another: 8.9 s of a first start's 12.3 s to the window on the owner's machine, 3.1 s of it for the wallet package alone.
What those hosts prove is a fact about the build's own bytes, the same on every machine that runs the build.

## Alternatives considered

- **Run the checks in the background after the window.** Rejected: it keeps the cost on every first start (the work competes with the start-up that follows), and a refusal after the person has begun to use the browser has no good place to land.
- **Cache the hosts' answers per packet hash on the machine.** Rejected: a cache written by the first start holds a fact the build can hold itself, and a first start is the one start that has no cache.
- **Keep the checks for the descriptions of the Address lists by starting one host for all ten.** Rejected: it still starts a host at a first start, and the description is a constant of the listing.
- **Leave out every check for the package, files included.** Rejected: the file hash is the one check that stands between a damaged or swapped folder and a granted integration, and it costs a read.

## Reasoning

A check at install proves something a person could not know about a package from a site's word. For the build's own bytes the build knows it before it ships, and the build's tests are where
a package that fails its vectors can be stopped, before it is released and not at a person's start. The checks that read the declaration, the files or the profile cost almost nothing and
depend on what this profile holds, so they stay.

## Consequences

- A host that fails only on one person's machine (an engine, a missing file or a limit of that computer) shows in the row's health at first use, not at install (security-model T177).
- A carried integration's record holds no test count, so its list row, hero chip and page do not say "Verified implementation"; they say it came with the browser. A person who adds the same package again from its site, and an update, record a count as before.
- The listing of a package that has Address lists must declare their descriptions, and a build's tests fail when a declaration differs from the page's answer.
- Each test launch that adds the build's packets (about 760 of the e2e specs) no longer waits for the hosts; the specs that need the checks ask for them (`ORIVON_TEST_PACKET_CHECKS=full`).
- The way is opt-in at its two starts and absent elsewhere, so a start added later is held to every check until it asks.

## Reversibility

- **Cost to reverse:** cheap
- **What would make us revisit:** a package the build carries that is refused only on a person's machine at first use more than once in the reports of `orivon://report`, which would say the build's tests cannot stand for the machines it runs on.
