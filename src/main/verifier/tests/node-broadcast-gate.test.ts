import { beforeEach, describe, expect, it } from 'vitest'
import { PURCHASE_WINDOW_MS, REFUSALS, createNodeBroadcastGate } from '../node-broadcast-gate.js'
import type { NodeBroadcastGate, Purchase, Refusal } from '../node-broadcast-gate.js'
import { BATCH_ID, NODE_ADDRESS, OTHER_ADDRESS, OTHER_KEY, calls, eip1559Tx, legacyTx, toPostage, toToken } from './node-transactions.test-helpers.js'
import type { TxOptions } from './node-transactions.test-helpers.js'

const DEPTH = 20
const PER_CHUNK = 1_000_000_000n
const TOTAL = PER_CHUNK << BigInt(DEPTH)
const BUY: Purchase = { kind: 'buy', depth: DEPTH, amountPerChunk: PER_CHUNK, immutable: true }
const EXTEND: Purchase = { kind: 'extend', batchId: BATCH_ID.slice(2), depth: DEPTH, amountPerChunk: PER_CHUNK }
const RESIZE: Purchase = { ...EXTEND, newDepth: DEPTH + 2 }

let clock = 0
let gate: NodeBroadcastGate
let address: string | undefined

beforeEach(() => {
  clock = 1_000
  address = NODE_ADDRESS
  gate = createNodeBroadcastGate({ address: () => address, now: () => clock })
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

describe('a confirmed purchase', () => {
  it('passes the approval and the creation of the batch it names, each once', async () => {
    expect(gate.open(BUY)).toBe(true)
    expect(gate.check(await approve())).toEqual({ allowed: true })
    expect(gate.check(await create({ nonce: 1 }))).toEqual({ allowed: true })
    expect(gate.counts().allowed).toBe(2)
  })

  it('passes an approval for less than the plan costs, and a batch for less per chunk than was confirmed', async () => {
    gate.open(BUY)
    expect(reasonOf(await approve(TOTAL - 1n))).toBeUndefined()
    expect(reasonOf(await create({ amount: PER_CHUNK - 1n, nonce: 1 }))).toBeUndefined()
  })

  it('passes the same calls signed as EIP-1559', async () => {
    gate.open(BUY)
    expect(reasonOf(await eip1559Tx({ to: toToken, data: calls.approve(toPostage, TOTAL) }))).toBeUndefined()
    expect(reasonOf(await eip1559Tx({ data: calls.createBatch(NODE_ADDRESS, PER_CHUNK, DEPTH), nonce: 1 }))).toBeUndefined()
  })

  it('passes a top-up of the batch it names, and the larger depth when it asked for one', async () => {
    gate.open(RESIZE)
    expect(reasonOf(await approve())).toBeUndefined()
    expect(reasonOf(await topUp(BATCH_ID, PER_CHUNK, { nonce: 1 }))).toBeUndefined()
    expect(reasonOf(await deepen(BATCH_ID, DEPTH + 2, { nonce: 2 }))).toBeUndefined()
    expect(gate.counts().allowed).toBe(3)
  })

  it('does not pass a larger depth the purchase did not ask for', async () => {
    gate.open(EXTEND)
    expect(reasonOf(await deepen())).toBe('not-the-purchase')
  })

  it('is used up by its own transactions: a second approval or creation is refused', async () => {
    gate.open(BUY)
    await Promise.all([approve(), create({ nonce: 1 })].map(async (raw) => gate.check(await raw)))
    expect(reasonOf(await approve(TOTAL, { nonce: 2 }))).toBe('already-used')
    expect(reasonOf(await create({ nonce: 3 }))).toBe('already-used')
  })

  it('is used up by a top-up and a deepening too', async () => {
    gate.open(RESIZE)
    expect(reasonOf(await topUp(BATCH_ID, PER_CHUNK, { nonce: 1 }))).toBeUndefined()
    expect(reasonOf(await deepen(BATCH_ID, DEPTH + 2, { nonce: 2 }))).toBeUndefined()
    expect(reasonOf(await topUp(BATCH_ID, PER_CHUNK, { nonce: 3 }))).toBe('already-used')
    expect(reasonOf(await deepen(BATCH_ID, DEPTH + 2, { nonce: 4 }))).toBe('already-used')
  })

  it('is not used up by a transaction that was refused', async () => {
    gate.open(BUY)
    expect(reasonOf(await create({ depth: DEPTH + 1 }))).toBe('not-the-purchase')
    expect(reasonOf(await create({ nonce: 1 }))).toBeUndefined()
  })

  it('allows one purchase at a time', () => {
    expect(gate.open(BUY)).toBe(true)
    expect(gate.open(EXTEND)).toBe(false)
    gate.close()
    expect(gate.open(EXTEND)).toBe(true)
  })
})

describe('what the gate refuses', () => {
  it('everything, while no purchase is confirmed', async () => {
    expect(reasonOf(await approve())).toBe('no-purchase')
    expect(reasonOf(await create())).toBe('no-purchase')
  })

  it('everything, once the purchase ended', async () => {
    gate.open(BUY)
    gate.close()
    expect(gate.isOpen()).toBe(false)
    expect(reasonOf(await approve())).toBe('no-purchase')
  })

  it('a transaction sent after the window of the purchase, and lets the next purchase open one', async () => {
    gate.open(BUY)
    const early = await approve()
    clock += PURCHASE_WINDOW_MS - 1
    expect(gate.isOpen()).toBe(true)
    clock += 1
    expect(reasonOf(early)).toBe('window-closed')
    expect(gate.isOpen()).toBe(false)
    expect(gate.open(BUY)).toBe(true)
  })

  it('a transaction to another contract, whatever it calls, and one that creates a contract', async () => {
    gate.open(BUY)
    expect(reasonOf(await legacyTx({ to: OTHER_ADDRESS, data: calls.createBatch(NODE_ADDRESS, PER_CHUNK, DEPTH) }))).toBe('other-contract')
    expect(reasonOf(await legacyTx({ to: `0x${'e9'.repeat(20)}`, data: calls.approve(toPostage, 1n) }))).toBe('other-contract')
    expect(reasonOf(await legacyTx({ to: null, data: '0x6000600055' }))).toBe('other-contract')
  })

  it('another call of the two contracts: a transfer of xBZZ, a price change, and a call with nothing or too much', async () => {
    gate.open(BUY)
    expect(reasonOf(await legacyTx({ to: toToken, data: calls.transfer(OTHER_ADDRESS, 1n) }))).toBe('other-call')
    expect(reasonOf(await legacyTx({ to: toPostage, data: calls.setPrice(1n) }))).toBe('other-call')
    expect(reasonOf(await legacyTx({ to: toPostage, data: '0x' }))).toBe('other-call')
    expect(reasonOf(await legacyTx({ to: toToken, data: `${calls.approve(toPostage, 1n)}00` }))).toBe('other-call')
    expect(reasonOf(await legacyTx({ to: toToken, data: calls.approve(toPostage, 1n).slice(0, -2) }))).toBe('other-call')
  })

  it('a call whose arguments are not spelled as the contract reads them', async () => {
    gate.open(BUY)
    const dirty = calls.createBatch(NODE_ADDRESS, PER_CHUNK, DEPTH).replace('0x5239af71000000000000000000000000', '0x5239af71ff0000000000000000000000')
    expect(reasonOf(await legacyTx({ data: dirty }))).toBe('other-call')
    const wide = `${calls.createBatch(NODE_ADDRESS, PER_CHUNK, DEPTH).slice(0, 2 + 8 + 64 * 2)}01${'00'.repeat(31)}${calls.createBatch(NODE_ADDRESS, PER_CHUNK, DEPTH).slice(2 + 8 + 64 * 3)}`
    expect(reasonOf(await legacyTx({ data: wide }))).toBe('other-call')
  })

  it('xDAI sent with any call, and a plain transfer of it', async () => {
    gate.open(BUY)
    expect(reasonOf(await legacyTx({ to: OTHER_ADDRESS, value: 1n }))).toBe('value')
    expect(reasonOf(await legacyTx({ to: toPostage, value: 1n, data: calls.createBatch(NODE_ADDRESS, PER_CHUNK, DEPTH) }))).toBe('value')
    expect(reasonOf(await legacyTx({ to: toToken, value: 10n ** 18n, data: calls.approve(toPostage, 1n) }))).toBe('value')
  })

  it('an approval, a batch or a top-up for more than was confirmed', async () => {
    gate.open(BUY)
    expect(reasonOf(await approve(TOTAL + 1n))).toBe('over-amount')
    expect(reasonOf(await create({ amount: PER_CHUNK + 1n }))).toBe('over-amount')
    gate.close()
    gate.open(EXTEND)
    expect(reasonOf(await topUp(BATCH_ID, PER_CHUNK + 1n))).toBe('over-amount')
  })

  it('a transaction for another chain, and one that names none', async () => {
    gate.open(BUY)
    expect(reasonOf(await approve(TOTAL, { chainId: 1 }))).toBe('wrong-chain')
    expect(reasonOf(await approve(TOTAL, { chainId: 137 }))).toBe('wrong-chain')
    const { privateKeyToAccount } = await import('viem/accounts')
    const unprotected = await privateKeyToAccount(`0x${'11'.repeat(32)}`).signTransaction({ type: 'legacy', nonce: 0, gas: 100_000n, gasPrice: 1n, to: toToken, data: calls.approve(toPostage, 1n) })
    expect(reasonOf(Uint8Array.from(Buffer.from(unprotected.slice(2), 'hex')))).toBe('wrong-chain')
  })

  it('a transaction another account signed, and every one while the node has no wallet', async () => {
    gate.open(BUY)
    expect(reasonOf(await approve(TOTAL, { key: OTHER_KEY }))).toBe('wrong-sender')
    address = undefined
    expect(reasonOf(await approve())).toBe('wrong-sender')
  })

  it('a transaction that is not the purchase: another owner, depth, bucket depth, immutability or spender, and a call of another purchase', async () => {
    gate.open(BUY)
    expect(reasonOf(await create({ owner: OTHER_ADDRESS }))).toBe('not-the-purchase')
    expect(reasonOf(await create({ depth: DEPTH - 1 }))).toBe('not-the-purchase')
    expect(reasonOf(await create({ bucket: 17 }))).toBe('not-the-purchase')
    expect(reasonOf(await create({ immutable: false }))).toBe('not-the-purchase')
    expect(reasonOf(await legacyTx({ to: toToken, data: calls.approve(OTHER_ADDRESS, 1n) }))).toBe('not-the-purchase')
    expect(reasonOf(await topUp())).toBe('not-the-purchase')
    expect(reasonOf(await deepen())).toBe('not-the-purchase')
    gate.close()
    gate.open(RESIZE)
    expect(reasonOf(await topUp(`0x${'cd'.repeat(32)}`))).toBe('not-the-purchase')
    expect(reasonOf(await deepen(`0x${'cd'.repeat(32)}`))).toBe('not-the-purchase')
    expect(reasonOf(await deepen(BATCH_ID, DEPTH + 3))).toBe('not-the-purchase')
    expect(reasonOf(await create())).toBe('not-the-purchase')
  })

  it('a transaction that pays more in fees than the ceiling', async () => {
    gate.open(BUY)
    expect(reasonOf(await approve(TOTAL, { gas: 1_000_001n }))).toBe('over-fee')
    expect(reasonOf(await approve(TOTAL, { gasPrice: 50_000_000_001n }))).toBe('over-fee')
    expect(reasonOf(await approve(TOTAL, { gas: 1_000_000n, gasPrice: 50_000_000_000n }))).toBeUndefined()
  })

  it('a transaction sent twice, in the window it passed in and in the next one', async () => {
    gate.open(BUY)
    const approval = await approve()
    expect(reasonOf(approval)).toBeUndefined()
    expect(reasonOf(approval)).toBe('replay')
    gate.close()
    gate.open(BUY)
    expect(reasonOf(approval)).toBe('replay')
  })

  it('a transaction that carries an access list', async () => {
    gate.open(BUY)
    const accessList = [{ address: toToken as `0x${string}`, storageKeys: [] }]
    expect(reasonOf(await eip1559Tx({ to: toToken, data: calls.approve(toPostage, TOTAL), accessList }))).toBe('unsupported-type')
    expect(reasonOf(await eip1559Tx({ to: toToken, data: calls.approve(toPostage, TOTAL) }))).toBeUndefined()
  })

  it('bytes that are not a transaction, and a type it reads no part of', async () => {
    gate.open(BUY)
    for (const junk of [undefined, null, 'a string', [1, 2, 3], {}, 42, new Uint8Array(0), Uint8Array.of(0x85, 1, 2), Uint8Array.of(0xc2, 1), new Uint8Array(5000)]) expect(reasonOf(junk)).toBe('malformed')
    expect(reasonOf(Uint8Array.of(0x01, 0xc0))).toBe('unsupported-type')
    expect(reasonOf(Uint8Array.of(0x04, 0xc0))).toBe('unsupported-type')
  })

  it('is read from the bytes the node sent, even when they are a view into a larger buffer', async () => {
    gate.open(BUY)
    const raw = await approve()
    const buffer = new Uint8Array(raw.length + 10)
    buffer.set(raw, 5)
    expect(reasonOf(buffer.subarray(5, 5 + raw.length))).toBeUndefined()
  })
})

describe('what a report may count', () => {
  it('is the number passed and, for each fixed reason, the number refused: nothing about a transaction', async () => {
    gate.open(BUY)
    gate.check(await approve())
    gate.check(await approve(TOTAL + 1n, { nonce: 1 }))
    gate.check(await legacyTx({ to: OTHER_ADDRESS, value: 5n }))
    const counts = gate.counts()
    expect(counts.allowed).toBe(1)
    expect(counts.refused['over-amount']).toBe(1)
    expect(counts.refused['value']).toBe(1)
    expect(Object.keys(counts.refused).sort()).toEqual([...REFUSALS].sort())
    expect(Object.values(counts.refused).every((n) => Number.isInteger(n))).toBe(true)
    expect(JSON.stringify(counts)).not.toMatch(/0x|[0-9a-f]{40}/)
  })

  it('counts a refusal before any purchase too', async () => {
    gate.check(await approve())
    expect(gate.counts().refused['no-purchase']).toBe(1)
  })
})
