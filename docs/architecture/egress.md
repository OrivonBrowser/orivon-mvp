# Egress: every file that can reach the network, and how it takes the tunnel

**What this page is.** The table of every file in `src/` that opens a socket, resolves a name, makes an HTTP
request or points a session at a proxy, with what it reaches, what it is for, and how it takes the tunnel (the
per-app route of [`ADR-0080`](../decisions/ADR-0080-an-installed-app-can-send-everything-through-one-proxy.md),
threat [T84](security-model.md)). `npm run check:egress` fails CI when a file the scan finds is not a row here, and
when a row names a file that is gone, so a path around the tunnel cannot be added without this page saying so.
The browser-wide setting `network.tunnel.everywhere` ([`ADR-0084`](../decisions/ADR-0084-the-tunnel-can-carry-the-whole-browser-and-a-website-with-an-entry-lives-in-one-of-two-shared-profiles.md))
takes every path marked *tunnelled while the whole browser is on it* through the tunnel, or stops it.

**What the scan finds.** A file that imports `net`, `tls`, `http`, `https`, `http2`, `dgram` or `dns` (with or
without `node:`; a type-only import does not count), the `socks` package or the broker's socket adapters
(`src/broker/adapters/`), calls Electron's `net.request` or `net.fetch`, a session's `fetch`, any `setProxy`, or
`globalThis.fetch`; calls the global `fetch` without declaring one of its own, or falls back to it; or constructs a
`WebSocket`, `EventSource` or `XMLHttpRequest`. Code that runs in a page or a worker (`src/renderer/`,
`src/preload/`) is not scanned for `fetch`, since its `fetch` is the page's own and rides the page's session. A row may not name a file that is gone or that the scan no longer matches.

**The last column** says one of these:

- **Loopback.** Never leaves this computer.
- **Routed.** Takes the route of the app or website it works for, with the name unresolved here, and is refused or stopped
  when the route is down.
- **The tunnel's own way in.** Connects to the tunnel's SOCKS5 address, the person's own or the Nym host's loopback
  port, the one place a connection from the browser is direct by definition.
- **The tunnel's own way out.** Nym's own connections to its directory and gateways, made by the Nym host. They are
  direct by definition, since they are the tunnel; they show this computer's address to Nym's gateways, and a system
  proxy stops the host from starting, so they never go around one. That check asks the system's proxy, never the tunnel's front on the default session, so they stay direct (and Nym can start) while the whole browser is on the tunnel.
- **Tunnelled while the whole browser is on it.** With `network.tunnel.everywhere` on, the request goes through the
  tunnel (a request made with `net.request` that signs in to the shared front itself, or a session pointed at the
  front) or does not happen; an origin the person set to off is asked for on the system's proxy instead. With the
  setting off it is *not routed*.
- **Not routed.** Goes direct, or through whatever proxy the system gives the default session. An unrouted app
  or a website keeps this too.

