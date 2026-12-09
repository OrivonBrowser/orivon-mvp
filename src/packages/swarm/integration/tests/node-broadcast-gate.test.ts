import { beforeEach, describe, expect, it } from 'vitest'
import { REFUSALS, createNodeBroadcastGate } from '../node-broadcast-gate.js'
import type { BroadcastGate, Refusal } from '../node-broadcast-gate.js'
import { BATCH_ID, NODE_ADDRESS, OTHER_ADDRESS, OTHER_KEY, calls, eip1559Tx, legacyTx, toPostage, toToken } from './node-transactions.test-helpers.js'
import type { TxOptions } from './node-transactions.test-helpers.js'

const DEPTH = 20
const PER_CHUNK = 1_000_000_000n
const TOTAL = PER_CHUNK << BigInt(DEPTH)

let gate: BroadcastGate
let address: string | undefined

beforeEach(() => {
  address = NODE_ADDRESS
  gate = createNodeBroadcastGate({ address: () => address })
})

const approve = async (amount = TOTAL, options: TxOptions = {}): Promise<Uint8Array> => await legacyTx({ to: toToken, data: calls.approve(toPostage, amount), ...options })
const create = async (options: { amount?: bigint, depth?: number, owner?: string, bucket?: number, immutable?: boolean } & TxOptions = {}): Promise<Uint8Array> =>
  await legacyTx({ data: calls.createBatch(options.owner ?? NODE_ADDRESS, options.amount ?? PER_CHUNK, options.depth ?? DEPTH, options.bucket ?? 16, options.immutable ?? true), ...options })
const topUp = async (batch = BATCH_ID, amount = PER_CHUNK, options: TxOptions = {}): Promise<Uint8Array> => await legacyTx({ data: calls.topUp(batch, amount), ...options })
const deepen = async (batch = BATCH_ID, depth = DEPTH + 2, options: TxOptions = {}): Promise<Uint8Array> => await legacyTx({ data: calls.increaseDepth(batch, depth), ...options })

function reasonOf (raw: unknown): Refusal | undefined {
  const verdict = gate.check(raw)
  return verdict.allowed ? undefined : verdict.reason
}

