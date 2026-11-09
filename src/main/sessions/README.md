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
Electron (`afterGrant`). `device-permission-handler.ts` is the slot `setDevicePermissionHandler` points at: it answers no for every device until [`../devices/`](../devices/) binds the handler for a HID device, and no for USB and serial always. `integration-hid.ts` is the slot an installed Account's host session asks for its USB questions, and the mark that says whose session it is: the host session closes its device handlers over its principal, and [`../devices/`](../devices/) binds the answer (types and two slots; no `electron` value). `display-media-handler.ts` is the slot `setDisplayMediaRequestHandler`
points at on every session: it answers no stream (the page's call fails) until
[`../display-capture/`](../display-capture/) binds the handler that gives the source the person picked. `wake-lock-asker.ts` is the asker that owns `screen-wake-lock` (`ADR-0090`): yes for a tab's top frame, no for any other contents or frame, never a question.
`external-links.ts` and
`site-notifications.ts` decide the two that ask the person; `notification-decisions.ts` remembers
each site's notification answer; `tab-prompts.ts` is what each tab remembers between questions.
`web-context-host.ts` is `ADR-0019`'s Electron half of the isolated `WebContext`: the real
`WebContextHost` [`../../broker/capabilities/web.ts`](../../broker/capabilities/web.ts) calls
through `CreateBrokerOptions.webContextHost`. `web-request-owner.ts` is the one place anything
registers Electron's own `onBeforeRequest`/`onBeforeSendHeaders`/`onHeadersReceived` on a session
it covers, composing every registered handler through `web-request-compose.ts`'s pure ordering
logic; see this file's Design notes below. `own-listener-media-gate.ts` is `ADR-0069`'s Electron half:
it cancels a loopback image or media request from a page that holds a `tcp.listen` grant when the
port is not one its own listeners hold, on the default session and on each session an app is served
from, with the pure decision in [`../../broker/policy/own-listener-media.ts`](../../broker/policy/own-listener-media.ts).
`score-filter-gate.ts` cancels, in every session a website loads in, a page's request that a Web3 Score provider's block list names (`../browsing/score-filter-lists.ts` holds the lists, `../browsing/score-filter-enforcer.ts` decides which requests a list may cancel); it runs after the extension handlers, so it counts only what they let through, and registers itself only while a list is in use.
`local-node-port-gate.ts` cancels, in every session, a request from any page to a loopback port a local node holds
(`local-node-ports.ts` is the pure decision), so no page can time a node that keeps what it fetched. It takes every URL,
drops all but the held ports first and decides the host itself, on every spelling of 127.0.0.1, `0.0.0.0` and `::1` a URL
can carry, since a match pattern names hosts one by one and cannot say them all.
`own-node-gate.ts` does the same for the Swarm node the person named in Settings when it is on this computer or a home network, under every scheme a page can use. Their node may listen on every
interface, which Orivon's own do not, so for a node on this computer it refuses the node's port at every address of this computer (the loopback class and each address of its interfaces, read afresh
at each decision), not at the spellings of one; `../swarm-publish/own-node/README.md` lists the class. `own-node-place.ts` is the pure decision, told where the node is by `../swarm-publish/own-node/`,
and the gate drops its rule when the node is forgotten or moves to an address on the internet.
`app-files-by-url.ts` is `ADR-0070`'s Electron half: on the same sessions it redirects an app page's image or
media request for `/orivon/app/<path>` to the `orivon-file:` scheme and answers that scheme with the app's own
file (`app-file-response.ts`, no Electron in it), with the pure decision in
[`../../broker/policy/app-files-by-url.ts`](../../broker/policy/app-files-by-url.ts).
`website-sessions.ts` is the list of sessions a website runs in (the default one, and the tunnel profile and the direct profile a website with an entry of its own lives in, `../route/`): a control that guards or adjusts a website's requests installs through `forEachWebsiteSession`, so a website that moves into a profile keeps it, and a session missing one is refused.
`session-attribution.ts` publishes
`ctx.senderAttributed` (`../registry.ts`): whether a WebContents is attributed to the origin it
claims, decided at that document's own commit and reused afterward rather than re-decided live (except a cache-served origin and a local file, checked live),
reusing [`../shell/tab-partition.ts`](../shell/tab-partition.ts)'s own `partitionForTab` rule (with the tunnel choice of the tab the contents belongs to) so every
renderer-reachable broker channel can refuse a call whose WebContents never committed the origin
it claims in the session it belongs in. A local file's key is attributed only while the tab's session is the
one `localPartitionFor` names ([`../local-files/`](../local-files/)), checked at every call: the path of
a document is fixed for its life, so only the session can be wrong.

**What it depends on.** `electron`, [`../../contracts/`](../../contracts/) (`LIMITS`),
[`../../broker/`](../../broker/) (`grants/origin-hash.ts`, `grants/node-ledger-storage.ts`'s
`writeFileAtomic`, `policy/origin.ts`, `policy/address.ts`, `broker-contracts.ts` types),
[`../../loader/electron/serve.ts`](../../loader/electron/serve.ts),
[`../../protocols/builtin.ts`](../../protocols/builtin.ts), [`../shell/`](../shell/) (the native
question `external-link-prompt.ts`; `showing-window.ts`;
`exclusive-access-notice.ts`; `lock-navigation.ts`; `tab-partition.ts`'s `partitionForTab`), [`../route/`](../route/)'s `tab-tunnel.ts` (`tabChoiceOfContents`, the tunnel choice of a tab, which the shell supplies) and `pending-namespace-guard.ts` (`pendingNamespaceOf`, the test an isolated web context makes of a request), [`../local-files/`](../local-files/)'s `partition.ts`, the
top-level `registry.ts`. Only `permission-gate.ts`, `web-context-host.ts`, `web-request-owner.ts`,
`score-filter-gate.ts`, `own-listener-media-gate.ts`, `local-node-port-gate.ts`, `own-node-gate.ts`, `app-files-by-url.ts` and `session-attribution.ts` import `electron`: the decision files, `web-request-compose.ts`
included, are unit-tested under plain vitest.

**What it must never import.** Nothing security-relevant about an isolated context may live in
[`../../broker/capabilities/web.ts`](../../broker/capabilities/web.ts) instead: that file stays
Electron-free by its own rule, which is why this directory exists. The partition, the view
construction and the network confinement have to live somewhere Electron-shaped, and this is it.

**Durable or tied to Electron.** `permission-gate.ts`, `web-context-host.ts`,
`web-request-owner.ts`, `score-filter-gate.ts`, `own-listener-media-gate.ts`, `app-files-by-url.ts` and `session-attribution.ts` are tied to Electron's `Session`; the decision
files (`web-request-compose.ts` included), the notification store and `tab-capture-grants.ts` are
plain Node and would survive an engine change.

**Owner stream.** `shell` (`permission-gate.ts`, `session-attribution.ts`); `ADR-0019`
(`web-context-host.ts`). Maintenance only.

## Design notes

**[`app-files-by-url.ts`](app-files-by-url.ts) redirects instead of answering, on purpose.** An app's files
have to reach a page of a granted loopback origin on the shared session, and `protocol.handle('http')` there
would route every `http:` request of every tab through JavaScript. A web-request handler filtered to
`/orivon/app/` images and media redirects the one verified request to `orivon-file:` (measured on Electron 44:
the redirect crosses origins, `img-src`/`media-src` check its target, `Range` reaches the scheme handler and a
media element seeks). A cache-served app's session sees the same request through the handler's `onBeforeRequest`
before its own scheme handler does. The scheme is open to every page of those sessions, so the URL carries a
MAC over origin and path that only this process makes: without it a page could name another app's file.
The handle comes from `Broker.fs.open`, which confines and checks the grant again at the read.

**[`permission-gate.ts`](permission-gate.ts): wired through `app.on('session-created', ...)`,
not at any one session's construction site.** Electron fires that event once for every `Session`
it instantiates, `session.defaultSession` included, so one listener reaches partitions no code
has created yet; a `partitionFor(origin)` session comes into being only for a cache-served
origin, as its tab opens. A handler in
`makeTabView()` would miss the default session (the chrome UI, the dashboard, rejected tabs).
The subsystem is listed first in `subsystems.ts` so its `beforeReady` attaches the listener
before any other subsystem can create a session.

**What the gate allows, and the rule a name must meet.** Every name not in this table is refused.
A name passes on one of two grounds (A202; `ADR-0025` has the amended wording):

1. **The platform gates it and the shell answers its abuse.** The web platform gates it on an
   action by the person the shell can neither fake nor suppress, and either (a) a legacy path
   already grants the same power, or (b) its one abuse is answered by an affordance the shell
   draws, as every browser does.
2. **The person answers a real prompt**, in the window showing the page, naming the site that
   asks. Nothing passes before the answer, and the check handler, which cannot ask, never allows
   on the person's behalf.

**`media` meets neither ground, and is not in the table below for that reason: it stays denied
for a page that is not a website the person is asked about or an extension's own page.** Two cases
pass it. A website is asked once per site (`../site-settings/`). An installed extension's own top page
that asks for the camera or the microphone (`mediaTypes` naming only `video` and `audio`) is asked per
extension and device by `../extensions/extension-media-asker.ts`, which registers first in `site-asks.ts`
and answers on ground 2: the sheet is over the window that shows the page, a page no window shows (an
offscreen document, a hidden window) gets only a stored allow, a frame never asks, and the check
handler answers true only for a stored allow. The other is a THIRD ground: an extension itself already
proved a legitimate capture request by calling the permission-gated `chrome.tabCapture` API,
which is what `tab-capture-grants.ts` checks for. No person is asked, because the person's own
consent already happened once, at install, over the `tabCapture` permission line the install
prompt showed. That carve-out is narrower than "this extension holds a live grant": the REQUEST
handler's own `contents` argument must be the exact tab the grant named, the request's own
`mediaTypes` must be empty, and the request must be from the requesting page's own MAIN frame.
A device request (`getUserMedia({ audio: true })`, say) fires with `contents` as the extension's
OWN page and a non-empty `mediaTypes`, so a live tabCapture grant never widens into real
microphone/camera access on its own page. `mediaTypes` alone is not enough, though: MEASURED,
`getUserMedia({ mandatory: { chromeMediaSource: 'desktop' } })` ALSO reports `mediaTypes: []`, and
a web-accessible `chrome-extension://` page the extension injects as an `<iframe>` into the SAME
tab it minted a grant for shares that tab's own `contents` (an iframe is a frame within a page's
one `WebContents`, never a separate `WebContents`), matching the grant on both signals otherwise
checked -- `isMainFrame` is what the legitimate flow always has and an iframe's own request never
does. For a tab capture the CHECK handler answers `false` unconditionally: it fires speculatively,
with no real call behind it, and carries neither the captured tab's identity nor the request shape
to check either signal against.

| Name | Ground | What meets it | ADR |
|---|---|---|---|
| `clipboard-sanitized-write` | 1(a) | Transient activation in a focused document; `document.execCommand('copy')` | `ADR-0022` |
| `fileSystem`, one file | 1(a) | The OS picker, a drop or a paste; `<input type="file">` and downloads | `ADR-0024` |
| `fullscreen` | 1(b) | A click; Escape in the browser process; "Press Esc to exit full screen" | `ADR-0025` |
| `pointerLock` | 1(b) | A click; Escape in the browser process; "Press Esc to show your cursor" | `ADR-0026` |
| `keyboardLock` | 1(b) | Acts only in fullscreen, which a click enters; holding Escape leaves; "Press and hold Esc to exit full screen" | `ADR-0026` |
| `screen-wake-lock` | 1(b) | Chromium offers it to a secure context only; the tab's preload releases a lock when the shell hides the tab, which Chromium never does for a tab behind another (`../../preload/page-visibility.ts`); owned by `wake-lock-asker.ts`, so only a tab's top frame passes; `system-wake-lock` stays denied | `ADR-0090` |
| `openExternal` | 2 | "Open *scheme* link with your system's default app?", every time; never asked for a page an app shows in a `<webview>`, which is refused (`ADR-0047`) | `ADR-0027` |
| `notifications` | 2 | "*site* wants to show notifications", once per site, remembered; asked in the per-site prompt under the address bar | `ADR-0028` |

**`screen-wake-lock` is in the table but not in `allowed-permissions.ts`.** Its answer depends on the contents (an ordinary
tab) and the frame (the top one), which a name and its details cannot say, so `wake-lock-asker.ts` owns it and the
gate's own rules deny it for whatever the asker does not answer. The grant is only as safe as the release in the
tab's preload: remove that and a tab behind another keeps the screen on.

**Names a per-site asker owns.** `media` (camera and microphone, one question for both),
`clipboard-read` and `deprecated-sync-clipboard-read`, `geolocation`, `midi` and `midiSysex`,
`idle-detection` and `window-management` are answered first by the asker
[`../site-settings/`](../site-settings/) registers, and only for an ordinary tab on an `http(s)`
site that holds no grants. A main frame asks once per site and the answer is remembered; a
frame never asks and gets only its own page's stored allow; the check handler reads the stored
answers and never asks. Anything the asker does not own, or any contents that is not a tab (an
extension's page, a shell view, an embed), falls through to this table, where none of these names
passes.

What a page's own `navigator.permissions.query` reads is the registry's `query`, not the check handler's answer: Electron
can only report true or false there, so an undecided name would read `denied` where a request would ask. An asker says
`granted`, `denied` or `prompt` from the decision a request from the same page takes, and
[`permission-query-ipc.ts`](permission-query-ipc.ts) hands it to the top frame's preload, which asks only when the engine's
own answer is `denied` and so can only turn it into `prompt` (the `site-settings/` README has the rules). The origin is the
sender frame's own, read by [`top-frame-origin.ts`](top-frame-origin.ts) (the one place a page's message is taken to speak for its top
frame, which the WebGPU question in [`../site-settings/`](../site-settings/) uses too), and a message holds one name; a frame other than the top one, an unknown name or an error is answered
with nothing, and the engine's answer stands.

Which handler Electron routes each name to was measured, and each ADR records it. Two traps
follow from it:

- **File System Access reaches the check handler alone.** The request handler applies the same
  one-file predicate anyway, so a later Electron routing a call through it cannot open what the
  check handler refuses (`ADR-0024`).
- **Electron draws no notice for pointer or keyboard lock**, so
  [`../shell/exclusive-access-notice.ts`](../shell/exclusive-access-notice.ts) does. It learns a
  tab is in fullscreen from the tab's own events, watched from the `fullscreen` grant onward, so
  the gate notes a grant before answering it (`ADR-0026`).

The notification measurement is the last phase of `test/sites/e2e-site-permissions.test.ts`, which
runs only on a private session bus, which `scripts/run-headless.mjs` gives every run off CI
([`setup.md`](../../../docs/development/setup.md)):
`node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/sites/e2e-site-permissions.test.ts`.

**`web-context-host.ts` reinstalls deny-everything handlers on isolated-context sessions.** They
are the only thing keeping every name above away from a document running another site's script;
they look like duplication and are not. The grant ledger is untouched by the gate: it governs
`orivon.*` capabilities, not Chromium's own.

**[`session-attribution.ts`](session-attribution.ts) decides attribution at a document's own
commit, never by re-checking a live document against the CURRENT state.** A live re-check
sounds simpler, but it strands every already-open, already-attributed document of an origin the
instant that origin's session changes: an origin whose pinned copy goes away moves from its own
partition back to the default session, and a tab still showing it would be denied even
`app.requestGrant`, because its `WebContents` never moves on its own. A grant or a revoke does
not move an origin at all: a granted network-served origin runs in the default session
(`ADR-0044`), exactly where an ungranted one runs. Recording what a document's session
was found to be at its own last main-frame `did-navigate`, and trusting that record afterward,
lets an already-attributed document keep calling successfully until it next navigates -- the same
navigation that already triggers `../shell/tab-view.ts`'s own partition swap for any other
cross-origin move. A cache-served (pinned) origin is the one exception, checked live and strictly
regardless of any record, because its bundle is only ever intercepted inside its own partition
(`ADR-0007`): a document attributed to it must run there at every call, not merely at whatever
moment it committed. A local file is the other: the path of a document is fixed for its life, so
only its session can be wrong, and that must be the one `localPartitionFor` names at this call (a
record removed since the commit denies the document at once).

**[`web-context-host.ts`](web-context-host.ts): two WebRTC belts, and why the discard-port
proxy does not break the context's own `fetch()`.** `protocol.handle` and
`webRequest.onBeforeRequest` cover what passes through Electron's request layer; WebRTC's
ICE/STUN/TURN dial does not (A41). A context has no reason to use WebRTC, so it is closed twice:
`setWebRTCIPHandlingPolicy('disable_non_proxied_udp')`, and `session.setProxy` pointed at
`http://127.0.0.1:9`, where nothing answers. A request `protocol.handle` answers never reaches
proxy resolution, so the proxy sees only what those handlers did not intercept.
`test/capabilities/e2e-web-context-network.test.ts` proves a granted `fetch()` still gets a real response
with both belts active.

**[`web-request-owner.ts`](web-request-owner.ts): one owner per (session, event), because
Electron keeps only the LAST registration.** A second `session.webRequest.onHeadersReceived(...)`
call for a session that already has one silently replaces it rather than adding to it, so two
independent features registering directly on the same session would fight over which one runs.
`webRequestOwnerFor(session)` is the one place that ever calls Electron's own
`onBeforeRequest`/`onBeforeSendHeaders`/`onHeadersReceived` or one of the five observer events
(`onSendHeaders`, `onResponseStarted`, `onBeforeRedirect`, `onCompleted`, `onErrorOccurred`); every caller instead registers a
handler with an `order`, a `WebRequestFilter` and a URL predicate, and `web-request-compose.ts`'s
pure logic runs them in order, threading each one's result to the next. Used for
the sessions a website runs in (`website-sessions.ts`) today: the verifier's partition stamp (`../verifier/verifier-
subsystem.ts`), the granted-origin CSP (`../install/granted-origin-csp.ts`), the Firefox
request headers on Google's sign-in hosts (`../shell/sign-in-identity-headers.ts`) the privacy and content-setting handlers, and, on `session.defaultSession` alone, the three
`declarativeNetRequest` handlers (`../extensions/dnr-webrequest.ts`) and the extension `webRequest`
dispatcher (`../extensions/web-request-dispatch.ts`). The embed session
([`../embed/embed-host.ts`](../embed/embed-host.ts)), the internal-pages session
([`../pages/internal-session.ts`](../pages/internal-session.ts)) and an isolated `WebContext`
session (`web-context-host.ts`, above) register directly instead: each is the only thing that
ever touches its own session's `webRequest`, so there is nothing there for an owner to arbitrate.
Each says so with `reserveWebRequest(session, events)` before its own registration, naming exactly the events it sets,
because a handler added to the owner later (the pending-name guard follows the claim) would otherwise
replace the listener that module set: for those events the owner still keeps the handlers registered on a reserved
session, never runs them and never calls Electron for them again, and every other event of the session stays the owner's.
The embed session and an isolated web context make the pending-name test themselves
(`../route/pending-namespace-guard.ts`); the internal-pages session cancels every request to the network but its dev server's already.
The sealed host of an integration ([`../integration-host/`](../integration-host/)) registers through the owner: the route guard and the local-node port gate are registered on every session the runtime creates, its own included, and its seal runs ahead of both.

**The five observer events fan out and answer nothing.** Electron's `onSendHeaders`,
`onResponseStarted`, `onBeforeRedirect`, `onCompleted` and `onErrorOccurred` listeners take no
callback, so there is no result to compose and no order to keep: every handler whose predicate
matches the URL runs, and a handler that throws is logged while the rest still run. They share the
add/remove and union-filter shape of the three answering events, and the Electron listener is
unregistered when the last handler leaves.

**Each registration returns a handle whose `remove()` takes that one handler back out.** Most
callers never need it (the verifier's partition stamp and the granted-origin CSP watch every
request for the process's whole life), so most ignore the return value; `dnr-webrequest.ts` is
the one that does not -- a person with no `declarativeNetRequest` extension loaded should not pay
for a webRequest round trip that always has nothing to do. `handler-while-needed.ts` is that
register-while-needed shape as a helper, used by the privacy controls
([`../privacy/install-privacy-net.ts`](../privacy/install-privacy-net.ts)) and the per-site script
and image blocks ([`../site-settings/install-content-settings.ts`](../site-settings/install-content-settings.ts)):
each calls `sync()` at start and from its settings listeners, so a setting turned on registers its
handler before the next request. `remove()` re-registers Electron's own
listener from whatever handlers remain, the same `unionFilter` recomputation adding one already
triggers; with nothing left for an event, that means calling Electron's `onXxx(null)` to actually
unregister the listener, not registering it again with an empty `{ urls: [] }` filter -- Electron
does not read an empty pattern list as "match nothing," so only `null` actually stops the round
trip.

**Every handler declares its own `WebRequestFilter`; the owner never leaves Electron's own
listener unfiltered.** Registering with no `{ urls }` filter at all means every single request on
the session pays a round trip into this process, whether or not anything could possibly match --
`unionFilter` (`web-request-owner.ts`) combines every currently-registered handler's own filter
into the one Electron's listener is (re-)registered with, each time a handler is added. A handler
whose own predicate is broader than any URL pattern can express (the granted-origin CSP: a grant
can land on any origin, ADR-0044) says so plainly with `{ urls: ['<all_urls>'] }`, narrowed by
`types` instead when the handler only ever acts on certain resource types -- `unionFilter` never
lets a narrower sibling's `types` accidentally restrict a handler that asked for every type.

**`onBeforeSendHeaders`/`onHeadersReceived` answer with a bare `{}` when nothing changed, never a
seeded header set.** Electron reads a `responseHeaders`/`requestHeaders` key that IS present as
"replace the headers with exactly this," even when its value is identical to what the response
already carried -- a response with none at all (`details.responseHeaders` undefined) answered
with an explicit `{}` object gets every real header it does have stripped. The owner tracks this
by identity: the seed object built for each event is never handed back if some handler actually
returned a new one; an unchanged result (no handler matched, or every one that ran chose to leave
its input alone) answers with a bare `{}` instead.
