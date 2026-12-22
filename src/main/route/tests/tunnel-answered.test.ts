// Which tunnels have carried a response back, and who is told the first time: each route once, the routes read by a host that starts, and the route a front answers for.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { answeredRouteOf, NYM_PROFILE_ORIGIN, PROXY_PROFILE_ORIGIN, SHARED_ORIGIN, THIRD_PARTY_PROFILE_ORIGIN, DIRECT_PROFILE_ORIGIN } from '../route-hub.js'
import { ANSWERED_ROUTES, TUNNEL_ROUTES } from '../../../protocols/verifier-host/protocol.js'
import type { TunnelRoute } from '../../../protocols/verifier-host/protocol.js'
import { knownTunnels } from '../tunnel-keys.js'
import type { TunnelKind } from '../route-state.js'
import { forgetTunnelAnswered, noteTunnelAnswered, onTunnelAnswered, onTunnelForgotten, resetTunnelsAnswered, tunnelsAnswered } from '../tunnel-answered.js'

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

  it('forgets a route when what carries it changed, tells the listeners of the first byte of it again, and tells the listeners of forgetting even for a route main never heard answer', () => {
    const heard = vi.fn()
    const forgotten = vi.fn()
    onTunnelAnswered(heard)
    onTunnelForgotten(forgotten)
    noteTunnelAnswered('socks5')
    noteTunnelAnswered('nym')
    forgetTunnelAnswered('socks5')
    expect(tunnelsAnswered()).toEqual(['nym'])
    noteTunnelAnswered('socks5')
    expect(heard.mock.calls).toEqual([['socks5'], ['nym'], ['socks5']])
    forgetTunnelAnswered('browser')
    expect(forgotten.mock.calls).toEqual([['socks5'], ['browser']])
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

describe('the routes a latch can be answered for', () => {
  it('are every tunnel main routes through, and the whole browser\'s', () => {
    // Each direction is checked by the compiler as well: a tunnel one side lacks does not typecheck.
    const kindsAreRoutes: readonly TunnelRoute[] = knownTunnels()
    const routesAreKinds: readonly TunnelKind[] = TUNNEL_ROUTES
    expect([...ANSWERED_ROUTES]).toEqual([...kindsAreRoutes, 'browser'])
    expect([...routesAreKinds]).toEqual([...knownTunnels()])
  })
})
