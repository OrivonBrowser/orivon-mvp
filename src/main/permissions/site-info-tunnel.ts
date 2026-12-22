// The tunnel part of what the site-info popover is told about a website or an installed app: the tunnel it goes through, the
// tunnels it can be sent through, why one cannot be chosen now and which choice needs the storage notice first. Read from the
// routes; nothing here changes them.

import type { SubsystemContext } from '../registry.js'
import { canTunnel } from '../route/site-partition.js'
import { cookieMirrorStatus } from '../route/cookie-mirror/mirror-status.js'
import { ADDRESSES } from '../../protocols/address.js'
import { integrationLabel } from '../../protocols/scheme-claims.js'
import { rowsOfClaim } from '../../protocols/verifier-host/scheme-row-source.js'
import type { SchemeRowSource } from '../../protocols/verifier-host/scheme-row-source.js'
import type { SiteTunnel, SiteTunnelKind, SiteTunnelProfile } from './site-info.js'
import type { TunnelView } from '../route/tunnel-view.js'
import { offReason, tunnelViews } from './tunnel-views.js'
import { NYM_SWITCHED_OFF } from '../route/nym-subsystem.js'
import { UNLISTED_BUILD_KEY } from '../route/route-state.js'
import type { TunnelKind } from '../route/route-state.js'
import type { Routes, TunnelViewSources } from './tunnel-views.js'

export type { Routes } from './tunnel-views.js'

/** The build's own tunnel, while no installed row answers to its key. */
export function buildView (routes: Pick<Routes, 'nym'>): TunnelView {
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

/** The sources of the views of this process, or undefined while routes are not running. */
export function viewSources (ctx: Pick<SubsystemContext, 'routes' | 'integrations' | 'integrationHost' | 'privateTunnel'>): TunnelViewSources | undefined {
  const { routes, integrations } = ctx
  if (routes === undefined) return undefined
  return {
    routes,
    build: () => buildView(routes),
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

/** Why each listed tunnel cannot be chosen for a tab or the whole browser: the proxy has no address, the tunnel is off or gone. */
export function viewsBlocked (views: readonly TunnelView[]): SiteTunnel['blocked'] {
  const blocked: { -readonly [kind in SiteTunnelKind]?: 'no-proxy' | 'off' | 'missing' } = {}
  for (const view of views) {
    if (view.state === 'no-address') blocked[view.key] = 'no-proxy'
    if (view.state === 'off' || view.state === 'missing') blocked[view.key] = view.state
  }
  return blocked
}

/** What goes through the person's proxy now: the sites and apps that picked it, `tabs` tabs whose choice it is, and the whole browser when it is on the proxy. */
export function proxyUsers (routes: Routes, isCachedApp: (origin: string) => boolean, tabs: number): SiteTunnel['proxy']['users'] {
  let sites = 0
  let apps = 0
  for (const [origin, entry] of routes.store.entries()) {
    if (entry !== 'socks5') continue
    if (isCachedApp(origin)) apps += 1
    else sites += 1
  }
  return { sites, apps, tabs, everything: routes.hub.isEverywhere() && routes.defaultKind() === 'socks5' }
}

export interface TunnelSources {
  readonly routes: Routes
  /** What the listed tunnels are read from (`viewSources`). */
  readonly views: TunnelViewSources
  /** Whether `origin` is an installed app whose files are held here. */
  readonly isCachedApp: (origin: string) => boolean
  /** The address of the person's proxy as saved, '' when none. */
  readonly proxyAddress: () => string
  /** How many tabs, in every window, have the person's proxy as their choice. */
  readonly proxyTabs: () => number
  /** The rows the protocol integrations brought, as the verifier host is told of them (`rowSourcesOf`); left out, none. */
  readonly protocolRows?: () => readonly SchemeRowSource[]
}

/**
 * The integration that serves the address scheme of `origin`, as a person reads its name (`integrationLabel`), when an address of it can be read only from a program on this computer, which no
 * tunnel carries; undefined for any other origin. Read from what main already holds, by the rule the host turns a tunnel's website away by (`lookupRefusal`): the scheme's claim reaches a node
 * (`reachesNode`) and none of the rows its integration reads the claim's record type through reads over the network alone, since such a row leaves the address a way to open.
 */
export function nodeOnlyBy (origin: string, rowsNow: () => readonly SchemeRowSource[]): string | undefined {
  const served = ADDRESSES.servedName(new URL(origin).hostname)
  const claim = served === undefined ? undefined : ADDRESSES.claimedSchemes().find((each) => `${each.scheme}:` === served.namespace)
  if (claim?.reachesNode !== true) return undefined
  return rowsOfClaim(rowsNow(), claim).every((row) => row.reachesNode === true) ? integrationLabel(claim.by) : undefined
}

/** The profile the website lives in now. */
export function profileOf (routes: Routes, origin: string): { readonly profile?: SiteTunnelProfile } {
  const profile = routes.hub.profileFor(origin)
  return profile === undefined ? {} : { profile }
}

/**
 * The tunnel switches of a website or an installed app; not for a local file or this computer. `lit` is the tunnel the storage notices
 * are for: the one the page goes through, which a tab's choice can make another than the website's own.
 */
export function tunnelFor (sources: TunnelSources, origin: string, lit?: SiteTunnelKind | null): SiteTunnel | undefined {
  const { routes } = sources
  const subject = sources.isCachedApp(origin) ? 'app' : 'site'
  if (subject === 'site' && !canTunnel(origin)) return undefined
  const own = routes.hub.kindOf(origin) ?? null
  const via = lit === undefined ? own : lit
  const tunnels = tunnelViews(sources.views, [own, via])
  const blocked: { -readonly [kind in SiteTunnelKind]?: 'no-proxy' | 'off' | 'missing' | 'not-kept' } = { ...viewsBlocked(tunnels) }
  const notices: { -readonly [choice in SiteTunnelKind | 'off']?: SiteTunnelProfile } = {}
  for (const { key: kind } of tunnels) {
    if (routes.routeSwitch.blockedFor(origin, kind) === 'not-cached') blocked[kind] = 'not-kept'
    if (kind !== via) {
      const moves = routes.routeSwitch.noticeFor(origin, kind)
      if (moves !== undefined) notices[kind] = moves
    }
  }
  if (via !== null) {
    const leaves = routes.routeSwitch.noticeFor(origin, null)
    if (leaves !== undefined) notices.off = leaves
  }
  const nodeOnly = nodeOnlyBy(origin, sources.protocolRows ?? (() => []))
  return {
    via: own,
    following: routes.store.stateOf(origin) === undefined,
    subject,
    blocked,
    notices,
    ...profileOf(routes, origin),
    ...(cookieMirrorStatus().state === 'mirroring' ? { signInsShared: true as const } : {}),
    nodeOnly: nodeOnly !== undefined,
    ...(nodeOnly === undefined ? {} : { nodeOnlyBy: nodeOnly }),
    unreadable: routes.hub.unreadable(),
    defaultKind: routes.defaultKind(),
    tunnels,
    proxy: { address: sources.proxyAddress(), users: proxyUsers(routes, sources.isCachedApp, sources.proxyTabs()) }
  }
}
