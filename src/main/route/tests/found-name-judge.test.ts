// The judgement of `foundRefusal` for the ways out of an app that have no session (its third-party reach, the route the broker hands its names to): a name under a found domain is refused unless the route
// the app leaves by now is the domain's carrier, whatever the app is granted, and on every route while the domain is switched off.

import { describe, expect, it } from 'vitest'
import type { FoundDomain } from '../../../protocols/found-domains.js'
import { foundFor } from '../../../protocols/found-domains.js'
import { createFoundNameJudge, FENCED_LOADS_LOGGED_PER_MINUTE } from '../found-domain-fence.js'
import type { FoundNameJudge } from '../found-domain-fence.js'
import type { TunnelKind } from '../route-state.js'

const PROXY = '127.0.0.1:9050'
const PRINCIPAL = 'integration:https://tunnel.example/'
/** The tunnel key `nym` is an installed integration's like any other: a session on it is supplied by that integration, never by another tunnel's. */
const NYM_PRINCIPAL = 'integration:https://mixnet.example#mixnet'
const APP = 'https://app.example'

const found = (domain: string, carrier: FoundDomain['carrier'], state: FoundDomain['state'] = 'on'): FoundDomain => ({ domain, carrier, foundAt: 1, state })
const viaProxy = found('.tunnelled', { kind: 'socks5', address: PROXY })
const viaTunnel = found('.hidden', { kind: 'integration', principal: PRINCIPAL })

interface World {
  list: FoundDomain[]
  kinds: Map<string, TunnelKind>
  principal: string | undefined
  lines: string[]
  reads: number
}

const worldOf = (...list: FoundDomain[]): World => ({ list, kinds: new Map(), principal: PRINCIPAL, lines: [], reads: 0 })

function judgeOf (world: World, present = true): FoundNameJudge {
  return createFoundNameJudge({
    found: () => present ? { list: () => { world.reads += 1; return world.list }, foundFor: (host) => foundFor(world.list, host) } : undefined,
    kindOf: (key) => world.kinds.get(key),
    principal: (via) => via === 'nym' ? NYM_PRINCIPAL : world.principal,
    log: (line) => { world.lines.push(line) }
  })
}

describe('a name under a domain found for the person\'s proxy', () => {
  it('is carried by an app that goes through the proxy, and refused to every other', () => {
    const world = worldOf(viaProxy)
    const judge = judgeOf(world)
    world.kinds.set(APP, 'socks5')
    expect(judge.refuses(APP, 'shop.tunnelled')).toBe(false)
    expect(judge.refuses(APP, 'a.b.TUNNELLED.')).toBe(false)
    for (const kind of ['nym', 'integration'] as const) {
      world.kinds.set(APP, kind)
      expect(judge.refuses(APP, 'shop.tunnelled'), kind).toBe(true)
    }
    world.kinds.delete(APP)
    expect(judge.refuses(APP, 'shop.tunnelled'), 'an app on no route').toBe(true)
  })
})

describe('a name under a domain found for a tunnel integration', () => {
  it('is carried by an app that goes through the tunnel integration while it is the active one, and refused to every other', () => {
    const world = worldOf(viaTunnel)
    const judge = judgeOf(world)
    world.kinds.set(APP, 'integration')
    expect(judge.refuses(APP, 'shop.hidden')).toBe(false)
    world.principal = 'integration:https://other.example/'
    expect(judge.refuses(APP, 'shop.hidden'), 'another integration is active').toBe(true)
    world.principal = undefined
    expect(judge.refuses(APP, 'shop.hidden'), 'none is active').toBe(true)
    world.principal = PRINCIPAL
    for (const kind of ['socks5', 'nym'] as const) {
      world.kinds.set(APP, kind)
      expect(judge.refuses(APP, 'shop.hidden'), kind).toBe(true)
    }
    world.kinds.delete(APP)
    expect(judge.refuses(APP, 'shop.hidden'), 'an app on no route').toBe(true)
  })

  it('is told apart from the domain found for the proxy: each route carries its own domain and refuses the other', () => {
    const world = worldOf(viaProxy, viaTunnel)
    const judge = judgeOf(world)
    world.kinds.set(APP, 'socks5')
    expect([judge.refuses(APP, 'a.tunnelled'), judge.refuses(APP, 'a.hidden')]).toEqual([false, true])
    world.kinds.set(APP, 'integration')
    expect([judge.refuses(APP, 'a.tunnelled'), judge.refuses(APP, 'a.hidden')]).toEqual([true, false])
  })
})

