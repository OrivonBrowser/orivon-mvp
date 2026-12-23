// Publishes ctx.integrationHost: the pool of sealed hosts the integrations run in, over this process's registry and routes.
// Hosts are started on demand and by nothing at launch. Must be listed after integrationsSubsystem and routeSubsystem, and
// before integrationInstallSubsystem, which ends a host before it removes the integration.
import { MessageChannelMain, app } from 'electron'
import type { MessagePortMain, WebContents } from 'electron'
import { join } from 'node:path'
import { fail } from '../../broker/errors.js'
import type { Broker } from '../../broker/broker-contracts.js'
import type { ConnectDenialReason } from '../../broker/policy/connect.js'
import type { Principal } from '../../broker/policy/principal.js'
import { createControlLimiter } from '../../broker/transport/control-limiter.js'
import type { ControlLimiter } from '../../broker/transport/control-limiter.js'
import { realPortPair } from '../../broker/transport/ipc-subsystem.js'
import { nodeLoaderStorageIn } from '../../loader/cache/node-storage.js'
import { setIntegrationHostsReader } from '../diagnostics/integration-hosts-hook.js'
import { setIntegrationReportsReader } from '../diagnostics/integration-reports.js'
import { INTEGRATION_HOST_NET_CHANNEL, INTEGRATION_HOST_SECRETS_CHANNEL, INTEGRATION_HOST_TUNNEL_PORT_CHANNEL } from '../channels.js'
import { bundlesRoot } from '../integrations/bundle-folder.js'
import { hasOneRoute, hostHasNet } from '../integrations/declared-sockets.js'
import { holdsHid } from '../integrations/hid-grant.js'
import { carriedOriginsOf } from '../integrations/listed-origins.js'
import { publishIntegrationHost } from '../registry.js'
import { createIntegrationTunnels } from '../route/integration-tunnel-server.js'
import type { IntegrationTunnels } from '../route/integration-tunnel-server.js'
import { tunnelRoutes } from '../route/found-domain-reading.js'
import { profileIsolationSecret } from '../route/isolation-secret.js'
import type { Subsystem } from '../registry.js'
import { partitionsOfKind } from './host-partition.js'
import { electronSharedHosts, workerMemberOf } from './shared-hosting.js'
import { createHostPool, hostIdOf } from './host-pool.js'
import { readMemory } from './memory-pressure.js'
import type { AcquireResult, HostPool, HostSpec } from './host-pool.js'
import { createHostProcess } from './host-process.js'
import type { HostChannel, HostProcessAdapter } from './host-process.js'
import { clearHostPartition } from './host-session.js'
import { createRemovalHold, heldCondition, heldSpecs } from './removal-hold.js'
import { createHidRevocation } from './hid-revoke.js'
import { panelMayUseCamera } from './account-panel.js'
import type { LedgerReading } from '../integrations/ledger-reading.js'
import { bindIntegrationCamera } from '../sessions/integration-camera.js'
import { openedHostOf, openHostView } from './host-view.js'
import { installedHostSpec, readInstalledHostSpec, sayHostsSplitOnce } from './installed-host-spec.js'
import { panelOpen } from './panel-open.js'
import { closePanelsOf } from './panel-view.js'
import { agentsOn, onAgentSwitch } from '../integrations/agent-switch.js'
import { createOffSwitch, hostMayOpen, integrationNotOff, integrationRuns } from './integration-off.js'
import { endHostsOnMove } from './host-moves.js'
import { TUNNEL_HOLDS } from './tunnel-holds.js'
import { hideSite, labelledSink } from './host-label.js'
import { createLifetimeManager } from './lifetime-manager.js'
import type { IntegrationLifetime, LifetimeManager } from './lifetime-manager.js'
import { testIdleMs } from '../dev/dev-integration-lifetime.js'
import type { FunctionsOf } from './installed-host-spec.js'
import { answerEgressAsks, holdsNetKind } from './component-egress.js'
import { createHostNet } from './net-bridge.js'
import { netForHost, routerForHost } from './install-check-net.js'
import { createRouterOfHost } from './host-router.js'
import { createHostRouters, releaseAtQuit } from './host-routers.js'
import { createNativeHosts } from './native-bridge.js'
import { createConnectAsker } from '../consent/ask-connect.js'
import { createConnectPrompt } from '../consent/ask-connect-prompt.js'
import type { ConnectAskBroker } from '../consent/ask-connect.js'
import { createHostSecrets, secretsDoor } from './secrets-bridge.js'
import type { HostNetDeps } from './net-bridge.js'
import { createTunnelBridge } from './tunnel-bridge.js'
import type { TunnelBridge } from './tunnel-bridge.js'
import { createTunnelConditions } from './tunnel-conditions.js'
import { nodesMayServeTunnelSites, onNodeServingChanged } from '../verifier/node-route.js'
import { systemProxyAppliesNow } from '../route/system-proxy.js'
import { onSystemProxyMoved, systemProxyKnown } from '../route/system-ways.js'
import { createAnswerRefusalLine } from './answer-refusal-line.js'
import { createLoopbackRule, createRouteInstances, hostNetOptions } from './route-instances.js'
import { routeNet } from './route-net.js'
import type { RouteInstances, RouteLabel } from './route-instances.js'
import type { TunnelKind } from '../route/route-state.js'
import type { TunnelConditions } from './tunnel-conditions.js'

