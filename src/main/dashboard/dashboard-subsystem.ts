// Publishes ctx.dashboard: what a fresh tab opens, over this process's registry. The session of an integration dashboard is the
// sealed session of an integration host (it serves the pinned files and nothing else, and reaches no network), made ready before a
// tab asks; in a private window it also gives the copy of an allowed dashboard its list grant, in memory.
// Must be listed after integrationsSubsystem, routeSubsystem, brokerIpcSubsystem and integrationHostSubsystem.
import { nodeLoaderStorageIn } from '../../loader/cache/node-storage.js'
import { publishDashboard } from '../registry.js'
import type { Subsystem, SubsystemContext } from '../registry.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { clearHostPartition, openSealedSession } from '../integration-host/host-session.js'
import { bundlesRoot } from '../integrations/bundle-folder.js'
import { defaultHealth } from '../integrations/page-rows.js'
import { allowedInPrivateWindows } from '../../integrations/registry-model.js'
import { INTEGRATION_LIST_CODE } from './dashboard-commands.js'
import { createDashboardService } from './dashboard-service.js'
import type { DashboardService } from './dashboard-service.js'
import { markDashboardSession } from './dashboard-sessions.js'

/** The most start waits for the chosen dashboard's session, so the first tab opens the dashboard and not Orivon's new tab. */
const FIRST_TAB_WAIT_MS = 3000

/**
 * A private window shows the copy of a dashboard that was allowed there, which was granted the integration list before it was
 * active: the copy holds that grant in memory and never asks again. Nothing of it is written.
 */
export function seedPrivateGrants (ctx: SubsystemContext, rows: readonly IntegrationEntry[]): void {
  const broker = ctx.broker
  if (broker === undefined) return
  for (const row of rows) {
    if (row.type !== 'dashboard' || row.builtIn || row.widget !== undefined || row.state !== 'on' || row.origin === undefined || !allowedInPrivateWindows(row)) continue
    const plan = broker.use.plan(row.origin, [INTEGRATION_LIST_CODE])
    if (!plan.codes.some((each) => each.code === INTEGRATION_LIST_CODE && each.known)) continue
    broker.use.grant(row.origin, plan, { decision: 'this-time', groups: [{ code: INTEGRATION_LIST_CODE, groups: ['read'] }] })
  }
}

export function createDashboardSubsystem (): Subsystem {
  let started: DashboardService | undefined
  return {
    name: 'dashboard',
    afterReady: async (ctx) => {
      const { integrations, routes } = ctx
      if (integrations === undefined || routes === undefined) return
      const userData = ctx.app.getPath('userData')
      const bundles = nodeLoaderStorageIn(bundlesRoot(userData))
      started = createDashboardService({
        integrations,
        healthOf: (entry) => ctx.integrationHealth?.healthOf(entry) ?? defaultHealth(entry),
        forget: async (partition) => { await clearHostPartition(partition, userData) },
        prepare: async (dashboard) => {
          const session = await openSealedSession(dashboard.partition, {
            origin: dashboard.origin,
            declarationId: dashboard.declarationId,
            source: { storage: bundles, bundleHash: dashboard.bundleHash },
            tunnelOf: (target) => routes.controller.tunnelOf(target)
          })
          markDashboardSession(session, dashboard.origin)
        }
      })
      if (integrations.privateSession) seedPrivateGrants(ctx, integrations.entries())
      publishDashboard(ctx, started)
      await Promise.race([started.settled(), new Promise<void>((resolve) => { setTimeout(resolve, FIRST_TAB_WAIT_MS).unref() })])
    },
    beforeQuit: async () => { started?.dispose() }
  }
}

export const dashboardSubsystem: Subsystem = createDashboardSubsystem()