describe('what the gate refuses', () => {
  it('everything the node would send to buy storage, whatever its amounts and however it is signed', async () => {
    expect(reasonOf(await approve())).toBe('no-purchase')
    expect(reasonOf(await create({ nonce: 1 }))).toBe('no-purchase')
    expect(reasonOf(await approve(TOTAL - 1n, { nonce: 2 }))).toBe('no-purchase')
    expect(reasonOf(await create({ amount: PER_CHUNK - 1n, nonce: 3 }))).toBe('no-purchase')
    expect(reasonOf(await eip1559Tx({ to: toToken, data: calls.approve(toPostage, TOTAL) }))).toBe('no-purchase')
    expect(reasonOf(await eip1559Tx({ data: calls.createBatch(NODE_ADDRESS, PER_CHUNK, DEPTH), nonce: 1 }))).toBe('no-purchase')
    expect(reasonOf(await topUp(BATCH_ID, PER_CHUNK, { nonce: 4 }))).toBe('no-purchase')
    expect(reasonOf(await deepen(BATCH_ID, DEPTH + 2, { nonce: 5 }))).toBe('no-purchase')
    expect(gate.counts().allowed).toBe(0)
  })

  it('a second approval, creation, top-up or deepening, and a transaction sent again', async () => {
    const approval = await approve()
    for (const raw of [approval, approval, await approve(TOTAL, { nonce: 2 }), await create({ nonce: 3 }), await create({ nonce: 4 }), await topUp(BATCH_ID, PER_CHUNK, { nonce: 5 }), await topUp(BATCH_ID, PER_CHUNK, { nonce: 6 }), await deepen(BATCH_ID, DEPTH + 2, { nonce: 7 }), await deepen(BATCH_ID, DEPTH + 2, { nonce: 8 })]) {
      expect(reasonOf(raw)).toBe('no-purchase')
    }
    expect(gate.counts().allowed).toBe(0)
  })

  it('a transaction to another contract, whatever it calls, and one that creates a contract', async () => {
    expect(reasonOf(await legacyTx({ to: OTHER_ADDRESS, data: calls.createBatch(NODE_ADDRESS, PER_CHUNK, DEPTH) }))).toBe('other-contract')
    expect(reasonOf(await legacyTx({ to: `0x${'e9'.repeat(20)}`, data: calls.approve(toPostage, 1n) }))).toBe('other-contract')
    expect(reasonOf(await legacyTx({ to: null, data: '0x6000600055' }))).toBe('other-contract')
  })

  it('another call of the two contracts: a transfer of xBZZ, a price change, an approval of anyone else, and a call with nothing or too much', async () => {
    expect(reasonOf(await legacyTx({ to: toToken, data: calls.transfer(OTHER_ADDRESS, 1n) }))).toBe('other-call')
    expect(reasonOf(await legacyTx({ to: toPostage, data: calls.setPrice(1n) }))).toBe('other-call')
    expect(reasonOf(await legacyTx({ to: toPostage, data: '0x' }))).toBe('other-call')
    expect(reasonOf(await legacyTx({ to: toToken, data: `${calls.approve(toPostage, 1n)}00` }))).toBe('other-call')
    expect(reasonOf(await legacyTx({ to: toToken, data: calls.approve(toPostage, 1n).slice(0, -2) }))).toBe('other-call')
    expect(reasonOf(await legacyTx({ to: toToken, data: calls.approve(OTHER_ADDRESS, 1n) }))).toBe('other-call')
  })

  it('a call whose arguments are not spelled as the contract reads them', async () => {
    const dirty = calls.createBatch(NODE_ADDRESS, PER_CHUNK, DEPTH).replace('0x5239af71000000000000000000000000', '0x5239af71ff0000000000000000000000')
    expect(reasonOf(await legacyTx({ data: dirty }))).toBe('other-call')
    const wide = `${calls.createBatch(NODE_ADDRESS, PER_CHUNK, DEPTH).slice(0, 2 + 8 + 64 * 2)}01${'00'.repeat(31)}${calls.createBatch(NODE_ADDRESS, PER_CHUNK, DEPTH).slice(2 + 8 + 64 * 3)}`
    expect(reasonOf(await legacyTx({ data: wide }))).toBe('other-call')
  })

  it('xDAI sent with any call, and a plain transfer of it', async () => {
    expect(reasonOf(await legacyTx({ to: OTHER_ADDRESS, value: 1n }))).toBe('value')
    expect(reasonOf(await legacyTx({ to: toPostage, value: 1n, data: calls.createBatch(NODE_ADDRESS, PER_CHUNK, DEPTH) }))).toBe('value')
    expect(reasonOf(await legacyTx({ to: toToken, value: 10n ** 18n, data: calls.approve(toPostage, 1n) }))).toBe('value')
  })

  it('a transaction for another chain, and one that names none', async () => {
    expect(reasonOf(await approve(TOTAL, { chainId: 1 }))).toBe('wrong-chain')
    expect(reasonOf(await approve(TOTAL, { chainId: 137 }))).toBe('wrong-chain')
    const { privateKeyToAccount } = await import('viem/accounts')
    const unprotected = await privateKeyToAccount(`0x${'11'.repeat(32)}`).signTransaction({ type: 'legacy', nonce: 0, gas: 100_000n, gasPrice: 1n, to: toToken, data: calls.approve(toPostage, 1n) })
    expect(reasonOf(Uint8Array.from(Buffer.from(unprotected.slice(2), 'hex')))).toBe('wrong-chain')
  })

  it('a transaction another account signed, and every one while the node has no wallet', async () => {
    expect(reasonOf(await approve(TOTAL, { key: OTHER_KEY }))).toBe('wrong-sender')
    address = undefined
    expect(reasonOf(await approve())).toBe('wrong-sender')
  })

  it('a transaction that pays more in fees than the ceiling, and at the ceiling too', async () => {
    expect(reasonOf(await approve(TOTAL, { gas: 1_000_001n }))).toBe('over-fee')
    expect(reasonOf(await approve(TOTAL, { gasPrice: 50_000_000_001n }))).toBe('over-fee')
    expect(reasonOf(await approve(TOTAL, { gas: 1_000_000n, gasPrice: 50_000_000_000n }))).toBe('no-purchase')
  })

  it('a transaction that carries an access list', async () => {
    const accessList = [{ address: toToken as `0x${string}`, storageKeys: [] }]
    expect(reasonOf(await eip1559Tx({ to: toToken, data: calls.approve(toPostage, TOTAL), accessList }))).toBe('unsupported-type')
    expect(reasonOf(await eip1559Tx({ to: toToken, data: calls.approve(toPostage, TOTAL) }))).toBe('no-purchase')
  })

  it('bytes that are not a transaction, and a type it reads no part of', async () => {
    for (const junk of [undefined, null, 'a string', [1, 2, 3], {}, 42, new Uint8Array(0), Uint8Array.of(0x85, 1, 2), Uint8Array.of(0xc2, 1), new Uint8Array(5000)]) expect(reasonOf(junk)).toBe('malformed')
    expect(reasonOf(Uint8Array.of(0x01, 0xc0))).toBe('unsupported-type')
    expect(reasonOf(Uint8Array.of(0x04, 0xc0))).toBe('unsupported-type')
  })

  it('is read from the bytes the node sent, even when they are a view into a larger buffer', async () => {
    const raw = await approve()
    const buffer = new Uint8Array(raw.length + 10)
    buffer.set(raw, 5)
    expect(reasonOf(buffer.subarray(5, 5 + raw.length))).toBe('no-purchase')
  })
})

describe('what a report may count', () => {
  it('is none passed and, for each fixed reason, the number refused: nothing about a transaction', async () => {
    gate.check(await approve())
    gate.check(await approve(TOTAL + 1n, { nonce: 1 }))
    gate.check(await legacyTx({ to: OTHER_ADDRESS, value: 5n }))
    const counts = gate.counts()
    expect(counts.allowed).toBe(0)
    expect(counts.refused['no-purchase']).toBe(2)
    expect(counts.refused['value']).toBe(1)
    expect(Object.keys(counts.refused).sort()).toEqual([...REFUSALS].sort())
    expect(Object.values(counts.refused).every((n) => Number.isInteger(n))).toBe(true)
    expect(JSON.stringify(counts)).not.toMatch(/0x|[0-9a-f]{40}/)
  })
})
