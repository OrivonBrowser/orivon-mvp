// `eth_subscribe` through the door: what a connected page is told of new blocks and logs, when the head moves, under its own grant, and what is refused.
import { describe, expect, it } from 'vitest'
import { fail } from '../../../../../broker/errors.js'
import type { OrivonUse } from '../../../../../contracts/index.js'
import { CHAIN_LOST_AFTER, createChain } from '../chain.js'
import { LIVE_MS, MAX_BLOCKS, MAX_LOG_BLOCKS, MAX_SUBSCRIPTIONS, createSubscriptions } from '../subscriptions.js'
import { CONNECTED, HASH, MINE, ORIGIN, OTHER, handlerOf, refused, row, worldOf } from './support.js'

const hex = (value: number): string => `0x${value.toString(16)}`

/** A node at a head that a test moves. */
function node () {
  const state = { head: 100, failing: false }
  const asked: string[] = []
  const read = async (method: string, params: readonly unknown[]): Promise<unknown> => {
    asked.push(method)
    if (state.failing) throw new Error('not now')
    if (method === 'eth_blockNumber') return hex(state.head)
    if (method === 'eth_getBlockByNumber') return { number: params[0], hash: `0x${String(params[0]).slice(2)}`, transactions: ['0x01'] }
    const { fromBlock, toBlock } = params[0] as { fromBlock: string, toBlock: string }
    return [{ fromBlock, toBlock }]
  }
  return { state, read, asked }
}

const subscribed = (result: { told: Record<string, unknown> }): Record<string, unknown> => ({ ...result.told })

describe('subscriptions', () => {
  it('tells each new block once, as a header without its transactions, and nothing while the head stays', async () => {
    const at = node()
    const subscriptions = createSubscriptions(() => 'a')
    const made = await subscriptions.start(ORIGIN, ['newHeads'], at.read)
    expect(made.value).toBe('0xa')
    let told = subscribed(made)
    expect((await subscriptions.look(told, at.read)).events).toEqual([])
    at.state.head = 102
    const looked = await subscriptions.look(told, at.read)
    expect(looked.events).toEqual([101, 102].map((block) => ({ name: 'message', value: { type: 'eth_subscription', data: { subscription: '0xa', result: { number: hex(block), hash: `0x${hex(block).slice(2)}` } } } })))
    told = { ...told, ...looked.told }
    expect((await subscriptions.look(told, at.read)).events).toEqual([])
  })

  it('tells only the newest blocks to a page that fell behind, and tries a failed read again', async () => {
    const at = node()
    const subscriptions = createSubscriptions()
    const told = subscribed(await subscriptions.start(ORIGIN, ['newHeads'], at.read))
    at.state.head = 200
    at.state.failing = true
    expect((await subscriptions.look(told, at.read)).events).toEqual([])
    at.state.failing = false
    expect((await subscriptions.look(told, at.read)).events).toHaveLength(MAX_BLOCKS)
  })

  it('asks for no more logs than a query may span after a long sleep, and lets go of a range that cannot be answered', async () => {
    const at = node()
    const subscriptions = createSubscriptions(() => 'b')
    let told = subscribed(await subscriptions.start(ORIGIN, ['logs'], at.read))
    at.state.head = 5_000
    const range = async (): Promise<unknown> => {
      const looked = await subscriptions.look(told, at.read)
      told = { ...told, ...looked.told }
      return (looked.events[0]?.value as { data: { result: unknown } } | undefined)?.data.result
    }
    expect(await range()).toEqual({ fromBlock: hex(5_000 - MAX_LOG_BLOCKS + 1), toBlock: hex(5_000) })
    at.state.head = 5_100
    const refusing = async (method: string, params: readonly unknown[]): Promise<unknown> => { if (method === 'eth_getLogs') throw new Error('too many'); return await at.read(method, params) }
    told = { ...told, ...(await subscriptions.look(told, refusing)).told }
    expect(await range()).toEqual({ fromBlock: hex(5_100 - MAX_BLOCKS + 1), toBlock: hex(5_100) })
  })

  it('wants the head only while a page that waits holds one', async () => {
    const at = node()
    let now = 0
    const subscriptions = createSubscriptions(undefined, () => now)
    expect(subscriptions.any()).toBe(false)
    const told = subscribed(await subscriptions.start(ORIGIN, ['newHeads'], at.read))
    now = LIVE_MS - 1
    expect(subscriptions.any()).toBe(true)
    await subscriptions.look(told, at.read)
    now += LIVE_MS - 1
    expect(subscriptions.any()).toBe(true)
    // The page is gone: nothing looks for it any more.
    now += 1
    expect(subscriptions.any()).toBe(false)
  })

  it('reads the logs of the new blocks with the filter the page gave', async () => {
    const at = node()
    const subscriptions = createSubscriptions(() => 'b')
    const told = subscribed(await subscriptions.start(ORIGIN, ['logs', { address: '0x1', topics: [null], fromBlock: '0x0' }], at.read))
    at.state.head = 103
    const { events } = await subscriptions.look(told, at.read)
    expect(events).toEqual([{ name: 'message', value: { type: 'eth_subscription', data: { subscription: '0xb', result: { fromBlock: hex(101), toBlock: hex(103) } } } }])
  })

  it('ends one by its id, only for the site that holds it, and keeps a bound of them for a site', async () => {
    let next = 0
    const subscriptions = createSubscriptions(() => String(next++))
    const at = node()
    await subscriptions.start(ORIGIN, ['newHeads'], at.read)
    expect(subscriptions.end('https://other.example', ['0x0'])).toEqual({ value: false, told: {} })
    expect(subscriptions.end(ORIGIN, ['0x0'])).toEqual({ value: true, told: { 'sub:0x0': null } })
    expect(subscriptions.any()).toBe(false)
    for (let each = 0; each <= MAX_SUBSCRIPTIONS; each += 1) await subscriptions.start(ORIGIN, ['newHeads'], at.read)
    expect(subscriptions.end(ORIGIN, ['0x1'])).toEqual({ value: false, told: {} })
  })

  it('refuses the kinds it does not carry', async () => {
    const subscriptions = createSubscriptions()
    for (const [kind, code] of [['syncing', 4200], ['newPendingTransactions', 4200], ['other', -32602]] as const) await expect(subscriptions.start(ORIGIN, [kind], node().read)).rejects.toMatchObject({ code })
  })
})

