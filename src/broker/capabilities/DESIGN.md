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

## `fs.ts`, `fs-books.ts` and `quota-bytes.ts`: what the storage count does while calls overlap

- **Turns** (`fs-books.ts`). What reads a size and gives back a difference (`writeFile`, `rm`,
  `rename`, `truncate`, a truncating open) runs alone for its origin; a handle's writes, which charge
  before they add, run together. A blocking call cannot wait, so it gives nothing back while one that
  runs alone is under way: that over-counts until the next start.
- **A removed or replaced file still open** through a handle keeps its bytes counted until the last
  handle on it closes. Windows does not report such a file, so there they are given back at once.
- Files picked with `fs.userSelected` charge the same count but are outside the measurement, so
  what is given back for them never exceeds what was charged for them (`quota-bytes.ts`).

## `fs.ts`'s `open` (A184)

Confinement runs once, at open; `read`, `write` and the streams address the open descriptor and
re-check only handle ownership (T11c), as `net.connect` does. A chunk that exceeds the quota
**errors** the `writable()` stream instead of being dropped as a denied `udp.send` datagram is,
because a dropped file byte is corruption; positional `write()` and `writable()` share one
counter. A page's `readable()`/`writable()` are not these streams: no port carries a file's bytes,
so the page builds both from positional `read` and `write`
(`../../preload/surface/main-world-files.ts`). The premature-close escapes `writable()` guards
against: `../adapters/node-fs-adapter.ts`.

## `package-ports.ts`: the port a package declares for itself and dials

A package's node listens on one loopback port its declaration names, and the package's reader dials that number. Any program of the computer can hold it first (a second Orivon does), and a reader that dials the number reads through whatever answers. So for an integration's `tcp.listen.local` pattern that names one port, which a declaration of its package also names in a loopback `tcp.connect` pattern:

- a plain loopback listen answered `EADDRINUSE` by the system takes a free port picked at random (never one the browser, a declaration or a listener holds). The page is told the port it asked for, on the listener and on each connection. A port this browser holds, a principal's listener or one of its own, is not moved around.
- the package's own dials to the number go to that listener, over `127.0.0.1` alone (another program may hold the same number on `::1`, which a dial of `localhost` tries first), and are answered as a closed port while no principal of the package listens there.
- the moved listener is held against every other caller's dial, as the declared port is. The registry holds the real port, so the gate that keeps pages off integration listeners covers it.

A range is never moved: it says which ports, not which one a reader dials. A port no declaration of the package dials is never moved either: whoever connects to it knows it by its number, as a sign-in's redirect does, so the page is told the port is in use. The move is held in memory for as long as the listener lives.
