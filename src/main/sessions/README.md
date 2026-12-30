# `src/main/sessions/`: what an Electron `Session` is allowed to do

**What lives here.** `permission-gate.ts` denies every Chromium permission (camera, clipboard
reads, geolocation, ...) on every session a tab can reach, except the names in the table below
(`allowed-permissions.ts`), plus one conditional case: `'media'` for a `chrome-extension://`
origin redeeming a live `chrome.tabCapture` grant (`tab-capture-media.ts`, with
`tab-capture-grants.ts`'s own doc; wired from
[`../extensions/extension-host.ts`](../extensions/extension-host.ts)). Before its own rules the
gate asks `site-asks.ts`, a registry of per-site askers: each answers only the permissions it owns,
only for a tab, and answers `undefined` otherwise, so the gate's rules decide. An asker may be added first (`addFirst`) when
it must see a request before the general askers do, and may hear every grant once the gate has told
Electron (`afterGrant`). `device-permission-handler.ts` is the slot `setDevicePermissionHandler` points at: it answers no for every device until [`../devices/`](../devices/) binds the handler for a HID device, and no for USB and serial always. `integration-hid.ts` and `integration-camera.ts` are the slots an installed Account's host session asks for its USB and camera questions (the first marks whose session it is; the handlers close over its principal; `../devices/` and the integration host bind the answers; no `electron` value). `display-media-handler.ts` is the slot `setDisplayMediaRequestHandler`
points at on every session: it answers no stream (the page's call fails) until
[`../display-capture/`](../display-capture/) binds the handler that gives the source the person picked. `wake-lock-asker.ts` owns `screen-wake-lock` (`ADR-0090`): yes for a tab's top frame, no for any other contents or frame, and never asks.
`external-links.ts` and
`site-notifications.ts` decide the two that ask the person, and `gui-links.ts` the link into a package's page (`orvint://GUI/<package>`); `notification-decisions.ts` remembers
each site's notification answer; `tab-prompts.ts` is what each tab remembers between questions.
`web-context-host.ts` is `ADR-0019`'s Electron half of the isolated `WebContext`: the real
`WebContextHost` [`../../broker/capabilities/web.ts`](../../broker/capabilities/web.ts) calls
through `CreateBrokerOptions.webContextHost`. `web-request-owner.ts` is the one place anything
registers Electron's own `onBeforeRequest`/`onBeforeSendHeaders`/`onHeadersReceived` on a session
it covers, composing every registered handler through `web-request-compose.ts`'s pure ordering
logic; see this file's Design notes below. `own-listener-media-gate.ts` is `ADR-0069`'s Electron half:
it cancels a loopback image or media request from a page that holds a `tcp.listen` grant when the
port is not one its own listeners hold (a `fetch`, beacon or socket may also go where a connect grant says), on the default session and each session an app is served
from, with the pure decision in [`../../broker/policy/own-listener-media.ts`](../../broker/policy/own-listener-media.ts).
`score-filter-gate.ts` cancels, in every session a website loads in, a page's request that a Web3 Score provider's block list names (`../browsing/score-filter-lists.ts` holds the lists, `../browsing/score-filter-enforcer.ts` decides which requests a list may cancel); it runs after the extension handlers, so it counts only what they let through, and registers itself only while a list is in use.
`local-node-port-gate.ts` and `app-socket-gate.ts` cancel requests no page may make (`DESIGN.md`): to a port Orivon holds here, and an app's socket outside its grant. `own-port-question.ts` holds the ports; embedded pages ask it too. A package page's tab passes once, back to it.
`own-node-gate.ts` does the same for the Swarm node the person named on its page when it is on this computer or a home network, under every scheme a page can use. Their node may listen on every
interface, which Orivon's own do not, so for a node on this computer it refuses the node's port at every address of this computer (the loopback class and each address of its interfaces, read
at each decision), not at the spellings of one; `../../packages/swarm/publisher/own-node/README.md` lists the class. `own-node-place.ts` is the pure decision, told where the node is by that folder,
and the gate drops its rule when the node is forgotten or moves to an internet address.
`network-service-restart.ts`, `network-service-recovery.ts`, `network-service-hold.ts` and `network-service-runner.ts` keep what Orivon set on Chromium's network service across its restart (the first Design note below): the hold on requests and its bound, the order of a recovery with the probe of each session that says its context is the new one, the one hold of the process, and the Electron wiring that listens for the process ending and sends each registered setting again (`reapplyAfterNetworkServiceRestart` for secure DNS and the verifier host, `reapplyToSessionsAfterNetworkServiceRestart` for the verifier's certificate check). `network-service-test-seam.ts` is what a test build exposes of all this.
`app-files-by-url.ts` is `ADR-0070`'s Electron half: on the same sessions it redirects an app page's image or
media request for `/orivon/app/<path>` to the `orivon-file:` scheme and answers that scheme with the app's own
file (`app-file-response.ts`, no Electron in it), with the pure decision in
[`../../broker/policy/app-files-by-url.ts`](../../broker/policy/app-files-by-url.ts).
`shell-answered.ts` notes which main-frame document the shell answered, for `session-attribution.ts`. `worker-control.ts` keeps what a tab's top frame reported about a controlling service worker (`../../preload/worker-control.ts`), and `app-workers.ts` is the rule that, for an origin the shell serves where websites run, only a worker script the shell served may be registered (`ADR-0113`; the response hook is `../verifier/partition-stamp.ts`'s `installWorkerScriptGuard`, and `website-workers-subsystem.ts` arms it for an origin just before the serving is prepared; `guardsWorkerScripts` says an origin is armed, which is how `../verifier/choice-workers.ts` leaves such an app's workers in place when the person changes the source it loads from; that is sound because the shell's handler asks the host for a worker's script as one, and the host refuses it while the source is a server nothing checks, so no worker is made of bytes the person's later choice would not have allowed; a worker that keeps what it fetches can still hold a page such a server sent, so once one reached the app the next change of source takes the workers and their caches off after all, `../../loader/electron/unchecked-answers.ts`). `worker-settle.ts` is the order in which an origin the shell serves where websites run settles before a worker's answer counts as the app's, and `stale-pages.ts` is what runs it for each origin newly served and the way a page is loaded again (see the paragraph on `worker-settle.ts` below).
`website-sessions.ts` lists the sessions of websites (the default one, and the tunnel profile and the direct profile a website with an entry of its own lives in, `../route/`): a control that guards or adjusts a website's requests installs through `forEachWebsiteSession`, so a website that moves into a profile keeps it, and a session missing one is refused. An installer is also told the name of a profile session (`persist:tunnel-profile`, `direct-profile-memory`, ...), for [`../route/cookie-mirror/`](../route/cookie-mirror/README.md). `page-way.ts`: a page's way out.
`session-attribution.ts` publishes
`ctx.senderAttributed` (`../registry.ts`): whether a WebContents is attributed to the origin it
claims, decided at that document's commit and reused, not re-decided live (except a cache-served origin and a local file, checked live),
reusing [`../shell/tab-partition.ts`](../shell/tab-partition.ts)'s own `partitionForTab` rule (with the tunnel choice of the tab the contents belongs to) so every
renderer-reachable broker channel can refuse a call whose WebContents never committed the origin
it claims in the session it belongs in. A local file's key is attributed only while the tab's session is the
one `localPartitionFor` names ([`../local-files/`](../local-files/)), checked at every call: the path of
a document is fixed for its life, so only the session can be wrong.

