# `src/broker/capabilities/`: why it is built as it is

The map, and the notes on the other entry points, are in [`README.md`](README.md).

## `net-udp.ts` and `udp-send-decisions.ts`: what a send remembers, and the order it keeps

Every datagram is judged against the grant that stands when it goes. What is remembered is the answer for one address
LITERAL and port under one `Grant` object, which a revoke or a new grant replaces, so nothing has to be cleared for the next
datagram to be judged anew. A name is never remembered: it is resolved and judged each time (T12). Whether a route is in
force and whether a proxy applies are read for every datagram too; the proxy probe answers at once from what it holds
(`ProxyProbe.known`), and past its 5 seconds is asked again (T20). Whether the port is held (`loopbackGate`, `ownLoopbackPort`)
is asked in `leave`, the one place a datagram leaves the bound socket from, remembered or not. An integration behind the
system's proxy holds no such socket, and nothing is remembered for it.

Datagrams for one destination leave the bound socket in the order they were written. Each is decided at once, and handed
over when the one before it for that destination was, after a last look at whether its grant stands, whether there is a route
and, where a name was resolved or it had to wait, whether a proxy applies by now. One for another destination does not wait:
a name that is slow to resolve holds up nobody else. A datagram that goes through a route
is handed to the route as it is decided, and the route keeps what order it keeps.
