// An installed tunnel as a route kind: a site whose entry is one leaves through it under the identity of its own profile, and when it
// is gone the site stops: never direct, never by another tunnel, with its entry and its profile where they were.

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RouteProvider } from '../../../broker/route/provider.js'
import type { RouteTarget } from '../../../broker/route/table.js'
import { tunnelTarget } from '../tunnel-targets.js'
import { createRouteHub, profileOrigin, SHARED_ORIGIN, THIRD_PARTY_PROFILE_ORIGIN } from '../route-hub.js'
import type { RouteHub, RouteHubOptions } from '../route-hub.js'
import { RouteStore } from '../route-store.js'
import type { TunnelKind } from '../route-state.js'

const SITE = 'https://tunnel-lover.example'
const OTHER = 'https://plain.example'
const APP = 'https://app.example'
const TOR = 'integration:https://tor.example#tunnel'
const OTHER_TUNNEL = 'integration:https://other-tunnel.example#tunnel'
const INSTALLED = tunnelTarget('integration')
const NYM: RouteTarget = { host: 'nym.invalid', port: 0 }
const PROXY: RouteTarget = { host: '127.0.0.1', port: 9050 }

const hubs: RouteHub[] = []
afterEach(async () => { for (const hub of hubs.splice(0)) await hub.dispose() })

