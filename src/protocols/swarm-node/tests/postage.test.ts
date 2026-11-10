import { describe, expect, it } from 'vitest'
import { getAddress } from 'viem'
import { keccak_256 } from '@noble/hashes/sha3.js'
import {
  GNOSIS_CHAIN_ID, POSTAGE_BUCKET_DEPTH, POSTAGE_STAMP_ADDRESS, SELECTORS, XBZZ_TOKEN_ADDRESS,
  balanceOfCall, planCost, readApprove, readCreateBatch, readIncreaseDepth, readTopUp, selectorOf
} from '../postage.js'

const bytes = (text: string): Uint8Array => Uint8Array.from(Buffer.from(text.replace(/^0x/, ''), 'hex'))
const word = (text: string): string => text.replace(/^0x/, '').padStart(64, '0')

describe('what the node pays with, pinned to the node\'s own constants', () => {
  it('uses the contracts the node names: the postage stamp (ant-chain lib.rs 86) and xBZZ (lib.rs 89)', () => {
    expect(getAddress(POSTAGE_STAMP_ADDRESS)).toBe('0x45a1502382541Cd610CC9068e88727426b696293')
    expect(getAddress(XBZZ_TOKEN_ADDRESS)).toBe('0xdBF3Ea6F5beE45c02255B2c26a16F300502F68da')
    expect(POSTAGE_STAMP_ADDRESS).toBe(POSTAGE_STAMP_ADDRESS.toLowerCase())
    expect(XBZZ_TOKEN_ADDRESS).toBe(XBZZ_TOKEN_ADDRESS.toLowerCase())
  })

  it('signs for Gnosis Chain (tx.rs 34) and gives every batch a bucket depth of 16 (funding.rs 40)', () => {
    expect(GNOSIS_CHAIN_ID).toBe(100n)
    expect(POSTAGE_BUCKET_DEPTH).toBe(16)
  })

  it('makes the four calls the node builds (tx.rs 293, 326, 341, 351) and no others', () => {
    const selector = (signature: string): string => Buffer.from(keccak_256(Buffer.from(signature))).subarray(0, 4).toString('hex')
    expect(SELECTORS).toEqual({
      approve: selector('approve(address,uint256)'),
      createBatch: selector('createBatch(address,uint256,uint8,uint8,bytes32,bool)'),
      topUp: selector('topUp(bytes32,uint256)'),
      increaseDepth: selector('increaseDepth(bytes32,uint8)'),
      balanceOf: selector('balanceOf(address)')
    })
  })
})

describe('reading calldata', () => {
  const owner = `0x${'ab'.repeat(20)}`
  const batch = 'cd'.repeat(32)
  const create = `0x${SELECTORS.createBatch}${word(owner)}${word('3b9aca00')}${word('14')}${word('10')}${'07'.repeat(32)}${word('1')}`

  it('reads createBatch, approve, topUp and increaseDepth when they are exactly the call', () => {
    expect(readCreateBatch(bytes(create))).toEqual({ owner, amountPerChunk: 1_000_000_000n, depth: 20, bucketDepth: 16, immutable: true })
    expect(readApprove(bytes(`0x${SELECTORS.approve}${word(POSTAGE_STAMP_ADDRESS)}${word('ff')}`))).toEqual({ spender: POSTAGE_STAMP_ADDRESS, amount: 255n })
    expect(readTopUp(bytes(`0x${SELECTORS.topUp}${batch}${word('9')}`))).toEqual({ batchId: batch, amountPerChunk: 9n })
    expect(readIncreaseDepth(bytes(`0x${SELECTORS.increaseDepth}${batch}${word('16')}`))).toEqual({ batchId: batch, depth: 22 })
  })

  it('reads an amount of any size, and nothing else out of range', () => {
    const max = 'ff'.repeat(32)
    expect(readApprove(bytes(`0x${SELECTORS.approve}${word(POSTAGE_STAMP_ADDRESS)}${max}`))?.amount).toBe((1n << 256n) - 1n)
  })

  it('reads nothing from a call with a byte missing or over, or an argument wider than its type', () => {
    expect(readCreateBatch(bytes(create.slice(0, -2)))).toBeNull()
    expect(readCreateBatch(bytes(`${create}00`))).toBeNull()
    expect(readCreateBatch(bytes(create.replace(`${SELECTORS.createBatch}000000000000000000000000`, `${SELECTORS.createBatch}010000000000000000000000`)))).toBeNull()
    expect(readCreateBatch(bytes(create.replace(word('14'), `01${'00'.repeat(31)}`)))).toBeNull()
    expect(readCreateBatch(bytes(create.replace(/0{63}1$/, `${'0'.repeat(62)}02`)))).toBeNull()
    expect(readApprove(bytes(`0x${SELECTORS.approve}${word(POSTAGE_STAMP_ADDRESS)}`))).toBeNull()
    expect(readIncreaseDepth(bytes(`0x${SELECTORS.increaseDepth}${batch}${'01'.padEnd(64, '0')}`))).toBeNull()
  })

  it('reads nothing from another selector, and names the selector of any data', () => {
    expect(readApprove(bytes(create))).toBeNull()
    expect(readTopUp(bytes(create))).toBeNull()
    expect(selectorOf(bytes(create))).toBe(SELECTORS.createBatch)
    expect(selectorOf(bytes('0x010203'))).toBeUndefined()
  })

  it('costs a plan the amount of every chunk, 2^depth of them, and asks the chain for a balance by address', () => {
    expect(planCost(3n, 17)).toBe(3n * 131_072n)
    expect(Buffer.from(balanceOfCall('0xAB' + 'cd'.repeat(19))).toString('hex')).toBe(`${SELECTORS.balanceOf}${word('abcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd')}`)
  })
})
