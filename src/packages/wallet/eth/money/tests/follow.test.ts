import { describe, expect, it } from 'vitest'
import { bytesToHex } from '@noble/hashes/utils.js'
import { keccak256 } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { encodeTransfer, TRANSFER_TOPIC } from '../../../../../wallet/eth/eth-token-calls.js'
import { chain, moneyOver, PAYEE, USDC } from './support.js'
import type { Chain } from './support.js'

const account = privateKeyToAccount(`0x${'46'.repeat(32)}`)

async function signed (data?: Uint8Array): Promise<{ raw: string, id: string }> {
  const hexed = await account.signTransaction({ type: 'eip1559', chainId: 1, nonce: 5, to: PAYEE, value: 10n ** 17n, gas: 26_250n, maxFeePerGas: 58_000_000_000n, maxPriorityFeePerGas: 2_000_000_000n, ...(data === undefined ? {} : { data: `0x${bytesToHex(data)}` as const }) })
  return { raw: hexed.slice(2), id: keccak256(hexed) }
}

const ether = { kind: 'transfer', asset: 'ETH', to: PAYEE, amount: (10n ** 17n).toString() }
const usdc = { kind: 'transfer', asset: 'USDC', to: PAYEE, amount: '25000000' }
const log = (token: string, to: string, amount: bigint, removed = false): unknown => ({ address: token, topics: [TRANSFER_TOPIC, `0x${'0'.repeat(64)}`, `0x${'0'.repeat(24)}${to.slice(2).toLowerCase()}`], data: Uint8Array.from(Buffer.from(amount.toString(16).padStart(64, '0'), 'hex')), removed })
const receipt = (hash: string, status: number | null = 1, logs: unknown[] = []): unknown => ({ transactionHash: hash, status, blockNumber: 77, logs })
const unmined = (more: Parameters<typeof chain>[0] = {}): Chain => chain({ getTransactionReceipt: () => null, getTransaction: () => null, ...more })

const look = async (world: Chain, id: string, raw: string, move: unknown = ether): Promise<unknown> => await moneyOver(world)('look', 'ETH_0_1', id, raw, move)

describe('sending signed bytes', () => {
  const send = async (world: Chain, raw: string): Promise<unknown> => await moneyOver(world)('send', 'ETH_0_1', raw)
  const failing = (code: string) => () => { throw Object.assign(new Error(code), { code }) }

  it('hands the bytes once to the code that sends, and nothing else', async () => {
    const { raw, id } = await signed()
    const world = chain({ sendRawTransaction: () => id })
    expect(await send(world, raw)).toBe('sent')
    expect(world.calls).toEqual([{ code: 'ETH_NET_0_1', fn: 'sendRawTransaction', args: [Uint8Array.from(Buffer.from(raw, 'hex'))] }])
  })

  it('says refused only for the network\'s refusal of the bytes, and unknown for every other failure', async () => {
    const { raw } = await signed()
    expect(await send(chain({ sendRawTransaction: failing('invalid') }), raw)).toBe('refused')
    for (const code of ['timeout', 'closed', 'unavailable', 'denied', 'limit']) expect(await send(chain({ sendRawTransaction: failing(code) }), raw), code).toBe('unknown')
    expect(await send(chain({ sendRawTransaction: () => null }), raw)).toBe('unknown')
    const without = chain()
    without.missing.add('ETH_NET_0_1')
    expect(await send(without, raw)).toBe('unknown')
  })

  it('hands no node bytes that are no signed transaction', async () => {
    const world = chain()
    for (const raw of ['', 'zz', '02c0', `0x${(await signed()).raw}`]) expect(await send(world, raw), raw).toBe('refused')
    expect(world.calls).toEqual([])
  })
})

