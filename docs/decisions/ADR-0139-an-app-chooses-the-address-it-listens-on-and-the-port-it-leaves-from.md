# ADR-0139: an app chooses the address it listens on and the port it leaves from

- **Status:** accepted
- **Date:** 2026-12-23
- **Type:** architecture
- **Decided by:** owner (a chosen address, a chosen port, a cut at once); AI recommendation accepted by default (their limits)

## Decision
`listen`, `listenSecure` and `udpBind` take `address`, one literal address the bind's scope already
covers. `connect` and `connectSecure` take `localPort`, 1024 to 65535. Neither needs a new grant. A
port Orivon or another origin holds is refused, and `localPort` is `denied` through a proxy or
tunnel. `TcpSocket.reset()` cuts a connection without waiting for the write under way.

## Context
Servers that serve one network, peer-to-peer programs that connect to each other through routers,
and programs that drop a peer which stopped reading could not be ported.

## Alternatives considered
- **A grant of its own for a chosen address or port.** Both only narrow what an existing grant
  allows, so a second question would tell a person nothing.
- **A listener and outgoing connections sharing one port**, as TCP hole punching with simultaneous
  listen needs. Linux refuses to connect from a listened port unless both sockets set
  `SO_REUSEPORT`, which Node sets on a listener but offers no way to set on an outgoing socket;
  Windows refuses it too. It would take a native module, which this repository does not carry.
- **A host name as `address`.** The browser would have to pick among several answers, and no
  server program needs it.

## Reasoning
What is offered is what Node's public calls can do on every system, with the same refusals.

## Consequences
TCP hole punching that needs one port to listen and connect at once does not work. What a second
use of a port does differs between systems. A network address that goes away leaves its listener
bound to nothing until the app closes it.

Windows and macOS let a bind of one address sit beside a server on every interface and take its
connections there, so a chosen network address is first tried on every interface for a moment. A
bind for this computer only is not: the trial would be reachable from the network, which the app was
not allowed. A TCP listener for this computer only connects to the port on each loopback address
instead, and takes a port that answers as held. On Windows a site can still take `127.0.0.2`, or a
UDP port on `127.0.0.1`, that another program serves on every interface, for clients that dial
there. Accepted for `127.0.0.2`: few do. The UDP case is provisional: a connection cannot ask about
a UDP port, and a way to bind it exclusively would settle it.

A site that may connect can hold a port by leaving from it, and another site's `listen` on that very
port is then refused, as it is for a port any program holds. A listener that lets Orivon choose gets
one of the ports that are free. Accepted.

Behind the person's proxy a network listener is refused before its address is looked at, so the
refusal does not say which addresses this computer has.

## Reversibility
- **Cost to reverse:** expensive: apps will pass these options.
- **What would make us revisit:** a public Node call that sets `SO_REUSEPORT` on an outgoing socket.
