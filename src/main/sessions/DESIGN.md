# Design notes: sessions

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**[`worker-settle.ts`](worker-settle.ts): the bounds, the retry and the held worker script (`ADR-0113`).** Each wait is bounded (`website-workers-subsystem.ts`'s `LIMITS`, *provisional*): a bound that runs out leaves the origin unsettled, its worker's answers without grants and a report note (`origin-unsettled`), and the next attempt follows after a delay doubling from 3 s to a minute. A worker script the shell served is held by `../verifier/partition-stamp.ts`'s `installWorkerScriptGuard` until the origin settles (`app-workers.ts`'s `holdsWorkerScript`) and cancelled after 20 s, so a registration never races the removal. In a partition of its own, the session's pages are the earlier build's until dealt with: one at an `https:` address of the app loads again, any other (`about:blank`, `blob:`) is closed, as is one that turns to one before step 3. A first visit loads its tab as the app without waiting for the removal, and the settling waits for that tab until it shows the shell's document or is gone: closed, or left the origin (a tab that takes the app's own view keeps the page it was sent in from on a blank page). A page opened and closed wholly between two looks of the settling (when the serving begins, and when the host has been heard) is not seen.

**[`local-node-port-gate.ts`](local-node-port-gate.ts) refuses a page the loopback ports the broker's own-port check holds, so a page's `fetch` is refused where an app's `orivon.net` is.** [`own-port-question.ts`](own-port-question.ts) holds the question: a node's ports, the ports the verifier listens on (once chosen; asking chooses none, since the question is put on every request), the ports of the integrations' listeners that listen, and a route front's port, which is asked of the route controller for the one port a request names (the controller's own challenge, the question the broker's check puts) and never listed. A range a declaration holds against a dial for a page's listener with nothing listening is the broker's check alone: it may be wide, and a request there reaches whatever the person runs. A load through a front names the site, never the front's port, so the front's port is no request URL. The host is decided in [`local-node-ports.ts`](local-node-ports.ts): every spelling of an address of the loopback and unspecified classes (all of 127.0.0.0/8, `::1`, `0.0.0.0` and `::`, since an integration's listener may be on any of them), `localhost` and every name under it, and the names the hosts files of Fedora, RHEL, CentOS and Debian give to loopback (`localhost4`, `localhost6`, `localhost.localdomain`, `localhost4.localdomain4`, `localhost6.localdomain6`, `ip6-localhost`, `ip6-loopback`), which a system answers with no DNS; resolving a name only for a held port would add a lookup delay that only held ports show. A port an integration listens on is also refused at every address of this computer's interfaces, read at the request, because such a listener may be open to the network. A name that leads to loopback through a DNS answer or an entry someone added to the hosts file is decided by no one here: a request's address is known after it connects (security model, T12). The fronts are asked only about a request to this computer, so a site's request costs the route controller nothing, and a question that cannot be answered refuses. The gate is a handler of the web-request owner, which never runs a handler on an event a session reserved: the embedded-page session reserves `onBeforeRequest`, so its own listener asks `refusesOwnPort` first, before it waits for anything or looks a host up. The internal-pages session refuses every request to the network, and an isolated `WebContext` refuses http and ws and sends https through the broker's own-port check.

**A handler that fails is a pass, so a handler that refuses answers its own failure.** [`web-request-compose.ts`](web-request-compose.ts) takes a handler whose `run` throws or rejects for "no opinion" and goes on from what the handler before it left, and a handler whose URL predicate throws for a match, so its `run` decides and the handlers after it still run; an answer whose test of "ends the chain" throws is no opinion too, and composing never rejects, whatever its error report does. Nothing in the composer can tell a handler that only adjusts or protects a request from one that exists to refuse it, and a pass is what a refusing handler must never answer for a request it could not judge. So each handler that refuses on a setting or a boundary catches its own failure inside its `run`, says so in the log, and answers its refusal: a cancel from the local-node port gate, the own-node gate, the own-listener media gate, the found-domain fence, the name hold guard, the main-frame guard of a session (`../route/site-routes.ts`), the local-file fence, the block list gate, the image block of the content settings, the verifier's request stamp and its worker-script guard (`../verifier/partition-stamp.ts`), and the integration host's seal, the guard for names the verifier serves and the shell scheme's guard, which are written so; and, where the refusal is a policy on the response, the strictest policy there is for a granted origin's document or worker script (`../install/granted-origin-csp.ts`), and the script block for a page whose rule cannot be read (`../site-settings/install-content-settings.ts`). A gate whose failure comes from a source it reads at every request (the ports of the local-node gate) cancels what its answer depends on while the source fails and passes the rest as it would have: the ports decide only requests to a name of this computer, so a request to any other host is not taken offline by them. A handler that waits (a hold) or redirects, and the handlers that answer for an extension's own rules, do not refuse on the browser's own account and keep "no opinion". The lines a refusing handler writes when it fails (`../diagnostics/cancel-log.ts`) are few a minute, then one count, and name the failure by a closed word, since a gate that fails does so on every request and the report reads only the newest lines of the log.

## An app is asked for a website's permissions

An app's permissions from its manifest are answered by its grants; every other name a per-site asker owns, and
notifications, are asked of it as of any website, with the same stored answer
([ADR-0133](../../../docs/decisions/ADR-0133-an-orivon-permission-takes-no-ordinary-web-function-away.md)). A website that
later becomes an app keeps the answers it was given: they are the person's about that origin, and the manifest adds
permissions without replacing them.

## A click on a notification, and `window.focus()`

The system tells the page of the click and main of nothing, and the page's `window.focus()` reaches nobody, so the
page's own world holds the first half of the rule (`../../preload/notification-focus.ts`: a trusted click on a
notification it constructed, within a second) and `notification-focus.ts` here the rest: a tab's top page, on a site the
person lets notify, once a second. A compromised renderer could ask without a click; it gets its own tab shown, on a
site already allowed to interrupt. A service worker's notification is not covered: Electron shows none.

