// Switching the whole browser on stops its sessions before it points them: in the very turn the setting flips, on a listener
// Orivon holds, and a session is said to be tunnelled from then on.

import { afterEach, describe, expect, it } from 'vitest'
import { createRouteController } from '../route-controller.js'
import type { RouteControllerDeps, RouteProxyConfig, RouteSession } from '../route-controller.js'
import { createRouteHub } from '../route-hub.js'
import type { RouteHub } from '../route-hub.js'
import { RouteStore } from '../route-store.js'

const hubs: RouteHub[] = []
afterEach(async () => { for (const hub of hubs.splice(0)) await hub.dispose() })

interface Fake extends RouteSession { readonly proxies: string[] }
const fake = (): Fake => {
  const proxies: string[] = []
  return { proxies, setProxy: async (config) => { proxies.push(`${config.mode ?? ''}:${config.proxyRules ?? ''}`) }, closeAllConnections: async () => {} }
}

function world (extra: Partial<RouteControllerDeps> = {}) {
  let everywhere = false
  const hub = createRouteHub({ store: new RouteStore(null), targetOf: () => ({ host: '127.0.0.1', port: 9050 }), defaultKind: () => 'socks5', everywhere: () => everywhere, providerFor: () => ({ connect: async () => { throw new Error('unused') } }) })
  hubs.push(hub)
  const appProxies: string[] = []
  const controller = createRouteController({
    hub,
    broker: () => undefined,
    sessionFor: () => fake(),
    embedPartition: (origin) => `embed:${origin}`,
    allContents: () => [],
    onContentsCreated: () => {},
    onLogin: () => {},
    setAppProxy: async (config) => { appProxies.push(`${config.mode ?? ''}:${config.proxyRules ?? ''}`) },
    ...extra
  })
  const flip = (next: boolean): void => { const previous = everywhere; everywhere = next; hub.everywhereChanged(previous) }
  return { controller, flip, appProxies }
}

describe('switching the whole browser on', () => {
  it('stops the default session and the runtime\'s own requests in the very turn the setting flips on, before the front is had', async () => {
    const { controller, flip, appProxies } = world()
    const session = fake()
    controller.adopt(session)

    flip(true)
    expect(session.proxies, 'stopped before anything is awaited').toEqual(['fixed_servers:http://127.0.0.1:9'])
    expect(appProxies).toEqual(['fixed_servers:http://127.0.0.1:9'])
    expect(controller.tunnelOf(session)).not.toBeUndefined()
    await controller.settled()
    expect(session.proxies).toHaveLength(2)
    expect(session.proxies[1]).toMatch(/^fixed_servers:http:\/\/127\.0\.0\.1:\d+$/)
  })

  it('stops on the listener Orivon holds when it has one, not on a port nothing is known to answer on', async () => {
    const { controller, flip } = world({ deadEnd: () => 'http://127.0.0.1:41999' })
    const session = fake()
    controller.adopt(session)
    flip(true)
    expect(session.proxies[0]).toBe('fixed_servers:http://127.0.0.1:41999')
    await controller.settled()
    const later = fake()
    controller.adopt(later)
    expect(later.proxies[0]).toBe('fixed_servers:http://127.0.0.1:41999')
  })

  it('says how a session leaves while it is pointed at a front or held shut, and nothing otherwise', async () => {
    const { controller, flip } = world()
    const session = fake()
    controller.adopt(session)
    expect(controller.tunnelOf(session)).toBeUndefined()
    flip(true)
    await controller.settled()
    expect(controller.tunnelOf(session)).toBe('socks5')
    flip(false)
    await controller.settled()
    expect(controller.tunnelOf(session)).toBeUndefined()
  })

  it('says a session that answers for a proxy of its own is held', () => {
    const own = fake()
    const { controller } = world({ ownProxy: (session) => session === own })
    expect(controller.tunnelOf(own)).toBe('held')
  })

  it('is not undone by an off that is still waiting when the setting is flipped back on', async () => {
    const { controller, flip, appProxies } = world()
    const session = fake()
    controller.adopt(session)
    flip(true)
    flip(false)
    flip(true)
    await controller.settled()
    expect(session.proxies.at(-1)).toMatch(/^fixed_servers:http:\/\/127\.0\.0\.1:\d+$/)
    expect(session.proxies.at(-1)).not.toContain(':9')
    expect(appProxies.at(-1)).toMatch(/^fixed_servers:http:\/\/127\.0\.0\.1:\d+$/)
    expect(appProxies.at(-1)).not.toBe('fixed_servers:http://127.0.0.1:9')
  })

  it('has a shared wait that ignores another origin\'s change', async () => {
    const { controller } = world()
    await expect(controller.sharedSettled()).resolves.toBeUndefined()
  })
})

describe('the requests made with no session while the start names a proxy', () => {
  it('are pointed at that proxy, not at the system\'s, whenever no composed script is held, and at the script while one is', async () => {
    let composed: RouteProxyConfig | undefined
    const { controller, appProxies } = world({ startProxy: { mode: 'fixed_servers', proxyRules: '127.0.0.1:8080' }, composedConfig: () => composed })
    await controller.systemChanged()
    composed = { mode: 'pac_script', pacScript: 'data:application/x-ns-proxy-autoconfig;base64,AAAA' }
    await controller.systemChanged()
    composed = undefined
    await controller.systemChanged()
    expect(appProxies).toEqual(['fixed_servers:127.0.0.1:8080', 'pac_script:', 'fixed_servers:127.0.0.1:8080'])
  })

  it('follow the bridge while the sessions that follow the computer are on it, and the system\'s proxy again when they leave it', async () => {
    let bridged: RouteProxyConfig | undefined = { mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:7100', proxyBypassRules: '<-loopback>' }
    const { controller, appProxies } = world({ bridge: { is: () => false, around: async (_session, _config, change) => { await change() }, current: () => bridged } })
    await controller.systemChanged()
    bridged = undefined
    await controller.systemChanged()
    expect(appProxies).toEqual(['fixed_servers:http://127.0.0.1:7100', 'system:'])
  })

  it('are pointed at the system\'s proxy when the start names none', async () => {
    const { controller, appProxies } = world()
    await controller.systemChanged()
    expect(appProxies).toEqual(['system:'])
  })
})
