# `src/broker/system-proxy/`: how an integration leaves this computer when the system has a proxy

**What lives here.** The way out of every connection of an integration that is on no tunnel: outside any proxy only where the system
says so, through the proxy it names otherwise, and not at all when it cannot tell
([`ADR-0126`](../../../docs/decisions/ADR-0126-the-local-nodes-connect-the-way-the-systems-proxy-settings-say-and-ask-about-each-connection.md)).
An app, a site and an extension are not here: behind a proxy their sockets are refused, bar a TCP listener on loopback (`docs/architecture/security-model.md`, T20).

| File | What it is |
|---|---|
| [`way.ts`](way.ts) | What the browser tells the broker of the proxy (`SystemProxy`, the option `CreateBrokerOptions.systemProxy`), and the shapes of a way and of a sign-in. Types |
| [`integration-ways.ts`](integration-ways.ts) | `createIntegrationWays`: one for the broker. A `Leg` for each connection or lookup, which asks for its way and opens it; the datagram stand-in; and the end of everything opened under answers that no longer hold |
| [`proxy-route.ts`](proxy-route.ts) | A stream through the first proxy of the list that can be reached, for one integration: its own circuits, and the ports the proxy keeps refusing |
| [`proxy-sign-in.ts`](proxy-sign-in.ts) | The person's sign-in to such a proxy: asked of the browser, kept here, written into the `CONNECT` to that proxy alone |
| [`dns-datagrams.ts`](dns-datagrams.ts) | The datagram socket of an integration while a proxy may apply: DNS questions alone, asked over DNS-over-HTTPS |

**The rules.** Each has a test in `tests/`.

| What an integration does | What happens |
|---|---|
| Connects to a name | The name is asked about first, once a pattern of the grant may cover it. Proxies named for it carry its addresses; only a name the system sends `DIRECT` is asked about again by address |
| Connects to an address | Asked about by address and port, each time anew |
| Names one Orivon serves, or a found domain | Refused as a name that does not resolve; neither the proxy nor the system's script hears it |
| Looks a name up | `DIRECT`: the browser's resolver, as with no proxy. Else DNS-over-HTTPS through the proxy, never this computer's DNS |
| Reaches an address that is not public | Outside a proxy or not at all: a proxy would reach it on its own network. This computer itself is reached directly and never asked about |
| Connects over TLS | The handshake and the name's certificate are the broker's. The proxy is given the address, but for a name the grant writes out itself |
| Connects over TLS to a name its grant writes out itself, the certificate checked for that name | The proxy is given the name, as a browser gives it one: many a company's proxy opens nothing to an address, or blocks DNS-over-HTTPS. *Provisional*: [the decision](../../../docs/decisions/ADR-0282-a-systems-proxy-is-given-by-name-a-server-the-integrations-grant-writes-out.md). Beside a wildcard the integration's question names it, and an update that newly names one is asked about. Never for a name only a wildcard covers, a single label or a local network's name, or a handshake with a root or a server name of the integration's own: a name the integration may choose could be one of the proxy's own network |
| Sends a datagram | None leaves, whatever IP version the socket was asked for (`family`). A DNS question its grant covers is answered over DNS-over-HTTPS; the rest is `denied`, and so is a question that asks for a lifetime of its own (`ttl`), which a proxy carries none of |
| Listens | On loopback, yes, in either IP version. Where the network could reach it, `denied` in each |
| Asks for this computer's addresses | None is told |
| Is there when the proxy comes, goes or moves | Its connections, datagram sockets and network listeners end, those being opened too; what is on loopback stays |

**The password** never leaves this folder but in the `CONNECT` to the proxy it was given for. An integration's page is told `unreachable`,
in the words of any refused connection; what is logged and shown is one of the three words of `WayWord`. One record serves every integration,
so an answer the proxy has not taken is tried by one connection at a time (one to port 443 first) and not by each, until the proxy says its word; the browser says of one it has seen taken that it needs no trial. Basic and Digest are answered; a proxy that also offers Negotiate or NTLM is
given Basic only if the browser itself was signed in there with it
([`ADR-0128`](../../../docs/decisions/ADR-0128-a-proxy-that-asks-for-a-sign-in-is-answered-once-by-the-person-and-the-answer-goes-to-that-proxy-alone.md)).

**What it depends on.** [`../route/`](../route/) (the connection through a proxy, the TLS stream over a carrier), [`../policy/`](../policy/),
[`../adapters/`](../adapters/) and [`../errors.ts`](../errors.ts). DNS-over-HTTPS and the system's answers are handed in: main has them in
[`integration-system-proxy.ts`](../../main/route/integration-system-proxy.ts).

**What it must never import.** `electron`, [`../../main/`](../../main/), a grant or a handle table: [`../capabilities/`](../capabilities/)
decides what is allowed and hands over addresses that were checked. No package and no integration is named here: the rule is read from the
kind of the principal.

**Tied to Electron?** No: **durable**.

**Owner stream.** `broker`.
