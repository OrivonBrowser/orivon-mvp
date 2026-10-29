// Publishes ctx.integrationHost: the pool of sealed hosts the integrations run in, over this process's registry and routes.
// Hosts are started on demand and by nothing at launch. Must be listed after integrationsSubsystem and routeSubsystem, and
// before integrationInstallSubsystem, which ends a host before it removes the integration.
import { MessageChannelMain, app } from 'electron'
import { join } from 'node:path'
import { fail } from '../../broker/errors.js'
import type { Broker } from '../../broker/broker-contracts.js'
import type { Principal } from '../../broker/policy/principal.js'
import { createControlLimiter } from '../../broker/transport/control-limiter.js'
import { realPortPair } from '../../broker/transport/ipc-subsystem.js'
import { nodeLoaderStorageIn } from '../../loader/cache/node-storage.js'
import { INTEGRATION_HOST_NET_CHANNEL } from '../channels.js'
import { bundlesRoot } from '../integrations/bundle-folder.js'
import { holdsEgress } from '../integrations/egress-grant.js'
import { publishIntegrationHost } from '../registry.js'
import type { Subsystem } from '../registry.js'
import { hostPartition } from './host-partition.js'
import { createHostPool } from './host-pool.js'
import type { AcquireResult, HostPool } from './host-pool.js'
import { createHostProcess } from './host-process.js'
import type { HostChannel, HostProcessAdapter } from './host-process.js'
import { clearHostPartition } from './host-session.js'
import { openedHostOf, openHostView } from './host-view.js'
import { installedHostSpec } from './installed-host-spec.js'
import type { FunctionsOf } from './installed-host-spec.js'
import { answerEgressAsks } from './component-egress.js'
import { createHostNet } from './net-bridge.js'
import type { HostNetDeps } from './net-bridge.js'

/** The pool, and the one way an installed integration's host is started. */
export interface IntegrationHost extends HostPool {
  /** Starts the host of an installed integration, or finds it live; resolves once its document is up. */
  start: (principal: Principal) => Promise<AcquireResult>
  /** Calls `observer` with the principal and the adapter of every host the pool forks, before the document is opened. The channel of the host is made there. */
  onFork: (observer: (principal: Principal, adapter: HostProcessAdapter) => unknown) => void
  /** Sets how the functions a standard names for a code are read, which a component's host needs to know what to provide. The standards hand it over: this subsystem never reaches them. */
  functionsFrom: (read: FunctionsOf) => void
}

export function createIntegrationHostSubsystem (): Subsystem {
  let pool: HostPool | undefined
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
      const views = new Set<unknown>()
      /** The broker's sockets, read when a host asks: this subsystem starts before the broker is published. */
      const liveNet = (): Broker['net'] => {
        if (ctx.broker === undefined) throw fail('internal', 'the broker is not published yet')
        return ctx.broker.net
      }
      const net: HostNetDeps['net'] = {
        connect: async (...args) => await liveNet().connect(...args),
        connectSecure: async (...args) => await liveNet().connectSecure(...args),
        lookup: async (...args) => await liveNet().lookup(...args)
      }
      const limiter = createControlLimiter(() => Date.now())
      /** Whether each live host was started with the network, so a grant switched on later ends a host that started without it. */
      const netAtFork = new Map<Principal, boolean>()
      // A socket that is open is not asked again: when a change takes an integration's network grant away, its sockets end.
      const revokeUnheld = (): void => {
        ctx.broker?.revokeIntegrations((principal) => !holdsEgress(integrations, principal)).catch((error: unknown) => { console.warn(`[integration-host] ending the sockets of an integration failed: ${String(error)}`) })
        // The next start forks the host with the network it now holds.
        for (const principal of pool?.live() ?? []) {
          if (netAtFork.get(principal) === false && holdsEgress(integrations, principal)) pool?.end(principal).catch((error: unknown) => { console.warn(`[integration-host] restarting a host for its network failed: ${String(error)}`) })
        }
      }
      integrations.onChange(revokeUnheld)
      integrations.grants.onChange(revokeUnheld)
      const made = createHostPool({
        privateSession: ctx.privateSession,
        fork: (spec) => {
          netAtFork.set(spec.principal, spec.egress)
          const adapter = createHostProcess({
            open: async () => {
              const host = await openHostView({
                origin: spec.origin,
                declarationId: spec.declarationId,
                source: spec.source,
                entryUrl: spec.entryUrl,
                preload,
                tunnelOf: (target) => routes.controller.tunnelOf(target),
                egress: spec.egress,
                ...(spec.component === undefined ? {} : { component: spec.component }),
                beforeLoad: (contents) => {
                  if (!spec.egress) return
                  if (spec.component !== undefined) {
                    answerEgressAsks({ ipc: contents.ipc, mainFrame: () => (contents.isDestroyed() ? null : contents.mainFrame) }, () => holdsEgress(integrations, spec.principal))
                  }
                  const hostNet = createHostNet({ principal: spec.principal, mainFrame: () => (contents.isDestroyed() ? null : contents.mainFrame), net, createPortPair: realPortPair, limiter, log: (message) => { console.warn(message) } })
                  contents.ipc.handle(INTEGRATION_HOST_NET_CHANNEL, async (event, envelope) => await hostNet.handle(event, envelope))
                  contents.once('destroyed', () => { hostNet.close().catch(() => undefined) })
                }
              })
              // Nothing else refers to the view, and a view that is collected takes its contents with it: the host would vanish while in use.
              views.add(host.view)
              host.webContents.once('destroyed', () => {
                views.delete(host.view)
                netAtFork.delete(spec.principal)
              })
              return openedHostOf(host)
            },
            channel: () => new MessageChannelMain() as unknown as HostChannel,
            log: (message) => { console.warn(message) }
          })
          for (const observe of observers) observe(spec.principal, adapter)
          return adapter
        },
        clearStorage: async (origin, declarationId) => {
          const partition = hostPartition(origin, declarationId)
          if (partition !== null) await clearHostPartition(partition, userData)
        },
        log: (message) => { console.warn(message) }
      })
      pool = made
      publishIntegrationHost(ctx, {
        ...made,
        start: async (principal) => await made.acquire(principal, () => installedHostSpec(integrations, bundles, principal, (code) => functionsOf(code))),
        onFork: (observer) => { observers.push(observer) },
        functionsFrom: (read) => { functionsOf = read }
      })
    },
    beforeQuit: async () => { await pool?.shutdown() }
  }
}

export const integrationHostSubsystem: Subsystem = createIntegrationHostSubsystem()