describe('a name under a domain that is switched off', () => {
  it('is refused on every route, its carrier\'s included', () => {
    const world = worldOf(found('.tunnelled', { kind: 'socks5', address: PROXY }, 'off'), found('.hidden', { kind: 'integration', principal: PRINCIPAL }, 'off'))
    const judge = judgeOf(world)
    for (const kind of ['socks5', 'integration', 'nym', undefined] as const) {
      if (kind === undefined) world.kinds.delete(APP)
      else world.kinds.set(APP, kind)
      expect([judge.refuses(APP, 'a.tunnelled'), judge.refuses(APP, 'a.hidden')], String(kind)).toEqual([true, true])
    }
  })
})

describe('a name under no found domain', () => {
  it('is refused to no route, and nothing is read while no domain is found or the record is not there', () => {
    const world = worldOf()
    const judge = judgeOf(world)
    expect(judge.refuses(APP, 'example.com')).toBe(false)
    expect(judge.refuses(APP, 'shop.tunnelled')).toBe(false)
    expect(world.lines).toEqual([])
    world.list = [viaProxy]
    for (const host of ['example.com', 'tunnelled.example', '127.0.0.1', '[::1]', 'localhost']) expect(judge.refuses(APP, host), host).toBe(false)
    expect(judgeOf(worldOf(viaProxy), false).refuses(APP, 'shop.tunnelled'), 'no record yet').toBe(false)
  })

  it('follows the record and the route as they stand at each call', () => {
    const world = worldOf()
    const judge = judgeOf(world)
    world.kinds.set(APP, 'nym')
    expect(judge.refuses(APP, 'shop.tunnelled')).toBe(false)
    world.list = [viaProxy]
    expect(judge.refuses(APP, 'shop.tunnelled')).toBe(true)
    world.kinds.set(APP, 'socks5')
    expect(judge.refuses(APP, 'shop.tunnelled')).toBe(false)
    world.list = []
    world.kinds.set(APP, 'nym')
    expect(judge.refuses(APP, 'shop.tunnelled')).toBe(false)
  })
})

describe('what a refusal leaves behind', () => {
  it('is one line naming the domain and why, and no host, at most a few a minute', () => {
    const world = worldOf(viaProxy)
    const judge = judgeOf(world)
    for (let count = 0; count < FENCED_LOADS_LOGGED_PER_MINUTE + 3; count += 1) judge.refuses(APP, `host${String(count)}.tunnelled`)
    expect(world.lines).toHaveLength(FENCED_LOADS_LOGGED_PER_MINUTE)
    expect(world.lines[0]).toBe('[route] an app\'s request for a name under .tunnelled was refused: its route is not the proxy the domain was found for')
    expect(world.lines.join('\n')).not.toContain('host0')
  })

  it('says a tunnel integration and a switched-off domain in their own words', () => {
    const world = worldOf(viaTunnel, found('.tunnelled', { kind: 'socks5', address: PROXY }, 'off'))
    const judge = judgeOf(world)
    judge.refuses(APP, 'a.hidden')
    judge.refuses(APP, 'a.tunnelled')
    expect(world.lines).toEqual([
      '[route] an app\'s request for a name under .hidden was refused: its route is not the tunnel integration the domain was found for',
      '[route] an app\'s request for a name under .tunnelled was refused: the domain is switched off'
    ])
  })
})
