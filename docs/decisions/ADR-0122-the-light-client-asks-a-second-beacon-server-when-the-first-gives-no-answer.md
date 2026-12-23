# ADR-0122: The light client asks a second beacon server when the first gives no answer

- **Status:** accepted. Amends [`ADR-0031`](ADR-0031-helios-is-the-light-client.md). Point 3 is amended by [`ADR-0126`](ADR-0126-a-silent-beacon-server-is-hedged-and-one-found-unreachable-is-held-back.md)
- **Date:** 2026-12-21
- **Type:** architecture
- **Decided by:** AI recommendation accepted by default

## Context

Helios takes one beacon server. With one host behind it, a network that blocks or filters that host, or an outage or rate
limit there, leaves no `.eth` name able to load. `lodestar-mainnet.chainsafe.io` serves the four paths the light client reads
with the same shapes. It is not an equal: it makes a new
`finality_update` only when finality advances, minutes apart, and Helios takes the chain's newest block from that request
alone, so a client of that server only is refused its own head. It also limits how often one address may ask a block. Orivon
already asks it for a fresh checkpoint
([`ADR-0092`](ADR-0092-when-no-checkpoint-is-recent-enough-two-beacon-servers-that-agree-supply-one.md)), so asking it adds no
party. Everything a beacon server says is signed by the sync committee and checked by Helios: which server answers changes
availability, never trust.

## Decision

1. **A list of fallback beacon servers** (`DEFAULT_ENDPOINTS.consensusFallbackRpcs`, one entry) is asked, in order, when the
   first gives no usable answer: no success with a JSON body. A person who names their own beacon server gets it alone
   ([`ADR-0100`](ADR-0100-a-person-may-name-their-own-ethereum-servers-which-replace-orivon-s.md)).
2. **A finality update more than 48 s old is not a usable answer**: the next server is asked, and the newest of the old ones
   is returned when none has a recent one.
3. **No request is hedged.** A server is given up on when it sends nothing for 5 s, before its headers or part way through its
   body; a body still arriving is waited on whatever its speed. A server that went silent is asked last for a minute, so one
   start pays the wait once. When every server has failed in a way that may not repeat, one more pass waits 15 s.
4. **A 404 is reported only when no server answered anything else**, so "no server has a bootstrap for this checkpoint" keeps
   meaning that. A server that answers 429 sits out seconds, not the minute of a silent one.

## Alternatives considered

- **Hedging a slow server**, as execution requests are: the first sync is large, and a slow line would carry it twice.
- **One limit on the whole answer:** drops a large body on a slow line and fetches it again.
- **A third server or plain-HTTP Nimbus:** no second need yet. The list takes more entries without a code change.

## Consequences

- **This covers the first server failing some requests, not being unreachable.** A refused or missing bootstrap, an error, a
  rate limit and a large body that stops part way are covered, the last because a finality update is small enough to still
  arrive from the first server. An unreachable first server is
  [`ADR-0125`](ADR-0125-while-a-fallback-beacon-server-is-followed-a-block-up-to-15-minutes-old-is-accepted.md)'s.
- The fallback learns the computer's address and when the light client runs, but only when the first server gives no answer.
- On a network that lets a server's headers and first bytes through and then stops, the first start waits 5 s more.
- A checkpoint fetch asks the fallback for the bootstrap of the root it takes when the first server gives none
  ([`ADR-0098`](ADR-0098-a-checkpoint-is-the-first-block-of-a-finalized-epoch-that-the-consensus-server-bootstraps.md)). The
  clock measurement asks the servers it did: a longer list would make its majority harder to reach where some are blocked.

## Reversibility

- **Cost to reverse:** cheap. An empty list is one beacon server again.
- **What would make us revisit:** reports of starts that fail or crawl on slow links, which would move the 5 s; either server
  ceasing to serve the four paths.
