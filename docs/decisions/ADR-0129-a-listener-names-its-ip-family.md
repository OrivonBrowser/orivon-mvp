# ADR-0129: A listener names its IP family, and IPv6 is never added unasked

- **Status:** accepted
- **Date:** 2026-12-23
- **Type:** architecture
- **Decided by:** AI recommendation accepted by default

## Decision
`listen`, `listenSecure` and `udpBind` take `family: 'ipv4' | 'ipv6' | 'both'`, `'ipv4'` when
omitted. Every IPv6 socket is IPv6-only, and `'both'` is two sockets on one port behind one handle.
A bind of an IPv6 address that does not take 127.0.0.1 with it first binds that address on the port
for a moment: a port anyone but the binding site holds there is taken (`EADDRINUSE`), for listeners
and UDP sockets alike. A port one site holds is no other site's, in either version.
A sent datagram may carry `ttl`, and is then sent alone on its socket. `net.localAddresses` answers
this computer's network addresses to a site holding a `.network` bind grant, and none where such a
bind would be refused.

## Context
A Node server with no host listens on `::` and takes IPv4 too, with one port for both
(`listen(0)`); peers and hole punching need IPv6, a short hop limit and the local address.

## Alternatives considered
- **IPv6 on every existing listener, no option.** It opens to IPv6 peers listeners that did not ask
  for them, on an address that is often reachable from the internet where IPv4 behind NAT is not.
- **One dual-stack `::` socket.** It cannot cover loopback (`::1` takes no `127.0.0.1`), and every
  IPv4 peer arrives as `::ffff:a.b.c.d`, which each rule and each app would have to unmap.
- **Two calls by the app.** Nothing promises that the same port is free for the second.
- **`setTTL` on the socket, as Node has it.** The option is read when the packet leaves, so a
  packet queued behind another would take the wrong one.

## Reasoning
The same grants cover the same audience, the app names no bind address, and every address rule
keeps meeting IPv4 peers as IPv4.

A page or a program that asks for `localhost` tries `::1` before 127.0.0.1, and the system lets the
two have different holders: measured on Windows 11, `0.0.0.0`, `::` and `::1` all open beside a
program listening on 127.0.0.1. Without the two rules on ports a site could take another program's
`localhost` traffic, or answer in a frame another site meant for its own listener.

## Consequences
A `'both'` handle holds two system sockets and counts as one. A packet with `ttl` waits for the
sends before it and holds those after it. After one, the socket sends the system's usual limit,
which misses a per-link IPv6 limit a router advertised. A link-local peer can send datagrams to the
app and cannot be answered. An IPv6-only listener cannot serve a page's media or `web.embed`.
On Windows a `ttl` to an IPv6 address is refused: the runtime takes the value, reports success and
sends the usual limit. A site with a `.network` bind grant and `udp.send` to every address can learn
this computer's global IPv6 address and send to a service on this computer through it, as
`tcp.connect` to every address already could.
The check on 127.0.0.1 is made once: a program that starts on that port later can still have its
`localhost` traffic taken, and on macOS and Windows one already holding every interface is not seen.

## Reversibility
- **Cost to reverse:** expensive (contract surface apps are written against)
- **What would make us revisit:** an app that must answer link-local peers, or a Node shim port
  that needs one socket to report mapped addresses.
