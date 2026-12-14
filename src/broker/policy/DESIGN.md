# Design notes: policy

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**`bind(0)` returns ranges, not a yes.** Port 0 asks the OS to pick, and a bare yes would let it
pick outside what the person read ("ports 6881-6889"). Returning the granted ranges means the
caller binds inside them by the shape of the result, as `ConnectAllowed.addresses` does for
connect. Provisional: A88.

**A datagram, a UDP bind and a TCP listener are held to the own-loopback-port rule a connection is.** A loopback `udp.send` grant never reaches a listener Orivon runs (the verifier's ports, a held node's, a route front's) nor a port an installed integration's declaration lists for its page, and a bind of a port held for another principal is refused, by `udpBind` and by `listen` and `listenSecure` alike, so a socket or a listener never takes the place of the one it was declared for (the adapters' bind loops treat a held port as taken, through the `TakenPort` the broker hands them, `takenPorts` in `../capabilities/net-bind-grant.ts`: a named held port fails as a taken one does and a random pick moves on past it, so the proxy probe, the socket allowance and a secure listener's credential check run for a held port as for any other and a caller cannot tell them apart by which check answers; the port a listener or socket landed on is checked again, and it is closed and refused when it is held, for a held set that changed while the adapter picked and for an adapter that did not skip it; a listener opened before its port was held is ended when the declaration that holds it arrives, `CreateBrokerOptions.heldPortsChanged`); a held port is refused as a port something else listens on is (`limit`, "no free port in the granted range", platform code `EADDRINUSE`: `heldPortRefusal` in `../capabilities/net-bind-grant.ts`, made by the same `noFreePort` the adapters answer a taken port with), so a caller that holds a wide range cannot read from a refusal inside it which ports installed integrations declare, while a port outside its grant stays `denied`; the rule is per datagram, as the send check is, and read live. Only a declaration's `tcp.listen` ranges are held: its UDP ranges are not. A node binds its UDP sockets through `orivon.net.udpBind` inside the ranges its declaration lists, typically the whole ephemeral range, and holding that range would refuse it to every other principal. The ports held for nodes are their HTTP API ports, and no held port is a UDP listener of Orivon's own.

**[`ask-connect.ts`](ask-connect.ts) says when an integration that declares `askConnect` may be asked about an address, and what the question names.**
It is the request itself and nothing wider: the host the page named and its one port, never a wildcard, a range or a reserved port, decided with no lookup for an address literal or
`localhost` and only when no held pattern could name a name. `restoredConnectPatterns` is the one place a restored `tcp.connect` grant of an integration may exceed its declaration (the
addresses added at use, bounded); `decideGrantRequest` stays strict, so `app.requestGrant` of a site never offers a pattern outside `connect`.

**[`pin.ts`](pin.ts) reads two schemas of one pin file, and writes one.** Schema 2 (what `fromBundleTree` writes) names the content an app came from
generically: `identity` in a form of its record type that the record fixes (`cid:<id>`: the one form this build takes), the `type`, how the name led
there (`via`: `content`, `key`, `dnslink`), and, when the name was read from a text record, that record, which is the type of the content; a pin is read strictly against the record types' data. Schema 1
(every pin written before) is read with exactly the checks it was written under, and its words are translated by [`pin-format-1.json`](pin-format-1.json),
which no pin written since needs. The held record is one shape either way, so a reader asks `contentCid(content)` and `content.type` and never the
words of a schema. A pin is read from its own file alone: nothing one app's pin holds reaches what another site pins or loads.

**[`principal.ts`](principal.ts) makes the principal of the host that tests an install or an update, and nothing else reads it as a principal.** `testPrincipal` ends an integration's principal in `~test`; `~` is outside `DECLARATION_ID`,
so `integrationPrincipal` refuses any id spelled that way and a manifest, a grant record or a registry row cannot name it, and the id is kept whole, so two ids never share one. `parsePrincipal` reads it as null
(and so `principalKey`, `isPersistableKey` and every door that asks for an integration's principal): no grant, handle table, secrets key or stored record is filed under it. Only `parseTestPrincipal` takes it apart, for main's host pool and its session names,
`hostPrincipal` names the principal of a host by its session's id, an id alone or an id and `TEST_HOST_MARK`, and `integrationOfHost` reads it, as an installed host's principal, for the lines written of how a host fared, which an install's or an update's check is owed as an installed host is.
