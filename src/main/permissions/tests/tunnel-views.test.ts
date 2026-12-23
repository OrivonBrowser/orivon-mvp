import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { BROWSER_SCOPE } from '../../../integrations/registry-model.js'
import { SOCKS5_ID } from '../../integrations/builtins/tunnels.js'
import { GONE_NAME, isOffered, tunnelViews } from '../tunnel-views.js'
import type { TunnelViewSources } from '../tunnel-views.js'
import { RELAY_ENTRY, RELAY_KEY, RELAY_PRINCIPAL, TOR_ENTRY, TOR_KEY, tunnelEntry, TOR_PRINCIPAL } from './tunnel-fixtures.test-helpers.js'

// One view for each tunnel a page may draw, and one for each tunnel something chose that is not offered.

const of = (over: { proxy?: boolean } = {}): Pick<TunnelViewSources, 'routes'> => ({
  routes: { targetOf: () => over.proxy === false ? undefined : { host: '127.0.0.1', port: 9050 } } as unknown as TunnelViewSources['routes']
})

describe('tunnelViews', () => {
  it('lists the person\'s address and every installed tunnel that is on, each with its name and site', () => {
    const views = tunnelViews({ ...of(), entries: () => [TOR_ENTRY, RELAY_ENTRY] })
    expect(views.map((view) => view.key)).toEqual(['socks5', TOR_KEY, RELAY_KEY])
    expect(views[1]).toMatchObject({ name: 'Tor', from: 'https://tor.example', state: 'idle' })
    expect(views[2]).toMatchObject({ name: 'Relay', from: 'https://relay.example', state: 'idle' })
  })

  it('gives an installed tunnel the icon read for its row, the one switched off too, and the person\'s own address none', () => {
    const iconOf = (id: string): string | undefined => id === TOR_ENTRY.id ? 'data:image/png;base64,AA==' : undefined
    const views = tunnelViews({ ...of(), entries: () => [TOR_ENTRY, RELAY_ENTRY], iconOf })
    expect(views.map((view) => view.iconUrl)).toEqual([undefined, 'data:image/png;base64,AA==', undefined])
    expect(tunnelViews({ ...of(), entries: () => [tunnelEntry(TOR_PRINCIPAL, 'Tor', 'off')], iconOf: () => 'data:,x' }, [TOR_KEY])[1]).toMatchObject({ state: 'off', iconUrl: 'data:,x' })
  })

  it('says the person\'s address is not set and that a failing tunnel is failing', () => {
    const views = tunnelViews({ ...of({ proxy: false }), entries: () => [TOR_ENTRY], conditionOf: () => ({ status: 'failing', reason: 'no answer', since: 0, strikes: 3 }) })
    expect(views.map((view) => view.state)).toEqual(['no-address', 'failing'])
    expect(views[1]?.reason).toBe('no answer')
  })

  it('adds a chosen tunnel that is switched off as off, and one that is gone as missing, once each, in words that name it', () => {
    const off = tunnelEntry(TOR_PRINCIPAL, 'Tor', 'off')
    const views = tunnelViews({ ...of(), entries: () => [off] }, [TOR_KEY, TOR_KEY, 'direct', null, undefined, 'socks5'])
    expect(views.map((view) => view.key)).toEqual(['socks5', TOR_KEY])
    expect(views[1]).toMatchObject({ name: 'Tor', state: 'off' })
    expect(views[1]?.reason).toContain('Tor')
    const never = tunnelViews({ ...of() }, ['t-0123456789abcdef'])
    expect(never[1]).toMatchObject({ name: GONE_NAME, state: 'missing' })
  })

  it('still names a tunnel that was removed after it was seen', () => {
    tunnelViews({ ...of(), entries: () => [RELAY_ENTRY] })
    expect(tunnelViews({ ...of() }, [RELAY_KEY])[1]).toMatchObject({ name: 'Relay', state: 'missing' })
  })

  it('offers no other installed tunnel to a window held to one, and nothing in its place when that one is off', () => {
    expect(tunnelViews({ ...of(), entries: () => [TOR_ENTRY, RELAY_ENTRY], held: TOR_KEY }).map((view) => view.key)).toEqual(['socks5', TOR_KEY])
    const gone = tunnelViews({ ...of(), entries: () => [tunnelEntry(TOR_PRINCIPAL, 'Tor', 'off'), RELAY_ENTRY], held: TOR_KEY }, [TOR_KEY])
    expect(gone.map((view) => view.key)).toEqual(['socks5', TOR_KEY])
    expect(isOffered(gone, TOR_KEY)).toBe(false)
  })

  it('counts a tunnel as offered unless it is off, missing or not listed', () => {
    const views = tunnelViews({ ...of({ proxy: false }), entries: () => [TOR_ENTRY] }, ['t-0123456789abcdef'])
    expect(['socks5', TOR_KEY].map((key) => isOffered(views, key))).toEqual([true, true])
    expect(isOffered(views, 't-0123456789abcdef')).toBe(false)
    expect(isOffered(views, RELAY_PRINCIPAL)).toBe(false)
  })
})

describe('tunnelViews: the person\'s order', () => {
  const socks = (state: 'on' | 'off' = 'on'): IntegrationEntry => ({ id: SOCKS5_ID, type: 'tunnel', key: BROWSER_SCOPE, builtIn: true, name: 'Own', scope: 'browser', state, order: 0 }) as unknown as IntegrationEntry

  it('draws the rows in the registry\'s order, the person\'s address at its own place', () => {
    const views = tunnelViews({ ...of(), entries: () => [RELAY_ENTRY, socks(), TOR_ENTRY] })
    expect(views.map((view) => view.key)).toEqual([RELAY_KEY, 'socks5', TOR_KEY])
  })

  it('does not list the address switched off, and says it is off where something chose it', () => {
    const entries = (): IntegrationEntry[] => [socks('off'), TOR_ENTRY]
    expect(tunnelViews({ ...of(), entries }).map((view) => view.key)).toEqual([TOR_KEY])
    const chosen = tunnelViews({ ...of(), entries }, ['socks5'])
    expect(chosen.map((view) => view.key)).toEqual([TOR_KEY, 'socks5'])
    expect(chosen[1]).toMatchObject({ state: 'off', name: 'Your proxy' })
    expect(isOffered(chosen, 'socks5')).toBe(false)
  })

  it('carries the page of a tunnel that has one, and none for the address', () => {
    const views = tunnelViews({ ...of(), entries: () => [TOR_ENTRY, RELAY_ENTRY, socks()], pageOf: (row) => row.name === 'Tor' ? 'com.example.tor' : undefined })
    expect(views.map((view) => view.page)).toEqual(['com.example.tor', undefined, undefined])
  })
})
