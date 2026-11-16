// The third-party tunnel as a route kind: a site whose entry is `integration` leaves through the active tunnel integration under
// the identity of its own profile, and when that integration is gone it leaves through the built-in tunnel, never direct and never
// undefined, with its entry and its profile where they were.

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RouteProvider } from '../../../broker/route/provider.js'
import type { RouteTarget } from '../../../broker/route/table.js'
import { INTEGRATION_TUNNEL_TARGET } from '../integration-tunnel-server.js'
import { createRouteHub, profileOrigin, SHARED_ORIGIN, THIRD_PARTY_PROFILE_ORIGIN } from '../route-hub.js'
import type { RouteHub, RouteHubOptions } from '../route-hub.js'
import { RouteStore } from '../route-store.js'
import type { TunnelKind } from '../route-state.js'

const SITE = 'https://tunnel-lover.example'
const OTHER = 'https://plain.example'
const APP = 'https://app.example'
const TOR = 'integration:https://tor.example#tunnel'
const OTHER_TUNNEL = 'integration:https://other-tunnel.example#tunnel'
const NYM: RouteTarget = { host: 'nym.invalid', port: 0 }
const PROXY: RouteTarget = { host: '127.0.0.1', port: 9050 }

const hubs: RouteHub[] = []
afterEach(async () => { for (const hub of hubs.splice(0)) await hub.dispose() })

function setup (extra: Partial<RouteHubOptions> & { active?: { current: string | undefined }, defaultKind?: () => TunnelKind } = {}) {
  const store = new RouteStore(null)
  const built: Array<{ key: string, target: RouteTarget }> = []
  const active = extra.active ?? { current: TOR as string | undefined }
  const { active: _active, ...rest } = extra
  const hub = createRouteHub({
    store,
    targetOf: (kind) => kind === 'nym' ? NYM : kind === 'socks5' ? PROXY : active.current === undefined && rest.thirdPartyPending?.() !== true ? undefined : INTEGRATION_TUNNEL_TARGET,
    defaultKind: () => 'nym',
    activeTunnelPrincipal: (kind) => kind === 'integration' ? active.current : undefined,
    providerFor: (key, target) => {
      built.push({ key, target })
      return { connect: async () => { throw new Error(`fake provider for ${key}`) } } satisfies RouteProvider
    },
    isApp: (origin) => origin === APP,
    ...rest
  })
  hubs.push(hub)
  return { store, hub, built, active }
}

describe('a site whose entry is the third-party tunnel', () => {
  it('leaves through the integration under its profile\'s identity, with the whole browser on Nym', () => {
    const { hub, store, built } = setup({ everywhere: () => true })
    store.setEntry(SITE, 'integration')

    expect(hub.kindOf(SITE)).toBe('integration')
    expect(hub.profileFor(SITE)).toBe('integration')
    expect(hub.routeFor(SITE)).toBeDefined()

    expect(built.at(-1)).toEqual({ key: THIRD_PARTY_PROFILE_ORIGIN, target: INTEGRATION_TUNNEL_TARGET })
  })

  it('does not take the profile\'s origin for the default tunnel\'s, the proxy\'s or Nym\'s', () => {
    const { hub } = setup({ defaultKind: () => 'socks5', everywhere: () => true })

    expect(hub.kindOf(THIRD_PARTY_PROFILE_ORIGIN)).toBe('integration')
    expect(profileOrigin('integration')).toBe(THIRD_PARTY_PROFILE_ORIGIN)
    expect(new Set([profileOrigin('nym'), profileOrigin('socks5'), profileOrigin('integration'), profileOrigin('direct')]).size).toBe(4)
  })

  it('signs in under the shared identity for a site with no entry and under the profile\'s for one with it, never the same name', () => {
    const { hub, store, built } = setup({ everywhere: () => true })
    store.setEntry(SITE, 'integration')

    hub.routeFor(SITE)
    hub.routeFor(OTHER)

    expect(built.map((one) => one.key)).toEqual([THIRD_PARTY_PROFILE_ORIGIN, SHARED_ORIGIN])
    expect(built[1]?.target).toEqual(NYM)
  })

  it('has its own front, not the default tunnel\'s', async () => {
    const { hub, store } = setup({ everywhere: () => true })
    store.setEntry(SITE, 'integration')
    store.setEntry(OTHER, 'nym')

    const [third, nym] = await Promise.all([hub.front(SITE), hub.front(OTHER)])

    expect(third.port).not.toBe(nym.port)
    expect(hub.credentialsForPort(third.port)).toBeDefined()
  })

  it('is routed through it for an app too, under the app\'s own identity', () => {
    const { hub, store, built } = setup()
    store.setEntry(APP, 'integration')

    expect(hub.kindOf(APP)).toBe('integration')
    hub.routeFor(APP)
    expect(built.at(-1)).toEqual({ key: APP, target: INTEGRATION_TUNNEL_TARGET })
  })
})

