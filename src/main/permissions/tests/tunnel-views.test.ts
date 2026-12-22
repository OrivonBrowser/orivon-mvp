import { describe, expect, it } from 'vitest'
import { NYM_SWITCHED_OFF } from '../../route/nym-subsystem.js'
import { GONE_NAME, isOffered, tunnelViews } from '../tunnel-views.js'
import { buildView } from '../site-info-tunnel.js'
import type { TunnelViewSources } from '../tunnel-views.js'
import { RELAY_ENTRY, RELAY_KEY, RELAY_PRINCIPAL, TOR_ENTRY, TOR_KEY, tunnelEntry, TOR_PRINCIPAL } from './tunnel-fixtures.test-helpers.js'

// One view for each tunnel a page may draw, and one for each tunnel something chose that is not offered.

const routes = (over: { nym?: unknown, proxy?: boolean } = {}): TunnelViewSources['routes'] => ({
  nym: { state: () => over.nym ?? { state: 'idle' } },
  targetOf: () => over.proxy === false ? undefined : { host: '127.0.0.1', port: 9050 }
}) as unknown as TunnelViewSources['routes']

/** The sources of a window with these routes: the build's own tunnel is read from them. */
const of = (over?: Parameters<typeof routes>[0]): Pick<TunnelViewSources, 'routes' | 'build'> => {
  const read = routes(over)
  return { routes: read, build: () => buildView(read as unknown as Parameters<typeof buildView>[0]) }
}

describe('tunnelViews', () => {
  it('lists the build\'s own, the person\'s address and every installed tunnel that is on, each with its name and site', () => {
    const views = tunnelViews({ ...of(), entries: () => [TOR_ENTRY, RELAY_ENTRY] })
    expect(views.map((view) => view.key)).toEqual(['nym', 'socks5', TOR_KEY, RELAY_KEY])
    expect(views[2]).toMatchObject({ name: 'Tor', from: 'https://tor.example', state: 'idle' })
    expect(views[3]).toMatchObject({ name: 'Relay', from: 'https://relay.example', state: 'idle' })
  })

  it('says the person\'s address is not set, what the build\'s own is doing, and that a failing tunnel is failing', () => {
    const views = tunnelViews({ ...of({ proxy: false, nym: { state: 'unavailable', cause: 'other', reason: NYM_SWITCHED_OFF } }), entries: () => [TOR_ENTRY], conditionOf: () => ({ status: 'failing', reason: 'no answer', since: 0, strikes: 3 }) })
    expect(views.map((view) => view.state)).toEqual(['off', 'no-address', 'failing'])
    expect(views[2]?.reason).toBe('no answer')
    expect(tunnelViews({ ...of({ nym: { state: 'connecting' } }) })[0]?.state).toBe('connecting')
  })

  it('adds a chosen tunnel that is switched off as off, and one that is gone as missing, once each, in words that name it', () => {
    const off = tunnelEntry(TOR_PRINCIPAL, 'Tor', 'off')
    const views = tunnelViews({ ...of(), entries: () => [off] }, [TOR_KEY, TOR_KEY, 'direct', null, undefined, 'socks5'])
    expect(views.map((view) => view.key)).toEqual(['nym', 'socks5', TOR_KEY])
    expect(views[2]).toMatchObject({ name: 'Tor', state: 'off' })
    expect(views[2]?.reason).toContain('Tor')
    const never = tunnelViews({ ...of() }, ['t-0123456789abcdef'])
    expect(never[2]).toMatchObject({ name: GONE_NAME, state: 'missing' })
  })

  it('still names a tunnel that was removed after it was seen', () => {
    tunnelViews({ ...of(), entries: () => [RELAY_ENTRY] })
    expect(tunnelViews({ ...of() }, [RELAY_KEY])[2]).toMatchObject({ name: 'Relay', state: 'missing' })
  })

  it('offers no installed tunnel to a window held to the build\'s own', () => {
    expect(tunnelViews({ ...of(), entries: () => [TOR_ENTRY], held: 'nym' }).map((view) => view.key)).toEqual(['nym', 'socks5'])
  })

  it('counts a tunnel as offered unless it is off, missing or not listed', () => {
    const views = tunnelViews({ ...of({ proxy: false }), entries: () => [TOR_ENTRY] }, ['t-0123456789abcdef'])
    expect(['nym', 'socks5', TOR_KEY].map((key) => isOffered(views, key))).toEqual([true, true, true])
    expect(isOffered(views, 't-0123456789abcdef')).toBe(false)
    expect(isOffered(views, RELAY_PRINCIPAL)).toBe(false)
  })
})
