# `src/main/network/`: asking the router for a port

**What lives here.** The one thing Orivon asks of the person's router: to forward a TCP port to this computer, so that a peer on the internet can dial a
program that listens on it. An integration host asks for a port through `orivonIntegration.router` (`router-ports.ts`), under a `tcp.router` grant the person
allowed at install, and never while the node follows a tunnel. A router that maps no port is not the end of it: the holder may then dial from the port instead
(`ConnectOptions.localPort`), so a peer that dials it back meets the connection through the router (a hole punched).

| File | What it is |
|---|---|
| `port-mapper.ts` | `createPortMapper`: finds a router (NAT-PMP at the default gateway, then UPnP by searching the network; the protocols from `@achingbrain/nat-port-mapper`, the search, the NAT-PMP lease and what guards its client here), maps one port for an hour, and removes the mapping when it is closed. States are `searching`, `mapped`, `none` (no router answered, or it refused) and `not-public` (the router's own address is private) |
| `pmp-router.ts` | A NAT-PMP router over the library's client: the lease in the protocol's seconds, renewed at half its life and again a minute after a renewal that failed; the removal is sent, waited for and repeated before the socket is closed. The library's own lifetime unit, renewal and `stop()` are not used |
| `router-search.ts` | The UPnP search (SSDP): reads each reply itself and ignores any that is not a gateway's answer |
| `pmp-guard.ts` | What guards the library's NAT-PMP client: only the router's own whole answers reach it, and a socket error maps nothing |
| `upnp-unmap.ts` | Around the library's UPnP gateway: a mapping is removed with its own protocol and the external port the router chose |
| `router-ports.ts` | `createHostRouter`: the ports of one integration's host, each with a mapper of its own. A port opens only while a held `tcp.router` pattern covers it, read from the ledger at each ask (`denied` otherwise, whatever the reason), at most eight at once; it is let go on `close`, when the grant stops covering it (`recheck`) and when the host ends (`closeAll`) |
| `stand-in-mapper.ts` | A test build's mapper: asks no router and says what the suite says for the port it is asked for |
| `default-gateway.ts` | The address of the default route, read from the system's routing table (`/proc/net/route`, `route -n get default`, `route print`): where NAT-PMP is asked |
| `lan.ts` | Which addresses are the local network and which are the open internet, and which address of this computer is on the router's subnet |

## What it distrusts

A router is a device on a network of other devices, and any of them can answer a search.

- **Only a private IPv4 address is a router.** A gateway elsewhere is not asked, and a UPnP description whose control URL is not plain HTTP at the gateway's own
  host and port (another host, a loopback service, the internet, credentials in the URL) is refused before any request is posted to it. The library keeps the
  description in a private member; a library whose members are not as read here is refused, never trusted (`controlStaysOnGateway`, tested against the real library).
- **No redirect is followed**, so a router's answer cannot send a request on to another host or service, and the description checked when the router was found is the one used for as long as its mapping is held.
- **The router's own address must be public.** A private one, the carrier-grade range 100.64.0.0/10 or any reserved one would forward a port to nobody; the
  state is `not-public` and the site is told so.
- **The external port is the one asked for.** The node announces the port it listens on and has no way to announce another, so a router that hands out a
  different one is treated as one that did not map.
- **No subscription.** Neither protocol is asked to send events.
- **A datagram never ends the process.** The library reads replies inside socket events and throws on one it does not expect, so its search is not run and
  its NAT-PMP client hears only the router's own answers, whole.
- **Residual.** A device on the local network can answer the search with a description address on the local network, which is fetched once.
  It needs a hostile device on the person's own network, which the same device could already use against the computer.

## What it opens

A mapping is a hole in the router's firewall to the whole internet, held while the holder asks for it (`router-ports.ts`) and removed when it closes the port, when the grant is taken back, when its host ends and when Orivon quits. A lease the router was not told to end lasts an hour, so a quit that could not remove it leaves at most that.

**Tied to Electron?** No: durable. It imports nothing of Electron; `child_process` runs only the system's own routing-table program with fixed arguments.

**What it depends on.** `@achingbrain/nat-port-mapper`, [`src/broker/policy/address.ts`](../../broker/policy/address.ts) for the classification of an address, [`src/broker/policy/bind.ts`](../../broker/policy/bind.ts) for which ports a pattern covers (`router-ports.ts`), and
[`src/contracts/integration-host.ts`](../../contracts/integration-host.ts) for `RouterMapping`, the state it states.

**What it must never import.** `electron`, and anything that opens a connection of its own: the library is the only code here that reaches the network.

**Owner stream.** `broker`.
