# `src/broker/capabilities/`: the `orivon.*` entry points

**What lives here.** The entry points `createBroker` ([`../index.ts`](../index.ts)) returns, one
file per capability (`net`, `fs`, `user-selected`, `id`, `secrets`, `web`, `embed` for
`web.embed`'s broker half, `ADR-0039`, and `trust`, which is only `trust.score`'s grant check, `ADR-0058`), plus the helpers they share.
[`listener-registry.ts`](listener-registry.ts) is one of them: which ports each origin holds a
listener on, written by `net-listen.ts`'s `listen` and `listenSecure` and read by `embed.ts`, because `web.embed`'s local
pattern (`ADR-0047`) loads only while the embedding app holds its port. `createBroker` builds it
once and hands the same object to both; it also lists each TLS listener with a reader of its facts, which
`Broker.app.tlsListenersSync` returns for `orivon://report`.
[`declined-consent.ts`](declined-consent.ts) is not an `orivon.*` capability: it is the advisory
decline-tracking surface (A145) `createBroker` returns directly, split out here for the same
"no state of its own, only `GrantLedger` and `canonical` taken as constructed dependencies" shape
as `id.ts`.

`folder-gate.ts` keeps a picked folder's renames apart from its other calls, and `quota-bytes.ts` counts
what a path holds. `folder-watch.ts` is what `DirectoryHandle.watch` holds between two readings, its limits and its end; `user-selected.ts` confines the folder and ties each watch to the folder's handle.

**Breaking an app.** What a working app relies on is a row of
[`test/app-behaviours/catalogue.md`](../../../test/app-behaviours/catalogue.md), proven by an end-to-end spec, so a
change here that breaks one fails a test that names it. A new or changed capability needs its rows and specs
([README](../../../test/app-behaviours/README.md)); CI fails a capability kind that has no line in the catalogue's coverage table.

**What it depends on.** [`../broker-contracts.ts`](../broker-contracts.ts),
[`../errors.ts`](../errors.ts), [`../io-errors.ts`](../io-errors.ts), [`../grants/`](../grants/),
[`../handles/`](../handles/), [`../policy/`](../policy/) and [`../route/`](../route/): a routed app's
`net` calls (`CreateBrokerOptions.routeFor`) go through its route instead of the injected dial,
resolve and T20 check.

**What it must never import.** `orivon-shim`, [`../../loader/`](../../loader/), or
any renderer code -- see the parent README's "What it must never import".

**Tied to Electron?** No. `web.ts` reaches Electron only through the injected `webContextHost`.

**Owner stream.** `broker`.

## Design notes

**Each file is split from `../index.ts`, not a new owner of state.** It takes `HandleTable`,
`GrantLedger` and `canonical` from `createBroker` as constructed dependencies and builds none of
its own, so `createBroker`'s fixed dependency shape and its stub tests do not change when a
capability moves here
([`ADR-0035`](../../../docs/decisions/ADR-0035-src-source-directories-are-organised-by-job.md)).

### `net-connect-secure.ts`: an option that unbinds the name adds the address check

The grant is matched against the name the app asked for, because default certificate
verification binds that name to whoever answers. `rejectUnauthorized: false`, the app's own `ca`
and a `servername` other than the host each remove that binding: each is honoured, and adds
`checkConnect`'s resolve-once address check, dialling only the checked literal with SNI and
verification still on the name. An option therefore only narrows what a grant reaches.

A `pfx` bundle may carry certificates besides the app's own, and the runtime trusts them. A call
with one is dialled like any other where the address passes the check; where it does not, the
server's chain must end in one of the runtime's own roots (`../adapters/tls-anchor.ts`). The
threat and the cost (a self-signed LAN node needs a grant naming its address): T12 in
[`security-model.md`](../../../docs/architecture/security-model.md) and
[`A248`](../../../docs/open-questions.md).

### `net-listen.ts` and `net-udp.ts`: the scope picks the grant and the interface

`listen`, `listenSecure` (one `openListener` serves both: they differ in which adapter opens the listener and in what a connection carries, its handshake) and `udpBind` take an optional `scope` (`ADR-0034`); omitted is `'local'`. A `'local'`
call is authorised by a live `.local` grant, or by a live `.network` grant, since `network`
covers `local`, and binds loopback only. A `'network'` call needs the `.network` grant and
binds every interface, and a `.local` grant never reaches it. When both grants are live and the
scope is `'local'`, `net-bind-grant.ts` takes the first whose ports cover the port, `.local`
first: the handle is tied to that grant, so revoking it closes the socket, and `port: 0` lands
inside that grant's ranges alone, never the union, less the ports another origin holds in either
IP version (`held-ports.ts`: the system would let `::1` and `127.0.0.1` have two holders). The interface is chosen by the adapter from
`scope` and `family` (`../policy/bind-scope.ts`), and only `'network'` widens; the app names no
address. The listener registry records both scopes, because `web.embed`'s local pattern is served
from a loopback listener, but not an IPv6-only listener: what loads from it loads from
`127.0.0.1`, which such a listener does not hold.

