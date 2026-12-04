// Whom a hosted integration may answer: the site or app a call serves is looked at as well as the integration that asks, and a call that serves the load of a website in a tunnel's profile is held to that tunnel as the website's own call is.

import { describe, expect, it } from 'vitest'
import { checkServed } from '../serve-check.js'
import type { ServeCheckDeps } from '../serve-check.js'

const SHOP = 'https://shop.example'

/** An integration that may serve websites on `allowed`, a site `on` a tunnel of its own, and the apps the person `routed`. */
const deps = (allowed: ReadonlyArray<'nym' | 'socks5' | 'integration'>, on: Readonly<Record<string, 'nym' | 'socks5' | 'integration'>> = {}, routed: readonly string[] = []): ServeCheckDeps => ({
  routedApp: (origin) => routed.includes(origin),
  siteTunnel: (origin) => on[origin],
  mayServeTunnelSite: (tunnel) => allowed.includes(tunnel)
})

const refused = (run: () => void): boolean => {
  try { run() } catch (error) { return (error as { code?: string }).code === 'unavailable' }
  return false
}

describe('checkServed, for a chain that serves a website in a tunnel\'s profile', () => {
  it('refuses a call whose tunnel the nodes may not serve, though no party of it has an origin to look up', () => {
    expect(refused(() => { checkServed(deps([]), { caller: 'internal:verifier', onBehalfOf: 'load of shop.sol', tunnel: 'nym' }) })).toBe(true)
    expect(refused(() => { checkServed(deps(['socks5']), { caller: 'internal:verifier', onBehalfOf: 'load of shop.sol', tunnel: 'nym' }) })).toBe(true)
  })

  it('serves a call whose tunnel the nodes may serve', () => {
    expect(refused(() => { checkServed(deps(['nym']), { caller: 'internal:verifier', onBehalfOf: 'load of shop.sol', tunnel: 'nym' }) })).toBe(false)
  })

  it('serves a call that names no tunnel, as it always has', () => {
    expect(refused(() => { checkServed(deps([]), { caller: 'internal:verifier', onBehalfOf: 'load of shop.sol' }) })).toBe(false)
  })

  it('still holds a website on a tunnel of its own, and an app the person routed, to the tunnel they are on', () => {
    expect(refused(() => { checkServed(deps([], { [SHOP]: 'nym' }), { caller: SHOP }) })).toBe(true)
    expect(refused(() => { checkServed(deps(['nym'], { [SHOP]: 'nym' }), { caller: SHOP }) })).toBe(false)
    expect(refused(() => { checkServed(deps(['nym'], {}, [SHOP]), { caller: 'internal:verifier', onBehalfOf: SHOP, tunnel: 'nym' }) })).toBe(true)
  })
})

describe('checkServed, for the browser\'s own payments made for a site or an app', () => {
  it('does not answer a payment made for an app the person routed through a tunnel', () => {
    expect(refused(() => { checkServed(deps([], {}, [SHOP]), { caller: 'internal:payments', onBehalfOf: SHOP }) })).toBe(true)
    expect(refused(() => { checkServed(deps([], {}, []), { caller: 'internal:payments', onBehalfOf: SHOP }) })).toBe(false)
  })

  it('answers a payment made for a website on a tunnel of its own only while the integration may serve that tunnel', () => {
    const asked: string[] = []
    const own = (mayServe: boolean): ServeCheckDeps => ({ routedApp: () => false, siteTunnel: (origin) => origin === SHOP ? 'nym' : undefined, mayServeTunnelSite: (tunnel) => { asked.push(tunnel); return mayServe } })
    expect(refused(() => { checkServed(own(false), { caller: 'internal:payments', onBehalfOf: SHOP }) })).toBe(true)
    expect(refused(() => { checkServed(own(true), { caller: 'internal:payments', onBehalfOf: SHOP }) })).toBe(false)
    expect(asked).toEqual(['nym', 'nym'])
  })

  it('does not look at a payment of the browser\'s own for an origin, and answers when nobody is served', () => {
    const alone: ServeCheckDeps = { routedApp: () => true, siteTunnel: () => 'nym', mayServeTunnelSite: () => false }
    expect(refused(() => { checkServed(alone, { caller: 'internal:payments' }) })).toBe(false)
  })
})
