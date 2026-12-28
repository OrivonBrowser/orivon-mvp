// Which page a fresh tab opens: Orivon's own new tab, or the page of an integration dashboard the person chose. Pure over the
// registry's rows and what is known of them, so the rules run under plain vitest. The built-in is the answer whenever the chosen
// integration cannot be shown: it fails, its page did not load, it is not allowed in a private window or it is gone.
import { activeFor, allowedInPrivateWindows } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { IntegrationHealth } from '../../integrations/health.js'
import { entryCanonicalPath } from '../../loader/fetch/bundle.js'
import { partitionKey } from '../integration-host/host-partition.js'

/** The integration dashboard a fresh tab opens: its page, the session that serves the files it was installed with, and the row it is. */
export interface IntegrationDashboard {
  readonly kind: 'integration'
  readonly entry: IntegrationEntry
  readonly origin: string
  readonly declarationId: string
  /** The address of the page, in the site's own origin. */
  readonly url: string
  /** The session the page runs in; one for each declaration. */
  readonly partition: string
  /** The hash of the files the person accepted, which the session serves and refuses to serve any other. */
  readonly bundleHash: string
}

export type DashboardPick = { readonly kind: 'builtin' } | IntegrationDashboard

/** Why the person's own dashboard is not the page shown. */
export type FallbackReason = 'failing' | 'did-not-load'

export interface DashboardNotice {
  readonly id: string
  readonly name: string
  /** As the address bar writes it. */
  readonly origin: string
  readonly reason: FallbackReason
}

export interface DashboardChoice {
  readonly pick: DashboardPick
  /** Set when the person's own dashboard is the active one but the built-in is shown. */
  readonly notice?: DashboardNotice
}

export interface DashboardInputs {
  readonly entries: readonly IntegrationEntry[]
  readonly privateSession: boolean
  readonly healthOf: (entry: IntegrationEntry) => IntegrationHealth
  /** The bundle hash the person accepted for the row, from the record of what they accepted. */
  readonly bundleHashOf: (entry: IntegrationEntry) => string | undefined
  /** Rows whose page did not load since the person last asked to try again. */
  readonly failedToLoad: ReadonlySet<string>
}

/** The partition name of a dashboard's session. Its own prefix, so no host's session is taken for it and none of it for a host's. */
export function dashboardPartition (origin: string, declarationId: string): string | null {
  const key = partitionKey(origin, declarationId)
  return key === null ? null : `persist:dashboard-${key}`
}

const BUILTIN: DashboardChoice = { pick: { kind: 'builtin' } }

/** The row that is the dashboard now, or undefined when Orivon's own new tab is. */
export function activeDashboardRow (entries: readonly IntegrationEntry[]): IntegrationEntry | undefined {
  const active = activeFor(entries, 'dashboard', 'dashboard')
  return active === undefined || active.builtIn ? undefined : active
}

/**
 * The origin of the integration dashboard that was in use in `before` and is not in `after`, or undefined: the dashboard went back to
 * Orivon's new tab, was switched off or removed, or another origin's took its place. An origin that still has one of its
 * dashboards in use has not been left.
 */
export function dashboardOriginLeft (before: readonly IntegrationEntry[], after: readonly IntegrationEntry[]): string | undefined {
  const origin = activeDashboardRow(before)?.origin
  return origin !== undefined && activeDashboardRow(after)?.origin !== origin ? origin : undefined
}

/** The dashboard a row is: its page in its site's own origin and the session that serves the files it was installed with. Undefined when it cannot be served: no hash of the accepted files, or an entry that is no path of the bundle. */
export function dashboardOfRow (row: IntegrationEntry, bundleHash: string | undefined): IntegrationDashboard | undefined {
  const { origin, declaration } = row
  if (origin === undefined || declaration === undefined) return undefined
  const path = declaration.entry === undefined ? null : entryCanonicalPath(origin, declaration.entry)
  const partition = dashboardPartition(origin, declaration.id)
  if (bundleHash === undefined || path === null || partition === null) return undefined
  return { kind: 'integration', entry: row, origin, declarationId: declaration.id, url: `${origin}${path}`, partition, bundleHash }
}

export function chooseDashboard (inputs: DashboardInputs): DashboardChoice {
  const row = activeDashboardRow(inputs.entries)
  if (row === undefined || (inputs.privateSession && !allowedInPrivateWindows(row))) return BUILTIN
  const pick = dashboardOfRow(row, inputs.bundleHashOf(row))
  if (pick === undefined) return BUILTIN
  const notice = (reason: FallbackReason): DashboardChoice => ({ pick: { kind: 'builtin' }, notice: { id: row.id, name: row.name, origin: shown(pick.origin), reason } })
  if (inputs.failedToLoad.has(row.id)) return notice('did-not-load')
  if (inputs.healthOf(row).status === 'failing') return notice('failing')
  return { pick }
}

function shown (origin: string): string {
  try {
    return new URL(origin).host
  } catch {
    return origin
  }
}
