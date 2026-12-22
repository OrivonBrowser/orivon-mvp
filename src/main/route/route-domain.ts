// What the Settings page may ask about the tunnel: what Nym is doing, whether the tunnel answers, which sites and apps have a
// setting or storage of their own, and clearing a website's own storage. The page sends no address to test; what is
// tested is the choice the settings hold (Nym, or the SOCKS5 address saved), so a page cannot make main connect anywhere
// it chooses. An origin it names is checked as the canonical origin of an address, and only a website that has storage
// of its own can be cleared.
import type { Socks5Probe } from '../../broker/route/socks5-probe.js'
import { originFromUrl } from '../../broker/policy/origin.js'
import type { IntegrationHealth } from '../../integrations/health.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { InternalDomain } from '../pages/internal-ipc.js'
import { parseProxyAddress } from '../settings/proxy-checks.js'
import type { BuiltInTunnelKind, ThirdPartyTunnelView, TunnelRemoved } from '../permissions/site-info.js'
import type { NymState, NymTestResult } from './nym-status.js'
import type { RouteSwitch } from './route-switch.js'
import type { BuiltInTunnel, TunnelKind } from './route-state.js'
import { SOCKS5_KEY, defaultTunnelOfBuild } from './tunnel-keys.js'

export interface RouteDomainDeps {
  /** The `network.route.proxy` setting as saved. */
  readonly proxy: () => string
  /** The `network.route.kind` setting as saved. */
  readonly kind: () => TunnelKind
  readonly probe: (target: { readonly host: string, readonly port: number }) => Promise<Socks5Probe>
  readonly nym: { readonly state: () => NymState, readonly test: () => Promise<NymTestResult> }
  readonly routeSwitch: Pick<RouteSwitch, 'rows' | 'removeSiteStorage'>
  /** Whether the settings file could not be used, so the whole browser was put on the tunnel until the person says otherwise. */
  readonly settingsUnreadable?: () => boolean
  /** Whether this window is held to Nym (a private window that always goes through it): the person's own proxy is not tested from it. */
  readonly heldToNym?: () => boolean
  /** The tunnel integration that is active, as the page names it; undefined when none is (the page then offers no third tunnel). */
  readonly thirdParty?: () => ThirdPartyTunnelView | undefined
  /** Why the active tunnel integration is failing, in the words its row in Integrations reads after "Failing:"; undefined while it works or none is active. */
  readonly thirdPartyFailing?: () => string | undefined
  /** The last move from a tunnel integration that went away to a built-in tunnel, until another takes its place. */
  readonly removed?: () => TunnelRemoved | undefined
  /** The built-in tunnel that carries the sites the third-party tunnel would, read when asked: it can change after a removal. */
  readonly carrier?: () => BuiltInTunnelKind
}

/**
 * Why the active tunnel integration is failing, read from the health of its row, so the page says what Integrations says of it and nothing else. Undefined while
 * it works, is starting or waiting for the person, and while none is active.
 */
export function activeTunnelFailing (rows: () => readonly IntegrationEntry[], healthOf: ((entry: IntegrationEntry) => IntegrationHealth) | undefined, active: { readonly principal: string } | undefined): string | undefined {
  const row = active === undefined ? undefined : rows().find((entry) => entry.type === 'tunnel' && entry.principal === active.principal)
  const health = row === undefined ? undefined : healthOf?.(row)
  return health?.status === 'failing' ? health.reason : undefined
}

export type ProxyTestReply = Socks5Probe | { readonly ok: false, readonly reason: 'no-proxy' } | ({ readonly nym: true } & NymTestResult)

/**
 * Whether a tunnel answers: the built-in one is brought up, and the person's proxy is sent a SOCKS5 greeting at the address saved in the settings.
 * No caller names an address, so a page cannot make main connect anywhere it chooses. Shared by the Settings page and the tunnel menu.
 */
export async function testTunnel (kind: 'nym' | 'socks5', deps: Pick<RouteDomainDeps, 'proxy' | 'probe' | 'nym' | 'heldToNym'>): Promise<ProxyTestReply> {
  if (kind === 'nym') return { nym: true, ...await deps.nym.test() }
  if (deps.heldToNym?.() === true) return { ok: false, reason: 'no-proxy' }
  const target = parseProxyAddress(deps.proxy())
  return target === undefined ? { ok: false, reason: 'no-proxy' } : await deps.probe(target)
}

/** What the page is sent about Nym, on request and whenever it changes. */
export interface NymView {
  readonly nym: NymState
  /** The settings file could not be used and the whole browser is on the tunnel for that reason. */
  readonly unreadable?: boolean
  /** The active tunnel integration: the third choice of the default tunnel. Absent while none is active. */
  readonly thirdParty?: ThirdPartyTunnelView
  /** Why that tunnel integration is failing; absent while it works. */
  readonly thirdPartyFailing?: string
  /** Absent unless a tunnel integration went away and what chose it moved to a built-in tunnel. */
  readonly removed?: TunnelRemoved
  /** While no tunnel integration is active: the built-in tunnel its sites go through now. */
  readonly fallbackKind?: BuiltInTunnelKind
}

export function routeDomain (deps: RouteDomainDeps): InternalDomain {
  return {
    pages: ['settings'],
    handle: async (command): Promise<ProxyTestReply | NymView | { rows: ReturnType<RouteSwitch['rows']> } | { ok: boolean } | undefined> => {
      const request = (typeof command === 'object' && command !== null ? command : {}) as { type?: unknown, origin?: unknown, kind?: unknown }
      switch (request.type) {
        case 'status': {
          const thirdParty = deps.thirdParty?.()
          const failing = thirdParty === undefined ? undefined : deps.thirdPartyFailing?.()
          const noted = thirdParty === undefined ? deps.removed?.() : undefined
          const fallbackKind = thirdParty === undefined ? deps.carrier?.() : undefined
          const removed = noted === undefined ? undefined : { ...noted, builtIn: fallbackKind ?? noted.builtIn }
          return { nym: deps.nym.state(), unreadable: deps.settingsUnreadable?.() === true, ...(thirdParty === undefined ? {} : { thirdParty }), ...(failing === undefined ? {} : { thirdPartyFailing: failing }), ...(removed === undefined ? {} : { removed }), ...(fallbackKind === undefined ? {} : { fallbackKind }) }
        }
        // The tunnel asked about, or the one chosen for everything when the page names none. A tunnel integration is not tested from here: it answers when a site uses it.
        case 'test': {
          const asked = request.kind === 'nym' || request.kind === 'socks5' ? request.kind : deps.kind()
          return asked === SOCKS5_KEY || asked === defaultTunnelOfBuild() ? await testTunnel(asked as BuiltInTunnel, deps) : undefined
        }
        case 'list':
          return { rows: deps.routeSwitch.rows() }
        case 'removeStorage': {
          if (typeof request.origin !== 'string' || originFromUrl(request.origin) !== request.origin) return { ok: false }
          try {
            return { ok: await deps.routeSwitch.removeSiteStorage(request.origin) }
          } catch (error) {
            console.error('[route] could not remove a website\'s own storage:', error)
            return { ok: false }
          }
        }
        default:
          return undefined
      }
    }
  }
}
