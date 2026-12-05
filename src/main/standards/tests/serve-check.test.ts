// Which host answers a call, and whom a hosted integration may answer: the site or app a call serves is looked at as well as the integration that asks, and a call that serves the load of a website in a tunnel's profile is held to that tunnel as the website itself is.

import { describe, expect, it } from 'vitest'
import { serveRoute } from '../serve-check.js'
import type { ServeCheckDeps } from '../serve-check.js'

const SHOP = 'https://shop.example'
const BLOG = 'https://blog.example'

type Tunnel = 'nym' | 'socks5' | 'integration'

/** An integration whose own host leaves by `own`, websites `on` a tunnel of their own, and the apps the person `routed`. */
const deps = (own: Tunnel | undefined, on: Readonly<Record<string, Tunnel>> = {}, routed: readonly string[] = [], gated?: readonly Tunnel[]): ServeCheckDeps => ({
  routedApp: (origin) => routed.includes(origin),
  siteTunnel: (origin) => on[origin],
  ownTunnel: () => own,
  ...(gated === undefined ? {} : { mustBeGated: (tunnel: Tunnel) => gated.includes(tunnel) })
})

const refused = (run: () => unknown): boolean => {
  try { run() } catch (error) { return (error as { code?: string }).code === 'unavailable' }
  return false
}

describe('serveRoute, for a chain that serves a website in a tunnel\'s profile', () => {
  it('names that tunnel\'s instance while the integration\'s own host leaves by another route, and the own host while it leaves by that tunnel', () => {
    const chain = { caller: 'internal:verifier', onBehalfOf: 'load of shop.sol', tunnel: 'nym' as const }
    expect(serveRoute(deps(undefined), chain)).toBe('nym')
    expect(serveRoute(deps('socks5'), chain)).toBe('nym')
    expect(serveRoute(deps('nym'), chain)).toBeUndefined()
  })

  it('names no instance for a chain that serves no tunnel\'s profile', () => {
    expect(serveRoute(deps(undefined), { caller: 'internal:verifier', onBehalfOf: 'load of shop.sol' })).toBeUndefined()
    expect(serveRoute(deps('socks5'), { caller: 'internal:verifier', onBehalfOf: 'load of shop.sol' })).toBeUndefined()
  })
})

describe('serveRoute, for a website on a tunnel of its own', () => {
  it('names that tunnel\'s instance unless the own host leaves by it', () => {
    expect(serveRoute(deps(undefined, { [SHOP]: 'nym' }), { caller: SHOP })).toBe('nym')
    expect(serveRoute(deps('socks5', { [SHOP]: 'nym' }), { caller: SHOP })).toBe('nym')
    expect(serveRoute(deps('nym', { [SHOP]: 'nym' }), { caller: SHOP })).toBeUndefined()
  })

  it('refuses a chain made for an app the person routed, whatever tunnel it names', () => {
    expect(refused(() => serveRoute(deps('nym', {}, [SHOP]), { caller: 'internal:verifier', onBehalfOf: SHOP, tunnel: 'nym' }))).toBe(true)
  })

  it('names no instance for a website on no tunnel, whatever route the own host has', () => {
    expect(serveRoute(deps(undefined), { caller: SHOP })).toBeUndefined()
    expect(serveRoute(deps('socks5'), { caller: SHOP })).toBeUndefined()
  })

  it('refuses a call whose two parties are on two tunnels, which one instance cannot serve', () => {
    expect(refused(() => serveRoute(deps(undefined, { [SHOP]: 'nym', [BLOG]: 'socks5' }), { caller: SHOP, onBehalfOf: BLOG }))).toBe(true)
    expect(serveRoute(deps(undefined, { [SHOP]: 'nym', [BLOG]: 'nym' }), { caller: SHOP, onBehalfOf: BLOG })).toBe('nym')
  })
})

