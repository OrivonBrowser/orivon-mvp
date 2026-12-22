import { describe, expect, it, vi } from 'vitest'
import type { Socks5Probe } from '../../../broker/route/socks5-probe.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { describeTunnels, routeDomain, testInstalled, testTunnel } from '../route-domain.js'
import type { RouteSwitch } from '../route-switch.js'
import type { RouteDomainDeps, TunnelFacts, TunnelsView } from '../route-domain.js'
import { GONE_NAME } from '../route-domain.js'
import type { Principal } from '../../../broker/policy/principal.js'
import { tunnelKeyOf } from '../tunnel-keys.js'

const CALLER = {} as never

const ROWS = [{ origin: 'https://news.example', kind: 'site', entry: 'nym', state: 'idle', profile: 'nym', apart: true, apartIn: ['nym'] }] as const

const NYM_OFF: RouteDomainDeps['nym'] = { state: () => ({ state: 'off' }), test: async () => ({ ok: true, ms: 1234 }) }

const builtIn = (id: string, name: string): IntegrationEntry => ({ id, type: 'tunnel', key: 'browser', builtIn: true, name, scope: 'profile', state: 'on', order: 0 }) as unknown as IntegrationEntry
const installed = (id: string, over: Partial<IntegrationEntry> = {}): IntegrationEntry => ({ id, principal: `integration:${id}`, origin: id.split('#')[0], type: 'tunnel', key: 'browser', builtIn: false, name: id, scope: 'profile', state: 'on', order: 1, ...over }) as unknown as IntegrationEntry
const NYM_ROW = builtIn('builtin:nym', 'Nym mixnet')
const OWN_ROW = builtIn('builtin:socks5', 'Your own SOCKS5 address')
const TOR = installed('https://tor.example#relay', { name: 'Tor' })
const TOR_KEY = tunnelKeyOf(TOR.principal as Principal)

function domain (proxy: string, probe: (target: { host: string, port: number }) => Promise<Socks5Probe>, routeSwitch: Partial<RouteSwitch> = {}, kind: string = 'socks5', nym: RouteDomainDeps['nym'] = NYM_OFF, over: Partial<RouteDomainDeps> = {}) {
  return routeDomain({ rows: () => [NYM_ROW, OWN_ROW, TOR], proxy: () => proxy, kind: () => kind, probe, nym, routeSwitch: { rows: () => [...ROWS], removeSiteStorage: async () => true, ...routeSwitch }, ...over })
}