describe('through the door', () => {
  const tools = () => worldOf({ held: CONNECTED, call: (_code, fn) => fn === 'blockNumber' ? 100 : null }).tools

  it('answers eth_subscribe an id for a connected site and 4200 for one that is not, and eth_unsubscribe true', async () => {
    const door = handlerOf()
    const made = await door.handle(ORIGIN, { method: 'eth_subscribe', params: ['newHeads'] }, tools())
    expect(made).toMatchObject({ ok: true })
    const id = (made as { result: string }).result
    expect(id).toMatch(/^0x[0-9a-f]{32}$/)
    expect(await door.handle(ORIGIN, { method: 'eth_unsubscribe', params: [id] }, tools())).toEqual({ ok: true, result: true })
    expect(await door.handle(ORIGIN, { method: 'eth_subscribe', params: ['newHeads'] }, worldOf().tools)).toEqual(refused(4200))
  })

  it('tells a page that waits of the new block and its logs, read under the grants of the page', async () => {
    let head = 100
    let kept: Record<string, unknown> = {}
    const at = worldOf({
      held: CONNECTED,
      call: (code, fn, args, world) => {
        if (fn === 'getAddresses') return [MINE]
        if (!world.held.has(row(code, 'read'))) throw fail('denied', 'no')
        if (fn === 'blockNumber') return head
        if (fn === 'getBlock') return { number: Number(args[0]), hash: HASH, parentHash: HASH, timestamp: 0, gasLimit: 0, gasUsed: 0, baseFeePerGas: null, miner: OTHER, transactions: [HASH] }
        return fn === 'getLogs' ? [] : null
      }
    })
    const door = handlerOf({ told: (told) => { kept = { ...kept, ...told } } })
    for (const params of [['newHeads'], ['logs', {}]]) expect(await door.handle(ORIGIN, { method: 'eth_subscribe', params }, at.tools)).toMatchObject({ ok: true })
    kept = { ...kept, accounts: [MINE], chain: 1 }
    expect(await door.watch(ORIGIN, kept, at.tools)).toMatchObject({ events: [] })
    head = 101
    at.calls.length = 0
    const looked = await door.watch(ORIGIN, kept, at.tools)
    expect(looked?.events).toMatchObject([{ name: 'message', value: { type: 'eth_subscription', data: { result: { number: '0x65' } } } }])
    expect(at.calls.map(({ fn }) => fn)).toEqual(['getAddresses', 'blockNumber', 'getBlock', 'getLogs'])
    // The grant taken back: the browser refuses the read, and the page is told of no block.
    at.held.delete(row('ETH_NET_0_1_READONLY', 'read'))
    head = 102
    expect(await door.watch(ORIGIN, { ...kept, ...looked?.told as object }, at.tools)).toMatchObject({ events: [] })
  })

  it('keeps nothing when the revoked connection reads nothing', async () => {
    const at = worldOf({ held: CONNECTED, call: () => { throw fail('denied', 'no') } })
    expect(await handlerOf().handle(ORIGIN, { method: 'eth_subscribe', params: ['newHeads'] }, at.tools)).toMatchObject({ ok: false })
  })
})

describe('a chain that stops answering', () => {
  it('is still answered, and says so after some failed reads', async () => {
    let now = 0
    let failing = false
    const use = (async () => ({ chainId: async () => { if (failing) throw new Error('no'); return 1 } })) as unknown as OrivonUse
    const chain = createChain(() => now)
    expect(await chain(use)).toBe(1)
    failing = true
    for (let each = 0; each < CHAIN_LOST_AFTER; each += 1) {
      now += 10_000
      expect(await chain(use)).toBe(1)
    }
    expect(chain.unreachable()).toBe(true)
    failing = false
    now += 10_000
    await chain(use)
    expect(chain.unreachable()).toBe(false)
  })
})
