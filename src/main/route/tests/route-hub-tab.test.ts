// The hub while a tab with a tunnel shows a website: what the website's script opens takes the tab's tunnel, and is refused when that cannot be done.

import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { RouteTarget } from '../../../broker/route/table.js'
import { createRouteHub, DIRECT_PROFILE_ORIGIN, PROXY_PROFILE_ORIGIN, profileOrigin, SHARED_ORIGIN, THIRD_PARTY_PROFILE_ORIGIN } from '../route-hub.js'
import type { RouteHub, RouteHubOptions } from '../route-hub.js'
import type { TunnelKind } from '../route-state.js'
import { RouteStore } from '../route-store.js'
import { setTabTunnelSource } from '../tab-tunnel.js'
import type { TabTunnelChoice } from '../tab-tunnel.js'
import { tunnelTarget } from '../tunnel-targets.js'

const APP = 'https://one.example'
const OTHER = 'https://two.example'
const INSTALLED = 't-0123456789abcdef'
const SECOND = 't-fedcba9876543210'
const PROXY: RouteTarget = { host: '127.0.0.1', port: 9050 }

const hubs: RouteHub[] = []
afterEach(async () => {
  setTabTunnelSource(undefined)
  for (const hub of hubs.splice(0)) await hub.dispose()
})

/** The tabs that show APP, and no other website, each with its choice. */
const showing = (...choices: Array<TabTunnelChoice | undefined>): void => {
  setTabTunnelSource({ choiceOfContents: () => undefined, kindShowing: () => undefined, choiceShowing: () => undefined, choicesShowing: (origin) => origin === APP ? choices : undefined })
}

/** A hub of websites, where the tunnels of `up` can be reached. */
function website (up: Partial<Record<TunnelKind, RouteTarget>>, more: Partial<RouteHubOptions> = {}): { readonly hub: RouteHub, readonly store: RouteStore } {
  const store = new RouteStore(null)
  const hub = createRouteHub({ store, isApp: () => false, targetOf: (kind) => up[kind], providerFor: (key) => ({ connect: async () => { throw new Error(`carried for ${key}`) } }), ...more })
  hubs.push(hub)
  return { hub, store }
}

const all = { socks5: PROXY, integration: tunnelTarget('integration'), [INSTALLED]: tunnelTarget(INSTALLED), [SECOND]: tunnelTarget(SECOND) }
const outcome = async (hub: RouteHub, origin = APP): Promise<string> => {
  const route = hub.routeFor(origin)
  return route === undefined ? 'direct' : await route.provider.connect('x.test', 443, new AbortController().signal).then(() => 'carried', (error: unknown) => (error as Error).message)
}
const REFUSED = 'no proxy is set for this app'

describe('what a website\'s script opens while a tab with a tunnel shows it', () => {
  it('goes through the tab\'s tunnel, whichever it is, as a website whose entry is that tunnel does, and another website\'s does not', () => {
    const { hub } = website(all)
    for (const [choice, profile] of [['socks5', PROXY_PROFILE_ORIGIN], ['integration', THIRD_PARTY_PROFILE_ORIGIN], [INSTALLED, profileOrigin(INSTALLED)]] as const) {
      showing(choice)
      expect(hub.routeFor(APP), choice).toBeDefined()
      expect(hub.routeFor(APP), choice).toBe(hub.routeFor(profile))
      expect(hub.socketKindOf(APP)).toBe(choice)
      expect(hub.routeFor(OTHER)).toBeUndefined()
      expect(hub.socketKindOf(OTHER)).toBeUndefined()
    }
  })

  it('goes through it beside a tab with no choice and one set to direct, and over the website\'s own `off`', async () => {
    const { hub, store } = website(all)
    showing(undefined, INSTALLED, 'direct')
    expect(await outcome(hub)).toBe(`carried for ${profileOrigin(INSTALLED)}`)
    store.setEntry(APP, 'off')
    expect(await outcome(hub)).toBe(`carried for ${profileOrigin(INSTALLED)}`)
  })

  it('is refused when the tab\'s tunnel cannot be reached (no address, off, removed), never sent by the website\'s own route or by none', async () => {
    const { hub, store } = website({ [SECOND]: tunnelTarget(SECOND) })
    for (const choice of ['socks5', 'integration', INSTALLED]) {
      showing(choice, choice)
      expect(await outcome(hub), choice).toBe(REFUSED)
      expect(hub.routeFor(APP)?.provider.resolve).toBeUndefined()
      expect(hub.routeFor(APP)?.provider.udp).toBeUndefined()
      store.setEntry(APP, SECOND)
      expect(await outcome(hub), `${choice}, with a tunnel of its own that works`).toBe(REFUSED)
      store.setEntry(APP, undefined)
    }
  })

  it('is refused when two tabs ask for two tunnels, the website\'s own or the browser\'s counting for a tab with no choice', async () => {
    const { hub, store } = website(all)
    showing(INSTALLED, SECOND)
    expect(await outcome(hub)).toBe(REFUSED)
    expect(hub.socketKindOf(APP)).toBeUndefined()

    store.setEntry(APP, SECOND)
    showing(INSTALLED, undefined)
    expect(await outcome(hub)).toBe(REFUSED)

    const whole = website(all, { everywhere: () => true, defaultKind: () => SECOND }).hub
    expect(await outcome(whole)).toBe(REFUSED)
    showing(SECOND, undefined)
    expect(await outcome(whole)).toBe(`carried for ${profileOrigin(SECOND)}`)
  })

  it('keeps the website\'s own tunnel in a tab set to direct', () => {
    const { hub, store } = website(all)
    store.setEntry(APP, INSTALLED)
    showing('direct')
    expect(hub.routeFor(APP)).toBe(hub.routeFor(profileOrigin(INSTALLED)))
    expect(hub.socketKindOf(APP)).toBe(INSTALLED)
  })

  it('is where a page the website shows inside its own leaves too: the profile of the tunnel, of the website\'s own entry, or the browser\'s own identity', () => {
    const { hub, store } = website(all)
    expect(hub.guestIdentityOf(APP)).toBe(SHARED_ORIGIN)
    store.setEntry(APP, SECOND)
    expect(hub.guestIdentityOf(APP)).toBe(profileOrigin(SECOND))
    showing(INSTALLED)
    expect(hub.guestIdentityOf(APP)).toBe(profileOrigin(INSTALLED))
    showing(INSTALLED, undefined)
    expect(hub.guestIdentityOf(APP)).toBeUndefined()
    showing('direct')
    expect(hub.guestIdentityOf(APP)).toBe(profileOrigin(SECOND))
    store.setEntry(APP, 'off')
    expect(hub.guestIdentityOf(APP)).toBe(DIRECT_PROFILE_ORIGIN)
  })

  it('says nothing of the host of an integration the website offers, which is no page', () => {
    const { hub } = website(all)
    const principal = integrationPrincipal(APP, 'reader') as string
    // Even if the tabs were asked of it.
    setTabTunnelSource({ choiceOfContents: () => undefined, kindShowing: () => INSTALLED, choiceShowing: () => INSTALLED, choicesShowing: () => [INSTALLED] })
    expect(hub.routeFor(APP)).toBeDefined()
    expect(hub.routeFor(principal)).toBeUndefined()
    expect(hub.hostKindOf(principal)).toBeUndefined()
  })
})
