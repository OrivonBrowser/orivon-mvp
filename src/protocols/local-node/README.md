# `src/protocols/local-node/`: the host that runs a node on this computer, as WebAssembly

**What lives here.** What a node runs on (a Rust program built for `wasm32-wasip2`, transpiled by jco) and
everything it is handed, for every kind of node. A node serves an HTTP API on a loopback port; the protocol that
uses it reads from that endpoint and verifies what it reads, so nothing here is trusted for content. A node runs as
an installed integration's page, which holds its API's port and loads these pieces from its own bundle; the browser
neither starts nor stops it ([`../../main/verifier/page-node.ts`](../../main/verifier/page-node.ts)). [`component-source.ts`](component-source.ts)
loads jco's output from bytes a page has already checked (each file is read through [`pinned-file.ts`](pinned-file.ts), which the Nym tunnel host uses too), [`node-net-policy.ts`](node-net-policy.ts) holds the limits of the sockets
a page gives a component, [`node-dns.ts`](node-dns.ts) finds a name's addresses and [`node-route.ts`](node-route.ts) carries its DNS-over-HTTPS queries through a route, and [`protocol.ts`](protocol.ts) is what the shell and a node say to
each other, and the state a node is read as. The shell's side is [`../../main/verifier/local-node-subsystem.ts`](../../main/verifier/local-node-subsystem.ts)
(the shape the shell reaches a node by) and its neighbours.

**What a kind supplies.** A `NodeIdentity` ([`kind.ts`](kind.ts)) and nothing else here: the rest of a kind (its arguments, its config files, how it tells that it is ready) lives in its own
package, which builds them in its node's page.

```ts
interface NodeIdentity {
  readonly name: string // the resources folder and the manifest's name (resources/<name>/<name>.json), and the key a kind is found by
  readonly noun: string // how a sentence names it after "the": 'Swarm node'
}
```

Both nodes are an installed integration's page now, and their arguments are built by the pages ([`config.ts`](../../packages/ipfs/node/config.ts),
[`config.ts`](../../packages/swarm/node/config.ts)). What the person chose that a kind turns into arguments travels in the start config's
`options`, plain strings that main reads at each start, so a changed choice reaches the next start. A secret a kind needs (a key's
password) travels in the same message as `secret`, which the node's page makes or unseals at each start through the browser's secrets: it reaches the node's arguments and goes nowhere else, so it is never in the data directory in plain text, in
an environment or in a log line, and `kept: false` says it lives for this run only and what it protects dies with the run.

The environment variables `ORIVON_<NAME>_DIR` (a directory of files to run, still hash-checked) and
`ORIVON_<NAME>_LOG` (`1` prints the node's log, and writes all of the host's output to the browser's log, uncapped and uncollapsed:
[`../../main/diagnostics/README.md`](../../main/diagnostics/README.md)) follow from the name (`envName` in [`protocol.ts`](protocol.ts)).

**A page never reaches a node's port.** Main cancels every request from any tab, app or frame, in any session, to a
loopback port a local node holds, whichever spelling of loopback it uses ([`../../main/sessions/local-node-port-gate.ts`](../../main/sessions/local-node-port-gate.ts)).
The verifier host reads a node from a process of its own, which is no session.

**Durable.** No file here uses Electron: each takes what it needs as arguments (a channel to a parent, a directory or a source of checked bytes)
and runs under plain vitest, so a node's page and a process share them. The shell's side is [`../../main/verifier/`](../../main/verifier/)
(`local-node-subsystem.ts` is the shape the shell reaches a node by).

**What it depends on.** `@orivon/shim/wasi-p2/` (the WASI 0.2 host, which is
durable), [`../../broker/policy/address.ts`](../../broker/policy/address.ts) (the address classifier the datagram rule reads), [`../../broker/route/`](../../broker/route/) (the provider type a route is read through) and [`../gateways/`](../gateways/) (the DNS-over-HTTPS query and the allowlisted fetch, which the verifier host uses too). Which addresses a node reaches is the broker's decision, by the grants below.

