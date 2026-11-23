import { describe, expect, it, vi } from 'vitest'
import type { Socks5Probe } from '../../../broker/route/socks5-probe.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { activeTunnelFailing, routeDomain, testTunnel } from '../route-domain.js'
import type { RouteSwitch } from '../route-switch.js'
import type { RouteDomainDeps } from '../route-domain.js'

const CALLER = {} as never

const ROWS = [{ origin: 'https://news.example', kind: 'site', entry: 'nym', state: 'idle', profile: 'nym', apart: true, apartIn: ['nym'] }] as const

const NYM_OFF: RouteDomainDeps['nym'] = { state: () => ({ state: 'off' }), test: async () => ({ ok: true, ms: 1234 }) }

function domain (proxy: string, probe: (target: { host: string, port: number }) => Promise<Socks5Probe>, routeSwitch: Partial<RouteSwitch> = {}, kind: 'nym' | 'socks5' | 'integration' = 'socks5', nym: RouteDomainDeps['nym'] = NYM_OFF) {
  return routeDomain({ proxy: () => proxy, kind: () => kind, probe, nym, routeSwitch: { rows: () => [...ROWS], removeSiteStorage: async () => true, ...routeSwitch } })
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

  it('tests no tunnel integration from the page: it answers when a site uses it, and a test of the default says nothing while that is the default', async () => {
    const probe = vi.fn(async () => ({ ok: true, authentication: 'none' }) as const)
    expect(await domain('127.0.0.1:9050', probe, {}, 'integration').handle({ type: 'test' }, CALLER)).toBeUndefined()
    expect(await domain('127.0.0.1:9050', probe, {}, 'integration').handle({ type: 'test', kind: 'nym' }, CALLER)).toEqual({ nym: true, ok: true, ms: 1234 })
    expect(probe).not.toHaveBeenCalled()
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
    const held = routeDomain({ proxy: () => '127.0.0.1:9050', kind: () => 'nym', probe, nym: NYM_OFF, routeSwitch: { rows: () => [], removeSiteStorage: async () => true }, heldToNym: () => true })
    expect(await held.handle({ type: 'test', kind: 'socks5' }, CALLER)).toEqual({ ok: false, reason: 'no-proxy' })
    expect(probe).not.toHaveBeenCalled()
    expect(await held.handle({ type: 'test', kind: 'nym' }, CALLER)).toEqual({ nym: true, ok: true, ms: 1234 })
  })

  it('passes on why Nym could not be tested', async () => {
    const nym: RouteDomainDeps['nym'] = { ...NYM_OFF, test: async () => ({ ok: false, reason: 'unavailable', detail: 'the Nym tunnel is not in this build' }) }
    expect(await domain('', async () => ({ ok: true, authentication: 'none' }), {}, 'nym', nym).handle({ type: 'test' }, CALLER)).toEqual({ nym: true, ok: false, reason: 'unavailable', detail: 'the Nym tunnel is not in this build' })
  })

  it('says what Nym is doing', async () => {
    const nym: RouteDomainDeps['nym'] = { ...NYM_OFF, state: () => ({ state: 'connecting' }) }
    expect(await domain('', async () => ({ ok: true, authentication: 'none' }), {}, 'nym', nym).handle({ type: 'status' }, CALLER)).toEqual({ nym: { state: 'connecting' }, unreadable: false })
  })

  it('says when the settings file could not be read and the whole browser was put on the tunnel for that', async () => {
    const held = routeDomain({ proxy: () => '', kind: () => 'nym', probe: async () => ({ ok: true, authentication: 'none' }), nym: NYM_OFF, routeSwitch: { rows: () => [], removeSiteStorage: async () => true }, settingsUnreadable: () => true })
    expect(await held.handle({ type: 'status' }, CALLER)).toEqual({ nym: { state: 'off' }, unreadable: true })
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

describe('why the active tunnel integration is failing', () => {
  const TUNNEL = { type: 'tunnel', principal: 'integration:https://tunnel.example#relay' } as unknown as IntegrationEntry
  const OTHER = { type: 'tunnel', principal: 'integration:https://other.example#relay' } as unknown as IntegrationEntry
  const NODE = { type: 'network-node', principal: 'integration:https://tunnel.example#relay' } as unknown as IntegrationEntry
  const FAILING = { status: 'failing', reason: 'the tunnel\'s code failed', since: 1, strikes: 3 } as const
  const active = { principal: TUNNEL.principal as string }

  it('is the reason the row of the active tunnel gives, and nothing while the row works or waits', () => {
    expect(activeTunnelFailing(() => [OTHER, TUNNEL], () => FAILING, active)).toBe('the tunnel\'s code failed')
    expect(activeTunnelFailing(() => [TUNNEL], () => ({ status: 'working' }), active)).toBeUndefined()
    expect(activeTunnelFailing(() => [TUNNEL], () => ({ status: 'needs-setup', reason: 'x' }), active)).toBeUndefined()
  })

  it('reads the row of the tunnel that is active, not another tunnel\'s, and not another type\'s of the same principal', () => {
    const asked: string[] = []
    const healthOf = (entry: IntegrationEntry) => { asked.push(entry.type); return FAILING }
    expect(activeTunnelFailing(() => [OTHER, NODE], healthOf, active)).toBeUndefined()
    expect(asked).toEqual([])
    expect(activeTunnelFailing(() => [OTHER, NODE, TUNNEL], healthOf, active)).toBe('the tunnel\'s code failed')
    expect(asked).toEqual(['tunnel'])
  })

  it('is undefined with no active tunnel and with no health to ask', () => {
    expect(activeTunnelFailing(() => [TUNNEL], () => FAILING, undefined)).toBeUndefined()
    expect(activeTunnelFailing(() => [TUNNEL], undefined, active)).toBeUndefined()
  })

  it('goes into the status the page is sent, beside the tunnel and only while there is one', async () => {
    const make = (thirdParty: { name: string, origin: string } | undefined, failing: string | undefined) => routeDomain({
      proxy: () => '', kind: () => 'integration', probe: async () => ({ ok: true, authentication: 'none' }), nym: NYM_OFF,
      routeSwitch: { rows: () => [], removeSiteStorage: async () => true }, thirdParty: () => thirdParty, thirdPartyFailing: () => failing
    })
    const tunnel = { name: 'Relay', origin: 'https://tunnel.example' }
    expect(await make(tunnel, 'the tunnel\'s code failed').handle({ type: 'status' }, CALLER)).toMatchObject({ thirdParty: tunnel, thirdPartyFailing: 'the tunnel\'s code failed' })
    expect(await make(tunnel, undefined).handle({ type: 'status' }, CALLER)).not.toHaveProperty('thirdPartyFailing')
    expect(await make(undefined, 'the tunnel\'s code failed').handle({ type: 'status' }, CALLER)).not.toHaveProperty('thirdPartyFailing')
  })
})
