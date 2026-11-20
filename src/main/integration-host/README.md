# `src/main/integration-host/`: the sealed host an integration runs in

**What lives here.** The session and the view of one sealed host: the hidden, offscreen page an integration's logic runs in.
Each hosted declaration (an origin and a declaration id) has a host of its own, in a session of its own, and the origin's one
pinned bundle is served read-only to each. A host loads the integration's own files and nothing else, and nothing a page
running in it does can leave the session. The pool starts a host when something asks for it, keeps at most `MAX_LIVE_HOSTS` of
them, and ends one for good when its integration is removed. The lifetime manager decides when a host is asked for without a call (Background
execution) and when it is let go (ten idle minutes).

| File | What it is |
|---|---|
| `host-partition.ts` | `hostKey`, `hostPartition`, `isHostPartition`: the session name of a declaration (`persist:integration-<32 hex>`, the first 128 bits of the declaration's key, or `integration-<32 hex>` in memory for a loopback or plain-http origin; 32 digits keep a host's deepest file, in Cache Storage, under Windows' 260-character path limit) and the one exact test for it. A declaration a site runs on the fly has `integration-otf-<32 hex>`, in memory in every window |
| `host-handler.ts` | `createHostHandler` (the origin's pinned bundle at the hash the person accepted, with no reach or grant, no service worker script, and the page's policy plus `HOST_SANDBOX` on every answer, so `window.print()` is ignored, and no opener policy: a host is never cross-origin isolated; a panel, served by the same handler, carries the same sandbox) and `sealVerdict` (which requests the session lets through). No Electron |
| `host-session.ts` | `openHostSession`: the session made, marked as one that sets its own proxy, denied every permission (an installed host gets device handlers closed over its principal, which answer no without the USB grant, and `select-hid-device` served only to a placed panel), sealed, confined to the discard port and answering the bundle; `clearHostStorage` and `clearHostPartition`, for when the integration goes (and, for a site's own, each time its host ends) |
| `host-view.ts` | `openHostView`: the offscreen `WebContentsView`, never attached to a window, locked against navigation and popups, told at launch what the browser gave this host from its own record (its entry, what it may provide, the network, the servers of its `net` list that it holds), loaded once the session is confirmed confined; `isIntegrationHost`, the record of every host's web contents; `openedHostOf`, the view as the process adapter sees it |
| `host-console.ts` | `relayedLevel` and `createHostConsoleLimit`: what of a hosted page's console reaches main's log, and how much. Only warnings and errors are relayed, each at the level the page wrote it at (a warning stays a `WARN` line in a report). The warnings the browser prints itself at the start of every host (Electron's security warning, which comes from its own script, and the warning about the sandbox every host document has) are no line of the page: they are not written and use none of the page's twenty lines a minute, each cut at 500 characters, with one line saying the rest are left out. The summary line the SDK's page runtime writes when its own budget left lines out (`... N more lines dropped this minute`, after the runtime's id in brackets when it has one) is written once a minute even when the twenty are spent, so a developer is told lines are missing. The same limit budgets the channel's own lines about a call that failed (`channel-failure-log.ts`). So a page nobody watches cannot fill the log ring that a bug report reads. |
| `host-process.ts` | `createHostProcess`: the adapter that gives a host the few members of `HostProcess` the supervisor uses; `HostSupervisor`, the supervisor over it. No Electron |
| `host-pool.ts` | `createHostPool`: the hosts that are live, one per hosted declaration, the cap, which one sleeps for room, the private-window rule and the end of a host; the host of a site's own integration (`kind: 'on-the-fly'`) is started from the source `onTheFlyFrom` was given, after the files and the declaration were checked. No Electron |
| `channel.ts` | `createChannel`: the browser's end of one host's channel. A call to the integration with a timer at its deadline, and the `use` and `call-code` requests it makes back, each wrapped in the broker's doors for its principal. A call that fails, and a `use` that returns null, is written once to the debugging log by `channel-failure-log.ts`. No Electron |
| `channel-streams.ts` | The streams a host's channel carries, read one item at a time. `createInboundStream`: what the router reads when the document answered a call with an async iterable (a `pull` for each read, the document's `step` the answer, a `cancel` when the router gives the iterator back). `createOutboundStreams`: the streams the document opened with a `call-code` for a function that streams, each read by its `pull`, ended by its `cancel`, the host going, the call it is made inside ending, its grant being taken back (`denied`) or the longest time a stream may run. `failureOf`: how a failed call is told to the document, its code and, for a `limit` the spent budget caused, the `platformCode` `budget`, the one reason a page may rely on (no other message or reason goes). Nothing is sent that was not asked for. No Electron |
| `channel-hub.ts` | `createChannelHub`: gives each host the pool forks its channel, closes it when the host exits, and finds the channel of an installed integration's host, starting the host when none runs. Its doors refuse a request of an integration none of whose rows is on, so a host that is leaving can no longer use a code. No Electron |
| `channel-failure-log.ts` (the lines `channel.ts` writes) | `createFailureLog`: one line to the debugging log for each call of an installed integration that fails, so a developer can tell why a name did not resolve: `[integration-host] <principal> <target>.<function> failed (<code>)`, then `: <words>` when there are words. The principal is the integration's origin and declaration (`integration:<origin>#<declaration>`; a folder loaded as an unpacked integration has the `<name>-<eight digits>.unpacked.invalid` origin its card shows). The words are the message the function gave to `refuse(...)` or threw, which the page's world sends beside the code of a failed reply (`detail`, cleaned and cut at 2,048 characters), and are the browser's own for a call it ended itself (`the integration did not answer before the call's deadline`, `the integration has not provided this code: its document did not call provide for it`, a limit on calls in flight). A `use` the integration made that came back null reads `<principal> use(<CODE>) -> null: not granted` (the grant is not held) or `: unavailable, nothing answers this code`; a throw while answering one, or a call of a code the integration made through another, reads `<principal> use(<codes>) failed (<code>): <words>` or `call of <CODE>.<function> failed (<code>): <words>`. The words are for the log only: the asker is answered `unavailable` as before. A host has the budget of a page (twenty lines a minute, one line saying the rest are left out) of its own, apart from the page's console lines. No Electron |
| `channel.ts` (an AI agent's floors) | A host that is given `agent` is the host of an AI agent: each call it makes waits at that door, after the broker's grant check and before the router, for what [`../agent-floor/`](../agent-floor/) asks of the person; its `plan` message (`agent.plan`) goes to the same door, and its `mode` message (`agent.mode`) is answered from it with the mode the person chose (`channel-agent.ts`). The function's deadline runs from the person's answer, within the longest a call may last. The door also asks before a call sends out an address the browser never showed the agent (`reads`), whichever provider answers, and for another host's call inside one of the agent's (`agentOf`), and notes each request and answer for the record of what the agent was shown. Any other host has no door, and its `plan` and `mode` are refused |
| `channel-lane.ts` | The page lane of a channel's places. A call that serves a page the person asked to open (`InboundCall.lane`, set by the provider from the context the router handed it) may take any of the channel's `MAX_IN_FLIGHT` places; every other call stops at `MAX_IN_FLIGHT - PAGE_LANE_ROOM` (`placesFor`), so a site's calls through the integration cannot take the places the person's page needs. `createPostingWindow` is the order within them: the integration is handed at most `OTHER_LANE_WINDOW` (8) of the calls that serve anything but such a page at once, and the others wait in main, oldest first, each still holding one of the channel's places, ending at its deadline, when its asker leaves (never posted) or when the host exits; a call that serves a page the person opened is posted at once, and a stream holds its place in the window until it ends. The lane is never sent: the `call` message to the document has the keys it always had, and the order is all the integration can see of it |
| `channel-ccip.ts` | `withoutCcipRead`: what a host's channel allows an integration to ask of `ETH_NET_0_1.call`, never to follow an off-chain lookup. No Electron |
| `channel.ts` (the Account's door) | A host that is given `account` is answered a use of `ACCOUNT_0_1` and its calls by that door and by nothing else, with the chain served read from the call the host is answering; any other host meets the broker's refusal as before |
| `component-handler.ts`, `component-launch.ts` | A component's host: `createComponentHandler` holds the module and the files of its jco output once, checks each against the pin and the module against the declared hash, and answers only those bytes (those too of each library its glue links, held the same way), with the document of its own at `COMPONENT_DOCUMENT_PATH` (No Electron); `ComponentLaunch`, what main tells that document through a launch argument, the libraries of the site included |
| `component-egress.ts` | `answerEgressAsks`: a component host's question whether its integration holds its network now, answered from the browser's record at each start of the component's Worker and only to the host's main frame (No Electron) |
| `installed-host-spec.ts` | `installedHostSpec`: what starts the host of an installed integration, read from the registry and the record of what the person accepted, and whether it is started with the network (`egress`) and under which reach (`reach`, so that a change of it ends the host); `checkedHostSpec`, the same for a page or component integration an install is testing, which has no row or record yet and runs with no network, a component's Worker included. No Electron |
| `node-hosting.ts` | `createNodeHosting`: the host an install starts to test a page or component node or name resolver, or a page data source, over the bundle it pinned, its channel expected before it forks, and the end that stops it and clears its storage. No Electron |
| `panel-rect.ts`, `panel-view.ts` | Where an integration's page may be drawn in the window and the one view that draws it. `validPanelRect` (whole pixels, inside the window's content, at least 64 on a side; no Electron); `createPanelView`, an attached view in the session of the integration's host loading a page of its pinned bundle (its `view` is exposed for an owner that attaches it itself, as the AI agent's panel does in the side panel, with `placement: () => null`), with `restackPanelViews` for the overlay host |
| `hid-panel-route.ts`, `hid-revoke.ts` | An Account's USB devices in its panel and its host. `servePanelStrip` and `panelStripFor`: a panel that is placed, visible and in the window is registered with the strip its sheet draws, and the host session's `select-hid-device` finds it by frame; any other asker is cancelled. `createHidRevocation`: when the USB grant of an Account ends (switch, update, removal) its open panel is destroyed and its host ended, so a connection the host held is closed |
| `runner-address.ts`, `runner-status.ts`, `panel-open.ts`, `runner-sheet.ts` | The node runner of a network node. `runnerPageOf`: whether an installed node has a runner and the address of its page (none for a component with a background instance, which has the sheet's status line alone), read fresh from the registry and the record of what the person accepted; `runnerStatusWords` and `startRefusalWords`: what the sheet says of the host; `holdPanelOpen` and `panelOpen`: the pool and the lifetime manager treat a host as busy while a sheet shows it; `runnerSheetOverlay` and `openRunnerSheet`: the sheet the browser draws, with the runner page in a `createPanelView` over its body. The first three are plain TypeScript; the sheet is tied to Electron |
| `account-panel.ts`, `panel-channel.ts`, `panel-keys.ts`, `confirm-panel.ts` | The Account's panel in the confirmation sheet. `accountPanelOf`: the installed, switched-on Account whose declared panel page a body names, `setupPanelOf`: the same Account found by its registry id, for the person to open outside a signature, and `originAllowsPanel`, the rule that its origin holds no egress entry and no code used (keys here or on a device) or one transport named, no code beyond it and no reach but a node answering it alone (keys elsewhere); read fresh from the registry (No Electron). `answerPanel`: what the panel's page may ask on its own channel, checked by frame and address (No Electron). `panelKeyRule`: which keys typed in the panel the browser takes (Tab stays inside the panel, Escape leaves it; No Electron). `createConfirmPanelSource`: starts the Account's host, opens the panel in its session with the `integration-panel` preload and gives the sheet its source (tied to Electron) |
| `account-setup.ts` | An installed Account's setup: `setupAccounts` says how many accounts the Account lists, or that this window offers it no setup (the Account is not installed, on and allowed to have a panel, or this is a private window that did not allow it); `openAccountSetup` asks the confirmation sheet for the Account's panel over the tab that pressed the button, once for each Account and tab; `setupSpecOf` is the spec it asks with (the Account's name as the title, `setup: true`). No Electron |
| `net-bridge.ts` | `createHostNet`: the browser's end of `orivonIntegration.net` for one host of an egress integration. A request on the host's own web contents is answered for the principal the pool bound to the host, from its main frame only; each socket is the broker's own, filed under that principal, and its bytes travel on a port of its own. No Electron |
| `lifetime-manager.ts` | `createLifetimeManager`: when each host starts, sleeps and is given up on. Starts the hosts with Background execution at launch, sleeps an on-demand host after ten idle minutes, turns the pool's events and the router's outcomes into strikes, and tells the rest of the browser whether an integration is failing, starting or waiting. No Electron |
| `tunnel-bridge.ts` | `createTunnelBridge`: the browser's end of the connections routed through one tunnel integration's host. Opens a stream with `tunnel-open`, hands the host's main frame the port of that stream, and relays its bytes behind the socket relay's credit windows, trusting nothing the document sends: an overrun, an oversize frame or a frame of another kind errors the stream. Streams are capped apart from the channel's calls. No Electron |
| `removal-hold.ts` | `createRemovalHold`: the installed integrations being removed. Their spec is read as none and no tunnel server starts for them, from the first step of the removal until the row is gone or the removal is refused. No Electron |
| `integration-off.ts` | `integrationNotOff` (an integration is not off unless it has rows and none of them lets it run, by `runsHost`: every row off, an AI agent that is not the one in use, or any AI agent while AI agents are turned off) and `createOffSwitch`: when the rows or the grants change, puts the host of every integration that is off to sleep with its session kept, and tells the subsystem when one that was off, with or without a host up, is on again so its Background host starts. No Electron |
| `integration-host-subsystem.ts` | Publishes `ctx.integrationHost`, the pool and the lifetime over this process's registry and routes, and stops every host when the browser quits |
| `seal-test-seam.ts`, `install-seal-seam.ts` | Test builds only: opens the seal probe's page in a host or in a control session with none of its belts and reads what the page wrote to its console, for `test/integrations/e2e-host-seal.test.ts` |

**Tied to Electron?** Every file but `host-partition.ts`, `panel-rect.ts`, `account-panel.ts`, `account-setup.ts`, `panel-channel.ts`, `panel-keys.ts`, `runner-address.ts`, `runner-status.ts`, `panel-open.ts`, `host-handler.ts`, `host-console.ts`, `removal-hold.ts`, `component-handler.ts`, `component-launch.ts`, `component-egress.ts`, `host-process.ts`, `host-pool.ts`, `installed-host-spec.ts`, `node-hosting.ts`, `net-bridge.ts`, `tunnel-bridge.ts`, `channel.ts`, `channel-failure-log.ts`, `channel-streams.ts`, `channel-hub.ts`, `integration-off.ts` and `lifetime-manager.ts`, which run under plain vitest. The host itself
is a page, a message channel and a session policy, which an engine without Electron can supply
([`integration-hosting.md`](../../../docs/architecture/integration-hosting.md)).

**What it depends on.** `electron`, [`../../loader/serve/`](../../loader/serve/) (`createAppRequestHandler`,
`resolveVerifiedBundle`), [`../../broker/policy/`](../../broker/policy/) (origins, principals), [`../verifier/process-supervisor.ts`](../verifier/process-supervisor.ts) (`ProcessSupervisor`, which keeps a host running),
[`../integrations/`](../integrations/) (the registry and the record of what the person accepted, `installed-host-spec.ts` and the subsystem only: `holdsEgress`), [`../../integrations/lifetime.ts`](../../integrations/lifetime.ts) and [`strikes.ts`](../../integrations/strikes.ts) (`lifetime-manager.ts` only), and [`../../integrations/registry-model.ts`](../../integrations/registry-model.ts) (the row type, in `integration-off.ts`; `allowedInPrivateWindows`, in `account-setup.ts`), which also uses `ConfirmSpec` and `cleanPanelName` from [`../shell/confirm-sheet/confirm-spec.ts`](../shell/confirm-sheet/confirm-spec.ts) and the `IntegrationsService` type,
[`../sessions/web-request-owner.ts`](../sessions/web-request-owner.ts), [`../route/own-proxy.ts`](../route/own-proxy.ts) and the
bypass rule in [`../route/route-controller.ts`](../route/route-controller.ts), and [`../shell/lock-navigation.ts`](../shell/lock-navigation.ts).
`channel.ts` and `channel-hub.ts` also use [`../../integrations/host-protocol.ts`](../../integrations/host-protocol.ts) (the messages and their validators),
[`../../standards/call-context.ts`](../../standards/call-context.ts) (depth and deadline arithmetic), and from the broker the error and principal
helpers, `untilEnded` and the result checks of the use transport ([`../../broker/transport/`](../../broker/transport/)), and the types of its use methods. `net-bridge.ts` also uses the broker's net dispatch, its pending dials, port registry and control limiter ([`../../broker/transport/`](../../broker/transport/)), so a host's sockets are the broker's own and not a second implementation. `tunnel-bridge.ts` uses the same relay's credit windows (`port-pump.ts`, `port-sink.ts`, `port-messages.ts`) for the bytes of a stream, and the subsystem also reaches [`../route/integration-tunnel-server.ts`](../route/integration-tunnel-server.ts) (the loopback server over the streams of a tunnel integration's host) and `../route/isolation-secret.ts` (the profile's secret).

**What it must never import.** The broker's capabilities, a grant, a reach or the app's own session (`channel.ts` takes the broker's two doors for an integration as functions and imports its helpers and types only): a host is handed nothing of the site
it works for, and no arm of [`../sessions/session-attribution.ts`](../sessions/session-attribution.ts) may ever name a host's
session, because attribution is what hands a page its site's grants (a unit test pins that none is). `liveCspHeaderFor`, `reachOnlyHandlerFor` and `appSession.fetch`, which
[`../children/child-host.ts`](../children/child-host.ts) uses, would give a host the site's grants, so a unit test fails on
them. No file here calls `session.webRequest`: a second listener on an event replaces the first, and the route guard and the
local-node port gate are registered on this session too. Nothing here reaches `partiesOf` or the standard router, so what a
hosted integration is told of a call stays what `ProviderContext` carries; only `channel.ts` names `onBehalfOf`, to keep the root of a chain
for the slots, the status line and the AI agent whose call it is (`channel-agent.ts` is handed that root, never the field), and a unit test pins that it sends the document none of it.

**Owner stream.** `shell`.

## Design notes

**The steps of `openHostSession` run in this order, and each one is there for a reason.**

1. The session is marked with `markOwnProxy` before anything awaits. Making a session fires `session-created`, which the route
   controller answers by adopting it; while the whole browser is on a tunnel it queues a stop of its own, and an unmarked
   session would then be pointed at the tunnel's front.
2. The seal is registered through `webRequestOwnerFor`, once per session, at an order below the route guard (-2), so it judges a
   request before anything else on the session does. A cancel ends the chain. It cancels every WebSocket, every request whose
   origin is not the integration's own, and plain http unless the integration's own origin is plain http; `data:` and `blob:` pass.
3. The session is marked with the principal it speaks as, then the permission, device and download refusals and the spellchecker settings follow. The dictionary download address is set
   before the language list, and the spellchecker is off: typing into a field would otherwise ask the dictionary's server for a
   file.
4. The proxy is set to the discard port with `<-loopback>` as the bypass rule, and `resolveProxy` is asked about a loopback address
   and about a name until it answers the discard port. Chromium bypasses loopback on its own unless the rule takes that away, and
   whatever neither the handler nor the seal sees (a preconnect, WebRTC over TCP) would then reach `127.0.0.1`: the verifier, a
   local node, any listener of the person's. The route controller's own stop can land after this call, so the rule is set again
   until the answer is right, and the check is made once more just before the first load (`assertHostConfined`).
   `tunnelOf` must read `held`, which is also what lets the route guard pass the host's own load.
5. The handler is built last, from the pin as it is on disk now, and replaces whatever an earlier start of this session left.

**One handler for `https` and `http`.** An integration offered from a plain-http origin (a loopback or plain-http origin is
session-only) is answered by the same handler, never cancelled, so its own document loads; every other address is refused by
the handler as well as by the seal, so either would be enough.

**A session outlives an uninstall, a reinstall and an update, and a partition is keyed by declaration alone.** A later install at the
same origin and declaration would inherit whatever the old host left, so `clearHostStorage` clears every kind of storage and data,
service workers and Cache Storage included, and removing the integration calls it (see the end of a host below). The handler refuses a service worker's
script, because a worker answers a document from its cache and the document it serves never reaches the handler.

**The bundle is checked twice.** `resolveVerifiedBundle` hashes the pinned tree when the handler is built, and the pin's hash must
equal the one the person accepted (the grant record's `bundleHash`, or the root an on-the-fly host was asked for). A pin that
moved, a tampered file and a missing pin all deny every request. The same resolved pin is handed to the loader's handler, so the
tree that was hashed is the tree that is served.

**The page's policy is the loader's baseline for a bundle that holds nothing.** The handler is given no grant, so `connect-src`,
`img-src` and the rest name `'self'`, `data:` and `blob:` only. That is a belt: the seal and the discard proxy are what the
measurement in `test/integrations/e2e-host-seal.test.ts` proves with the policy header taken off.

**`host-process.ts` drops the supervisor's `start` message, and a host counts as exited when its view is gone.** `ProcessSupervisor`
posts `{ type: 'start' }` to every process it starts, for a child that waits to be told. A host document starts itself, so
nobody reads the message; the adapter drops it, and holds any other message for the document until the channel's main end is
connected, up to 64, because a document that never comes up must not grow memory. The exit is reported once, whichever way it
comes: the view's renderer died or its contents were destroyed, `kill` closed the view, or the host could not be opened at all
(which the supervisor then restarts on its backoff like any crash). The view is closed once however many of those meet.

**`host-pool.ts` keys a host by declaration and counts a host that waits to restart.** Two declarations of one origin are two
hosts in two sessions (a resolver and a node of one site share no storage, `BroadcastChannel` or renderer process), and
`MAX_LIVE_HOSTS` counts hosts, so one origin's many integrations cannot pass it. A crashed host that waits on the supervisor's
backoff still counts, or the restart would pass the cap. When the cap is reached the host used least recently that is not a
background one is put to sleep and its exit awaited before the new one starts; when every live host is a background one, the
new one is refused as `at-capacity`. One acquire runs after another, and the spec is read when its turn comes, so what starts is
what the registry says then.

**Ending a host runs in one order: stop, await the exit, clear, forget.** `supervisor.stop()` first, because a bare kill makes
the supervisor start the host again after its backoff and `stop()` is permanent; then wait for the adapter's exit, because
`stop()` offers no waiter; then clear every kind of data of the declaration's session; then drop the stopped supervisor, so a
reinstall builds a new one. The integration's removal calls this before it touches a grant, a record or the bundle, and refuses every
start of the integration (`refuseStarts`, `removal-hold.ts`) from before the call until its row is gone or the removal is refused: a call
or a stream that waited for the end would otherwise read the row, still listed, and fork a new host in the session just cleared. If the exit
does not come in `EXIT_WAIT_MS` the end rejects, nothing is cleared, and a new host of the declaration is refused as `ending`
rather than started beside an old one. `clearHostPartition` makes no session for a persistent partition no host ever made in this
profile.

**A host is never attributed to a site, and the record of hosts is a `WeakSet`.** A session whose partition is a host's is never
the session of any site, so `senderAttributed` finds no origin for it and the control channel refuses it; `isIntegrationHost`
is what other code asks, and it never decides by a partition name. The view is `offscreen`, so `getType()` is not `window`:
the page tracker, history, zoom, shortcuts and the spellchecker, which all watch windows only, never see it. Without that a
never-attached host would count as a page of its origin and keep itself alive. The Web3sites panel's busy check skips every
host (`web3site-data-runner.ts`), so a site whose integration runs in the background is not open for Delete, Export or Import.

**A panel is the host's session with a visible view, and the same seal.** `createPanelView` opens a view in the session the host runs in, so
the storage partition, the discard proxy, the seal and the handler that answers the integration's own bundle are the host's own, and a page of the
panel and the host document of one declaration reach each other with a `BroadcastChannel` and nothing new. It checks the session is confined
before its first load, takes no preload (the panel's page has no `orivonIntegration`), locks navigation and popups before the load, refuses
dialogs, and records its contents with `markIntegrationHost`, so a site that offers it is no more open for the Web3sites panel's Delete than the
hidden host is. Unlike the offscreen host, a panel is a window-type view that the page tracker would count as a page of the site, which would
keep the site's children alive; `watchPages` is given `isIntegrationHost` and asks it at each commit, because a view exists before its
owner can mark it. Where it goes is the caller's `placement`, read at every `reposition` and refused (the panel is hidden) unless it is four
whole numbers inside the window's content with 64 pixels on each side, so a caller's arithmetic can never lay a page off the window; keeping it off the chrome is the caller's placement, which the node runner's sheet checks against its own view's bounds. The
overlay host puts its own views back on top of the window with each state push, so `window-panels.ts` adopts one restack that calls
`restackPanelViews` for the window; a panel that did not lift would be drawn under a sheet that was just redrawn. A caller owns the rest: the
frame around the panel, which session it asks for (always its own declaration's, taken from the host that runs), and closing it with the
frame.

**The confirmation sheet's panel is the same view with one preload added.** `createPanelView` takes an optional `preload` (its path, the launch
arguments it reads, and a hook that runs on the web contents before the page loads, where the panel's channel is registered); the node runner's
panel names none. The preload stands `orivonPanel` in the panel's main frame only, at exactly the address main opened it at, and the channel
answers only that frame at that address, so a document that replaced the page gets nothing. What it exposes can read the operation, reject,
say a height and hear the close; it cannot confirm, and the operation it reads is the code, the facts and an id, never who asks. The Account's
own declaration decides the session (`hostPartition(origin, declarationId)`), the host is started first so the session answers its bundle, and a
body is resolved against the registry at the moment the sheet is shown: only the Account whose declared panel page it names, and only while its
origin passes `originAllowsPanel`. The sheet places the view (`src/main/shell/confirm-sheet/panel-placement.ts`); this directory only opens it.

**A setup is the Account's panel with no request.** The Integrations page asks for it by the Account's registry id (`setupPanelOf`), and the
sheet draws it as a title, the panel and one Close (`setup` on the sheet's spec): no asker, no facts, no Reject or Confirm, and nothing
that answers but Close, so it cannot be taken for a signature. The panel is the same view, in the same session and with the same refusals
as in a signature, and its USB question is the same strip, so a device the person connects there is the device the host is given. The panel
learns it was opened with no request from `orivonPanel.context()`, which answers null where a signature gives the operation. The sheet is the
tab's like any other: it ends with the tab's first navigation, a tab switch, the window, or Close, and its panel with it.

**The panel's Tab never leaves the panel.** Left alone, Chromium hands a Tab typed at the last control of a view on to the next view of the window,
which is the sheet's Reject and Confirm. `confirm-panel.ts` therefore takes every Tab before the panel's page sees it (`before-input-event`,
`panelKeyRule`) and asks the preload to move focus to the next control of the panel (`src/preload/panel-focus.ts`), wrapping round; the page never
observes the key. Escape is taken the same way and gives the keyboard back to the sheet's frame, so the panel is never a keyboard trap.

**The preload shows the document only to the declared entry.** The main process passes the entry address as a launch argument;
the preload exposes `window.orivonIntegration` only in the main frame of exactly that address, through closures in the isolated
world, and reports ready from there. Main also checks the address the view settled at, so a host whose document was replaced
is closed. The channel's protocol is in `channel.ts`; the preload keeps its isolated half and installs `provide` and `use` in the
main world, where the page's functions run and where the code they throw is read. A second launch argument names each code the
declaration provides with the functions of the groups a page answers (`hostProvides`), and `provide` refuses `invalid` for any
other code or function, a function the page lacks, and a group the browser answers itself, before it records anything.
A refusal for a function the page lacks is told to the browser (`lacks`: the code and the functions; the channel takes it once for each code for each start of the host, so a page that repeats it or alternates what it lacks makes no more report lines), because a standard gains functions
and a provider built before cannot have them: the code is refused whole, the router goes on to the next provider or to the node Orivon ships,
and the lifetime keeps the note (`noteLack`, `lacksOf`) until a host of the integration provides the code (each `ready` takes the note of every code it provides back) or the integration is forgotten. The Health view reads it
and says which function is missing and which node answers in the provider's place.

**The subsystem keeps each host's view referenced until its contents are destroyed.** The adapter holds the web contents and a way to close
them, and nothing holds the `WebContentsView` that owns them; a view that is collected takes its contents with it, and a host would vanish
while calls are in flight. The set the subsystem keeps is the only reference.

**A channel is made when the pool forks the host, not when a call asks for it.** `IntegrationHost.onFork` hands each observer the principal
the pool forked the host for and the adapter, before the document runs, so the first `ready` it sends is read. `channel-hub.ts` keeps the
channel of an adapter in a `WeakMap` and drops it with the adapter; `channelFor` starts the host when none runs, then checks that the
pool's record of the adapter's port still names the principal asked for. A message that carries a port is dropped by the adapter and its
ports are closed, so the channel only ever reads plain data.

**In a private window the pool hosts what the person allowed there.** A private session runs in a process with its own profile
directory that holds only the copies of the integrations the person allowed in private windows, and the pool refuses an
installed integration whose rows are not all allowed there as well (`private-window`). A spec of kind `on-the-fly` (an
integration its own site used with no install) never reads that switch; nothing resolves one yet. The host's sessions live in
the private directory and go with it; a host never writes into the profile.

**The pool says what happened to a host and the manager decides what it means.** `createHostPool` reports `up`, `exit` and `down` (with
whether the supervisor will start the host again) through `onEvent`, and has a `sleep` that tells the supervisor to leave the host be and
waits for the exit. The manager reads a `down` that restarts as a crash, counts it, and puts the host to sleep when the third makes it
failing, so the supervisor stops starting a host that cannot run. A host the supervisor starts again is not asked for by a call, so its
idle time is started by the `up` event as well.

**A strike has three sources and one record.** The router reports each call's outcome by provider id (`answered`, `missed`), the
channel and the hosted provider report a reply that is not the standard's shape, and the pool reports a crash; the manager keeps one
record for an integration, so the card, the Health view and the router never disagree. A miss counts only when the call had at least a
second, and also when the provider's own timer ended the call at the deadline before the router's did.

**Background hosts start after the standards are installed.** A host's channel is made when the pool forks it, by an observer the
standards register, so `launch()` is called from `src/main/index.ts` once `installStandards` has run, not from the subsystem's
`afterReady`. It starts the hosts one after the other and never rejects: a host that does not start is logged and shown as needing setup
when the cap refused it.

**An integration that is off has its host put to sleep, not ended, and the doors refuse it meanwhile.** Ending a host clears the
session, which is what removing an integration means; switching one off, or Orivon's list turning it off, keeps everything the host
stored, so `createOffSwitch` uses the pool's `sleep`. Sleeping needs no restart rule of its own: the supervisor's idle state is not a crash
and the pool resolves the spec again at every start, which is null for a row that is off. The exit takes a moment, and a page can send
`use` and `call-code` requests in it, so `createChannelHub` also reads the rows at each request (`mayRun`): the ledger still holds the
grants, because off is not removal, and would otherwise answer. A host that was put to sleep for being off is started again, when it
has Background execution, by `launch()` as the rows turn on; any other starts with its next call.

**A component's background run is supervised in its document and counted here.** The launch argument carries `background`, true only
when `installedHostSpec` found the Background execution switch on, so a page cannot ask for the second instance. The document starts
it and starts it again on its own wait (`src/integrations/background-run.ts`); it tells the channel each time the run ends, and
`createLifetimeManager` records that as the host having stopped, so a run that ends over and over makes the integration failing and
puts its host to sleep, which ends the run for good until a call is let through.

**A component's host serves the bytes it checked, not the bundle.** The loader's handler hashes the pinned tree when it is built and
does not hash again per request, which is right for a page and leaves a window for a component: its glue is code the browser runs
in a Worker. `createComponentHandler` therefore reads the module and the output folder once when the host starts, checks every file
against its leaf in the pin and the module against the hash the declaration states, and answers from those bytes alone. A path
outside the output folder, and the module itself, are not served; the document is the browser's own and is not the bundle's file of
the same name. The policy is the baseline for a bundle that holds nothing, so `script-src` stays `'self'`.

**[`channel.ts`](channel.ts)'s `onProgress` drops what it cannot place and strikes only what the bridge could not have sent.** A line is
taken for a call that is open and has a sink. A line for a call that already ended (the reply and a late line cross on the port), for a
call that has no sink and the ninth line of a second for one call (`LINES_PER_SECOND` of [`channel-progress.ts`](channel-progress.ts), twice the bridge's own rate) are dropped without a
word: the first two happen to an honest page, and a flood costs nothing to drop. A malformed line (over 100 characters, with a control
character, a fraction outside 0 to 1, or a field that is not its own) and a line for an id main never handed out are strikes: the bridge
makes neither. A sink that throws is swallowed, so a fault on the way to a screen never fails a call. The `call` message carries no field
that says whether a sink exists, and the document sends lines for every call, so no page learns whether anyone is looking: main alone
decides what to do with a line.