describe('the whole browser on the third-party tunnel', () => {
  it('sends the shared identity through it, and a site with no entry with it', () => {
    const { hub, built } = setup({ defaultKind: () => 'integration', everywhere: () => true })

    expect(hub.kindOf(SHARED_ORIGIN)).toBe('integration')
    expect(hub.kindOf(OTHER)).toBe('integration')
    hub.routeFor(SHARED_ORIGIN)
    expect(built.at(-1)).toEqual({ key: SHARED_ORIGIN, target: INTEGRATION_TUNNEL_TARGET })
  })

  it('lets the active tunnel integration\'s own egress leave directly, and no other principal', () => {
    const { hub, store } = setup({ defaultKind: () => 'integration', everywhere: () => true })
    store.setEntry('https://tor.example', 'integration')

    expect(hub.routeFor(TOR)).toBeUndefined()
    expect(hub.routeFor(OTHER_TUNNEL)).toBeDefined()
    expect(hub.routeFor('integration:https://tor.example#sibling')).toBeDefined()
  })
})

describe('the third-party tunnel is gone', () => {
  it('sends a site that picked it through the built-in tunnel at once, with its entry and its profile where they were', () => {
    const { hub, store, built, active } = setup({ everywhere: () => true })
    store.setEntry(SITE, 'integration')
    store.keepApart(SITE, 'integration')
    expect(hub.kindOf(SITE)).toBe('integration')

    active.current = undefined

    expect(hub.kindOf(SITE)).toBe('nym')
    expect(hub.isRouted(SITE)).toBe(true)
    expect(hub.routeFor(SITE)).toBeDefined()
    expect(built.at(-1)).toEqual({ key: THIRD_PARTY_PROFILE_ORIGIN, target: NYM })
    expect(store.stateOf(SITE)).toBe('integration')
    expect(hub.profileFor(SITE)).toBe('integration')
    expect(store.isApart(SITE, 'integration')).toBe(true)
    expect(hub.state(SITE)).not.toBe('off')
  })

  it('goes through the default tunnel when that is the proxy, and through Nym when the proxy has no address', () => {
    const withProxy = setup({ defaultKind: () => 'socks5' })
    withProxy.store.setEntry(SITE, 'integration')
    withProxy.active.current = undefined
    withProxy.hub.routeFor(SITE)
    expect(withProxy.built.at(-1)?.target).toEqual(PROXY)

    const noProxy = setup({ defaultKind: () => 'socks5', targetOf: (kind) => kind === 'nym' ? NYM : undefined })
    noProxy.store.setEntry(SITE, 'integration')
    noProxy.active.current = undefined
    noProxy.hub.routeFor(SITE)
    expect(noProxy.built.at(-1)?.target).toEqual(NYM)
  })

  it('reads a default of the third-party tunnel as the built-in one when none is active, so the shared identity never has no route', () => {
    const { hub, built } = setup({ defaultKind: () => 'integration', everywhere: () => true, active: { current: undefined } })

    expect(hub.kindOf(SHARED_ORIGIN)).toBe('nym')
    expect(hub.routeFor(SHARED_ORIGIN)).toBeDefined()
    expect(built.at(-1)?.target).toEqual(NYM)
  })

  it('does the same while the list of tunnel settings cannot be read', () => {
    const { hub, store, built } = setup({ defaultKind: () => 'integration', active: { current: undefined } })
    vi.spyOn(store, 'unreadable').mockReturnValue(true)

    expect(hub.kindOf(OTHER)).toBe('nym')
    hub.routeFor(OTHER)
    expect(built.at(-1)).toEqual({ key: profileOrigin('nym'), target: NYM })
  })

  it('tells every origin that picked it, and no other, when the active one goes or another takes its place', () => {
    const { hub, store, active } = setup()
    store.setEntry(SITE, 'integration')
    store.setEntry(OTHER, 'nym')
    store.setEntry(APP, 'integration')
    const heard: Array<[string, boolean, string]> = []
    hub.onChange((origin, routed, cause) => heard.push([origin, routed, cause]))

    active.current = undefined
    hub.integrationChanged()

    expect(heard.map(([origin]) => origin).sort()).toEqual([APP, THIRD_PARTY_PROFILE_ORIGIN, SITE].sort())
    expect(heard.every(([, routed, cause]) => routed && cause === 'proxy')).toBe(true)

    heard.length = 0
    active.current = OTHER_TUNNEL
    hub.integrationChanged()
    expect(heard.map(([origin]) => origin).sort()).toEqual([APP, THIRD_PARTY_PROFILE_ORIGIN, SITE].sort())
  })

  it('has no route that is undefined or direct at any step of the removal', () => {
    const { hub, store, active } = setup({ everywhere: () => true })
    store.setEntry(SITE, 'integration')
    const seen: Array<boolean> = []
    hub.onChange((origin) => { if (origin === THIRD_PARTY_PROFILE_ORIGIN) seen.push(hub.routeFor(SITE) !== undefined) })

    active.current = undefined
    hub.integrationChanged()

    expect(seen).toEqual([true])
    expect(hub.routeFor(SITE)).toBeDefined()
  })

  it('waits on the third-party tunnel, and does not fall back, while the registry has not said which is active', () => {
    let pending = true
    const { hub, store, built, active } = setup({ everywhere: () => true, active: { current: undefined }, thirdPartyPending: () => pending })
    store.setEntry(SITE, 'integration')

    expect(hub.kindOf(SITE)).toBe('integration')
    hub.routeFor(SITE)
    expect(built.at(-1)?.target).toEqual(INTEGRATION_TUNNEL_TARGET)

    pending = false
    expect(hub.kindOf(SITE)).toBe('nym')
    active.current = TOR
    expect(hub.kindOf(SITE)).toBe('integration')
  })

  it('switches back to the tunnel integration once the person has one active again', () => {
    const { hub, store, built, active } = setup({ everywhere: () => true })
    store.setEntry(SITE, 'integration')
    active.current = undefined
    hub.routeFor(SITE)
    expect(built.at(-1)?.target).toEqual(NYM)

    active.current = TOR
    hub.integrationChanged()

    expect(hub.kindOf(SITE)).toBe('integration')
    hub.routeFor(SITE)
    expect(built.at(-1)?.target).toEqual(INTEGRATION_TUNNEL_TARGET)
  })
})

