// What a fresh tab opens, kept current: the choice (`dashboard-choice.ts`) over the registry as it is now, the session of the
// chosen integration dashboard made ready before a tab asks for it, and the pages that did not load. A tab asks `pick()`, which
// never waits: a dashboard whose session is not ready yet is not shown, and the built-in is. Plain TypeScript; Electron arrives
// as `prepare`, the one function that makes a session.
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { IntegrationHealth } from '../../integrations/health.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import { chooseDashboard, dashboardOfRow, dashboardPartition } from './dashboard-choice.js'
import type { DashboardChoice, DashboardNotice, DashboardPick, IntegrationDashboard } from './dashboard-choice.js'

export interface DashboardDeps {
  readonly integrations: Pick<IntegrationsService, 'entries' | 'grants' | 'onChange' | 'privateSession'>
  readonly healthOf: (entry: IntegrationEntry) => IntegrationHealth
  /** Makes the session that serves the dashboard's files ready. Rejects when it cannot be made. */
  readonly prepare: (dashboard: IntegrationDashboard) => Promise<void>
  /** Takes everything the session of a dashboard holds, for a dashboard that was removed: a later install of the same declaration starts empty. */
  readonly forget?: (partition: string) => Promise<void>
  readonly log?: (message: string) => void
}

export interface DashboardService {
  /** What a fresh tab opens now. */
  pick: () => DashboardPick
  /** Why the person's own dashboard is not shown, when it is the active one and is not. */
  notice: () => DashboardNotice | undefined
  /** The page of the dashboard `id` did not load; the built-in is shown until the person asks to try again. */
  loadFailed: (id: string) => void
  /** Forgets that the pages did not load, so the dashboard is tried again. */
  tryAgain: () => void
  /** Resolves once the session of the dashboard that is chosen now is ready (or cannot be made, which `pick` then reflects). */
  settled: () => Promise<void>
  /**
   * Makes ready the session of a dashboard row that is not the one in use (the page of a package) and says where it is served: the same session as a chosen dashboard's, so the page is attributed to its site.
   * Undefined when the row cannot be served or its session cannot be made. It chooses nothing: the row's key is not a choice, and no list of integrations goes with it.
   */
  pageOf: (entry: IntegrationEntry) => Promise<IntegrationDashboard | undefined>
  /** Called when what `pick()` or `notice()` answer may have changed. Returns the removal. */
  onChange: (listener: () => void) => () => void
  /** Stops following the registry. */
  dispose: () => void
}

export function createDashboardService (deps: DashboardDeps): DashboardService {
  const log = deps.log ?? ((message: string) => { console.warn(message) })
  const failedToLoad = new Set<string>()
  /** The sessions made ready, by partition, with the hash they serve: a different hash is a different pin and is made again. */
  const ready = new Map<string, string>()
  const unmade = new Set<string>()
  const listeners = new Set<() => void>()
  let pending: Promise<void> = Promise.resolve()

  const compute = (): DashboardChoice => chooseDashboard({
    entries: deps.integrations.entries(),
    privateSession: deps.integrations.privateSession,
    healthOf: deps.healthOf,
    bundleHashOf: (entry) => entry.principal === undefined ? undefined : deps.integrations.grants.get(entry.principal)?.bundleHash,
    failedToLoad
  })

  const announce = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch (error) {
        log(`[dashboard] a listener failed: ${String(error)}`)
      }
    }
  }

  /** Starts making the session of the chosen dashboard, once for each partition and hash. */
  const refresh = (): void => {
    const choice = compute()
    if (choice.pick.kind !== 'integration') return
    const dashboard = choice.pick
    if (ready.get(dashboard.partition) === dashboard.bundleHash) return
    const key = `${dashboard.partition}|${dashboard.bundleHash}`
    if (unmade.has(key)) return
    unmade.add(key)
    pending = deps.prepare(dashboard).then(
      () => { ready.set(dashboard.partition, dashboard.bundleHash); unmade.delete(key); announce() },
      (error: unknown) => {
        // Kept in `unmade` so a failing session is not made again at every change; a change of the bundle is another key.
        log(`[dashboard] the session of ${dashboard.entry.id} could not be made: ${String(error)}`)
        failedToLoad.add(dashboard.entry.id)
        announce()
      }
    )
  }

  const partitionsHeld = (): Set<string> => {
    const held = new Set<string>()
    for (const row of deps.integrations.entries()) {
      if (row.type !== 'dashboard' || row.builtIn || row.origin === undefined || row.declaration === undefined) continue
      const partition = dashboardPartition(row.origin, row.declaration.id)
      if (partition !== null) held.add(partition)
    }
    return held
  }
  /** Every partition a dashboard row held at the last look, prepared in this run or not: data from an earlier run is cleared too. */
  let known = partitionsHeld()

  /** Forgets the sessions of the dashboards the registry no longer holds. */
  const sweep = (): void => {
    const held = partitionsHeld()
    for (const partition of known) {
      if (held.has(partition)) continue
      ready.delete(partition)
      deps.forget?.(partition).catch((error: unknown) => { log(`[dashboard] the data of a removed dashboard could not be cleared: ${String(error)}`) })
    }
    known = held
  }

  const stop = deps.integrations.onChange(() => { sweep(); refresh(); announce() })
  refresh()

  return {
    pick: () => {
      const choice = compute()
      return choice.pick.kind === 'integration' && ready.get(choice.pick.partition) !== choice.pick.bundleHash ? { kind: 'builtin' } : choice.pick
    },
    notice: () => compute().notice,
    loadFailed: (id) => {
      if (failedToLoad.has(id)) return
      failedToLoad.add(id)
      announce()
    },
    tryAgain: () => {
      failedToLoad.clear()
      unmade.clear()
      refresh()
      announce()
    },
    settled: async () => {
      refresh()
      await pending
    },
    pageOf: async (entry) => {
      const page = entry.type === 'dashboard' && !entry.builtIn ? dashboardOfRow(entry, entry.principal === undefined ? undefined : deps.integrations.grants.get(entry.principal)?.bundleHash) : undefined
      if (page === undefined) return undefined
      if (ready.get(page.partition) === page.bundleHash) return page
      try {
        await deps.prepare(page)
        ready.set(page.partition, page.bundleHash)
        return page
      } catch (error) {
        log(`[dashboard] the session of ${entry.id} could not be made: ${String(error)}`)
        return undefined
      }
    },
    onChange: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    dispose: () => { stop() }
  }
}
