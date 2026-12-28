// The tunnels a page draws, one `TunnelView` each: every tunnel that is on (the person's SOCKS5 address among them) in the person's
// order, then each tunnel something chose that is not among them, as off or missing. Read from the routes, the registry and the
// tunnel health; nothing here changes them.

import type { Principal } from '../../broker/policy/principal.js'
import type { HostedCondition } from '../../integrations/lifetime.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { entriesOf, BROWSER_SCOPE } from '../../integrations/registry-model.js'
import { formatOriginForDisplay } from '../consent/grant-prompt-render.js'
import { SOCKS5_ID } from '../integrations/builtins/tunnels.js'
import type { SubsystemContext } from '../registry.js'
import { integrationOf } from '../route/integration-identity.js'
import type { TunnelKind } from '../route/route-state.js'
import { SOCKS5_KEY, tunnelKeyOf } from '../route/tunnel-keys.js'
import type { TunnelView } from '../route/tunnel-view.js'

export type Routes = NonNullable<SubsystemContext['routes']>

/** What the Test of an installed tunnel answers: it carried a connection, which took `ms`, or it did not, with why its server could not be asked (empty when it was, and nothing came through). */
export type TunnelTestReply =
  | { readonly tunnel: string, readonly ok: true, readonly ms: number }
  | { readonly tunnel: string, readonly ok: false, readonly detail: string }

export interface TunnelViewSources {
  readonly routes: Pick<Routes, 'targetOf'>
  /** The integrations of this session: a private window's copy holds those allowed there. */
  readonly entries?: () => readonly IntegrationEntry[]
  /** How the tunnel of an installed integration is doing. */
  readonly conditionOf?: (principal: Principal) => HostedCondition | undefined
  /** The one tunnel a window is held to: no other installed one is offered beside it. */
  readonly held?: TunnelKind
  /** The image read and vetted for a tunnel's row, when it has one. */
  readonly iconOf?: (rowId: string) => string | undefined
  /** The name of the package whose page the tunnel of `row` opens, if it has one. */
  readonly pageOf?: (row: IntegrationEntry) => string | undefined
}

export const PROXY_NAME = 'Your proxy'
export const PROXY_UNSET_REASON = 'No proxy address is set.'
/** A tunnel something chose that the browser no longer has, and whose name it does not remember. */
export const GONE_NAME = 'The tunnel chosen for it'

export const offReason = (name: string): string => `${name} is switched off in Settings.`
export const goneReason = (name: string): string => `${name} is not available, so nothing is sent through it. Pick another tunnel.`

/** The names tunnels had while they were here, so one that is gone is still named. */
const seen = new Map<TunnelKind, string>()

function proxyView (routes: TunnelViewSources['routes']): TunnelView {
  const set = routes.targetOf(SOCKS5_KEY) !== undefined
  return { key: SOCKS5_KEY, name: PROXY_NAME, connections: 0, ...(set ? { state: 'idle' } : { state: 'no-address', reason: PROXY_UNSET_REASON }) }
}

const iconPart = (sources: TunnelViewSources, rowId: string): { readonly iconUrl?: string } => {
  const iconUrl = sources.iconOf?.(rowId)
  return iconUrl === undefined ? {} : { iconUrl }
}

function installedView (row: IntegrationEntry & { readonly principal: Principal }, sources: TunnelViewSources): TunnelView {
  const condition = sources.conditionOf?.(row.principal)
  const site = integrationOf(row.principal)
  const page = sources.pageOf?.(row)
  return {
    key: tunnelKeyOf(row.principal),
    name: row.name,
    ...iconPart(sources, row.id),
    ...(site === undefined ? {} : { from: formatOriginForDisplay(site.origin) }),
    ...(page === undefined ? {} : { page }),
    ...(condition?.status === 'failing' ? { state: 'failing', reason: condition.reason } : { state: 'idle' }),
    connections: 0
  }
}

const withPrincipal = (row: IntegrationEntry): row is IntegrationEntry & { readonly principal: Principal } => row.principal !== undefined

/** A tunnel `key` that is not offered: switched off while the registry still has it, else missing. */
function absentView (key: TunnelKind, entries: readonly IntegrationEntry[], sources: TunnelViewSources): TunnelView {
  if (key === SOCKS5_KEY) return { key, name: PROXY_NAME, state: 'off', reason: goneReason(PROXY_NAME), connections: 0 }
  const row = entriesOf(entries, 'tunnel', BROWSER_SCOPE).find((each) => !each.builtIn && withPrincipal(each) && tunnelKeyOf(each.principal) === key)
  if (row !== undefined && withPrincipal(row)) {
    const site = integrationOf(row.principal)
    return { key, name: row.name, ...iconPart(sources, row.id), ...(site === undefined ? {} : { from: formatOriginForDisplay(site.origin) }), state: 'off', reason: goneReason(row.name), connections: 0 }
  }
  const name = seen.get(key) ?? GONE_NAME
  return { key, name, state: 'missing', reason: goneReason(name), connections: 0 }
}

/** The tunnels offered, then one for each key of `chosen` that is not among them. */
export function tunnelViews (sources: TunnelViewSources, chosen: ReadonlyArray<TunnelKind | 'direct' | null | undefined> = []): readonly TunnelView[] {
  const entries = sources.entries?.() ?? []
  const { held } = sources
  const rows = entriesOf(entries, 'tunnel', BROWSER_SCOPE)
  const views = rows.flatMap((row): TunnelView[] => {
    if (row.state !== 'on') return []
    if (row.builtIn) return row.id === SOCKS5_ID ? [proxyView(sources.routes)] : []
    if (!withPrincipal(row)) return []
    const view = installedView(row, sources)
    return held === undefined || view.key === held ? [view] : []
  })
  // With no registry, or none that lists the address yet, it is there all the same.
  if (!rows.some((row) => row.id === SOCKS5_ID)) views.unshift(proxyView(sources.routes))
  for (const view of views) seen.set(view.key, view.name)
  for (const key of chosen) {
    if (key === null || key === undefined || key === 'direct' || views.some((view) => view.key === key)) continue
    views.push(absentView(key, entries, sources))
  }
  return views
}

/** A tunnel can be picked: it is offered, not off or missing, and its traffic has somewhere to leave. */
export const isOffered = (views: readonly TunnelView[], key: TunnelKind): boolean =>
  views.some((view) => view.key === key && view.state !== 'off' && view.state !== 'missing')
