// A session that works for a page in a tunnel's profile, over the real hub and controller: pointed at that profile's front for
// good, its web contents given the policy as each is made, and left alone by whatever moves the sessions that follow the system.

import { afterEach, describe, expect, it } from 'vitest'
import { joinProfile } from '../profile-guests.js'
import { createRouteController } from '../route-controller.js'
import type { RouteContents, RouteProxyConfig, RouteSession } from '../route-controller.js'
import { createRouteHub, PROXY_PROFILE_ORIGIN, profileOrigin } from '../route-hub.js'
import type { RouteHub } from '../route-hub.js'
import { RouteStore } from '../route-store.js'

const INSTALLED = 't-0123456789abcdef'
const hubs: RouteHub[] = []
afterEach(async () => { for (const hub of hubs.splice(0)) await hub.dispose() })

type FakeSession = RouteSession & { readonly set: RouteProxyConfig[] }
const fakeSession = (): FakeSession => {
  const set: RouteProxyConfig[] = []
  return { set, setProxy: async (config) => { set.push(config) }, closeAllConnections: async () => {} }
}

function setup () {
  let everywhere = false
  let system: RouteProxyConfig = { mode: 'system' }
  const hub = createRouteHub({
    store: new RouteStore(null), targetOf: () => ({ host: '127.0.0.1', port: 9050 }), defaultKind: () => INSTALLED, isApp: () => false, everywhere: () => everywhere,
    providerFor: () => ({ connect: async () => { throw new Error('unused') } })
  })
  hubs.push(hub)
  let created: ((contents: RouteContents) => void) | undefined
  const defaultSession = fakeSession()
  const controller = createRouteController({
    hub, broker: () => undefined, sessionFor: () => fakeSession(), embedPartition: (origin) => origin, allContents: () => [], isApp: () => false,
    onContentsCreated: (listener) => { created = listener }, onLogin: () => {}, defaultSession: () => defaultSession, systemConfig: () => system
  })
  const policyOfNewPage = (session: RouteSession): string[] => {
    const policies: string[] = []
    created?.({ session, isDestroyed: () => false, getType: () => 'webview', getURL: () => '', reload: () => {}, setWebRTCIPHandlingPolicy: (policy) => { policies.push(policy) } })
    return policies
  }
  return {
    hub, controller, policyOfNewPage, defaultSession,
    systemChanged: async (next: RouteProxyConfig) => { system = next; await controller.systemChanged() },
    everywhereTo: async (next: boolean) => { const before = everywhere; everywhere = next; hub.everywhereChanged(before); await controller.settled() }
  }
}

describe('joinProfile', () => {
  it('points the session at the front of its tunnel\'s profile, which decides every host: nothing but this computer goes around it', async () => {
    const { hub, controller } = setup()
    const session = fakeSession()
    controller.adopt(session)
    await joinProfile(controller, 'socks5', session)
    const { port } = await hub.front(PROXY_PROFILE_ORIGIN)
    expect(session.set).toHaveLength(1)
    expect(session.set[0]).toMatchObject({ mode: 'fixed_servers', proxyRules: `http://127.0.0.1:${String(port)}` })
    expect(session.set[0]?.proxyBypassRules).not.toContain('eth')
  })

  it('gives every web contents made in it the policy that keeps UDP off this computer, the second and later ones too, from before the pointing ends', async () => {
    const { controller, policyOfNewPage } = setup()
    const session = fakeSession()
    const joined = joinProfile(controller, INSTALLED, session)
    const first = policyOfNewPage(session)
    await joined
    expect([first, policyOfNewPage(session), policyOfNewPage(session)]).toEqual([['disable_non_proxied_udp'], ['disable_non_proxied_udp'], ['disable_non_proxied_udp']])

    const own = fakeSession()
    await joinProfile(controller, INSTALLED, own, false)
    expect(policyOfNewPage(own), 'one that confines its own pages is left to').toEqual([])
  })

  it('is never moved: not when the system\'s proxy changes, nor when the whole browser goes on a tunnel and off it', async () => {
    const { controller, systemChanged, everywhereTo, defaultSession } = setup()
    const session = fakeSession()
    controller.adopt(session)
    controller.adopt(defaultSession)
    await joinProfile(controller, 'socks5', session)
    await systemChanged({ mode: 'fixed_servers', proxyRules: 'http://proxy.example:3128' })
    await everywhereTo(true)
    await everywhereTo(false)
    await systemChanged({ mode: 'system' })
    expect(defaultSession.set.length, 'the sessions that follow the system were moved').toBeGreaterThan(1)
    expect(session.set).toHaveLength(1)
    expect(controller.tunnelOf(session)).toBe('socks5')
  })

  it('fails when the session cannot be pointed, which then reaches nothing until it can be', async () => {
    const { hub, controller } = setup()
    let failures = 1
    const session = fakeSession()
    const refusing: FakeSession = { ...session, setProxy: async (config) => { if (failures-- > 0) throw new Error('the session is gone'); await session.setProxy(config) } }
    await expect(joinProfile(controller, INSTALLED, refusing)).rejects.toThrow('the session is gone')
    expect(session.set).toHaveLength(1)
    expect(session.set[0]?.proxyRules).not.toContain(String((await hub.front(profileOrigin(INSTALLED))).port))
    expect(controller.tunnelOf(refusing)).toBe('held')

    await joinProfile(controller, INSTALLED, refusing)
    expect(session.set.at(-1)?.proxyRules).toBe(`http://127.0.0.1:${String((await hub.front(profileOrigin(INSTALLED))).port)}`)
    expect(controller.tunnelOf(refusing)).toBe(INSTALLED)
  })
})
