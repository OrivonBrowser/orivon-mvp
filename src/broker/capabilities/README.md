# `src/broker/capabilities/`: the `orivon.*` entry points

**What lives here.** The entry points `createBroker` ([`../index.ts`](../index.ts)) returns, one
file per capability (`net`, `fs`, `user-selected`, `id`, `secrets`, `web`, `embed` for
`web.embed`'s broker half, `ADR-0039`, `trust`, which is only `trust.score`'s grant check, `ADR-0058`, and `fetch`, which is
`orivon.fetch`'s grant check, the count of reads one origin has open and the handle that ends an open body when its grant is
withdrawn), plus the helpers they share.
[`use.ts`](use.ts) is `orivon.use`'s broker half: the plan, the grants and the call checks of standard codes, over
`CodeGrantLedger` and the standards registry's read view ([`../use-contracts.ts`](../use-contracts.ts)). It offers the `read` group of `WEB_FETCH_0_1` to a site or an integration and holds it back from every other holder (`SITE_OR_INTEGRATION_GROUPS`): an extension's plan reads the code as unknown and its answer grants nothing, because the page reader names, keeps and routes only those two. The broker keys an ordinary website by its origin as it does a Web3site and does not tell them apart; the question the person is asked does (`../../main/consent/website-warning.ts`). It serves no group of a standard the person switched off (`CreateBrokerOptions.standardSwitch`, read at the one place groups are chosen: [`../README.md`](../README.md) design notes).
[`listener-registry.ts`](listener-registry.ts) is one of them: which ports each origin holds a
listener on, written by `net-listen.ts`'s `listen` and `listenSecure` and read by `embed.ts`, because `web.embed`'s local
pattern (`ADR-0047`) loads only while the embedding app holds its port. `createBroker` builds it
once and hands the same object to both; it also lists each TLS listener with a reader of its facts, which
`Broker.app.tlsListenersSync` returns for `orivon://report`. It is also the broker's record of which ports are taken for a bind: `net-bind-grant.ts`'s `takenPorts` reads it, so a port is
taken for a principal while a listener of another principal (not one of its package) runs there, as it is while a loopback listener of Orivon's holds it; a port an integration's declaration lists
and nothing has opened is not taken. A dial of an integration to a port its declaration lists is held while a listener of another principal holds it (`Broker.app.listenedByOthersSync`). A second
registry of the same shape records the UDP sockets `net-udp.ts` opens, apart from the TCP listeners, and does the same for `udpBind` and for a datagram (`Broker.app.boundByOthersSync`): the system keeps a TCP port and a UDP port of one number apart, and so does the broker. Each listener is recorded with the way to end it, so a port that a loopback listener of Orivon's comes to hold
(`CreateBrokerOptions.heldPortsChanged`) ends the listeners other principals already had there; a declaration an integration adds ends none.
[`declined-consent.ts`](declined-consent.ts) is not an `orivon.*` capability: it is the advisory
decline-tracking surface (A145) `createBroker` returns directly, split out here for the same
"no state of its own, only `GrantLedger` and `canonical` taken as constructed dependencies" shape
as `id.ts`.

**Breaking an app.** What a working app relies on is a row of
[`test/app-behaviours/catalogue.md`](../../../test/app-behaviours/catalogue.md), proven by an end-to-end spec, so a
change here that breaks one fails a test that names it. A new or changed capability needs its rows and specs
([README](../../../test/app-behaviours/README.md)); CI fails a capability kind that has no line in the catalogue's coverage table.

**What it depends on.** [`../broker-contracts.ts`](../broker-contracts.ts),
[`../errors.ts`](../errors.ts), [`../io-errors.ts`](../io-errors.ts), [`../grants/`](../grants/),
[`../handles/`](../handles/), [`../policy/`](../policy/), `use.ts` the registry's read view by type, and `topLevel` by value, from [`../../standards/`](../../standards/), and [`../route/`](../route/): a routed app's
`net` calls (`CreateBrokerOptions.routeFor`) go through its route instead of the injected dial,
resolve and T20 check.

**What it must never import.** `@orivon/shim`, [`../../loader/`](../../loader/), or
any renderer code -- see the parent README's "What it must never import".

**Tied to Electron?** No. `web.ts` reaches Electron only through the injected `webContextHost`.

**Owner stream.** `broker`.

## Design notes

**Each file is split from `../index.ts`, not a new owner of state.** It takes `HandleTable`,
`GrantLedger` and `canonical` from `createBroker` as constructed dependencies and builds none of
its own, so `createBroker`'s fixed dependency shape and its stub tests do not change when a
capability moves here
([`ADR-0035`](../../../docs/decisions/ADR-0035-src-source-directories-are-organised-by-job.md)).

### `net.ts`: `netOn` gives a host instance its own route, loopback rule and answer check
`createBroker` builds `net` once for every principal, and `netOn({ routeFor, loopbackGate })` builds another over the same grants, handles, allowance and listeners for a host
instance: its connections leave by `routeFor`'s route, never by a test's stand-in server (`testServer`), and `loopbackGate(port)` refusing a loopback port makes `connect`,
`connectSecure` and a UDP send to it answer as one to a closed port does, in code, words, the system's word and time: a connection is dialled at the port the broker keeps closed
(`CreateBrokerOptions.closedPort`) in the held port's place, on the addresses that reach this computer, and for a datagram an empty one is sent from the same socket to that port and the system's answer returned (the payload is dropped). The gate answers for a port another route's host listens on, and the same answer is given for a
port Orivon or an installed integration holds (`ownLoopbackPort`): a declaration holds a port against a dial, and a bind reads `ownLoopbackPort`'s `forBind` instead, which holds the listeners Orivon runs and
the port kept closed alone.

