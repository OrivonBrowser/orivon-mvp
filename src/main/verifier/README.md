# `src/main/verifier/`: the shell's side of the verifier

**What lives here.** What the main process does for every host a protocol serves (`.eth` names,
`ipfs://` addresses): the resolver rules that send them to the verifier's loopback port, the
certificate check each session applies, starting and restarting the verifier host (and what a request waits for until it listens)
([`../../protocols/verifier-host/`](../../protocols/verifier-host/)), the light client's
checkpoint ([`ADR-0031`](../../../docs/decisions/ADR-0031-helios-is-the-light-client.md)) and its renewal at run time when two of three servers agree ([`ADR-0121`](../../../docs/decisions/ADR-0121-a-run-time-checkpoint-needs-two-of-three-servers-to-name-it-and-none-to-say-otherwise.md)), what the
host verified between runs (IPNS sequences, Swarm feed indexes, and the address scheme each `.eth` name's content was last found under), the per-site partition stamp, the gateway proxy check, the answers to the requests the host hands the shell for a host the shell serves from a copy it keeps ([`shell-responder.ts`](shell-responder.ts), [`shell-serves.ts`](shell-serves.ts)), what the host is told of each local node ([`node-notices.ts`](node-notices.ts)), the addresses it is given for a CCIP-Read check while the name relay runs ([`address-lookup.ts`](address-lookup.ts): the relay's lookup, or none to say the host looks the name up itself), and the
wording of the status and a name's evidence for Settings and the site-info popover, and the light client's failures and syncs as lines of the main process's log and, added up by `eth-report.ts`, as facts of a bug report. Every host is forked through [`host-fork.ts`](../diagnostics/host-fork.ts), so its lines reach that log.
Which Ethereum servers the light client asks is decided here: Orivon's ([`endpoints.ts`](endpoints.ts)), or the ones the person named in Settings > Web3 ([`eth-servers.ts`](eth-servers.ts) reads the three settings; [`eth-servers-source.ts`](eth-servers-source.ts) remembers what the running host was started with, so only a change to the servers restarts it; [`light-client-config.ts`](light-client-config.ts) builds the light client's part of the host's configuration from them, and the one log line that says the person's servers are asked).
The person can switch the light client off in Settings or from the Available networks popup (`web3.lightClient`, read at each
start of the host through `configureVerifier` and applied at once: see below); the environment switch still forces it off
(`lightClientForcedOff`, the one place that reads it), and
[`web3-domain.ts`](web3-domain.ts) is what the Settings page reads.

**Tied to Electron.** [`verifier-subsystem.ts`](verifier-subsystem.ts),
[`local-node-launch.ts`](local-node-launch.ts) and [`checkpoint-fetch-net.ts`](checkpoint-fetch-net.ts) are the files that
import `electron`; the rest are `<name>.ts` decisions ([`../README.md`](../README.md)).

