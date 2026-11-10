import { beforeEach, describe, expect, it } from 'vitest'
import { createSwarmStorage, leadState } from '../swarm-storage.js'
import type { Confirm, PurchaseFacts, StorageDeps, SwarmStorage } from '../swarm-storage.js'
import { XBZZ_TOKEN_ADDRESS } from '../../../protocols/swarm-node/postage.js'
import type { LocalNodeState } from '../../../protocols/local-node/protocol.js'

const ADDRESS = `0x${'ab'.repeat(20)}`
const BATCH = 'cd'.repeat(32)
const ENDPOINT = 'http://127.0.0.1:20001'
const XDAI = 10n ** 17n
const XBZZ = 5n * 10n ** 16n

const quoteBody = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  depth: 18, days: 30, amountPerChunk: '10000000000', planCostPlur: String(10_000_000_000n << 18n), settlementDepositPlur: '0', walletAddress: ADDRESS,
  walletBzzPlur: String(10n ** 16n), walletXdaiWei: String(XDAI), bzzToAcquirePlur: '0', swapInputWei: '0', gasReserveWei: '15000000000000000', xdaiRequiredWei: '0', xdaiToSendWei: '0', sufficientFunds: true, ...over
})
const stampBody = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ batchID: BATCH, usable: true, exists: true, depth: 18, bucketDepth: 16, utilization: 0, batchTTL: 30 * 86_400, ...over })

interface Seen { readonly events: string[], readonly urls: string[] }
interface Replies {
  quote: () => Response | Promise<Response>
  buy: () => Response | Promise<Response>
  stamps: () => Response
}

let clock = 0
let seen: Seen
let replies: Replies
let node: LocalNodeState
let address: string | undefined
let chain: StorageDeps['chain']
let gateAnswer: boolean
let scheduled: Array<{ run: () => void, ms: number, live: boolean }>
let pushes: number
let storage: SwarmStorage

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const rpc = (result: string): string => JSON.stringify({ jsonrpc: '2.0', id: 1, result })

beforeEach(() => {
  clock = 1_000_000
  seen = { events: [], urls: [] }
  node = { state: 'ready', peers: 12 }
  address = ADDRESS
  gateAnswer = true
  scheduled = []
  pushes = 0
  chain = async (body) => {
    const request = JSON.parse(body) as { method: string, params: unknown[] }
    seen.events.push(`chain ${request.method}`)
    return request.method === 'eth_getBalance' ? rpc(`0x${XDAI.toString(16)}`) : rpc(`0x${XBZZ.toString(16)}`)
  }
  replies = {
    quote: () => json(quoteBody()),
    buy: () => json({ batchId: BATCH }, 201),
    stamps: () => json({ stamps: [stampBody({ usable: false, propagating: true })] })
  }
  storage = build()
})

function build (extra: Partial<StorageDeps> = {}): SwarmStorage {
  return createSwarmStorage({
    node: { ensure: async () => node, state: () => node, endpoint: () => ENDPOINT },
    fetch: async (url, init) => {
      const path = url.slice(ENDPOINT.length)
      seen.urls.push(`${init?.method ?? 'GET'} ${path}`)
      if (path.startsWith('/v0/storage/quote')) return await replies.quote()
      if (path.startsWith('/v0/storage/buy')) { seen.events.push('buy sent'); return await replies.buy() }
      if (path === '/stamps') return replies.stamps()
      return new Response('', { status: 404 })
    },
    address: () => address,
    ...(chain === undefined ? {} : { chain: async (body: string) => await (chain as NonNullable<typeof chain>)(body) }),
    gate: {
      open: (purchase) => { seen.events.push(`open ${JSON.stringify({ ...purchase, amountPerChunk: String(purchase.amountPerChunk) })}`); return gateAnswer },
      close: () => { seen.events.push('close') }
    },
    changed: () => { pushes += 1 },
    now: () => clock,
    later: (run, ms) => {
      const entry = { run: () => { entry.live = false; run() }, ms, live: true }
      scheduled.push(entry)
      return () => { entry.live = false }
    },
    ...extra
  })
}

const yes: Confirm = async () => true
const no: Confirm = async () => false

describe('the uploads', () => {
  it('shows none when nothing publishes, and the views the publisher gives when it does, in words only', () => {
    expect(storage.view().uploads).toEqual([])
    const uploads = [{ phase: 'paused' as const, words: 'Waiting for credit.', site: 'example.eth', bytes: 4096, files: 3 }]
    expect(build({ uploads: () => uploads }).view().uploads).toEqual(uploads)
  })
})

