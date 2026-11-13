// Which tunnel fronts carry a host on the integration path: the shared identity's and a tunnel profile's, through the tunnel they leave
// by, and never an app's, which keeps the refusal every name the verifier serves gets there.

import { connect as netConnect } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RouteProvider } from '../../../broker/route/provider.js'
import type { RouteTarget } from '../../../broker/route/table.js'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { installedNamesDescriptor } from '../../../protocols/installed-names.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { FrontRefusal } from '../front.js'
import type { FrontTarget, RouteFront } from '../front.js'
import { askRouteOfIdentity, createRouteHub, DIRECT_PROFILE_ORIGIN, NYM_PROFILE_ORIGIN, PROXY_PROFILE_ORIGIN, SHARED_ORIGIN, THIRD_PARTY_PROFILE_ORIGIN } from '../route-hub.js'
import type { RouteHub, RouteHubOptions } from '../route-hub.js'
import type { TunnelKind } from '../route-state.js'
import { RouteStore } from '../route-store.js'

const APP = 'https://app.example'
const SITE = 'https://site.example'
const PROXY: RouteTarget = { host: '127.0.0.1', port: 9050 }

const hubs: RouteHub[] = []
afterEach(async () => {
  for (const hub of hubs.splice(0)) await hub.dispose()
  NAME_ROUTER.setGroups([])
  BUILTIN_ADDRESSES.claimNamespaces(undefined)
})

function setup (extra: Partial<RouteHubOptions> = {}) {
  BUILTIN_ADDRESSES.claimNamespaces(installedNamesDescriptor(['.orv']))
  NAME_ROUTER.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
  const store = new RouteStore(null)
  const opened: Array<{ target: FrontTarget, provider: RouteProvider | undefined, tunnel: TunnelKind | undefined }> = []
  const hub = createRouteHub({
    store,
    targetOf: () => PROXY,
    defaultKind: () => 'socks5',
    everywhere: () => true,
    isApp: (origin) => origin === APP,
    providerFor: () => ({ connect: async () => { throw new Error('the tunnel is not reached in this test') } }),
    integrationOpen: (provider, tunnel) => async (target) => {
      opened.push({ target, provider: provider(), tunnel })
      throw new FrontRefusal(504, 'stopped here')
    },
    ...extra
  })
  hubs.push(hub)
  return { store, hub, opened }
}

async function statusOf (front: RouteFront, target: string): Promise<string> {
  return await new Promise((resolve) => {
    const socket = netConnect({ host: '127.0.0.1', port: front.port })
    let text = ''
    socket.on('data', (chunk: Buffer) => { text += chunk.toString() })
    socket.once('connect', () => { socket.write(`CONNECT ${target} HTTP/1.1\r\nProxy-Authorization: Basic ${Buffer.from(`${front.username}:${front.secret}`).toString('base64')}\r\n\r\n`) })
    socket.once('close', () => { resolve(text.split('\r\n')[0] ?? '') })
  })
}

describe('a tunnel front and a host on the integration path', () => {
  it('opens it through the integration option on the shared identity\'s front, over that front\'s own tunnel', async () => {
    const { hub, opened } = setup()
    expect(await statusOf(await hub.front(SHARED_ORIGIN), 'shop.orv:443')).toBe('HTTP/1.1 504 Gateway Timeout')
    expect(opened.map(({ target }) => target.host)).toEqual(['shop.orv'])
    expect(opened[0]?.provider).toBe(hub.routeFor(SHARED_ORIGIN)?.provider)
  })

  it('tells the shared identity\'s front it is on no tunnel profile, whatever tunnel the whole browser is on: the host answers it on its own road, as for a page of the default session', async () => {
    const { hub, opened } = setup()
    await statusOf(await hub.front(SHARED_ORIGIN), 'shop.orv:443')
    expect(opened.map(({ tunnel }) => tunnel)).toEqual([undefined])
  })

  it.each<[string, string, TunnelKind]>([['Nym', NYM_PROFILE_ORIGIN, 'nym'], ['the proxy', PROXY_PROFILE_ORIGIN, 'socks5'], ['the third-party tunnel', THIRD_PARTY_PROFILE_ORIGIN, 'integration']])('tells a tunnel profile\'s front which tunnel it is: %s', async (_name, identity, tunnel) => {
    const { hub, opened } = setup({ everywhere: () => false, thirdPartyPending: () => false, activeTunnelPrincipal: () => 'integration:https://tunnel.example#t' })
    await statusOf(await hub.front(identity), 'shop.orv:443')
    expect(opened.map((open) => open.tunnel)).toEqual([tunnel])
  })

  it('opens it on a tunnel profile\'s front as well, for a website whose entry is that tunnel', async () => {
    const { hub, store, opened } = setup({ everywhere: () => false })
    store.setEntry(SITE, 'socks5')
    expect(await statusOf(await hub.front(SITE), 'shop.orv:443')).toBe('HTTP/1.1 504 Gateway Timeout')
    expect(opened.map(({ target }) => target.host)).toEqual(['shop.orv'])
    expect(hub.credentialsForPort((await hub.front(PROXY_PROFILE_ORIGIN)).port)).toBeDefined()
  })

  it('keeps the refusal on an app\'s front, which no route of the verifier\'s knows', async () => {
    const { hub, store, opened } = setup()
    store.setEntry(APP, 'socks5')
    expect(await statusOf(await hub.front(APP), 'shop.orv:443')).toBe('HTTP/1.1 403 Forbidden')
    expect(opened).toEqual([])
  })

  it('refuses it on every front when it was given no option, and carries a name of the engine path through the tunnel as before', async () => {
    const { hub } = setup({ integrationOpen: undefined as never })
    const front = await hub.front(SHARED_ORIGIN)
    expect(await statusOf(front, 'shop.orv:443')).toBe('HTTP/1.1 403 Forbidden')
    expect(await statusOf(front, 'plain.example:443')).toBe('HTTP/1.1 502 Bad Gateway')
  })

  it('does not call the option for a name of the engine path', async () => {
    const { hub, opened } = setup()
    expect(await statusOf(await hub.front(SHARED_ORIGIN), 'plain.example:443')).toBe('HTTP/1.1 502 Bad Gateway')
    expect(opened).toEqual([])
  })
})

