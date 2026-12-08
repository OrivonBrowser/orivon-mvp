import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { installed, seeded } from '../../integrations/tests/support.js'
import { localNodeNames } from '../local-node-names.js'

const none = (): undefined => undefined
const titles: Readonly<Record<string, string>> = { ALPHA_0_1: 'Alpha', BETA_0_1: 'Beta' }
const titleOf = (code: string): string | undefined => titles[code]

const node = (id: string, codes: readonly string[], local: boolean | undefined = true): Integration => ({ type: 'network-node', id, name: `${id} node`, codes, ...(local === undefined ? {} : { local }) }) as unknown as Integration

describe('the names of the nodes that run on this computer', () => {
  it('are none when no installed node says it runs here', () => {
    expect(localNodeNames(seeded(installed(node('far', ['ALPHA_0_1'], false), 'ALPHA_0_1')), none, titleOf)).toEqual([])
    expect(localNodeNames(seeded(installed(node('far', ['ALPHA_0_1'], undefined), 'ALPHA_0_1')), none, titleOf)).toEqual([])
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