describe('the wallet', () => {
  it('shows nothing of a wallet the node has not made, and does not start the node to read it', () => {
    address = undefined
    expect(storage.view()).toMatchObject({ node: 'ready', wallet: { state: 'unknown' }, phase: 'idle', batches: [] })
    expect(storage.view().address).toBeUndefined()
    expect(seen.urls).toEqual([])
  })

  it('reads the xDAI and the xBZZ of the address through the chain, in words', async () => {
    const view = await storage.read()
    expect(view.address).toBe(ADDRESS)
    expect(view.wallet).toEqual({ state: 'read', xdai: '0.1 xDAI', xbzz: '5 xBZZ' })
    expect(seen.events.filter((event) => event.startsWith('chain')).sort()).toEqual(['chain eth_call', 'chain eth_getBalance'])
  })

  it('asks the token contract for the xBZZ, and the address for the xDAI', async () => {
    const bodies: string[] = []
    chain = async (body) => { bodies.push(body); return rpc('0x0') }
    storage = build()
    await storage.read()
    const requests = bodies.map((body) => JSON.parse(body) as { method: string, params: Array<string | { to: string, data: string }> })
    expect(requests.find((request) => request.method === 'eth_getBalance')?.params[0]).toBe(ADDRESS)
    const call = requests.find((request) => request.method === 'eth_call')?.params[0] as { to: string, data: string }
    expect(call.to).toBe(XBZZ_TOKEN_ADDRESS)
    expect(call.data).toBe(`0x70a08231${'0'.repeat(24)}${'ab'.repeat(20)}`)
  })

  it('says the balances cannot be read when no chain answers, and when it answers with something else', async () => {
    chain = undefined
    storage = build()
    expect((await storage.read()).wallet).toEqual({ state: 'unreadable' })
    chain = async () => 'not json'
    storage = build()
    expect((await storage.read()).wallet).toEqual({ state: 'unreadable' })
    chain = async () => JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32002, message: 'unavailable' } })
    storage = build()
    expect((await storage.read()).wallet).toEqual({ state: 'unreadable' })
  })

  it('stops waiting for a chain that does not answer', async () => {
    chain = async () => await new Promise<string>(() => {})
    storage = build()
    const pending = storage.read()
    await Promise.resolve()
    const timer = scheduled.find((entry) => entry.ms === 25_000)
    expect(timer).toBeDefined()
    timer?.run()
    expect((await pending).wallet).toEqual({ state: 'unreadable' })
  })
})

describe('the batches', () => {
  it('are listed with what they hold, how full they are and how long they last', async () => {
    replies.stamps = () => json({ stamps: [stampBody({ usable: true, utilization: 2, depth: 18, batchTTL: 40 * 86_400 })] })
    const view = await storage.read()
    expect(view.batches).toEqual([{ state: 'usable', words: 'Ready to upload to.', holds: expect.stringMatching(/^Holds about [\d.]+ [KMG]B$/) as string, used: '50% of its fullest part used', left: '40 days left' }])
  })

  it('are not asked of a node that is not ready', async () => {
    node = { state: 'starting', peers: 2 }
    await storage.read()
    expect(seen.urls).toEqual([])
  })

  it('ignore what the node lists that is not a batch', async () => {
    replies.stamps = () => json({ stamps: [{ batchID: 'x' }, null, stampBody()] })
    expect((await storage.read()).batches).toHaveLength(1)
  })

  it('stand for the node in a report by the best of them', () => {
    const stamp = (over: Record<string, unknown>): Parameters<typeof leadState>[0][number] => ({ batchId: BATCH, usable: true, propagating: false, exists: true, depth: 18, bucketDepth: 16, utilization: 0, ttlSeconds: 86_400 * 30, ...over }) as never
    expect(leadState([])).toBe('none')
    expect(leadState([stamp({ utilization: 4 }), stamp({})])).toBe('usable')
    expect(leadState([stamp({ exists: false }), stamp({ usable: false, propagating: true })])).toBe('waiting')
    expect(leadState([stamp({ exists: false })])).toBe('expired')
    expect(leadState([stamp({ utilization: 100 }), stamp({ ttlSeconds: 3600 })])).toBe('nearly-expired')
  })
})