describe('serveRoute, for the browser\'s own payments made for a site or an app', () => {
  it('refuses to serve an app the person routed through a tunnel, and serves the same payment for a site that is not routed', () => {
    expect(refused(() => serveRoute(deps(undefined, {}, [SHOP]), { caller: 'internal:payments', onBehalfOf: SHOP }))).toBe(true)
    expect(refused(() => serveRoute(deps(undefined, {}, []), { caller: 'internal:payments', onBehalfOf: SHOP }))).toBe(false)
  })

  it('names the tunnel of the site a payment is made for', () => {
    expect(serveRoute(deps(undefined, { [SHOP]: 'nym' }), { caller: 'internal:payments', onBehalfOf: SHOP })).toBe('nym')
    expect(serveRoute(deps('nym', { [SHOP]: 'nym' }), { caller: 'internal:payments', onBehalfOf: SHOP })).toBeUndefined()
  })

  it('looks at no one when the call names no site', () => {
    expect(refused(() => serveRoute(deps(undefined, {}, [SHOP]), { caller: 'internal:payments' }))).toBe(false)
  })
})

describe('serveRoute, for a declaration whose own host may not answer a tunnel it leaves by', () => {
  it('names the tunnel\'s instance even though the own host leaves by it, for a website on that tunnel, a tab\'s choice or a name walked in its profile alike', () => {
    expect(serveRoute(deps('nym', { [SHOP]: 'nym' }, [], ['nym']), { caller: SHOP })).toBe('nym')
    expect(serveRoute(deps('nym', { [SHOP]: 'nym' }, [], ['nym']), { caller: 'internal:verifier', onBehalfOf: SHOP })).toBe('nym')
    expect(serveRoute(deps('nym', {}, [], ['nym']), { caller: 'internal:verifier', onBehalfOf: 'load of shop.sol', tunnel: 'nym' })).toBe('nym')
  })

  it('leaves the own host to answer a tunnel the rule does not name, a route it does not leave by (an instance, as ever) and a website on no tunnel', () => {
    expect(serveRoute(deps('nym', { [SHOP]: 'nym' }, [], ['socks5']), { caller: SHOP })).toBeUndefined()
    expect(serveRoute(deps('nym', { [SHOP]: 'nym' }, [], []), { caller: SHOP })).toBeUndefined()
    expect(serveRoute(deps('socks5', { [SHOP]: 'nym' }, [], ['nym']), { caller: SHOP })).toBe('nym')
    expect(serveRoute(deps('nym', {}, [], ['nym']), { caller: SHOP })).toBeUndefined()
  })
})

