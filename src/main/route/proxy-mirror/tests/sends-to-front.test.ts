// `sendsToFront` is the TypeScript of the composed script's own test of a host, so that the fence can ask what the script a session
// was last set to does with a host. Held equal to the script, run in a context of its own, on every spelling a random walk finds.

import { describe, expect, it } from 'vitest'
import { pathInSets } from '../../../../protocols/name-router.js'
import type { NameRouting } from '../name-routing.js'
import { leftToComputer, sendsToFront } from '../name-routing.js'
import { DIRECT_BASE, FRONT, routing, runComposed } from './name-script.test-helpers.js'

const DEVELOPER = ['clipboardprobe.eth', 'thelounge.orivonstack.eth']

const ROUTINGS: ReadonlyArray<readonly [string, NameRouting]> = [
  ['the built-in names on the front', routing()],
  ['developer hosts under a suffix on the front', routing({ developerHosts: DEVELOPER })],
  ['developer hosts under a suffix the table keeps off the integration path', routing({ integration: ['orv'], developerHosts: DEVELOPER })],
  ['developer hosts with every other name on the front, the engine keeping .eth', routing({ other: 'integration', engine: ['eth'], integration: ['orv'], developerHosts: DEVELOPER })],
  ['the built-in names off the integration path', routing({ integration: ['orv'] })],
  ['every other name on the front, the engine keeping .com', routing({ other: 'integration', engine: ['com'], integration: ['orv', 'sol'] })],
  ['every other name on the front, the built-in names off it', routing({ other: 'integration', integration: ['orv'], engine: ['com'] })],
  ['nothing on the front', routing({ integration: [], engine: [] })]
]

const LABELS = ['eth', 'ETH', 'Orv', 'orv', 'orivon', 'ox', 'sub', 'sol', 'com', 'x-y', 'a', '0x', '0xZ', '1', '12', '-', '', '', 'K', 'ėth', 'café']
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

/** The full stops of other scripts, which a browser's URL parser reads as a dot and the router folds to one. */
const OTHER_STOPS = ['\u3002', '\uff0e', '\uff61']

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

    it.each(['vitalik.eth', 'vitalik.eth.', 'a.b.orv', 'a..orv', 'a.orv..b', 'ORIVON', 'x.orivon', 'x.ox', 'x.sub.ox', 'x.sol', 'x.com', 'x.nothing', 'localhost', '10.0.0.1', '[::1]', '::1', 'a.0x7f', ''])('says what the script says for %j', (host) => {
      expect(sends(host)).toBe(answer('https://x/', host) === FRONT)
    })
  })

  describe.each(ROUTINGS)('the full stops of other scripts, under %s', (_, under) => {
    const { answer } = runComposed(DIRECT_BASE, under)
    const sends = sendsToFront(under)
    const left = leftToComputer(under)
    const paths = { integration: under.integration, engine: under.engine, other: under.other }

    it.each(OTHER_STOPS)('read as a dot by the script, the fence and the check, as the router reads %j', (stop) => {
      const spellings = [`vitalik${stop}eth`, `vitalik${stop}eth${stop}`, `vitalik.eth${stop}${stop}`, `a${stop}${stop}eth`, `a${stop}b.orv${stop}`, `x${stop}ox`, `x.sub${stop}ox`, `x${stop}com`, `x${stop}0x7f`, `x${stop}12`, `localhost${stop}`, `${stop}eth`, `eth${stop}`, `ETH${stop}`, `x${stop}orivon${stop}`]
      for (const host of spellings) {
        const dotted = host.split(stop).join('.')
        expect(sends(host), JSON.stringify(host)).toBe(sends(dotted))
        expect(answer('https://x/', host), JSON.stringify(host)).toBe(answer('https://x/', dotted))
        expect(left(host), JSON.stringify(host)).toBe(left(dotted))
        expect(pathInSets(paths, host) === 'integration', JSON.stringify(host)).toBe(pathInSets(paths, dotted) === 'integration')
      }
    })

    // Every one of the 65536 code units, through the script four ways: about two seconds on an idle machine, so it gets a bound of its own.
    it('reads every code unit alone between two labels as the router does: a dot for the script, the fence and the check exactly when it is one for the router', () => {
      const dotted = pathInSets(paths, 'vitalik.eth') === 'integration'
      for (let code = 0; code < 0x10000; code += 1) {
        const host = `vitalik${String.fromCharCode(code)}eth`
        const stop = code === 0x2e || OTHER_STOPS.includes(String.fromCharCode(code))
        const router = pathInSets(paths, host) === 'integration'
        expect(router, code.toString(16)).toBe(stop ? dotted : false)
        expect(sends(host), code.toString(16)).toBe(stop ? sends('vitalik.eth') : false)
        expect(answer('https://x/', host) === FRONT, code.toString(16)).toBe(sends(host))
        expect(left(host), code.toString(16)).toBe(stop ? left('vitalik.eth') : true)
      }
    }, 30_000)
  })

  it('sends a host to the front only when its list holds the label, so a name the launch maps but the table keeps off the integration path is not sent there', () => {
    expect(sendsToFront(routing({ integration: ['orv'] }))('vitalik.eth')).toBe(false)
    expect(sendsToFront(routing())('vitalik.eth')).toBe(true)
    expect(sendsToFront(routing({ integration: ['orv'] }))('x.orv')).toBe(true)
  })
})