describe('a quote', () => {
  it('asks the node for the depth and days of the size chosen, and shows what it costs and holds', async () => {
    const view = await storage.quote('medium', 30)
    expect(seen.urls).toEqual(['GET /v0/storage/quote?depth=18&days=30'])
    expect(view.quote).toMatchObject({ size: 'medium', days: 30, buyable: true })
    expect(view.quote?.words).toMatch(/for 30 days costs 0\.2621 xBZZ, and up to 0\.015 xDAI in fees\.$/)
    expect(view.phase).toBe('idle')
  })

  it('is refused for a size or a duration that is not offered, before the node is asked', async () => {
    for (const [size, days] of [['gigantic', 30], ['medium', 31], ['medium', 0]] as const) {
      const view = await storage.quote(size, days)
      expect(view.problem).toBe('That size or duration is not offered.')
    }
    expect(seen.urls).toEqual([])
  })

  it('says what the wallet lacks, and offers no purchase', async () => {
    replies.quote = () => json(quoteBody({ walletBzzPlur: '0', walletXdaiWei: '0', sufficientFunds: false }))
    const view = await storage.quote('medium', 30)
    expect(view.quote?.buyable).toBe(false)
    expect(view.quote?.shortfall).toBe('The wallet needs 0.2621 xBZZ and 0.015 xDAI for fees more.')
  })

  it('offers no purchase when the node would swap for the xBZZ or buy a chequebook deposit with it', async () => {
    replies.quote = () => json(quoteBody({ bzzToAcquirePlur: '5' }))
    expect((await storage.quote('medium', 30)).quote?.buyable).toBe(false)
    replies.quote = () => json(quoteBody({ settlementDepositPlur: '5' }))
    expect((await storage.quote('medium', 30)).quote?.buyable).toBe(false)
    replies.quote = () => json(quoteBody({ sufficientFunds: false }))
    expect((await storage.quote('medium', 30)).quote?.buyable).toBe(false)
  })

  it('is not believed when it names another wallet than the one the browser knows', async () => {
    replies.quote = () => json(quoteBody({ walletAddress: `0x${'12'.repeat(20)}` }))
    const view = await storage.quote('medium', 30)
    expect(view.quote).toBeUndefined()
    expect(view.problem).toMatch(/not the one the browser knows/)
  })

  it('says why when the node is not there, answers an error, or says what is not a quote', async () => {
    node = { state: 'starting', peers: 1 }
    expect((await storage.quote('medium', 30)).problem).toMatch(/still finding peers/)
    node = { state: 'failed', reason: 'it broke' }
    expect((await storage.quote('medium', 30)).problem).toBe('The Swarm node could not start: it broke')
    node = { state: 'off', reason: 'Swarm is switched off.' }
    expect((await storage.quote('medium', 30)).problem).toBe('Swarm is switched off.')
    node = { state: 'ready', peers: 8 }
    replies.quote = () => json({ error: 'no chain' }, 503)
    expect((await storage.quote('medium', 30)).problem).toBe('The node could not price this: no chain.')
    replies.quote = () => json({ nonsense: true })
    expect((await storage.quote('medium', 30)).problem).toMatch(/does not understand/)
    replies.quote = () => { throw new Error('refused') }
    expect((await storage.quote('medium', 30)).problem).toMatch(/did not answer/)
  })
})

describe('a quote whose price does not add up', () => {
  const cheap = (): Record<string, unknown> => quoteBody({ planCostPlur: '1' })
  const dearer = (): Record<string, unknown> => quoteBody({ planCostPlur: String((10_000_000_000n << 18n) + 1n) })
  const otherDepth = (): Record<string, unknown> => quoteBody({ depth: 22, planCostPlur: String(10_000_000_000n << 22n) })
  const otherDays = (): Record<string, unknown> => quoteBody({ days: 31 })
  const cases: ReadonlyArray<readonly [string, () => Record<string, unknown>]> = [
    ['a price lower than the amount for each chunk comes to', cheap],
    ['a price higher than the amount for each chunk comes to', dearer],
    ['a depth other than the size chosen', otherDepth],
    ['a number of days other than the duration asked', otherDays]
  ]

  for (const [what, body] of cases) {
    it(`is refused for ${what}, and shows no quote`, async () => {
      replies.quote = () => json(body())
      const view = await storage.quote('medium', 30)
      expect(view.quote).toBeUndefined()
      expect(view.problem).toBe('The node answered with a price that does not add up, so nothing was bought. Try again in a moment.')
      expect(storage.reading().purchases['quote-refused']).toBe(1)
    })

    it(`asks the person nothing and opens the gate for nothing for ${what}`, async () => {
      replies.quote = () => json(body())
      let asked = false
      const view = await storage.buy('medium', 30, async () => { asked = true; return true })
      expect(asked).toBe(false)
      expect(seen.events).toEqual([])
      expect(seen.urls.filter((url) => url.startsWith('POST'))).toEqual([])
      expect(view.phase).toBe('idle')
      expect(view.problem).toMatch(/does not add up/)
      expect(storage.reading().purchases).toMatchObject({ 'quote-refused': 1, bought: 0 })
    })
  }

  it('is not remembered: a quote that adds up is shown and bought afterwards', async () => {
    replies.quote = () => json(cheap())
    await storage.quote('medium', 30)
    replies.quote = () => json(quoteBody())
    const view = await storage.quote('medium', 30)
    expect(view.quote).toMatchObject({ size: 'medium', days: 30, buyable: true })
    expect(view.problem).toBeUndefined()
  })

  it('is judged on the depth of every size, not only the first', async () => {
    for (const [id, depth] of [['small', 17], ['large', 20], ['huge', 22]] as const) {
      replies.quote = () => json(quoteBody({ depth, planCostPlur: String(10_000_000_000n << BigInt(depth)) }))
      expect((await storage.quote(id, 30)).quote, id).toMatchObject({ size: id })
    }
    storage = build()
    replies.quote = () => json(quoteBody({ depth: 20, planCostPlur: String(10_000_000_000n << 20n) }))
    const view = await storage.quote('huge', 30)
    expect(view.quote).toBeUndefined()
    expect(view.problem).toMatch(/does not add up/)
  })
})