**A tab capture is granted only while the captured tab shows a web page.** The request handler is given the captured
tab, never the requester, and a `desktop` request has the same shape, so a tab moved to the extension's own page would
pass every other test. `tab-capture-media.ts` reads the committed main frame, and a redeemed grant answers no other.

**The local node gate judges a name by what it resolves to.** A request to a held port on a name is cancelled when an
answer is this computer. It is asked only where `resolveProxy` answers `DIRECT`: behind a proxy the proxy looks the name
up, and asking here would tell this computer's resolver. The gate for the node the person named (`own-node-gate.ts`) and the
session of shown pages, whose own listener replaces both gates, ask the same way (`own-port-question.ts`). A route front is
refused at every spelling of this computer's address and not by a name: the fronts are looked up by port, never listed, and
answer nobody without this run's proxy credentials.

## Requests a session cancels whatever the page's policy says

`local-node-port-gate.ts` cancels, in every session the web-request owner covers, a request from any page to a port the
broker's own-port check holds: a local node's, the verifier's, a route front's, an integration's listener. No page can then
time a node that keeps what it fetched. It drops the URLs that name no held port, then decides the host (`local-node-ports.ts`
is the pure decision).

`app-socket-gate.ts` cancels, on each session an app is served from and each that websites run in, a WebSocket that a page of a served app's origin
opens outside its own host and its `tcp.connect` grant, whether or not the page carries the served CSP: a document a
service worker made carries none. The decision is
[`../../broker/policy/app-socket.ts`](../../broker/policy/app-socket.ts), and it admits what `connect-src` admits.
A dedicated worker's socket names its page's frame and is judged with it; an extension's frame is left to its own policy.
Electron (44, measured) shows a session no WebSocket of a shared or service worker, so only the policy of the worker's
script, or of the page that made a `blob:` one, bounds those.

## A place the engine never hands a page

The home folder, the system's folders and other programs' settings are never given to a page, and Electron asks about them on
an event of the session, `file-system-access-restricted`, not through the permission handlers. With no listener the page's
call never settles: a drop of the home folder leaves the page waiting for ever. So `permission-gate.ts` answers `deny` for
every one, and the call rejects with an `AbortError`, as in Chromium. Offering "allow" or another try would need a question of
Orivon's own, which nothing asks for yet.

