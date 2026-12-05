// Which tunnels have carried a response back, and who is told the first time: each route once, the routes read by a host that starts, and the route a front answers for.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { answeredRouteOf, NYM_PROFILE_ORIGIN, PROXY_PROFILE_ORIGIN, SHARED_ORIGIN, THIRD_PARTY_PROFILE_ORIGIN, DIRECT_PROFILE_ORIGIN } from '../route-hub.js'
import { noteTunnelAnswered, onTunnelAnswered, resetTunnelsAnswered, tunnelsAnswered } from '../tunnel-answered.js'

afterEach(() => { resetTunnelsAnswered() })

describe('the tunnels that have answered', () => {
  it('tells a listener the first byte of each route once, and holds the routes for a host built later', () => {
    const heard = vi.fn()
    const stop = onTunnelAnswered(heard)
    expect(tunnelsAnswered()).toEqual([])
    noteTunnelAnswered('nym')
    noteTunnelAnswered('nym')
    noteTunnelAnswered('browser')
    expect(heard.mock.calls).toEqual([['nym'], ['browser']])
    expect(tunnelsAnswered()).toEqual(['nym', 'browser'])
    stop()
    noteTunnelAnswered('socks5')
    expect(heard).toHaveBeenCalledTimes(2)
  })

  it('names the tunnel whose latch a front answers: a tunnel profile\'s, or the whole browser\'s for the shared front, and nobody\'s for an app or the direct profile', () => {
    expect(answeredRouteOf(NYM_PROFILE_ORIGIN)).toBe('nym')
    expect(answeredRouteOf(PROXY_PROFILE_ORIGIN)).toBe('socks5')
    expect(answeredRouteOf(THIRD_PARTY_PROFILE_ORIGIN)).toBe('integration')
    expect(answeredRouteOf(SHARED_ORIGIN)).toBe('browser')
    expect(answeredRouteOf(DIRECT_PROFILE_ORIGIN)).toBeUndefined()
    expect(answeredRouteOf('https://an-app.example')).toBeUndefined()
  })
})
