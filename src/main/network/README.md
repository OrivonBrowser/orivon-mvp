# `src/main/network/`: asking the router for a port

**What lives here.** The one thing Orivon asks of the person's router: to forward a TCP port to this computer, so that visitors of a site published
from it can dial the IPFS node. It is used by the publish flow only (`../verifier/publish-port.ts`), after the person's yes, and never while the
node follows a tunnel. A router that maps no port is not the end of it: the flow then starts the node to punch a hole instead.

| File | What it is |
|---|---|
| `port-mapper.ts` | `createPortMapper`: finds a router (NAT-PMP at the default gateway, then UPnP by searching the network, both from `@achingbrain/nat-port-mapper`), maps one port for an hour, and removes the mapping when it is closed. States are `searching`, `mapped`, `none` (no router answered, or it refused) and `not-public` (the router's own address is private) |
| `default-gateway.ts` | The address of the default route, read from the system's routing table (`/proc/net/route`, `route -n get default`, `route print`): where NAT-PMP is asked |
| `lan.ts` | Which addresses are the local network and which are the open internet, and which address of this computer is on the router's subnet |

## What it distrusts

A router is a device on a network of other devices, and any of them can answer a search.

- **Only a private IPv4 address is a router.** A gateway elsewhere is not asked, and a UPnP description whose control URL is not plain HTTP at the gateway's own
  host and port (another host, a loopback service, the internet, credentials in the URL) is refused before any request is posted to it. The library keeps the
  description in a private member; a library whose members are not as read here is refused, never trusted (`controlStaysOnGateway`, tested against the real library).
- **The router's own address must be public.** A private one, the carrier-grade range 100.64.0.0/10 or any reserved one would forward a port to nobody; the
  state is `not-public` and the site is told so.
- **The external port is the one asked for.** The node announces the port it listens on and has no way to announce another, so a router that hands out a
  different one is treated as one that did not map.
- **No subscription.** Neither protocol is asked to send events.
- **Residual.** A device on the local network can answer the library's search with a description address of its choosing, which the library fetches once,
  and a router can redirect the library's request to a host of its choosing. Both need a hostile device on the person's own network, which the same device
  could already use against the computer.

## What it opens

A mapping is a hole in the router's firewall to the whole internet, held while the node listens on the port (`../verifier/publish-port.ts`) and removed when
publishing stops and when Orivon quits. A lease the router was not told to end lasts an hour, so a quit that could not remove it leaves at most that.

**Tied to Electron?** No: durable. It imports nothing of Electron; `child_process` runs only the system's own routing-table program with fixed arguments.

**What it depends on.** `@achingbrain/nat-port-mapper`, [`src/broker/policy/address.ts`](../../broker/policy/address.ts) for the classification of an address, and
[`src/protocols/ipfs-node/reach.ts`](../../protocols/ipfs-node/reach.ts) for the state it states.

**What it must never import.** `electron`, and anything that opens a connection of its own: the library is the only code here that reaches the network.

**Owner stream.** `broker`.