A routed origin is an installed app or a website whose entry is a tunnel (Nym, or the person's proxy; a website lives in
that tunnel's profile), or, while the whole browser is on a tunnel, any app or website with no entry of its own, which goes
through the tunnel chosen in Settings ([`ADR-0089`](../decisions/ADR-0089-each-website-and-app-picks-its-own-tunnel-and-an-installed-apps-tunnel-is-set-as-a-websites-is.md),
[`ADR-0082`](../decisions/ADR-0082-a-websites-tunnel-state-is-kept-per-origin-and-a-website-that-differs-from-the-default-has-storage-of-its-own.md),
[`ADR-0084`](../decisions/ADR-0084-the-tunnel-can-carry-the-whole-browser-and-a-website-with-an-entry-lives-in-one-of-two-shared-profiles.md));
every other app and website is *not routed*, except in a tab that carries a tunnel choice: every website opened in that tab,
and in tabs opened from it, runs in that tunnel's profile until the tab closes, and the requests Orivon makes for the tab
(the lookups about the page, the address bar's suggestions) leave by the same tunnel or are not made
([`ADR-0101`](../decisions/ADR-0101-a-tab-can-carry-a-tunnel-choice-that-holds-for-every-website-it-opens.md)).

## The broker's sockets (durable)

| File | Reaches | For | Tunnel |
|---|---|---|---|
| `src/broker/adapters/node-adapters.ts` | Any TCP host:port the broker's checks allow; the system resolver (`resolveHost` and `resolveLookup`, used by the local nodes and the broker's own tests) | An unrouted app's `orivon.net.connect` and `listen`; the local nodes | Not routed. A routed app never gets here: the broker uses the route's provider for it |
| `src/main/privacy/chromium-resolver.ts` | Chromium's resolver (`net.resolveHost`), with the Secure DNS setting applied | The names an unrouted app's `orivon.net.connect`, `connectSecure`, `udp` and `lookup` resolve before the broker's checks and the dial | Not routed. A routed app resolves nothing here: the name goes to its route An onion name is refused before Chromium is asked (`ONION_NEEDS_TOR`), so no resolver hears of it. |
| `src/broker/adapters/dns-classic.ts` | The DNS servers this computer is set to use, over UDP and TCP, and no other host | An unrouted app's `orivon.net.resolve` where Secure DNS names no provider | Not routed: refused for a routed app and behind a system proxy |
| `src/broker/adapters/dns-https.ts` | The person's Secure DNS provider, over the app's route, by name | A routed app's `orivon.net.resolve` | Routed |
| `src/main/privacy/dns-ask.ts` | The person's Secure DNS provider (`quad9.net` or `cloudflare-dns.com`) by Orivon's own request, or this computer's servers | An unrouted app's `orivon.net.resolve` | On the system's proxy while the whole browser is on a tunnel; refused behind a system proxy |
| `src/main/privacy/dns-doh.ts` | The DNS-over-HTTPS server it is handed, by the `fetch` it is handed | The POST of an unrouted app's `orivon.net.resolve` | As `dns-ask.ts`, which hands it both |
| `src/broker/adapters/tls-adapter.ts` | The same hosts, over TLS | An unrouted app's `orivon.net.connectSecure` | Not routed. A routed app reuses its handshake over the route's stream (`routed-secure.ts`) |
| `src/broker/adapters/tls-listen-adapter.ts` | Nothing outbound: it serves TLS on the listener `node-adapters.ts` opens, on loopback or, for a `network` scope, every interface | An unrouted app's `orivon.net.listenSecure` | Not routed. A routed app listens on loopback only, and its clients are on this computer |
| `src/broker/adapters/loopback-answers.ts` | A loopback address of this computer: a TCP connect that sends nothing and is closed at once | Outside Linux, whether a port is already served before a listener for this computer only takes it | Never leaves this computer |
| `src/broker/adapters/tls-anchor.ts` | Nothing: reads the runtime's root certificates and checks signatures | A `connectSecure` that carries a PKCS#12 bundle and reaches an address the grant's check refuses | Never leaves this computer |
| `src/broker/adapters/credential-probe.ts` | Nothing: it builds a TLS context from a bundle or an encrypted key on a worker thread to learn whether it opens in time, with no socket | An app's `orivon.net.connectSecure` or `orivon.net.listenSecure` that carries a PKCS#12 bundle or a passphrase-protected key | Never leaves this computer, so a route has nothing to carry |
| `src/broker/adapters/nat64.ts` | This computer's DNS, for the name `ipv4only.arpa`; a UDP socket connected to `1.1.1.1`, which sends nothing | Learning whether there is a way to IPv4 and, only where there is none, the translator's prefix (RFC 7050) | Not routed: it names no site, and the answer only says how this computer's own connections reach IPv4 |
| `src/broker/adapters/udp-adapter.ts` | Any UDP host:port the checks allow | An unrouted app's `orivon.net.udp`; the local nodes' DNS datagrams | Not routed. A routed app's socket is loopback-only and its other datagrams go through the route |
| `src/broker/capabilities/net-udp-route.ts` | Nothing: uses only `isIP` | A routed app's UDP socket decides which datagrams go through the route | Loopback |
| `src/broker/route/deadline.ts` | Nothing: uses only a timeout constant | One deadline over opening a routed connection | Loopback |
| `src/broker/route/routed-socket.ts` | The destination the app named, through its route | A routed app's `orivon.net.connect` | Routed |
| `src/broker/route/proxy-upstream.ts` | The proxy the system names for a connection (HTTP, HTTPS, SOCKS5 or SOCKS4; its own host name is looked up on this computer) and, through it, one host; for a first `DIRECT` answer, the address itself | One connection of the name relay, by address, so that the proxy is asked for no name; one connection of a local node, by address, or its DNS-over-HTTPS server's by name | Not routed: the system's proxy, or the address itself where the system sends the connection outside any proxy |
| `src/broker/route/routed-secure.ts` | The destination the app named, through its route, over TLS | A routed app's `orivon.net.connectSecure` | Routed |
| `src/broker/route/socks5.ts` | The tunnel's SOCKS5 address: the person's, or the Nym host's loopback port (TCP, and the UDP relay it names; the datagram socket is bound first and its port declared in the request) | The route provider every routed path uses | The tunnel's own way in |
| `src/broker/route/socks5-probe.ts` | The person's SOCKS5 address | The Settings page's Test of an address: the greeting only, no stream. The Test of Nym opens one stream to a name through Nym's host instead (`src/main/route/nym-subsystem.ts`, through `socks5.ts`) | The tunnel's own way in |
| `src/broker/transport/ipc.ts` | Through the adapters above | Gives the broker its dial, TLS, UDP, listen and resolve functions, and the question "does a proxy apply?" (T20), asked of a session that only follows the system, never of the default session | Not routed for an unrouted app, which is refused unless the system has no proxy for the destination; a routed app is not asked. An app set to off while the whole browser is on the tunnel is such an app: its answer is the system's |

## The loader: apps, their files and the third parties they load

| File | Reaches | For | Tunnel |
|---|---|---|---|
| `src/loader/electron/fetch.ts` | The address of an app: its manifest, bundle and update, over `https`; `.eth` and IPFS addresses through the verifier's loopback server | Installing, loading and checking an app | Tunnelled while the whole browser is on it: `net.request` in the default session, which is then the tunnel's, signing in to its front, with no name resolved here, after the sessions follow the setting (bounded wait, then refused); an app set to off goes on the system's proxy. A website with a tunnel of its own is fetched in that tunnel's profile session whatever the browser-wide setting and its tunnel are (its app manifest, its files), with its name resolved at the far end and never here. Not routed otherwise, and a routed app's update check is paused instead. A name the verifier serves is read through the session it would use and refused when that session has a proxy for it ([below](#names-the-verifier-serves-behind-a-proxy-the-system-sets)) |
| `src/loader/electron/request-fetch.ts` | Whatever the caller asks for, with `net.request`, through the session it is handed, or the process's own network context in a utility process | One `fetch` that signs in to the tunnel's front itself, and to the system's proxy with what the person gave for it (T95; `src/main/auth/proxy-trial.ts` makes the one request that tries a new answer, a `HEAD` of a server that proxy already carries, in the session that only follows the system), because `net.fetch` and `Session.fetch` raise no `login` event for a request without web contents | The way Orivon's own requests, the verifier host and the Reader view's pictures take the tunnel: the Reader fetches in the source tab's session, so a picture is routed in a temporary routed tab, a tunnel-profile tab and the default session while the whole browser is on the tunnel, and not routed otherwise; it reaches only where its caller points it |
| `src/loader/reach/reach.ts` | The `https` hosts an app is granted (images, fonts, media, workers, `fetch`), by Node `https` with no session | The third-party requests an app's pages make; a web context's `https` | Routed: for a routed app the connection is TLS over the route's stream with no local name lookup. Not routed otherwise, after the T12 address check |

## The main process

| File | Reaches | For | Tunnel |
|---|---|---|---|
| `src/main/browsing/favicon-fetch.ts` | The site a tab shows, and the host that holds its icon | A tab's icon, fetched by main | Routed for a routed app, a website with its tunnel on (its profile's or the default session's), a temporary routed tab (the lookup session), or a page a tab with a tunnel choice shows or is loading (that tunnel's profile session, ahead of the website's own entry). A website set to off while the whole browser is on the tunnel is looked up about on the system's proxy; not routed otherwise. An icon at an onion address is fetched only for a routed page, whose route sends the name on unresolved or refuses it; for any other page it is not fetched and its name is not looked up. While the name relay runs, a page with no route and no tunnel has its icon read through a pinned endpoint (`name-relay/pinned-endpoint.ts`): the relay looks the host up, the address is checked, and the read goes to that address only, again for each redirect's host; with the switch off no icon takes this path. A page whose host the verifier serves is not fetched when the session would send that host to a proxy ([below](#names-the-verifier-serves-behind-a-proxy-the-system-sets)). |
| `src/main/browsing/score-provider-client.ts` | The Web3 Score provider the person chose | The page's judged level, by hash bucket | Routed for a routed app's, a tunnelled website's or a tunnel-choice tab's page (`fetchThroughRoute`; with the whole browser on the tunnel the Web3 reads that cannot go through a session ride the verifier host's tunnelled fetch). A website set to off while the whole browser is on the tunnel is asked about on the system's proxy; a lookup about no origin (an install, an update check) follows the default, through the tunnel while the whole browser is on it (`ownFetch`). Not routed otherwise. A provider at a host the verifier serves is refused when the session would send it to a proxy ([below](#names-the-verifier-serves-behind-a-proxy-the-system-sets)) |
| `src/main/children/child-requests.ts` | What the page that started the child reaches: an app's own session (the pin, and `reach` for a third-party `https`), a website's | The requests of an app's or a website's child processes | Takes the route of the page: the app's, since its session is pointed at the app's front; the tunnel of the profile a website's page runs in, in that profile's session (`net.request`, signing in to its front); the browser's. Not routed otherwise |
| `src/main/consent/grant-prompt-origin.ts` | Nothing: uses only `isIP` | Writing an origin for the permission dialog | Loopback |
| `src/main/dev/local-ddoc.ts` | A loopback address or a developer `.eth` name, in developer mode only | Reading the DDOC file a local origin serves | Loopback |
| `src/main/diagnostics/report-runner.ts` | The usage-statistics server, when the person sends a bug report | Sending the report the person wrote | Tunnelled while the whole browser is on it (`ownFetch`): the report is sent through the tunnel or not at all. Not routed otherwise |
| `src/main/extensions/store-runner.ts` | Google's extension update and download servers, and the icon a Chrome Web Store page names (from the store's and Google's picture hosts only, with no redirect followed), with `net.fetch` and no cookies | The store library's update check, extension download and icon read | Tunnelled while the whole browser is on it (`ownFetch`): the request goes through the tunnel or is not made. Not routed otherwise |
| `src/main/install/app-install-subsystem.ts` | The `https` origin of an app | Reading an app's manifest to ask for its grants without installing it | A website with a tunnel of its own is read in that tunnel's profile session (`ownFetch`) whatever the browser-wide setting says; otherwise tunnelled while the whole browser is on it, or on the system's proxy for an app set to off. Not routed otherwise |
| `src/main/local-files/local-partition.ts` | Nothing: reads a `file:` address | Serving a local file in a tab | Loopback |
| `src/main/omnibox/suggest-net.ts` | The person's search engine's suggestion address | Suggestions while typing in the address bar | Tunnelled while the whole browser is on it (`ownFetch`), and for a window whose active tab carries a tunnel choice, through that tunnel's profile session (`ownFetchForTab`): suggestions come through the tunnel or not at all. An engine whose suggestion host or search site has a tunnel entry of its own is asked through that tunnel. Not routed otherwise |
| `src/main/pages/serve.ts` | The renderer's dev server on loopback, in a source run only | Answering an `orivon://` page in development | Loopback |
| `src/main/route/front.ts` | Listens on `127.0.0.1`; opens streams only through the route's provider | The loopback HTTP proxy Chromium is pointed at for a routed app or website | Routed (this is the tunnel's local end) |
| `src/main/route/dead-end.ts` | Listens on a random `127.0.0.1` port, accepts and closes; reads and sends nothing | The place a session is pointed at to stop it (a session made while the whole browser is on the tunnel, one that could not be pointed, the requests made with no session), so a stopped request fails at once and no other listener on this computer is shown a destination name | Loopback |
| `src/main/route/name-relay/addresses.ts` | Nothing: uses only `isIP` and `BlockList`, to tell an address from a name and an address on a proxy's own machine from one outside it | Choosing which addresses the name relay asks a proxy to connect to | Loopback |
| `src/main/route/name-relay/pinned-endpoint.ts` | Listens on `127.0.0.1` behind a secret of its own; connects only to an address a caller pinned for a host and port, through the proxy the system names for the URL (by address, as `relay-opener.ts` does) or straight to it where the system sends the connection outside any proxy; looks no name up and refuses a host and port nobody pinned | The reads of a caller in main that checks an address first (a tab's icon, a CCIP-Read gateway's check), so the address it cleared is the address connected to | Not routed: the system's proxy, by address, or the address itself. Its challenge is answered by the route controller, so the broker refuses an app's socket to its port (T12). Nothing pins an address while the name relay is inactive: with the switch off, or while no proxy applies, a caller keeps its own lookup and its own road |
| `src/main/route/name-relay/pinned-session.ts` | Nothing of its own: sets one in-memory session's proxy to a pinned endpoint's loopback port | The session a caller in main reads through a pinned endpoint | Loopback: `setProxy` to the endpoint's port only, with no bypass but the names the verifier serves, which a read here never names; the session has no spell checker, which would fetch a dictionary into it as a connection nobody pinned |
| `src/main/route/name-relay/proxied-lookup.ts` | The DNS-over-HTTPS server of the provider the Secure DNS setting names (Quad9 when it names none, or is `off` or `automatic`), through the one proxy the system names for a connection; the request carries the site's name, as a DNS query with no client subnet and no cookie. This computer's own resolver rules and hosts file are read without a packet (`resolveHost` with `localOnly`) | The address of a site's name, for the name relay | Through that proxy and nowhere else: each query is sent from an in-memory session set to that one proxy with no bypass rule and no direct fallback, and a lookup that cannot be made that way is refused, never answered by Chromium's resolver, this computer's DNS, the proxy by name or a second provider. The sessions have no spell checker, which would ask the proxy for a dictionary by name. It is called only while the switch is on and a proxy applies |
| `src/main/route/name-relay/proxy-answer.ts` | Nothing: uses only `isIP` | Reading the system's answer to which proxy applies to a URL | Loopback |
| `src/main/route/name-relay/relay-lookup.ts` | Nothing of its own: uses only `isIP`; the lookups and the system's answer are handed in | The addresses of a site's name for a caller that checks them before it reads, through the proxy the system names for the URL (`proxied-lookup.ts`) or this computer's resolver where the system names none | Through that proxy and nowhere else; a first `DIRECT` answer is looked up on this computer, never a `DIRECT` after a proxy |
| `src/main/route/name-relay/relay-opener.ts` | Nothing of its own: uses only `isIP`; the connection is `proxy-upstream.ts`'s and the lookups are handed in | Opening the upstream for a connection the name relay's listener is asked for | Not routed: the system's proxy, by address (`proxy-upstream.ts`) |
| `src/main/route/proxy-mirror/pac-fetch.ts` | The address of the proxy script the system names (in its settings, or the environment's `auto_proxy`), and only that (`http:` or `https:`, redirects to the same kinds followed), through a session of its own set to `{ mode: 'direct' }`, with no cookies or credentials and nothing cached, at most a megabyte and thirty seconds | Copying the system's proxy script into the sessions that follow the system | Not routed, by design: the script is fetched as the system's own settings would have Chromium fetch it, direct, and the session sets a proxy of its own, so no tunnel, front or system proxy takes the request. It happens only while the settings or the environment name a script; the address and the text reach neither the log nor `orivon://report` |
| `src/main/route/proxy-mirror/read-kde.ts` | Nothing: uses only `isIPv4` and `isIPv6` | Telling an address from a hostname in KDE's proxy exceptions | Loopback |
| `src/main/route/route-controller.ts` | Sets the proxy of an app's or a website's sessions, and of every other session the runtime creates while the whole browser is on the tunnel: the front, or the dead end (the moment a session is made or switched on, before the front is had); also `app.setProxy` for the requests made with no session | Where a session takes the tunnel; it marks a session as changing from before each `setProxy` until the call ends (`proxy-answers.ts`) | Routed (it makes sessions take it) |
| `src/main/route/system-ways.ts` | Nothing: uses only `isIP`. It asks the session that follows the system which proxy applies to a local node's connection, and refuses a name the verifier serves or an onion name before it asks | Which way the system sends each connection of a local node | Loopback |
| `src/main/route/route-subsystem.ts` | Nothing of its own: wires the sessions, `app.setProxy`, the system-proxy session that T20 asks, the system-mirror session that Orivon's direct requests and the lookups about a site set to off use, and the system-check session where a copy of the system's proxy settings is tried (`proxy-mirror/`; it runs `gsettings`, and sets a proxy on the sessions that follow the system only after the check); registers the guard that keeps a name the verifier serves from a proxy the system sets, on every website session | Starting the routes | Routed (it makes the rest take the tunnel) |
| `src/main/self-update/update-check-runner.ts` | GitHub's releases API | Looking for a newer release | Tunnelled while the whole browser is on it (`ownFetch`): the check goes through the tunnel or does not happen. Not routed otherwise |
| `src/main/sessions/web-context-host.ts` | Nothing from the session: its proxy is a port nothing listens on | A web context answers `https` itself (through `reach`), refuses `http` and WebSocket | Takes the app's route through `reach`; the session's proxy only confines it |
| `src/main/settings/proxy-checks.ts` | Nothing: uses only `isIPv6` | Reading a SOCKS5 address | Loopback |
| `src/main/verifier/checkpoint-fetch-net.ts` | The beacon servers of `DEFAULT_ENDPOINTS.checkpointBeaconApis` (`ethereum-beacon-api.publicnode.com`, `lodestar-mainnet.chainsafe.io`), the checkpoint server of `checkpointRootApis` (`mainnet-checkpoint-sync.stakely.io`), and the beacon server the light client bootstraps from: Orivon's, or the one the person set in Settings > Web3 (a request to it asks for the bootstrap of a checkpoint to be used, never for the finalized head; when Orivon's first server gives none, the second is asked for it). When the checkpoint servers put the clock off by more than a day and are not three operators' word, also the root of each of the light client's execution and consensus servers (`OPTIONS`, no body, read for its `Date` header) | Asking for a fresh finalized checkpoint when the release's and the stored one are both past the age limit, as the verifier host starts, or when the beacon server has no bootstrap for the one in use | Tunnelled while the whole browser is on it (`ownFetch`): the request goes through the tunnel or does not happen. Not routed otherwise. **The exception** is the person's beacon server when it is `localhost` or a loopback or private address literal: the request is `local-rpc-fetch.ts`'s, Node sockets that read no proxy setting and never the tunnel's front (T12). An error names the server masked |
| `src/main/privacy/install-privacy-net.ts` | `dns.quad9.net`, with `net.fetch`: one DNS-over-HTTPS question for `example.com` (`quad9-ask.ts`), only while the default Secure DNS choice is on its fallback, at once and then at growing distances | Learning that Quad9 answers again without setting every lookup to depend on it | `ownFetch`: the tunnel while the whole browser is on it, else direct |
| `src/main/verifier/loopback-port.ts` | A free port on loopback | Choosing the port the verifier's server listens on | Loopback |

## Protocols

| File | Reaches | For | Tunnel |
|---|---|---|---|
| `src/protocols/slow-connects.ts` | Nothing: it sets how long Node tries one address of a name before the next, for the process that calls it | A slow line, where Node's 250 ms gave up on every address | It connects to nothing, so nothing leaves this computer by it |
| `src/protocols/local-node/node-net.ts` | Public peers by TCP (among them a circuit relay that a provider's record names, which the node dials to reach a provider that has no direct address; the relay sees this computer's address and the provider's, never the content), DNS resolvers by UDP port 53 (the Swarm node's), through the broker's adapters (a direct node) or through the tunnel (`node-route.ts`); listens on loopback | The local IPFS and Swarm nodes' sockets | Direct while the system has no proxy, unless the whole browser is on the tunnel **and** "Use tunnel to run network nodes" is on. **Behind a proxy the system itself sets** (T20; beside the whole-browser tunnel too) the process is started with `proxied` and each connection goes the way the system sends it, through `node-proxy.ts`. **Routed** when both are on: the process is started with `routed`, its dials, datagrams and name lookups all go through `node-route.ts`, and a node with no route has no network. What a direct node reveals while the tunnel is on is T86 |
| `src/protocols/local-node/name-certificate.ts` | The first address the system resolver gave for a name, TCP 443: one TLS handshake with that name, nothing sent after it, only while DNS-over-HTTPS does not answer the node | Dropping a DNS filter's own server | A direct node only: a tunnelled node has no system resolver, so never calls it |
| `src/protocols/local-node/node-proxy.ts` | The proxy the system names for each connection and, through it, public peers by TCP and the DNS-over-HTTPS endpoints by name; the address itself, and this computer's resolver for a name, only where the system's first answer is `DIRECT`; the node's API listener on loopback | A local node's whole network while the system has a proxy | Not routed: the way the system sends each connection, asked of main (`system-ways.ts`) every time; an answer that does not come is a refusal. No datagram leaves: a DNS question is asked over DNS-over-HTTPS (`dns-datagrams.ts`) |
| `src/protocols/local-node/service.ts` | The node's DNS-over-HTTPS endpoints with the process's own `fetch` (a direct node) or through the tunnel (a routed one); the node's own API on loopback; the adapters above | Running a local node, naming its peers, and waiting for its readiness | As `node-net.ts`: direct, the way the system's proxy settings say, or routed when the whole browser and the setting are both on; loopback for the readiness check |
| `src/protocols/local-node/node-route.ts` | The tunnel's SOCKS5 address (Nym's loopback port, or the person's own address) and, through it, public peers by TCP, resolvers by UDP port 53 and the DNS-over-HTTPS endpoints over TLS; the node's API listener on loopback | A routed local node's whole network: its dials, datagrams and name lookups | **Routed.** Nothing here opens a direct socket or asks the system resolver; a tunnel that is gone refuses every call, and a name DNS-over-HTTPS cannot answer stays unresolved |
| `src/protocols/system-roots.ts` | Nothing: it reads the roots the system's store holds, and has `tls` and `fetch` of the process that asks trust them beside Node's list | A computer where a program inspects HTTPS | It connects to nothing, so nothing leaves this computer by it; each connection it lets verify goes by its own file's route |
| `src/protocols/verifier-host/entry.ts` | Through Electron's `net` in the verifier host: gateways, execution and consensus RPCs, DNS-over-HTTPS, name-service and CCIP-Read hosts, the Swarm and IPFS endpoints | Resolving `.eth` names and reading `ipfs://`, `ipns://` and `bzz://` | Tunnelled while the whole browser is on it: `app.setProxy` points the host at the shared front and the host fetches with `net.request`, signing in itself, resolving no name here; the host restarts when the setting flips, so its direct routes stand down. **The exception** is the Ethereum light client and CCIP-Read when "Use tunnel to run network nodes" is off and no proxy of the system's own applies: they leave through `outside-fetch.ts`'s fetch, outside the tunnel, with the names resolved here by the system's resolver (T86). **The other exception** is a server the light client's config names local (on this computer or the home network): `local-rpc-fetch.ts`'s Node sockets, on every route. A beacon server whose answers this network cuts short is asked for short ones through `outside-fetch.ts`'s fetch, a connection for each, only while neither the tunnel nor a proxy applies. Not routed otherwise: the default proxy only, for every website but one in the tunnel profile. While the name relay runs (it does not in this build), the check of a CCIP-Read host judges the addresses main's relay lookup gives, asked of main for each check in place of the system's resolver (`relayed-addresses.ts`); behind any other proxy, one that this computer's resolver does not know is judged by what DNS-over-HTTPS says through that proxy (`proxied-addresses.ts`); the request itself leaves as the host's other requests do. A tunnel-profile website's fetches never use `net`: they are `routed-fetch.ts`'s |
| `src/protocols/nym-tunnel/dns.ts` | Name lookups of a tunnel as datagrams (type A, then AAAA) sent through that tunnel's own UDP to `8.8.8.8`, with `1.1.1.1` after a quiet spell | The Nym host's SOCKS5 server, for every stream it opens by name | The tunnel's own way out, as `socks-server.ts`: the resolver is reached through Nym and sees the exit, and this computer resolves nothing An onion name never reaches it: `nym-provider.ts` in main refuses one before the tunnel is asked for. |
| `src/protocols/nym-tunnel/module-net.ts` | Nym's directory (`https`) and gateways (`wss`) at public unicast addresses only: every address a name has is checked, at the dial, and any scheme but `https:` is refused (a redirect is followed only to another address that passes the same checks) | The Nym module's `fetch` and `WebSocket`, the only network its process has | The tunnel's own way out |
| `src/protocols/nym-tunnel/service.ts` | Nothing of its own: puts `module-net.ts`'s `fetch` and `WebSocket` in the process's globals for the module | Loading the Nym module | The tunnel's own way out, as `module-net.ts` |
| `src/protocols/nym-tunnel/socks-server.ts` | Listens on `127.0.0.1` behind a secret; opens streams and datagrams only through the Nym module, one tunnel per SOCKS5 user name | The SOCKS5 server the tunnel for apps points at when the choice is Nym | Loopback for the listener (the UDP relay takes datagrams only from the port the client declared, on loopback); every stream and datagram it opens is carried by Nym |
| `src/protocols/verifier-host/direct-fetch.ts` | One gateway or CCIP-Read host at an address pinned in advance, over `https`, with TLS checked against the real name; also the request client `routed-fetch.ts` sends through | The DNS-tamper fallback and the pinned CCIP-Read request | Not routed. It runs only when no proxy applies to the host (T31, T40), so never while the whole browser is on the tunnel, and never for a tunnel-profile website |
| `src/protocols/verifier-host/local-rpc-fetch.ts` | A server the Ethereum light client's config names local, at `localhost` or a loopback, RFC 1918 or unique-local address literal, over `http` or `https` (a certificate is checked as any client checks it), on any port; nothing else (a name, a public or link-local address, a non-canonical spelling, credentials in the address and any other scheme are refused before a socket opens) | The light client's execution and beacon requests, and the clock `OPTIONS` (its own, and main's below), to a server the person runs on this computer or their home network | **Not routed, on purpose, on every route.** Node sockets read no proxy setting and never the tunnel's front, so a request for a home-network address is never carried to a tunnel exit's own network (T12). It follows no redirect, caps an answer's size and idle time, and is reached only through `lane-fetch.ts`'s split, after `allowlisted` has admitted the origin |
| `src/protocols/verifier-host/outside-fetch.ts` | The Ethereum light client's execution and beacon providers (Orivon's, or those main names in their place, on port 443; a local one goes to `local-rpc-fetch.ts` instead) and a CCIP-Read host, at public unicast addresses this process resolves and checks itself, over `https` with TLS checked against the real name (through `direct-fetch.ts`) | The light client and CCIP-Read while the whole browser is on the tunnel and "Use tunnel to run network nodes" is off; and, with neither a tunnel nor a proxy, the short requests to a beacon server whose long answers this network cuts | **Not routed, by the person's choice** (T86). Never used for a tunnel-profile website's content, nor for any other request; absent when a proxy the system itself sets applies, and the light client then follows the tunnel |
| `src/protocols/verifier-host/routed-fetch.ts` | A tunnel profile's front on loopback (one fetch for each tunnel), and through it any gateway, execution or consensus RPC (never one named local, which `lane-fetch.ts` sends to `local-rpc-fetch.ts`), DNS-over-HTTPS, name-service or CCIP-Read host a website's name or files need in that profile, over `https` (plain HTTP in a test build's fixture) | Every fetch the verifier host makes for a website in a tunnel's profile: its IPFS blocks and IPNS records from gateways, its DNSLink, its name's proofs and its CCIP-Read answers | Routed: a `CONNECT` to that tunnel's profile front, which opens the stream through that tunnel with the name unresolved, signing in with the profile's credentials; the tunnel down fails the fetch, and no other way is tried. The local IPFS and Swarm nodes serve such a website only when they would not show its address ("Use tunnel to run network nodes" off, or the nodes themselves in the tunnel), and the Ethereum light client proves its name outside the tunnel when that setting is off; a public gateway is read for it only after the person's yes for that load (T86) |
| `src/protocols/verifier-host/light-client/lane-dispatcher.ts` | Nothing of its own: replaces the host's `globalThis.fetch` with one that sends each light client's requests to that client's own allowlisted fetch (`entry.ts`'s for the shared client, `routed-fetch.ts`'s for the client of each tunnel's websites, every client of which Helios knows by names that resolve nowhere, so no error of Helios can quote an address), while `light-client.ts` beside it removes `WebSocket`; when the person's own execution servers are named, one `eth_chainId` `POST` to each as the client starts, to drop one that is not mainnet; after Helios refuses a sync for a clock behind the chain, or later when the system clock is set or the client stalls while a lead is lent, it sends one `HEAD` to the origin of each server the client already asks, through the same allowlisted fetch, to read their `Date` header | Helios, the Ethereum light client | As `entry.ts` for the shared client; routed for each tunnel's client |
| `src/protocols/verifier-host/serve/server.ts` | Listens on loopback with TLS | The server every protocol host name resolves to | Loopback |

## Statistics

| File | Reaches | For | Tunnel |
|---|---|---|---|
| `src/telemetry/runner.ts` | The usage-statistics server, with the person's consent | The two usage reports | Tunnelled while the whole browser is on it (`ownFetch`): the reports go through the tunnel or are not sent. Not routed otherwise |

## Onion addresses

An onion address (`.onion`, RFC 7686) is carried by the person's own SOCKS5 tunnel and by nothing else, because that tunnel
passes the name on unresolved and a resolver that is asked for one learns which hidden service the person is about to visit
([T89](security-model.md)). Every other way out refuses it before a name is looked up, with the reason in words
(`ONION_NEEDS_TOR`, `src/broker/route/onion.ts`):

| Way out | What it does with an onion address |
|---|---|
| A session's requests (a page, a subresource, a WebSocket, in the default session, a website's profile, an app's session, a temporary routed tab) | `route-subsystem.ts` cancels the request unless the session goes through the person's own SOCKS5 tunnel (`onion-guard.ts`), and the sheet over the tab says why. The embed session and the internal-pages session register their own request listeners and do not take this guard (the last row covers them) |
| A route to Nym (an app's `connect` and datagrams, a page through the front) | `nym-provider.ts` refuses it as `unreachable` before the host is asked for; the Nym host's own lookup is therefore never asked for an onion name |
| Orivon's own requests (`ownFetch`) | Refused unless the request leaves through the tunnel of the person's own SOCKS5 address (`own-requests.ts`) |
| An unrouted app's `orivon.net` | `chromium-resolver.ts` refuses the name before Chromium's resolver is asked |
| A tab icon | `favicon-fetch.ts` fetches an icon at an onion address only for a routed page |
| The verifier host's CCIP-Read and DNSLink lookups | `egress.ts` refuses a CCIP-Read address at an onion name, and `dnslink.ts` asks for no record of one, so neither a resolver nor a DNS-over-HTTPS server hears of the name |
| Any name Chromium would resolve itself, from any session, process or code path | The `--host-resolver-rules` switch ends with clauses that find no onion name (`resolver-rules.ts`), after the rules already given. A request that goes through a proxy is not resolved here at all, so a name sent on to the person's own SOCKS5 tunnel is unaffected. This is the floor under the rows above, and covers the embed session and the internal-pages session, which register their own request listeners and take no guard |

## Names the verifier serves, behind a proxy the system sets

A name the verifier serves (`.eth`, any other top-level domain a protocol serves, and `.orivon`) is answered on this
computer: the resolver rules send it to the verifier's loopback server. Those rules bind Chromium's own resolution
only; a proxy is asked before the resolver is. The default session and a website's own session are given the suffixes as a
bypass at their front when they are on a tunnel; an app's routed session, a temporary routed tab and the requests made with no
session are given the root-dot spelling alone (below), and send the name itself to the front, which is the person's own
tunnel and not the system's proxy. A session that follows the system's proxy cannot
be given a bypass list (`{ mode: 'system' }` takes none), so the proxy would be asked to carry `CONNECT name.eth:443`, would
learn the name, and could answer a plain `http://name.eth/` with a page of its own that loads under the `.eth` address (the
HTTPS-only upgrade leaves these names alone, and no certificate exists to refuse). Three things keep the names from it
([T90](security-model.md)):

- **A proxy of the environment (Linux, no desktop proxy setting).** Before Chromium starts, `src/main/verifier/no-proxy.ts`
  appends `.suffix` for every routed suffix to `no_proxy` and `NO_PROXY`, after whatever the person wrote. Chromium then
  resolves those names direct. A program Orivon starts inherits the variable, including one opened with `openExternal` or
  `openPath`, and asks no proxy about these names either. `no_proxy` does not apply to a proxy found with a script (`auto_proxy`,
  which Chromium reads before the manual variables and which wins over them): that script is copied, as the proxy-script item below says.
- **A manual proxy in GNOME's settings (and the desktops that share them).** `src/main/route/proxy-mirror/` reads the settings
  (`gsettings list-recursively org.gnome.system.proxy`, run without a shell, three seconds at most, its output never logged) and
  sets every session that would follow the system to the same servers and exceptions, plus `*.suffix` for every
  routed suffix in both spellings (`*.eth` and `*.eth.`), so Chromium resolves those names direct, and the root-dot spelling
  (`name.eth.`) fails there as not found, because the resolver rules refuse it. A copy reaches a session only after `orivon-system-check`, a session of the
  mirror's own set to it, answers as `orivon-system-proxy` (Chromium's own answer, never leaving `{ mode: 'system' }`) does for
  two ordinary addresses and up to three the system's exceptions cover; a difference, read again at once, leaves every session
  on `{ mode: 'system' }`. Settings that name detection, cannot be carried exactly or cannot be read stay on it
  too, but a copy already applied outlasts a read that failed, or a check that got no answer, while Chromium's answers for the two
  ordinary addresses are what they were when it passed. The settings are read every thirty seconds and Chromium's answer asked every two.
- **A manual proxy in KDE's settings.** The same copy, read from the `kioslaverc` files Chromium reads (`$HOME/.config`, the
  `XDG_CONFIG_DIRS` below it, or `$KDEHOME/share/config`; a file read of at most a megabyte, three seconds at most, nothing run and
  nothing logged). Its hostname exceptions are turned into the suffix matches Chromium makes of them, since `setProxy` makes none.
  Reversed exceptions and environment-variable names stay on `{ mode: 'system' }`.
- **A manual proxy in Windows' settings.** The same, reading the registry with `%SystemRoot%\System32\reg.exe` (three `query` calls
  run without a shell, three seconds at most, the output never logged): the per-user Internet Settings key, its
  `DefaultConnectionSettings` blob, and the machine policy `ProxySettingsPerUser`, which makes the settings `unsupported`.
  `ProxyServer` and `ProxyOverride` are copied as written, `<local>` included, by the rule Chromium's reader follows
  (`proxy-mirror/README.md`). A proxy found by detection beside a manual one is copied and left to the check.
- **A manual proxy in macOS's settings.** The same copy, read from `/usr/sbin/scutil --proxy` (run without a shell, three seconds at
  most, its output never logged): the web, secure web and SOCKS servers that are switched on, the SOCKS one as SOCKS5, and the
  exceptions as listed, with `<local>` first when "Exclude simple hostnames" is ticked. Automatic discovery alone stays on
  `{ mode: 'system' }`; a script, even beside a manual proxy, is the next item's. Nothing is read or run on other desktops.
