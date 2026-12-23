# `src/broker/capabilities/`: why the code has its shape

Read it only when changing one of these decisions; [`README.md`](README.md) is the map.

## `web.ts`: why a timed-out `evaluate` makes `closed` reject

[`ADR-0019`](../../../docs/decisions/ADR-0019-an-app-may-run-code-at-an-origin-the-user-named.md)
names two `closed` outcomes: reject `'revoked'`, resolve on an idle close. A timed-out
`evaluate` is the broker killing a script that overran its budget, so `closed` rejects
`'timeout'`, the code `evaluate` itself rejects with. Resolving would file the one signal that a
script needs to be faster under routine recycling. A caller's shorter `timeoutMs` closes the
context the same way.

## `net-udp.ts` and `udp-send-decisions.ts`: what a send remembers, and the order it keeps

Every datagram is judged against the grant that stands when it goes. What is remembered is the answer for one address
LITERAL and port under one `Grant` object, which a revoke or a new grant replaces, so nothing has to be cleared for the next
datagram to be judged anew. A datagram's own `ttl` is no part of that answer: the relay and the adapter check it on every
one. A name is never remembered: it is resolved and judged each time (T12). Whether a route is in
force and whether a proxy applies are read for every datagram too; the proxy probe answers at once from what it holds
(`ProxyProbe.known`), and past its 5 seconds is asked again (T20). Whether the port is held (`loopbackGate`, `ownLoopbackPort`)
is asked in `leave`, the one place a datagram leaves the bound socket from, remembered or not. An integration behind the
system's proxy holds no such socket, and nothing is remembered for it.

Datagrams for one destination leave the bound socket in the order they were written. Each is decided at once, and handed
over when the one before it for that destination was, after a last look at whether its grant stands, whether there is a route
and, where a name was resolved or it had to wait, whether a proxy applies by now. One for another destination does not wait:
a name that is slow to resolve holds up nobody else. A datagram that goes through a route
is handed to the route as it is decided, and the route keeps what order it keeps.
