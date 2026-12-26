import { describe, expect, it } from 'vitest'
import { bytesToHex } from '@noble/hashes/utils.js'
import { keccak256 } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { encodeTransfer, TRANSFER_TOPIC } from '../../../../coin-lib/eth/eth-token-calls.js'
import { NO_RECEIPT_WORDS, NO_TRANSACTION } from '../../../../helios/integration/light-client/tests/recorded/transaction-answers.js'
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
/** The light client's answer for a receipt it does not have, and the one of a node that proves nothing. */
const noReceipt = (): never => { throw new Error(NO_RECEIPT_WORDS) }
const nullReceipt = (): null => null
const unmined = (more: Parameters<typeof chain>[0] = {}): Chain => chain({ getTransactionReceipt: noReceipt, getTransaction: () => NO_TRANSACTION, ...more })

const look = async (world: Chain, id: string, raw: string, move: unknown = ether): Promise<unknown> => await moneyOver(world)('look', 'ETH_0_1', id, raw, move)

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

  it('says how many blocks lie on a receipt too old to be checked, only when the count of the address is checked and has passed the nonce', async () => {
    const { raw, id } = await signed()
    const old = (more: Parameters<typeof chain>[0] = {}, unchecked: readonly string[] = []): Chain => {
      const world = unmined({ getTransactionReceipt: () => receipt(id), getTransactionCount: () => 6, blockNumber: () => 141, ...more })
      for (const fn of ['getTransactionReceipt', ...unchecked]) world.unchecked.add(fn)
      return world
    }
    const mined = { state: 'mined', proven: false, block: 77, delivered: (10n ** 17n).toString() }
    for (const shownOnly of [null, true]) {
      const seen = async (world: Chain): Promise<unknown> => await moneyOver(world)('look', 'ETH_0_1', id, raw, ether, shownOnly)
      expect(await seen(old())).toEqual({ ...mined, have: 64, need: 64 })
      expect(await seen(old({ blockNumber: () => 140 }))).toEqual({ ...mined, have: 63, need: 64 })
      // A count nobody checked, one that has not passed the nonce, one that cannot be read, or a newest block nobody checked: the receipt stands alone.
      for (const world of [old({}, ['getTransactionCount']), old({ getTransactionCount: () => 5 }), old({ getTransactionCount: () => { throw new Error('down') } }), old({}, ['blockNumber'])]) expect(await seen(world)).toEqual(mined)
    }
    expect(await look(old({ getTransactionReceipt: () => receipt(id, 0) }), id, raw)).toEqual({ state: 'failed', proven: false, block: 77, words: 'the transaction was mined and did not go through' })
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

  it('is known while a node holds it and none while no node does, though the light client has no receipt to say so with', async () => {
    const { raw, id } = await signed()
    expect(await look(unmined({ getTransaction: () => ({ hash: id }) }), id, raw)).toEqual({ state: 'known', proven: true })
    expect(await look(unmined(), id, raw)).toEqual({ state: 'none', proven: false })
  })

  it('takes no node\'s word that the absence of a transaction was proven', async () => {
    const { raw, id } = await signed()
    const sure = (world: Chain): Chain => { world.provesAbsence = true; return world }
    expect(await look(sure(unmined()), id, raw)).toEqual({ state: 'none', proven: false })
    // With no receipt read and the nonce taken, such a node's word is not that the transaction is gone.
    await expect(look(sure(unmined({ getTransactionCount: () => 6 })), id, raw)).rejects.toThrow()
  })

  it('is replaced once the count passed its nonce, only when a node answered that there is no receipt', async () => {
    const { raw, id } = await signed()
    const world = unmined({ getTransactionReceipt: nullReceipt, getTransactionCount: () => 6 })
    expect(await look(world, id, raw)).toEqual({ state: 'replaced', proven: true })
    expect(world.calls.find((each) => each.fn === 'getTransactionCount')?.args).toEqual([account.address, 'latest'])
    // A receipt that could not be read may be there: the count says only that something took the nonce, and a node that has no such transaction may only have forgotten it.
    await expect(look(unmined({ getTransactionCount: () => 6 }), id, raw)).rejects.toThrow()
  })

  it('is replaced when the proven block in which the count passed its nonce does not list it, and no answer when it does or cannot be found', async () => {
    const { raw, id } = await signed()
    // The nonce of the transaction was taken in block 190 of a chain at block 200.
    const taken = (listed: readonly string[], at = 190): Chain => unmined({ blockNumber: () => 200, getTransactionCount: ([, block]) => block === undefined || block === 'latest' || Number(block) >= at ? 6 : 5, getBlock: () => ({ transactions: listed }) })
    const world = taken([`0x${'1'.repeat(64)}`])
    expect(await look(world, id, raw)).toEqual({ state: 'replaced', proven: true })
    expect(world.calls.find((each) => each.fn === 'getBlock')?.args).toEqual(['0xbe'])
    await expect(look(taken([id]), id, raw)).rejects.toThrow()
    await expect(look(taken([], 1), id, raw)).rejects.toThrow()
  })

  it('never says replaced when only whether a node shows it is asked', async () => {
    const { raw, id } = await signed()
    const world = unmined({ getTransactionReceipt: nullReceipt, getTransactionCount: () => 6 })
    expect(await moneyOver(world)('look', 'ETH_0_1', id, raw, ether, true)).toEqual({ state: 'none', proven: false })
    expect(world.calls.some((each) => each.fn === 'getTransactionCount')).toBe(false)
    await expect(moneyOver(unmined({ getTransactionCount: () => 6 }))('look', 'ETH_0_1', id, raw, ether, true)).rejects.toThrow()
  })

  it('reads the receipt again before it says replaced, since it may have been mined between the reads', async () => {
    const { raw, id } = await signed()
    let asked = 0
    const world = unmined({ getTransactionCount: () => 6, getTransactionReceipt: () => (asked += 1) === 1 ? null : receipt(id) })
    expect(await look(world, id, raw)).toMatchObject({ state: 'mined' })
  })

  it('is no answer when a receipt could not be read, a node that checks nothing says it has no such transaction, and the nonce is taken or the count is not read', async () => {
    const { raw, id } = await signed()
    // A server that keeps no old transactions says this of one that was mined days ago, and a payment that was made is never told as gone on it.
    const unchecked = (count: () => number): Chain => { const world = unmined({ getTransactionCount: count }); world.proves = false; return world }
    for (const shownOnly of [null, true]) {
      await expect(moneyOver(unchecked(() => 6))('look', 'ETH_0_1', id, raw, ether, shownOnly)).rejects.toThrow()
      await expect(moneyOver(unchecked(() => { throw new Error('down') }))('look', 'ETH_0_1', id, raw, ether, shownOnly)).rejects.toThrow()
      expect(await moneyOver(unchecked(() => 5))('look', 'ETH_0_1', id, raw, ether, shownOnly)).toEqual({ state: 'none', proven: false })
    }
  })

  it('is an error, never none, when the node cannot be read, is on another network, or the id is not the bytes\'', async () => {
    const { raw, id } = await signed()
    const down = () => { throw new Error('down') }
    await expect(look(unmined({ getTransactionReceipt: down, getTransaction: down }), id, raw)).rejects.toThrow()
    await expect(look(unmined({ getTransactionReceipt: nullReceipt, getTransaction: down }), id, raw)).rejects.toThrow()
    await expect(look(unmined({ chainId: () => 11155111 }), id, raw)).rejects.toThrow()
    await expect(look(unmined(), `0x${'2'.repeat(64)}`, raw)).rejects.toThrow()
  })
})
