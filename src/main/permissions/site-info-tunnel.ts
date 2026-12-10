// The tunnel part of what the site-info popover is told about a website or an installed app: the tunnel it goes through, why each
// other tunnel cannot be chosen now, which choice needs the storage notice first, and, while the tunnel integration the person made
// active exists, that integration as a third tunnel. Read from the routes; nothing here changes them.

import type { SubsystemContext } from '../registry.js'
import { THIRD_PARTY_PROFILE_ORIGIN } from '../route/route-hub.js'
import { NYM_SWITCHED_OFF } from '../route/nym-subsystem.js'
import { canTunnel } from '../route/site-partition.js'
import { cookieMirrorStatus } from '../route/cookie-mirror/mirror-status.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { integrationLabel } from '../../protocols/scheme-claims.js'
import { rowsOfClaim } from '../../protocols/verifier-host/scheme-row-source.js'
import type { SchemeRowSource } from '../../protocols/verifier-host/scheme-row-source.js'
import { thirdPartyTunnelView } from './site-info.js'
import type { BuiltInTunnelKind, SiteTunnel, SiteTunnelKind, SiteTunnelProfile, TunnelRemoved } from './site-info.js'

export type Routes = NonNullable<SubsystemContext['routes']>

const BUILT_IN: readonly BuiltInTunnelKind[] = ['nym', 'socks5']

/** The person switched Nym off in Settings, so nothing can be sent through it until it is switched on again. */
export function nymSwitchedOff (routes: Routes): boolean {
  const nym = routes.nym.state()
  return nym.state === 'unavailable' && nym.reason === NYM_SWITCHED_OFF
}

/** Why each built-in tunnel cannot be chosen for a tab or the whole browser: the proxy has no address, Nym is switched off. */
export function builtInBlocked (routes: Routes): SiteTunnel['blocked'] {
  return { ...(routes.targetOf('socks5') === undefined ? { socks5: 'no-proxy' as const } : {}), ...(nymSwitchedOff(routes) ? { nym: 'nym-off' as const } : {}) }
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

/** The tunnel integration's fall back, for an origin whose own pick it was and that no integration carries now. */
function removedFor (routes: Routes, origin: string): TunnelRemoved | undefined {
  if (routes.activeTunnel() !== undefined || routes.store.stateOf(origin) !== 'integration') return undefined
  const fallback = routes.routeSwitch.fallback()
  return fallback === undefined ? undefined : { ...fallback, builtIn: builtInCarrier(routes) }
}

/** The built-in tunnel that carries what the third-party tunnel would, read now: the person can change the default after a removal. */
export function builtInCarrier (routes: Routes): BuiltInTunnelKind {
  return routes.hub.kindOf(THIRD_PARTY_PROFILE_ORIGIN) === 'socks5' ? 'socks5' : 'nym'
}

export interface TunnelSources {
  readonly routes: Routes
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
  const served = BUILTIN_ADDRESSES.servedName(new URL(origin).hostname)
  const claim = served === undefined ? undefined : BUILTIN_ADDRESSES.claimedSchemes().find((each) => `${each.scheme}:` === served.namespace)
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
  const integration = thirdPartyTunnelView(routes.activeTunnel())
  const kinds: readonly SiteTunnelKind[] = integration === undefined ? BUILT_IN : [...BUILT_IN, 'integration']
  const own = routes.hub.kindOf(origin) ?? null
  const via = lit === undefined ? own : lit
  const blocked: { -readonly [kind in SiteTunnelKind]?: 'no-proxy' | 'nym-off' | 'not-kept' } = {}
  const notices: { -readonly [choice in SiteTunnelKind | 'off']?: SiteTunnelProfile } = {}
  for (const kind of kinds) {
    const why = routes.routeSwitch.blockedFor(origin, kind)
    if (why === 'no-proxy' || why === 'not-cached') blocked[kind] = why === 'no-proxy' ? 'no-proxy' : 'not-kept'
    if (kind !== via) {
      const moves = routes.routeSwitch.noticeFor(origin, kind)
      if (moves !== undefined) notices[kind] = moves
    }
  }
  if (via !== null) {
    const leaves = routes.routeSwitch.noticeFor(origin, null)
    if (leaves !== undefined) notices.off = leaves
  }
  if (nymSwitchedOff(routes)) blocked.nym = 'nym-off'
  const removed = removedFor(routes, origin)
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
    ...(integration === undefined ? {} : { integration }),
    ...(removed === undefined ? {} : { removed }),
    proxy: { address: sources.proxyAddress(), users: proxyUsers(routes, sources.isCachedApp, sources.proxyTabs()) }
  }
}
