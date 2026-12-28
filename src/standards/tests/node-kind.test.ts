import { describe, expect, it } from 'vitest'
import { NODE_KINDS, nodeKindOf } from '../module-format.js'
import type { StandardModule } from '../module-format.js'
import { OFFICIAL_MODULES } from '../official/index.js'
import { validateModule } from '../validate-module.js'
import { moduleJson } from './module-fixture.js'

type Json = Record<string, any>

function errorsOf (mutate: (module: Json) => void): string {
  const module = moduleJson()
  mutate(module)
  const result = validateModule(module)
  expect(result.ok).toBe(false)
  return result.ok ? '' : result.errors.join('\n')
}

describe('a network node module\'s node kind', () => {
  it('is price, network, chain, model or other', () => {
    expect([...NODE_KINDS]).toEqual(['price', 'network', 'chain', 'model', 'other'])
  })

  it.each(NODE_KINDS)('accepts %s on a module of kind network-node', (nodeKind) => {
    const module = moduleJson()
    module.nodeKind = nodeKind
    const result = validateModule(module)
    expect(result.ok).toBe(true)
    if (result.ok) expect(nodeKindOf(result.module)).toBe(nodeKind)
  })

  it('reads as other when the module says nothing', () => {
    const result = validateModule(moduleJson())
    expect(result.ok && nodeKindOf(result.module)).toBe('other')
  })

  it.each([['an unknown word', 'oracle'], ['upper case', 'Price'], ['an empty string', ''], ['a number', 3], ['null', null], ['a list', ['price']]])('refuses %s', (_what, nodeKind) => {
    expect(errorsOf((module) => { module.nodeKind = nodeKind })).toContain('nodeKind: must be one of price, network, chain, model, other')
  })

  it('is refused on a module that is not of kind network-node', () => {
    expect(errorsOf((module) => { module.kind = 'crypto'; module.nodeKind = 'price' })).toContain('nodeKind: only a module of kind "network-node" has a node kind')
  })

  it('does not change what a group means, so no earlier grant is moved by it', async () => {
    const { redefinedGroups } = await import('../module-diff.js')
    const before = moduleJson() as unknown as StandardModule
    expect(redefinedGroups(before, { ...before, nodeKind: 'chain' })).toEqual([])
  })
})

describe('the official network nodes', () => {
  const kinds: Record<string, string> = {
    ETH_PRICE_0_1: 'price',
    BTC_PRICE_0_1: 'price',
    IPFS_0_1: 'network',
    IPFS_0_2: 'network',
    IPFS_0_3: 'network',
    SWARM_0_1: 'network',
    SWARM_0_2: 'network',
    SWARM_0_3: 'network',
    SWARM_0_4: 'network',
    ETHFS_0_1: 'network',
    ETH_NET_0_1: 'chain',
    BTC_NET_0_1: 'chain',
    GNOSIS_NET_0_1: 'chain',
    THORNODE_NET_0_1: 'chain',
    SEPOLIA_NET_0_1: 'chain',
    HOODI_NET_0_1: 'chain',
    LLM_0_1: 'model',
    BOLTZ_NET_0_1: 'other',
    PINNING_0_1: 'other'
  }

  it('each say which kind of node they are', () => {
    const actual = Object.fromEntries(OFFICIAL_MODULES.filter((module) => module.kind === 'network-node').map((module) => [module.code, nodeKindOf(module)]))
    expect(actual).toEqual(kinds)
  })

  it('say so in the file, not by leaving it out: every network node carries the field', () => {
    for (const module of OFFICIAL_MODULES.filter((candidate) => candidate.kind === 'network-node')) {
      expect(module.nodeKind, module.code).toBe(kinds[module.code])
    }
  })
})
