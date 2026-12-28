import { describe, expect, it } from 'vitest'
import type { Web3ScoreIntegration } from '../../../contracts/index.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { checkItem } from '../item-checks.js'

const registry = createStandardRegistry(OFFICIAL_MODULES as readonly StandardModule[])

describe('checkItem for a Web3 Score provider', () => {
  it.each([
    ['a name under .eth', 'https://scores.example.eth'],
    ['a web address', 'https://score.example'],
    ['an address that is not one Orivon can open', 'not an address']
  ])('adds the provider at %s with nothing read: its scores are read when a lookup asks for one', async (_what, address) => {
    const reads: string[] = []
    const declaration: Web3ScoreIntegration = { type: 'web3-score', id: 'score', name: 'Score', address }
    const checked = await checkItem(declaration, {
      provider: { fetchJson: async (url) => { reads.push(url); throw new Error('a provider is read only when a lookup asks') } },
      conformance: { files: { origin: 'https://score.example', read: async () => undefined }, registry }
    })
    expect(checked).toMatchObject({ ok: true })
    expect(reads).toEqual([])
  })
})