// The route a front asks the chain on is the route its decisions are filed under, and the one the certificate check reads for the sessions the front carries.
// The controller's name for a session's tunnel (`tunnelOf`, which is `kindOf` of its origin) is a different thing, and the two are never mixed up.
describe('the route a session\'s front asks the name chain on', () => {
  it('is the host\'s own road for a website of the default session while the whole browser is on a tunnel, though the controller names that tunnel for the session', () => {
    const { hub } = setup()
    expect(hub.kindOf(SITE)).toBe('socks5')
    expect(hub.askRouteOf(SITE)).toEqual({ route: undefined })
    expect(askRouteOfIdentity(SHARED_ORIGIN)).toEqual({ route: undefined })
  })

  it('is the host\'s own road for the shared identity while the whole browser is on no tunnel, as well', () => {
    const { hub } = setup({ everywhere: () => false })
    expect(hub.kindOf(SITE)).toBeUndefined()
    expect(askRouteOfIdentity(SHARED_ORIGIN)).toEqual({ route: undefined })
  })

  it.each<[string, string, TunnelKind]>([['Nym', NYM_PROFILE_ORIGIN, 'nym'], ['the proxy', PROXY_PROFILE_ORIGIN, 'socks5'], ['the third-party tunnel', THIRD_PARTY_PROFILE_ORIGIN, 'integration']])('is the tunnel of a tunnel profile\'s front: %s', (_name, identity, tunnel) => {
    expect(askRouteOfIdentity(identity)).toEqual({ route: tunnel })
  })

  it('is the profile\'s tunnel for a website whose entry is a tunnel, whichever the whole browser is on', () => {
    const { hub, store } = setup({ defaultKind: () => 'nym' })
    store.setEntry(SITE, 'socks5')
    expect(hub.askRouteOf(SITE)).toEqual({ route: 'socks5' })
  })

  it('is the profile\'s tunnel for every website while the list of tunnel settings cannot be read', () => {
    const { hub, store } = setup({ everywhere: () => false, defaultKind: () => 'socks5' })
    vi.spyOn(store, 'unreadable').mockReturnValue(true)
    expect(hub.askRouteOf(SITE)).toEqual({ route: 'socks5' })
  })

  it('is none for an app and for the direct profile, whose front never carries a host on the integration path: it asks nothing and files nothing', () => {
    const { hub } = setup()
    expect(hub.askRouteOf(APP)).toBeUndefined()
    expect(askRouteOfIdentity(DIRECT_PROFILE_ORIGIN)).toBeUndefined()
  })

  it('is the one the front is made for', async () => {
    const { hub, store, opened } = setup()
    store.setEntry(SITE, 'nym')
    await statusOf(await hub.front(SITE), 'shop.orv:443')
    await statusOf(await hub.front('https://default.example'), 'shop.orv:443')
    expect(opened.map(({ tunnel }) => tunnel)).toEqual(['nym', undefined])
    expect(opened.map(({ tunnel }) => tunnel)).toEqual([hub.askRouteOf(SITE)?.route, hub.askRouteOf('https://default.example')?.route])
  })
})
