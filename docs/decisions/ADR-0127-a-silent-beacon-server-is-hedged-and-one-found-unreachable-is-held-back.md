# ADR-0127: A silent beacon server is hedged, and one found unreachable is held back

- **Status:** accepted. Amends point 3 of [`ADR-0122`](ADR-0122-the-light-client-asks-a-second-beacon-server-when-the-first-gives-no-answer.md)
- **Date:** 2026-12-23
- **Type:** architecture
- **Decided by:** AI recommendation accepted by default

## Decision

1. **A beacon server that has sent nothing for 2 s is asked alongside the next**, for the light client's requests and for the
   bootstrap a checkpoint must have. None is hedged once it has begun to answer. One hedge at a time goes to a server, none to
   one that says it is asked too often, and once a server begins a good answer the others still silent are dropped (for a
   finality update, once it is read and recent).
2. **Of servers all set aside, the one that failed most softly is asked first**: one asked too often, then the one silent
   fewer times in a row. A server silent last time is given 2 s where another has only asked to be waited for.
3. **A first server that gave nothing while another answered is remembered for an hour**, by its address and the time. A
   light client started in that hour asks it after the others and by itself beside the sync. The memory orders
   requests only: a checkpoint renewal waits for a remembered server's answer about a slot as long as for any other, so
   the contradiction `ADR-0121` waits for is still heard.

4. **A reading of the servers' time ends 2 s after most servers answered**, whatever the rest do.

## Context

With the first server unreachable, each request paid that server's whole time limit before the next was asked, and two late
servers were both set aside and asked in the same order again. A `.eth` page took one to two minutes, and every start of the
browser paid it again.

## Alternatives considered

- **A shorter time limit instead of a hedge:** gives up on a server that is slow and would have answered.
- **A hedge whatever has arrived:** a slow line would carry the first sync twice.
- **Remembering nothing:** every start pays for finding the same server unreachable.

## Consequences

- The second server hears of the computer a little more often: whenever the first is silent for 2 s.
- On a line where no answer begins within 2 s, the bootstrap may be asked of both, and only one body is read once either
  begins.
- A new file in the profile holds one server's address and a time. It names no person and no page.

## Reversibility

- **Cost to reverse:** cheap. A hedge delay that never ends and no kept file restore the order of ADR-0122.
- **What would make us revisit:** reports of hedges on healthy networks, or a beacon server that counts them against its limit.
