import { describe, expect, it } from 'vitest'
import { DIRECT_ROUTE, RouteMeter, TUNNEL_PROFILE } from '../../../../../protocols/route-pace.js'
import { paceOn } from '../../../../../protocols/verifier-host/pace.js'
import { DIRECT_LIGHT_CLIENT_PACE, lightClientPaceOn } from '../pace.js'

describe('the pace of the light client', () => {
  it('keeps the direct pace at a sync wait of 35 s, a client that starts at once, and execution servers hedged after 1 s and given up on after 10 s', () => {
    expect(lightClientPaceOn(DIRECT_ROUTE)).toEqual({ syncWaitMs: 35_000, startAfterMs: 0, rpcHedgeMs: 1_000, rpcAttemptTimeoutMs: 10_000, beaconSilenceMs: 5_000, beaconHedgeMs: 2_000 })
    expect(DIRECT_LIGHT_CLIENT_PACE).toEqual(lightClientPaceOn(DIRECT_ROUTE))
  })

  it('is slower through a tunnel', () => {
    expect(lightClientPaceOn(new RouteMeter(TUNNEL_PROFILE)).syncWaitMs).toBeGreaterThan(DIRECT_LIGHT_CLIENT_PACE.syncWaitMs)
  })

  it('keeps each wait inside the one that holds it, so the inner step is the one that answers', () => {
    for (const route of [DIRECT_ROUTE, new RouteMeter(TUNNEL_PROFILE)]) {
      const pace = lightClientPaceOn(route)
      const proof = paceOn(route).mountTimeoutMs
      expect(pace.syncWaitMs).toBeLessThan(proof)
      expect(pace.startAfterMs).toBeGreaterThanOrEqual(0)
      expect(pace.rpcHedgeMs).toBeLessThan(pace.rpcAttemptTimeoutMs)
      expect(pace.rpcAttemptTimeoutMs).toBeLessThan(proof)
    }
  })

  it('stretches the waits on the execution servers for a tunnel', () => {
    const meter = new RouteMeter(TUNNEL_PROFILE)
    const tunnel = lightClientPaceOn(meter)
    // Sent once the client has synced over the tunnel: stretched, with no allowance for the tunnel coming up.
    expect([tunnel.rpcHedgeMs, tunnel.rpcAttemptTimeoutMs]).toEqual([meter.wait(1_000), meter.wait(10_000)])
    expect(tunnel.rpcHedgeMs).toBeGreaterThan(DIRECT_LIGHT_CLIENT_PACE.rpcHedgeMs)
    expect(tunnel.rpcAttemptTimeoutMs).toBeGreaterThan(DIRECT_LIGHT_CLIENT_PACE.rpcAttemptTimeoutMs)
  })

  it('holds the client back on a slow route, which would otherwise share it with a person\'s page', () => {
    expect(lightClientPaceOn(new RouteMeter(TUNNEL_PROFILE)).startAfterMs).toBe(3 * 60_000)
  })
})
