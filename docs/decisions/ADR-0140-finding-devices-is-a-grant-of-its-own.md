# ADR-0140: finding devices on the local network is a grant of its own

- **Status:** accepted
- **Date:** 2026-12-23
- **Type:** security
- **Decided by:** owner (a grant of its own for multicast and broadcast); AI recommendation accepted by default (every bound below)

## Decision

`net.udp.discovery` (capability `udp.discovery`, no patterns) lets a UDP socket bound with `scope: 'network'` join
multicast groups, send to them and to broadcast addresses without a `udp.send` pattern, and share a discovery port
(`udpBind`'s `reuseAddress`). The bounds:

1. **Groups:** IPv4 224.0.0.0/24, 224.0.1.0/24, 232.0.0.0/8 and 239.0.0.0/8; IPv6 scopes 1 to 5. A datagram to a group
   a router may forward has a hop limit of at most 4; 224.0.0.0/24, ff01:: and ff02:: take any, since no router forwards
   them and multicast DNS is sent with 255.
2. **Pace:** 50 group and broadcast datagrams a second per app, 100 at once, each at most 9000 bytes.
3. **Shared ports:** 1900, 3702, 5353, 6771 and 21027 only, named outright, and never one a socket of another app
   holds, however it was bound.
4. **Route:** refused while the app is routed through a tunnel or the system has a proxy, checked for every datagram.
5. **Cards:** those `net.localAddresses()` names, so no group is joined or broadcast to on a tunnel or a virtual card.

## Context

mDNS, SSDP and the like need multicast, and their libraries bind ports the system already holds. A `udp.send` pattern
names one destination, and cannot say "everyone here".

## Alternatives considered

- **A `udp.send` pattern naming a group and port.** An app cannot list the broadcast address of a network it has not
  seen, and the prompt would show an address no person can judge.
- **Address reuse on any granted port.** On every system a unicast datagram then goes to one of the sharing sockets, and
  Windows lets a socket share a port whose holder did not ask: a page could take another program's traffic.
- **A shared socket that drops all but group datagrams.** The runtime does not tell a datagram's destination address.
  Binding the socket to the group address instead is not possible on Windows.
- **Per-group or per-port patterns in the manifest.** The person cannot tell one group from another; the fixed ranges and
  ports are the bound.
- **A hop limit of 1 for everything.** Multicast DNS peers expect 255, and SSDP's default is 2 to 4.

## Reasoning

What reaches the five ports is discovery traffic, which the grant already discloses, so sharing them takes nothing a
granted page may not otherwise hear. The pace is far above what discovery programs send: multicast DNS (Avahi, Bonjour)
repeats a query after 1 s and doubling and an answer at most once a second; SSDP searches are sent two or three times
and a device's announcement burst is a few tens of datagrams; BitTorrent local peer discovery and Syncthing announce
every 30 s or slower.

## Consequences

- A page with the grant can answer as a device on the network. Every program on that network can do the same.
- Unicast to a device that was found is not part of this: it needs a pattern naming its private address, which a
  manifest written in advance cannot hold.
- `reuseAddress` is `SO_REUSEADDR` on Linux and Windows and `SO_REUSEPORT` on macOS. A holder that set only
  `SO_REUSEPORT` keeps its port on Linux, and one that did not ask keeps it on Linux and macOS, not on Windows.
- Windows applies the multicast loopback setting on the receiving socket, and names an IPv6 card by index, so a card
  with no link-local address joins no IPv6 group there.
- A group is not joined on a card that appears after the call.
- macOS asks the person as well, once for Orivon as a whole (its Local Network permission, macOS 15 and later). Until they
  allow it, a join succeeds and hears nothing, and a send to a group or to 255.255.255.255 fails with `EHOSTUNREACH`, which
  the app is told as `unreachable`. Measured on macOS 15.8 and 26.7 with nobody to answer: Orivon's runtime, plain Node and
  Python fail alike, and the same program run as root, which that permission does not bind, sends and hears everything. What
  a person who allows it gets is therefore not proven there by a test.

## Reversibility

- **Cost to reverse:** moderate. Widening a bound is cheap; narrowing one breaks an app that counts on it.
- **What would make us revisit:** a discovery protocol an app needs on another port or group, or a real program that
  meets the pace.
