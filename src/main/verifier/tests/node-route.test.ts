import { afterEach, describe, expect, it } from 'vitest'
import { setOwnRequests } from '../../route/own-requests.js'
import type { OwnRequests } from '../../route/own-requests.js'
import { configureNodeRoute, integrationsMayServeTunnelSites, nodeServingChanged, nodesMayServeTunnelSites, nodesRunThroughTunnel, onNodeServingChanged, routesLine } from '../node-route.js'

function routes (everywhere: boolean): OwnRequests {
  return { everywhere: () => everywhere, isRouted: () => everywhere, tunnel: async () => new Response(), direct: async () => new Response(), directSession: () => ({}) }
}

afterEach(() => {
  setOwnRequests(undefined)
  configureNodeRoute({ followTunnel: () => false })
})

describe('where the local nodes leave', () => {
  const cases = [
    // whole browser on the tunnel, nodes asked to follow it: they run through that tunnel, so a website on it may read them
    { everywhere: true, follow: true, through: true, tunnelSites: true },
    // whole browser on the tunnel, nodes direct (the default): a direct node would show this computer's address for a website with a tunnel of its own
    { everywhere: true, follow: false, through: false, tunnelSites: false },
    // no tunnel for the browser: nodes direct, and a site with a tunnel of its own is not served by a node that would show its address
    { everywhere: false, follow: true, through: false, tunnelSites: false },
    { everywhere: false, follow: false, through: false, tunnelSites: false }
  ]
  for (const { everywhere, follow, through, tunnelSites } of cases) {
    it(`browser-wide tunnel ${everywhere ? 'on' : 'off'}, nodes follow it ${follow ? 'on' : 'off'}: ${through ? 'through the tunnel' : 'direct'}, a tunnel-profile website ${tunnelSites ? 'may' : 'may not'} read them`, () => {
      setOwnRequests(routes(everywhere))
      configureNodeRoute({ followTunnel: () => follow })
      expect(nodesRunThroughTunnel()).toBe(through)
      expect(nodesMayServeTunnelSites('nym')).toBe(tunnelSites)
    })
  }

  it('serves only the websites of the tunnel the nodes run through, when they run through one', () => {
    setOwnRequests(routes(true))
    configureNodeRoute({ followTunnel: () => true, nodesTunnel: () => 'socks5' })
    expect(nodesMayServeTunnelSites('socks5')).toBe(true)
    expect(nodesMayServeTunnelSites('nym')).toBe(false)
  })

  it('serves no tunnelled website while the nodes run direct, whichever tunnel it is on and whatever tunnel the nodes would use', () => {
    for (const everywhere of [true, false]) {
      setOwnRequests(routes(everywhere))
      for (const nodes of ['nym', 'socks5', 'integration'] as const) {
        configureNodeRoute({ followTunnel: () => false, nodesTunnel: () => nodes })
        for (const tunnel of ['nym', 'socks5', 'integration'] as const) expect(nodesMayServeTunnelSites(tunnel), `everywhere ${String(everywhere)}, nodes' tunnel ${nodes}, website on ${tunnel}`).toBe(false)
      }
    }
  })

  it('runs direct until the setting is read, whatever the tunnel does', () => {
    setOwnRequests(routes(true))
    expect(nodesRunThroughTunnel()).toBe(false)
  })
})

