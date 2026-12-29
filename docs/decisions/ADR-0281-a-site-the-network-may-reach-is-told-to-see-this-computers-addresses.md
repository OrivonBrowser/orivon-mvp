# ADR-0281: The permission prompt says that a site the network may reach sees this computer's addresses

- **Status:** proposed
- **Date:** 2026-12-23
- **Type:** security
- **Decided by:** AI recommendation accepted by default

## Decision

`orivon.net.localAddresses()` ([ADR-0129](ADR-0129-a-listener-names-its-ip-family.md)) asks for no permission of its own: `tcp.listen.network` and `udp.bind.network` cover it, and the prompt for each says the site can see the addresses of this computer on its networks. It answers nothing while a tab with a tunnel choice shows the site, as behind a route or a system proxy.

## Context

Peers behind home routers offer each other their own network addresses, so that two on one network connect directly. An address set can also tell a computer apart from another across sites, so the person is told.

## Alternatives considered

- **Addresses as a capability of their own.** A second question for a fact that has one use, being reached, which the two network grants already ask for.
- **Addresses on the bound socket (`localAddress`).** A network bind is on every interface, so there is no one address to name.
- **Saying nothing in the prompt.** The site learns more than that a port is open, and a global IPv6 address identifies the computer.

## Reasoning

The rule for a tab is stricter than the route of the origin says: the choice belongs to the tab and the sockets to the origin, so the addresses are kept from the origin while any such tab shows it.

## Consequences

- **What a site learns:** the addresses of this computer that a peer on its networks could use, a global IPv6 one among them.
- At Web3 Score level 4 ([ADR-0037](ADR-0037-a-level-4-site-s-grants-are-shown-without-warnings.md)) a grant is shown without its explanation, and the sentence about addresses with it.
- A grant given before the prompt said so covers the call without a new question.
- A VPN the system runs is not a proxy Orivon can see: its own addresses are left out where the system lets them be told apart, and the others are told behind one.

## Reversibility

- **Cost to reverse:** cheap for the sentence, moderate for the call, which is part of the contract apps are written against.
- **What would make us revisit:** a person finding that a site knew their network without their having understood the prompt.