- **A proxy script in the system's settings.** GNOME's `autoconfig-url`, KDE's `Proxy Config Script`, Windows' `AutoConfigURL` (or the
  script of the connection blob), macOS's `ProxyAutoConfigURLString` and, on a desktop Chromium reads no proxy settings of its own for,
  the environment's `auto_proxy` (read once, as Chromium reads it) name one. `proxy-mirror/pac-fetch.ts` fetches its text from
  that address alone, and `pac-wrapper.ts` makes of it a script of Orivon's own that answers `DIRECT` for every name the verifier serves
  (any case, any number of root dots) before the system's text runs, and runs that text where it can neither reach that check
  nor replace the function Chromium asks; a text that fails to compile or throws answers `DIRECT`, as Chromium's own session does. The wrapped script
  goes to `orivon-system-check` first and reaches the other sessions only after it answers as `orivon-system-proxy` does for the two ordinary
  addresses; a script whose answers differ at every question, and one that cannot be fetched (no answer, not `http:` or `https:`, over a
  megabyte), leave the sessions on `{ mode: 'system' }`, where the guard decides. The script is fetched again when the settings name
  another address, when Chromium's answers change, and every half hour; Chromium's own session is asked to read it again when the text
  changed (`proxy-mirror/README.md`).
- **Any session that follows the system.** `src/main/route/verifier-name-guard.ts` is registered on the default session and
  on every website session the runtime announces (`forEachWebsiteSession`: the tunnel, proxy and direct profiles and a
  temporary routed tab), through the shared request owner, for `http`, `https`, `ws` and `wss`: its filter lists the four schemes under
  every host and `namesVerifierHost` selects, so the guard rests on no other handler's filter and on no matcher's treatment of
  trailing dots. A session on a tunnel, or held
  shut, is not the system's to answer for and is skipped; a session whose proxy is being set counts as following the system,
  since the tunnel recorded for it may not be the one it has. For a request to a name the verifier serves, the guard:
  1. waits until no change of the session's proxy is under way (ten seconds at most);
  2. cancels a request for plain `http:` or `ws:` whatever the session says, except for the developer names of a run that
     serves them (`isDevEthName`): the verifier answers TLS only, so such a request never reached a page, and a proxy
     auto-configuration script is shown the whole URL of a plain request, which the question the guard asks (it has no path)
     cannot repeat;
  3. cancels the request without asking when the session is on the system's own config and the system's settings may run code of
     their own (`src/main/route/system-code.ts`): a script (a desktop's, or the environment's `auto_proxy`), automatic detection
     unless the mirror's probe shows it finds none, settings Orivon could not read or carry, a manual proxy (the readers report one
     even where the system also looks for a script beside it), a desktop that gave Chromium no proxy while `auto_proxy` is set, or
     a first read not yet made. Such a session hands every URL it is asked about to
     that code, which can resolve the host it is shown (`dnsResolve`) or send it anywhere, so the name is never put to it. A session
     that holds a copy (a manual proxy, or a wrapped script) is not on the system's own config and is asked in the next step,
     where the copy answers before any text of the system's runs. The probe is Chromium's own answer for two ordinary addresses,
     from a session that stays on the system's config: detection counts as finding no script only while both are `DIRECT` in a
     sample taken after the settings were last read and no more than ten seconds ago; a missing, pending, older or other
     answer counts as code. The mirror publishes what a read found as soon as it comes in, and that the sessions are on the
     system's config before it moves them there, so no session is asked under a status that is behind;
  4. asks `session.resolveProxy` for the origin and cancels the request unless the answer is exactly `DIRECT`. The answer is
     never kept: only asks that overlap share one question, and an answer asked across a change of the session's proxy is
     asked again (three times at most);
  5. cancels the request when the session does not say within fifteen seconds, or when anything in the check throws. A held
     request is never sent.

  The requests Orivon makes itself ask the same question first and fail with the same words: the loader's reads, a tab icon,
  the Web3 Score provider and the fetch of the system-mirror session (`direct-fetch.ts`). So does the session of an app shown
  in a `<webview>`, unless the app is routed. A main-frame load that is cancelled shows a sheet (`load-refusals.ts` holds why):
  one that says the system proxy would have seen the name, one that says Orivon could not tell whether it would (which is what
  a name refused in step 3 says), and one that says the name opens over https only; a line a minute of each kind in the log
  says so too, without the name.

  The question T20 asks about a name the verifier serves (does a system proxy apply, for an unrouted app's `net.lookup` or
  `tcp.connect`) is never put to `orivon-system-proxy`, the session that only follows the system and so would run the system's
  script with the name. It goes to `orivon-system-mirror`, which holds the copy, and fails without asking where that session
  would run the script (`askHolderOfCopy`); a failed question counts as a proxy, so the call is refused. The questions Orivon
  asks `orivon-system-proxy` are about ordinary addresses only: the canary check of the mirror leaves out every address that
  names a host the verifier serves (`proxy-mirror/canaries.ts`), whatever exception of the system's covers it, and the proxy checks of the
  verifier host ask `example.com` and the addresses of the default gateways, none of them a name the verifier serves. For a local
  node main asks about the address, or the host name, of each connection, and refuses a name the verifier serves before it asks. The one
  request made in that session tries a sign-in the person just gave (T95), for a server whose address met the proxy, never such a name.

