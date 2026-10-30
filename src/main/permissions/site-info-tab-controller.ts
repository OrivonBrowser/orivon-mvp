// The tunnel popover's two answers about a tab: what it shows (`tabInfoFor`) and the tunnel the tab takes (`setTabTunnel`).
// Split from the site-info controller, which hands in the facts about the settings and the sites that only it reads.

import { profileOrigin, SHARED_ORIGIN, THIRD_PARTY_PROFILE_ORIGIN, unreadableTunnel } from '../route/route-hub.js'
import type { TunnelKind } from '../route/route-state.js'
import { choiceForSwitch } from '../route/tab-tunnel.js'
import type { SubsystemContext } from '../registry.js'
import { thirdPartyTunnelView } from './site-info.js'
import type { SiteInfo, SiteTunnel, SiteTunnelKind } from './site-info.js'
import { tabTunnel, tabVia, THIS_TAB } from './site-info-tab.js'
import type { TabTunnels } from './site-info-tab.js'
import { builtInCarrier, nymSwitchedOff } from './site-info-tunnel.js'
import type { Routes } from './site-info-tunnel.js'

/** What the tab part reads of the controller, which owns the settings and the sites. */
export interface TabControllerFacts {
  readonly ctx: SubsystemContext
  readonly tabTunnels: TabTunnels
  /** The address of the person's proxy, '' when none. */
  readonly proxyAddress: () => string
  readonly proxyUsers: (routes: Routes) => SiteTunnel['proxy']['users']
  /** The popover's facts with nothing known yet, which a tab's are laid over. */
  readonly empty: () => SiteInfo
}

export interface TabTunnelController {
  /** The tunnel popover's facts about the tab `tabId`: the tunnel its websites go through and what it is doing. Undefined for a tab that is not open, and while routes are not running. */
  readonly tabInfoFor: (tabId: string) => SiteInfo | undefined
  /** Gives the tab the tunnel `kind` for every website it opens, or none (null): false when it could not be done (the tab is gone, the tunnel cannot be chosen, the settings cannot be read, a window held to Nym, or the tab could not move to the session the choice calls for). */
  readonly setTabTunnel: (tabId: string, kind: SiteTunnelKind | null) => boolean
}

export function createTabTunnelController (facts: TabControllerFacts): TabTunnelController {
  const { ctx, tabTunnels } = facts

  /** Why each tunnel cannot be chosen for a tab: the proxy has no address, Nym is switched off. */
  function blocked (routes: Routes): SiteTunnel['blocked'] {
    return { ...(routes.targetOf('socks5') === undefined ? { socks5: 'no-proxy' as const } : {}), ...(nymSwitchedOff(routes) ? { nym: 'nym-off' as const } : {}) }
  }

  /** `kind` as the person is told of it: the tunnel integration reads as the built-in tunnel that carries it while none is active; the hub reads that one live. */
  function shown (routes: Routes, kind: TunnelKind): TunnelKind {
    return kind === 'integration' ? routes.hub.kindOf(THIRD_PARTY_PROFILE_ORIGIN) ?? 'nym' : kind
  }

  return {
    tabInfoFor (tabId) {
      const routes = ctx.routes
      const tab = tabTunnels.choiceOf(tabId)
      if (routes === undefined || tab === undefined) return undefined
      const everywhere = routes.hub.isEverywhere()
      const defaultKind = routes.defaultKind()
      // While the settings cannot be read every website is in one tunnel's profile, whatever the tab was told but a tunnel of its own.
      const unreadableKind = unreadableTunnel(routes.hub)
      const via = tabVia(tab.choice, everywhere, defaultKind, unreadableKind)
      // The route the tab's websites share: their tunnel's profile when the tab chose one or the settings cannot be read, the shared one while it follows the browser.
      const route = via === null ? 'off' : routes.hub.state(tab.choice === undefined && unreadableKind === undefined ? SHARED_ORIGIN : profileOrigin(via))
      const integration = thirdPartyTunnelView(routes.activeTunnel())
      const fellBack = integration === undefined && tab.choice === 'integration' ? routes.routeSwitch.fallback() : undefined
      const removed = fellBack === undefined ? undefined : { ...fellBack, builtIn: builtInCarrier(routes) }
      const shownVia = via === null ? null : shown(routes, via)
      const tunnel = tabTunnel({ choice: tab.choice, everywhere, defaultKind, unreadable: routes.hub.unreadable(), ...(unreadableKind === undefined ? {} : { unreadableKind }), blocked: blocked(routes), proxy: { address: facts.proxyAddress(), users: facts.proxyUsers(routes) }, ...(integration === undefined ? {} : { integration }), ...(removed === undefined ? {} : { removed }) }, (kind) => shown(routes, kind))
      return {
        ...facts.empty(),
        displayOrigin: THIS_TAB,
        tunnelKind: shownVia ?? shown(routes, defaultKind),
        everywhere,
        tunnel,
        ...(ctx.privateTunnel === 'nym' ? { tunnelHeld: 'nym' as const } : {}),
        ...(route === 'off' ? {} : { route }),
        ...(shownVia === 'nym' ? { nym: routes.nym.state() } : {})
      }
    },

    setTabTunnel (tabId, kind) {
      const routes = ctx.routes
      if (routes === undefined || tabTunnels.choiceOf(tabId) === undefined || routes.hub.unreadable()) return false
      // A window held to Nym keeps every switch where it is (the tab refuses any other choice too).
      if (ctx.privateTunnel === 'nym' && kind !== 'nym') return false
      if (kind !== null && (routes.targetOf(kind) === undefined || (kind === 'nym' && nymSwitchedOff(routes)))) return false
      const choice = choiceForSwitch(kind, routes.hub.isEverywhere())
      tabTunnels.set(tabId, choice)
      return tabTunnels.choiceOf(tabId)?.choice === (choice ?? undefined)
    }
  }
}
