import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { builtIn, installed, seeded } from '../../integrations/tests/support.js'
import { localNodeNames, networkNodeRuns } from '../local-node-names.js'

const none = (): undefined => undefined
const titles: Readonly<Record<string, string>> = { ALPHA_0_1: 'Alpha', BETA_0_1: 'Beta' }
const titleOf = (code: string): string | undefined => titles[code]

const node = (id: string, codes: readonly string[], local: boolean | 'unsaid' = true): Integration => ({ type: 'network-node', id, name: `${id} node`, codes, ...(local === 'unsaid' ? {} : { local }) }) as unknown as Integration

describe('the names of the nodes that run on this computer', () => {
  it('are none when no installed node says it runs here', () => {
    expect(localNodeNames(seeded(installed(node('far', ['ALPHA_0_1'], false), 'ALPHA_0_1')), none, titleOf)).toEqual([])
    expect(localNodeNames(seeded(installed(node('far', ['ALPHA_0_1'], 'unsaid'), 'ALPHA_0_1')), none, titleOf)).toEqual([])
    expect(localNodeNames([], none, titleOf)).toEqual([])
  })

  it('name each node by the module of the first code it answers, once however many codes it has rows for', () => {
    const near = node('near', ['ALPHA_0_1', 'ALPHA_0_2'])
    const rows = seeded(installed(near, 'ALPHA_0_1'), installed(near, 'ALPHA_0_2'), installed(node('other', ['BETA_0_1']), 'BETA_0_1'))
    expect(localNodeNames(rows, none, titleOf)).toEqual(['Alpha', 'Beta'])
  })

  it('name a node by its own name when no module of the browser describes its code', () => {
    expect(localNodeNames(seeded(installed(node('mine', ['GAMMA_0_1']), 'GAMMA_0_1')), none, titleOf)).toEqual(['mine node'])
  })

  it('leave out a node Orivon turned off', () => {
    const rows = seeded(installed(node('near', ['ALPHA_0_1']), 'ALPHA_0_1'), installed(node('other', ['BETA_0_1']), 'BETA_0_1'))
    expect(localNodeNames(rows, (entry) => entry.key === 'ALPHA_0_1' ? 'It was withdrawn.' : undefined, titleOf)).toEqual(['Beta'])
  })
})

describe('whether a network node runs, which the setting for the nodes decides the route of', () => {
  const remote = (): ReturnType<typeof seeded> => seeded(installed(node('far', ['ALPHA_0_1'], false), 'ALPHA_0_1'))

  it('is so for an installed node whether or not it says it runs on this computer', () => {
    expect(networkNodeRuns(remote(), none)).toBe(true)
    expect(networkNodeRuns(seeded(installed(node('far', ['ALPHA_0_1'], 'unsaid'), 'ALPHA_0_1')), none)).toBe(true)
    expect(networkNodeRuns(seeded(installed(node('close', ['ALPHA_0_1']), 'ALPHA_0_1')), none)).toBe(true)
  })

  it('is so for a built-in node that runs a bundle, though no node declares it runs here', () => {
    const hosted = { origin: 'https://chain.browser.invalid', declaration: node('chain', ['ALPHA_0_1'], 'unsaid'), declarationHash: 'a'.repeat(64) }
    const rows = seeded(builtIn('chain', 'network-node', 'ALPHA_0_1', { hosted }))
    expect(networkNodeRuns(rows, none)).toBe(true)
    expect(localNodeNames(rows, none, titleOf)).toEqual([])
  })

  it('is not so with no row, with rows of another type, for a row that runs no host, for a node Orivon turned off, or for a node that is off', () => {
    expect(networkNodeRuns([], none)).toBe(false)
    expect(networkNodeRuns(seeded(installed({ type: 'crypto', id: 'coin', name: 'Coin', codes: ['ALPHA_0_1'] } as Integration, 'ALPHA_0_1')), none)).toBe(false)
    expect(networkNodeRuns(seeded(builtIn('chain', 'network-node', 'ALPHA_0_1')), none)).toBe(false)
    expect(networkNodeRuns(remote(), () => 'It was withdrawn.')).toBe(false)
    expect(networkNodeRuns(remote().map((entry) => ({ ...entry, state: 'off' as const })), none)).toBe(false)
  })
})
