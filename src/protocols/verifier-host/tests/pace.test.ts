import { describe, expect, it } from 'vitest'
import { DIRECT_ROUTE, RouteMeter, TUNNEL_PROFILE } from '../../route-pace.js'
import { mountCeilingMs, paceOn, routeFor } from '../pace.js'

describe('the pace of the verifier host', () => {
  it('is the direct one with no tunnel, and a slower one through a tunnel', () => {
    expect(routeFor(false)).toBe(DIRECT_ROUTE)
    const tunnel = paceOn(routeFor(true))
    const direct = paceOn(DIRECT_ROUTE)
    expect(tunnel.mountTimeoutMs).toBeGreaterThan(direct.mountTimeoutMs)
  })

  it('keeps the direct pace at a proof of 45 s', () => {
    expect(paceOn(DIRECT_ROUTE)).toEqual({ mountTimeoutMs: 45_000 })
  })

  it('gives a tunnel more time while it is coming up than once it has carried a request', () => {
    const route = new RouteMeter(TUNNEL_PROFILE)
    const cold = paceOn(route).mountTimeoutMs
    route.markUp()
    expect(paceOn(route).mountTimeoutMs).toBeLessThan(cold)
  })

  it('never answers the shell later than the host would give up: the shell\'s ceiling covers a cold, fully widened tunnel', () => {
    const route = new RouteMeter(TUNNEL_PROFILE)
    for (let i = 0; i < 4; i++) route.observeFirstByte(10 * 60_000)
    expect(mountCeilingMs(true)).toBeGreaterThanOrEqual(paceOn(new RouteMeter(TUNNEL_PROFILE)).mountTimeoutMs)
    route.markUp()
    expect(mountCeilingMs(true)).toBeGreaterThanOrEqual(paceOn(route).mountTimeoutMs)
    expect(mountCeilingMs(false)).toBe(135_000)
  })
})
