// Registers the Bare worker host into the running app: builds the allow-list, the consent and the host, starts the list's
// reads, lets `orivon://report` read the host's state, and ends every worker at quit. Must be listed after the routes, the
// broker and `childrenSubsystem` (whose page tracker it shares) in `../subsystems.ts`.
import { GENERIC_PROXY_PROBE_URL } from '../../broker/policy/proxy-guard.js'
import { nodeLoaderStorage } from '../../loader/cache/node-storage.js'
import { sharedPageTracker } from '../children/children-subsystem.js'
import type { BareWorkerConsentStatus } from '../consent/bare-worker-consent.js'
import type { Subsystem, SubsystemContext } from '../registry.js'
import type { RouteService } from '../route/route-service.js'
import { onTabRoutesMoved, tabKindShowing } from '../route/tab-tunnel.js'
import { systemProxyFor } from '../route/system-proxy.js'
import { setBareReportSource } from './bare-report.js'
import type { AllowListState, RuntimePin } from './bare-report.js'
import { workerDeclarationOf } from './declaration.js'
import { netFetchCapped } from './loopback-fetch.js'
import { bundlePackSource, loopbackPackSource } from './pack-sources.js'
import { routeRefusal } from './route-gate.js'
import type { RouteFacts } from './route-gate.js'
import { createBareWorkerHost, installBareWorkerHost } from './worker-host.js'
import type { BareRuntime, BareWorkerHost, BareWorkerHostDeps } from './worker-host.js'

/** The modules other parts of this feature build, as far as the host uses them: `bare-lanes.ts` is the one file that names them. */
export interface BareLaneParts {
  readonly allowList: BareWorkerHostDeps['allowList'] & {
    status (): AllowListState
    start (): void
    stop (): void
  }
  readonly consent: BareWorkerHostDeps['consent'] & {
    status? (): BareWorkerConsentStatus
    dispose? (): void
  }
  readonly runtime: {
    resolve (): Promise<BareRuntime>
    status (): Promise<RuntimePin>
  }
  readonly limits: BareWorkerHostDeps['limits']
  readonly readerRefusal: BareWorkerHostDeps['readerRefusal']
}

export function createBareSubsystem (makeParts: (ctx: SubsystemContext) => BareLaneParts): Subsystem {
  let started: { readonly host: BareWorkerHost, readonly parts: BareLaneParts } | undefined
  return {
    name: 'bare-workers',
    afterReady: (ctx) => {
      const tracker = sharedPageTracker()
      if (tracker === undefined) throw new Error('the Bare worker host needs the page tracker: list it after childrenSubsystem')
      const parts = makeParts(ctx)
      const userDataPath = ctx.app.getPath('userData')
      const storage = nodeLoaderStorage(userDataPath)
      const routes = (): RouteService => {
        if (ctx.routes === undefined) throw new Error('the routes are not running')
        return ctx.routes
      }
      const facts: RouteFacts = {
        // A tab that shows the website on a tunnel counts: the worker is the origin's, and dials outside every session.
        isRouted: (origin) => routes().hub.routeFor(origin) !== undefined || tabKindShowing(origin) !== undefined,
        everywhere: () => routes().everywhere(),
        systemProxy: async () => await systemProxyFor(GENERIC_PROXY_PROBE_URL)
      }
      const host = createBareWorkerHost({
        consent: parts.consent,
        allowList: parts.allowList,
        readerRefusal: parts.readerRefusal,
        routeRefusal: async (origin) => await routeRefusal(facts, origin),
        onRouteChange: (listener) => {
          const hub = routes().hub.onChange(() => { listener() })
          const tabs = onTabRoutesMoved(listener)
          return () => { hub(); tabs() }
        },
        runtime: parts.runtime.resolve,
        declaration: async (origin) => {
          try {
            return workerDeclarationOf(await ctx.broker?.app.manifest(origin))
          } catch {
            return undefined
          }
        },
        packSource: (origin, kind, folder) => kind === 'listed' ? bundlePackSource(storage, origin, folder) : loopbackPackSource(netFetchCapped, origin, folder),
        userDataPath,
        limits: parts.limits,
        pages: tracker
      })
      installBareWorkerHost(host)
      setBareReportSource(async () => ({ running: host.running(), handles: ctx.broker?.bare.counts() ?? { held: 0, exitedAwaitingPage: 0 }, refusals: host.refusals(), runtime: await parts.runtime.status(), allowList: parts.allowList.status(), consent: parts.consent.status?.() }))
      parts.allowList.start()
      started = { host, parts }
    },
    beforeQuit: async () => {
      if (started === undefined) return
      const { host, parts } = started
      started = undefined
      parts.allowList.stop()
      installBareWorkerHost(undefined)
      setBareReportSource(undefined)
      host.dispose()
      parts.consent.dispose?.()
      await host.stopAll('quit')
    }
  }
}
