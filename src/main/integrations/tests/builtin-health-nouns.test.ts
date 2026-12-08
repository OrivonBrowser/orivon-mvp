import { describe, expect, it } from 'vitest'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { nounFor } from '../builtin-health.js'
import { officialWaitWords } from './official-wait-words.test-helpers.js'

const noun = (code: string): string => nounFor(code, officialWaitWords)

describe('what a person looks for to meet a use of a code', () => {
  it('is the words of the module that defines the code, without the "your" that completes "Asking your ...", for every official module', () => {
    for (const module of OFFICIAL_MODULES) {
      expect(noun(module.code), module.code).toBe(module.waitWords.replace(/^your /, ''))
    }
  })

  it('reads a code with a profile as the module that defines it', () => {
    expect(noun('ETH_NET_0_1_READONLY')).toBe('Ethereum node')
    expect(noun('NAMES_0_2_READONLY')).toBe('name resolver')
  })

  it('keeps the words a person met before the module gave them, but for two codes whose module words differ', () => {
    expect(noun('ETH_NET_0_1')).toBe('Ethereum node')
    expect(noun('BTC_NET_0_1')).toBe('Bitcoin node')
    expect(noun('BOLTZ_NET_0_1')).toBe('Boltz node')
    expect(noun('THORNODE_NET_0_1')).toBe('THORChain node')
    expect(noun('ETH_0_1')).toBe('Ethereum wallet')
    expect(noun('BTC_0_1')).toBe('Bitcoin wallet')
    expect(noun('IPFS_0_3')).toBe('IPFS node')
    expect(noun('SWARM_0_3')).toBe('Swarm node')
    expect(noun('NAMES_0_3')).toBe('name resolver')
    expect(noun('WEB3_SCORE_0_1')).toBe('Web3 Score provider')
    expect(noun('ETH_PRICE_0_1')).toBe('Ether price source')
    expect(noun('BTC_PRICE_0_1')).toBe('Bitcoin price source')
    // The two that read otherwise now: the module's own words.
    expect(noun('LLM_0_1')).toBe('AI model')
    expect(noun('CRYPTO_ACCESS_0_1')).toBe('browser')
  })

  it('names a code no module defines by the code', () => {
    expect(noun('XMR_0_1')).toBe('provider of XMR_0_1')
    expect(noun('XMR_0_1_READONLY')).toBe('provider of XMR_0_1_READONLY')
  })
})