**[`tab-capture-media.ts`](tab-capture-media.ts) decides a `media` request by the tab it names, and allows nothing in the check handler.** `media` stays denied by default (a page asking for the camera or the microphone); the one carve-out is the `getUserMedia({ audio: { mandatory: { chromeMediaSource: 'tab', ... } } })` call `chrome.tabCapture` itself makes. Measured: the request handler's own `contents` argument is the CAPTURED tab's `webContents`, not the requester's, for this call shape, and only `details.securityOrigin` names the requesting `chrome-extension://` origin. A real device request (`getUserMedia({ audio: true, video: true })` on the extension's own page) hands `contents` as the calling page and carries `mediaTypes` naming what it asked for, where a tab-capture request's `mediaTypes` measures empty. `isTabCaptureMediaRequestAllowed` checks `contents.id` against the exact tab the extension's `getMediaStreamId()` named, `mediaTypes` empty and `details.isMainFrame`. Without the first two, an extension holding one live grant could call `getUserMedia({ audio: true, video: true })` on its own page and receive the real microphone and camera. `isMainFrame` closes a gap those two leave: `getUserMedia({ mandatory: { chromeMediaSource: 'desktop' } })` also measures `mediaTypes: []`, and a web-accessible extension page injected as an `<iframe>` into the tab a grant names shares that tab's `contents.id` (a page and its iframes are one `WebContents`); `tab-capture-grants.ts`'s own doc has the full measurement. Allowing the request is also the one real signal that a genuine `getUserMedia('tab')` is in flight for the grant, so it is marked consumed on the way out and the safety net in `tab-capture.ts` stops treating the (extension, tab) pair as maybe never redeemed, however long the capture runs. The check handler must never mark it, and must never allow `media` at all: `setPermissionCheckHandler` fires repeatedly and speculatively for a `chrome-extension://` page (device probing by the library's own preload or Chromium's enumeration) with no `getUserMedia()` behind it, carries no captured-tab identity even when it does match a real call, and its singular `details.mediaType` cannot tell tab capture from a device the way the request handler's exact `mediaTypes` list can.

**[`network-service-runner.ts`](network-service-runner.ts) sends Chromium's network service its settings again when it restarts, and holds requests until it has.** The network service is a process of its own. When it ends (a crash, an out-of-memory kill, a signal) Chromium starts another, and the new one has nothing Orivon set on the old: the certificate check the verifier's pages need (`setCertificateVerifyProc`) and secure DNS (`app.configureHostResolver`; Electron gives a new service secure DNS off, so lookups go out in plain text). The web-request listeners and `protocol.handle` handlers live in the browser process and are untouched. What the old process held is gone and is not Orivon's to restore: session cookies and the in-memory cookies of a partition, open WebSockets, requests in flight, downloads under way.

The order is in `network-service-recovery.ts`. (1) On `child-process-gone` for `network.mojom.NetworkService`, the hold begins: the owner (`web-request-owner.ts`) puts a handler ahead of every other `onBeforeRequest` handler on the default session and each tunnel session, which waits for the hold to end, so no request that passes those listeners reaches certificate verification or DNS meanwhile; the embedded-page session registers its own listener, which a second one would replace, so that listener waits on `holdWhileNetworkServiceRestarts` itself, before it looks a name up. A request that went on first would be judged by the defaults, and Chromium keeps a verdict for a host for minutes, whatever check is set later. A caller can register a request that does not wait (`letThroughNetworkServiceHold`, a predicate over the URL): the route subsystem registers the bridge's priming request, which the recovery itself makes to give a session its sign-in to the bridge again, and which would otherwise wait for the hold that waits for it. (2) The new service is waited for, session by session: `resolveHost('127.0.0.1')` is asked of every session until it answers (`untilAnswered`), because a call made inside the event is bound to the context that has just died, and a call a moment later is refused or never answered; a fixed sleep cannot show that the new context exists, and one session's answer says nothing of another's context. (3) Each registered setting is sent when its proof is in. A setting of the service as a whole is sent once the default session answers: secure DNS with the options last applied, and putting the verifier host to sleep, since the host's own `net` context ended with the service and does not come back (its next fetches stall for seconds or fail until the process is replaced, and its next request starts a new one; sleeping it also stops the IPFS and Swarm nodes, which start again at their next ask). A setting of a session, the verifier's certificate check, is sent to that session when its own probe answers, never before: on a context that is about to be dropped it would be lost, and every `.eth` page in that session refused for the rest of the run. The session's route (its proxy, `../route/route-subsystem.ts`) is sent the moment its own probe answers, ahead of the service's first answer and of a test build's padding, which the other settings wait for (`early`): the new service starts every session on the launch's dead end, so a session without its route refuses every request, where one without the certificate check or secure DNS only runs with the defaults. The sessions are read as the probes go, so one made during the hold is asked too. A failure of one setting does not stop the others. (4) The hold ends when the default session and the sessions that answer within a second of it (`OTHERS_GRACE_MS`) have been sent theirs, so a session nobody uses cannot delay the rest, and the waiting requests go on. A session that has not answered by then keeps being asked up to the bound and is sent its settings when it does; the log says how many answered after the release and how many never did (`k of N sessions did not answer`), and a request on such a session runs with the defaults until then. A hold is bounded (`HOLD_BOUND_MS`, five seconds, far above the fraction of a second a restart takes): at the bound the requests go on without the settings and the log says so; a session whose route is back loads them, and one whose probe has not answered still refuses them at the dead end. A new service starts with secure DNS off in every mode, so until the settings arrive lookups go out in plain text under strict secure DNS, under automatic mode and under the Quad9 fallback alike. A second end during a hold starts the bound again and leaves the sending to the later one, so a service that keeps ending holds requests for three bounds at most.

