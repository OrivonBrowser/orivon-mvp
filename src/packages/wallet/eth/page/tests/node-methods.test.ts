// The methods of a JSON-RPC node the door answers beside a wallet's: reads by hash and by place, what needs no node, a transaction signed elsewhere, the one the door sent that no block holds yet, and filters.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { keccak256 } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'

import { CONNECTED, ORIGIN, OTHER, handlerOf, ok, refused, row, worldOf } from './support.js'
import type { WorldOptions } from './support.js'

const account = privateKeyToAccount(`0x${'59'.repeat(32)}`)
const TX = { type: 'eip1559', chainId: 1, nonce: 3, maxFeePerGas: 30n, maxPriorityFeePerGas: 2n, gas: 21_000n, to: OTHER, value: 5n } as const
const hex = (value: Uint8Array): string => `0x${Buffer.from(value).toString('hex')}`
const word = (byte: string): string => `0x${byte.repeat(32)}`

const signed = async (): Promise<`0x${string}`> => await account.signTransaction(TX)

/** A chain whose newest block is `head.at`; block `n` has the hash of the byte `n` and lists `transactions`. */
function chain (options: { head?: { at: number }, transactions?: string[], found?: unknown, held?: readonly string[] } = {}) {
  const head = options.head ?? { at: 10 }
  const settings: WorldOptions = {
    held: options.held ?? CONNECTED,
    call: (_code, fn, args) => {
      if (fn === 'getAddresses') return [account.address]
      if (fn === 'blockNumber') return head.at
      if (fn === 'getBlock') return { number: Number(args[0]), hash: word(Number(args[0]).toString(16).padStart(2, '0')), parentHash: word('00'), timestamp: 0, gasLimit: 0, gasUsed: 0, baseFeePerGas: null, miner: OTHER, transactions: options.transactions ?? [] }
      if (fn === 'getTransaction') return options.found ?? null
      if (fn === 'getLogs') return []
      if (fn === 'sendRawTransaction') return keccak256(args[0] as Uint8Array)
      return null
    }
  }
  const world = worldOf(settings)
  const { handle } = handlerOf()
  const ask = async (method: string, params: unknown[] = [], origin = ORIGIN) => await handle(origin, { method, params }, world.tools)
  return { world, head, ask }
}

afterEach(() => { vi.useRealTimers() })

describe('what needs no node', () => {
  it('answers the constants of a node without a connection, and the account only once one was given', async () => {
    const { ask, world } = chain({ held: [] })
    expect(await ask('eth_syncing')).toEqual(ok(false))
    expect(await ask('net_listening')).toEqual(ok(true))
    expect(await ask('web3_clientVersion')).toEqual(ok('Orivon'))
    expect(await ask('eth_coinbase')).toEqual(ok(null))
    expect(world.asks).toEqual([])
    expect(await chain().ask('eth_coinbase')).toEqual(ok(account.address))
  })

  it('hashes bytes and says who signed a message, for a connected site alone', async () => {
    const signature = await account.signMessage({ message: 'hi' })
    expect(await chain().ask('web3_sha3', ['0x68656c6c6f'])).toEqual(ok(keccak256('0x68656c6c6f')))
    expect(await chain().ask('personal_ecRecover', ['0x6869', signature])).toEqual(ok(account.address))
    expect(await chain({ held: [] }).ask('web3_sha3', ['0x68'])).toEqual(refused(4100))
  })
})

describe('reads by place', () => {
  it('counts the transactions of a block and finds one by its index', async () => {
    const transactions = [word('a1'), word('a2')]
    const found = { hash: word('a2'), blockHash: word('04'), blockNumber: 4, gasPrice: null, maxFeePerGas: null, maxPriorityFeePerGas: null, type: 2, from: OTHER, to: OTHER, value: '0x0', input: new Uint8Array(), nonce: 0, gas: 21_000 }
    const { ask, world } = chain({ transactions, found })
    expect(await ask('eth_getBlockTransactionCountByNumber', ['0x4'])).toEqual(ok('0x2'))
    expect(await ask('eth_getUncleCountByBlockNumber', ['0x4'])).toEqual(ok('0x0'))
    expect(await ask('eth_getTransactionByBlockNumberAndIndex', ['0x4', '0x1'])).toMatchObject({ ok: true, result: { hash: word('a2') } })
    expect(world.calls.at(-1)).toMatchObject({ fn: 'getTransaction', args: [word('a2')] })
    expect(await ask('eth_getTransactionByBlockNumberAndIndex', ['0x4', '0x2'])).toEqual(ok(null))
  })

  it('asks for a storage slot and proof keys as 32 bytes', async () => {
    const { ask, world } = chain()
    await ask('eth_getStorageAt', [OTHER, '0x1'])
    expect(world.calls.at(-1)).toMatchObject({ fn: 'getStorageAt', args: [OTHER, `0x${'0'.repeat(63)}1`] })
    await ask('eth_getProof', [OTHER, ['0x2'], 'latest'])
    expect(world.calls.at(-1)).toMatchObject({ fn: 'getProof', args: [OTHER, [`0x${'0'.repeat(63)}2`], 'latest'] })
  })
})

