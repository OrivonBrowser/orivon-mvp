# `src/main/integration-host/`: the sealed host an integration runs in

**What lives here.** The session and the view of one sealed host: the hidden, offscreen page an integration's logic runs in.
Each hosted declaration (an origin and a declaration id) has a host and a session of its own, and the origin's one
pinned bundle is served read-only to each. A host loads the integration's own files and nothing else, and nothing a page
running in it does can leave the session. The pool starts a host when asked, refuses none for room, and ends one when it is removed. The lifetime manager decides when a host is asked for without a call (Background
execution) and when it is let go (ten idle minutes).

| File | What it is |
|---|---|
| `host-partition.ts` | `hostKey`, `hostPartition`, `partitionsOfKind`, `isHostPartition` |
| `host-handler.ts` | `createHostHandler` (serves the origin's pinned bundle, sandboxed) and `sealVerdict` (which requests the session lets through) |
| `host-offer.ts`, `host-offer-hook.ts`, `carry-offer.ts`, `install-carries.ts` | What a package lends its host at `/.orivon-offer/` (DESIGN.md) |
| `host-session.ts` | `openHostSession`: the sealed session of a host, and `clearHostStorage` and `clearHostPartition` |
| `host-view.ts` | `openHostView`: the offscreen `WebContentsView` of a host, never attached to a window |
| `host-console.ts` | `relayedLevel`, `createHostConsoleLimit`: what of a hosted page's console reaches main's log |
| `share-group.ts`, `shared-*.ts` | Hosts run as Workers of a shared page ([why](DESIGN.md)); `shared-page.ts`, `shared-hosting.ts` use Electron |
| `host-process.ts` | `createHostProcess`: the adapter that gives a host the few members of `HostProcess` the supervisor uses |
| `host-pool-types.ts` | The shapes of the pool (`HostSpec`, `HostPool`, `HostPoolDeps`, `HostEvent`, `AcquireResult` and what `reading` answers) |
| `host-pool.ts`, `start-hold.ts`, `host-label.ts`, `host-refusal-log.ts` | `createHostPool`: the live hosts, one per declaration and route, what a start waits for (`holdStarts`), the memory check, the private-window rule and a host's end |
| `memory-pressure.ts` | `readMemory`, `isLow`: the machine's free memory, by system, against a line of a tenth of it. No Electron |
| `channel-failure-log.ts` | `createFailureLog`: one log line for each failed call of an installed integration and each `use` that comes back null, in a budget of its own (Reading why a call failed). |
| `channel-types.ts` | The shapes of a host's channel (`ChannelDoors`, `ChannelAccountDoor`, `ChannelDeps`, `InboundCall`, `IntegrationChannel`) |
| `channel-provisions.ts` | `createProvisions`: what a host's document provided and lacks |
| `channel.ts` | `createChannel`: the browser's end of one host's channel |
| `channel-streams.ts` | The streams a host's channel carries, read one item at a time |
| `route-instances.ts`, `route-net.ts` | `createRouteInstances`, `createLoopbackRule`, `hostNetOptions` |
| `channel.ts` (an AI agent's floors) | A host that is given `agent` is the host of an AI agent |
| `channel-hub.ts` | `createChannelHub`: gives each host the pool forks its channel, closes it when the host exits |
| `channel-lane.ts` | The page lane of a channel's places |
| `channel-retired.ts` | `createRetiredSpaces`: the stamps retired while a call waited in main |
| `channel-bucket.ts` | `createTokenBucket`: the rate a host's document may ask the browser at, a bucket that refills each second. No Electron |
| `channel-ccip.ts` | `withoutCcipRead`: no off-chain lookup through `ETH_NET_0_1.call` unless a name resolver answering a call asks ([`DESIGN.md`](DESIGN.md)) |
| `channel.ts` (the Account's door) | A host that is given `account` is answered a use of `ACCOUNT_0_1` and its calls by that door and by nothing else |
| `component-handler.ts`, `component-launch.ts` | A component's host: its module and files, each checked against the pin, and its launch |
| `component-egress.ts` | `answerEgressAsks`: whether a component host's integration holds a network kind now (No Electron) |
| `net-change.ts` | `netChanged`, `startWithNewNet` |
| `load-within.ts` | `loadWithin`: the bounded, abandonable wait for a hidden document to load (a host's and a panel's) |
| `installed-host-spec.ts` | `installedHostSpec`: what starts the host of an installed integration, from the registry and the accepted record |
| `node-hosting.ts` | `createNodeHosting`: the host an install starts to test a page or component node or name resolver, or a page data source, over the bundle it pinned, its channel expected before it forks |
| `panel-rect.ts`, `panel-view.ts` | Where an integration's page may be drawn in the window and the one view that draws it |
| `hid-panel-route.ts`, `hid-revoke.ts`, `panel-camera.ts` | What an Account's panel may ask of its session |
| `package-gui.ts`, `package-gui-page.ts`, `package-gui-place.ts`, `package-gui-runner.ts`, `package-gui-links.ts` | An installed package's page (`orivon://integrations/GUI/<name>`) |
| `runner-address.ts`, `runner-status.ts`, `panel-open.ts`, `runner-sheet.ts` | The node runner of a network node |
| `account-panel.ts`, `panel-channel.ts`, `panel-keys.ts`, `confirm-panel.ts` | The Account's panel in the confirmation sheet |
| `account-setup.ts` | An installed Account's setup |
| `net-bridge.ts`, `node-starts.ts`, `host-router.ts`, `host-routers.ts`, `answer-refusal-line.ts`, `install-check-net.ts` | `createHostNet`: the browser's end of `net` and `router` for one host |
| `secrets-bridge.ts` | `createHostSecrets`, `secretsDoor` |
| `lifetime-manager.ts` | `createLifetimeManager`: when each host starts, sleeps and is given up on |
| `condition-reports.ts` | `createConditionReports`: what an integration says of how it stands (`condition`) as `reported` strikes under `<principal>#<id>` |
| `tunnel-bridge.ts` | `createTunnelBridge`: asks the host for each stream or datagram channel of its tunnel and relays it on a port of its own behind credit windows, trusting nothing it sends |
| `tunnel-datagrams.ts` | One datagram channel, through the broker's datagram pump and sink |
| `tunnel-conditions.ts` | `createTunnelConditions`: how the connections a tunnel integration is asked to open are going |
| `removal-hold.ts` | `createRemovalHold`: integrations being removed or updated |
| `integration-off.ts` | `integrationNotOff`, `integrationRuns` and `createOffSwitch`: which integrations may run, and putting one that is off to sleep |
| `integration-host-subsystem.ts` | Publishes `ctx.integrationHost` (`integration-host.ts` is its type), the pool and the lifetime over this process's registry and routes |
| `seal-test-seam.ts`, `install-seal-seam.ts` | Test builds only: opens the seal probe's page in a host or in a control session with none of its belts and reads what the page wrote to its console, for `test/integrations/e2e-host-seal.test.ts` |

**Tied to Electron?** Every file but `host-partition.ts`, `panel-rect.ts`, `account-panel.ts`, `account-setup.ts`, `panel-channel.ts`, `panel-keys.ts`, `secrets-bridge.ts`, `runner-address.ts`, `runner-status.ts`, `panel-open.ts`, `host-handler.ts`, `host-console.ts`, `removal-hold.ts`, `component-handler.ts`, `component-launch.ts`, `component-egress.ts`, `host-process.ts`, `share-group.ts`, `shared-host.ts`, `shared-host-handler.ts`, `shared-wire.ts`, `host-pool.ts`, `host-pool-types.ts`, `start-hold.ts`, `host-label.ts`, `host-refusal-log.ts`, `memory-pressure.ts`, `installed-host-spec.ts`, `node-hosting.ts`, `net-bridge.ts`, `node-starts.ts`, `answer-refusal-line.ts`, `install-check-net.ts`, `tunnel-bridge.ts`, `tunnel-conditions.ts`, `channel.ts`, `channel-types.ts`, `channel-provisions.ts`, `channel-failure-log.ts`, `channel-streams.ts`, `channel-hub.ts`, `carry-offer.ts`, `condition-reports.ts`, `integration-off.ts`, `net-change.ts`, `load-within.ts` and `lifetime-manager.ts`, which run under plain vitest. The host itself
is a page, a message channel and a session policy, which an engine without Electron can supply
([`integration-hosting.md`](../../../docs/architecture/integration-hosting.md)).

**What it depends on.** `electron`, [`../../loader/serve/`](../../loader/serve/) (`createAppRequestHandler`,
`resolveVerifiedBundle`), [`../../broker/policy/`](../../broker/policy/) (origins, principals), [`../verifier/process-supervisor.ts`](../verifier/process-supervisor.ts) (`ProcessSupervisor`, which keeps a host running),
[`../integrations/`](../integrations/) (the registry and the record of what the person accepted, `installed-host-spec.ts` and the subsystem only: `hostHasNet`), [`../../integrations/lifetime.ts`](../../integrations/lifetime.ts) and [`strikes.ts`](../../integrations/strikes.ts) (`lifetime-manager.ts` only), and [`../../integrations/registry-model.ts`](../../integrations/registry-model.ts) (the row type, in `integration-off.ts`; `allowedInPrivateWindows`, in `account-setup.ts`), which also uses `ConfirmSpec` and `cleanPanelName` from [`../shell/confirm-sheet/confirm-spec.ts`](../shell/confirm-sheet/confirm-spec.ts) and the `IntegrationsService` type,
[`../embed/`](../embed/) (`embed-holder.ts`, so a package's page shows sites as its declaration; `embed-partitions.ts`, `clearShownPages` at removal),
[`../sessions/web-request-owner.ts`](../sessions/web-request-owner.ts), [`../route/own-proxy.ts`](../route/own-proxy.ts) and the
bypass rule in [`../route/route-controller.ts`](../route/route-controller.ts), and [`../shell/lock-navigation.ts`](../shell/lock-navigation.ts).
`channel.ts` and `channel-hub.ts` also use [`../../integrations/host-protocol.ts`](../../integrations/host-protocol.ts) (the messages and their validators),
[`../../standards/call-context.ts`](../../standards/call-context.ts) (depth and deadline arithmetic), and from the broker the error and principal
helpers, `untilEnded` and the result checks of the use transport ([`../../broker/transport/`](../../broker/transport/)), and the types of its use methods. `net-bridge.ts` also uses the broker's net dispatch, its pending dials, port registry and control limiter ([`../../broker/transport/`](../../broker/transport/)). `tunnel-bridge.ts` uses the same relay's credit windows (`port-pump.ts`, `port-sink.ts`, `port-messages.ts`) for a stream's bytes, and the subsystem also reaches [`../route/integration-tunnel-server.ts`](../route/integration-tunnel-server.ts) (the loopback server over the streams of a tunnel integration's host) and `../route/isolation-secret.ts` (the profile's secret).

**What it must never import.** The broker's capabilities, a grant, a reach or the app's own session (`channel.ts` takes the broker's two doors for an integration as functions and imports its helpers and types only): a host is handed nothing of the site
it works for, and no arm of [`../sessions/session-attribution.ts`](../sessions/session-attribution.ts) may ever name a host's
session, because attribution is what hands a page its site's grants (a unit test pins that none is). `liveCspHeaderFor`, `reachOnlyHandlerFor` and `appSession.fetch`, which
[`../children/child-host.ts`](../children/child-host.ts) uses, would give a host the site's grants, so a unit test fails on
them. No file here calls `session.webRequest`: a second listener on an event replaces the first, and the route guard and the
local-node port gate are registered on this session too. Nothing here reaches `partiesOf` or the standard router, so what a
hosted integration is told of a call stays what `ProviderContext` carries; only `channel.ts` names `onBehalfOf`, to keep the root of a chain
for the slots, the status line and the AI agent whose call it is (`channel-agent.ts` is handed that root, never the field), and a unit test pins that it sends the document none of it.

**Owner stream.** `shell`.

**Why it is so** is in [`DESIGN.md`](DESIGN.md): read it only when changing a decision there.
