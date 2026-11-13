import { hexToBytes } from '@noble/hashes/utils.js'
import { serializeTransaction } from 'viem'
import type { TransactionSerializable } from 'viem'
import { describe, expect, it } from 'vitest'
import { ethPayload } from '../../sign-payloads/eth.js'
import { nativeAmount, nativeFee } from '../eth-known.js'
import { checkWords, groupedGas, readSeriesTotals } from '../series-reading.js'

const FROM = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const TO = '0x7777777777777777777777777777777777777777'
const CAP = 3_000_000_000n

function payload (nonce: number, extra: Partial<TransactionSerializable> = {}): Uint8Array {
  const body = { type: 'eip1559', chainId: 1, nonce, to: TO, gas: 100_000n, maxFeePerGas: CAP, maxPriorityFeePerGas: 1_000_000_000n, value: 0n, ...extra } as TransactionSerializable
  return ethPayload('eth-transaction', hexToBytes(serializeTransaction(body).slice(2)))
}

const rowOf = (rows: ReadonlyArray<{ readonly label: string, readonly value: string }> | undefined, label: string): string | undefined => rows?.find((row) => row.label === label)?.value

describe('the totals of a series', () => {
  it('sums the gas, the fee at each cap and the amounts, and says the most the series can cost', () => {
    const totals = readSeriesTotals([payload(4), payload(5, { value: 10n ** 17n, gas: 21_000n })], FROM)
    expect(rowOf(totals?.rows, 'Network')).toBe('Ethereum (1)')
    expect(rowOf(totals?.rows, 'From')).toBe(FROM)
    expect(rowOf(totals?.rows, 'Steps')).toBe('2')
    expect(rowOf(totals?.rows, 'Gas')).toBe('up to 121,000 in all')
    expect(rowOf(totals?.rows, 'Amount')).toBe(nativeAmount(1, 10n ** 17n))
    expect(rowOf(totals?.rows, 'Fee')).toBe(`up to ${nativeFee(1, 121_000n * CAP)} in all`)
    expect(rowOf(totals?.rows, 'Most it can cost')).toBe(nativeFee(1, 121_000n * CAP + 10n ** 17n))
    expect(rowOf(totals?.rows, 'Nonces')).toBe('4 to 5')
    expect(totals?.mostWei).toBe(121_000n * CAP + 10n ** 17n)
  })

  it('names a single nonce, and leaves out an amount of nothing', () => {
    const totals = readSeriesTotals([payload(9)], FROM)
    expect(rowOf(totals?.rows, 'Nonces')).toBe('9')
    expect(rowOf(totals?.rows, 'Amount')).toBeUndefined()
  })

  it('says a rollup charges for data on top of the fee, which the most it can cost leaves out', () => {
    const totals = readSeriesTotals([payload(0, { chainId: 10 })], FROM)
    expect(rowOf(totals?.rows, 'Data fee')).toMatch(/^Extra: this network charges for the data/)
    expect(rowOf(totals?.rows, 'Fee')).toMatch(/ in all for gas$/)
  })

  it('reads nothing of transactions on two chains, nonces that do not follow one another, or bytes that are not a transaction', () => {
    expect(readSeriesTotals([payload(0), payload(1, { chainId: 10 })], FROM)).toBeNull()
    expect(readSeriesTotals([payload(0), payload(2)], FROM)).toBeNull()
    expect(readSeriesTotals([payload(0), Uint8Array.of(2, 1, 2, 3)], FROM)).toBeNull()
    expect(readSeriesTotals([], FROM)).toBeNull()
  })
})

describe('the words of a condition', () => {
  const word = (hex: string): Uint8Array => hexToBytes(hex.padStart(64, '0'))
  const call = (selector: string): Uint8Array => hexToBytes(`${selector}${'00'.repeat(32)}`)
  const check = (selector: string, result: Uint8Array) => ({ to: TO, data: call(selector), result })

  it('names a known read by its signature, the contract by its short form, and the signer\'s own address as yours', () => {
    expect(checkWords(check('6352211e', word(FROM.slice(2))), FROM)).toBe('Sent only if ownerOf(uint256) on 0x7777...7777 still answers your address, 0x9858...da94')
  })

  it('reads a word with an empty high half as a number, written with its separators', () => {
    expect(checkWords(check('70a08231', word((1_000_000_000).toString(16))), FROM)).toBe('Sent only if balanceOf(address) on 0x7777...7777 still answers 1,000,000,000')
  })

  it('reads another twenty bytes as an address, and a longer word and a longer answer as bytes', () => {
    expect(checkWords(check('6352211e', word('1111111111111111111111111111111111111111')), FROM)).toBe('Sent only if ownerOf(uint256) on 0x7777...7777 still answers the address 0x1111...1111')
    expect(checkWords(check('70a08231', hexToBytes(`ff${'00'.repeat(31)}`)), FROM)).toBe('Sent only if balanceOf(address) on 0x7777...7777 still answers 0xff00...0000')
    expect(checkWords(check('70a08231', hexToBytes('00'.repeat(96))), FROM)).toBe('Sent only if balanceOf(address) on 0x7777...7777 still answers 0x0000...0000 (96 bytes)')
  })

  it('names a read it does not know by its selector, and an empty answer as nothing', () => {
    expect(checkWords(check('12345678', new Uint8Array()), FROM)).toBe('Sent only if the call 0x12345678 on 0x7777...7777 still answers nothing')
  })

  it('writes a gas limit with separators', () => {
    expect([groupedGas(21_000), groupedGas(30_000_000n)]).toEqual(['21,000', '30,000,000'])
  })
})
