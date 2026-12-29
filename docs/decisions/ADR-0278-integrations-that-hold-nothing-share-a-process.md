# ADR-0278: Integrations that hold nothing may share a process, as Workers

- **Status:** proposed; amends [ADR-0159-integration-hosting-and-reach-classes](ADR-0159-integration-hosting-and-reach-classes.md) (two declarations share no renderer process) for the `worker` hosting
- **Date:** 2026-12-22
- **Type:** architecture, security
- **Decided by:** AI recommendation accepted by default

## Decision

A declaration may be hosted as `worker`: the browser runs its script as a dedicated Worker of a sealed page of its own, beside other
such Workers, with no document, storage or network. Two share a process only when they are of one origin, or are both packets the build
carries, and do the same family of work on the same route. A process of one group that dies twice within ten minutes is split.

## Context

Each host was a process of its own, about 13 MB for a small one and about 10 MB of that the process itself. A Worker in one shared
sandboxed renderer costs 2.9 MB, with its own thread and heap, and can be ended alone. Most declarations only compute.

## Alternatives considered

- One process for each declaration, as before: the memory above, for code that holds nothing to protect from its neighbours.
- Frames of one site: less memory than a Worker, but one stuck member stops all and none can be ended alone.
- Node processes or threads: more memory, and Node's file and network API to take away.
- `--process-per-site`: it applies to the whole browser, so a person's tabs of one site would share a process too.
- Grouping by publisher account: a name can be transferred without the agreement of those who added it.

## Reasoning

What a shared process can lose is small and stated: a member that breaks out of the engine's isolate reaches the calls in flight and
the codes of the others of its group. No member holds a secret or a grant, and code of different origins the person added never meets.

## Consequences

A type that needs a page or a grant cannot be hosted so. The bootstrap's list of what it takes off the scope must follow what the
engine adds to a Worker. A break out of the isolate is no longer contained to one declaration of a group.

## Reversibility

- **Cost to reverse:** moderate. `worker` is in the contract, so an app that declares it must keep running; hosting each alone is one
  change in `share-group.ts`.
