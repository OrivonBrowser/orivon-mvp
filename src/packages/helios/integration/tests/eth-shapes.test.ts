import { describe, expect, it } from 'vitest'
import { createOfficialRegistry } from '../../../../standards/official/index.js'
import { NET_FUNCTIONS } from '../eth-answers.js'

const registry = createOfficialRegistry()
const ADDRESS = `0x${'11'.repeat(20)}`
const HASH = `0x${'ab'.repeat(32)}`
const BLOOM = `0x${'00'.repeat(256)}`

const TX = {
  type: '0x4', chainId: '0x1', nonce: '0x5', gas: '0x5208', maxFeePerGas: '0x9', maxPriorityFeePerGas: '0x1', gasPrice: '0x7', to: ADDRESS, from: ADDRESS, value: '0x0', input: '0x',
  accessList: [{ address: ADDRESS, storageKeys: [HASH, HASH] }],
  authorizationList: [{ chainId: '0x0', address: ADDRESS, nonce: '0xffffffffffffffff', yParity: '0x1', r: '0x1', s: '0x2' }],
  maxFeePerBlobGas: '0x3', blobVersionedHashes: [HASH], r: '0x1', s: '0x2', v: '0x1', yParity: '0x1',
  hash: HASH, blockHash: HASH, blockNumber: '0x10', transactionIndex: '0x0', blockTimestamp: '0x6553f100'
}
const LOG = { address: ADDRESS, topics: [HASH], data: '0x01', blockHash: HASH, blockNumber: '0x10', blockTimestamp: '0x6553f100', transactionHash: HASH, transactionIndex: '0x0', logIndex: '0x0', removed: false }
const RECEIPT = {
  type: '0x3', status: '0x1', cumulativeGasUsed: '0x5208', logs: [LOG], logsBloom: BLOOM, transactionHash: HASH, transactionIndex: '0x0', blockHash: HASH, blockNumber: '0x10',
  gasUsed: '0x5208', effectiveGasPrice: '0x7', blobGasUsed: '0x20000', blobGasPrice: '0x3', from: ADDRESS, to: null
}
const BLOCK = {
  hash: HASH, parentHash: HASH, sha3Uncles: HASH, miner: ADDRESS, stateRoot: HASH, transactionsRoot: HASH, receiptsRoot: HASH, logsBloom: BLOOM, difficulty: '0x0', number: '0x10',
  gasLimit: '0x1c9c380', gasUsed: '0x5208', timestamp: '0x6553f100', extraData: '0x54', mixHash: HASH, nonce: '0x0000000000000000', baseFeePerGas: '0x7', withdrawalsRoot: HASH,
  blobGasUsed: '0x0', excessBlobGas: '0x1', parentBeaconBlockRoot: HASH, requestsHash: HASH, uncles: [], transactions: [TX], withdrawals: [{ index: '0x1', validatorIndex: '0x2', address: ADDRESS, amount: '0x3' }]
}

const answerOf = (fn: string, result: unknown): unknown => NET_FUNCTIONS[fn]?.answer(result)
const MODULES = ['ETH_NET_0_1', 'SEPOLIA_NET_0_1', 'HOODI_NET_0_1']

const ADDRESS_OF_LIST = `0x${'22'.repeat(20)}`

describe('the answers of a node, as the module declares them', () => {
  it.each([['getBlock', BLOCK], ['getTransaction', TX], ['getTransactionReceipt', RECEIPT], ['getLogs', [LOG]]])('%s keeps every member a node gave, in a shape each Ethereum module accepts', (fn, given) => {
    const answer = answerOf(fn, given)
    for (const code of MODULES) expect(registry.checkResult(code, fn, answer), code).toMatchObject({ ok: true })
  })

  it('keeps the members of a block, its transactions whole beside their hashes', () => {
    const block = answerOf('getBlock', BLOCK) as Record<string, unknown>
    for (const name of Object.keys(BLOCK)) expect(block, name).toHaveProperty(name)
    expect(block['transactions']).toEqual([HASH])
    expect(block['fullTransactions']).toHaveLength(1)
    const [tx] = block['fullTransactions'] as Array<{ accessList: Array<{ storageKeys: Uint8Array }> }>
    expect(tx?.accessList[0]?.storageKeys).toHaveLength(64)
  })

  it('leaves out what a node did not give, and keeps a recipient that is null', () => {
    const bare = { number: '0x1', hash: HASH, parentHash: HASH, timestamp: '0x1', gasLimit: '0x1', gasUsed: '0x1', miner: ADDRESS, transactions: [HASH] }
    expect(Object.keys(answerOf('getBlock', bare) as object).sort()).toEqual(['baseFeePerGas', 'gasLimit', 'gasUsed', 'hash', 'miner', 'number', 'parentHash', 'timestamp', 'transactions'])
    expect(answerOf('getTransactionReceipt', RECEIPT)).toMatchObject({ to: null, from: ADDRESS })
    const { from: _from, to: _to, ...old } = RECEIPT
    expect(answerOf('getTransactionReceipt', old)).not.toHaveProperty('to')
    for (const code of [...MODULES, 'GNOSIS_NET_0_1']) expect(registry.checkResult(code, 'getTransactionReceipt', answerOf('getTransactionReceipt', old)), code).toMatchObject({ ok: true })
  })

  it('asks for whole transactions only when told to, and sends fee history its percentiles', () => {
    expect(NET_FUNCTIONS['getBlock']?.request(['0x1'])).toEqual({ method: 'eth_getBlockByNumber', params: ['0x1', false] })
    expect(NET_FUNCTIONS['getBlock']?.request([HASH, { full: true }])).toEqual({ method: 'eth_getBlockByHash', params: [HASH, true] })
    expect(NET_FUNCTIONS['feeHistory']?.request([2, 'latest'])).toEqual({ method: 'eth_feeHistory', params: ['0x2', 'latest', []] })
  })
})

describe('the list of what a call reads', () => {
  it('is asked with its own method, and answered beside an empty return', () => {
    const request = NET_FUNCTIONS['call']?.request([{ to: ADDRESS_OF_LIST }, 'latest', { accessList: true }])
    expect(request?.method).toBe('eth_createAccessList')
    const answer = NET_FUNCTIONS['call']?.answer({ accessList: [{ address: ADDRESS_OF_LIST, storageKeys: [`0x${'01'.repeat(32)}`] }], gasUsed: '0x5208' })
    expect(answer).toEqual({ data: new Uint8Array(), revert: null, offchainLookup: null, accessList: [{ address: ADDRESS_OF_LIST, storageKeys: new Uint8Array(32).fill(1) }], gasUsed: 21_000 })
  })
})