describe('routeDomain', () => {
  it('is for the Settings page only', () => {
    expect(domain('', async () => ({ ok: true, authentication: 'none' })).pages).toEqual(['settings'])
  })

  it('tests the proxy that is set, and passes the answer on', async () => {
    const probe = vi.fn(async () => ({ ok: true, authentication: 'password' }) as const)

    const answer = await domain('127.0.0.1:9050', probe).handle({ type: 'test' }, CALLER)

    expect(probe).toHaveBeenCalledWith({ host: '127.0.0.1', port: 9050 })
    expect(answer).toEqual({ ok: true, authentication: 'password' })
  })

  it('says so, and probes nothing, when no proxy is set or the setting is not an address', async () => {
    const probe = vi.fn(async () => ({ ok: true, authentication: 'none' }) as const)
    expect(await domain('', probe).handle({ type: 'test' }, CALLER)).toEqual({ ok: false, reason: 'no-proxy' })
    expect(await domain('not an address', probe).handle({ type: 'test' }, CALLER)).toEqual({ ok: false, reason: 'no-proxy' })
    expect(probe).not.toHaveBeenCalled()
  })

  it('passes a failure on as the reason', async () => {
    expect(await domain('127.0.0.1:9050', async () => ({ ok: false, reason: 'unreachable' })).handle({ type: 'test' }, CALLER)).toEqual({ ok: false, reason: 'unreachable' })
  })

  it('answers nothing to a command it does not know', async () => {
    expect(await domain('127.0.0.1:9050', async () => ({ ok: true, authentication: 'none' })).handle({ type: 'other' }, CALLER)).toBeUndefined()
    expect(await domain('127.0.0.1:9050', async () => ({ ok: true, authentication: 'none' })).handle('test', CALLER)).toBeUndefined()
  })

  it('tests Nym, and not the saved address, when Nym is the choice', async () => {
    const probe = vi.fn(async () => ({ ok: true, authentication: 'none' }) as const)
    const answer = await domain('127.0.0.1:9050', probe, {}, 'nym').handle({ type: 'test' }, CALLER)
    expect(answer).toEqual({ nym: true, ok: true, ms: 1234 })
    expect(probe).not.toHaveBeenCalled()
  })

  it('tests an installed tunnel by its own server, starting it if need be, and asks nothing of the saved address', async () => {
    const probe = vi.fn(async () => ({ ok: true, authentication: 'none' }) as const)
    const endpoint = vi.fn(async (): Promise<never> => { throw new Error('cannot start') })
    expect(await domain('127.0.0.1:9050', probe, {}, TOR_KEY, NYM_OFF, { endpoint }).handle({ type: 'test' }, CALLER)).toEqual({ tunnel: true, ok: false })
    expect(endpoint).toHaveBeenCalledWith(TOR.principal)
    expect(probe).not.toHaveBeenCalled()
  })

  it('tests no tunnel that is off or gone, and names none', async () => {
    const endpoint = vi.fn(async (): Promise<never> => { throw new Error('asked') })
    const off = domain('', async () => ({ ok: true, authentication: 'none' }), {}, 'nym', NYM_OFF, { endpoint, rows: () => [NYM_ROW, installed(TOR.id, { state: 'off' })] })
    expect(await off.handle({ type: 'test', kind: TOR_KEY }, CALLER)).toBeUndefined()
    expect(await domain('', async () => ({ ok: true, authentication: 'none' }), {}, 't-ffffffffffffffff', NYM_OFF, { endpoint }).handle({ type: 'test' }, CALLER)).toBeUndefined()
    expect(endpoint).not.toHaveBeenCalled()
  })

  it('tests the tunnel the page names, whichever the settings choose, and still takes no address from it', async () => {
    const probe = vi.fn(async () => ({ ok: true, authentication: 'none' }) as const)
    expect(await domain('127.0.0.1:9050', probe, {}, 'nym').handle({ type: 'test', kind: 'socks5', address: '10.0.0.1:1' }, CALLER)).toEqual({ ok: true, authentication: 'none' })
    expect(probe).toHaveBeenCalledWith({ host: '127.0.0.1', port: 9050 })
    expect(await domain('127.0.0.1:9050', probe, {}, 'socks5').handle({ type: 'test', kind: 'nym' }, CALLER)).toEqual({ nym: true, ok: true, ms: 1234 })
    expect(await domain('127.0.0.1:9050', probe, {}, 'socks5').handle({ type: 'test', kind: 'tor' }, CALLER), 'a tunnel it does not know is the default one').toEqual({ ok: true, authentication: 'none' })
  })

  it('refuses to test the person\'s own proxy from a window held to Nym, and probes nothing', async () => {
    const probe = vi.fn(async () => ({ ok: true, authentication: 'none' }) as const)
    const held = routeDomain({ rows: () => [NYM_ROW, OWN_ROW], proxy: () => '127.0.0.1:9050', kind: () => 'nym', probe, nym: NYM_OFF, routeSwitch: { rows: () => [], removeSiteStorage: async () => true }, heldToTunnel: () => true })
    expect(await held.handle({ type: 'test', kind: 'socks5' }, CALLER)).toEqual({ ok: false, reason: 'no-proxy' })
    expect(probe).not.toHaveBeenCalled()
    expect(await held.handle({ type: 'test', kind: 'nym' }, CALLER)).toEqual({ nym: true, ok: true, ms: 1234 })
  })

  it('passes on why Nym could not be tested', async () => {
    const nym: RouteDomainDeps['nym'] = { ...NYM_OFF, test: async () => ({ ok: false, reason: 'unavailable', detail: 'the Nym tunnel is not in this build' }) }
    expect(await domain('', async () => ({ ok: true, authentication: 'none' }), {}, 'nym', nym).handle({ type: 'test' }, CALLER)).toEqual({ nym: true, ok: false, reason: 'unavailable', detail: 'the Nym tunnel is not in this build' })
  })

  it('says which tunnels there are', async () => {
    const answer = await domain('', async () => ({ ok: true, authentication: 'none' }), {}, 'nym').handle({ type: 'status' }, CALLER)
    expect((answer as TunnelsView).tunnels.map((tunnel) => [tunnel.name, tunnel.state, tunnel.isDefault])).toEqual([['Nym mixnet', 'idle', true], ['Your own SOCKS5 address', 'no-address', false], ['Tor', 'idle', false]])
  })

  it('says when the settings file could not be read and the whole browser was put on the tunnel for that', async () => {
    const held = domain('', async () => ({ ok: true, authentication: 'none' }), {}, 'nym', NYM_OFF, { settingsUnreadable: () => true })
    expect((await held.handle({ type: 'status' }, CALLER) as TunnelsView).unreadable).toBe(true)
  })

  it('lists the sites and apps with a setting or storage of their own', async () => {
    expect(await domain('', async () => ({ ok: true, authentication: 'none' })).handle({ type: 'list' }, CALLER)).toEqual({ rows: ROWS })
  })

  it('removes the separate storage of the origin it is asked about, and says whether that was done', async () => {
    const removeSiteStorage = vi.fn(async () => true)
    const answer = await domain('', async () => ({ ok: true, authentication: 'none' }), { removeSiteStorage }).handle({ type: 'removeStorage', origin: 'https://news.example' }, CALLER)
    expect(removeSiteStorage).toHaveBeenCalledWith('https://news.example')
    expect(answer).toEqual({ ok: true })
    expect(await domain('', async () => ({ ok: true, authentication: 'none' }), { removeSiteStorage: async () => false }).handle({ type: 'removeStorage', origin: 'https://news.example' }, CALLER)).toEqual({ ok: false })
  })

  it('refuses an origin that is not the canonical origin of an address, without reaching the switch', async () => {
    const removeSiteStorage = vi.fn(async () => true)
    for (const origin of ['https://news.example/path', 'news.example', 7, null, undefined]) {
      expect(await domain('', async () => ({ ok: true, authentication: 'none' }), { removeSiteStorage }).handle({ type: 'removeStorage', origin }, CALLER), String(origin)).toEqual({ ok: false })
    }
    expect(removeSiteStorage).not.toHaveBeenCalled()
  })

  it('reports a storage it could not remove instead of throwing into the page', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const answer = await domain('', async () => ({ ok: true, authentication: 'none' }), { removeSiteStorage: async () => { throw new Error('disk') } }).handle({ type: 'removeStorage', origin: 'https://news.example' }, CALLER)
    expect(answer).toEqual({ ok: false })
  })
})

