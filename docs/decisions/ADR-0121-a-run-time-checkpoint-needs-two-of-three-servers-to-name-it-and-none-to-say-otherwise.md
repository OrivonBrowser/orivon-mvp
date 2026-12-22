# ADR-0121: A run-time checkpoint needs two operators to name it and no server that answers to say otherwise

- **Status:** accepted; amends [`ADR-0092`](ADR-0092-when-no-checkpoint-is-recent-enough-two-beacon-servers-that-agree-supply-one.md)
- **Date:** 2026-12-22
- **Type:** security
- **Decided by:** AI recommendation accepted by default

## Decision

**A checkpoint fetched at run time is a root that at least two operators name for the same epoch-boundary slot, that no
server which answered contradicts, that the finalized head of at least one beacon server reaches, and that a server the
light client bootstraps from serves a bootstrap for.** Three servers are asked: the beacon servers
`ethereum-beacon-api.publicnode.com` and `lodestar-mainnet.chainsafe.io`, and the checkpoint server
`mainnet-checkpoint-sync.stakely.io`, which answers a block root and nothing else. A server that cannot be reached,
limits how often it is asked, answers with something unreadable or does not know the slot neither helps nor blocks. Two
roots for one slot, or one root at two slots, or an answer that says it is not finalized, refuses the whole attempt.
One server alone is never enough. When the two heads differ because finality moved, the older one's epoch is used, unless
it is more than eight epochs behind the newer, which is a server that has stopped.

Once two operators name a root, the rest are waited for 4 s more, so a contradiction that arrives just after is still
heard and a silent server does not hold the others up. A request has 15 s and an attempt 40 s. A 429 is waited out and
that server asked again inside the attempt. After a failed attempt the next may start after 10 s, then 30 s, 1 min,
5 min and at most every 15 min; a page asked for ends the wait, no more than once in 10 s.

The beacon servers are asked the header at a slot (`/eth/v1/beacon/headers/<slot>`), not its root
(`/eth/v1/beacon/blocks/<slot>/root`): one of them answers the latter once every few seconds per address and 429 to the
rest.

`scripts/data/refresh-eth-checkpoint.mjs`, which chooses a release's checkpoint, keeps asking every server to answer and
agree: a release is cut by a person who can run it again.

## Context

A release's checkpoint ages out 14 days after it ships, so nearly every fresh install fetches one at run time, and until
it has one no `.eth` name opens. Under `ADR-0092` the fetch needed both beacon servers: one blocked on a network, or one
rate limiting a shared address, left the install without `.eth` names, and two honest servers that named different heads
while finality moved did the same. `ADR-0092` names a third operator with a two-of-three rule as the first thing that
would make it stronger.

## Alternatives considered

- **All three must answer and agree.** Stronger against the servers and worse for the person: any one of three outages or
  blocks ends the fetch, which is the failure being fixed.
- **Return as soon as two agree.** A third server's contradiction would then never be heard. The short wait costs a few
  seconds only when a server is silent.
- **Wait for every server's whole time limit.** A silent server would delay every fetch by that limit, twice.

## Reasoning

What the servers can do changes as follows. Before, both named beacon servers had to be controlled by one party to choose
the checkpoint. Now any two of the three suffice, **provided the third says nothing**: it cannot be reached, or whoever
controls the network path keeps it from answering within the wait. A third server that answers and differs still refuses
the fetch, so a single lying server can deny the renewal and cannot choose the checkpoint. A party that controls two
servers and the network path to the third has a wider choice of pairs than before, three instead of one; a party that
controls the network path to all of them, and nothing else, can still only deny. This is accepted because the operators
are independent, two agreeing is the guarantee each release has had, and requiring all of them leaves people whose
network blocks one server with no `.eth` names at all. The date rules, the age limit and the bootstrap requirement are
unchanged.

The checkpoint server is a party the light client already asks (it is one of the default execution servers' operators).
It learns that an install at an address has no recent checkpoint, at a `.eth` open, and no name.

## Consequences

- A fetch succeeds with any one of the three silent. With two silent it fails.
- A third operator is contacted by an install with no recent checkpoint; listed in
  `docs/privacy/outbound-requests.md`, the privacy notices and Settings.
- With the light client's own beacon server blocked, a fetched checkpoint still needs a server that serves its bootstrap.
- A person's own beacon server counts as an operator: it and one of Orivon's agreeing, with nothing against, is enough.

## Reversibility

- **Cost to reverse:** cheap: one rule in `src/main/verifier/checkpoint-fetch.ts` and its twin in the release script.
- **What would make us revisit:** a checkpoint signed by a key held for the purpose; a fourth operator, which would allow
  three of four; or one of the three turning out to share its operator or its data with another.