/** The pool, and the one way an installed integration's host is started. */
export interface IntegrationHost extends HostPool {
  /**
   * Starts the host of an installed integration, or finds it live; resolves once its document is up. With `route`, the instance on that tunnel's route: its own
   * requests leave by that tunnel, whatever route its offering site has, and it starts at the first call that needs it.
   */
  start: (principal: Principal, route?: TunnelKind) => Promise<AcquireResult>
  /** Starts the host of a page node an install is testing, from the spec it builds, and resolves once its document is up. `end` ends it like any host. */
  startUnderTest: (spec: HostSpec) => Promise<AcquireResult>
  /** Calls `observer` with the principal, the adapter, the route (none for the own host) and the kind of every host the pool forks, before the document is opened. The channel of the host is made there. */
  onFork: (observer: (principal: Principal, adapter: HostProcessAdapter, route: TunnelKind | undefined, kind: HostSpec['kind']) => unknown) => void
  /** How long each host lives and whether the integration behind it is well. */
  readonly lifetime: IntegrationLifetime
  /** Starts the host of every integration given Background execution. Once the channels can be made (the standards' providers are installed), and never rejects. */
  launch: () => Promise<void>
  /** The control budget every door of an integration's host counts against, per principal. The browser's panel of an Account counts against it too, so a panel is metered as its host is. */
  readonly limiter: ControlLimiter
  /** The loopback SOCKS5 server of each tunnel integration that carries something now, over the streams its host opens. */
  readonly tunnels: IntegrationTunnels
  /** How many connections the tunnel integration of `principal` carries now. */
  readonly tunnelConnections: (principal: string) => number
  /** Whether the connections a tunnel integration is asked to open are being refused, and why: what its row says while it is, read when the row's health is asked. */
  readonly tunnelHealth: Pick<TunnelConditions, 'conditionOf' | 'onChange'>
  /** Sets how the functions a standard names for a code are read, which a component's host needs to know what to provide. The standards hand it over: this subsystem never reaches them. */
  functionsFrom: (read: FunctionsOf) => void
  /** Sets where the host of an integration its site brought for itself is read from, when the principal is not an installed one. The on-the-fly service hands it over: this subsystem never reaches it. */
  onTheFlyFrom: (read: (principal: Principal) => HostSpec | null) => void
  /** The removal of an installed integration begins: from here no host and no tunnel server starts for it, though its row is still listed, until `allowStarts`. Counted. */
  refuseStarts: (principal: Principal, why?: string) => void
  /** One removal of the integration is over, because its row is gone or the removal was refused. */
  allowStarts: (principal: Principal) => void
}

/** Whether the system may send a connection through a proxy, for a reader that cannot wait: unknown counts as one, and so do settings that send some addresses through it. */
const systemProxyMayApply = (): boolean => systemProxyKnown() || systemProxyAppliesNow()

