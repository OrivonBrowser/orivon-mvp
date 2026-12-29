import { describe, expect, it } from 'vitest'
import type { EthRpcReply } from '../../integration/eth-rpc.js'
import { provenAt } from '../fixture-node.js'

describe('a block the stand-in\'s code and storage answers read as proven at', () => {
  const answer = (provider: 'fixture' | 'helios', over: Record<string, unknown> = {}): EthRpcReply => ({ ok: true, result: '0x6001', answeredBy: { provider, proven: false, ...over } })

  it('makes the fixture\'s answer for code and for storage proven at that block, and changes nothing else about it', () => {
    for (const method of ['eth_getCode', 'eth_getStorageAt']) {
      expect(provenAt(method, answer('fixture'), 256), method).toEqual({ ok: true, result: '0x6001', answeredBy: { provider: 'fixture', proven: true, block: 256 } })
    }
  })

  it('leaves the answer to any other method as it was, proof of nothing', () => {
    for (const method of ['eth_getBalance', 'eth_call', 'eth_getProof', 'eth_getLogs', 'eth_getTransactionCount', 'eth_getBlockByNumber']) {
      expect(provenAt(method, answer('fixture'), 256), method).toEqual(answer('fixture'))
    }
  })

  it('leaves a failure, an answer the light client gave and the answer of a test network as they were', () => {
    const failure: EthRpcReply = { ok: false, failure: 'unavailable', reason: 'no' }
    expect(provenAt('eth_getCode', failure, 256)).toBe(failure)
    const helios = answer('helios', { block: 9 })
    expect(provenAt('eth_getCode', helios, 256)).toBe(helios)
    const sepolia = answer('fixture', { network: 'sepolia' })
    expect(provenAt('eth_getCode', sepolia, 256)).toBe(sepolia)
  })
})