describe('a purchase', () => {
  it('prices again, asks the person with the facts, opens the gate for exactly that purchase, buys, and shuts the gate', async () => {
    let asked: PurchaseFacts | undefined
    const view = await storage.buy('medium', 30, async (facts) => { asked = facts; seen.events.push('confirmed'); return true })
    expect(asked).toEqual({ size: expect.stringMatching(/^A site with images, holds about [\d.]+ [KMG]B$/) as string, days: 30, cost: '0.2621 xBZZ', fees: '0.015 xDAI', wallet: ADDRESS })
    expect(seen.events).toEqual([
      'confirmed',
      `open ${JSON.stringify({ kind: 'buy', depth: 18, amountPerChunk: '10000000000', immutable: true })}`,
      'buy sent',
      'close'
    ])
    expect(seen.urls[0]).toBe('GET /v0/storage/quote?depth=18&days=30')
    expect(seen.urls[1]).toBe('POST /v0/storage/buy?depth=18&amountPerChunk=10000000000&immutable=true')
    expect(view.phase).toBe('waiting')
    expect(storage.reading().purchases.bought).toBe(1)
  })

  it('keeps the gate shut when the person says no, and counts it', async () => {
    const view = await storage.buy('medium', 30, no)
    expect(seen.events).toEqual([])
    expect(seen.urls).toEqual(['GET /v0/storage/quote?depth=18&days=30'])
    expect(view.phase).toBe('idle')
    expect(storage.reading().purchases).toMatchObject({ declined: 1, bought: 0 })
  })

  it('asks nobody when the wallet cannot pay, and opens nothing', async () => {
    replies.quote = () => json(quoteBody({ walletBzzPlur: '0', sufficientFunds: false }))
    let asked = false
    const view = await storage.buy('medium', 30, async () => { asked = true; return true })
    expect(asked).toBe(false)
    expect(seen.events).toEqual([])
    expect(view.problem).toBe('The wallet needs 0.2621 xBZZ more.')
    expect(storage.reading().purchases['not-funded']).toBe(1)
  })

  it('asks nobody when the node would swap for the xBZZ', async () => {
    replies.quote = () => json(quoteBody({ bzzToAcquirePlur: '7' }))
    await storage.buy('medium', 30, yes)
    expect(seen.events).toEqual([])
    expect(storage.reading().purchases['not-funded']).toBe(1)
  })

  it('does not buy when the node cannot be priced', async () => {
    node = { state: 'starting', peers: 0 }
    await storage.buy('medium', 30, yes)
    expect(seen.events).toEqual([])
    expect(storage.reading().purchases['not-ready']).toBe(1)
  })

  it('shuts the gate when the node refuses, and says so with the node\'s reason', async () => {
    replies.buy = () => json({ error: 'a purchase is already running' }, 409)
    const view = await storage.buy('medium', 30, yes)
    expect(seen.events.at(-1)).toBe('close')
    expect(view.problem).toBe('The node did not buy the storage: a purchase is already running. Check the batches below in a few minutes before trying again.')
    expect(storage.reading().purchases['node-refused']).toBe(1)
    expect(view.phase).toBe('idle')
  })

  it('shuts the gate when the node cannot be reached, and does not call the purchase refused', async () => {
    replies.buy = () => { throw new Error('socket hang up') }
    const view = await storage.buy('medium', 30, yes)
    expect(seen.events.at(-1)).toBe('close')
    expect(view.problem).toMatch(/may still go through/)
    expect(storage.reading().purchases).toMatchObject({ failed: 1, 'node-refused': 0 })
  })

  it('does not take an answer without a batch for a purchase', async () => {
    replies.buy = () => json({ batchId: 'nope' }, 201)
    await storage.buy('medium', 30, yes)
    expect(storage.reading().purchases).toMatchObject({ bought: 0, 'node-refused': 1 })
    replies.buy = () => json({ batchId: BATCH }, 200)
    await storage.buy('medium', 30, yes)
    expect(storage.reading().purchases).toMatchObject({ bought: 0, 'node-refused': 2 })
  })

  it('does not start while another purchase\'s window is open', async () => {
    gateAnswer = false
    await storage.buy('medium', 30, yes)
    expect(seen.urls.some((url) => url.startsWith('POST'))).toBe(false)
    expect(storage.reading().purchases.busy).toBe(1)
  })

  it('does one thing at a time: a second purchase while the first waits for the person is not started', async () => {
    let answer: (sure: boolean) => void = () => {}
    const first = storage.buy('medium', 30, async () => await new Promise<boolean>((resolve) => { answer = resolve }))
    await Promise.resolve()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(storage.view().phase).toBe('confirming')
    const second = await storage.buy('large', 90, yes)
    expect(second.phase).toBe('confirming')
    expect(storage.reading().purchases.busy).toBe(1)
    expect(seen.urls.filter((url) => url.startsWith('POST'))).toEqual([])
    answer(true)
    await first
    expect(seen.urls.filter((url) => url.startsWith('POST'))).toHaveLength(1)
  })

  it('is refused for a size or duration that is not offered, without asking the node', async () => {
    await storage.buy('gigantic', 30, yes)
    expect(seen.urls).toEqual([])
    expect(seen.events).toEqual([])
  })
})

