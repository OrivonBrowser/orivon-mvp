import type { IncomingMessage } from 'node:http'
import { describe, expect, it } from 'vitest'
import { DIRECT_ROUTE } from '../../../route-pace.js'
import type { RoutePace } from '../../../route-pace.js'
import { ListenerRoutes, paceOf, routeOf } from '../route-of.js'
import { listenOnRoutes } from '../route-listeners.js'
import { createServer } from 'node:https'

/** A request that arrived on the connection accepted at `port` (undefined: a socket that is already gone). */
const arrivingOn = (port: number | undefined, headers: Record<string, string> = {}): IncomingMessage => ({ headers, socket: { localPort: port } } as unknown as IncomingMessage)

function bound (): ListenerRoutes {
  const listeners = new ListenerRoutes()
  listeners.bind(4000, 'direct')
  listeners.bind(4001, 'nym')
  listeners.bind(4002, 'socks5')
  listeners.bind(4003, 'integration')
  return listeners
}

describe('the route a request travels', () => {
  it('is the route of the listener its connection arrived on, which the front of that route alone dials', () => {
    const listeners = bound()
    expect(routeOf(arrivingOn(4000), listeners)).toBe('direct')
    expect(routeOf(arrivingOn(4001), listeners)).toBe('nym')
    expect(routeOf(arrivingOn(4002), listeners)).toBe('socks5')
    expect(routeOf(arrivingOn(4003), listeners)).toBe('integration')
  })

  it('is read from nothing the request says: a header naming another route, or none, changes nothing, so a request sent before its host was decided is the connection\'s all the same', () => {
    const listeners = bound()
    expect(routeOf(arrivingOn(4001, {}), listeners)).toBe('nym')
    expect(routeOf(arrivingOn(4001, { 'x-orivon-route': 'socks5' }), listeners)).toBe('nym')
    expect(routeOf(arrivingOn(4000, { 'x-orivon-route': 'nym' }), listeners)).toBe('direct')
    expect(routeOf(arrivingOn(4000, { 'x-orivon-route': '' }), listeners)).toBe('direct')
  })

  it('is refused for a connection on a port no route was bound to, or from a socket that is gone, and is never read as direct', () => {
    const listeners = bound()
    expect(routeOf(arrivingOn(4004), listeners)).toBeUndefined()
    expect(routeOf(arrivingOn(0), listeners)).toBeUndefined()
    expect(routeOf(arrivingOn(undefined), listeners)).toBeUndefined()
    expect(routeOf(arrivingOn(4001), new ListenerRoutes())).toBeUndefined()
  })

  it('is the direct route for a server that was given no listeners, which has the one road', () => {
    expect(routeOf(arrivingOn(4001), undefined)).toBe('direct')
    expect(routeOf(arrivingOn(undefined), undefined)).toBe('direct')
  })

  it('binds a port to one route: another route cannot take it over', () => {
    const listeners = new ListenerRoutes()
    listeners.bind(4001, 'nym')
    expect(() => { listeners.bind(4001, 'socks5') }).toThrow()
    expect(() => { listeners.bind(4001, 'nym') }).not.toThrow()
    expect(routeOf(arrivingOn(4001), listeners)).toBe('nym')
  })

  it('gives every tunnel it is told of a listener of its own, whatever its key', async () => {
    const listeners = new ListenerRoutes()
    const server = createServer()
    const ports = await listenOnRoutes(server, listeners, { 't-0123456789abcdef': 0, socks5: 0 })
    try {
      expect(Object.keys(ports).sort()).toEqual(['socks5', 't-0123456789abcdef'])
      for (const [route, port] of Object.entries(ports)) expect(routeOf(arrivingOn(port), listeners)).toBe(route)
    } finally {
      server.emit('close')
    }
  })
})

describe('the pace of a route', () => {
  it('is the direct pace for the direct route, and the tunnel\'s own for each tunnel', () => {
    const nym = { id: 'nym' } as RoutePace
    const proxy = { id: 'socks5' } as RoutePace
    const third = { id: 'integration' } as RoutePace
    const routes = { direct: DIRECT_ROUTE, tunnel: (route: string) => route === 'nym' ? nym : route === 'socks5' ? proxy : third }
    expect(paceOf('direct', routes)).toBe(DIRECT_ROUTE)
    expect(paceOf('nym', routes)).toBe(nym)
    expect(paceOf('socks5', routes)).toBe(proxy)
    expect(paceOf('integration', routes)).toBe(third)
  })
})
