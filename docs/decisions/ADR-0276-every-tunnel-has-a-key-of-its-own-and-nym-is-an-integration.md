# ADR-0276: every tunnel has a key of its own, and Nym is an integration that ships with Orivon

- **Status:** accepted. *Provisional:* what a site does when its tunnel is gone (it stops) is the recommended answer, not yet confirmed.
- **Date:** 2026-12-22
- **Type:** architecture / security
- **Decided by:** owner (every built-in service runs as an integration); AI recommendation accepted by default for the keys, the datagram opener and the rest below

## Decision

Orivon's core holds no tunnel of its own. A tunnel is the person's SOCKS5 address or an integration of type `tunnel`, and Nym is one of those: a
package that ships with Orivon, the default tunnel of a new profile, which the person can switch off or remove. Every tunnel that is on can be picked, and
each has a key of its own, with its own loopback server, front, session profile, verifier port and stamps. An integration may register a datagram opener
beside its stream opener when its declaration names `udp`. A site, app or window whose tunnel cannot run is refused in words that name the tunnel: it never
connects directly and never by another tunnel.

## Context

[`ADR-0083`](ADR-0083-nym-is-the-built-in-tunnel-and-runs-in-a-utility-process-of-its-own.md) built Nym into the browser, with a process and a server
of its own, and [`ADR-0159`](ADR-0159-integration-hosting-and-reach-classes.md) let one installed tunnel run at a time beside it. A built-in row may hold nothing an
installed integration of its type lacks, so what Nym had and an installed tunnel lacked (datagrams, a long enough open, several tunnels at once) is given to every tunnel.

## Alternatives considered

- **Keep Nym in core and allow one installed tunnel.** Rejected: it keeps a service in the core that no third party can match.
- **Move what picked a missing tunnel to the default one.** Rejected: its traffic would leave by a party the person did not choose.
- **Order the tunnels and take the first as the default.** Rejected: the order is not readable before the registry is up, and during the first start the first row could be the person's own proxy, a route nobody chose for the whole browser.

## Reasoning

The loopback server, the per-identity token, the fronts and the fail-closed rules already served installed tunnels; only the closed list of tunnel kinds stood in the way. A key is a plain word, so what a profile
already stores keeps meaning what it meant and no website's storage moves.

## Consequences

- Nym's client runs in Workers of its package's hidden page, one per identity, and reaches the network through the page's granted sockets; it has no process, server or file access of its own.
- Nym's update comes from its own site as any integration's does, and cuts the connections it carries once.
- Without a tunnel that is on, a default of that tunnel connects nothing until the person picks another or adds it back.
- Several tunnels mean several profiles: a clear of data reaches the profiles of every tunnel there is or has been.

## Reversibility

- **Cost to reverse:** expensive (stored keys, profiles and the package's storage).
- **What would make us revisit:** the module not running in a hosted page on a supported system, or a tunnel that cannot work within the per-server limits.
