import { describe, expect, it } from 'vitest'
import { bytesToHex, decodeFunctionData, encodeAbiParameters, encodeFunctionResult, hexToBytes, parseAbi } from 'viem'
import { decodeBalancesOf, decodeTransfer, encodeBalanceOf, encodeBalancesOf, encodeTransfer, isTransferTo, MAX_BATCH, MULTICALL3, TRANSFER_TOPIC } from '../eth-token-calls.js'
import { toChecksumAddress, parseAddress } from '../../sign-payloads/eth-address.js'

const TOKEN = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const PAYEE = '0x2222222222222222222222222222222222222222'
const owner = (index: number): string => `0x${index.toString(16).padStart(40, '0')}`
const multicall = parseAbi(['function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)'])
const word = (value: bigint): `0x${string}` => `0x${value.toString(16).padStart(64, '0')}`

describe('Multicall3', () => {
  it('is spelled in EIP-55', () => {
    expect(toChecksumAddress(parseAddress(MULTICALL3) as Uint8Array)).toBe(MULTICALL3)
  })
})

describe('the calldata of a token', () => {
  it('encodes transfer as the standard selector, the recipient and the amount, and reads it back', () => {
    const data = encodeTransfer(PAYEE, 25_000_000n)
    expect(bytesToHex(data.subarray(0, 4))).toBe('0xa9059cbb')
    expect(data.length).toBe(68)
    expect(decodeTransfer(data)).toEqual({ to: PAYEE, amount: 25_000_000n })
  })

  it('reads no other calldata as a transfer', () => {
    const data = encodeTransfer(PAYEE, 1n)
    expect(decodeTransfer(encodeBalanceOf(PAYEE))).toBeNull()
    expect(decodeTransfer(data.subarray(0, 67))).toBeNull()
    expect(decodeTransfer(Uint8Array.from([...data, 0]))).toBeNull()
    const dirty = Uint8Array.from(data)
    dirty[4] = 1
    expect(decodeTransfer(dirty)).toBeNull()
  })

  it('encodes balanceOf as the standard selector and the owner', () => {
    const data = encodeBalanceOf(PAYEE)
    expect(bytesToHex(data.subarray(0, 4))).toBe('0x70a08231')
    expect(data.length).toBe(36)
  })
})

describe('a batch of balances', () => {
  it('asks the token for every owner in one aggregate3 call that may not fail in part', () => {
    const owners = [owner(1), owner(2), owner(3)]
    const data = encodeBalancesOf(TOKEN, owners) as Uint8Array
    const decoded = decodeFunctionData({ abi: multicall, data: bytesToHex(data) })
    const calls = decoded.args[0] as readonly { target: string, allowFailure: boolean, callData: string }[]
    expect(calls.map((call) => call.target.toLowerCase())).toEqual(owners.map(() => TOKEN.toLowerCase()))
    expect(calls.every((call) => !call.allowFailure)).toBe(true)
    expect(calls.map((call) => call.callData)).toEqual(owners.map((one) => bytesToHex(encodeBalanceOf(one))))
  })

  it('refuses an empty list, a list over the bound and a malformed address', () => {
    expect(encodeBalancesOf(TOKEN, [])).toBeNull()
    expect(encodeBalancesOf(TOKEN, Array.from({ length: MAX_BATCH + 1 }, (_, index) => owner(index)))).toBeNull()
    expect(encodeBalancesOf(TOKEN, Array.from({ length: MAX_BATCH }, (_, index) => owner(index)))).not.toBeNull()
    expect(encodeBalancesOf(TOKEN, ['0x12'])).toBeNull()
    expect(encodeBalancesOf('USDC', [owner(1)])).toBeNull()
  })

  const answer = (balances: readonly bigint[]): Uint8Array => hexToBytes(encodeFunctionResult({ abi: multicall, functionName: 'aggregate3', result: balances.map((balance) => ({ success: true, returnData: word(balance) })) }))

  it('reads the balances in order', () => {
    expect(decodeBalancesOf(answer([5n, 0n, 2n ** 200n]), 3)).toEqual([5n, 0n, 2n ** 200n])
  })

  it('reads nothing from an answer of the wrong count, a failed call, a short word or noise', () => {
    expect(decodeBalancesOf(answer([1n, 2n]), 3)).toBeNull()
    const failed = hexToBytes(encodeFunctionResult({ abi: multicall, functionName: 'aggregate3', result: [{ success: false, returnData: '0x' }] }))
    expect(decodeBalancesOf(failed, 1)).toBeNull()
    const short = hexToBytes(encodeFunctionResult({ abi: multicall, functionName: 'aggregate3', result: [{ success: true, returnData: '0x01' }] }))
    expect(decodeBalancesOf(short, 1)).toBeNull()
    expect(decodeBalancesOf(Uint8Array.of(1, 2, 3), 1)).toBeNull()
    expect(decodeBalancesOf(new Uint8Array(), 0)).toBeNull()
  })
})

describe('the log that says a token moved', () => {
  const padded = (address: string): string => `0x${address.slice(2).toLowerCase().padStart(64, '0')}`
  const log = (over: Partial<{ address: string, topics: string[], data: Uint8Array }> = {}) => ({
    address: TOKEN,
    topics: [TRANSFER_TOPIC, padded(owner(9)), padded(PAYEE)],
    data: hexToBytes(encodeAbiParameters([{ type: 'uint256' }], [25_000_000n])),
    ...over
  })

  it('accepts the token\'s own Transfer to the payee of exactly the amount', () => {
    expect(isTransferTo(log(), TOKEN, PAYEE, 25_000_000n)).toBe(true)
    expect(isTransferTo(log({ address: TOKEN.toLowerCase() }), TOKEN, PAYEE.toUpperCase().replace('0X', '0x'), 25_000_000n)).toBe(true)
  })

  it.each([
    ['another contract', { address: '0xdAC17F958D2ee523a2206206994597C13D831ec7' }],
    ['another event', { topics: ['0x' + '11'.repeat(32), padded(owner(9)), padded(PAYEE)] }],
    ['another recipient', { topics: [TRANSFER_TOPIC, padded(owner(9)), padded(owner(7))] }],
    ['a dirty recipient topic', { topics: [TRANSFER_TOPIC, padded(owner(9)), '0x01' + padded(PAYEE).slice(4)] }],
    ['a fourth topic (an NFT transfer)', { topics: [TRANSFER_TOPIC, padded(owner(9)), padded(PAYEE), padded(owner(1))] }],
    ['too few topics', { topics: [TRANSFER_TOPIC, padded(owner(9))] }],
    ['another amount', { data: hexToBytes(encodeAbiParameters([{ type: 'uint256' }], [24_999_999n])) }],
    ['data that is not one word', { data: new Uint8Array(33) }]
  ])('refuses %s', (_name, over) => {
    expect(isTransferTo(log(over), TOKEN, PAYEE, 25_000_000n)).toBe(false)
  })
})