**What it depends on.** [`../diagnostics/host-fork.ts`](../diagnostics/host-fork.ts) (how a utility process is forked, with its output piped to the log), [`../../protocols/`](../../protocols/) (`verifier-host/protocol.ts`,
`verifier-host/swarm-chunk-files.ts`, `builtin.ts`, `resolution/`), [`../dev/eth-resolver.ts`](../dev/eth-resolver.ts),
[`../../broker/`](../../broker/) (`grants/node-ledger-storage.ts`'s atomic write,
`policy/pin.ts`), [`../../loader/fetch/`](../../loader/fetch/) (`verifier-origin.ts`,
`content-root.ts`), [`../../trust/website-level.ts`](../../trust/website-level.ts),
[`../../loader/electron/app-partitions.ts`](../../loader/electron/app-partitions.ts) (the handler each served origin is answered with, and the hearing of that set changing), [`../../loader/fetch/own-read.ts`](../../loader/fetch/own-read.ts) (the secret that marks the shell's own reads), [`../../loader/serve/serve.ts`](../../loader/serve/serve.ts) (the handler's type),
[`../sessions/web-request-owner.ts`](../sessions/web-request-owner.ts), [`../sessions/network-service-runner.ts`](../sessions/network-service-runner.ts) (`network-service-reapply.ts` registers the certificate check and the host's sleep there, to be sent again when Chromium's network service restarts), [`../auth/note-certificate.ts`](../auth/note-certificate.ts) (told which certificate each connection presented, from the verify proc), the top-level
`registry.ts`, `node:fs`, `node:fs/promises`, `node:net`, `node:path`, and `multiformats` (`cid`,
`bases/base36`) for the same IPNS-key shape check `ipfs/ipns.ts` applies, never that file itself
(this directory's own boundary, below).

**What it must never import.** The verifier host's code, as opposed to its protocol types: it
runs in another process, and only [`host-supervisor.ts`](host-supervisor.ts) talks to it. Four files of the host are
the exception, because main and the host must apply one rule: `light-client/endpoint-mask.ts` (the mask every shown address goes
through), `light-client/server-address.ts` (what a server address may be), `local-rpc-fetch.ts` (how a server on this
computer is reached, which `checkpoint-fetch-net.ts` uses for a beacon server of the person's that is local) and
`swarm-chunk-files.ts` (which files in the verifier's directory hold kept Swarm chunks, so that main deletes, when data is
cleared, exactly the files the host names and sweeps; it imports only `node:crypto`). The first three import
nothing else of the host but each other, `direct-fetch.ts` (the Node sockets and pinned lookup that `local-rpc-fetch.ts` is built
on, which imports only Node and the broker's address policy) and the types of `egress.ts`.

**Owner stream.** `ens-ipfs`.

## Design notes

**The checkpoint rule is written twice, on purpose.** [`checkpoint-fetch.ts`](checkpoint-fetch.ts) decides, from the
servers' answers, whether a fresh checkpoint may be used
([`ADR-0121`](../../../docs/decisions/ADR-0121-a-run-time-checkpoint-needs-two-of-three-servers-to-name-it-and-none-to-say-otherwise.md);
each answer is read and waited for in [`checkpoint-answers.ts`](checkpoint-answers.ts)).
`scripts/data/refresh-eth-checkpoint.mjs` applies it when a release's checkpoint is chosen, except that there every
server must answer. A script cannot import TypeScript, so `scripts/data/tests/refresh-eth-checkpoint.test.ts` feeds both
the same answers and compares verdicts and server lists. A change to either rule is a change to both. The renewal starts as the host's configuration is built
(`verifier-subsystem.ts`'s `hostConfig`), and requests held for the host count their time to start from its end
(`listening-gate.ts`'s `hold`), so the servers' time limits are not taken out of the host's.

**A checkpoint the beacon server answers 404 to is given up at once, not when it ages out.** The light client fails with
"could not fetch bootstrap ... status: 404" when the consensus server serves no bootstrap for the root it was given, and
retries the same root for ever. The host classifies that failure where it happens (`helios-errors.ts`'s
`bootstrapMissing`) and sends it as the `bootstrapMissing` field of its failed status; `CheckpointRenewal`'s
`recoverUnserved` then holds the root `chooseForStart` recorded as not to be chosen again in this run, renews with the rule
above (within the wait after a failed attempt, that failure stands; an attempt that leaves no usable checkpoint is a failed
one) and, if the host is running and was started with another root, puts it to sleep and starts it again, so its
configuration is built with the new checkpoint. The stored checkpoint outranks the release's from then on, so the next
run starts from it.

**A `.eth` name is shown by the scheme of the protocol the host chose to load it, and as its plain origin
until then.** The host posts `name-scheme` as soon as a name's records are resolved and a gatherer is chosen
for them, before any content is fetched, and again if a fallback gatherer of another protocol takes over;
a name whose records no gatherer loads posts nothing. `VerifierStore` keeps the answer (`name-schemes.json`,
4096 names, a new answer replacing the old, least recently touched dropped first), `verifier-subsystem.ts`
hands the lookup to `BUILTIN_ADDRESSES.learnSchemes` once at launch, and a changed answer is announced
(`onNameSchemeChange`, in [`name-scheme-events.ts`](name-scheme-events.ts), apart from the subsystem so a
screen can listen without importing Electron). Every window pushes its state again, and the loading screen
words itself again, so an address follows a name learned mid-load or moved to another network. The Settings and
permissions pages run their own copy of the address module, which learns nothing, so they show a `.eth` name as its plain origin. The list is a record of the names visited, so "Clear browsing data" empties it (`forgetNameSchemes`) with the cache and with all history.

Each file's own header covers its rule (one owner of `--host-resolver-rules`, the synchronous
port probe, `.localhost` names to IPv4 loopback so a local-pattern page cannot reach a server on `[::1]`,
the root-dot spelling of a protocol host (`vitalik.eth.`) found by no resolver, since `MAP *.eth` does not match it, fingerprint-only certificates, request deadlines and backoff, the checkpoint's age).
What is here has no other home.

**The names the verifier serves are added to `no_proxy` before Chromium starts.** On Linux with no desktop proxy setting Chromium takes its proxy from `http_proxy`, `https_proxy`, `all_proxy` and `auto_proxy`, and an entry in `no_proxy` makes a host direct for the first three. `auto_proxy` is read before any of them and wins over them, and `no_proxy` does not apply to it (measured in Electron 44.9.3), so `../route/proxy-mirror/` copies its script instead, with the names left out. `verifier-subsystem.ts`'s `beforeReady` appends `.suffix` for every routed suffix to both spellings ([`no-proxy.ts`](no-proxy.ts)): the person's own entries stay first and untouched, a suffix already exempted is not added twice, and a spelling that is unset starts from the other's value so a program that reads only that one keeps the person's list. The leading dot is the form Chromium, curl, Go and Python all read as a suffix, where `*.suffix` is Chromium's own. Children Orivon forks, and what `shell.openExternal` and `openPath` start, inherit the variable; no child process is known to request these names. A desktop, Windows or macOS proxy ignores the environment, and `../route/verifier-name-guard.ts` keeps the names from it ([`egress.md`](../../../docs/architecture/egress.md) section Names the verifier serves, behind a proxy the system sets, says how).

**The partition stamp is on every session that can reach the verifier over Chromium's own
networking, never on one an installed app's own content intercepts.** On the default session it
is `installPartitionStamp`, registered through
[`../sessions/web-request-owner.ts`](../sessions/web-request-owner.ts), LAST among that session's
`onBeforeSendHeaders` handlers so nothing earlier, an extension rule included, can set or remove
the header underneath it. A `webRequest` listener sends its session's requests through Electron's
proxy, and then a redirect a `protocol.handle` handler returns reaches the page with the
redirect's status (`test/app-loading/e2e-served-csp.test.ts` measures it): a cache-served app's own partition
serves its `https` through such a handler (`src/loader/electron/serve.ts`'s `registerAppOrigin`,
for the WHOLE scheme, not only the app's own host), and so does a web context, so a listener there
would break every routed redirect; a request that handler does not itself serve, a third-party
fetch a page inside it makes, is dialled by `src/loader/reach/reach.ts`'s own Node-level `https`,
which cannot resolve a `.eth` name either, so that partition never needs the stamp. An embed guest
(`<webview>`, `persist:embed-` sessions) has no such handler: it shows another site's real
document over Chromium's ordinary networking, so it reaches the verifier exactly as a tab does,
and `src/main/embed/embed-host.ts`'s `configureEmbedSession` installs the identical stamp there,
reusing `partition.ts` rather than copying it.

**The same handler marks the requests of a website in a tunnel's profile.** `installPartitionStamp` is told by `website-sessions.ts` which tunnel a session is the profile of, if any, and sets `x-orivon-route: nym` or `socks5` on every request that session makes to the verifier, or strips the header on every other session (the embed's included), so a page cannot choose a route. The host serves a marked request from protocols that fetch only through that tunnel's profile front (`protocols/verifier-host/README.md`). Main asks the host about a website in a profile with the same mark in its mount and provenance requests (`routeOf`), and hands it the front of each tunnel's profile when it starts (`host-proxy.ts`).

**The host runs only while `.eth` or an address is in use.** [`host-lifecycle.ts`](host-lifecycle.ts) starts it on the
first request to a host the verifier serves, or when the address bar's text names one
([`verifier-access.ts`](verifier-access.ts)'s `prewarmVerifier`, called from the omnibox), and puts it to sleep through
`HostSupervisor.idle()` once no tab shows a verifier-served origin
([`tab-on-verified-origin.ts`](tab-on-verified-origin.ts); an installed app served from its pin does not count) and nothing has asked for it for ten minutes. `idle()` is not
`stop()`: it counts as no crash, shows no failure, restarts nothing, and a later `start()` forks a fresh process after the
old one has exited. The light client refreshes the stored checkpoint only while it runs, and refuses one older than
fourteen days, so two minutes after launch a newest checkpoint older than seven days starts the host once; the idle wait
ends that run. With the light client switched off, or in a private session, whose checkpoint is thrown away at its
end, nothing starts at launch. The partition stamp and the listening gate
stay registered on the default session whatever the host is doing: they are also what keeps `net.fetch` from crashing a
session that holds an extension's network permission ([`../extensions/README.md`](../extensions/README.md)).

**A request for a host the shell serves from a copy it keeps is answered by the shell, with the handler its partition uses.** An allowed app is served
by a handler (its pinned files, or the verifier read live under a check: [`../../loader/electron/README.md`](../../loader/electron/README.md)), and
`app-partitions.ts` keeps `origin -> handler`. The host is told which of those origins it answers at all (`shell-serves.ts`'s `relayableOrigins`: `https:`, the default port, a host a
protocol serves): in its configuration as it starts (`HostConfig.shell`), by a `shell-serves` message holding the whole set on every change and when the host reports it listens
(before the held requests are let go), so a restart or a change in the gap loses nothing. The message carries a count and the host answers `shell-serves-applied` with it once the set is in force; `shell-serves.ts`'s `servedKnownToHost` resolves then (or at once when no host runs, which reads the set from its configuration when it starts), and the settling of an origin waits for it (`../sessions/worker-settle.ts`). A request of any session for such a host reaches the host's server through the resolver rules, which hands it to main as a
`relay-request` when it is the site's own: the page the stamp names is the site's, or no page started it and the browser marked it `Sec-Fetch-Site` none or same-origin, or it is a top-level navigation from any site; a tunnel profile's request counts as any other (another site's page asking for the host gets the verifier's answer, so it cannot time the host to learn the app is kept) ([`../../protocols/verifier-host/serve/README.md`](../../protocols/verifier-host/serve/README.md)); [`shell-responder.ts`](shell-responder.ts) builds a `Request` from it (method,
address, headers; no body), calls `servingHandlerFor(origin)` with the origin of the address, and sends the `Response` back as a `relay-head`, the body in pieces of at most
`RELAY_CHUNK_BYTES` (each a buffer of its own, because a view would be cloned with the whole buffer behind it) and a `relay-end`. A `Response.error()`, a handler that throws and a body that fails after its head
are a `relay-error` that says only that the shell could not answer (what failed is logged here, since the host's log reaches bug reports), which fails the client's load; an origin the shell no longer serves is answered `404` as the retired partition's refusal is. The window: at most `RELAY_WINDOW_BYTES` are sent that the host has not
reported written (`relay-wrote`, sent when the socket took a piece), per request, so a large file waits in the handler's own stream and never in the host's memory; a piece larger than what is left of the window waits for it to empty rather than
for ever. A `relay-abort` (the client left) aborts the `Request`'s signal and cancels the handler's body; `HostSupervisor`'s `abandoned` event does the same for every request when the host exits or sleeps. At most
`MAX_RELAYS` requests are answered at once. **A loop is cut by a secret that a page cannot send.** A handler that reads from the verifier (a live-served app) makes its reads with `loader/fetch/own-read.ts`'s mark, `x-orivon-own-read`, whose value is a
random secret of this run that only main and the host it starts hold (`HostConfig.shell.ownReadToken`); the host never hands a request carrying it to the shell. `netFetch` (every install, update check and live-served read) and `fetchFromVerifier` add it, as do the
favicon fetch and the Web3 Score provider reads (`../browsing/`), so a read main makes about a site is answered by the verifier whether or not an app is served at that name. The one exception is an icon at the page's own origin when the shell keeps that site: it carries no mark, and the handler of the copy answers it, as the partition's handler did before the app ran in the shared session. The mark is added to a request for a host a protocol serves and to no other, so the secret reaches no server
but the verifier's. The `expect-leaf` and `content-root` headers cannot do this job: a live read carries the first only for a file the declared tree lists and the second only once the version is known, and a page can send either.

**An allowed app whose host the host answers runs in the shared session, served through this relay** (`../shell/app-session.ts`'s `runsAsWebsite`, `ADR-0108`). The tab, its extensions, its tunnel setting and its site data are a website's; the page's `window.orivon` and grants come from the grants held for its origin and from `../sessions/session-attribution.ts`, which expects the shared session for it. A site with a tunnel entry of its own runs in that entry's profile session, as a website does, and its request is handed to the shell whether the app is served from its pin or still read live: `fetchFromVerifier` makes the live handler's reads in that profile's session, which stamps the route of its tunnel on them, so the verifier reads and proves the name through that tunnel. A temporary session opened for a tab's tunnel choice is announced with its tunnel (`../route/temporary-routes.ts`), so the stamp marks its pages' requests as tunnelled.

**A document is the app's only if the shell answered it.** The host marks each response it relayed with `x-orivon-shell-answered: 1` (and takes any such header out of what the shell sent, and writes none on an answer of its own, so a gateway or a network page cannot send it, and the extension dispatch and the declarative rules refuse to add, change or remove any `x-orivon-*` header of a request or a response: `../extensions/web-request/protected-headers.ts`). [`partition-stamp.ts`](partition-stamp.ts)'s `installShellAnswerWatch` notes, per page of each website session, whether the main-frame response of its document carried the mark and was not read from the HTTP cache; it reads the mark where the headers arrive, before any extension's change (the first handler of the response hook, keyed by the request id), not from the headers the response started with; `../sessions/session-attribution.ts` takes that note once when the document commits (`../sessions/shell-answered.ts`), and a navigation that starts forgets it. A page the app's own service worker answers reaches no web-request hook and has no mark: it is attributed through the preload's report of a controlling worker instead (`ADR-0113`), which is sound because [`partition-stamp.ts`](partition-stamp.ts)'s `installWorkerScriptGuard` cancels, in every website session, a worker script (a `script` request with no page behind it) of a served origin whose response carries no mark, from the moment the serving is prepared (`../sessions/app-workers.ts`), so a worker at that origin got its scripts from the shell's handler; a script that does carry it waits until the origin has settled (`../sessions/worker-settle.ts`), and is cancelled if the origin cannot; a request another origin issued (a worker of another site importing a script from the served origin, when Electron names the initiator) registers nothing there and is let go. The announcement of what the shell serves reaches the host separately from the shell's own registry, and a document can load in the gap: the host answers it from the network, it has no mark, and it gets no grants. A test build can hold the announcement back and release it (`test-seam.ts`'s `exposeServedHold`) to show that.

**The session keeps a relayed request out of its HTTP cache, and no other.** [`partition-stamp.ts`](partition-stamp.ts) adds `If-Match: *` to a request the host will relay (`shell-serves.ts`'s `isHandedToShell`, the same rule the host applies, read from the headers as stamped: the web-request hook sees the browser's `Sec-Fetch-*` values, measured by `e2e-website-page-never-becomes-the-app`), which makes Chromium neither read nor write its HTTP cache for it. A website's earlier copy of the same address in the shared session then cannot answer the app's request with bytes nothing checked, and a partly stored file is never resumed with a range request that races the handler's own read. The shell's own reads (the install, the keeper, a live handler's read of the verifier) keep the cache's ordinary rules. The first time an app is served live in the shared session, [`../sessions/website-workers.ts`](../sessions/website-workers.ts) removes the service workers and the Cache Storage the origin has there, in every session the website may have run in: they were registered while it was a website and would run unchecked code in the app's phase. The mark that says it was done is removed when the origin stops being served (`app-partitions.ts`'s `onAppOriginRetired`), so the next serving from the pin clears again.

**The host runs for a tab of an app in the shared session.** `../shell/app-session.ts`'s `needsNoVerifierHost` is the rule that lets the host sleep while an installed app's tab is open: only an app served from its pin in a partition of its own needs none. A tab of an app that runs in the shared session keeps the host awake, and its first request waits at the listening gate like any web3 tab's, so a sleeping host starts and has been told the served set before the request is let go.

**A request to a host the verifier serves waits until the host listens.** The host forks, reads its config and binds, so a
request that finds it asleep would reach a closed port and leave the tab on the connection-refused page, for good.
[`listening-gate.ts`](listening-gate.ts) is the wait: an `onBeforeRequest` handler on the default
session starts the host at once if it is not running, then holds the request until the host
listens, reports it cannot serve, or `LISTEN_WAIT_MS` passes. The bound is about three times the
slowest start measured, so a host that never answers still ends in the ordinary error. A restart
a fork again after a crash and a wake after sleep hold requests again; a hold taken while a request is already
counting its bound holds that request too, since a restarted host is configured only once the old one has exited. `verifierContentAddress` waits the same way for a cache-served origin. An
embed guest's session starts the host and waits for it from its own handler
([`../embed/embed-host.ts`](../embed/embed-host.ts)).

**A failed renewal restarts nothing.** A running host with no usable checkpoint is kept: the servers are asked from the
shell (`checkpoint-renewal.ts`'s `renewForHost`), a page of a name the light client proves waits for the answer at the
gate (an address does not), and the host is restarted only when that gave it a checkpoint to start from. Otherwise it is
sent the new reason and the time of the next attempt (`light-client-off`), which its error page reloads after. So the
servers are asked on their schedule while a tab shows that page, and not at all with no tab waiting.

**A load the host's going away cut is made again** ([`cut-loads.ts`](cut-loads.ts)). A tab left on Chromium's own error
page, because the host was put to sleep, restarted or crashed under its load, reloads once for that, and three times in a
row at most until a page commits. Only a `GET` is sent again. A subresource that was cut stays failed, as with any server.

**The first request to a host connects alone, and the rest wait for its TLS session.** Chromium verifies the run's
self-signed certificate on every full handshake. Of several connections opened at once to a host with no TLS session
yet, a handshake that starts after the first one's verification job ended and before the shell's verify proc answered
for it is refused with `ERR_CERT_AUTHORITY_INVALID`, and the proc is never asked about that socket (a net log shows
the refused socket bound to no verification job, its siblings accepted). A page that pulls a stylesheet, images and
fetches from a `.eth` name no tab has opened therefore loses some of them, at random. A resumed handshake is not
verified, so [`first-contact.ts`](first-contact.ts) (wired to each session by [`first-contact-sessions.ts`](first-contact-sessions.ts)) lets the first request to each host go on and holds the others,
in the listening gate's handler, until the certificate has been accepted (plus `SESSION_KEPT_MS`, for the server's
session ticket to arrive), the first response begins, or three seconds pass. After that the host goes unheld for two
minutes, less than the verifier's 300 s session lifetime. The state is per session, because Chromium keeps TLS
sessions per session, and each start of the host process forgets it, because the new certificate invalidates every
kept session. An embed guest's session is not covered. Making Chromium accept the certificate itself (an
`--ignore-certificate-errors-spki-list` entry for the run's key, which main would have to generate and hand to the
host) would end the race for good, and is a change to the certificate check.

**The certificate check goes on every session, through `session-created`.** A partition without
it cannot load any host the verifier serves. A network service that restarts starts without it, so the check goes on each
session again when that session's own context answers, and the host is put to sleep, so its next request starts one (its own `net`
context ended with the old service; the IPFS and Swarm nodes stop with it and start again at their next ask); requests wait meanwhile ([`../sessions/README.md`](../sessions/README.md), the network service's design note).

**The proxy check runs in main, not in the host** ([`proxy-check.ts`](proxy-check.ts), asked by [`host-proxy.ts`](host-proxy.ts), which also hands the host the tunnel's front while the whole browser is on the tunnel, and the tunnel profile's front for the fetches of a website in that profile). It needs
`app.resolveProxy`, and a `utilityProcess` has no `session` to ask. It runs once per host start,
per gateway, since a PAC script can answer differently per URL.

**`verifierServesName` says whether a `.eth` name would load in this run.** [`verifier-access.ts`](verifier-access.ts) answers it
from what `verifier-subsystem.ts` provides: true for a developer-mode name, a test-build fixture, or while the light client can
start from a usable checkpoint; false with the light client off or unable to start, and before anything has provided it. A
feature that sends a person to a `.eth` name, such as [`eth-gateway-rule.ts`](../eth-gateway/eth-gateway-rule.ts), asks it
first, so it never replaces an address that works with one that cannot load.

**A local node runs on demand, beside the verifier host and under the same idle rule.** There are two kinds, the
Swarm node and the IPFS node: [`local-node-controller.ts`](local-node-controller.ts) starts one when a mount asks
for it (`node-wanted`, by the node's name; [`local-node-subsystem.ts`](local-node-subsystem.ts) is the shared
asking, state and endpoint, and [`swarm-node-subsystem.ts`](swarm-node-subsystem.ts) and
[`ipfs-node-subsystem.ts`](ipfs-node-subsystem.ts) say which kind each is and when a test build serves its content
otherwise; [`local-node-launch.ts`](local-node-launch.ts) holds what every node needs of Electron, and is the file there that
imports `electron`), waits at most twenty seconds for the node to be ready (the Swarm node: eight peers; the IPFS node: its health answers), and answers `ready`, `starting`,
`failed` or `off` with the reason in words. It sleeps when the verifier host does and after ten
minutes with no call, so a call must be made for every mount, not only one that finds no node ready. It does
not start when a proxy the system itself sets is configured (the node's sockets would go around it, T20); with the whole
browser on the tunnel AND "Use tunnel to run network nodes" (`network.tunnel.nodes`, default off) on it
starts through the tunnel instead (`NodeRoute`: the controller asks the tunnel for the node's address before it forks, hands it
over on the node's `route-ask`, and tells the node when the address stops being right), is switched to the other path by
`tunnelDefaultChanged` the moment either setting flips, and is off with the tunnel's reason when the
tunnel cannot carry it
([`ADR-0086`](../../../docs/decisions/ADR-0086-the-local-nodes-run-through-the-tunnel-while-the-whole-browser-does.md),
[`ADR-0087`](../../../docs/decisions/ADR-0087-the-nodes-follow-the-tunnel-only-when-the-person-asks-and-no-gateway-is-read-without-the-persons-yes.md)).
With the setting off a node runs direct beside the whole-browser tunnel, and the proxy question goes to the session that follows the system
alone (`systemProxyFor`), because the default session answers with the tunnel's own front. [`node-route.ts`](node-route.ts) holds the
three answers the rest asks (`nodesRunThroughTunnel`, `nodesMayServeTunnelSites`, `nodesFollowTunnel`); `hostConfig` hands the host
`tunnelSitesReadNodes` and `ethereumOutside` from them. The Ethereum light client follows the same setting: outside the tunnel when it
is off, unless the system sets a proxy of its own. It does not start either when its files are
missing or are not the ones the build pins ([`local-node-artifact.ts`](local-node-artifact.ts), checked once for
each start, a restart included, with the proxy looked at first so nothing is read while one is set; the process
then hashes the bytes it runs itself), or in a build that serves its content from its own endpoints. Both processes are
kept by [`process-supervisor.ts`](process-supervisor.ts): forking, the config handed over, backoff, sleep.
[`host-supervisor.ts`](host-supervisor.ts) adds the verifier host's requests and replies,
[`local-node-supervisor.ts`](local-node-supervisor.ts) a node's reports.

**Where IPFS is read from applies at once.** `ipfsSettingsChanged` stops the IPFS node when `web3.ipfsSource` or
`web3.ipfsLookupService` changes, and its next start reads the routing mode again (the controller's `options`).
Only a change of the source also puts the verifier host to sleep, whose next wake builds `HostConfig` from it (the
lookup service touches only the node's arguments, so the light client, the mounted sites and the Swarm node are
left alone): `ipfsNode` (the node's endpoint) is present only when the person chose the node, and never in a test
build. The host reads from the node; when the node cannot serve a page it fails with the reason and an offer of public gateways, which
the person accepts for one load, and the page then says which served it; Settings'
`ipfsNode` view and the site-info popover's "Loaded from" row repeat it. With the person's standing choice of gateways, no node
is built at all. The lookup service does not restart the
host: the running host is sent `ipfs-lookup` and asks a name service for an IPNS record only while it is allowed.
`forgetNodeData` (clearing cached data or all history) stops the node, deletes its database once the process has
exited, replaces the partition salt (`verifier-store.ts`), puts the verifier host to sleep and, once its process has exited (ten
seconds at most), deletes the Swarm chunk files the host keeps (`forget-node-data.ts`) except those of the salt in force then, which a host
started meanwhile may hold open. Every step is tried even when an earlier one failed, and the first failure is reported at the end.

**The light client, the Swarm node and the process facts apply at once or are read live.** `lightClientSettingChanged` puts the
verifier host to sleep when `web3.lightClient` changes, so its next start builds the config from the new choice; the person's
setting is read at each start (`configureVerifier`), and the environment's force-off still wins. A host that sleeps stops the IPFS
and Swarm nodes with it, as it does after ten idle minutes, and each starts again at the next ask. `swarmSettingChanged` makes the
Swarm node's controller read its `disabled` hook again (`LocalNodeController.reconsider`, which also drops a check under way and
reads the switch again once one ends) and puts the host to sleep too, so nothing mounted from Swarm outlives a switch-off: a node
that must not run is stopped and says why (`SWARM_SWITCHED_OFF`, which also names where to switch it on, and which a bzz:// page
repeats), and one that may run again is asked for as usual, with no refusal remembered. Every supervisor can say its running process (`processInfo`: the
process id and when it was forked), which `../networks/` matches to Electron's metrics. The verifier host counts what it reads from
each node (`node-traffic.ts` in `protocols/verifier-host/`) and posts it at most once a second while the node is read; main keeps
the last figures and folds a host's bytes into the session's total when the host sleeps (`nodeTraffic`).

**[`kept-provenance.ts`](kept-provenance.ts) keeps what the verifier last proved about a site, so a failure to look is not read as evidence.**
`verifierNameEvidence` asks the host for the site's mount; the host forgets a mount ten minutes after it was proved,
whenever it sleeps or restarts (an idle host, a tunnel or IPFS-source change, a light-client or Swarm switch, a crash), and a failed re-proof (offline, a
tunnel down) does not renew it. Without a mount the evidence has no content and the Website level reads 1, so a site that
was Level 2 or judged 4 would turn red and Web2 for being offline. The last provenance per site and route is shown instead,
with the age of that check and a row saying it could not be repeated. Evidence against a site always arrives as a fresh
provenance (a file that failed its check, another content root), which replaces the kept one. Clearing site data, the
cache or all history forgets them (`forgetKeptProvenance`).

**A page that is not whole says so** ([`failed-files.ts`](failed-files.ts), [`failed-files-store.ts`](failed-files-store.ts), `partition-stamp.ts`'s `installFileFailureWatch`, [`ADR-0088`](../../../docs/decisions/ADR-0088-every-wait-on-the-load-path-comes-from-the-route-it-travels.md)). Chromium stops a tab's loading indicator when every request has ended, whether or not each was answered, so a stylesheet the verifier could not read (a `5xx`) leaves a page with text and no colours that looks finished. Each website session notes, per tab, the files (not a document or a frame; a `404` is a file the site lacks) answered with a failure, forgets one when the same address later arrives and all of them when the tab loads another document, and the shell state's `filesFailed` count shows the address bar's mark. Only pages the verifier serves are watched.

**The person's servers replace Orivon's field by field, and nothing falls back.** A custom choice with an empty field keeps
Orivon's for that field (`eth-servers.ts`'s `effectiveEthServers`). The checkpoint renewal still asks Orivon's
servers, and a block that only the person's server vouches for is never used;
the person's beacon server is asked for the header at the slot and for the bootstrap (`CheckpointRenewal`'s
`consensusRpc`), and the roots recorded as unserved are forgotten when that server changes. The status page says what to
do about a failure (`status-view.ts`'s `OWN_FAILED`, never an address) only when the host puts the failure on the
person's servers (the `ownServersFailed` field of its failed status: every execution server they named is in trouble or
none is mainnet, or their beacon server did not give the bootstrap). A clock that is behind, one of Orivon's servers
failing beside a server of theirs, and a failure the host cannot place get the reason alone. A change to the servers
puts a running host to sleep only while the light client is on, since a host started without one holds no servers
(`verifier-subsystem.ts`'s `ethServersChanged`).
