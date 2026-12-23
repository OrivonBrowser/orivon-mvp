# ADR-0126: The local nodes connect the way the system's proxy settings say, and ask about each connection

- **Status:** accepted. *Provisional* on the times and limits named below. Amends
  [`ADR-0078`](ADR-0078-the-swarm-node-is-webassembly-in-a-utility-process-of-its-own.md),
  [`ADR-0079`](ADR-0079-ipfs-content-is-read-from-orivons-own-node-by-default.md) and
  [`ADR-0087`](ADR-0087-the-nodes-follow-the-tunnel-only-when-the-person-asks-and-no-gateway-is-read-without-the-persons-yes.md),
  where a proxy the system sets kept a node from starting.
- **Date:** 2026-12-23
- **Type:** architecture / security
- **Decided by:** AI recommendation accepted by default (the rule it keeps, that nothing goes around a proxy the person set, is T20's)

## Decision

**A proxy the system sets carries the IPFS and Swarm nodes; it no longer stops them.** When the system has a proxy, a node starts
with `proxied` in its config, and its process asks main, before every connection, which way the system sends it (`way-ask`, over the
parent port). Main answers from the session that only follows the system, never the default one, and the process opens the
connection that way itself:

| The system's answer for that address and port | What the node does |
|---|---|
| `DIRECT` first | Connects from this computer, as a node with no proxy does |
| Proxies (HTTP, HTTPS, SOCKS4, SOCKS5) | Connects through the first that can be reached, in order. A `DIRECT` behind them is never taken |
| None in time, none Orivon can follow, or a host that is never put to the system | Does not connect |

- **What is asked.** The rule is the name relay's: port 443 is asked about as `https:`, every other port as `https:` and `http:`, and a
  proxy named for either counts. The answer is asked anew for each connection, since a script or an exception may answer one address
  and not the next.
- **Names.** A name a protocol serves (`.eth` and the like) and an onion name are refused in main before the system is asked, so
  neither the proxy nor the system's script hears one from a node. Every other name is looked up by DNS-over-HTTPS, whose
  connection goes the way the system sends it; this computer's resolver is asked only for a name the system itself sends `DIRECT`.
- **Datagrams.** None leaves. The one kind a node sends, a DNS question to port 53, is asked over DNS-over-HTTPS in the same bytes
  and answered to the node as if the resolver it named had.
- **No proxy at all.** The node runs as it always did and asks nothing. The question is Chromium's answer for two ordinary
  addresses; settings that decide by address (a script, a manual proxy with exceptions, settings Orivon cannot carry), and settings
  not read yet or that could not be read, count as a proxy whatever that answer is.
- **A proxy that comes, goes or moves**, as the mirror of the system's settings sees it: a node that runs without one is stopped, and
  its next ask starts it with one; a node that asks about each connection ends every connection it has open, or is opening, and goes
  on. An edit of the exceptions, and another script or another text of it, count as a move; a read of the settings that failed, with
  ordinary addresses going the way they went, does not.
- **A proxy given to Chromium on the command line** (`--proxy-server` and its kin) carries the nodes too, unless the whole browser is on
  the tunnel.
- **A proxy that refuses.** A refused `CONNECT` is a refused connection at once. A port other than 443 that is refused three times in a
  row is not asked for again for five minutes, so a proxy that carries the web alone is not asked for hundreds of peers' ports.
- **A proxy that asks for a sign-in** is given the person's answer for it; the node stops, with that as the reason its card and the page
  give, when there is none or it asks for a kind the node cannot give ([`ADR-0128`](ADR-0128-a-proxy-that-asks-for-a-sign-in-is-answered-once-by-the-person-and-the-answer-goes-to-that-proxy-alone.md)).
- **A Tor on this computer that the system names as its proxy** gets a sign-in of the node's own, so its circuits are not the pages'.

## Context

With any proxy set in the system a node did not start, because its sockets would have gone around it (T20). Whole populations use
one: company networks, and VPN programs that set a "system proxy" where the internet is filtered. An IPFS or Swarm page then
showed an error and an offer of public gateways, never the site.

## Alternatives considered

- **A SOCKS5 or HTTP listener in main that carries the nodes.** It would reuse the tunnel's path unchanged. Rejected: one more
  listener on loopback with a secret to keep from pages and programs, and every byte of up to 300 peers passing through the
  thread that draws the interface. The process already holds the sockets when there is no proxy; what it lacked was the answer.
- **One answer for all of a node's connections**, taken for an ordinary address when it starts. Rejected: a script that sends one
  address elsewhere than the next would be gone around, which is what T20 forbids.
- **Hand the proxy the names, as a browser does.** Rejected: the node reaches public addresses only (T83), and that check needs the
  answers. Cost: a proxy that blocks DNS-over-HTTPS, or refuses a connection by address, leaves the node unable to find its servers.
- **Take the sign-in the person gave Chromium.** Chromium does not hand its credentials out, and asking for them again, or reading a
  saved login for it, is a feature of its own.
- **Leave names to this computer's resolver when DNS-over-HTTPS fails.** Rejected behind a proxy: it goes around it (T20).

## Reasoning

The seam that decides what a node may reach is unchanged; what stands behind its four calls is chosen by who answers for the way
out, as it is for the tunnel. The code that speaks to a proxy is one file, `src/broker/route/proxy-upstream.ts`, for the name relay
and the nodes alike.

## Consequences

- Peers see the proxy's address, or the exit behind it, and the proxy sees the addresses of the node's peers and of the servers it
  reads from. It does not see content identifiers, which travel inside encrypted connections.
- Behind a proxy that carries port 443 alone the IPFS node reads from servers on 443 and finds no peer. The Swarm node needs
  peers on other ports, so Swarm pages do not open there.
- A script is run with the addresses a node dials and with its servers' and peers' host names, as every page load runs it with a site's.
- For about two seconds after a proxy is turned on, until the mirror sees it, a node that runs without one keeps its connections. The
  mirror sees it from Chromium's own answer, which it goes on asking for while a read of the settings is under way, so a read that takes
  a minute (PowerShell in place of a blocked `reg.exe`) does not delay it. For a script that leaves ordinary addresses alone, and for a
  script that gives way to other settings, it is until the settings are read again, thirty seconds and that read at most: a script's own
  answers may differ each time and show nothing. The settings are also read as each node starts without a proxy.
- Where the settings are read slowly, a proxy that comes ends the connections of a node twice: when Chromium's answer shows it, and when
  the read says what the settings are, since an exception may have been edited in between.
- The IPFS node's own resolver may ask `1.1.1.1`, through the proxy and in plain text, for a host a peer's record names, whatever it is.

## Reversibility

- **Cost to reverse:** cheap. Refusing a node when `systemUsesProxy` says yes restores the earlier behaviour.
- **What would make us revisit:** company proxies that block DNS-over-HTTPS or connections by address in numbers that make asking the
  proxy by name worth a rule of its own.