describe('what became of a transaction', () => {
  it('is mined only on a receipt of status 1, proven, delivering the amount of the move', async () => {
    const { raw, id } = await signed()
    const world = unmined({ getTransactionReceipt: () => receipt(id) })
    expect(await look(world, id, raw)).toEqual({ state: 'mined', proven: true, block: 77, delivered: (10n ** 17n).toString() })
    expect(await look(world, id, raw, null)).toEqual({ state: 'mined', proven: true, block: 77 })
  })

  it('says a receipt no node proved is unproven', async () => {
    const { raw, id } = await signed()
    const world = unmined({ getTransactionReceipt: () => receipt(id) })
    world.proves = false
    expect(await look(world, id, raw)).toMatchObject({ state: 'mined', proven: false })
  })

  it('is failed on a status of 0, and no receipt of another transaction or without a status is read as its own', async () => {
    const { raw, id } = await signed()
    expect(await look(unmined({ getTransactionReceipt: () => receipt(id, 0) }), id, raw)).toMatchObject({ state: 'failed', words: 'the transaction was mined and did not go through' })
    for (const other of [receipt(`0x${'1'.repeat(64)}`), receipt(id, null)]) expect(await look(unmined({ getTransactionReceipt: () => other }), id, raw)).toEqual({ state: 'known', proven: false })
  })

  it('needs the Transfer log of the token to the payee for the amount, beside a status of 1', async () => {
    const { raw, id } = await signed(encodeTransfer(PAYEE, 25_000_000n))
    const settled = async (logs: unknown[]): Promise<unknown> => await look(unmined({ getTransactionReceipt: () => receipt(id, 1, logs) }), id, raw, usdc)
    for (const logs of [[], [log(USDC, PAYEE, 24_999_999n)], [log(USDC, `0x${'3'.repeat(40)}`, 25_000_000n)], [log('0xdAC17F958D2ee523a2206206994597C13D831ec7', PAYEE, 25_000_000n)], [log(USDC, PAYEE, 25_000_000n, true)]]) {
      expect(await settled(logs)).toMatchObject({ state: 'failed', words: 'the token did not move to the payee' })
    }
    expect(await settled([log(USDC, PAYEE, 25_000_000n)])).toMatchObject({ state: 'mined', delivered: '25000000' })
  })

  it('is known while a node holds it, none while no node does, and replaced once the count passed its nonce with no receipt', async () => {
    const { raw, id } = await signed()
    expect(await look(unmined({ getTransaction: () => ({ hash: id }) }), id, raw)).toEqual({ state: 'known', proven: true })
    expect(await look(unmined(), id, raw)).toEqual({ state: 'none', proven: true })
    const world = unmined({ getTransactionCount: () => 6 })
    expect(await look(world, id, raw)).toEqual({ state: 'replaced', proven: true })
    expect(world.calls.find((each) => each.fn === 'getTransactionCount')?.args).toEqual([account.address, 'latest'])
  })

  it('reads nothing of the count of its address when only whether a node shows it is asked', async () => {
    const { raw, id } = await signed()
    const world = unmined({ getTransactionCount: () => 6 })
    expect(await moneyOver(world)('look', 'ETH_0_1', id, raw, ether, true)).toEqual({ state: 'none', proven: true })
    expect(world.calls.some((each) => each.fn === 'getTransactionCount')).toBe(false)
  })

  it('reads the receipt again before it says replaced, since it may have been mined between the reads', async () => {
    const { raw, id } = await signed()
    let asked = 0
    const world = unmined({ getTransactionCount: () => 6, getTransactionReceipt: () => (asked += 1) === 1 ? null : receipt(id) })
    expect(await look(world, id, raw)).toMatchObject({ state: 'mined' })
  })

  it('is an error, never none, when the node cannot be read, is on another network, or the id is not the bytes\'', async () => {
    const { raw, id } = await signed()
    const down = () => { throw new Error('down') }
    await expect(look(unmined({ getTransactionReceipt: down }), id, raw)).rejects.toThrow()
    await expect(look(unmined({ getTransaction: down }), id, raw)).rejects.toThrow()
    await expect(look(unmined({ chainId: () => 11155111 }), id, raw)).rejects.toThrow()
    await expect(look(unmined(), `0x${'2'.repeat(64)}`, raw)).rejects.toThrow()
  })
})
