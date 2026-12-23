# ADR-TBD: A datagram names its own TTL, and a site reachable on the network is told where

- **Status:** proposed
- **Date:** 2026-12-23
- **Type:** architecture / security
- **Decided by:** AI recommendation accepted by default

## Decision

`Datagram.ttl` (1 to 255) sets the IP time to live of one outbound datagram, and no other datagram of the socket leaves with it. `orivon.net.localAddresses()` answers this computer's IPv4 addresses, loopback left out, to an origin that holds `udp.bind.network`, and `denied` to one without it, behind a tunnel or a system proxy, or while a tab with a tunnel choice shows it. The permission prompt for that grant says the site can see them.

## Context

Peers behind home routers reach each other by hole punching. Each first sends a datagram with a TTL low enough to open its own router's mapping and die before the other side's. Through a common router, two peers did not connect in 40 s when the TTL was ignored, and connected in 0.4 to 0.6 s when it was honoured. The same peers offer each other their own network addresses, so that two on one network connect directly.

## Alternatives considered

- **A `setTTL` on the socket, as Node has.** A socket's sends are handed to the system later than the call, so a program could not know which datagrams the change applied to. A member of the datagram says it, and needs no second message between page and broker.
- **A socket of its own for each TTL.** The mapping in the router belongs to the port the datagram left from, so it must be the socket the peer will answer.
- **Addresses as a capability of their own.** A second question for a fact that has one use, being reached, which `udp.bind.network` already asks for.
- **Addresses on the bound socket (`localAddress`).** A network bind is on every interface, so there is no one address to name.
- **IPv6 addresses too.** `udpBind` and `listen` bind IPv4 alone, so a site could do nothing with them but read them, and a global IPv6 address is the computer's public one, the same on every site. Adding them later breaks no app.

## Reasoning

The broker sets the socket's TTL, hands the datagram to the system and lets no datagram of another value be handed over until that one has left. Order is kept. A stream of one TTL costs what plain sends cost; values in turn cost one socket option per datagram, about 2 microseconds each on a Linux desktop.

## Consequences

- **What a site learns:** every IPv4 address of this computer, a VPN's and a virtual machine's bridge among them. That maps the local network's range, and an uncommon set of addresses tells the computer apart from another across sites. Where an interface holds a public address, that is told too.
- At Web3 Score level 4 ([ADR-0037](ADR-0037-a-level-4-site-s-grants-are-shown-without-warnings.md)) a grant is shown without its explanation, and the sentence about addresses with it.
- A grant given before the prompt said so covers the call without a new question.
- A VPN the system runs is not a proxy Orivon can see, so the addresses are told behind one.
- Low TTLs let a site probe how many routers away a host it may send to is.

## Reversibility

- **Cost to reverse:** moderate. Both members are part of the contract apps are written against.
- **What would make us revisit:** `udpBind` binding IPv6 (the addresses follow), or a person finding that a site knew their network without their having understood the prompt.