describe('serveRoute, for a call a network node\'s host makes on its own behalf', () => {
  const NODE = 'integration:https://nodes.example#btc'
  const NODES = 'https://nodes.example'
  /** `deps` with a node at `NODE` whose route on the nodes setting is `route`. */
  const withNode = (own: Tunnel | undefined, route: Tunnel | undefined, on: Readonly<Record<string, Tunnel>> = {}, routed: readonly string[] = []): ServeCheckDeps => ({
    ...deps(own, on, routed),
    nodeRoute: (caller) => caller === NODE ? { tunnel: route } : undefined
  })

  it('serves the node itself, on the route of the nodes setting and not on its site\'s entry, which a packaged node has none of: a callee that leaves elsewhere is answered by its instance on that route', () => {
    expect(serveRoute(withNode(undefined, 'nym'), { caller: NODE }), 'the setting puts the node on nym, its site has no entry').toBe('nym')
    expect(serveRoute(withNode(undefined, 'nym', { [NODES]: 'socks5' }), { caller: NODE }), 'its site\'s entry names another tunnel, which its sockets do not follow').toBe('nym')
    expect(serveRoute(withNode('socks5', 'nym'), { caller: NODE })).toBe('nym')
    expect(serveRoute(withNode('nym', 'nym'), { caller: NODE }), 'a callee on that route answers by its own host').toBeUndefined()
  })

  it('keeps the route of the nodes setting at every hop: a call a node makes inside a call another node asked on its own behalf serves the node that asked first, and its site\'s entry is not read', () => {
    const SECOND = 'integration:https://second.example#eth'
    const nodes = (routes: Readonly<Record<string, Tunnel | undefined>>, own: Tunnel | undefined, on: Readonly<Record<string, Tunnel>> = {}): ServeCheckDeps => ({
      ...deps(own, on),
      nodeRoute: (caller) => caller in routes ? { tunnel: routes[caller] } : undefined
    })
    const inside = { caller: SECOND, onBehalfOf: NODE }
    expect(serveRoute(nodes({ [NODE]: 'nym', [SECOND]: 'nym' }, undefined), inside), 'the callee leaves directly').toBe('nym')
    expect(serveRoute(nodes({ [NODE]: 'nym', [SECOND]: 'nym' }, 'socks5'), inside), 'the callee leaves by another tunnel').toBe('nym')
    expect(serveRoute(nodes({ [NODE]: 'nym', [SECOND]: 'nym' }, undefined, { [NODES]: 'socks5' }), inside), 'the first node\'s site has an entry, which its sockets do not follow').toBe('nym')
    expect(serveRoute(nodes({ [NODE]: 'nym', [SECOND]: 'nym' }, 'nym'), inside), 'a callee on that route answers by its own host').toBeUndefined()
    expect(serveRoute(nodes({ [NODE]: undefined, [SECOND]: 'nym' }, 'socks5'), inside), 'the setting leaves the first node direct').toBeUndefined()
    expect(serveRoute(nodes({ [NODE]: 'nym' }, undefined), { ...inside, tunnel: 'socks5' }), 'a call that carries its tunnel is held to that one').toBe('socks5')
  })

  it('does not read the entry of the first node\'s site when its own-behalf call carries the route of the nodes setting, as its host puts it on the call', () => {
    expect(serveRoute(withNode(undefined, 'nym', { [NODES]: 'socks5' }), { caller: NODE, tunnel: 'nym' }), 'the site\'s entry names another tunnel, which its sockets do not follow').toBe('nym')
    expect(serveRoute(withNode('nym', 'nym', { [NODES]: 'socks5' }), { caller: NODE, tunnel: 'nym' }), 'a callee on that route answers by its own host').toBeUndefined()
    expect(serveRoute(withNode(undefined, 'nym', { [NODES]: 'socks5' }), { caller: 'integration:https://second.example#eth', onBehalfOf: NODE, tunnel: 'nym' }), 'at every hop').toBe('nym')
  })

  it('serves no tunnel while the setting leaves the node direct, whatever its site\'s entry says', () => {
    expect(serveRoute(withNode(undefined, undefined), { caller: NODE })).toBeUndefined()
    expect(serveRoute(withNode(undefined, undefined, { [NODES]: 'nym' }), { caller: NODE })).toBeUndefined()
  })

  it('leaves a call that serves a chain to the chain\'s parties: a node nested inside another call serves what that call serves, and an instance of a node, whose own calls carry its tunnel, is held to it', () => {
    expect(serveRoute(withNode(undefined, 'nym'), { caller: NODE, onBehalfOf: 'load of shop.sol' }), 'a call nested in a walk that serves no tunnel').toBeUndefined()
    expect(serveRoute(withNode(undefined, 'nym'), { caller: NODE, onBehalfOf: SHOP }), 'a call nested in a call of a direct site').toBeUndefined()
    expect(serveRoute(withNode(undefined, 'nym'), { caller: NODE, tunnel: 'socks5' }), 'an instance on socks5 asks on socks5, whatever the setting says of the own host').toBe('socks5')
  })

  it('still refuses an app the person routed, and a call that serves two tunnels', () => {
    expect(refused(() => serveRoute(withNode(undefined, 'nym', {}, [NODES]), { caller: NODE }))).toBe(true)
    expect(refused(() => serveRoute(withNode(undefined, 'nym', { [SHOP]: 'socks5' }), { caller: NODE, onBehalfOf: SHOP, tunnel: 'nym' }))).toBe(true)
  })

  it('looks at every other caller as before', () => {
    expect(serveRoute(withNode(undefined, 'nym', { [SHOP]: 'socks5' }), { caller: SHOP })).toBe('socks5')
    expect(serveRoute(withNode(undefined, 'nym'), { caller: SHOP })).toBeUndefined()
  })
})
