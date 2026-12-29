# ADR-0284: An AI model integration may run a fixed program

- **Status:** proposed; accepted with the release of integrations
- **Date:** 2026-12-23
- **Type:** security / architecture
- **Decided by:** owner (the person's installed Claude Code answers for their Claude plan); AI recommendation accepted by
  default for the bounds, which are *provisional*
- **Builds on:** [ADR-0159](ADR-0159-integration-hosting-and-reach-classes.md) (what a hosted integration may reach),
  [ADR-0040](ADR-0040-native-shaped-node-features-run-as-webassembly.md) (apps never run machine code)

## Decision

An integration may declare `capabilities.native`: programs already installed on this computer that it runs, each stated
whole in the manifest (file name, where to look, fixed argument lists, environment names, and what must be absent for it
to run). It is the `native.run` capability, of the highest risk, and it is narrow by construction:

- **Who may hold it.** An integration only, never a site; a `network-node` declaration only; and only one whose every code
  is Orivon's own official code with `nodeKind` `model`.
- **What may run.** One to four programs. The page picks a command by name from the fixed lists and cannot add an argument,
  set a path or an environment value of its own.
- **Which file.** Found by the browser, not named by the page: a native executable judged by its first bytes, owned by the
  person or root and not writable by others (on Windows, by its header only).
- **How it runs.** No shell; a short environment allowlist plus the declared names; an empty private working folder; at most
  8 programs at once; the whole process tree ends with the browser.
- **The person is asked, always.** No pass over packets that ship with Orivon answers this question, and a newer copy in a
  build never answers it. A host testing an install, and a website's own host, get no program. A private window runs one only
  where the row is allowed. The integration's page offers to allow it again.
- **What is recorded.** The report states the program's name, how many are running and a fixed refusal word, never an
  argument or what passed through it.

Durable or tied to Electron: the declaration and its checks are durable; finding and running the program is tied to
Electron (`src/main/native/`).

## Context

A person with a Claude plan can only use it from outside Anthropic's own apps by running their installed, signed-in Claude
Code. That is the one integration that needs to start a program. Core holds no code for that program: what it is and how it
is spoken to are the integration's.

## Alternatives considered

- **Core runs Claude Code itself.** Rejected: core would hold one vendor's flags, login rules and wire format.
- **A grant to run any program.** Rejected: it is every permission at once, and no browser control could bound it.
- **A loopback server the program calls.** Rejected: a port and a token that other software on the computer could reach;
  the program's input and output carry the tool calls.

## Reasoning

The browser can bound which file runs, with which arguments, in which environment, and ask the person; it cannot bound what
the program then does. So the capability is given to as few integrations as it can be, and said plainly at the question.

## Consequences

- A program Orivon runs is a way out that no browser route holds: its connections take neither a tunnel nor the person's
  proxy, and Orivon cannot see them.
- A second kind of integration that needs a program needs a change to the reach checks, with its own decision.

## Reversibility

- **Cost to reverse:** moderate. It is a manifest field and a capability, published once an integration outside this
  repository declares it.
- **What would make us revisit:** a need for programs outside model integrations, or a way to run a program confined by the
  operating system.
