// The person's own SOCKS5 address switched off in the registry: whatever chose it (a tab, a website's "Always use", the whole browser, a node) is refused. Nothing is sent
// directly and nothing by another tunnel, and switched on again it carries as before.

import { afterEach, describe, expect, it } from 'vitest'
import { startSocks5Fixture } from '../../../broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../../broker/route/tests/socks5-fixture.test-helpers.js'
import { createRouteService } from '../route-service.js'
import type { ProxySettings, RouteService } from '../route-service.js'
import type { TunnelKind } from '../route-state.js'
import { RouteStore } from '../route-store.js'
import { setTabTunnelSource } from '../tab-tunnel.js'
import { tunnelKeyOf } from '../tunnel-keys.js'
import type { ThirdPartyTunnels } from '../third-party-tunnels.js'

const SITE = 'https://kept.example'
const OTHER_TUNNEL = 'integration:https://other.example#tunnel'
const SECRET = new Uint8Array(32).fill(7)

const closers: Array<() => Promise<void>> = []
afterEach(async () => {
  setTabTunnelSource(undefined)
  for (const close of closers.splice(0).reverse()) await close()
})

/** A browser with a live SOCKS5 proxy and another installed tunnel that is on, so that a fall back to either is seen. */
async function browser (options: { kind?: TunnelKind, everywhere?: boolean, store?: RouteStore, off?: boolean, installed?: string[] } = {}) {
  const fixture: Socks5Fixture = await startSocks5Fixture({ names: { 'far.example:443': { host: '127.0.0.1', port: 9 } }, refuseUnmapped: true })
  closers.push(async () => { await fixture.close() })
  let off = options.off ?? false
  const listeners = new Set<() => void>()
  const askedOther: string[] = []
  const installed = [...options.installed ?? [OTHER_TUNNEL]]
  const source: ThirdPartyTunnels = {
    on: () => installed.map((principal) => ({ principal, name: principal, key: tunnelKeyOf(principal) })),
    endpoint: async (principal) => { askedOther.push(principal); return { port: fixture.port, secret: 'run-secret' } },
    ownOff: () => off,
    onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }
  }
  const store = options.store ?? new RouteStore(null)
  const settings = { get: ((key: string) => key === 'network.route.kind' ? options.kind ?? 'socks5' : key === 'network.route.proxy' ? `127.0.0.1:${String(fixture.port)}` : options.everywhere === true) as ProxySettings['get'], onChange: () => () => {} }
  const routes: RouteService = createRouteService({
    store, savedProxy: settings.get('network.route.proxy'), savedKind: options.kind ?? 'socks5', savedEverywhere: options.everywhere ?? false, isolationSecret: SECRET,
    electron: { isApp: () => false, broker: () => undefined, sessionFor: () => ({ setProxy: async () => {}, closeAllConnections: async () => {} }), embedPartition: (origin) => `embed:${origin}`, allContents: () => [], onContentsCreated: () => {}, onLogin: () => {} }
  })
  closers.push(async () => { await routes.hub.dispose() })
  routes.followThirdPartyTunnels(source)
  /** Opens one connection as `origin`: 'direct' for no route, 'carried' when the proxy was asked, else refused. */
  const connect = async (origin = SITE): Promise<'direct' | 'carried' | 'refused'> => {
    const route = routes.hub.routeFor(origin)
    if (route === undefined) return 'direct'
    const before = fixture.requests.length
    await route.provider.connect('far.example', 443, new AbortController().signal).then((socket) => { socket.destroy() }, () => {})
    return fixture.requests.length > before ? 'carried' : 'refused'
  }
  return { routes, store, askedOther, connect, set: (next: boolean) => { off = next; for (const listener of [...listeners]) listener() }, install: (principal: string) => { installed.unshift(principal); for (const listener of [...listeners]) listener() } }
}

describe('the person\'s SOCKS5 address switched off', () => {
  it('refuses a tab that chose it, never direct and never by another tunnel, and carries again once on', async () => {
    const run = await browser()
    setTabTunnelSource({ choiceOfContents: () => undefined, kindShowing: () => undefined, choiceShowing: () => undefined, choicesShowing: (origin) => origin === SITE ? ['socks5'] : undefined })
    expect(await run.connect()).toBe('carried')
    run.set(true)
    expect(run.routes.targetOf('socks5')).toBeUndefined()
    expect(await run.connect()).toBe('refused')
    expect(run.askedOther).toEqual([])
    run.set(false)
    expect(await run.connect()).toBe('carried')
  })

  it('refuses a website with "Always use" on it', async () => {
    const run = await browser()
    run.store.setEntry(SITE, 'socks5')
    expect(await run.connect()).toBe('carried')
    run.set(true)
    expect(await run.connect()).toBe('refused')
    expect(run.askedOther).toEqual([])
  })

  it('refuses the whole browser on it, its own requests and its nodes', async () => {
    const run = await browser({ everywhere: true })
    expect(await run.connect('https://no-choice.example')).toBe('carried')
    run.set(true)
    expect(await run.connect('https://no-choice.example')).toBe('refused')
    expect(run.routes.proxy()).toBeUndefined()
    await expect(run.routes.nodeEndpoint('ipfs')).rejects.toThrow()
    expect(run.askedOther).toEqual([])
  })

  it('tells what carries it that the route moved, so open connections end', async () => {
    const run = await browser({ everywhere: true })
    const moved: string[] = []
    run.routes.hub.onChange((origin) => { moved.push(origin) })
    run.set(true)
    expect(moved.length).toBeGreaterThan(0)
  })

  it('refuses at the start too, and names what is unavailable', async () => {
    const run = await browser({ everywhere: true, off: true })
    expect(await run.connect('https://no-choice.example')).toBe('refused')
    expect(run.routes.unavailableTunnel('socks5')).toBe('your proxy')
  })

  it('does not hand an unreadable list to the build\'s tunnel', async () => {
    const store = new RouteStore(null)
    store.unreadable = () => true
    const run = await browser({ store, off: true })
    expect(run.routes.hub.kindOf(SITE)).toBe('socks5')
    expect(await run.connect()).toBe('refused')
    expect(run.askedOther).toEqual([])
  })
})

describe('a tunnel installed above the one the whole browser goes through', () => {
  it('leaves the whole browser where it was', async () => {
    const run = await browser({ everywhere: true, kind: tunnelKeyOf(OTHER_TUNNEL) })
    expect(await run.connect('https://no-choice.example')).toBe('carried')
    run.install('integration:https://newer.example#tunnel')
    expect(await run.connect('https://no-choice.example')).toBe('carried')
    expect(new Set(run.askedOther)).toEqual(new Set([OTHER_TUNNEL]))
  })
})