describe('a proxy of the system\'s own, which the nodes have no other way out of', () => {
  it('puts the nodes on the tunnel the whole browser is on while it applies, whatever the setting says, and leaves them direct when none does or the browser is not on a tunnel', () => {
    for (const [everywhere, proxied, through] of [[true, true, true], [true, false, false], [false, true, false], [false, false, false]] as const) {
      setOwnRequests(routes(everywhere))
      configureNodeRoute({ followTunnel: () => false, systemProxyApplies: () => proxied })
      expect(nodesRunThroughTunnel(), `browser on a tunnel ${String(everywhere)}, proxy ${String(proxied)}`).toBe(through)
      expect(nodesMayServeTunnelSites('nym'), 'a node that is on the tunnel only because of a proxy serves no tunnelled website').toBe(false)
    }
  })

  it('serves no tunnelled website through a node, whatever the proxy answers when the host is built and whatever it answers when the node starts', () => {
    let proxied = true
    setOwnRequests(routes(true))
    configureNodeRoute({ followTunnel: () => false, systemProxyApplies: () => proxied })
    // The host is built while the answer says a proxy applies: the node would start through the tunnel.
    expect(nodesMayServeTunnelSites('nym'), 'the answer when the host is built').toBe(false)
    // The answer moves before the node starts: the node starts direct, and a website that read it would show this computer's address.
    proxied = false
    expect(nodesRunThroughTunnel(), 'the node starts direct').toBe(false)
    expect(nodesMayServeTunnelSites('nym'), 'the answer when the node starts').toBe(false)
  })

  it('serves a tunnelled website through a node the setting puts on the tunnel, whatever the proxy answers', () => {
    setOwnRequests(routes(true))
    for (const proxied of [true, false]) {
      configureNodeRoute({ followTunnel: () => true, systemProxyApplies: () => proxied })
      expect(nodesMayServeTunnelSites('nym'), `proxy ${String(proxied)}`).toBe(true)
    }
  })

  it('is told in the log as the route the nodes get, with what decided it, and never as through the tunnel while the whole browser is not on one', () => {
    setOwnRequests(routes(true))
    configureNodeRoute({ followTunnel: () => false, systemProxyApplies: () => true })
    expect(routesLine(true)).toBe('[verifier] routes: whole browser on the tunnel, nodes through it (a proxy of the system)')
    configureNodeRoute({ followTunnel: () => true, systemProxyApplies: () => true })
    expect(routesLine(true)).toBe('[verifier] routes: whole browser on the tunnel, nodes through it (the nodes setting)')
    configureNodeRoute({ followTunnel: () => false, systemProxyApplies: () => false })
    expect(routesLine(true)).toBe('[verifier] routes: whole browser on the tunnel, nodes direct')
    setOwnRequests(routes(false))
    configureNodeRoute({ followTunnel: () => false, systemProxyApplies: () => true })
    expect(routesLine(false)).toBe('[verifier] routes: whole browser off the tunnel, nodes direct')
  })
})

describe('where a source that runs as a page may serve', () => {
  it.each([
    { everywhere: true, follow: true, nym: true, socks5: false },
    { everywhere: true, follow: false, nym: true, socks5: false },
    { everywhere: false, follow: true, nym: false, socks5: false },
    { everywhere: false, follow: false, nym: false, socks5: false }
  ])('browser-wide tunnel $everywhere, nodes follow it $follow: a nym website reads it $nym, a socks5 website $socks5', ({ everywhere, follow, nym, socks5 }) => {
    setOwnRequests(routes(everywhere))
    configureNodeRoute({ followTunnel: () => follow, nodesTunnel: () => 'nym' })
    expect(integrationsMayServeTunnelSites('nym')).toBe(nym)
    expect(integrationsMayServeTunnelSites('socks5')).toBe(socks5)
  })

  it('serves a website on the tunnel integration only while the whole browser is on that tunnel', () => {
    setOwnRequests(routes(true))
    configureNodeRoute({ followTunnel: () => false, nodesTunnel: () => 'integration' })
    expect(integrationsMayServeTunnelSites('integration')).toBe(true)
    expect(integrationsMayServeTunnelSites('nym')).toBe(false)
    configureNodeRoute({ followTunnel: () => false, nodesTunnel: () => 'nym' })
    expect(integrationsMayServeTunnelSites('integration')).toBe(false)
    setOwnRequests(routes(false))
    configureNodeRoute({ followTunnel: () => false, nodesTunnel: () => 'integration' })
    expect(integrationsMayServeTunnelSites('integration')).toBe(false)
  })

  it('follows the tunnel the whole browser is on, and not the setting that sends the nodes there', () => {
    setOwnRequests(routes(true))
    configureNodeRoute({ followTunnel: () => false, nodesTunnel: () => 'socks5' })
    expect(integrationsMayServeTunnelSites('socks5')).toBe(true)
    expect(integrationsMayServeTunnelSites('nym')).toBe(false)
    expect(nodesMayServeTunnelSites('nym'), 'a node left direct serves no tunnelled website').toBe(false)
  })
})

describe('hearing that whether the nodes serve a tunnel\'s websites may have changed', () => {
  it('tells each listener once per change, and nothing to one that stopped hearing', () => {
    const heard: string[] = []
    const stopFirst = onNodeServingChanged(() => { heard.push('first') })
    const stopSecond = onNodeServingChanged(() => { heard.push('second') })
    nodeServingChanged()
    stopFirst()
    nodeServingChanged()
    stopSecond()
    nodeServingChanged()
    expect(heard).toEqual(['first', 'second', 'second'])
  })
})