describe('the built-in tunnel that carries the third-party tunnel\'s choosers follows the default and the address', () => {
  it('tells the profile and a site whose entry is the integration when the default changes with none active', () => {
    let kind: TunnelKind = 'nym'
    const { hub, store } = setup({ active: { current: undefined }, defaultKind: () => kind })
    store.setEntry(SITE, 'integration')
    const told: string[] = []
    hub.onChange((origin) => { told.push(origin) })

    kind = 'socks5'
    hub.defaultKindChanged('nym')

    expect(told).toContain(THIRD_PARTY_PROFILE_ORIGIN)
    expect(told).toContain(SITE)
  })

  it('tells them when the proxy address goes while socks5 is the default and none is active', () => {
    let address: RouteTarget | undefined = PROXY
    const { hub, store } = setup({
      active: { current: undefined },
      defaultKind: () => 'socks5',
      targetOf: (kind) => kind === 'nym' ? NYM : kind === 'socks5' ? address : undefined
    })
    store.setEntry(SITE, 'integration')
    const told: string[] = []
    hub.onChange((origin) => { told.push(origin) })

    address = undefined
    hub.addressChanged()

    expect(told).toContain(THIRD_PARTY_PROFILE_ORIGIN)
    expect(told).toContain(SITE)
    expect(hub.kindOf(SITE)).toBe('nym')
  })
})
