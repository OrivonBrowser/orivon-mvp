// Publishes ctx.dashboard: what a fresh tab opens, over this process's registry. The session of an integration dashboard is the
// sealed session of an integration host (it serves the pinned files and nothing else, and reaches no network), made ready before a
// tab asks; in a private window it also gives the dashboard in use its list grant, in memory. The list grant ends with the
// dashboard: the origin loses it when it stops being the one in use.
// Must be listed after integrationsSubsystem, routeSubsystem, brokerIpcSubsystem and integrationHostSubsystem.
import { nodeLoaderStorageIn } from '../../loader/cache/node-storage.js'
import { publishDashboard } from '../registry.js'
import type { Subsystem, SubsystemContext } from '../registry.js'
import type { Broker } from '../../broker/broker-contracts.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { clearHostPartition, openSealedSession } from '../integration-host/host-session.js'
import { bundlesRoot } from '../integrations/bundle-folder.js'
import { defaultHealth } from '../integrations/page-rows.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import { allowedInPrivateWindows } from '../../integrations/registry-model.js'
import { activeDashboardRow, dashboardOriginLeft } from './dashboard-choice.js'
import { createDashboardService } from './dashboard-service.js'
import type { DashboardService } from './dashboard-service.js'
import { markDashboardSession } from './dashboard-sessions.js'
import { INTEGRATION_LIST_CODE, LIST_GROUP } from './list-grant.js'

/** The most start waits for the chosen dashboard's session, so the first tab opens the dashboard and not Orivon's new tab. */
const FIRST_TAB_WAIT_MS = 3000

/**
 * A private window shows the dashboard in use when the person allowed it there, and gives it the integration list in memory,
 * never asking again. Only the dashboard in use is given it, and it is in use there only because the profile still held the
 * grant when the window was made (`../launch/private-integrations.ts`): nothing the person took back comes back. Nothing of it is written.
 */
export function seedPrivateGrants (ctx: SubsystemContext, rows: readonly IntegrationEntry[]): void {
  const broker = ctx.broker
  const row = activeDashboardRow(rows)
  if (broker === undefined || row === undefined || row.origin === undefined || !allowedInPrivateWindows(row)) return
  const plan = broker.use.plan(row.origin, [INTEGRATION_LIST_CODE])
  if (!plan.codes.some((each) => each.code === INTEGRATION_LIST_CODE && each.known)) return
  broker.use.grant(row.origin, plan, { decision: 'this-time', groups: [{ code: INTEGRATION_LIST_CODE, groups: [LIST_GROUP] }] })
}

/**
 * Takes the list grant from an origin when its dashboard stops being the one in use, whichever way: the person went back to
 * Orivon's new tab, chose another dashboard, switched it off or removed it. Returns the stop.
 */
export function endListGrantWithDashboard (integrations: Pick<IntegrationsService, 'entries' | 'onChange'>, broker: () => Pick<Broker, 'use'> | undefined): () => void {
  let known = integrations.entries()
  return integrations.onChange(() => {
    const now = integrations.entries()
    const left = dashboardOriginLeft(known, now)
    known = now
    if (left !== undefined) broker()?.use.revoke(left, INTEGRATION_LIST_CODE)
  })
}

export function createDashboardSubsystem (): Subsystem {
  let started: DashboardService | undefined
  let stopWatching: (() => void) | undefined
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
      stopWatching = endListGrantWithDashboard(integrations, () => ctx.broker)
      publishDashboard(ctx, started)
      await Promise.race([started.settled(), new Promise<void>((resolve) => { setTimeout(resolve, FIRST_TAB_WAIT_MS).unref() })])
    },
    beforeQuit: async () => { stopWatching?.(); started?.dispose() }
  }
}

export const dashboardSubsystem: Subsystem = createDashboardSubsystem()
