// The tunnels a page draws, one `TunnelView` each: the build's own, the person's SOCKS5 address and every installed tunnel
// that is on, then each tunnel something chose that is not among them, as off or missing. Read from the routes, the registry and
// the tunnel health; nothing here changes them.

import type { Principal } from '../../broker/policy/principal.js'
import type { HostedCondition } from '../../integrations/lifetime.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { entriesOf, BROWSER_SCOPE } from '../../integrations/registry-model.js'
import { formatOriginForDisplay } from '../consent/grant-prompt-render.js'
import { installedTunnelsOn } from '../integrations/builtins/tunnels.js'
import type { SubsystemContext } from '../registry.js'
import { integrationOf } from '../route/integration-identity.js'
import { NYM_SWITCHED_OFF } from '../route/nym-subsystem.js'
import { UNLISTED_BUILD_KEY } from '../route/route-state.js'
import type { TunnelKind } from '../route/route-state.js'
import { SOCKS5_KEY, tunnelKeyOf } from '../route/tunnel-keys.js'
import type { TunnelView } from '../route/tunnel-view.js'

export type Routes = NonNullable<SubsystemContext['routes']>

/** What the Test of an installed tunnel answers: it started, in `ms`, or why it could not. */
export type TunnelTestReply =
  | { readonly tunnel: string, readonly ok: true, readonly ms: number }
  | { readonly tunnel: string, readonly ok: false, readonly detail: string }

export interface TunnelViewSources {
  readonly routes: Pick<Routes, 'nym' | 'targetOf'>
  /** The integrations of this session: a private window's copy holds those allowed there. */
  readonly entries?: () => readonly IntegrationEntry[]
  /** How the tunnel of an installed integration is doing. */
  readonly conditionOf?: (principal: Principal) => HostedCondition | undefined
  /** The one tunnel a window is held to: no installed one is offered beside it. */
  readonly held?: TunnelKind
}

export const PROXY_NAME = 'Your proxy'
export const PROXY_UNSET_REASON = 'No proxy address is set.'
/** A tunnel something chose that the browser no longer has, and whose name it does not remember. */
export const GONE_NAME = 'The tunnel chosen for it'

export const offReason = (name: string): string => `${name} is switched off in Settings.`
export const goneReason = (name: string): string => `${name} is not available, so nothing is sent through it. Pick another tunnel.`

/** The names tunnels had while they were here, so one that is gone is still named. */
const seen = new Map<TunnelKind, string>()

/** The build's own tunnel, while no installed row answers to its key. */
function buildView (routes: TunnelViewSources['routes']): TunnelView {
  const nym = routes.nym.state()
  const name = 'Nym'
  const base = { key: UNLISTED_BUILD_KEY, name, connections: 0 }
  switch (nym.state) {
    case 'unavailable': return { ...base, state: nym.reason === NYM_SWITCHED_OFF ? 'off' : 'failing', reason: nym.reason === NYM_SWITCHED_OFF ? offReason(name) : nym.reason }
    case 'failed': return { ...base, state: 'failing', reason: nym.reason }
    case 'connecting': return { ...base, state: 'connecting' }
    case 'ready': return { ...base, state: 'ready' }
    default: return { ...base, state: 'idle' }
  }
}

function proxyView (routes: TunnelViewSources['routes']): TunnelView {
  const set = routes.targetOf(SOCKS5_KEY) !== undefined
  return { key: SOCKS5_KEY, name: PROXY_NAME, connections: 0, ...(set ? { state: 'idle' } : { state: 'no-address', reason: PROXY_UNSET_REASON }) }
}

function installedView (row: IntegrationEntry & { readonly principal: Principal }, conditionOf: TunnelViewSources['conditionOf']): TunnelView {
  const condition = conditionOf?.(row.principal)
  const site = integrationOf(row.principal)
  return {
    key: tunnelKeyOf(row.principal),
    name: row.name,
    ...(site === undefined ? {} : { from: formatOriginForDisplay(site.origin) }),
    ...(condition?.status === 'failing' ? { state: 'failing', reason: condition.reason } : { state: 'idle' }),
    connections: 0
  }
}

const withPrincipal = (row: IntegrationEntry): row is IntegrationEntry & { readonly principal: Principal } => row.principal !== undefined

/** A tunnel `key` that is not offered: switched off while the registry still has it, else missing. */
function absentView (key: TunnelKind, entries: readonly IntegrationEntry[]): TunnelView {
  const row = entriesOf(entries, 'tunnel', BROWSER_SCOPE).find((each) => !each.builtIn && withPrincipal(each) && tunnelKeyOf(each.principal) === key)
  if (row !== undefined && withPrincipal(row)) {
    const site = integrationOf(row.principal)
    return { key, name: row.name, ...(site === undefined ? {} : { from: formatOriginForDisplay(site.origin) }), state: 'off', reason: goneReason(row.name), connections: 0 }
  }
  const name = seen.get(key) ?? GONE_NAME
  return { key, name, state: 'missing', reason: goneReason(name), connections: 0 }
}

/** The tunnels offered, then one for each key of `chosen` that is not among them. */
export function tunnelViews (sources: TunnelViewSources, chosen: ReadonlyArray<TunnelKind | 'direct' | null | undefined> = []): readonly TunnelView[] {
  const entries = sources.entries?.() ?? []
  const installed = sources.held === undefined || sources.held !== UNLISTED_BUILD_KEY
    ? installedTunnelsOn(entries).filter(withPrincipal).map((row) => installedView(row, sources.conditionOf))
    : []
  const listed = installed.some((view) => view.key === UNLISTED_BUILD_KEY)
  const views = [...(listed ? [] : [buildView(sources.routes)]), proxyView(sources.routes), ...installed]
  for (const view of views) seen.set(view.key, view.name)
  for (const key of chosen) {
    if (key === null || key === undefined || key === 'direct' || views.some((view) => view.key === key)) continue
    views.push(absentView(key, entries))
  }
  return views
}

/** The sources of the views of this process, or undefined while routes are not running. */
export function viewSources (ctx: Pick<SubsystemContext, 'routes' | 'integrations' | 'integrationHost' | 'privateTunnel'>): TunnelViewSources | undefined {
  const { routes, integrations } = ctx
  if (routes === undefined) return undefined
  return {
    routes,
    ...(integrations === undefined ? {} : { entries: () => integrations.entries() }),
    conditionOf: (principal) => ctx.integrationHost?.tunnelHealth.conditionOf(principal),
    ...(ctx.privateTunnel === null || ctx.privateTunnel === undefined ? {} : { held: ctx.privateTunnel })
  }
}

/** The name the person reads for the tunnel `key`, or undefined for none. */
export function tunnelNameOf (ctx: Parameters<typeof viewSources>[0], key: TunnelKind | null): string | undefined {
  const sources = viewSources(ctx)
  return key === null || sources === undefined ? undefined : tunnelViews(sources, [key]).find((view) => view.key === key)?.name
}

/** A tunnel can be picked: it is offered, not off or missing, and its traffic has somewhere to leave. */
export const isOffered = (views: readonly TunnelView[], key: TunnelKind): boolean =>
  views.some((view) => view.key === key && view.state !== 'off' && view.state !== 'missing')
