import type { IncomingMessage } from 'node:http'
import { describe, expect, it } from 'vitest'
import { DIRECT_ROUTE } from '../../../route-pace.js'
import type { RoutePace } from '../../../route-pace.js'
import { paceOf, routeOf } from '../route-of.js'

const request = (headers: Record<string, string>): IncomingMessage => ({ headers } as unknown as IncomingMessage)

describe('the route a request travels', () => {
  it('is the tunnel the shell marked it with, and the direct route otherwise', () => {
    expect(routeOf(request({ 'x-orivon-route': 'nym' }))).toBe('nym')
    expect(routeOf(request({ 'x-orivon-route': 'socks5' }))).toBe('socks5')
    expect(routeOf(request({ 'x-orivon-route': 'integration' }))).toBe('integration')
    expect(routeOf(request({}))).toBe('direct')
    expect(routeOf(request({ 'x-orivon-route': '' }))).toBe('direct')
  })

  it('is refused for a mark that is not exactly a tunnel, which a page could have forged or a newer shell could have stamped, and is never read as direct', () => {
    for (const unknown of ['Nym', 'tunnel', 'direct', 'nym,socks5', 'SOCKS5', 'Integration', 'tor', 'integration ', '__proto__', 'constructor', 'toString']) expect(routeOf(request({ 'x-orivon-route': unknown })), unknown).toBeUndefined()
    expect(routeOf({ headers: { 'x-orivon-route': ['nym', 'nym'] } } as unknown as IncomingMessage)).toBeUndefined()
  })
})

describe('the pace of a route', () => {
  it('is the direct pace for the direct route, and the tunnel\'s own for each tunnel', () => {
    const nym = { id: 'nym' } as RoutePace
    const proxy = { id: 'socks5' } as RoutePace
    const third = { id: 'integration' } as RoutePace
    const routes = { direct: DIRECT_ROUTE, tunnel: (route: 'nym' | 'socks5' | 'integration') => route === 'nym' ? nym : route === 'socks5' ? proxy : third }
    expect(paceOf('direct', routes)).toBe(DIRECT_ROUTE)
    expect(paceOf('nym', routes)).toBe(nym)
    expect(paceOf('socks5', routes)).toBe(proxy)
    expect(paceOf('integration', routes)).toBe(third)
  })
})
