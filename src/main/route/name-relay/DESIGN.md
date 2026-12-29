# Design notes: main/route/name-relay

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**A lookup that cannot be made through the proxy fails the load; it never falls back.** Whether a lookup fails is the network's
choice, so a fallback to the proxy's own lookup, to this computer's DNS or to a second provider would hand every name back to
whoever made the first fail. The provider is the one the Secure DNS setting names (Quad9 for `off` and `automatic`), and the only
one asked.

**The query is sent from a session of the relay's own, never the system-proxy session or `resolveHost`.** The session that follows
the system could send a query direct when a proxy script says so, and `resolveHost` makes Chromium send its own query straight to
the provider whatever the session's proxy. A session on `fixed_servers` with one proxy and no bypass list has no direct road.

**Through SOCKS4 the server is named by address.** Chromium looks a name up on this computer before a SOCKS4 connection, so the
URL is `https://9.9.9.9/dns-query` (or `https://1.1.1.1/dns-query`), whose certificate lists the address. HTTP, HTTPS and SOCKS5
carry the name to the proxy, which looks up only the DNS server's own name.

**A proxy entry is checked before it becomes proxy rules.** Rules take `;` and `,` between entries and accept `direct://`, so a
host that carried one would add a direct road; only a name or an IP literal and a port are accepted.

**A caller that checks an address pins what it checked.** A check followed by a second lookup is a rebinding: the proxy looks the
name up again and may get another address than the one the caller cleared. So the relay looks the name up once (`relayLookup`),
the caller judges every address it returns, and the pinned endpoint connects to the address the caller pinned, through the proxy
the system names for the URL, as the relay does. The callers are a tab's icon ([`../../browsing/favicon-fetch.ts`](../../browsing/favicon-fetch.ts)),
a CCIP-Read gateway and the page reader ([`../public-read/pinned-road.ts`](../public-read/pinned-road.ts)), which with the relay running
reads a page through a proxy on this computer, a road it refuses while the relay is off. The endpoint is a listener of its own with its own secret and never looks a
name up; a host and port with no pin, or an expired one, is refused (`unpinned`) and nothing is sent. A redirect is a new host
and port, so the caller looks it up and pins it before it follows. Callers switch to this path only while the relay runs: with
the relay inactive each keeps the lookup and the road it has.

**A connection is reported as an address and a road.** `onConnected` gives the host asked for, the port, the address connected to
and the road (`PROXY`, `HTTPS`, `SOCKS5`, `SOCKS` or `DIRECT`), so a developer tool and `orivon://report` can say which way a read
left; a log line or a report text holds counts and these fixed words, never a name, an address, a URL or a proxy entry.

**The connection upstream carries no header but the one a proxy needs.** Chromium's request and its headers (`User-Agent`, cookies and
the rest) travel inside the tunnel, to the site, which is where they belong; the proxy is sent `CONNECT <address>:<port>` and
`Host: <address>:<port>` and nothing else, so it learns neither the site nor the browser from the request. `FrontTarget` therefore
carries no request headers, and a proxy that wants a `User-Agent` on a `CONNECT` does not get one.

## Files, in full

The rows of [README.md](README.md) that say more than what a file is.

| File | What it is |
|---|---|
| `quiet-session.ts` | Takes the spell checker off a session Orivon makes for its own work with no page in it (a lookup session, the pinned one, the sessions that ask the system's proxy a question or copy its settings, the one that fetches a proxy script), before its first request: Electron would otherwise fetch a dictionary into it from a fixed host, through the proxy by name, through the pinned endpoint as a connection nobody pinned, or from this computer on a direct session |
| `relay-opener.ts` | `front.ts`'s `open`: reads the host from the target's URL (the name Chromium dials and the one the system is asked about, not the text on the request line), refuses a routed or found name first, asks the system's answer, looks the name up through the proxy it will leave by (`proxied-lookup.ts`'s answer: IPv4 first, connecting before IPv6 has answered), goes through the proxies in order, has the lookup forget a name every address of which failed, reports each connection it made (the address and the road), and bounds the connections it carries. A host the table puts on the integration path goes to `integration.open` with the relay's road as its dials: an address the chain gave is dialled by address (`pinned`, and the system is asked about the address's URL), and a name sent to the engine is looked up through the proxy like any name, even under a namespace the verifier claims (`LookupAbout.engine`), or, with `byName`, handed to the proxy as a name. `createRelayCarrier` is that road alone, with no check of the name, for a front that decided already (the bridge's road for every host that is not on the integration path, with `byName` and a `directAddresses` rule that judges the addresses of a host the system sends direct: `../bridge/direct-addresses.ts`); the anonymity check is skipped where nothing is looked up (an address was given, or the name goes to the proxy) |