describe('a transaction signed elsewhere', () => {
  it('is sent under the row a send asks for, and is answered from its bytes until a node has it', async () => {
    const raw = await signed()
    const hash = keccak256(raw)
    const { ask, world } = chain()
    expect(await ask('eth_sendRawTransaction', [raw])).toEqual(ok(hash))
    expect(world.asks).toEqual([{ codes: ['ETH_NET_0_1'], groups: ['broadcast'] }])
    expect(world.calls.filter((call) => call.fn === 'sendRawTransaction').map((call) => hex(call.args[0] as Uint8Array))).toEqual([raw])
    expect(await ask('eth_getTransactionByHash', [hash])).toMatchObject({
      ok: true,
      result: { hash, from: account.address.toLowerCase(), to: OTHER, nonce: '0x3', value: '0x5', gas: '0x5208', type: '0x2', maxFeePerGas: '0x1e', blockHash: null, blockNumber: null, transactionIndex: null, input: '0x' }
    })
    // Another site sent nothing, so it is told nothing.
    world.held.add(row('ETH_0_1', 'addresses'))
    expect(await ask('eth_getTransactionByHash', [hash], 'https://other.example')).not.toMatchObject({ result: { hash } })
  })

  it('is sent by nobody who is not connected', async () => {
    const { ask, world } = chain({ held: [] })
    expect(await ask('eth_sendRawTransaction', [await signed()])).toEqual(refused(4100))
    expect(world.asks).toEqual([])
    expect(world.calls).toEqual([])
  })

  it('is not sent when the person declines', async () => {
    const world = worldOf({ held: CONNECTED, ask: () => {}, call: () => [account.address] })
    const { handle } = handlerOf()
    expect(await handle(ORIGIN, { method: 'eth_sendRawTransaction', params: [await signed()] }, world.tools)).toMatchObject({ ok: false })
    expect(world.calls.filter((call) => call.fn === 'sendRawTransaction')).toEqual([])
  })
})

describe('filters', () => {
  it('answers each new block once, then forgets a filter nobody reads', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { ask, head } = chain()
    const made = await ask('eth_newBlockFilter') as { result: string }
    expect(await ask('eth_getFilterChanges', [made.result])).toEqual(ok([]))
    head.at = 12
    expect(await ask('eth_getFilterChanges', [made.result])).toEqual(ok([word('0b'), word('0c')]))
    expect(await ask('eth_getFilterChanges', [made.result])).toEqual(ok([]))
    vi.advanceTimersByTime(6 * 60_000)
    expect(await ask('eth_getFilterChanges', [made.result])).toEqual(refused(-32000))
  })

  it('reads logs from the block after the one it was made at, and names nothing for another site', async () => {
    const { ask, head, world } = chain()
    const made = await ask('eth_newFilter', [{ address: OTHER }]) as { result: string }
    head.at = 13
    expect(await ask('eth_getFilterChanges', [made.result])).toEqual(ok([]))
    expect(world.calls.at(-1)).toMatchObject({ fn: 'getLogs', args: [expect.objectContaining({ fromBlock: '0xb', toBlock: '0xd' })] })
    expect(await ask('eth_getFilterLogs', [made.result])).toEqual(ok([]))
    expect(await ask('eth_getFilterChanges', [made.result], 'https://other.example')).toMatchObject({ ok: false })
    expect(await ask('eth_uninstallFilter', [made.result])).toEqual(ok(true))
    expect(await ask('eth_uninstallFilter', [made.result])).toEqual(ok(false))
  })
})
