// Publishes ctx.integrationHost: the pool of sealed hosts the integrations run in, over this process's registry and routes.
// Hosts are started on demand and by nothing at launch. Must be listed after integrationsSubsystem and routeSubsystem, and
// before integrationInstallSubsystem, which ends a host before it removes the integration.
import { MessageChannelMain, app } from 'electron'
import type { MessagePortMain, WebContents } from 'electron'
import { join } from 'node:path'
import { fail } from '../../broker/errors.js'
import type { Broker } from '../../broker/broker-contracts.js'
import type { Principal } from '../../broker/policy/principal.js'
import { createControlLimiter } from '../../broker/transport/control-limiter.js'
import type { ControlLimiter } from '../../broker/transport/control-limiter.js'
import { realPortPair } from '../../broker/transport/ipc-subsystem.js'
import { nodeLoaderStorageIn } from '../../loader/cache/node-storage.js'
import type { IntegrationHostsReading } from '../diagnostics/diagnostics-facts.js'
import { setIntegrationHostsReader } from '../diagnostics/integration-hosts-hook.js'
import { INTEGRATION_HOST_NET_CHANNEL, INTEGRATION_HOST_SECRETS_CHANNEL, INTEGRATION_HOST_TUNNEL_PORT_CHANNEL } from '../channels.js'
import { bundlesRoot } from '../integrations/bundle-folder.js'
import { egressReachKey, holdsEgress, reachEndsHost } from '../integrations/egress-grant.js'
import { holdsHid } from '../integrations/hid-grant.js'
import { publishIntegrationHost } from '../registry.js'
import { createIntegrationTunnels } from '../route/integration-tunnel-server.js'
import type { IntegrationTunnels } from '../route/integration-tunnel-server.js'
import { profileIsolationSecret } from '../route/isolation-secret.js'
import type { Subsystem } from '../registry.js'
import { partitionOfKind } from './host-partition.js'
import { createHostPool } from './host-pool.js'
import type { AcquireResult, HostPool, HostSpec } from './host-pool.js'
import { createHostProcess } from './host-process.js'
import type { HostChannel, HostProcessAdapter } from './host-process.js'
import { clearHostPartition } from './host-session.js'
import { createRemovalHold, heldSpecs } from './removal-hold.js'
import { createHidRevocation } from './hid-revoke.js'
import { panelMayUseCamera } from './account-panel.js'
import type { LedgerReading } from '../integrations/ledger-reading.js'
import { bindIntegrationCamera } from '../sessions/integration-camera.js'
import { openedHostOf, openHostView } from './host-view.js'
import { installedHostSpec } from './installed-host-spec.js'
import { panelOpen } from './panel-open.js'
import { closePanelsOf } from './panel-view.js'
import { agentsOn, onAgentSwitch } from '../integrations/agent-switch.js'
import { createOffSwitch, integrationNotOff } from './integration-off.js'
import { createLifetimeManager } from './lifetime-manager.js'
import type { IntegrationLifetime, LifetimeManager } from './lifetime-manager.js'
import { testIdleMs } from '../dev/dev-integration-lifetime.js'
import type { FunctionsOf } from './installed-host-spec.js'
import { builtinAgentSpec, builtinHostSource } from '../builtin-agent/host-spec.js'
import { answerEgressAsks, holdsNetKind } from './component-egress.js'
import { createHostNet } from './net-bridge.js'
import { createHostSecrets, secretsDoor } from './secrets-bridge.js'
import type { HostNetDeps } from './net-bridge.js'
import { createTunnelBridge } from './tunnel-bridge.js'
import type { TunnelBridge } from './tunnel-bridge.js'
import { createTunnelConditions } from './tunnel-conditions.js'
import type { TunnelConditions } from './tunnel-conditions.js'