### `net-connect-secure.ts`: an option that unbinds the name adds the address check

The grant is matched against the name the app asked for, because default certificate
verification binds that name to whoever answers. `rejectUnauthorized: false`, the app's own `ca`
and a `servername` other than the host each remove that binding: each is honoured, and adds
`checkConnect`'s resolve-once address check, dialling only the checked literal with SNI and
verification still on the name. An option therefore only narrows what a grant reaches. A host
instance's net (`netOn`'s `checkResolvedAnswers`) adds the same check to every name that is no
address literal and is on no route, so a name reaches public answers, `localhost` and an address a
pattern names, and a pattern that names a host never vouches for a private one; the broker's own
`net`, a site's, keeps the name match alone. The threat and the cost (a self-signed LAN node needs a grant naming its address): T12 in
[`security-model.md`](../../../docs/architecture/security-model.md) and
[`A248`](../../../docs/open-questions.md).

### `net-listen.ts` and `net-udp.ts`: the scope picks the grant and the interface

`listen`, `listenSecure` (one `openListener` serves both: they differ in which adapter opens the listener and in what a connection carries, its handshake) and `udpBind` take an optional `scope` (`ADR-0034`); omitted is `'local'`. A `'local'`
call is authorised by a live `.local` grant, or by a live `.network` grant, since `network`
covers `local`, and binds `127.0.0.1` only. A `'network'` call needs the `.network` grant and
binds every interface, and a `.local` grant never reaches it. When both grants are live and the
scope is `'local'`, `net-bind-grant.ts` takes the first whose ports cover the port, `.local`
first: the handle is tied to that grant, so revoking it closes the socket, and `port: 0` lands
inside that grant's ranges alone, never the union. The interface is chosen by the adapter from
`scope` (`../policy/bind-scope.ts`), and only `'network'` widens. The listener registry records
both scopes, because `web.embed`'s local pattern is served from a loopback listener.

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
(`../../preload/surface/main-world-socket.ts`). The premature-close escapes `writable()` guards
against: `../adapters/node-fs-adapter.ts`.

### `fs.ts`: the quota counts what the files occupy

`fs.quotaBytes` is checked against the bytes the origin's files occupy, not every byte ever
written: a database that rewrites its file on each load (nedb, as FreeTube uses it) would
exhaust any count of writes within a session. The first call that can change usage in a session adds `BrokerFs.diskUsage(root)` to
the count (`ensureMeasured`), so nothing is persisted and nothing drifts across a restart.
`writeFile` charges only growth; `rm` and `rename` give bytes back.

- **Over-counts, towards `'limit'`, never past it.** Handle writes (`write`, `writable()`)
  charge every byte, so a rewrite in place is charged again; concurrent `writeFile`s to one
  path each charge their own growth.
- **Under-counts, bounded.** A removed or replaced file still open through a handle keeps its
  bytes on disk after they are given back, bounded by `LIMITS.concurrentFileHandles` and ending
  when the handles close.
- Files picked with `fs.userSelected` charge the same count but are outside the measurement.

### `web.ts`: why a timed-out `evaluate` makes `closed` reject

[`ADR-0019`](../../../docs/decisions/ADR-0019-an-app-may-run-code-at-an-origin-the-user-named.md)
names two `closed` outcomes: reject `'revoked'`, resolve on an idle close. A timed-out
`evaluate` is the broker killing a script that overran its budget, so `closed` rejects
`'timeout'`, the code `evaluate` itself rejects with. Resolving would file the one signal that a
script needs to be faster under routine recycling. A caller's shorter `timeoutMs` closes the
context the same way.

### An integration's sockets take the one connect path, and end with their route

An integration is one more holder of a grant. Every capability (`fs`, `id`, `secrets`, `web`, `embed`, `trust`, `fetch`, `net`) takes the broker's `canonical`
key, which answers an integration's principal as it answers a site's origin, and reads `ledger.currentGrant(key, kind)`: with no
grant a principal gets the same `denied` and words a site gets, and no capability branches on the holder's kind but one: in a private session, `secrets` opens what an integration's principal sealed in the profile, with the seed the profile lent (`lentSeed`), and seals nothing for anyone; a site never gets the lent seed.

So `connect`, `connectSecure`, `lookup`, `listen`, `listenSecure` and `udpBind` check an integration's calls against its granted patterns in the code a site's calls take: the system-proxy probe first (T20), then one resolution
whose answers must all pass the patterns, a dial of the checked addresses only, then a second check of the address the socket ended up connected to. A caller on a route sends names unresolved to the
route, so no lookup leaves this machine outside the tunnel. A private or loopback address is reached only when a pattern names it (T12).

`revokeIntegrations(match)` (`assemble-teardown.ts`'s `endIntegrationSockets`) ends the sockets and calls in flight of the integration principals it matches, `revoked`, and leaves their grants: it is for
a change under a live socket that no grant made, the route its traffic leaves by moving or the integration being turned off. The next connect is served by the grant as before; sites are never touched.
`src/main/route/route-service.ts` calls it when the route of the site that offers an integration moves.

A test build may stand a loopback port in for a name a held `https.connect` pattern names (`CreateBrokerOptions.testServer`): `connectSecure` asks it only after the name's own pattern check, so it never widens a pattern.
