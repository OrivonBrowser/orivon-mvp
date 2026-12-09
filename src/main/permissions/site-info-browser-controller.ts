// The tunnel popup's Browser-wide panel: what the whole browser goes through (`withBrowserTunnel`) and the two commands that move it,
// the tunnel itself and whether the nodes that run on this computer follow. A sibling of `site-info-controller.ts`, which hands it the facts of
// the settings; the setters go through the store Settings uses, so a window held to a tunnel or a file that could not be read refuses them there too.

import type { RevocationOf } from '../../integrations/claimed-schemes.js'
import { OFFICIAL_MODULES } from '../../standards/official/index.js'
import { profileOrigin, SHARED_ORIGIN, THIRD_PARTY_PROFILE_ORIGIN, unreadableTunnel } from '../route/route-hub.js'
import type { SubsystemContext } from '../registry.js'
import { localNodeNames, networkNodeRuns } from './local-node-names.js'
import { browserTunnel } from './site-info-browser.js'
import type { BrowserTunnels } from './site-info-browser.js'
import { thirdPartyTunnelView } from './site-info.js'
import type { BrowserTunnel, SiteInfo, SiteTunnel, SiteTunnelKind } from './site-info.js'
import { tabVia } from './site-info-tab.js'
import { builtInBlocked, builtInCarrier } from './site-info-tunnel.js'
import type { Routes } from './site-info-tunnel.js'

/** What the Browser-wide controller reads of the rest of the site-info controller, injected so neither imports the other. */
export interface BrowserControllerParts {
  readonly ctx: SubsystemContext
  readonly browser: BrowserTunnels
  /** The person's proxy as the popup shows it: its address and who goes through it. */
  readonly proxy: (routes: Routes) => SiteTunnel['proxy']
}

export interface BrowserTunnelController {
  /** `info` with the tunnel of the whole browser. Left as it is while routes are not running. */
  readonly withBrowserTunnel: (info: SiteInfo) => SiteInfo
  /** Sends the whole browser through the tunnel `kind`, or takes it off its tunnel (null): false when it could not be done (no address for that tunnel, Nym switched off, no installed tunnel active, the settings cannot be read, a window held to Nym). */
  readonly setBrowserTunnel: (kind: SiteTunnelKind | null) => boolean
  /** Whether the nodes that run on this computer follow the tunnel too: false when it could not be done (the settings cannot be read, a window held to Nym). */
  readonly setNodesTunnel: (on: boolean) => boolean
}

export function createBrowserTunnelController (parts: BrowserControllerParts): BrowserTunnelController {
  const { ctx, browser } = parts

  /** `kind` as the person is told of it: the tunnel integration reads as the built-in tunnel that carries it while none is active; the hub reads that one live. */
  function shown (routes: Routes, kind: SiteTunnelKind): SiteTunnelKind {
    return kind === 'integration' ? routes.hub.kindOf(THIRD_PARTY_PROFILE_ORIGIN) ?? 'nym' : kind
  }

  /** The nodes that run on this computer, by the title of the module of the code each answers; undefined while no network node runs, which the setting for the nodes then decides nothing for. */
  function nodeNames (): string[] | undefined {
    const integrations = ctx.integrations
    if (integrations === undefined) return undefined
    const entries = integrations.entries()
    const revocationOf: RevocationOf = (entry) => integrations.revocationOf(entry)
    return networkNodeRuns(entries, revocationOf) ? localNodeNames(entries, revocationOf, (code) => OFFICIAL_MODULES.find((module) => module.code === code)?.title) : undefined
  }

  /** The tunnel of the whole browser, for the popup's Browser-wide panel. */
  function browserTunnelFor (routes: Routes): BrowserTunnel {
    const everywhere = routes.hub.isEverywhere()
    const defaultKind = routes.defaultKind()
    const unreadableKind = unreadableTunnel(routes.hub)
    const via = tabVia(undefined, everywhere, defaultKind, unreadableKind)
    const route = via === null ? 'off' : routes.hub.state(unreadableKind === undefined ? SHARED_ORIGIN : profileOrigin(via))
    const integration = thirdPartyTunnelView(routes.activeTunnel())
    const fellBack = integration === undefined && browser.kind() === 'integration' ? routes.routeSwitch.fallback() : undefined
    const removed = fellBack === undefined ? undefined : { ...fellBack, builtIn: builtInCarrier(routes) }
    const names = nodeNames()
    return browserTunnel({
      everywhere, defaultKind, nodes: browser.nodes(), ...(names === undefined ? {} : { nodeNames: names }), unreadable: routes.hub.unreadable(), ...(unreadableKind === undefined ? {} : { unreadableKind }),
      blocked: builtInBlocked(routes), proxy: parts.proxy(routes), tabs: browser.tabs(),
      ...(integration === undefined ? {} : { integration }), ...(removed === undefined ? {} : { removed }),
      ...(route === 'off' ? {} : { route }), ...(via !== null && shown(routes, via) === 'nym' ? { nym: routes.nym.state() } : {})
    }, (kind) => shown(routes, kind))
  }

  return {
    withBrowserTunnel (info) {
      return ctx.routes === undefined ? info : { ...info, browserTunnel: browserTunnelFor(ctx.routes) }
    },

    setBrowserTunnel (kind) {
      const routes = ctx.routes
      // A window held to Nym keeps every setting where it is, whatever the popup asks (the store refuses it too).
      if (routes === undefined || ctx.privateTunnel === 'nym' || routes.hub.unreadable()) return false
      if (kind === null) return browser.setEverywhere(false)
      if (builtInBlocked(routes)[kind] !== undefined || routes.targetOf(kind) === undefined) return false
      // The tunnel first: the routes then never see the whole browser switched on with the old one.
      return browser.setKind(kind) && browser.setEverywhere(true)
    },

    setNodesTunnel (on) {
      const routes = ctx.routes
      if (routes === undefined || ctx.privateTunnel === 'nym' || routes.hub.unreadable()) return false
      return browser.setNodes(on)
    }
  }
}
