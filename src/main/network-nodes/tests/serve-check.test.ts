// Whom a node of the main process may answer: a call that serves the load of a website in a tunnel's profile is held to that tunnel as the website's own call is.

import { describe, expect, it } from 'vitest'
import { checkServed } from '../serve-check.js'
import type { ServeCheckDeps } from '../serve-check.js'

const SHOP = 'https://shop.example'

/** Nodes that may serve websites on `allowed`, a site `on` a tunnel of its own, and the apps the person `routed`. */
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
