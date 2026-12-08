import { describe, expect, it } from 'vitest'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { nounFor } from '../builtin-health.js'
import { officialWaitWords } from './official-wait-words.test-helpers.js'

const noun = (code: string): string => nounFor(code, officialWaitWords)

describe('what a person looks for to meet a use of a code', () => {
  it('is the words of the module that defines the code, without the "your" that completes "Asking your ...", for every official module the core does not answer', () => {
    for (const module of OFFICIAL_MODULES.filter((each) => each.coreAnswered !== true)) {
      expect(noun(module.code), module.code).toBe(module.waitWords.replace(/^your /, ''))
    }
  })

  it('is the title of the module, in lower case, for a code the core answers, so no use reads "no browser"', () => {
    const answered = OFFICIAL_MODULES.filter((each) => each.coreAnswered === true)
    expect(answered.length).toBeGreaterThan(0)
    for (const module of answered) {
      expect(noun(module.code), module.code).toBe(module.title.replace(/^[A-Z](?=[a-z])/, (letter) => letter.toLowerCase()))
      expect(noun(module.code), module.code).not.toMatch(/browser/)
    }
    expect(noun('CRYPTO_ACCESS_0_1')).toBe('cryptocurrency support')
  })

  it('reads a code with a profile as the module that defines it', () => {
    expect(noun('ETH_NET_0_1_READONLY')).toBe('Ethereum node')
    expect(noun('NAMES_0_2_READONLY')).toBe('name resolver')
  })

  it('reads each node, wallet, resolver, storage and source as its module words it', () => {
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
    expect(noun('LLM_0_1')).toBe('AI model')
  })

  it('names a code no module defines by the code', () => {
    expect(noun('XMR_0_1')).toBe('provider of XMR_0_1')
    expect(noun('XMR_0_1_READONLY')).toBe('provider of XMR_0_1_READONLY')
  })
})