**What it must never import.** `electron`, and [`src/main/`](../../main/) beyond types. A component is not
app code, but nothing here may reach for a window, a session or a profile. Nothing here imports a
kind's folder, so a kind's code cannot leak into the shared host.

**Owner stream.** `ens-ipfs`.

## Design notes

**A node that cannot be set up says why at once.** A page's start posts `failed` for any throw before the component
runs: the data directory, the files and network handed to the component, the load. The shell then marks the node failed, a Swarm page names the
reason, and IPFS reads from its gateways without waiting for a node that will never answer. Guest paths in the WASI host are POSIX on every
platform (`@orivon/shim`'s README), whatever the host's own `path` is.

**A node's sockets are its page's, and the broker's grants decide what they reach.** A node runs in the hidden page of its package. The WASI host gets its sockets from `socketNetOf(orivonIntegration.net)`
([`../../packages/swarm/integration/page-net.ts`](../../packages/swarm/integration/page-net.ts), [`lifecycle.ts`](../../packages/ipfs/node/lifecycle.ts)), so every connect, listen, datagram bind and lookup is a call to the broker under the grants the
package's declaration names, and the page adds the limits and the datagram rule the grants cannot say ([`node-net-policy.ts`](node-net-policy.ts)). The rules, and where each is held:

| Call | Allowed | Everything else | Held by |
|---|---|---|---|
| `connect` | The declared hosts and ports: the nodes declare `*:*`, which means public unicast addresses only. A name is resolved once and every answer must pass or the whole connect is refused, so a name with one non-public answer, whichever resolver gave it, dials nothing; the literals that were checked are the ones dialled | `denied`, with nothing dialled: loopback (unless a pattern names it, as the readers' pattern names the node's own port), LAN, link-local, carrier-grade NAT, multicast, reserved, unspecified, IPv4-mapped forms of these. A reserved port (53, 25, 445 and the others of [`reserved-ports.ts`](../../broker/policy/reserved-ports.ts)) is reached only where a pattern names it: the IPFS node names `1.1.1.1:53` and `1.0.0.1:53` | [`connect.ts`](../../broker/policy/connect.ts) and its tests; the declaration test of each package |
| `listen` | Loopback, on the declared ports: the IPFS node's API port, the Swarm node's API and peers' ports. Neither declares a network listen, so a `network` scope is refused and the WASI host asks again as `local` | `denied`: any other port, any other scope | [`bind.ts`](../../broker/policy/bind.ts), the scope rules of the broker's `listen`, and each package's declaration test |
| `udpBind` | The Swarm node: an ephemeral port in 49152 to 65535, loopback or every interface (a reply from a public resolver cannot reach a socket bound to loopback). The IPFS node asks for none: its resolver speaks TCP | `denied`: a fixed port, any port outside the declared range, any bind for a node that declares none | the broker's `udpBind` and the Swarm declaration test |
| datagram send, datagram received | A public unicast address on port 53, sent as the canonical address that was checked (the Swarm node asks a public resolver for its bootnodes' `/dnsaddr` records); a reply whose source is a public unicast address on port 53 | Dropped and counted in `droppedOutbound` or `droppedInbound`, and a refused send is named on `refusals`, as for an app | `resolversOnly` of [`node-net-policy.ts`](node-net-policy.ts); the broker's `udp.send` grant, which no wildcard makes reach port 53 ([`reserved-ports.ts`](../../broker/policy/reserved-ports.ts)), so a declaration names the resolvers it sends to |
| limits | 300 sockets the node opens (TCP and UDP), 128 connections accepted on its listeners (counted apart, so Orivon's reads of the API never take a peer's place), 4 listeners, 64 answers per lookup | `limit`; a connection accepted past its limit is closed at once; a place comes back when its handle closes or ends | `limitNet` of [`node-net-policy.ts`](node-net-policy.ts); the grant's `concurrentSockets` is the broker's own count of the same 300 |
| source port | One port named on `orivon.net.connect` (`localPort`, 1024 to 65535), under a held `tcp.router` pattern that covers it, to a destination that passes the rules of `connect` above; a socket that names none leaves from a port the system picks | `denied`, with nothing dialled: no `tcp.router` pattern covering the port; `unavailable`: a port this holder already dials from or listens on, or a dial through a route | `sourcePortFor` of [`net.ts`](../../broker/capabilities/net.ts) and [`net-connect-source-port.test.ts`](../../broker/tests/net-connect-source-port.test.ts) |

The IPFS node's page chooses the one port it dials from while a site is published ([`punch-port.ts`](../../packages/ipfs/node/punch-port.ts): random within the package's `router` grant, held until publishing stops), and the broker dials from it only
under that grant (`sourcePortFor` of [`net.ts`](../../broker/capabilities/net.ts)).

Nothing in a node's own code decides which address it reaches: a hostile peer's address in a record, or a name that a hijacked resolver answers with an address inside the person's network, is refused where the grant is checked.

**A name is resolved over DNS-over-HTTPS first.** A resolver that hijacks DNS answers a name with its own server, a
public address the grant allows, and a TLS connection to it then fails its certificate check, so a service only
that name reaches never loads. `node-dns.ts` asks the DNS-over-HTTPS endpoints it is given (the list the verifier host uses) for the A and AAAA records. The one
product caller is a route that has no name resolution of its own (`resolvingByRoute` in [`../../main/route/route-providers.ts`](../../main/route/route-providers.ts), for a network node on a SOCKS5 proxy, Nym or a
tunnel integration): it passes no system resolver, so a name the endpoints cannot answer stays unresolved and nothing asks this computer. A caller that does pass one gets it asked only
when every endpoint failed to answer at all (unreachable, malformed, timed out), and then DoH is not asked again for a minute; a name they answer with SERVFAIL, REFUSED or another failing status goes to the system resolver for that name alone, uncached, and DoH stays in use for the next one. A name DoH says has no address (NXDOMAIN, or both families answered empty) stays unresolved and is remembered for 30 s; a failure is never remembered, and when one family could not be asked and the other named nothing, that counts as a failure and the system resolver answers. The broker checks the answers of either resolver the same way, so a non-public answer refuses the whole name.
The fetch reaches only the configured endpoints and follows no redirect
([`../gateways/allowlisted-fetch.ts`](../gateways/allowlisted-fetch.ts)). Answers are kept for their TTL, between 10 s
and 5 min, for at most 256 names; an answer from one family alone is used once and not kept. The DoH provider learns the names looked up (lookup services, peers'
hostnames, HTTP providers), never the sites a person visits.

A system proxy configured in the shell: a node does not start, because its sockets would go around the proxy
(`docs/architecture/security-model.md`, T20). That check is main's, in
[`../../main/verifier/local-node-subsystem.ts`](../../main/verifier/local-node-subsystem.ts).

**With the whole browser on the tunnel, a node runs through it, or does not run.** The node's page then connects through the tunnel: its host runs on the route, so the broker hands the route each
connect (the name unresolved for a name the grant names, the checked literal for an address), carries a datagram through the route's UDP channel, answers a lookup by DNS-over-HTTPS over a TLS connection the tunnel
carries (a CONNECT to the endpoint's name, its certificate checked for that name, kept for the next query: [`node-route.ts`](node-route.ts)), and never falls back to a direct socket or to this computer's resolver. The grants, the
limits and the datagram rule of the table above are the same on the route, and a datagram on a route that carries none is denied. The listener stays on loopback. A route that is gone refuses every call.
With the person's own SOCKS5 address as the tunnel the same path works, minus what that address lacks: Tor's SOCKS5 has no UDP ASSOCIATE, so a routed node there has no datagrams and the Swarm node cannot resolve `/dnsaddr` bootnode names
by UDP; everything else (streams, names by DNS-over-HTTPS, the IPFS node's resolver, which speaks TCP) goes through it. The sign-in the tunnel sees is a user name of the node's own, so Nym gives the node a mixnet client and an exit of its own. Which path a node takes is [`../../main/verifier/node-route.ts`](../../main/verifier/node-route.ts)'s decision, and the broker's routed
rules are held by [`net-route-tcp.test.ts`](../../broker/tests/net-route-tcp.test.ts) and [`net-route-udp.test.ts`](../../broker/tests/net-route-udp.test.ts).

A website that has its tunnel on by itself, with the browser-wide setting off, reads IPFS through the gateways over its tunnel and
never through a node: the node is one process for the whole browser, so it cannot be direct for the pages that are not tunnelled
and tunnelled for this one (*provisional*; a node per tunnel identity would settle it).

**The Swarm node's component has one import of the browser, and only it gets it.** The world imports, beyond WASI 0.2, `orivon:node/chain` ([`../../packages/swarm/node/chain-import.ts`](../../packages/swarm/node/chain-import.ts), [`../../../resources/wit/orivon-node.wit`](../../../resources/wit/orivon-node.wit)): the chain, as one function of a standard
code at a time. The IPFS node's has none, so its glue is given WASI alone. An import the browser answers later is lowered asynchronously, so
[`component-source.ts`](component-source.ts) refuses to start a node whose output has the Swarm import marked as anything else, as it refuses a missing
JSPI marker on a WASI import (`unmarkedNodeAsyncImports` in [`wasi-p2/jco-output.ts`](https://github.com/OrivonBrowser/orivon-shim/blob/main/src/shim/wasi-p2/jco-output.ts) of `@orivon/shim`). The
page that runs the Swarm node answers the import: [`chain-use.ts`](../../packages/swarm/integration/chain-use.ts) makes each call of `GNOSIS_NET_0_1` on the package's own grant,
so whichever provider answers that code answers the node (the Helios package by default), through
[`../../main/verifier/node-chain-answerer.ts`](../../main/verifier/node-chain-answerer.ts), which names the functions it will serve, caps the calls open at once, times each one and
stops them all when the node goes. A node's thread waits on an import that has not answered (see the Swarm node's design notes), so each call is bounded.

**A node's call for the chain has a size.** The Swarm node is a program that hostile peers can steer, so what it asks of the chain is bounded before a call is made of it.
[`chain-limits.ts`](chain-limits.ts) holds the figures, all *provisional*: the standard's own largest values and a little room, to be tightened when a node is found to need
less. The request text the node's import takes is at most 266,240 characters (the largest datum, 131,072 bytes, written in hexadecimal, and 4,096 for the rest of the request), which
[`../../packages/swarm/node/chain-import.ts`](../../packages/swarm/node/chain-import.ts) checks before it asks anything of the chain.
[`../swarm-node/chain-mapper.ts`](../swarm-node/chain-mapper.ts) refuses data over 131,072 bytes and a filter of more than 32
addresses or 4 topics (the standard's bounds) before building the call.

**The component runs where JSPI is on.** jco's output suspends through `WebAssembly.Suspending`, which
Electron 44 has without a flag. No other route is needed. The core modules
compile in tens of milliseconds, because V8 compiles their functions lazily, and the process settles
near 270 MB.

**A node's port is the integration's declared port.** The page that runs a node holds that loopback port from its own start
(`page-node.ts` reads the declaration and who listens), so a port another principal holds is a node that cannot run, which the
shell reads as failed. A start that cannot bind its port says so (`failed`, stage `port`).

**A node runs only bytes it hashed itself.** A page checks its bundle's files against the pinned hashes, and the loader reads each file once
(`readPinned`, or the page's checked reader), hashes those bytes, and uses those same bytes: the glue is imported from the page's own origin, which serves the file
only from the bundle it verified (a `data:` URL where the host admits one), and each core module is compiled from them. A name that is not pinned is refused, so a file changed
after main's check, or a core module the glue names that was never pinned, never runs. The bytes that run are
the pinned bytes plus one fixed edit: jco's glue calls a debug log twice per import call (hundreds of sites),
and the log reads `process.env` each time, which in Node is a native lookup. Unless `JCO_DEBUG` is set, the
definition of that log, matched exactly and only when it occurs once, is replaced by a function that does
nothing (`withoutDebugLog`, `component-source.ts`); a glue that does not match loads unchanged.
