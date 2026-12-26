// The forms of a request that libraries send beside the plain one, which the wallets before this one take.
import { describe, expect, it } from 'vitest'
import { planRequest } from '../eip1193.js'
import { matchingLogs } from '../eip1193-reads.js'

const ADDRESS = `0x${'11'.repeat(20)}`
const OTHER = `0x${'22'.repeat(20)}`
const HASH = `0x${'ab'.repeat(32)}`
const MAINNET_PLAN = (method: string, params?: unknown): unknown => planRequest({ method, params }, 1)
const code = (method: string, params?: unknown): unknown => {
  try { MAINNET_PLAN(method, params) } catch (error) { return (error as { code?: unknown }).code }
  return 'planned'
}

const TYPED = { types: { EIP712Domain: [{ name: 'name', type: 'string' }], Mail: [{ name: 'to', type: 'Person' }], Person: [{ name: 'name', type: 'string' }] }, primaryType: 'Mail', domain: { name: 'x' }, message: { to: { name: 'bob' } } }

describe('personal_sign as libraries send it', () => {
  it('reads an address first as the two swapped, and leaves a password unread', () => {
    const plain = MAINNET_PLAN('personal_sign', ['0x6869', ADDRESS])
    expect(MAINNET_PLAN('personal_sign', [ADDRESS, '0x6869'])).toEqual(plain)
    expect(MAINNET_PLAN('personal_sign', ['0x6869', ADDRESS, 'password'])).toEqual(plain)
  })
})

describe('the older forms of typed data', () => {
  it.each(['eth_signTypedData', 'eth_signTypedData_v3'])('%s is signed when version 4 hashes the same', (method) => {
    expect(MAINNET_PLAN(method, [ADDRESS, TYPED])).toEqual({ kind: 'sign-typed', address: ADDRESS, typedData: JSON.stringify(TYPED) })
  })

  it('is refused when the two versions would sign another hash, and in the first form of all', () => {
    const list = { ...TYPED, types: { ...TYPED.types, Mail: [{ name: 'to', type: 'Person[]' }] }, message: { to: [{ name: 'bob' }] } }
    for (const data of [list, { ...TYPED, message: { to: null } }, { ...TYPED, message: {} }]) expect(code('eth_signTypedData_v3', [ADDRESS, data])).toBe(4200)
    expect(code('eth_signTypedData', [[{ type: 'string', name: 'a', value: 'b' }], ADDRESS])).toBe(4200)
  })
})

describe('a transaction as libraries build it', () => {
  it('is signed without its access list, and its gas counted again when the list names something', () => {
    const sent = MAINNET_PLAN('eth_sendTransaction', [{ to: OTHER, gas: '0x5208', type: '0x1', accessList: [{ address: OTHER, storageKeys: [HASH] }] }])
    expect(sent).toMatchObject({ kind: 'send', transaction: { to: OTHER } })
    expect((sent as { transaction: object }).transaction).not.toHaveProperty('gas')
    expect(MAINNET_PLAN('eth_sendTransaction', [{ to: OTHER, gas: '0x5208', accessList: [] }])).toMatchObject({ transaction: { gas: 0x5208 } })
  })

  it('takes data and input that differ only in case, and an empty third parameter of a call', () => {
    expect(code('eth_sendTransaction', [{ to: OTHER, data: '0xAB', input: '0xab' }])).toBe('planned')
    expect(code('eth_call', [{ to: OTHER }, 'latest', {}])).toBe('planned')
    expect(code('eth_estimateGas', [{ to: OTHER }, 'latest', {}])).toBe('planned')
  })
})

describe('logs a node may answer more of than asked', () => {
  it('keeps the logs of the block and of one of the topics asked for', () => {
    const log = (topic: string, blockHash: string): unknown => ({ topics: [topic], blockHash })
    const other = `0x${'cd'.repeat(32)}`
    expect(matchingLogs({ blockHash: HASH, topicChoices: [[HASH]] }, [log(HASH, HASH), log(other, HASH), log(HASH, other)])).toEqual([log(HASH, HASH)])
  })
})