**Not guarded.** The requests made with no session (`app.setProxy`'s) and those of a utility process are not asked about
beforehand; this build makes none of them for a name the verifier serves. The session that shows a saved local page and an
app's child host are not website sessions, so a name those ask for is not asked about either. A request Orivon makes itself
is asked about at its first address only, so a redirect to such a name from a provider the person chose is not caught at
that hop (a tab icon is, since it follows redirects one by one).

**What remains for `https` and `wss`.** The mirror learns that the system's settings name a script or detection by reading them
(every thirty seconds, and at once when Chromium's answer for an ordinary address changes). Until it has, a session on the system's
own config is still asked, and a script turned on in that time runs with the name; the proxy it names can then learn the name
from `CONNECT name.eth:443`, and holds no certificate that would be accepted for it, so it cannot serve a page under the name. A
session that holds a copy is not asked a script's question for a name: the copy of a script answers `DIRECT` for it before the
system's text runs. A change of a session to the system's config first waits (up to three seconds) for the questions the session is
answering, since Chromium holds one at a time and restarts a pending one under the new config.

Automatic detection that finds no script opens the names, which is the owner's call, since a stock Windows has it ticked and a
network rarely serves a script. What it leaves: a hostile network that serves a detection script answering `DIRECT` for every
address is never noticed by the probe, and the script sees the names; each session runs its own detection, so between two samples
of the probe a session may already have found a script the probe has not seen.

**What this leaves.** Behind settings Orivon cannot copy exactly, a name the verifier serves does not open: a proxy script it
cannot fetch or whose answers differ at every question, automatic detection while the probe does not answer `DIRECT`, KDE settings
with reversed exceptions, settings it could not read, and a manual proxy whose copy did not match Chromium's answers. The name is not put to the system, so it is
refused also where the script or the proxy would have answered `DIRECT`, and the sheet says Orivon could not tell. Turning the
system proxy off, listing the routed suffixes (`*.eth` and the rest) among a manual proxy's exceptions, or turning a tunnel on
opens them. Windows has "Automatically detect settings" ticked in a new installation, which is detection: the names open there
while it finds no script, as on a computer left as it was installed ([`known-limitations.md`](../known-limitations.md)).

## Site names behind a proxy the system sets, looked up through it

Behind a proxy the system sets, Chromium sends the proxy the name (`CONNECT site.example:443`), and the proxy looks it up: the
network of the proxy sees the name, and this computer's own resolver is never asked. With the setting "Look up site addresses in
Orivon, not in your proxy" on (off by default, `privacy.resolveBehindProxy`), Orivon looks the name up itself, through the
proxy, and asks the proxy to connect to the address ([T93](security-model.md), [`ADR-0112`](../decisions/ADR-0112-behind-the-systems-proxy-a-switch-that-is-off-by-default-has-orivon-look-each-site-name-up-through-that-proxy-and-ask-it-for-the-address.md)).

- **What runs.** While the switch is on and a proxy applies (the mirror copied the system's proxy, or the environment names one;
  `relay-switch.ts`), the sessions that follow the system are set to a listener on `127.0.0.1` with a secret of its own
  (`relay-listener.ts`, `front.ts` with an `open`), and each connection it is asked for is opened by `relay-opener.ts`: the
  system is asked which proxy applies to the URL (T20's session, never with a name the verifier serves), the name is looked up
  through that proxy, and the proxy is asked to connect to the address (HTTP and HTTPS `CONNECT <address>:<port>` with `Host:
  <address>:<port>` and nothing else, SOCKS5 and SOCKS4 by address), or to the address itself for a first `DIRECT` answer.
- **The lookup** (`proxied-lookup.ts`): this computer's own resolver rules and hosts file (`resolveHost` with `localOnly`, which
  sends no packet), then a DNS-over-HTTPS query (RFC 8484) to the provider the Secure DNS setting names (Quad9 when it names none,
  or is `off` or `automatic`), sent from an in-memory session set to that one proxy with no bypass and no direct fallback. A name
  that cannot be looked up that way is refused with a word on the sheet (`not-found`, `no-answer`, `unreachable`, `sign-in`),
  never answered by Chromium's resolver, this computer's DNS, the proxy by name or a second provider.
- **Chromium's own resolver while it runs.** It is held at this computer's DNS and Orivon's Quad9 check stops, so none of
  Chromium's availability probes of a DNS-over-HTTPS server goes to a provider from this computer's address; the Secure DNS
  setting applies again when the relay stops. Pages in the sessions that follow the system get the WebRTC policy
  `disable_non_proxied_udp`, as a routed app's pages do, and `default` again when it stops. The policy is set before the sessions
  are pointed at the relay, because a peer connection reads it when it is made, and the http(s) pages open at that moment are
  loaded again, so no peer connection or worker made before keeps this computer's address (a page that was open before the
  switch, or before a proxy came back, included).
- **What it leaves.** A host the system sends outside the proxy (its exceptions, a script's `DIRECT`) is looked up on this
  computer, as without the switch. A proxy script's own lookups stay the system's. For about two seconds after a proxy is turned on
  the sessions still follow the system. A proxy that asks for a sign-in does not work: the relay does not give the person's answer (T95) to it. Names only
  the proxy can find do not open unless they are among the system's exceptions. A system proxy on a port an anonymity network
  uses is refused. Sites in a tunnel are not affected: they look names up at their far end.
- **Callers in main that check an address** use the relay's lookup while it runs and never this computer's resolver, so a check
  judges the very addresses the relay dials, and a name that answers this computer's resolver and the DNS provider differently
  cannot get a document to a private address through the proxy. A tab's icon and a CCIP-Read gateway are read through a pinned
  endpoint, so the address they cleared is the address connected to. The address check of an embedded page's document, an app
  install's check and its re-check before each asset are made by Chromium after the lookup: the connection goes by name to the
  relay's own listener (never to the proxy by name), which answers from the cache the check filled, so the two agree unless the
  entry expires between them (A286's window). They are pointed at the relay before the sessions are changed, which can take
  seconds, so a check made meanwhile does not ask this computer's DNS. With the relay not running each keeps its own lookup and road.
- **What the report holds.** `browser.nameRelay` is the state, the provider, whether Chromium's resolver is held and one count for
  each refusal word, and the log has a line per state change and at most one a minute per word: never a name, an address, a URL or a
  proxy entry.

[`e2e-relay-system-proxy`](../../test/web3/e2e-relay-system-proxy.test.ts) proves it with a proxy that logs every `CONNECT` and Chromium's net log.

## The root-dot spelling of a name the verifier serves

A name written with the DNS root dot (`vitalik.eth.`) is a host of its own to Chromium. The resolver rule `MAP *.eth` and a
proxy's bypass rule `*.eth` do not match it, and the verifier does not serve it. Left alone, Chromium would look it up with
its own resolver (DNS-over-HTTPS or the system's), or send it to a proxy, a tunnel's front or its far end (`CONNECT
vitalik.eth.:443`), and the name would leave this computer ([T92](security-model.md)). Every way out refuses it, and each
rule is generated from the same list of routed suffixes as the rules for the dotless name:

| Way out | What it does with a root-dot name |
|---|---|
| Any name Chromium would resolve itself, from any session, process or code path | The `--host-resolver-rules` switch ends with `MAP *.suffix. ~NOTFOUND` and `MAP *.suffix..* ~NOTFOUND` for every routed suffix (`resolver-rules.ts`), after the rules already given, as for onion names; the second finds a host with more than one trailing dot, an empty label no valid name has. Neither matches the dotless spelling, which keeps `MAP *.suffix` to the verifier. This is the floor under the rows below |
| A session pointed at a front, and the requests made with no session while the whole browser is on a tunnel | The bypass rules carry `*.suffix.` (`rootDotBypass`, and `sharedBypass` and a website's `bypass` in both spellings: `route-subsystem.ts`, `route-controller.ts`), so the name goes direct and fails as not found. An app's routed session, a temporary routed tab and the requests made with no session carry the root-dot spelling alone |
| A front, asked for a root-dot name anyway | `front.ts` answers 403 and never asks the route, however many dots the host ends in: no bypass list names more than one, and Chromium keeps `vitalik.eth..` as a host of its own, so a session that sends it to the front would otherwise hand it to the route's far end |
| A session that follows the system | `namesVerifierHost` names the root-dot spelling too, so the guard above cancels the request while the session's proxy would carry it; a request the proxy answers `DIRECT` for meets the resolver clause, as every one does behind a proxy Orivon copies from the system's settings, whose exceptions carry `*.suffix.`, or whose wrapped script answers `DIRECT` for the name with any number of root dots |
| The verifier host's CCIP-Read fetch | `egress.ts` refuses a CCIP-Read address at a root-dot name (`namesThisComputer`), with or without a proxy and through a tunnel, so neither the system's resolver nor the tunnel's far end is asked |
| A server address typed in Settings, a manifest's host | Refused: a trailing dot is not an address of a server on the internet, and a host with one is not a bare host name |
| An app's `orivon.net` | The broker reads the root dot away and asks Chromium's resolver (`chromium-resolver.ts`), which the clause above covers |
| Orivon's own requests (`request-fetch.ts`, `direct-fetch.ts`, `routed-fetch.ts`, `own-requests.ts`, the loader's reads, a tab icon, the Web3 Score provider) | They go through a session, so the bypass rules and the clause above apply; the ones that ask first whether a proxy would carry a name (`refuseWhenProxySees`) do so for the root-dot spelling too |

[`e2e-eth-root-dot-names`](../../test/web3/e2e-eth-root-dot-names.test.ts) proves it from Chromium's own net log.

## What a page can make this computer send, from a tab in a tunnel

A website's page is in a tunnel when its tab has a tunnel choice or the website has a tunnel of its own: it then runs in that
tunnel's profile ([`ADR-0101`](../decisions/ADR-0101-a-tab-can-carry-a-tunnel-choice-that-holds-for-every-website-it-opens.md)).
How everything below leaves is decided by that session, never by what the tab shows. *Refused* also means: when the tunnel is
down, off or has no address, nothing goes another way.

**What the engine gives a page.** `e2e-tab-tunnel-engine-ways` drives each of these but the last eight.

| Way | Leaves | Because |
|---|---|---|
| The page, its frames, images, fonts, media, forms, `fetch` (also `keepalive`), `EventSource`, `sendBeacon`, `<a ping>`, `preconnect`, `prefetch`, content-policy and other reports | Tunnel | The session is pointed at the tunnel's front, with no direct fallback |
| `WebSocket` | Tunnel; one to a name Orivon serves (`.eth`, `*.ipfs.orivon`) ends on this computer | The same: the front opens it as a stream. No site Orivon serves has a WebSocket, so its server ends one before it looks at the name |
| Speculation rules: a `prefetch` from the page's own site, a `prerender` | Tunnel | They are made in the page's session |
| A `prefetch` from another site by those rules | Not made | The engine makes it apart from the page's session, and makes none while that session has a proxy |
| Dedicated, shared and service workers, one that runs on after its tab included | Tunnel | They run in the profile's session, and no other session's worker serves the page |
| `<link rel="dns-prefetch">` | Refused | Off for the whole browser |
| WebTransport | Refused | The engine opens none in a session with a proxy |
| WebRTC | No datagram; a TURN server over TCP by the tunnel, its name unresolved here | `disable_non_proxied_udp` on every web contents of the session, from its creation |
| A download | Tunnel | It stays in the session it began in |
| Its Retry | Tunnel | The same; once that session is gone, Retry is refused |
| A page on this computer (`localhost`, `127.0.0.1`), as the page itself | **Direct** | It is no website to tunnel and runs in the default session, so whatever it asks of the internet leaves as in any tab |
| A file of this computer typed in the tab | **Direct** | It opens in a tab of its own, in a session of its own, and asks as that does |
| A certificate a server left out of its chain | Not shown | The engine fetches it with a session's proxy by its own design; no test here sees one |
| Location, push messages | Refused | Orivon has no location service and no push service |
| A link that opens a program (`mailto:`) | **The program's own way** | The person is asked each time; the address is handed over |
| A link that opens in an installed app | **The app's own way** | An installed app keeps its own route in any tab |
| Adding an extension from a Chrome Web Store page | Nothing is sent | The page has no function to install with in a tunnel's session: the store is set up in the default one only (`extensions/store-runner.ts`) |

**What `orivon` gives a website's page**, under the grants it holds.

| Way | Leaves | Because |
|---|---|---|
| `net.connect`, `net.connectSecure` | Tunnel, with the name unresolved here | The broker asks for the route of the page's way (`capabilities/net.ts`, `sessions/page-way.ts`) |
| A datagram | Tunnel | Each one asks again, with the way its socket was bound with |
| `net.lookup` | Refused | Neither tunnel resolves names for a page |
| `net.resolve` | Tunnel, to the person's Secure DNS provider; refused when that setting names none | The question takes the page's way (`capabilities/net-resolve.ts`): it is sent as DNS over HTTPS through the tunnel, the provider's name unresolved here, and this computer's DNS servers are never asked it. The same question of a page in no tunnel is another one, asked directly |
| `net.connect` or `net.connectSecure` with a port to leave from (`localPort`) | Refused; to this computer it applies | The tunnel's own port is what the far end sees |
| `net.localAddresses` | Nothing is sent, and none is told | This computer's own addresses are what the tunnel hides. Another page of the website is told none either, while a tab shows it in a tunnel |
| `net.listen`, `net.listenSecure`, `net.udpBind` for the network, in IPv4, IPv6 or both, on one chosen address (`address`) or a shared port (`reuseAddress`) | Refused, whatever address is named | A tunnel gives no address others can reach, and a global IPv6 address is this computer's own. Another page of the website is told of any address that this computer does not have it, while a tab shows it in a tunnel |
| A multicast group and a broadcast (`udp.discovery`): joining, sending, choosing the card | Refused | They reach the local network beside the tunnel, and a socket hears its own multicast, with this computer's address. Refused to another page of the website too, while a tab shows it in a tunnel (`capabilities/net-udp-discovery.ts`) |
| The same for this computer, and a socket to it | Never leaves this computer | No tunnel carries it |
| `web.openContext` | Tunnel | Its requests take the way of the page that opened it, its sockets are cancelled, a page of another way runs no script in it, and it ends with that page and with any change of its route |
| A shown page (`<webview>`, `web.embed`), and all the engine gives it | Tunnel | It runs in a session of that tunnel's; its names are not looked up here |
| A child process: its script, `fetch`, `WebSocket`, every `orivon.*` call | Tunnel | Its requests are made in the profile's session, its host runs in a session of that tunnel's, and its calls carry its page's way |
| `trust.websiteScore` | Tunnel, and nothing for a `.eth` name | The provider is asked through the page's tunnel; no name of the website asked about is proved and no manifest read. A provider at a name Orivon serves, as the default one is, is read as the next table says |
| `fs`, `id`, `secrets`, `app` | Nothing is sent | They work on this computer |

**A name Orivon serves, and the files behind it**, as a page, a file of one, or anything Orivon itself reads of it. The server
that proves names keeps a set of readers for each tunnel. What those may use depends on *Use tunnel to run network nodes*
(`network.tunnel.nodes`), which is **off by default**
([`ADR-0087`](../decisions/ADR-0087-the-nodes-follow-the-tunnel-only-when-the-person-asks-and-no-gateway-is-read-without-the-persons-yes.md), T86).

| What | Setting off | Setting on |
|---|---|---|
| The proof of a `.eth` name | **Direct**: the light client every website shares; the Ethereum servers see this computer's address and the name | Tunnel, by a light client of that tunnel's own |
| An answer the name keeps off the chain (CCIP-Read) | **Direct**: the server the name's owner chose sees this computer's address and the name | Tunnel |
| A DNSLink name (`ipns://` and a domain), and an IPNS record a lookup service is asked for | Tunnel | Tunnel |
| Files on IPFS, and an IPNS record the network is asked for | **Direct**: the local node; its peers see this computer's address and what it asks for | Refused, unless the nodes run through this very tunnel |
| Files on Swarm | **Direct**, as IPFS | Refused, unless the nodes run through this very tunnel |
| IPFS through public gateways, chosen in Settings or on the error page for one load | Tunnel | Tunnel |

The light client every website shares starts with the first page any tab opens at such a name or address, a tab in a tunnel
included and whatever the setting says. It follows the chain's head **directly** (as `ADR-0087` says while the whole browser is on
a tunnel) and names no website.

**What Orivon asks because of the page**: its icon, Web3 Score (that of an app's update too) and app manifest leave by the tunnel
the website was last opened through, also after the tab has gone elsewhere, or are not asked; once no tunnel's tab shows it and a
direct one does, they go as that one does. The icon of a page, a score it asks for and the files kept for a visit follow that page
alone (`route/read-way.ts`), so a page in no tunnel beside one of the same website that is in one has them asked directly. The
proof of its name and the files of an app it keeps follow the table above.

**An `https` website the person lets in as an app** is an installed app from the yes on, and no longer a website of the tab: its
pages, the files it keeps and its update checks take the app's own route, which is **none** until the person gives it one. What
Orivon read of it before the question went by the tab's tunnel. An app at a name Orivon serves stays a website of the tab.

**What is told on this computer.** An extension that may read history hears of every address a tab opens (`chrome.history.onVisited`),
in each of its copies: the copy of the default session hears of a tunnel tab's too, and its own requests are **direct**.

A website with a page in a tunnel and another in a direct tab has both: the direct page sends directly, and the two can share
what they know, since files, keys and grants belong to the website.

## What the scan cannot see

- **Chromium's own network stack.** Pages, their subresources, WebSocket, WebRTC, service workers and extensions do
  not appear above: they take the proxy of the session they run in. A routed app's sessions, the tunnel profile and a
  temporary routed tab point at a front; the default session and every other session the runtime creates do too while the
  whole browser is on the tunnel (a session is stopped when it is made, on the dead end, and then pointed at the shared front,
  unless its maker claims it: a web context confines itself harder; every session that registers through the shared request owner also refuses the main-frame load of a
  website that belongs in another session). The direct profile and the session that asks what the system's
  proxy is stay on the system's. The person's extensions are part of this: a copy of each runs in the default session, one in
  the tunnel profile and one in the direct profile, and each copy's requests (its background page, its worker, a blocker's
  list updates, a popup) take the proxy of the session it runs in. The tunnel profile's copies are always tunnelled. The direct
  profile's copies are loaded only while a website the person left out of the tunnel is open in it and removed when the last
  one closes, so with the whole browser on the tunnel no extension makes a direct request while no such website is open. The
  engine also makes requests of its own with no web contents (the spellcheck
  dictionary download is one); those take the default proxy, and whether `app.setProxy` reaches them is not measured:
  Step 0 measured the requests a utility process makes with `net`, not the engine's own.
- **A program Orivon starts.** Anything a spawned process dials is that process's own business.
- **Code that passes `fetch` in.** The gateways, IPFS, Swarm and ENS readers and the loader's bundle reader receive a
  `fetch`; the file that builds it is the row above (`entry.ts`, `loader/electron/fetch.ts`).
- **The local nodes' guest code.** What a WebAssembly node does with its sockets goes through `node-net.ts`.