function setup (extra: Partial<RouteHubOptions> & { active?: { current: string | undefined }, pending?: () => boolean, defaultKind?: () => TunnelKind } = {}) {
  const store = new RouteStore(null)
  const built: Array<{ key: string, target: RouteTarget }> = []
  const active = extra.active ?? { current: TOR as string | undefined }
  const { active: _active, pending, ...rest } = extra
  const hub = createRouteHub({
    store,
    targetOf: (kind) => kind === 'nym' ? NYM : kind === 'socks5' ? PROXY : kind === 'integration' && (active.current !== undefined || pending?.() === true) ? INSTALLED : undefined,
    defaultKind: () => 'nym',
    tunnelPrincipal: (kind) => kind === 'integration' ? active.current : undefined,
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

const refused = async (hub: RouteHub, origin: string): Promise<void> => {
  await expect(hub.routeFor(origin)?.provider.connect('x.test', 443, new AbortController().signal)).rejects.toMatchObject({ code: 'unreachable' })
}

describe('a site whose entry is the third-party tunnel', () => {
  it('leaves through the integration under its profile\'s identity, with the whole browser on Nym', () => {
    const { hub, store, built } = setup({ everywhere: () => true })
    store.setEntry(SITE, 'integration')

    expect(hub.kindOf(SITE)).toBe('integration')
    expect(hub.profileFor(SITE)).toBe('integration')
    expect(hub.routeFor(SITE)).toBeDefined()

    expect(built.at(-1)).toEqual({ key: THIRD_PARTY_PROFILE_ORIGIN, target: INSTALLED })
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
    expect(built.at(-1)).toEqual({ key: APP, target: INSTALLED })
  })
})

describe('the whole browser on the third-party tunnel', () => {
  it('sends the shared identity through it, and a site with no entry with it', () => {
    const { hub, built } = setup({ defaultKind: () => 'integration', everywhere: () => true })

    expect(hub.kindOf(SHARED_ORIGIN)).toBe('integration')
    expect(hub.kindOf(OTHER)).toBe('integration')
    hub.routeFor(SHARED_ORIGIN)
    expect(built.at(-1)).toEqual({ key: SHARED_ORIGIN, target: INSTALLED })
  })

  it('lets the active tunnel integration\'s own egress leave directly, and no other principal', () => {
    const { hub, store } = setup({ defaultKind: () => 'integration', everywhere: () => true })
    store.setEntry('https://tor.example', 'integration')

    expect(hub.routeFor(TOR)).toBeUndefined()
    expect(hub.routeFor(OTHER_TUNNEL)).toBeDefined()
    expect(hub.routeFor('integration:https://tor.example#sibling')).toBeDefined()
  })
})

describe('a tunnel that is gone stops what picked it', () => {
  it('keeps its entry and its profile, and refuses every connection: none goes by another tunnel', async () => {
    const { hub, store, built, active } = setup({ everywhere: () => true })
    store.setEntry(SITE, 'integration')
    store.keepApart(SITE, 'integration')
    expect(hub.kindOf(SITE)).toBe('integration')
    built.length = 0

    active.current = undefined

    expect(hub.kindOf(SITE)).toBe('integration')
    expect(hub.isRouted(SITE)).toBe(true)
    await refused(hub, SITE)
    expect(built).toEqual([])
    expect(store.stateOf(SITE)).toBe('integration')
    expect(hub.profileFor(SITE)).toBe('integration')
    expect(store.isApart(SITE, 'integration')).toBe(true)
    expect(hub.state(SITE)).toBe('no-proxy')
  })

  it('does not go through the default tunnel when that is the proxy, nor through Nym when the proxy has no address', async () => {
    for (const extra of [{ defaultKind: () => 'socks5' }, { defaultKind: () => 'socks5', targetOf: (kind: TunnelKind) => kind === 'nym' ? NYM : undefined }]) {
      const world = setup(extra)
      world.store.setEntry(SITE, 'integration')
      world.active.current = undefined
      await refused(world.hub, SITE)
      expect(world.built).toEqual([])
    }
  })

  it('refuses the shared identity when it is the default and gone, and never reads it as another', async () => {
    const { hub, built } = setup({ defaultKind: () => 'integration', everywhere: () => true, active: { current: undefined } })

    expect(hub.kindOf(SHARED_ORIGIN)).toBe('integration')
    await refused(hub, SHARED_ORIGIN)
    expect(built).toEqual([])
  })

  it('does the same while the list of tunnel settings cannot be read', async () => {
    const { hub, store, built } = setup({ defaultKind: () => 'integration', active: { current: undefined } })
    vi.spyOn(store, 'unreadable').mockReturnValue(true)

    expect(hub.kindOf(OTHER)).toBe('integration')
    await refused(hub, OTHER)
    expect(built).toEqual([])
  })

  it('tells every origin that picked it, and no other, when it goes and when it comes back', () => {
    const { hub, store, active } = setup()
    store.setEntry(SITE, 'integration')
    store.setEntry(OTHER, 'nym')
    store.setEntry(APP, 'integration')
    const heard: Array<[string, boolean, string]> = []
    hub.onChange((origin, routed, cause) => heard.push([origin, routed, cause]))

    active.current = undefined
    hub.tunnelChanged('integration')

    expect(heard.map(([origin]) => origin).sort()).toEqual([APP, THIRD_PARTY_PROFILE_ORIGIN, SITE].sort())
    expect(heard.every(([, routed, cause]) => routed && cause === 'proxy')).toBe(true)

    heard.length = 0
    active.current = OTHER_TUNNEL
    hub.tunnelChanged('integration')
    expect(heard.map(([origin]) => origin).sort()).toEqual([APP, THIRD_PARTY_PROFILE_ORIGIN, SITE].sort())
  })

  it('has a route that is defined and refuses at every step of the removal', async () => {
    const { hub, store, active } = setup({ everywhere: () => true })
    store.setEntry(SITE, 'integration')
    const seen: Array<boolean> = []
    hub.onChange((origin) => { if (origin === THIRD_PARTY_PROFILE_ORIGIN) seen.push(hub.routeFor(SITE) !== undefined) })

    active.current = undefined
    hub.tunnelChanged('integration')

    expect(seen).toEqual([true])
    await refused(hub, SITE)
  })

  it('waits on the tunnel while the registry has not said which are on, and then goes through it or refuses', async () => {
    let pending = true
    const { hub, store, built, active } = setup({ everywhere: () => true, active: { current: undefined }, pending: () => pending })
    store.setEntry(SITE, 'integration')

    hub.routeFor(SITE)
    expect(built.at(-1)?.target).toEqual(INSTALLED)

    pending = false
    await refused(hub, SITE)
    active.current = TOR
    hub.routeFor(SITE)
    expect(built.at(-1)?.target).toEqual(INSTALLED)
  })

  it('is not told of a default or an address that changes, having nothing to do with either', () => {
    let kind: TunnelKind = 'nym'
    const { hub, store } = setup({ active: { current: undefined }, defaultKind: () => kind })
    store.setEntry(SITE, 'integration')
    const told: string[] = []
    hub.onChange((origin) => { told.push(origin) })

    kind = 'socks5'
    hub.defaultKindChanged('nym')
    hub.addressChanged()

    expect(told).not.toContain(SITE)
    expect(hub.kindOf(SITE)).toBe('integration')
  })
})

describe('tunnels of their own, by key', () => {
  const A = 't-aaaaaaaaaaaaaaaa'
  const B = 't-bbbbbbbbbbbbbbbb'
  const A_SITE = 'https://a-tunnel.example'
  const B_SITE = 'https://b-tunnel.example'
  const A_HOST = `integration:${A_SITE}#tunnel`
  const B_HOST = `integration:${B_SITE}#tunnel`
  const supplied: Readonly<Record<string, string>> = { [A]: A_HOST, [B]: B_HOST }
  const two = (extra: Partial<RouteHubOptions> = {}) => setup({ targetOf: (kind) => supplied[kind] === undefined ? (kind === 'nym' ? NYM : undefined) : tunnelTarget(kind), tunnelPrincipal: (kind) => supplied[kind], ...extra })

  it('gives each a profile, a front and a route of its own, and never reads a key\'s profile as the default', async () => {
    const { hub, store, built } = two({ everywhere: () => true })
    store.setEntry(SITE, A)
    store.setEntry(OTHER, B)

    expect(new Set([profileOrigin(A), profileOrigin(B), profileOrigin('nym')]).size).toBe(3)
    expect(hub.kindOf(profileOrigin(A))).toBe(A)
    expect(hub.askRouteOf(SITE)).toEqual({ route: A })
    hub.routeFor(SITE)
    hub.routeFor(OTHER)
    expect(built).toEqual([{ key: profileOrigin(A), target: tunnelTarget(A) }, { key: profileOrigin(B), target: tunnelTarget(B) }])
    const [first, second] = await Promise.all([hub.front(SITE), hub.front(OTHER)])
    expect(first.port).not.toBe(second.port)
  })

  it('refuses a key nobody knows, its profile included, and never reads it as none or as the default', async () => {
    const { hub, store, built } = two({ everywhere: () => true })
    store.setEntry(SITE, 't-cccccccccccccccc')

    expect(hub.kindOf(SITE)).toBe('t-cccccccccccccccc')
    await refused(hub, SITE)
    await refused(hub, profileOrigin('t-cccccccccccccccc'))
    expect(built).toEqual([])
  })

  it('sends a tunnel\'s host by the tunnel of its site, and directly when that chain comes back to it', () => {
    const { hub, store } = two()
    store.setEntry(A_SITE, B)
    expect(hub.hostKindOf(A_HOST)).toBe(B)
    expect(hub.routeFor(A_HOST)).toBeDefined()

    store.setEntry(B_SITE, A)
    expect(hub.hostKindOf(A_HOST)).toBeUndefined()
    expect(hub.hostKindOf(B_HOST)).toBeUndefined()
    expect(hub.routeFor(A_HOST)).toBeUndefined()
    expect(hub.routeFor(B_HOST)).toBeUndefined()

    store.setEntry(B_SITE, B)
    expect(hub.hostKindOf(B_HOST)).toBeUndefined()
    expect(hub.hostKindOf(A_HOST), 'a tunnel reached through one that leaves directly still goes through it').toBe(B)
  })
})