export function createIntegrationHostSubsystem (): Subsystem {
  let pool: HostPool | undefined
  let lifetime: LifetimeManager | undefined
  let servers: IntegrationTunnels | undefined
  let instances: RouteInstances | undefined
  let ledgerWatch: (() => void) | undefined
  // The ports hosts hold on the person's router are let go of before Orivon ends, and waited for.
  const routers = createHostRouters()
  // The programs hosts have started are ended with their host, with what allowed them, and before Orivon ends.
  let natives: ReturnType<typeof createNativeHosts> | undefined
  return {
    name: 'integration-host',
    afterReady: (ctx) => {
      const { integrations, routes } = ctx
      if (integrations === undefined || routes === undefined) {
        console.error('[integration-host] hosting integrations is not available: the registry or the routes did not start')
        return
      }
      const userData = app.getPath('userData')
      // Every part says its lines through one sink, which writes the principals in them as the pool does: the lines of a private session carry no site.
      const warn = labelledSink((message: string) => { console.warn(message) }, ctx.privateSession)
      const bundles = nodeLoaderStorageIn(bundlesRoot(userData))
      const observers: Array<(principal: Principal, adapter: HostProcessAdapter, route: TunnelKind | undefined, kind: HostSpec['kind']) => unknown> = []
      let functionsOf: FunctionsOf = () => []
      let onTheFlySpec: (principal: Principal) => HostSpec | null = () => null
      const views = new Set<unknown>()
      let manager: LifetimeManager | undefined
      /** The streams a tunnel host carries; a host that is no tunnel's has none. */
      const bridges = new WeakMap<HostProcessAdapter, TunnelBridge>()
      /** The broker's sockets, read when a host asks: this subsystem starts before the broker is published. */
      const liveBroker = (): Broker => {
        if (ctx.broker === undefined) throw fail('internal', 'the broker is not published yet')
        return ctx.broker
      }
      /** The one asker of an address an integration's page names that its declaration does not cover (`askConnect`), over the broker as it is when a page asks. */
      const askBroker: ConnectAskBroker = {
        app: { manifest: async (principal) => await liveBroker().app.manifest(principal), grants: async (principal) => await liveBroker().app.grants(principal) },
        grant: async (principal, capability, patterns) => await liveBroker().grant(principal, capability, patterns)
      }
      const askConnect = createConnectAsker({ broker: askBroker, consent: createConnectPrompt(askBroker), log: warn })
      /** The local ports each route's hosts listen on: a host never connects to one that a host on another route holds. */
      const loopback = createLoopbackRule(nodesMayServeTunnelSites)
      /**
       * The sockets of a host on `route` (the declaration's own host when none): the broker's own, read when asked, with the route the host runs on and the loopback
       * rule; a listener or a datagram socket the host opens holds its local port for its route until it closes.
       */
      const viaTunnel = tunnelRoutes(routes)
      const netOf = (route: TunnelKind | undefined, answerRefused?: (reason: ConnectDenialReason) => void): HostNetDeps['net'] => {
        const label: RouteLabel = route ?? 'own'
        return routeNet(() => liveBroker().netOn(hostNetOptions(route, viaTunnel, loopback, answerRefused)), label, loopback)
      }
      const limiter = createControlLimiter(() => Date.now())
      const workerHosts = electronSharedHosts(routes.controller, (origin, bundleHash) => ctx.integrationInstall?.carriedPacket?.(origin, bundleHash) === true)
      const tunnelConditions = createTunnelConditions({ log: warn, privateSession: ctx.privateSession })
      /** Whether each live host but one an install is testing was started with `net`, so a change of what its declaration declares ends a host whose `net` was fixed at its start. A test host is left out: no row speaks for it, and it ends with its test. */
      const netAtFork = new Map<string, { readonly principal: Principal, readonly egress: boolean }>()
      /** Whether each live host was started with Background execution, so switching it off or on later changes a host that is already up. */
      const backgroundAtFork = new Map<Principal, boolean>()
      // A socket that is open is not asked again. A grant that moves ends the sockets it carried through the broker; what the rows say moves them here: a row turned off or removed ends its sockets, and a host
      // whose declaration now declares a socket kind it had not (or no longer declares one) starts again, with `net` as the declaration now says.
      const endUnheld = (): void => {
        const moved = new Set<string>()
        const live = new Set<string>(pool?.live() ?? [])
        for (const { principal, egress } of netAtFork.values()) {
          if (live.has(principal) && egress !== hostHasNet(integrations, principal)) moved.add(principal)
        }
        ctx.broker?.revokeIntegrations((principal) => moved.has(principal) || !runsNow(principal)).catch((error: unknown) => { warn(`[integration-host] ending the sockets of an integration failed: ${String(error)}`) })
        for (const principal of moved) pool?.end(principal as Principal).catch((error: unknown) => { warn(`[integration-host] restarting a host for its network failed: ${String(error)}`) })
      }
      /**
       * Whether a row of the integration lets it run: a row turned off or removed has no host, and what its sockets still carry ends. The doors of its network and its secrets ask the same
       * question at every request, so an integration that is off is refused there whether or not its host has left, and a grant the ledger still holds is not a reason to serve it.
       */
      const runsNow = (principal: string): boolean => integrationRuns(integrations.entries(), principal as Principal, agentsOn())
      integrations.onChange(endUnheld)
      /** A host that asked for a port on the person's router leaves, and starts again when it runs in the background, so that it asks again under the system's proxy as it is now. */
      const startAgain = (principal: Principal): void => {
        const again = async (): Promise<void> => { await pool?.sleep(principal); await manager?.applyBackground(principal) }
        again().catch((error: unknown) => { warn(`[integration-host] starting a host again after the system's proxy moved failed: ${String(error)}`) })
      }
      /** Whether a tunnel host carries open connections: putting it to sleep would reset them, so neither the pool nor the lifetime does. */
      const carriesConnections = (principal: Principal, route?: TunnelKind): boolean => {
        const adapter = made.adapterOf(principal, route)
        return adapter !== undefined && (bridges.get(adapter)?.size() ?? 0) > 0
      }
      natives = createNativeHosts({ integrations, broker: () => ctx.broker, limiter, privateSession: ctx.privateSession, home: app.getPath('home'), workRoot: join(userData, 'native-work'), log: warn })
      const programs = natives
      integrations.onChange(() => { programs.recheck() })
      integrations.grants.onChange(() => { programs.recheck() })
      const made = createHostPool({
        privateSession: ctx.privateSession,
        // An instance on a route is no state of the integration's own host: the lifetime reads the declaration's own host alone.
        onEvent: (principal, event, route) => { if (route === undefined) manager?.onEvent(principal, event) },
        busy: (principal, route) => carriesConnections(principal, route) || (route === undefined && panelOpen(principal)),
        memory: { read: () => readMemory() },
        fork: (spec) => {
          let hostContents: WebContents | undefined
          // A node an install is testing is given the network its declaration declares for the length of the test; no row says what it should hold, so nothing here ends it for what the rows say.
          if (spec.kind !== 'install-check') netAtFork.set(hostIdOf(spec.principal, spec.route), { principal: spec.principal, egress: spec.egress })
          if (spec.route === undefined) backgroundAtFork.set(spec.principal, spec.background)
          const adapter = createHostProcess({
            open: async () => {
              const packageName = ctx.integrationInstall?.packageNames.of(spec.origin)?.name
              if (spec.worker !== undefined) return await workerHosts.open(workerMemberOf(spec, spec.worker, packageName, (text) => hideSite(text, spec.principal, spec.origin, ctx.privateSession)))
              const host = await openHostView({
                origin: spec.origin,
                declarationId: spec.declarationId,
                kind: spec.kind,
                runs: () => runsNow(spec.principal),
                ...(spec.route === undefined ? {} : { route: spec.route }),
                source: spec.source,
                entryUrl: spec.entryUrl,
                ...(spec.provides === undefined ? {} : { provides: spec.provides }),
                preload: join(import.meta.dirname, spec.component === undefined ? '../preload/integration-host.js' : '../preload/integration-component-host.js'),
                tunnelOf: (target) => routes.controller.tunnelOf(target),
                hide: (text) => hideSite(text, spec.principal, spec.origin, ctx.privateSession),
                egress: spec.egress,
                tunnel: spec.tunnel,
                ...(spec.tunnelDatagrams === true ? { tunnelDatagrams: true } : {}),
                ...(spec.agent === true ? { agent: true } : {}),
                ...(spec.native === true ? { native: true } : {}),
                // A test build hands a page host the value it was given under the name of its own package, and no other (`orivonIntegration.testValue`).
                ...(packageName === undefined ? {} : { packageName }),
                ...(spec.component === undefined ? {} : { component: spec.component }),
                beforeLoad: (contents) => {
                  hostContents = contents
                  // A page host is given `secrets`, answered for the integration it runs for and from its main frame only; a component's document runs no page script and has none.
                  if (spec.component === undefined) {
                    const hostSecrets = createHostSecrets({ mainFrame: () => (contents.isDestroyed() ? null : contents.mainFrame), door: secretsDoor(spec.principal, () => ctx.broker, limiter, () => runsNow(spec.principal), spec.route) })
                    contents.ipc.handle(INTEGRATION_HOST_SECRETS_CHANNEL, async (event, envelope) => await hostSecrets.handle(event, envelope))
                  }
                  if (spec.native === true && spec.component === undefined) programs.attach(spec, contents)
                  if (!spec.egress) return
                  if (spec.component !== undefined) {
                    answerEgressAsks({ ipc: contents.ipc, mainFrame: () => (contents.isDestroyed() ? null : contents.mainFrame) }, async () => await holdsNetKind(async () => await liveBroker().app.grants(spec.principal)))
                  }
                  const hostNet = createHostNet({ principal: spec.principal, mainFrame: () => (contents.isDestroyed() ? null : contents.mainFrame), net: netForHost(spec.kind, netOf(spec.route, createAnswerRefusalLine(warn))), router: routerForHost(spec.kind, () => routers.track(createRouterOfHost({ principal: spec.principal, broker: liveBroker, runs: () => hostMayOpen(spec, integrations.entries(), agentsOn()), ...(spec.route === undefined ? {} : { route: spec.route }), tunnel: spec.tunnel, proxy: { applies: systemProxyMayApply, onMoved: onSystemProxyMoved, startAgain: () => { startAgain(spec.principal) } }, log: warn }))), runs: () => hostMayOpen(spec, integrations.entries(), agentsOn()), createPortPair: realPortPair, limiter, log: warn, ...(spec.tunnel ? { refused: (host: string) => { tunnelConditions.egressRefused(spec.principal, host) } } : {}), ...(spec.kind === 'install-check' ? {} : { askConnect: askConnect.forHost(spec.principal) }) })
                  contents.ipc.handle(INTEGRATION_HOST_NET_CHANNEL, async (event, envelope) => await hostNet.handle(event, envelope))
                  contents.once('destroyed', () => { hostNet.close().catch(() => undefined) })
                }
              })
              // Nothing else refers to the view, and a view that is collected takes its contents with it: the host would vanish while in use.
              views.add(host.view)
              host.webContents.once('destroyed', () => {
                views.delete(host.view)
              })
              return openedHostOf(host)
            },
            channel: () => new MessageChannelMain() as unknown as HostChannel,
            // A host that does not open is told by the pool, once and counted, with this `hide` applied to its reason.
            hide: (text) => hideSite(text, spec.principal, spec.origin, ctx.privateSession)
          })
          // Every kind of host leaves by its exit, a Worker of a shared page too, so what was noted at its start is dropped here.
          adapter.on('exit', () => {
            netAtFork.delete(hostIdOf(spec.principal, spec.route))
            if (spec.route === undefined) backgroundAtFork.delete(spec.principal)
          })
          if (spec.tunnel) {
            const bridge = createTunnelBridge({
              principal: spec.principal,
              send: (message) => { adapter.postMessage(message); return !adapter.exited },
              // A port is a bearer capability: only the host's main frame is handed it, and nothing else holds the other end.
              deliver: (id, port) => {
                if (hostContents === undefined || hostContents.isDestroyed()) return false
                try {
                  hostContents.mainFrame.postMessage(INTEGRATION_HOST_TUNNEL_PORT_CHANNEL, { handleId: String(id) }, [port as MessagePortMain])
                  return true
                } catch {
                  return false
                }
              },
              createPortPair: realPortPair,
              log: warn
            })
            bridges.set(adapter, bridge)
            // The wait for the document to register its opener counts from when the document is open, not from the fork.
            adapter.opened.then((o) => { if (o.ok) bridge.hostOpened() }).catch(() => undefined)
            adapter.on('message', (data) => { bridge.receive(data) })
            // Every stream ends in the turn the host does, so a connection routed through it never outlives the tunnel.
            adapter.on('exit', () => { bridge.close() })
          }
          for (const observe of observers) observe(spec.principal, adapter, spec.route, spec.kind)
          return adapter
        },
        // A host the pool no longer holds has no kind: both of its declaration's sessions are cleared, the one in memory costing nothing when it was never made.
        clearStorage: async (origin, declarationId, kind) => {
          for (const each of kind === undefined ? (['installed', 'on-the-fly'] as const) : [kind]) {
            // The declaration's own session and the one of each route's instance.
            for (const partition of partitionsOfKind(each, origin, declarationId)) await clearHostPartition(partition, userData)
          }
        },
        log: warn
      })
      pool = made
      // A report states each host by its kind, source and state, never by the integration it belongs to.
      setIntegrationHostsReader(() => {
        const { hosts, lastSlept } = made.reading()
        return { hosts: hosts.map(({ kind, background, source, state, route }) => ({ kind, background, source, state, route: route ?? 'own' })), ...(lastSlept === undefined ? {} : { lastSlept }) }
      })
      // The spec of a node an install is testing is the one given, and it is forgotten once the host has ended.
      const testing = new Map<Principal, HostSpec>()
      // An integration being removed has no spec until its row is gone: every start, restart and tunnel server reads its spec through here.
      const removal = createRemovalHold()
      const saySplit = sayHostsSplitOnce(warn)
      const { specOf, lifetimeSpecOf } = heldSpecs({
        hold: removal,
        testing,
        installed: (principal) => installedHostSpec(integrations, bundles, principal, (code) => functionsOf(code), agentsOn(), saySplit),
        onTheFly: (principal) => onTheFlySpec(principal)
      })
      const installedPrincipals = (): Principal[] => [...new Set(integrations.entries().flatMap((entry) => entry.principal === undefined ? [] : [entry.principal]))]
      manager = createLifetimeManager({
        pool: made,
        specOf: lifetimeSpecOf,
        whyNone: (principal) => {
          if (removal.holds(principal)) return removal.whyHeld(principal) ?? 'its removal is under way'
          const read = readInstalledHostSpec(integrations, bundles, principal, (code) => functionsOf(code), agentsOn())
          return 'none' in read ? read.none : undefined
        },
        busy: (principal) => carriesConnections(principal) || panelOpen(principal),
        live: (principal) => made.live().includes(principal),
        installed: installedPrincipals,
        nameOf: (principal) => integrations.entries().find((entry) => entry.principal === principal)?.name,
        isAgent: (principal) => integrations.entries().some((entry) => entry.principal === principal && entry.type === 'ai-agent'),
        ...(testIdleMs() === undefined ? {} : { idleMs: testIdleMs() as number }),
        privateSession: ctx.privateSession,
        log: warn
      })
      lifetime = manager
      const kept = manager
      // What each integration says of itself in a bug report, read when a report is made, under the name the person knows it by.
      setIntegrationReportsReader(() => kept.statements().map(({ principal, ...statement }) => ({ ...statement, name: integrations.entries().find((entry) => entry.principal === principal)?.name ?? 'An integration' })))
      // A host that answers a call it was handed for a tunnel goes on with the route its next connection reads: when that route moves the host leaves, and one that runs in the background starts again on the new one.
      endHostsOnMove({ pool: made, holds: TUNNEL_HOLDS, onMoved: routes.onHostsMoved, restart: async (principal) => { await kept.applyBackground(principal) }, log: warn })
      // The tunnels' websites are served by an instance on their route; every instance is put to sleep when a tunnel moves, and starts again at its next call.
      const onRoutes = createRouteInstances({
        pool: made,
        specOf,
        // A page that declares a port to listen on, or a program to run, has one route, so no instance of it is made on another.
        oneRoute: (principal) => integrations.entries().some((entry) => entry.principal === principal && entry.declaration !== undefined && hasOneRoute(entry.declaration)),
        busy: (principal, route) => carriesConnections(principal, route),
        // Whether the nodes serve a tunnel's websites decides what an instance's loopback may reach and whether it may listen, asked when it connects or listens: when it changes, each starts again with what it now is.
        onNodeServing: onNodeServingChanged,
        log: warn
      })
      instances = onRoutes
      routes.hub.onChange((_origin, _routed, cause) => {
        if (cause === 'proxy') onRoutes.sleepAll().catch((error: unknown) => { warn(`[integration-host] putting the instances on a moved route to sleep failed: ${String(error)}`) })
      })
      // The person switched Background execution on or off for an integration already known: a host that is up under the other setting leaves,
      // and one that now has the grant starts. An integration seen for the first time (an install) starts with the next launch, as before.
      const lastBackground = new Map<Principal, boolean>()
      const settleBackground = (): void => {
        const live = new Set(made.live())
        for (const principal of new Set([...live, ...installedPrincipals()])) {
          const current = specOf(principal)?.background
          if (current === undefined) {
            lastBackground.delete(principal)
            continue
          }
          const before = backgroundAtFork.get(principal) ?? lastBackground.get(principal)
          lastBackground.set(principal, current)
          if (before === undefined || before === current) continue
          kept.applyBackground(principal).catch((error: unknown) => { warn(`[integration-host] applying the background setting of a host failed: ${String(error)}`) })
        }
      }
      integrations.onChange(settleBackground)
      integrations.grants.onChange(settleBackground)
      // An Account that loses its device grant keeps no device open, and one that loses its camera grant keeps no camera open: its panel is
      // closed and its host leaves (its session keeps what it stored). Both grants are the ledger's, read at each question as well; the ledger is
      // the broker's, which is published after this starts, so a read before it is there says nothing is granted and nothing is registered.
      const ledger: LedgerReading = { grantedPatternsSync: (principal, kind) => ctx.broker?.app.grantedPatternsSync(principal, kind), isRegisteredSync: (principal) => ctx.broker?.app.isRegisteredSync(principal) === true }
      const endHolder = (what: string) => (principal: Principal): void => {
        closePanelsOf(principal)
        made.sleep(principal).catch((error: unknown) => { warn(`[integration-host] ${principal} lost its ${what} grant and its host did not leave: ${String(error)}`) })
      }
      const carried = carriedOriginsOf(ctx)
      const revocations = [
        createHidRevocation({ holding: () => installedPrincipals().filter((principal) => holdsHid(integrations, ledger, principal)), end: endHolder('device') }),
        createHidRevocation({ holding: () => installedPrincipals().filter((principal) => panelMayUseCamera(integrations, ledger, principal, carried)), end: endHolder('camera') })
      ]
      // The first time the broker is there its ledger is listened to, and what is held then is the baseline a later revocation is measured from.
      const settleGrants = (): void => {
        if (ledgerWatch === undefined && ctx.broker !== undefined) {
          ledgerWatch = ctx.broker.onGrantsChanged((_principal, scope) => {
            if (scope === 'code') return
            programs.recheck()
            for (const revocation of revocations) revocation.settle()
          }, 'integration-hosts')
          for (const revocation of revocations) revocation.settle()
        }
        for (const revocation of revocations) revocation.settle()
      }
      bindIntegrationCamera({ mayUse: (principal) => panelMayUseCamera(integrations, ledger, principal as Principal, carried) })
      integrations.onChange(settleGrants)
      integrations.grants.onChange(settleGrants)
      // An integration switched off, or turned off by Orivon's list, keeps no host: the host leaves and its storage stays. Switched on again, its Background host starts.
      const offSwitch = createOffSwitch({
        pool: made,
        installed: installedPrincipals,
        isOn: (principal) => testing.has(principal) || integrationNotOff(integrations.entries(), principal, agentsOn()),
        resumed: (principal) => { kept.applyBackground(principal).catch((error: unknown) => { warn(`[integration-host] starting the background host of an integration switched on failed: ${String(error)}`) }) },
        log: warn
      })
      integrations.onChange(offSwitch.settle)
      integrations.grants.onChange(offSwitch.settle)
      // The person's switch for AI agents decides whether an agent's host may run, as its row does.
      onAgentSwitch(offSwitch.settle)
      const tunnels = createIntegrationTunnels({
        profileSecret: profileIsolationSecret(userData),
        canRun: (principal) => specOf(principal)?.tunnel === true,
        openThrough: async (principal, host, port, isolation, signal) => {
          const started = await kept.start(principal)
          if (!started.ok) throw fail('unreachable', 'the tunnel integration cannot be started')
          const bridge = bridges.get(started.adapter)
          if (bridge === undefined) throw fail('unreachable', 'this integration is not a tunnel')
          made.touch(principal)
          return await tunnelConditions.watch(principal, host, async () => await bridge.openThrough(host, port, isolation, signal))
        },
        openDatagrams: async (principal, isolation, signal) => {
          const started = await kept.start(principal)
          if (!started.ok) throw fail('unreachable', 'the tunnel integration cannot be started')
          const bridge = bridges.get(started.adapter)
          if (bridge === undefined) throw fail('unreachable', 'this integration is not a tunnel')
          made.touch(principal)
          return await bridge.openDatagrams(isolation, signal)
        },
        carriesDatagrams: (principal) => specOf(principal)?.tunnelDatagrams === true
      })
      servers = tunnels
      // A server of a tunnel that stopped being one the person allowed does not keep listening.
      const stopUnheldTunnels = (): void => {
        tunnels.stopWhere((principal) => specOf(principal)?.tunnel !== true).catch((error: unknown) => { warn(`[integration-host] stopping the tunnel of an integration failed: ${String(error)}`) })
      }
      integrations.onChange(stopUnheldTunnels)
      integrations.grants.onChange(stopUnheldTunnels)
      publishIntegrationHost(ctx, {
        ...made,
        start: async (principal, route) => route === undefined ? await kept.start(principal) : await onRoutes.start(principal, route),
        startUnderTest: async (spec) => {
          testing.set(spec.principal, spec)
          return await made.acquire(spec.principal, () => testing.get(spec.principal) ?? null, undefined, () => testing.has(spec.principal) ? undefined : 'the spec of the test was taken back before its turn came')
        },
        // The server goes first, so no connection is accepted for a host that is on its way out. An integration that is removed leaves nothing behind: not its host, its session, or the record of how it answered.
        // With a kind, only a host of that kind goes, and the record of an installed integration of the same principal stays.
        end: async (principal, kind) => {
          try {
            if (kind === undefined) await tunnels.stop(principal)
            await made.end(principal, kind)
          } finally {
            if (kind === undefined || testing.get(principal)?.kind === kind) testing.delete(principal)
            if (kind === undefined || specOf(principal) === null) {
              offSwitch.forget(principal)
              kept.forget(principal)
              tunnelConditions.forget(principal)
            }
          }
        },
        onFork: (observer) => { observers.push(observer) },
        launch: async () => {
          // Web pages, which this waits for, may give up on the putting back: what it brings is read again when it ends, so a later revocation is measured from it.
          ctx.integrationInstall?.putBack?.then(settleGrants).catch((error: unknown) => { warn(`[integration-host] reading the grants once the installed integrations were put back failed: ${String(error)}`) })
          settleGrants()
          settleBackground()
          await kept.launch()
        },
        functionsFrom: (read) => { functionsOf = read },
        onTheFlyFrom: (read) => { onTheFlySpec = read },
        refuseStarts: removal.refuse,
        allowStarts: removal.allow,
        lifetime: {
          stateOf: kept.stateOf, failing: kept.failing, skipped: kept.skipped, conditionOf: heldCondition(removal, kept.conditionOf), report: kept.report, reportFacts: kept.reportFacts,
          strike: kept.strike, noteLack: kept.noteLack, lacksOf: kept.lacksOf, backgroundEnded: kept.backgroundEnded, outcomes: kept.outcomes, states: kept.states, onChange: kept.onChange
        },
        limiter,
        tunnels,
        tunnelConnections: (principal) => {
          const adapter = made.adapterOf(principal as Principal)
          return adapter === undefined ? 0 : bridges.get(adapter)?.size() ?? 0
        },
        tunnelHealth: tunnelConditions
      })
    },
    beforeQuit: async () => {
      ledgerWatch?.()
      await releaseAtQuit(routers, natives)
      await servers?.stopAll()
      lifetime?.shutdown()
      instances?.shutdown()
      await pool?.shutdown()
    }
  }
}

export const integrationHostSubsystem: Subsystem = createIntegrationHostSubsystem()