describe('testTunnel', () => {
  it('asks the saved address of the proxy and Nym of Nym, for the menu as for Settings', async () => {
    const probe = vi.fn(async () => ({ ok: true, authentication: 'none' }) as const)
    expect(await testTunnel('socks5', { proxy: () => '127.0.0.1:9150', probe, nym: NYM_OFF })).toEqual({ ok: true, authentication: 'none' })
    expect(probe).toHaveBeenCalledWith({ host: '127.0.0.1', port: 9150 })
    expect(await testTunnel('nym', { proxy: () => '', probe, nym: NYM_OFF })).toEqual({ nym: true, ok: true, ms: 1234 })
    expect(await testTunnel('socks5', { proxy: () => '', probe, nym: NYM_OFF })).toEqual({ ok: false, reason: 'no-proxy' })
  })
})


describe('the tunnels as the pages draw them', () => {
  const facts = (over: Partial<TunnelFacts> = {}): TunnelFacts => ({ rows: () => [NYM_ROW, OWN_ROW, TOR], proxy: () => '', kind: () => 'nym', ...over })
  const tor = (over: Partial<TunnelFacts>) => describeTunnels(facts(over)).find((tunnel) => tunnel.name === 'Tor')

  it('reads each installed tunnel\'s state from the health of its own row, with its connections and strikes', () => {
    expect(tor({ healthOf: () => ({ status: 'working' }), connections: () => 2 })).toMatchObject({ key: TOR_KEY, state: 'ready', connections: 2, installed: true, from: 'https://tor.example' })
    expect(tor({ healthOf: () => ({ status: 'failing', reason: 'it failed', since: 1, strikes: 3 }) })).toMatchObject({ state: 'failing', reason: 'it failed', strikes: 3 })
    expect(tor({ healthOf: () => ({ status: 'needs-ok', reason: 'new publisher' }) })?.state).toBe('off')
    expect(tor({ healthOf: () => ({ status: 'starting' }) })?.state).toBe('connecting')
  })

  it('reads a row that is off as off, whatever its health', () => {
    expect(describeTunnels(facts({ rows: () => [installed(TOR.id, { state: 'off' })], healthOf: () => ({ status: 'working' }) })).find((tunnel) => tunnel.key === TOR_KEY)?.state).toBe('off')
  })

  it('lists a default or a site\'s tunnel that has no row as missing, under no name of the person\'s', () => {
    const tunnels = describeTunnels(facts({ kind: () => 't-ffffffffffffffff', referenced: () => ['t-ffffffffffffffff', 't-eeeeeeeeeeeeeeee'] }))
    expect(tunnels.filter((tunnel) => tunnel.state === 'missing').map((tunnel) => [tunnel.key, tunnel.name, tunnel.isDefault, tunnel.row])).toEqual([['t-ffffffffffffffff', GONE_NAME, true, undefined], ['t-eeeeeeeeeeeeeeee', GONE_NAME, false, undefined]])
    expect(tunnels[0]?.isDefault, 'the default comes first').toBe(true)
  })

  it('takes a tunnel\'s test as carried only when its server opened a connection, and closes it', async () => {
    const destroy = vi.fn()
    const connect = vi.fn(() => ({ connect: async () => ({ destroy }) }))
    expect(await testInstalled(async () => ({ port: 4, secret: 's' }), connect as never)).toEqual({ tunnel: true, ok: true })
    expect(connect).toHaveBeenCalledWith(expect.objectContaining({ host: '127.0.0.1', port: 4, credentials: { userId: 'settings-test', password: 's' } }))
    expect(destroy).toHaveBeenCalled()
    expect(await testInstalled(async () => ({ port: 4, secret: 's' }), (() => ({ connect: async () => { throw new Error('refused') } })) as never)).toEqual({ tunnel: true, ok: false })
  })
})
