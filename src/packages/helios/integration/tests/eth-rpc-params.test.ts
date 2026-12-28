import { describe, expect, it } from 'vitest'
import { ETH_READ_METHODS, ETH_WRITE_METHODS, MAX_CALL_DATA_BYTES, ethRpcRefusal, isProvenMethod } from '../eth-rpc-params.js'

const ADDRESS = '0x00000000000000000000000000000000000000a1'
const HASH = `0x${'ab'.repeat(32)}`

describe('the Ethereum reads a page may ask', () => {
  it('lists every read and no method that changes state', () => {
    expect(ETH_READ_METHODS).toEqual([
      'eth_chainId', 'eth_blockNumber', 'eth_gasPrice', 'eth_maxPriorityFeePerGas', 'eth_getBlockByNumber', 'eth_getBlockByHash', 'eth_getBalance',
      'eth_getTransactionCount', 'eth_getCode', 'eth_getStorageAt', 'eth_call', 'eth_estimateGas', 'eth_createAccessList', 'eth_feeHistory', 'eth_getTransactionByHash',
      'eth_getTransactionReceipt', 'eth_getLogs', 'eth_getProof'
    ])
  })

  it.each(['eth_sendTransaction', 'eth_accounts', 'personal_sign', 'eth_subscribe', 'debug_traceCall', 'toString', '__proto__', ''])('refuses %s', (method) => {
    expect(ethRpcRefusal(method, [])).toMatch(/not an Ethereum read/)
  })

  it('lists the one write apart from the reads, and it is not proven', () => {
    expect(ETH_WRITE_METHODS).toEqual(['eth_sendRawTransaction'])
    expect(ETH_READ_METHODS).not.toContain('eth_sendRawTransaction')
    expect(isProvenMethod('eth_sendRawTransaction')).toBe(false)
  })

  it('accepts a raw transaction of at least a byte and at most 128 KiB, and nothing else for that method', () => {
    expect(MAX_CALL_DATA_BYTES).toBe(128 * 1024)
    expect(ethRpcRefusal('eth_sendRawTransaction', ['0x02f8'])).toBeUndefined()
    expect(ethRpcRefusal('eth_sendRawTransaction', [`0x${'ab'.repeat(MAX_CALL_DATA_BYTES)}`])).toBeUndefined()
    expect(ethRpcRefusal('eth_sendRawTransaction', [`0x${'ab'.repeat(MAX_CALL_DATA_BYTES + 1)}`])).toMatch(/the raw transaction is not valid/)
    for (const bad of ['0x', '', '0x0', '0xzz', '02f8', 12, null, { raw: '0x02' }]) expect(ethRpcRefusal('eth_sendRawTransaction', [bad])).toMatch(/the raw transaction is not valid/)
    expect(ethRpcRefusal('eth_sendRawTransaction', [])).toMatch(/takes 1 to 1 parameters/)
    expect(ethRpcRefusal('eth_sendRawTransaction', ['0x02f8', 'latest'])).toMatch(/takes 1 to 1 parameters/)
  })

  it('accepts a well formed request of each shape', () => {
    expect(ethRpcRefusal('eth_chainId', [])).toBeUndefined()
    expect(ethRpcRefusal('eth_getBalance', [ADDRESS])).toBeUndefined()
    expect(ethRpcRefusal('eth_getBalance', [ADDRESS, 'finalized'])).toBeUndefined()
    expect(ethRpcRefusal('eth_getBalance', [ADDRESS, '0x10'])).toBeUndefined()
    expect(ethRpcRefusal('eth_getBlockByNumber', ['latest', false])).toBeUndefined()
    expect(ethRpcRefusal('eth_getBlockByHash', [HASH, true])).toBeUndefined()
    expect(ethRpcRefusal('eth_getStorageAt', [ADDRESS, '0x0'])).toBeUndefined()
    expect(ethRpcRefusal('eth_call', [{ to: ADDRESS, data: '0x1234', from: ADDRESS, value: '0x0' }, 'latest'])).toBeUndefined()
    expect(ethRpcRefusal('eth_estimateGas', [{ to: ADDRESS }])).toBeUndefined()
    expect(ethRpcRefusal('eth_feeHistory', ['0x4', 'latest', [10, 50]])).toBeUndefined()
    expect(ethRpcRefusal('eth_getTransactionReceipt', [HASH])).toBeUndefined()
    expect(ethRpcRefusal('eth_getProof', [ADDRESS, [HASH], 'latest'])).toBeUndefined()
  })

  it('refuses a wrong number of parameters', () => {
    expect(ethRpcRefusal('eth_chainId', [1])).toMatch(/takes 0 to 0 parameters/)
    expect(ethRpcRefusal('eth_getBalance', [])).toMatch(/takes 1 to 2 parameters/)
    expect(ethRpcRefusal('eth_getBalance', [ADDRESS, 'latest', 'x'])).toMatch(/takes 1 to 2 parameters/)
  })

  it('refuses a method name or a parameter list longer than the host reads, and a transaction field named like an object member', () => {
    expect(ethRpcRefusal('eth_getBalance'.padEnd(2000, 'x'), [])).toMatch(/at most 64 characters/)
    expect(ethRpcRefusal('eth_chainId', new Array<unknown>(9).fill(0))).toMatch(/at most 8 parameters/)
    expect(ethRpcRefusal('eth_call', [JSON.parse(`{ "__proto__": 1, "to": "${ADDRESS}" }`), 'latest'])).toMatch(/the transaction is not valid/)
    expect(ethRpcRefusal('eth_call', [{ constructor: '0x1' }, 'latest'])).toMatch(/the transaction is not valid/)
  })

  it('refuses a parameter of the wrong shape, and names which', () => {
    expect(ethRpcRefusal('eth_getBalance', ['0x12'])).toMatch(/the address is not valid/)
    expect(ethRpcRefusal('eth_getBalance', [ADDRESS, 'pending'])).toMatch(/the block is not valid/)
    expect(ethRpcRefusal('eth_getBalance', [ADDRESS, { blockHash: HASH }])).toMatch(/the block is not valid/)
    expect(ethRpcRefusal('eth_getBalance', [ADDRESS, '0x0001'])).toMatch(/the block is not valid/)
    expect(ethRpcRefusal('eth_getBlockByNumber', ['latest', 'yes'])).toMatch(/full transactions/)
    expect(ethRpcRefusal('eth_getTransactionReceipt', ['0x1234'])).toMatch(/the hash is not valid/)
  })

  it('refuses a call that names a field the host does not simulate, a malformed field, or call data past the limit', () => {
    expect(ethRpcRefusal('eth_call', [{ to: ADDRESS, accessList: [] }])).toMatch(/transaction is not valid/)
    expect(ethRpcRefusal('eth_call', [{ to: 'vitalik.eth' }])).toMatch(/transaction is not valid/)
    expect(ethRpcRefusal('eth_call', [{ to: ADDRESS, data: '0xzz' }])).toMatch(/transaction is not valid/)
    expect(ethRpcRefusal('eth_call', [{ to: ADDRESS, data: `0x${'00'.repeat(128 * 1024)}` }])).toBeUndefined()
    expect(ethRpcRefusal('eth_call', [{ to: ADDRESS, data: `0x${'00'.repeat(128 * 1024 + 1)}` }])).toMatch(/transaction is not valid/)
    expect(ethRpcRefusal('eth_call', [{ to: ADDRESS }, 'latest', { [ADDRESS]: { balance: '0x1' } }])).toMatch(/takes 1 to 2 parameters/)
    expect(ethRpcRefusal('eth_call', [[ADDRESS]])).toMatch(/transaction is not valid/)
  })

  it('bounds a log query: its fields, addresses, topics and what a topic may be', () => {
    expect(ethRpcRefusal('eth_getLogs', [{ fromBlock: '0x1', toBlock: 'latest', address: ADDRESS, topics: [HASH, null, [HASH, HASH]] }])).toBeUndefined()
    expect(ethRpcRefusal('eth_getLogs', [{ blockHash: HASH }])).toBeUndefined()
    expect(ethRpcRefusal('eth_getLogs', [{ blockHash: HASH, fromBlock: '0x1' }])).toMatch(/filter is not valid/)
    expect(ethRpcRefusal('eth_getLogs', [{ address: Array.from({ length: 32 }, () => ADDRESS) }])).toBeUndefined()
    expect(ethRpcRefusal('eth_getLogs', [{ address: Array.from({ length: 33 }, () => ADDRESS) }])).toMatch(/filter is not valid/)
    expect(ethRpcRefusal('eth_getLogs', [{ topics: [HASH, HASH, HASH, HASH] }])).toBeUndefined()
    expect(ethRpcRefusal('eth_getLogs', [{ topics: [HASH, HASH, HASH, HASH, HASH] }])).toMatch(/filter is not valid/)
    expect(ethRpcRefusal('eth_getLogs', [{ topics: [Array.from({ length: 33 }, () => HASH)] }])).toMatch(/filter is not valid/)
    expect(ethRpcRefusal('eth_getLogs', [{ fromBlock: 'pending' }])).toMatch(/filter is not valid/)
    expect(ethRpcRefusal('eth_getLogs', [{ extra: 1 }])).toMatch(/filter is not valid/)
  })

  it('bounds a fee history and a proof', () => {
    expect(ethRpcRefusal('eth_feeHistory', ['0x400', 'latest'])).toBeUndefined()
    expect(ethRpcRefusal('eth_feeHistory', ['0x401', 'latest'])).toMatch(/block count/)
    expect(ethRpcRefusal('eth_feeHistory', ['0x0', 'latest'])).toMatch(/block count/)
    expect(ethRpcRefusal('eth_feeHistory', ['0x4', 'latest', [50, 10]])).toMatch(/percentiles/)
    expect(ethRpcRefusal('eth_getProof', [ADDRESS, Array.from({ length: 33 }, () => HASH)])).toMatch(/storage keys/)
  })

  it('says which methods the light client proves, and not that the others are', () => {
    for (const method of ['eth_getBalance', 'eth_getTransactionCount', 'eth_getCode', 'eth_getStorageAt', 'eth_call', 'eth_getBlockByNumber', 'eth_getLogs']) expect(isProvenMethod(method)).toBe(true)
    for (const method of ['eth_gasPrice', 'eth_maxPriorityFeePerGas', 'eth_feeHistory', 'eth_getProof']) expect(isProvenMethod(method)).toBe(false)
  })
})
