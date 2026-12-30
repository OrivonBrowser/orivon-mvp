import { describe, expect, it } from 'vitest'
import { cut, differences } from '../unstoppable-endings/cut.mjs'

const uns = (chain: string): { namingService: string, registrationBlockchain: string } => ({ namingService: 'UNS', registrationBlockchain: chain })
const list = (meta: Record<string, { namingService: string, registrationBlockchain: string }>): { tlds: string[], meta: typeof meta } => ({ tlds: Object.keys(meta), meta })

describe('the cut of the endings', () => {
  it('keeps what a chain holds and no DNS serves, sorted, by chain', () => {
    const file = cut(list({ x: uns('POL'), crypto: uns('POL'), bald: uns('BASE'), wif: uns('SOL'), sonic: uns('SONIC'), 888: uns('POL'), udtest: uns('BASE'), guide: uns('POL'), com: { namingService: 'DNS', registrationBlockchain: 'POL' }, eth: { namingService: 'ENS', registrationBlockchain: 'ETH' } }), new Set(['com', 'guide']))
    expect(file).toEqual({ chains: { polygon: ['crypto', 'x'], base: ['bald'], solana: ['wif'], sonic: ['sonic'] }, noAddress: ['888'] })
  })

  it('stops at an ending on a chain the resolver does not read, or one the list says nothing of', () => {
    expect(() => cut(list({ new: uns('TON') }), new Set())).toThrow(/\.new is on TON/)
    expect(() => cut({ tlds: ['lost'], meta: {} }, new Set())).toThrow(/nothing of \.lost/)
  })

  it('tells an ending that came, one that went and one that moved', () => {
    const file = (polygon: string[], base: string[]): Parameters<typeof differences>[0] => ({ chains: { polygon, base }, noAddress: [] })
    expect(differences(file(['a', 'b'], ['c']), file(['a', 'c'], ['d']))).toEqual({ added: ['c', 'd'], gone: ['b', 'c'] })
  })
})
