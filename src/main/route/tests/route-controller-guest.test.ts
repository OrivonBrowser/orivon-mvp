// The session of the pages a website shows inside its own, put under the identity the website's traffic takes: it leaves by that identity's front
// and is said to, follows that front when it moves and no longer the one it left, and reaches nothing when it cannot be put there.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRouteController, UNREACHABLE_PROXY } from '../route-controller.js'
import type { RouteContents, RouteController, RouteSession } from '../route-controller.js'
import { createRouteHub, DIRECT_PROFILE_ORIGIN, PROXY_PROFILE_ORIGIN, profileOrigin, SHARED_ORIGIN } from '../route-hub.js'
import type { RouteHub } from '../route-hub.js'
import { RouteStore } from '../route-store.js'

const KEY = 't-0123456789abcdef'
const TUNNEL = profileOrigin(KEY)
const hubs: RouteHub[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const hub of hubs.splice(0)) await hub.dispose()
})

function setup (whole = false) {
  let everywhere = whole
  const hub = createRouteHub({ store: new RouteStore(null), isApp: () => false, defaultKind: () => 'socks5', everywhere: () => everywhere, targetOf: () => ({ host: '127.0.0.1', port: 9050 }), providerFor: () => ({ connect: async () => { throw new Error('unused') } }) })
  hubs.push(hub)
  const proxies: string[] = []
  const session: RouteSession = {
    setProxy: async (config) => { proxies.push(config.mode === 'fixed_servers' ? String(config.proxyRules) : String(config.mode)) },
    closeAllConnections: vi.fn(async () => {})
  }
  const policy: string[] = []
  const page: RouteContents = { session, isDestroyed: () => false, getType: () => 'webview', getURL: () => 'https://shown.example/', reload: () => {}, setWebRTCIPHandlingPolicy: (value) => { policy.push(value) } }
  const controller: RouteController = createRouteController({
    hub, isApp: () => false, broker: () => undefined, sessionFor: () => session, embedPartition: (origin) => `embed:${origin}`, allContents: () => [page], onContentsCreated: () => {}, onLogin: () => {}
  })
  controller.adopt(session)
  const frontOf = async (identity: string): Promise<string> => `http://127.0.0.1:${String((await hub.front(identity)).port)}`
  return { hub, controller, session, proxies, policy, frontOf, flip: (next: boolean) => { const before = everywhere; everywhere = next; hub.everywhereChanged(before) } }
}

describe('the session of the pages a website shows', () => {
  it('leaves by the front of the tunnel it is put under, is said to, and its pages keep UDP off the network', async () => {
    const t = setup()
    await t.controller.prepareGuest(TUNNEL, t.session)
    expect(t.proxies).toEqual([await t.frontOf(TUNNEL)])
    expect(t.controller.tunnelOf(t.session)).toBe(KEY)
    expect(t.controller.askRouteOf(t.session)).toEqual({ route: KEY })
    expect(t.policy).toEqual(['disable_non_proxied_udp'])
    expect(t.session.closeAllConnections).toHaveBeenCalled()
  })

  it('goes from one tunnel to another, and the one it left moves it no more', async () => {
    const t = setup()
    await t.controller.prepareGuest(PROXY_PROFILE_ORIGIN, t.session)
    await t.controller.prepareGuest(TUNNEL, t.session)
    t.hub.addressChanged()
    await t.controller.settled()
    expect(t.proxies).toEqual([await t.frontOf(PROXY_PROFILE_ORIGIN), await t.frontOf(TUNNEL)])
    expect(t.controller.tunnelOf(t.session)).toBe(KEY)
  })

  it('goes back to the system\'s proxy when the website is direct, and to the shared identity it was made under when the website follows the browser', async () => {
    const t = setup(true)
    await t.controller.settled()
    await t.controller.prepareGuest(TUNNEL, t.session)
    await t.controller.prepareGuest(DIRECT_PROFILE_ORIGIN, t.session)
    expect(t.proxies.at(-1)).toBe('system')
    expect(t.controller.tunnelOf(t.session)).toBeUndefined()
    expect(t.policy.at(-1)).toBe('default')

    await t.controller.prepareGuest(SHARED_ORIGIN, t.session)
    expect(t.proxies.at(-1)).toBe(await t.frontOf(SHARED_ORIGIN))
    t.flip(false)
    await t.controller.settled()
    expect(t.proxies.at(-1), 'it follows the browser\'s setting again').toBe('system')
  })

  it('reaches nothing under no identity, and when the front it was to leave by cannot be had, whatever it was on', async () => {
    const t = setup()
    await t.controller.prepareGuest(undefined, t.session)
    expect(t.proxies).toEqual([UNREACHABLE_PROXY])
    expect(t.controller.tunnelOf(t.session)).toBe('held')

    await t.controller.prepareGuest(PROXY_PROFILE_ORIGIN, t.session)
    vi.spyOn(t.hub, 'front').mockRejectedValueOnce(new Error('no front'))
    await expect(t.controller.prepareGuest(TUNNEL, t.session)).rejects.toThrow('no front')
    expect(t.proxies.at(-1)).toBe(UNREACHABLE_PROXY)
    expect(t.controller.tunnelOf(t.session)).toBe('held')
  })
})