`net-local-addresses.ts` answers `localAddresses` for an origin holding a `.network` bind grant,
and with nothing where such a bind would be refused (a route, a system proxy). A connection `connect` or `connectSecure`
made reports that address as its `localAddress` to the same sites only, and empty to any other (loopback is told to all).

`net-udp-discovery.ts` is what `udp.discovery` adds to a UDP socket: group memberships, the sends that need no
`udp.send` pattern, their pace per origin, and which origin holds which port, so a shared one is never another's.

[`chosen-endpoint.ts`](chosen-endpoint.ts) holds what a named address or outgoing port may be: the
addresses a bind's scope covers, `localPort`'s range, and the refusal of a port Orivon or another
origin holds. A listener registers for `web.embed` and media only when it holds `127.0.0.1`.

A connection the listener accepts while the origin is at its socket allowance is destroyed, and the
same pending read waits for the next one, so a full allowance never stops the listener from
accepting once a slot frees.

### `net.ts`: the accept-queue bound is not the specification's backpressure

`listen`'s (`net-listen.ts`) `LISTEN_ACCEPT_QUEUE_LIMIT` (`../adapters/accept-queue.ts`) resets new connections
once too many sit unclaimed, which bounds main-process memory (T11b). It is not the OS-backlog
pressure `handle-contracts.md` item 7 describes, which Node cannot provide, and its number is
provisional ([`A106`](../../../docs/open-questions.md)).

### `fs.ts`'s `open` (A184)

Confinement runs once, at open; `read`, `write` and the streams address the open descriptor and
re-check only handle ownership (T11c), as `net.connect` does. A chunk that exceeds the quota
**errors** the `writable()` stream instead of being dropped as a denied `udp.send` datagram is,
because a dropped file byte is corruption; positional `write()` and `writable()` share one
counter. A page's `readable()`/`writable()` are not these streams: no port carries a file's bytes,
so the page builds both from positional `read` and `write`
(`../../preload/surface/main-world-files.ts`). The premature-close escapes `writable()` guards
against: `../adapters/node-fs-adapter.ts`.

### `fs.ts`: the quota counts what the files occupy

`fs.quotaBytes` is checked against the bytes the origin's files occupy, not every byte ever
written: a database that rewrites its file on each load (nedb, as FreeTube uses it) would
exhaust any count of writes within a session. The first call that can change usage in a session adds `BrokerFs.diskUsage(root)` to
the count (`ensureMeasured`), so nothing is persisted and nothing drifts across a restart.
`writeFile`, a handle's `write` and `writable()` charge only growth (a handle opened to append
grows by every byte); `rm`, `rename`, `truncate` and a truncating `open` give bytes back.

A folder that cannot be measured (a path longer than the system takes) holds an unknown amount:
under a declared quota nothing grows until a measurement succeeds, while reads, `rm` and `rename`,
which can mend the tree, go on.

- **Turns** (`fs-books.ts`). What reads a size and gives back a difference (`writeFile`, `rm`,
  `rename`, `truncate`, a truncating open) runs alone for its origin; a handle's writes, which charge
  before they add, run together. A blocking call cannot wait, so it gives nothing back while one that
  runs alone is under way: that over-counts until the next start.
- **A removed or replaced file still open** through a handle keeps its bytes counted until the last
  handle on it closes. Windows does not report such a file, so there they are given back at once.
- Files picked with `fs.userSelected` charge the same count but are outside the measurement, so
  what is given back for them never exceeds what was charged for them (`quota-bytes.ts`).

### `web.ts`: why a timed-out `evaluate` makes `closed` reject

[`ADR-0019`](../../../docs/decisions/ADR-0019-an-app-may-run-code-at-an-origin-the-user-named.md)
names two `closed` outcomes: reject `'revoked'`, resolve on an idle close. A timed-out
`evaluate` is the broker killing a script that overran its budget, so `closed` rejects
`'timeout'`, the code `evaluate` itself rejects with. Resolving would file the one signal that a
script needs to be faster under routine recycling. A caller's shorter `timeoutMs` closes the
context the same way.
