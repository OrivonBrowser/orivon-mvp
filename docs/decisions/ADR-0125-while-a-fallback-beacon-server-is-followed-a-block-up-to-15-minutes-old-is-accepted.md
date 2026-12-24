# ADR-0125: While a fallback beacon server is followed, a block up to 15 minutes old is accepted

- **Status:** accepted. Amends [`ADR-0122`](ADR-0122-the-light-client-asks-a-second-beacon-server-when-the-first-gives-no-answer.md) and [`ADR-0031`](ADR-0031-helios-is-the-light-client.md)
- **Date:** 2026-12-22
- **Type:** architecture, security
- **Decided by:** Owner (2026-12-24)

## Context

Helios takes the chain's newest block from `finality_update` alone and refuses one more than 60 s old. The only public
server with a recent finality update is `ethereum-beacon-api.publicnode.com`. The fallback renews its own only when
finality advances, every 6.4 minutes, so with the first server blocked or down the newest block on offer is minutes old
and no `.eth` name loads. No other keyless server stands in, and a finality update cannot be put together from the
fallback's other answers: its finality branch is a proof against the block it attests.

## Decision

1. **While the answer handed to Helios is a fallback's finality update, Helios's clock is held at the moment that update was
   signed**, or at the one before it until the new block has arrived. Helios's `Date.now` is already wrapped for a computer
   whose clock is off; its timers run on the monotonic clock, so a held wall clock stalls none. Any answer of the first
   server ends the hold. The clock is one for the host process: while a light client of another
   route follows the chain by Helios's own rule, the hold does not apply, and the held one fails as it would without it.
2. **The block may be at most 15 minutes old**, counted by the servers' time (this computer's clock and the lead they
   gave; before the first hold they are asked, and with no agreeing answer nothing is held) from the slot of the block the
   newest update attests. The limit is checked on every read of the held clock, so no server's behaviour extends it, and
   the hold also ends 90 s after the last such answer.
3. **Only Helios sees the held time.** IPNS records, the IPFS node, the checkpoint's age and what Settings says of this
   computer's clock do not.
4. **A person who names their own beacon server keeps the 60 s rule**: they have no fallbacks.
5. **A lead main has measured for the checkpoint starts in the host**, so a clock set wrong does not cost the first
   poll; the host's own measurements replace it.
6. **A fallback's update older than 48 s is used only while the first server gives none**: its connection is refused, its
   name is not found, it fails a second try after an error or a rate limit, or it has been silent for its full time (5 s
   on a direct connection) in a request of its own. That request is made again every 30 s and lasts 15 s, so a server that
   is only slow is heard within three polls and followed from then on. A silent one costs a start those 5 s once, most of
   them beside the rest of the sync.
7. **Settings, a `.eth` error page and the bug report say how old the block is.**

## Alternatives considered

- **A constant offset to Helios's clock:** a newer update is then signed "in the future", and the older one still ages out.
- **A longer limit:** 15 minutes covers one missed finality (12.8 minutes) and no more.
- **A relay Orivon runs:** one more host to block, and one Orivon would have to keep up.

## Consequences

- **An answer can be out of date by as much as the limit.** A name whose content changed minutes ago may show the content
  before. Somebody who controls the fallback and silences the first server can hold back what Helios sees by at most
  15 minutes (and by a further minute at most, the margin Helios itself allows). They cannot forge a block or a name's
  record: the sync committee signs every header and each answer is proven against it.
- A computer whose clock is behind with no agreeing servers to say so is not held, and fails as before.
- **If finality stops for more than 15 minutes, `.eth` names stop loading for those who rely on the fallback**, with a
  sentence saying the newest block the servers give is too old. The first server is unaffected.
- Execution servers must prove an account 75 blocks back; the four default ones do.

## Reversibility

- **Cost to reverse:** cheap. Without the hold, a fallback alone loads no name.
- **What would make us revisit:** a second public server with a recent finality update, or a Helios that takes the newest
  block from `optimistic_update`.
