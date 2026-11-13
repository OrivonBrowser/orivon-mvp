// `sendsToFront` is the TypeScript of the composed script's own test of a host, so that the fence can ask what the script a session
// was last set to does with a host. Held equal to the script, run in a context of its own, on every spelling a random walk finds.

import { describe, expect, it } from 'vitest'
import type { NameRouting } from '../name-routing.js'
import { sendsToFront } from '../name-routing.js'
import { DIRECT_BASE, FRONT, routing, runComposed } from './name-script.test-helpers.js'

const DEVELOPER = ['clipboardprobe.eth', 'thelounge.orivonstack.eth']

const ROUTINGS: ReadonlyArray<readonly [string, NameRouting]> = [
  ['the launch names on the front', routing()],
  ['developer hosts under a suffix on the front', routing({ developerHosts: DEVELOPER })],
  ['developer hosts under a suffix the table keeps off the integration path, the launch names left direct', routing({ integration: ['orv'], developerHosts: DEVELOPER })],
  ['developer hosts with every other name on the front, the engine keeping .eth', routing({ other: 'integration', engine: ['eth'], integration: ['orv'], launchHeld: [], developerHosts: DEVELOPER })],
  ['the launch names off the integration path, left direct', routing({ integration: ['orv'] })],
  ['every other name on the front, the engine keeping .com', routing({ other: 'integration', engine: ['com'], integration: ['orv', 'sol'], launchHeld: ['eth', 'orivon'] })],
  ['every other name on the front, the launch names left direct', routing({ other: 'integration', integration: ['orv'], engine: ['com'] })],
  ['a launch suffix of two labels', routing({ launchHeld: ['eth', 'lnr.og'], integration: ['orv'] })],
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

/** `name` with every other letter capitalised. */
const alternating = (name: string): string => [...name].map((letter, at) => at % 2 === 0 ? letter.toUpperCase() : letter).join('')

describe('what the fence asks of the script a session holds', () => {
  describe.each(ROUTINGS)('under %s', (_, under) => {
    const { answer } = runComposed(DIRECT_BASE, under)
    const sends = sendsToFront(under)

    it('says what the script says for a developer host in any case, behind another label, with root dots or a port, which only its exact spelling is answered DIRECT for', () => {
      for (const name of DEVELOPER) for (const spelled of [name, name.toUpperCase(), alternating(name)]) for (const prefix of ['', 'x.', '.', '..', 'K.']) for (const tail of ['', '.', '..', '...', '..x', ':8080']) {
        const host = `${prefix}${spelled}${tail}`
        expect(sends(host), JSON.stringify(host)).toBe(answer('https://x/', host) === FRONT)
      }
    })

    it('says what the script says for 20000 spellings, root dots, empty labels, capitals, a port and an address included', () => {
      for (const host of hostsFrom(walker(7), 20_000)) expect(sends(host), JSON.stringify(host)).toBe(answer(`https://x/`, host) === FRONT)
    })

    it.each(['vitalik.eth', 'vitalik.eth.', 'a.b.orv', 'a..orv', 'a.orv..b', 'ORIVON', 'x.orivon', 'x.og', 'x.lnr.og', 'x.sol', 'x.com', 'x.nothing', 'localhost', '10.0.0.1', '[::1]', '::1', 'a.0x7f', ''])('says what the script says for %j', (host) => {
      expect(sends(host)).toBe(answer('https://x/', host) === FRONT)
    })
  })

  it('sends a host to the front only when its list holds the label, so a name the launch maps but the table keeps off the integration path is not sent there', () => {
    expect(sendsToFront(routing({ integration: ['orv'] }))('vitalik.eth')).toBe(false)
    expect(sendsToFront(routing())('vitalik.eth')).toBe(true)
    expect(sendsToFront(routing({ integration: ['orv'] }))('x.orv')).toBe(true)
  })
})