/** The pool, and the one way an installed integration's host is started. */
export interface IntegrationHost extends HostPool {
  /** Starts the host of an installed integration, or finds it live; resolves once its document is up. */
  start: (principal: Principal) => Promise<AcquireResult>
  /** Starts the host of a page node an install is testing, from the spec it builds, and resolves once its document is up. `end` ends it like any host. */
  startUnderTest: (spec: HostSpec) => Promise<AcquireResult>
  /** Calls `observer` with the principal and the adapter of every host the pool forks, before the document is opened. The channel of the host is made there. */
  onFork: (observer: (principal: Principal, adapter: HostProcessAdapter) => unknown) => void
  /** How long each host lives and whether the integration behind it is well. */
  readonly lifetime: IntegrationLifetime
  /** Starts the host of every integration given Background execution. Once the channels can be made (the standards' providers are installed), and never rejects. */
  launch: () => Promise<void>
  /** The control budget every door of an integration's host counts against, per principal. The browser's panel of an Account counts against it too, so a panel is metered as its host is. */
  readonly limiter: ControlLimiter
  /** The loopback SOCKS5 server of each tunnel integration that carries something now, over the streams its host opens. */
  readonly tunnels: IntegrationTunnels
  /** Whether the connections a tunnel integration is asked to open are being refused, and why: what its row says while it is, read when the row's health is asked. */
  readonly tunnelHealth: Pick<TunnelConditions, 'conditionOf' | 'onChange'>
  /** Sets how the functions a standard names for a code are read, which a component's host needs to know what to provide. The standards hand it over: this subsystem never reaches them. */
  functionsFrom: (read: FunctionsOf) => void
  /** Sets where the host of an integration its site brought for itself is read from, when the principal is not an installed one. The on-the-fly service hands it over: this subsystem never reaches it. */
  onTheFlyFrom: (read: (principal: Principal) => HostSpec | null) => void
  /** The removal of an installed integration begins: from here no host and no tunnel server starts for it, though its row is still listed, until `allowStarts`. Counted. */
  refuseStarts: (principal: Principal) => void
  /** One removal of the integration is over, because its row is gone or the removal was refused. */
  allowStarts: (principal: Principal) => void
}

