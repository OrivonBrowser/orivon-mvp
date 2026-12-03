# Contributing

Contributions are welcome. This document is what you need to make one that gets merged.

## Setup

[`docs/development/setup.md`](docs/development/setup.md) is the one account of what you need, how to
install and run, and the pre-commit hook to enable once. **Read its section The `ELECTRON_RUN_AS_NODE`
trap before you debug anything.**

## The rules

The project's numbered rules are one list: [`CLAUDE.md`](CLAUDE.md) section Rules. Much of that file
is written for agent sessions; what its rules say about the design, the code and the pages binds a
contributor just the same. How code is written has eight rules of its own, in
[`docs/development/code-guidelines.md`](docs/development/code-guidelines.md).

Two more that are less philosophical and more immediate:

**This repository's code stays TypeScript.** Another language only where it is exceptionally
beneficial, proposed in an issue before any code is written
([`ADR-0002`](docs/decisions/ADR-0002-capability-api-is-the-durable-asset.md)).

**`src/contracts/` references nothing outside itself.** Not `electron`, not `node:*`, not any
package. It is the interface every part of the system agrees on, and tying it to the engine
beneath it would defeat its entire purpose. Enforced by `npm run check:contracts`.

## Before you open a pull request

```bash
npm run typecheck && npm test
npm run check:natives && npm run check:contracts && npm run check:vectors && npm run check:secrets
npm run check:comments && npm run check:size && npm run check:questions
npm run check:manifest-parity && npm run check:dev-grant-absent && npm run check:advisories
npm run smoke     # only if you touched src/main/
```

`npm run smoke` prints a JSON result and a failure list. Read those, not the exit code alone.

`check` (typecheck, unit tests and every guard) runs in CI on every pull request and every push to `main`.
The end-to-end suite runs the specs a change can reach, in parallel shards; `main` and the nightly run all of
it. With no dedicated code reviewer, CI is the reviewer: a pull request whose `check` or selected e2e shards are
red does not merge, ever. A pull request from a fork runs `check` once a maintainer approves the workflow, and
a maintainer adds the `ci:e2e` label to run its e2e; `ci:e2e-full` runs the whole suite for any pull request.

## Pull request title and body

[`docs/development/pr-blueprint.md`](docs/development/pr-blueprint.md) has the shape every pull
request here follows, and why. You do not have to read it first:
[`.github/pull_request_template.md`](.github/pull_request_template.md) is the same thing as a
form, and GitHub opens it for you automatically.

The title rule, because it is the one part no template can fill in for you: imperative, present
tense, no prefix, about 72 characters. The test is whether someone who wasn't there could tell
what changed without opening it. *"Check connect patterns against resolved addresses, never the
hostname"* passes. *"broker-02-address: the blocked-address-range table"* does not, because it
names a noun rather than a change, and the prefix repeats what the label already says.

Two things from the blueprint worth stating here, because both have already cost this project
something:

- **Say what the change means, and note there are two audiences:** a person *using* Orivon,
  and a developer *building an app on* it. A bare "None" is not an answer: if you can explain
  the change at length, its effect was derivable. Where one audience has nothing today, say
  when it becomes something. Naming a category ("improves security") is still not an answer.
- **"Should work" and "tests pass" are different claims.** Paste what the commands actually
  said. This project has already been bitten by the difference.

## Working alongside others

[`docs/development/parallel-work.md`](docs/development/parallel-work.md) covers worktrees, the
ownership map, and how conflicts get resolved. Two rules from it are worth repeating here:

**Never change `src/contracts/` in the same pull request as an implementation.** A contracts
change affects everyone at once; it goes in its own PR and merges first.

**Never hand-merge `package-lock.json`.** Take either side wholesale, run `npm install`, commit
the result. A hand-merged lockfile can look entirely correct and install a different dependency
tree than either side intended, and nothing will tell you.

## Tests

[`docs/development/testing.md`](docs/development/testing.md) explains what is tested and, more
importantly, why so little is. Read it before concluding the suite is neglected.

If you're adding tests, the bar is: does this failure mode announce itself? A broken tab
switch is visible in seconds and doesn't need a test. A broken capability check is invisible
and does.

## Commits

Imperative subject line. A body explaining why, not what: the diff already says what. Match the
existing log; it is unusually informative on purpose, because it is the only record of
reasoning that travels with the code.

## Licence of your contribution

Orivon is under the [Business Source License 1.1](LICENSE), and each version becomes
AGPL-3.0-only a year after its release. The licence also lets the Licensor offer other terms. For
all three to stay possible, opening a pull request means that you:

- confirm you wrote the contribution, or otherwise have the right to submit it; and
- license it to the Licensor, Davide Martinico, under a perpetual, worldwide, non-exclusive,
  royalty-free and irrevocable licence to use, change and distribute it, on its own or as part of
  Orivon, under any terms, the Business Source License 1.1 and AGPL-3.0-only included.

Code someone else wrote keeps its own licence, stated beside it, as [`vendor/`](vendor/) does.

## Security

Please don't open a public issue for a vulnerability. [`SECURITY.md`](SECURITY.md).

## A note on how this was built

Much of this repository was written with AI assistance (Claude Code). [`CLAUDE.md`](CLAUDE.md)
is its instruction file, whose section Rules is also the project's numbered rules, and `.claude/`
holds project-specific tooling configuration.

Nothing else there is required to contribute, and this is not an AI-only project. The human
documentation (this file, [`README.md`](README.md), [`ARCHITECTURE.md`](ARCHITECTURE.md),
[`docs/`](docs/)) is the contract, and with that list it is maintained to be sufficient. If you
find a place where it isn't, that is a bug worth reporting: it is
[tracked deliberately](docs/development/readability-log.md).