describe('the minute after a purchase', () => {
  it('counts down to when the network is expected to know the batch, and ends when the node says it is usable', async () => {
    const view = await storage.buy('medium', 30, yes)
    expect(view.waitEndsAt).toBe(clock + 70_000)
    expect(view.phase).toBe('waiting')
    expect(view.batches[0]?.state).toBe('waiting')
    const step = scheduled.filter((entry) => entry.live)
    expect(step.map((entry) => entry.ms)).toEqual([5_000])

    clock += 5_000
    replies.stamps = () => json({ stamps: [stampBody({ usable: false, propagating: true })] })
    step[0]?.run()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(storage.view().phase).toBe('waiting')
    const next = scheduled.filter((entry) => entry.live)
    expect(next).toHaveLength(1)

    clock += 70_000
    replies.stamps = () => json({ stamps: [stampBody({})] })
    next[0]?.run()
    await new Promise((resolve) => setTimeout(resolve, 0))
    const done = storage.view()
    expect(done.phase).toBe('idle')
    expect(done.waitEndsAt).toBeUndefined()
    expect(done.batches[0]?.state).toBe('usable')
    expect(scheduled.filter((entry) => entry.live)).toEqual([])
  })

  it('stops following the batch once the network has had twice the time, usable or not', async () => {
    await storage.buy('medium', 30, yes)
    clock += 141_000
    scheduled.filter((entry) => entry.live)[0]?.run()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(storage.view().phase).toBe('idle')
    expect(scheduled.filter((entry) => entry.live)).toEqual([])
  })

  it('does not stop a new quote from being asked', async () => {
    await storage.buy('medium', 30, yes)
    replies.quote = () => json(quoteBody({ depth: 17, days: 7, planCostPlur: String(10_000_000_000n << 17n) }))
    const view = await storage.quote('small', 7)
    expect(view.phase).toBe('waiting')
    expect(view.quote?.size).toBe('small')
  })
})

describe('what a report may say', () => {
  it('is the purchases by outcome and the state of the best batch, and nothing else', async () => {
    await storage.buy('medium', 30, no)
    await storage.buy('medium', 30, yes)
    const reading = storage.reading()
    expect(Object.keys(reading)).toEqual(['purchases', 'batch'])
    expect(reading.purchases).toEqual({ bought: 1, declined: 1, 'not-funded': 0, 'not-ready': 0, busy: 0, 'node-refused': 0, failed: 0, 'quote-refused': 0 })
    expect(reading.batch).toBe('waiting')
    expect(JSON.stringify(reading)).not.toMatch(/0x|ab{20}|cd{20}/)
  })

  it('pushes the page each time the view changes', async () => {
    await storage.quote('medium', 30)
    expect(pushes).toBeGreaterThan(0)
  })
})
