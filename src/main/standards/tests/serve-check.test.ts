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
