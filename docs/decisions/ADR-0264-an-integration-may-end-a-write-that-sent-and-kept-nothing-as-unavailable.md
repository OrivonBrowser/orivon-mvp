# ADR-0264: An integration may end a write that sent and kept nothing as `unavailable`, in its own words

- **Status:** accepted
- **Date:** 2026-12-10
- **Type:** architecture
- **Decided by:** owner
- **Builds on:** [ADR-0252](ADR-0252-every-built-in-service-is-an-integration-and-core-holds-none.md) (the built-in services run as integrations), the rule that a function that writes ends `timeout` for every failure

<!-- Copy into docs/decisions/ with the release's number. -->

## Decision

`OrivonIntegrationHost` gains `unsent(words: string): Error` (`src/contracts/integration-host.ts`). A function of a write group throws it when it can say that the write sent nothing and kept
nothing. The router answers the asker `unavailable`, with the words under the integration's name (cleaned as the words of `condition` are: one line of plain text, at most 80 characters),
and its walk ends there: no other provider is handed the write. Every other failure of a write stays `timeout`, with the integration's words when it gave any, and ends the walk.
The member is the same for every integration. The claim is the integration's: the browser cannot check that nothing left. For a function that reads, or that streams its result, the error is
`unavailable(words)`'s and ends as that function's other failures do.

## Context

A function that writes is answered `timeout` for every failure, since the write may have left and the next provider must not be handed the same bytes. Before the services left the core, the
built-in IPFS node answered the refusals that sent nothing (a node that is down, one that lacks the feature, a space that cannot be listed) as `unavailable` with a closed set of words, at once.
Since the IPFS and Swarm packages answer them, a site is told `timeout`, "the call took too long", for an answer that came in milliseconds, and the walk ends at a provider that did nothing.

## Alternatives considered

- **Keep every write failure as `timeout`.** A site that explains why a pin failed loses the reason, and "took too long" is told for an answer that came at once. The extraction would make the
  API apps see worse than the built-in was.
- **The browser decides which failures sent nothing.** It cannot: it does not see what a page sent to a node of its own or to a service. Only the integration knows, so the integration says it.
- **A new code beside `unavailable`.** Every asker would have to learn a seventh outcome for what is, to it, an `unavailable`. Reusing `unavailable` keeps `OrivonError`'s codes.
- **Walk on to the next provider after `unsent`.** Most writes of the IPFS and Swarm pages name state that only the provider asked holds: a staged upload, an import in progress, a feed's label,
  a key. The next provider finds nothing under the name and refuses, so the site reads that refusal where it needs the first provider's words, and a false `unsent` would make a second
  integration write too. Failover of a write is a separate decision.

## Reasoning

`unsent` ends the call and nothing else: no provider is added to a walk by an integration's own claim, so a mistaken or false claim costs the asker an error read in the integration's words and
costs no other integration a write. It adds no word to what an asker is told beyond the integration's own, which the browser already bounds and attributes.

## Consequences

- A contracts member: it goes to the public repository as its own change first, with a line under "Changed for apps", and the SDK that copies `src/contracts` is synced.
- An integration that throws it for a write that did leave tells the asker `unavailable` for a write that may have happened: the contract says so beside the member.
- A function that streams its result, and a component, have no such error: they end as before.
- The IPFS node page and the Swarm page use it for the refusals that send nothing; the specs and catalogue rows that read `timeout` for those say `unavailable` and the words.

## Reversibility

- **Cost to reverse:** moderate. An integration that throws it would have to throw `unavailable` instead, and its writes would end `timeout` again.
- **What would make us revisit:** an integration that claims `unsent` for a write that left, in a way the person cannot see; or the owner's wish that a write fail over to the next provider.
