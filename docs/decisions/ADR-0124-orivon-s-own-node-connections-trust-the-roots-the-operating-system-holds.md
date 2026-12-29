# ADR-0124: Orivon's own Node connections trust the roots the operating system holds

- **Status:** *provisional*: the owner's confirmation settles it
- **Date:** 2026-12-22
- **Type:** security
- **Decided by:** AI recommendation accepted by default
- **Amended by:** [ADR-0297](ADR-0297-an-apps-secure-connection-to-the-internet-trusts-the-roots-this-computer-holds.md): an app's `connectSecure` to the internet trusts them too

## Context

Antivirus programs that scan HTTPS, and company or school proxies, answer each connection with a certificate of their own,
signed by a root they put in the operating system's store. Chromium trusts that store, so ordinary sites open, and so do the
light client's requests, which go through `net`. Node verifies against the list compiled into it. On such a computer the
local node's host could not ask DNS-over-HTTPS, took every server the system resolver named for a DNS filter's, and so
gave its node no address: no `.eth` page's files arrived.

## Decision

1. **The verifier host and the local node's host trust Node's list plus the system store's roots**, set as that process's
   default. A page's granted cross-origin fetch, made in main with Node, trusts the same. No certificate check is turned off.
2. **Main's own default is unchanged**, so an app's sockets (`orivon.net`) trust what they did: Node's list, or the `ca` the
   app gives. The connections main itself makes to DNS-over-HTTPS servers and to an integration's declared server trust the
   system's roots too, each for that connection alone.
3. **A node with a list of its own is given the extra roots** in a file in its data directory, written at each start.
4. **The store is read once a process, on a thread of its own**, and only the roots Node's list lacks are added.
5. **When two servers are refused as signed by nobody trusted**, the light client, the checkpoint renewal and the report say
   that a program answers in the servers' place.

## Alternatives considered

- **Electron's `net` for these connections:** the node's host needs Node's sockets, and pinned-address requests cannot be
  made with `net`.
- **Reading the store only after a first refusal:** every connection would need its own retry, to save a read that costs
  tens of milliseconds off the waiting path.
- **`--use-system-ca` for the whole application:** it changes what apps' sockets trust.

## Consequences

- **Whoever can put a root in the computer's store can answer for every server Orivon asks**, among them the beacon servers
  that agree on a checkpoint ([`ADR-0121`](ADR-0121-a-run-time-checkpoint-needs-two-of-three-servers-to-name-it-and-none-to-say-otherwise.md)).
  The light client's requests already trusted such a root. Whoever can install one can also replace Orivon itself.
- The system's list is not Chromium's: on Windows it holds several hundred roots Node's list lacks, which Chromium does not
  all trust.
- The certificate's issuer is not shown: Chromium's `net` hands a refused request no certificate.

## Reversibility

- **Cost to reverse:** cheap. One module and its calls.
- **What would make us revisit:** a platform whose store read takes seconds, or a root in a system store used against users.
