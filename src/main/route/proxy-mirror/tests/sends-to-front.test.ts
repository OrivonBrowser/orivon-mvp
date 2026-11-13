// `sendsToFront` is the TypeScript of the composed script's own test of a host, so that the fence can ask what the script a session
// was last set to does with a host. Held equal to the script, run in a context of its own, on every spelling a random walk finds.

import { describe, expect, it } from 'vitest'
import type { NameRouting } from '../name-routing.js'
import { sendsToFront } from '../name-routing.js'
import { DIRECT_BASE, FRONT, routing, runComposed } from './name-script.test-helpers.js'

const ROUTINGS: ReadonlyArray<readonly [string, NameRouting]> = [
  ['the launch names on the front', routing()],
  ['the launch names left direct', routing({ launchOnFront: false })],
  ['every other name on the front, the engine keeping .com', routing({ other: 'integration', engine: ['com'], integration: ['orv', 'sol'], launchHeld: ['eth', 'orivon'] })],
  ['every other name on the front, the launch names left direct', routing({ other: 'integration', launchOnFront: false, engine: ['com'] })],
  ['a launch suffix of two labels', routing({ launchHeld: ['eth', 'lnr.og'], integration: ['orv'], launchOnFront: false })],
  ['nothing on the front', routing({ integration: [], launchHeld: [], engine: [] })]
]

const LABELS = ['eth', 'ETH', 'Orv', 'orv', 'orivon', 'og', 'lnr', 'sol', 'com', 'x-y', 'a', '0x', '0xZ', '1', '12', '-', '', '', 'K', 'ėth', 'café']
const TAILS = ['', '', '', '.', '..', '...']

/** A small deterministic generator, so a failure names a host that comes back. */
function walker (seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 2 ** 32
  }
}

function hostsFrom (next: () => number, count: number): string[] {
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T
  return Array.from({ length: count }, () => {
    const labels = Array.from({ length: 1 + Math.floor(next() * 4) }, () => pick(LABELS))
    const host = `${next() < 0.05 ? '.' : ''}${labels.join('.')}${pick(TAILS)}`
    return next() < 0.03 ? `${host}:8080` : next() < 0.03 ? `[${host}]` : host
  })
}

describe('what the fence asks of the script a session holds', () => {
  describe.each(ROUTINGS)('under %s', (_, under) => {
    const { answer } = runComposed(DIRECT_BASE, under)
    const sends = sendsToFront(under)

    it('says what the script says for 20000 spellings, root dots, empty labels, capitals, a port and an address included', () => {
      for (const host of hostsFrom(walker(7), 20_000)) expect(sends(host), JSON.stringify(host)).toBe(answer(`https://x/`, host) === FRONT)
    })

    it.each(['vitalik.eth', 'vitalik.eth.', 'a.b.orv', 'a..orv', 'a.orv..b', 'ORIVON', 'x.orivon', 'x.og', 'x.lnr.og', 'x.sol', 'x.com', 'x.nothing', 'localhost', '10.0.0.1', '[::1]', '::1', 'a.0x7f', ''])('says what the script says for %j', (host) => {
      expect(sends(host)).toBe(answer('https://x/', host) === FRONT)
    })
  })

  it('sends a host to the front only when its list holds the label, so a name the launch maps but the script leaves direct is not sent there', () => {
    expect(sendsToFront(routing({ launchOnFront: false }))('vitalik.eth')).toBe(false)
    expect(sendsToFront(routing({ launchOnFront: true }))('vitalik.eth')).toBe(true)
    expect(sendsToFront(routing({ launchOnFront: false }))('x.orv')).toBe(true)
  })
})