export function createIntegrationHostSubsystem (): Subsystem {
  let pool: HostPool | undefined
  let lifetime: LifetimeManager | undefined
  let servers: IntegrationTunnels | undefined
  let ledgerWatch: (() => void) | undefined
  return {
    name: 'integration-host',
    afterReady: (ctx) => {
      const { integrations, routes } = ctx
      if (integrations === undefined || routes === undefined) {
        console.error('[integration-host] hosting integrations is not available: the registry or the routes did not start')
        return
      }
      const userData = app.getPath('userData')
      const bundles = nodeLoaderStorageIn(bundlesRoot(userData))
      const preload = join(import.meta.dirname, '../preload/integration-host.js')
      const observers: Array<(principal: Principal, adapter: HostProcessAdapter) => unknown> = []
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
      const liveNet = (): Broker['net'] => liveBroker().net
      const net: HostNetDeps['net'] = {
        connect: async (...args) => await liveNet().connect(...args),
        connectSecure: async (...args) => await liveNet().connectSecure(...args),
        lookup: async (...args) => await liveNet().lookup(...args),
        udpBind: async (...args) => await liveNet().udpBind(...args),
        listen: async (...args) => await liveNet().listen(...args),
        listenSecure: async (...args) => await liveNet().listenSecure(...args)
      }
      const limiter = createControlLimiter(() => Date.now())
      const tunnelConditions = createTunnelConditions({ log: (message) => { console.warn(message) } })
      /** The reach each live host was started under, so a change of what the person holds ends a host whose `net` was fixed at its start. */
      const reachAtFork = new Map<Principal, string>()
      /** Whether each live host was started with Background execution, so switching it off or on later changes a host that is already up. */
      const backgroundAtFork = new Map<Principal, boolean>()
      // A socket that is open is not asked again: when a change takes an integration's network away, or moves the servers it reaches, its sockets end.
      const revokeUnheld = (): void => {
        const moved = new Set<string>()
        for (const principal of pool?.live() ?? []) {
          const atFork = reachAtFork.get(principal)
          if (atFork !== undefined && reachEndsHost(atFork, egressReachKey(integrations, principal))) moved.add(principal)
        }
        ctx.broker?.revokeIntegrations((principal) => moved.has(principal) || !holdsEgress(integrations, principal)).catch((error: unknown) => { console.warn(`[integration-host] ending the sockets of an integration failed: ${String(error)}`) })
        // The next start forks the host with the network it now holds.
        for (const principal of moved) pool?.end(principal as Principal).catch((error: unknown) => { console.warn(`[integration-host] restarting a host for its network failed: ${String(error)}`) })
      }
      integrations.onChange(revokeUnheld)
      integrations.grants.onChange(revokeUnheld)
      /** Whether a tunnel host carries open connections: putting it to sleep would reset them, so neither the pool nor the lifetime does. */
      const carriesConnections = (principal: Principal): boolean => {
        const adapter = made.adapterOf(principal)
        return adapter !== undefined && (bridges.get(adapter)?.size() ?? 0) > 0
      }
      const made = createHostPool({
        privateSession: ctx.privateSession,
        onEvent: (principal, event) => { manager?.onEvent(principal, event) },
        busy: (principal) => carriesConnections(principal) || panelOpen(principal),
        fork: (spec) => {
          let hostContents: WebContents | undefined
          reachAtFork.set(spec.principal, spec.reach ?? (spec.egress ? 'type' : 'none'))
          backgroundAtFork.set(spec.principal, spec.background)
          const adapter = createHostProcess({
            open: async () => {
              const packageName = ctx.integrationInstall?.packageNames.of(spec.origin)?.name
              const host = await openHostView({
                origin: spec.origin,
                declarationId: spec.declarationId,
                kind: spec.kind,
                source: spec.source,
                entryUrl: spec.entryUrl,
                ...(spec.provides === undefined ? {} : { provides: spec.provides }),
                preload,
                tunnelOf: (target) => routes.controller.tunnelOf(target),
                egress: spec.egress,
                ...(spec.servers === undefined ? {} : { servers: spec.servers }),
                tunnel: spec.tunnel,
                ...(spec.agent === true ? { agent: true } : {}),
                // A test build hands a page host the value it was given under the name of its own package, and no other (`orivonIntegration.testValue`).
                ...(packageName === undefined ? {} : { packageName }),
                ...(spec.component === undefined ? {} : { component: spec.component }),
                beforeLoad: (contents) => {
                  hostContents = contents
                  // A page host is given `secrets`, answered for the integration it runs for and from its main frame only; a component's document runs no page script and has none.
                  if (spec.component === undefined) {
                    const hostSecrets = createHostSecrets({ mainFrame: () => (contents.isDestroyed() ? null : contents.mainFrame), door: secretsDoor(spec.principal, () => ctx.broker, limiter) })
                    contents.ipc.handle(INTEGRATION_HOST_SECRETS_CHANNEL, async (event, envelope) => await hostSecrets.handle(event, envelope))
                  }
                  if (!spec.egress) return
                  if (spec.component !== undefined) {
                    answerEgressAsks({ ipc: contents.ipc, mainFrame: () => (contents.isDestroyed() ? null : contents.mainFrame) }, async () => holdsEgress(integrations, spec.principal) || await holdsNetKind(async () => await liveBroker().app.grants(spec.principal)))
                  }
                  const hostNet = createHostNet({ principal: spec.principal, mainFrame: () => (contents.isDestroyed() ? null : contents.mainFrame), net, createPortPair: realPortPair, limiter, log: (message) => { console.warn(message) }, ...(spec.tunnel ? { refused: (host: string) => { tunnelConditions.egressRefused(spec.principal, host) } } : {}) })
                  contents.ipc.handle(INTEGRATION_HOST_NET_CHANNEL, async (event, envelope) => await hostNet.handle(event, envelope))
                  contents.once('destroyed', () => { hostNet.close().catch(() => undefined) })
                }
              })
              // Nothing else refers to the view, and a view that is collected takes its contents with it: the host would vanish while in use.
              views.add(host.view)
              host.webContents.once('destroyed', () => {
                views.delete(host.view)
                reachAtFork.delete(spec.principal)
                backgroundAtFork.delete(spec.principal)
              })
              return openedHostOf(host)
            },
            channel: () => new MessageChannelMain() as unknown as HostChannel,
            log: (message) => { console.warn(message) }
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
              log: (message) => { console.warn(message) }
            })
            bridges.set(adapter, bridge)
            // The wait for the document to register its opener counts from when the document is open, not from the fork.
            adapter.opened.then((o) => { if (o.ok) bridge.hostOpened() }).catch(() => undefined)
            adapter.on('message', (data) => { bridge.receive(data) })
            // Every stream ends in the turn the host does, so a connection routed through it never outlives the tunnel.
            adapter.on('exit', () => { bridge.close() })
          }
          for (const observe of observers) observe(spec.principal, adapter)
          return adapter
        },
        // A host the pool no longer holds has no kind: both of its declaration's sessions are cleared, the one in memory costing nothing when it was never made.
        clearStorage: async (origin, declarationId, kind) => {
          for (const each of kind === undefined ? (['installed', 'on-the-fly'] as const) : [kind]) {
            const partition = partitionOfKind(each, origin, declarationId)
            if (partition !== null) await clearHostPartition(partition, userData)
          }
        },
        log: (message) => { console.warn(message) }
      })
      pool = made
      // A report states each live host by its kind, pool and cost, never by the integration it belongs to.
      setIntegrationHostsReader(() => {
        const { pools, lastRefused, lastSlept } = made.reading()
        const stated = (name: 'background' | 'on-demand'): IntegrationHostsReading['pools']['background'] => ({
          budgetMb: pools[name].budgetMb,
          usedMb: pools[name].usedMb,
          hosts: pools[name].hosts.map(({ kind, costMb, source, state }) => ({ kind, costMb, source, state }))
        })
        return { pools: { background: stated('background'), 'on-demand': stated('on-demand') }, ...(lastRefused === undefined ? {} : { lastRefused }), ...(lastSlept === undefined ? {} : { lastSlept }) }
      })
      // The spec of a node an install is testing is the one given, and it is forgotten once the host has ended.
      const testing = new Map<Principal, HostSpec>()
      // An integration being removed has no spec until its row is gone: every start, restart and tunnel server reads its spec through here.
      const removal = createRemovalHold()
      const { specOf, lifetimeSpecOf } = heldSpecs({
        hold: removal,
        testing,
        installed: (principal) => installedHostSpec(integrations, bundles, principal, (code) => functionsOf(code), agentsOn()) ??
          builtinAgentSpec(integrations, principal, agentsOn(), builtinHostSource, (message) => { console.warn(message) }),
        onTheFly: (principal) => onTheFlySpec(principal)
      })
      const installedPrincipals = (): Principal[] => [...new Set(integrations.entries().flatMap((entry) => entry.principal === undefined ? [] : [entry.principal]))]
      manager = createLifetimeManager({
        pool: made,
        specOf: lifetimeSpecOf,
        busy: (principal) => carriesConnections(principal) || panelOpen(principal),
        live: (principal) => made.live().includes(principal),
        installed: installedPrincipals,
        nameOf: (principal) => integrations.entries().find((entry) => entry.principal === principal)?.name,
        ...(testIdleMs() === undefined ? {} : { idleMs: testIdleMs() as number }),
        log: (message) => { console.warn(message) }
      })
      lifetime = manager
      const kept = manager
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
          kept.applyBackground(principal).catch((error: unknown) => { console.warn(`[integration-host] applying the background setting of a host failed: ${String(error)}`) })
        }
      }
      integrations.onChange(settleBackground)
      integrations.grants.onChange(settleBackground)
      // An Account that loses its device grant keeps no device open, and one that loses its camera grant keeps no camera open: its panel is
      // closed and its host leaves (its session keeps what it stored). Both grants are the ledger's, read at each question as well; the ledger is
      // the broker's, which is published after this starts, so a read before it is there says nothing is granted.
      const ledger: LedgerReading = { grantedPatternsSync: (principal, kind) => ctx.broker?.app.grantedPatternsSync(principal, kind) }
      const endHolder = (what: string) => (principal: Principal): void => {
        closePanelsOf(principal)
        made.sleep(principal).catch((error: unknown) => { console.warn(`[integration-host] ${principal} lost its ${what} grant and its host did not leave: ${String(error)}`) })
      }
      const revocations = [
        createHidRevocation({ holding: () => installedPrincipals().filter((principal) => holdsHid(integrations, ledger, principal)), end: endHolder('device') }),
        createHidRevocation({ holding: () => installedPrincipals().filter((principal) => panelMayUseCamera(integrations, ledger, principal)), end: endHolder('camera') })
      ]
      // The first time the broker is there its ledger is listened to, and what is held then is the baseline a later revocation is measured from.
      const settleGrants = (): void => {
        if (ledgerWatch === undefined && ctx.broker !== undefined) {
          ledgerWatch = ctx.broker.onGrantsChanged((_principal, scope) => { if (scope !== 'code') for (const revocation of revocations) revocation.settle() })
          for (const revocation of revocations) revocation.settle()
        }
        for (const revocation of revocations) revocation.settle()
      }
      bindIntegrationCamera({ mayUse: (principal) => panelMayUseCamera(integrations, ledger, principal as Principal) })
      integrations.onChange(settleGrants)
      integrations.grants.onChange(settleGrants)
      // An integration switched off, or turned off by Orivon's list, keeps no host: the host leaves and its storage stays. Switched on again, its Background host starts.
      const offSwitch = createOffSwitch({
        pool: made,
        installed: installedPrincipals,
        isOn: (principal) => testing.has(principal) || integrationNotOff(integrations.entries(), principal, agentsOn()),
        resumed: (principal) => { kept.applyBackground(principal).catch((error: unknown) => { console.warn(`[integration-host] starting the background host of an integration switched on failed: ${String(error)}`) }) },
        log: (message) => { console.warn(message) }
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
        }
      })
      servers = tunnels
      // A server of a tunnel that stopped being one the person allowed does not keep listening.
      const stopUnheldTunnels = (): void => {
        tunnels.stopWhere((principal) => specOf(principal)?.tunnel !== true).catch((error: unknown) => { console.warn(`[integration-host] stopping the tunnel of an integration failed: ${String(error)}`) })
      }
      integrations.onChange(stopUnheldTunnels)
      integrations.grants.onChange(stopUnheldTunnels)
      publishIntegrationHost(ctx, {
        ...made,
        start: kept.start,
        startUnderTest: async (spec) => {
          testing.set(spec.principal, spec)
          return await made.acquire(spec.principal, () => testing.get(spec.principal) ?? null)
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
          settleGrants()
          settleBackground()
          await kept.launch()
        },
        functionsFrom: (read) => { functionsOf = read },
        onTheFlyFrom: (read) => { onTheFlySpec = read },
        refuseStarts: removal.refuse,
        allowStarts: removal.allow,
        lifetime: {
          stateOf: kept.stateOf, failing: kept.failing, skipped: kept.skipped, conditionOf: kept.conditionOf, refusalOf: kept.refusalOf, report: kept.report,
          strike: kept.strike, noteLack: kept.noteLack, lacksOf: kept.lacksOf, backgroundEnded: kept.backgroundEnded, outcomes: kept.outcomes, states: kept.states, onChange: kept.onChange
        },
        limiter,
        tunnels,
        tunnelHealth: tunnelConditions
      })
    },
    beforeQuit: async () => {
      ledgerWatch?.()
      await servers?.stopAll()
      lifetime?.shutdown()
      await pool?.shutdown()
    }
  }
}

export const integrationHostSubsystem: Subsystem = createIntegrationHostSubsystem()
