import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { fromRlp, serializeTransaction, toRlp } from 'viem'
import type { TransactionSerializable, TransactionSerializableEIP1559 } from 'viem'
import { mnemonicToAccount, privateKeyToAccount } from 'viem/accounts'
import { describe, expect, it } from 'vitest'
import { ethPayload } from '../../sign-payloads/eth.js'
import { parseAddress } from '../../sign-payloads/eth-address.js'
import { payloadMatches, signedMatches } from '../series-verify.js'
import type { StepFields } from '../series-verify.js'

const TO = '0x7777777777777777777777777777777777777777'
const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const main = mnemonicToAccount(PHRASE)
const FIELDS: TransactionSerializableEIP1559 = { type: 'eip1559', chainId: 1, nonce: 3, to: TO, gas: 100_000n, maxFeePerGas: 3_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n, value: 5n, data: '0x12345678' }
const STEP: StepFields = { to: parseAddress(TO) as Uint8Array, data: hexToBytes('12345678'), value: 5n, gas: 100_000n }

const payloadOf = (fields: TransactionSerializable): Uint8Array => ethPayload('eth-transaction', hexToBytes(serializeTransaction(fields).slice(2)))
const rawOf = async (fields: TransactionSerializableEIP1559, account: Pick<typeof main, 'signTransaction'> = main): Promise<Uint8Array> => hexToBytes((await account.signTransaction(fields)).slice(2))

describe('a prepared payload against the step it was prepared for', () => {
  it('is the step when its destination, data, value, gas, nonce and chain are the step\'s', () => {
    expect(payloadMatches(payloadOf(FIELDS), STEP, 3, 1)).toBe(true)
  })

  it.each([
    ['destination', { to: '0x7777777777777777777777777777777777777778' as const }],
    ['data', { data: '0x12345679' as const }],
    ['value', { value: 6n }],
    ['gas limit', { gas: 100_001n }],
    ['nonce', { nonce: 4 }],
    ['chain', { chainId: 5 }],
    ['access list', { accessList: [{ address: TO as `0x${string}`, storageKeys: [] }] }]
  ])('is not the step when its %s differs', (_name, patch) => {
    expect(payloadMatches(payloadOf({ ...FIELDS, ...patch }), STEP, 3, 1)).toBe(false)
  })

  it('is not the step when it is not a transaction, or is a message', () => {
    expect(payloadMatches(Uint8Array.of(1, 2, 3), STEP, 3, 1)).toBe(false)
    expect(payloadMatches(ethPayload('eth-personal-message', new TextEncoder().encode('hello')), STEP, 3, 1)).toBe(false)
  })
})

describe('signed bytes against the payload they were made from', () => {
  it('are that payload when its own key signed it, in the form the node takes', async () => {
    expect(await signedMatches(await rawOf(FIELDS), payloadOf(FIELDS), main.address)).toBe(true)
  })

  it.each([['tip', { maxPriorityFeePerGas: 0n }], ['nonce', { nonce: 0 }], ['fees', { maxFeePerGas: 0n, maxPriorityFeePerGas: 0n }]])('are that payload when its %s is zero', async (_name, patch) => {
    const fields = { ...FIELDS, ...patch }
    expect(await signedMatches(await rawOf(fields), payloadOf(fields), main.address)).toBe(true)
  })

  it('are a legacy payload signed as one', async () => {
    const legacy = { type: 'legacy', chainId: 1, nonce: 3, to: TO, gas: 100_000n, gasPrice: 3_000_000_000n, value: 5n, data: '0x12345678' } as const
    const raw = hexToBytes((await main.signTransaction(legacy)).slice(2))
    expect(await signedMatches(raw, payloadOf(legacy), main.address)).toBe(true)
  })

  it.each([
    ['value', { value: 6n }],
    ['destination', { to: '0x7777777777777777777777777777777777777778' as const }],
    ['data', { data: '0xdeadbeef' as const }],
    ['nonce', { nonce: 99 }],
    ['gas limit', { gas: 100_001n }],
    ['fee cap', { maxFeePerGas: 3_000_000_001n }],
    ['tip', { maxPriorityFeePerGas: 1_000_000_001n }],
    ['chain', { chainId: 5 }]
  ])('are not that payload when the %s differs', async (_name, patch) => {
    expect(await signedMatches(await rawOf({ ...FIELDS, ...patch }), payloadOf(FIELDS), main.address)).toBe(false)
  })

  it('are not that payload when another key signed them, or the sender named is another address', async () => {
    expect(await signedMatches(await rawOf(FIELDS, privateKeyToAccount(`0x${'11'.repeat(32)}`)), payloadOf(FIELDS), main.address)).toBe(false)
    expect(await signedMatches(await rawOf(FIELDS), payloadOf(FIELDS), privateKeyToAccount(`0x${'11'.repeat(32)}`).address)).toBe(false)
  })

  it('are not that payload when they are not the canonical bytes, or not a transaction', async () => {
    const raw = await rawOf(FIELDS)
    expect(await signedMatches(Uint8Array.from([...raw, 0]), payloadOf(FIELDS), main.address)).toBe(false)
    expect(await signedMatches(new Uint8Array(), payloadOf(FIELDS), main.address)).toBe(false)
    expect(await signedMatches(raw, Uint8Array.of(2, 1), main.address)).toBe(false)
  })

  it('are not that payload when an integer of them is spelled with a leading zero: the same fields and the same signer, in a spelling a reader may take and a node refuses', async () => {
    const raw = await rawOf(FIELDS)
    const list = fromRlp(`0x${bytesToHex(raw.subarray(1))}`, 'hex') as `0x${string}`[]
    const spelled = (at: number): Uint8Array => {
      const padded = list.map((item, index) => index === at ? `0x00${item.slice(2)}` as const : item)
      return Uint8Array.from([raw[0] as number, ...hexToBytes(toRlp(padded).slice(2))])
    }
    expect(await signedMatches(raw, payloadOf(FIELDS), main.address)).toBe(true)
    for (const at of [1, 4, 10, 11]) expect(await signedMatches(spelled(at), payloadOf(FIELDS), main.address), `item ${String(at)}`).toBe(false)
  })
})