**What it depends on.** `electron`, [`../../contracts/`](../../contracts/) (`LIMITS`),
[`../../broker/`](../../broker/) (`grants/origin-hash.ts`, `grants/node-ledger-storage.ts`'s
`writeFileAtomic`, `policy/origin.ts`, `policy/address.ts`, `broker-contracts.ts` types),
[`../../loader/electron/serve.ts`](../../loader/electron/serve.ts),
[`../../protocols/address.ts`](../../protocols/address.ts), [`../shell/`](../shell/) (the native
question `external-link-prompt.ts`; `showing-window.ts`;
`exclusive-access-notice.ts`; `lock-navigation.ts`; `tab-partition.ts`'s `partitionForTab`), [`../route/`](../route/)'s `tab-tunnel.ts` (`tabChoiceOfContents`, the tunnel choice of a tab, which the shell supplies), [`../local-files/`](../local-files/)'s `partition.ts`, the
top-level `registry.ts`. Only `permission-gate.ts`, `web-context-host.ts`, `web-request-owner.ts`,
`score-filter-gate.ts`, `own-listener-media-gate.ts`, `local-node-port-gate.ts`, `own-node-gate.ts`, `network-service-runner.ts`, `app-files-by-url.ts` and `session-attribution.ts` import `electron`: the decision files, `web-request-compose.ts`
included, are unit-tested under plain vitest.

**What it must never import.** Nothing security-relevant about an isolated context may live in
[`../../broker/capabilities/web.ts`](../../broker/capabilities/web.ts) instead: that file stays
Electron-free by its own rule, which is why this directory exists. The partition, the view
construction and the network confinement live somewhere Electron-shaped.

**Durable or tied to Electron.** `permission-gate.ts`, `web-context-host.ts`,
`web-request-owner.ts`, `score-filter-gate.ts`, `own-listener-media-gate.ts`, `app-files-by-url.ts` and `session-attribution.ts` are tied to Electron's `Session`; the decision
files (`web-request-compose.ts` included), the notification store and `tab-capture-grants.ts` are
plain Node and would survive an engine change. `network-service-runner.ts` is tied to Electron (`child-process-gone`, the sessions, the network service itself); the hold's state machine, the order of a recovery and the process's one hold (`network-service-restart.ts`, `network-service-recovery.ts`, `network-service-hold.ts`) are plain Node, durable as code though what they keep across is Chromium's network service; `network-service-test-seam.ts` is plain Node too and compiled out of an ordinary build.

**Owner stream.** `shell` (`permission-gate.ts`, `session-attribution.ts`); `ADR-0019`
(`web-context-host.ts`). Maintenance only.

**Why it is so** is in [`DESIGN.md`](DESIGN.md): read it only when changing a decision there.