A request started after the process died and before Chromium replaces the session's loader factory fails at once with `ERR_FAILED` and never reaches a listener, so no hold can catch it; the person reloads, as in any browser. A request that reaches the web-request proxy on a new loader factory before main has run the `child-process-gone` task is not held either. The hold covers the requests that pass the web-request listeners of the default and tunnel sessions and of embedded pages. It does not cover main's own network use (the loader's and the verifier's fetches through `net`, the Quad9 fallback probe) or a session that is not a website's (a web context, an internal page, a child window), so from the new service's start until its settings are sent those can still resolve a name in plain text; they are sent the settings like the rest. Each step is a `[network-service]` line in the log that `orivon://report` carries (the end, the time the settings took and what was sent, the requests that waited, a timeout), a network service killed outside a quit is a record in `diagnostics.recentCrashes`, and `diagnostics.browser.networkService` counts the restarts, the holds that ended at the bound and how the latest ended, which the log's 1,000 lines cannot promise after a long run. A test build exposes `__orivonDevNetworkService` (the ends, the sends, each resolver call, each certificate check, each hold's outcome) and two delays, because Chromium offers no read of the resolver and the hold lasts a fraction of a second.

**A new session's requests wait for its first proxy setting, in the owner's handler or in the listener of a session that reserves the event.** `../route/session-hold.ts` puts a handler ahead of every other `onBeforeRequest` handler on each session as it is made (`session-created`), which waits until the session's first change of proxy has ended and cancels the request when it failed, and takes itself off. The embedded-page session and the internal-pages session reserve `onBeforeRequest` and set their own listener, so the owner never runs a handler there: each listener awaits `holdUntilSessionSet` itself, as the embedded-page session's also awaits `holdWhileNetworkServiceRestarts`. A session that sets a proxy of its own (`../route/own-proxy.ts`) is let go one microtask after it is made, once its maker has marked it. The route README's Design notes say why.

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
[`../site-settings/`](../site-settings/) registers, for an ordinary tab on an `http(s)`
page, an app's too ([why](./DESIGN.md)). A main frame asks once per site; a
frame never asks and gets only its own page's stored allow; the check handler reads the stored
answers and never asks. Anything the asker does not own, or any contents that is not a tab (an
extension's page, a shell view, an embed), falls through to this table, where none of these names
passes.

What a page's own `navigator.permissions.query` reads is the registry's `query`, not the check handler's answer: Electron
can only report true or false there, so an undecided name would read `denied` where a request would ask. An asker says
`granted`, `denied` or `prompt` from the decision a request from the same page takes, and
[`permission-query-ipc.ts`](permission-query-ipc.ts) hands it to the top frame's preload, which asks only when the engine's
own answer is `denied` and so can only turn it into `prompt` (the `site-settings/` README has the rules). The origin is the
sender frame's own ([`top-frame-origin.ts`](top-frame-origin.ts)); any other frame, an unknown name or an error gets
nothing, and the engine's answer stands.
[`notification-state-ipc.ts`](notification-state-ipc.ts) answers both for notifications.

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
runs only on a private session bus, which the headless runner gives every run off CI
([`setup.md`](../../../docs/development/setup.md)):
`node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/sites/e2e-site-permissions.test.ts`.

**`web-context-host.ts` reinstalls deny-everything handlers on isolated-context sessions.** They
are the only thing keeping every name above away from a document running another site's script;
they look like duplication and are not. The grant ledger is untouched by the gate: it governs
`orivon.*` capabilities, not Chromium's own.

**[`website-workers.ts`](website-workers.ts) keeps an origin's service workers and Cache Storage to those of the build its pin names ([ADR-0250](../../../docs/decisions/ADR-0250-an-accepted-update-removes-the-earlier-builds-service-workers-and-cache-storage.md)).** The preparer in [`website-workers-subsystem.ts`](website-workers-subsystem.ts) (listed above the loader in `../subsystems.ts`, so apps restored at a start are prepared) runs before the new handler answers, is told the pin's `bundleHash`, and removes both in every session the site may run in when the app is served live (a first visit) or the origin's mark is absent or does not name the pin's build: an update moved the pin, the app moved here from a partition of its own, a stop came between the move and the removal. A file per origin in `website-workers-cleared-v3/` of the profile names the build it was cleared for, so a restart leaves the workers that build registered; a mark of an earlier shape is never read. A moved pin leaves the mark on the earlier build until the settling (below) removes again. A removal that fails stops the site with the `AppNotReady` page and a report note (`workers-not-removed`); the site's data stays.

**[`worker-settle.ts`](worker-settle.ts) says when a worker's answer counts, and its order is the point (`ADR-0113`).** A document the shell did not answer (a website's page, one open before Allow, a first visit's tab, a page of an earlier build) can write Cache Storage the app's worker would answer with, past the declared tree's check. So an origin settles in this order, and no no-response, worker-controlled document counts as the app's before step 4: (1) the verifier host is told what the shell serves and says it applied that (`../verifier/shell-serves.ts`'s `servedKnownToHost`); (2) every page of the origin open then, in any session, that shows a website's document or one from before the pin moved is loaded again, except a document the shell answered and the storage carry's hidden page. The update's cover loads each tab, so the settling waits, then loads a page no tab shows or an unloaded tab. A first visit's tab loads as the app once the host is told (`../install/first-visit.ts`'s `hostTold`) and is waited for; (3) when a website's page was seen since the serving began, or the pin moved, the service workers and Cache Storage are removed in every session a website at the origin ran in; (4) the origin is marked settled and the new build's mark written, and a document counts only if it committed after step 3. Every serving starts it (`afterAppSessionServes` in `../../loader/electron/serve.ts`), a moved pin too. [`DESIGN.md`](DESIGN.md) holds the bounds and the held worker script. A partition of its own settles by the same code, only when its pin moves: no host, no script hold (its handler answers every script from the pin). Its documents keep their grants meanwhile: attribution there ignores the settling.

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
regardless of any record, because its bundle is only ever intercepted in the session it is served in
(`ADR-0007`): a document attributed to it must run in that session at every call, not merely at whatever
moment it committed. That session is the app's own partition, or the shared one for an app the verifier
hands to the shell (`../shell/app-session.ts`'s `runsAsWebsite`, `ADR-0108`). A document there is the app's only
if the shell's own handler answered it ([`shell-answered.ts`](shell-answered.ts): the verifier marks what it relayed,
the session's response watch notes the mark of a page's main-frame response, and the commit takes it once) and the view
was built as the app's tab (`../shell/tab-partition.ts`'s `appTabContents`). A page that committed before the origin was
served, a first visit's page left open in another tab, and a document the host answered itself before it was told the
shell serves the app are websites, not the app, so they are denied. The record keeps what answered the document (the shell,
the network or the HTTP cache, or no response the session saw), and an origin served where websites run attributes nothing
else, even after it stops being served. The one other document attributed is a page the app's own service worker answered
(`ADR-0113`): a navigation a worker handles reaches no web-request hook, so the record says no response was seen, and the tab's
preload reports that a worker controls the document (`worker-control.ts`; the page's scripts cannot change what the
isolated world reads, and main takes the report only from the top frame, for the committed address, until the next navigation
starts). That is enough because no worker script the shell did not serve can be registered at a served origin
(`app-workers.ts`, armed before the website's workers are removed) and because the answer counts only from a document that committed after the origin settled (`worker-settle.ts`). A document the network or the cache answered is denied
whatever controls it, and so is one with no response and no controller. A local file is the other: the path of a document is fixed for its life, so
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
because a handler added to the owner later (the name hold guard follows the router) would otherwise
replace the listener that module set: for those events the owner still keeps the handlers registered on a reserved
session, never runs them and never calls Electron for them again, and every other event of the session stays the owner's.
The internal-pages session cancels every request to the network but its dev server's already.
The sealed host of an integration ([`../integration-host/`](../integration-host/)) registers through the owner: the route guard and the local-node port gate are registered on every session the owner covers, its own included, and its seal runs ahead of both.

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
