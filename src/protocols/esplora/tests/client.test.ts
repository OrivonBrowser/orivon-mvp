import { describe, expect, it } from 'vitest'
import { EsploraError, MAX_RESPONSE_BYTES, createEsploraClient } from '../client.js'
import type { EsploraFetch } from '../client.js'
import { ESPLORA_ENDPOINTS, esploraEndpoints } from '../endpoints.js'

const FIRST = 'https://first.test/api'
const SECOND = 'https://second.test/api'
const ADDRESS = 'bc1qesploraknownaddress000000000000000000'
const OTHER = 'bc1qsomeoneelse0000000000000000000000000'
const TXID = 'a'.repeat(64)

/** What a server answers: built into a fresh `Response` at each request, since a body can be read once. */
interface Canned { readonly body: string, readonly status: number }
type Reply = Canned | Error | Response | ((request: { url: string, init?: RequestInit }) => Canned)
const text = (body: string, status = 200): Canned => ({ body, status })
const json = (value: unknown, status = 200): Canned => text(JSON.stringify(value), status)

/** A fetch answering by `url` and recording every request. */
function rig (answers: Record<string, Reply>): { fetch: EsploraFetch, requests: Array<{ method: string, url: string, body?: string }> } {
  const requests: Array<{ method: string, url: string, body?: string }> = []
  return {
    requests,
    fetch: async (url, init) => {
      requests.push({ method: init?.method ?? 'GET', url, ...(typeof init?.body === 'string' && { body: init.body }) })
      const answer = answers[url]
      if (answer === undefined) return new Response('not found', { status: 404 })
      if (answer instanceof Error) throw answer
      if (answer instanceof Response) return answer
      const canned = typeof answer === 'function' ? answer({ url, ...(init !== undefined && { init }) }) : answer
      return new Response(canned.body, { status: canned.status })
    }
  }
}

const client = (answers: Record<string, Reply>): { client: ReturnType<typeof createEsploraClient>, requests: ReturnType<typeof rig>['requests'] } => {
  const made = rig(answers)
  return { client: createEsploraClient({ fetch: made.fetch, endpoints: [FIRST, SECOND] }), requests: made.requests }
}

const coin = { txid: TXID, vout: 1, value: 5000, status: { confirmed: true, block_height: 800_000, block_hash: 'b'.repeat(64) } }
const failure = async (promise: Promise<unknown>): Promise<string> => await promise.then(() => 'answered', (error: unknown) => error instanceof EsploraError ? error.failure : String(error))

describe('the endpoints', () => {
  it('asks mempool.space and then blockstream.info, and a test build asks only what it names', () => {
    expect(ESPLORA_ENDPOINTS).toEqual(['https://mempool.space/api', 'https://blockstream.info/api'])
    expect(esploraEndpoints()).toBe(ESPLORA_ENDPOINTS)
    expect(esploraEndpoints([])).toBe(ESPLORA_ENDPOINTS)
    expect(esploraEndpoints(['http://127.0.0.1:1'])).toEqual(['http://127.0.0.1:1'])
  })
})

describe('reads', () => {
  it('lists the coins of an address as the module shapes them', async () => {
    const { client: esplora } = client({ [`${FIRST}/address/${ADDRESS}/utxo`]: json([coin, { txid: 'c'.repeat(64), vout: 0, value: 7, status: { confirmed: false } }]) })
    expect(await esplora.utxos(ADDRESS)).toEqual([{ txid: TXID, index: 1, sats: 5000, height: 800_000 }, { txid: 'c'.repeat(64), index: 0, sats: 7, height: null }])
  })

  it('refuses a malformed address and a malformed id before any request is made', async () => {
    const { client: esplora, requests } = client({})
    expect(await failure(esplora.utxos('not an address'))).toBe('invalid')
    expect(await failure(esplora.utxos('../../etc/passwd00'))).toBe('invalid')
    expect(await failure(esplora.txHex('abc'))).toBe('invalid')
    expect(await failure(esplora.tx(`${TXID}/x`))).toBe('invalid')
    expect(requests).toEqual([])
  })

  it('moves to the next server when one cannot answer, answers what is not JSON, a wrong shape or a wrong status', async () => {
    for (const first of [new Error('connect ECONNREFUSED'), text('busy', 503), text('slow down', 429), text('<html>', 200), json({ not: 'a list' }), json([{ txid: 'short', vout: 0, value: 1, status: { confirmed: false } }]), json([{ ...coin, value: -1 }]), json([{ ...coin, vout: 1.5 }])]) {
      const { client: esplora, requests } = client({ [`${FIRST}/address/${ADDRESS}/utxo`]: first, [`${SECOND}/address/${ADDRESS}/utxo`]: json([coin]) })
      expect(await esplora.utxos(ADDRESS)).toHaveLength(1)
      expect(requests.map((request) => request.url.split('/api')[0])).toEqual(['https://first.test', 'https://second.test'])
    }
  })

  it('moves to the next server when the body fails or never ends after the headers', async () => {
    const broken = new Response(new ReadableStream({ start (controller) { controller.error(new TypeError('terminated')) } }), { status: 200 })
    const silent = new Response(new ReadableStream({ start () {} }), { status: 200 })
    for (const first of [broken, silent]) {
      const made = rig({ [`${FIRST}/blocks/tip/height`]: first, [`${SECOND}/blocks/tip/height`]: text('850000') })
      const esplora = createEsploraClient({ fetch: made.fetch, endpoints: [FIRST, SECOND], attemptMs: 50 })
      expect(await esplora.tip()).toBe(850_000)
      expect(made.requests.map((request) => request.url)).toEqual([`${FIRST}/blocks/tip/height`, `${SECOND}/blocks/tip/height`])
    }
  })

  it('takes a 203 as an answer, as mempool.space gives the fee estimates', async () => {
    const { client: esplora, requests } = client({ [`${FIRST}/fee-estimates`]: json({ 1: 20, 3: 10, 6: 5, 144: 1 }, 203) })
    expect(await esplora.feeEstimates()).toEqual({ fastest: 20, fast: 10, normal: 5, economy: 1 })
    expect(requests).toHaveLength(1)
  })

  it('calls an address with more coins than the server lists a limit and tries the next server, not a refusal', async () => {
    const many = client({ [`${FIRST}/address/${ADDRESS}/utxo`]: text('Too many unspent transaction outputs (>500). Contact support', 400), [`${SECOND}/address/${ADDRESS}/utxo`]: text('Too many unspent outputs', 400) })
    expect(await failure(many.client.utxos(ADDRESS))).toBe('limit')
    expect(many.requests).toHaveLength(2)
  })

  it('is unavailable when no server can answer, and does not turn a refusal of the request into a failover', async () => {
    const down = client({ [`${FIRST}/blocks/tip/height`]: text('x', 500), [`${SECOND}/blocks/tip/height`]: new Error('offline') })
    expect(await failure(down.client.tip())).toBe('unavailable')
    expect(down.requests).toHaveLength(2)
    const refused = client({ [`${FIRST}/address/${ADDRESS}/utxo`]: text('Invalid Bitcoin address', 400), [`${SECOND}/address/${ADDRESS}/utxo`]: json([coin]) })
    expect(await failure(refused.client.utxos(ADDRESS))).toBe('invalid')
    expect(refused.requests).toHaveLength(1)
  })

  it('reads at most one mebibyte from a server and passes over one that sends more', async () => {
    const huge = text('1'.repeat(MAX_RESPONSE_BYTES + 1))
    const { client: esplora } = client({ [`${FIRST}/blocks/tip/height`]: huge, [`${SECOND}/blocks/tip/height`]: text('850000') })
    expect(await esplora.tip()).toBe(850_000)
    const allHuge = client({ [`${FIRST}/blocks/tip/height`]: huge, [`${SECOND}/blocks/tip/height`]: huge })
    expect(await failure(allHuge.client.tip())).toBe('unavailable')
  })

  it('answers the height, the fee rates for the four targets and the status of a transaction', async () => {
    const { client: esplora } = client({
      [`${FIRST}/blocks/tip/height`]: text('850001\n'),
      [`${FIRST}/fee-estimates`]: json({ 1: 87.5, 2: 60, 3: 40.1, 4: 30, 6: 22, 25: 8, 144: 2, 504: 1.1 }),
      [`${FIRST}/tx/${TXID}/status`]: json({ confirmed: true, block_height: 849_990, block_hash: 'b'.repeat(64), block_time: 1 })
    })
    expect(await esplora.tip()).toBe(850_001)
    expect(await esplora.feeEstimates()).toEqual({ fastest: 87.5, fast: 40.1, normal: 22, economy: 2 })
    expect(await esplora.tx(TXID)).toEqual({ confirmed: true, height: 849_990 })
  })

  it('takes the nearest faster estimate for a target the server skipped, and never a slower one', async () => {
    const { client: esplora } = client({ [`${FIRST}/fee-estimates`]: json({ 1: 90, 2: 50, 5: 20, 144: 3 }) })
    expect(await esplora.feeEstimates()).toEqual({ fastest: 90, fast: 50, normal: 20, economy: 3 })
    const slow = client({ [`${FIRST}/fee-estimates`]: json({ 6: 9, 144: 2 }), [`${SECOND}/fee-estimates`]: json({ 6: 9, 144: 2 }) })
    expect(await failure(slow.client.feeEstimates())).toBe('unavailable')
  })

  it('answers null for a transaction every server that answered does not know, and the bytes of one it has', async () => {
    const { client: esplora } = client({ [`${SECOND}/tx/${TXID}/hex`]: text('0200aaff') })
    expect(await esplora.txHex(TXID)).toEqual(new Uint8Array([2, 0, 0xaa, 0xff]))
    expect(await esplora.txHex('b'.repeat(64))).toBeNull()
    expect(await esplora.tx('b'.repeat(64))).toBeNull()
    const none = client({ [`${FIRST}/tx/${TXID}/hex`]: new Error('offline'), [`${SECOND}/tx/${TXID}/hex`]: new Error('offline') })
    expect(await failure(none.client.txHex(TXID))).toBe('unavailable')
    const garbled = client({ [`${FIRST}/tx/${TXID}/hex`]: text('zz'), [`${SECOND}/tx/${TXID}/hex`]: text('0200') })
    expect(await garbled.client.txHex(TXID)).toEqual(new Uint8Array([2, 0]))
  })

  it('answers what spends an output: nothing, a transaction a block has, a transaction only in the pool, or null for a transaction no server knows', async () => {
    const spender = 'd'.repeat(64)
    const { client: esplora, requests } = client({
      [`${FIRST}/tx/${TXID}/outspend/0`]: json({ spent: false }),
      [`${FIRST}/tx/${TXID}/outspend/1`]: json({ spent: true, txid: spender, vin: 0, status: { confirmed: true, block_height: 849_990, block_hash: 'b'.repeat(64) } }),
      [`${FIRST}/tx/${TXID}/outspend/2`]: json({ spent: true, txid: spender, vin: 3, status: { confirmed: false } })
    })
    expect(await esplora.outspend(TXID, 0)).toEqual({ spent: false })
    expect(await esplora.outspend(TXID, 1)).toEqual({ spent: true, txid: spender, height: 849_990 })
    expect(await esplora.outspend(TXID, 2)).toEqual({ spent: true, txid: spender, height: null })
    expect(await esplora.outspend('b'.repeat(64), 0)).toBeNull()
    expect(requests.filter((request) => request.url.startsWith(FIRST)).map((request) => request.url.slice(FIRST.length))).toEqual([`/tx/${TXID}/outspend/0`, `/tx/${TXID}/outspend/1`, `/tx/${TXID}/outspend/2`, `/tx/${'b'.repeat(64)}/outspend/0`])
  })

  it('does not take an answer for an output that names no spender, a spender that is not an id, or an index that is not one', async () => {
    const bad = client({
      [`${FIRST}/tx/${TXID}/outspend/0`]: json({ spent: true, status: { confirmed: true, block_height: 5 } }),
      [`${SECOND}/tx/${TXID}/outspend/0`]: json({ spent: true, txid: 'nope', status: { confirmed: false } }),
      [`${FIRST}/tx/${TXID}/outspend/1`]: json({ status: {} }),
      [`${SECOND}/tx/${TXID}/outspend/1`]: text('not json')
    })
    expect(await failure(bad.client.outspend(TXID, 0))).toBe('unavailable')
    expect(await failure(bad.client.outspend(TXID, 1))).toBe('unavailable')
    expect(await failure(bad.client.outspend(TXID, -1))).toBe('invalid')
    expect(await failure(bad.client.outspend(TXID, 1.5))).toBe('invalid')
    expect(await failure(bad.client.outspend('not an id', 0))).toBe('invalid')
  })

  it('stops a read the caller abandoned and does not go on to the next server', async () => {
    const controller = new AbortController()
    const made = rig({ [`${FIRST}/blocks/tip/height`]: () => { controller.abort(new Error('closed')); return text('1') } })
    const esplora = createEsploraClient({ fetch: async (url, init) => { const reply = await made.fetch(url, init); if (init?.signal?.aborted === true) throw init.signal.reason; return reply }, endpoints: [FIRST, SECOND] })
    await expect(esplora.tip({ signal: controller.signal })).rejects.toThrow('closed')
    expect(made.requests).toHaveLength(1)
  })
})

describe('time', () => {
  it('gives a server that never answers only its share of the call, so the next server is asked inside the deadline', async () => {
    const seen: number[] = []
    const esplora = createEsploraClient({
      endpoints: [FIRST, SECOND],
      now: () => 1000,
      fetch: async (url, init) => {
        if (url.startsWith(FIRST)) {
          await new Promise<never>((_resolve, reject) => { init?.signal?.addEventListener('abort', () => { reject(new Error('timed out')) }) })
        }
        seen.push(url.startsWith(FIRST) ? 1 : 2)
        return new Response('850000')
      }
    })
    // An odd number of milliseconds left splits into a half: a timer takes whole milliseconds only.
    expect(await esplora.tip({ deadlineAt: 1000 + 81 })).toBe(850_000)
    expect(seen).toEqual([2])
  })

  it('gives a broadcast what the call has left, and a read at most the attempt time', async () => {
    const limits: number[] = []
    const fetch: EsploraFetch = async (_url, init) => {
      const signal = init?.signal as AbortSignal
      limits.push(signal.aborted ? 0 : 1)
      return new Response('a'.repeat(64))
    }
    const esplora = createEsploraClient({ endpoints: [FIRST, SECOND], fetch, now: () => 0, attemptMs: 50 })
    expect(await esplora.broadcast(new Uint8Array([1, 2, 3]), { deadlineAt: 30_000 })).toBe('a'.repeat(64))
    expect(limits).toEqual([1])
  })
})

describe('the history of an address', () => {
  const tx = (txid: string, height: number | null, paidTo: Array<[string, number]>, spentFrom: Array<[string, number]> = []): unknown => ({
    txid,
    vin: spentFrom.length === 0 ? [{ prevout: null }] : spentFrom.map(([owner, value]) => ({ prevout: { scriptpubkey_address: owner, value } })),
    vout: paidTo.map(([owner, value]) => ({ scriptpubkey_address: owner, value })),
    status: height === null ? { confirmed: false } : { confirmed: true, block_height: height }
  })
  const id = (n: number): string => n.toString(16).padStart(64, '0')

  it('nets what an address received and spent in each transaction, unconfirmed first, an address compared in either case', async () => {
    const { client: esplora } = client({
      [`${FIRST}/address/${ADDRESS}/txs`]: json([
        tx(id(3), null, [[ADDRESS.toUpperCase(), 1000], [OTHER, 5]]),
        tx(id(2), 800_001, [[OTHER, 4000], [ADDRESS, 700]], [[ADDRESS, 5000]]),
        tx(id(1), 800_000, [[ADDRESS, 5000]])
      ])
    })
    expect(await esplora.addressTxs(ADDRESS)).toEqual([{ txid: id(3), height: null, sats: 1000 }, { txid: id(2), height: 800_001, sats: -4300 }, { txid: id(1), height: 800_000, sats: 5000 }])
  })

  it('pages through the confirmed history and lists, from a height on, the unconfirmed and the newer transactions', async () => {
    const first = Array.from({ length: 25 }, (_, n) => tx(id(100 - n), 900 - n, [[ADDRESS, 1]]))
    const second = Array.from({ length: 24 }, (_, n) => tx(id(75 - n), 875 - n, [[ADDRESS, 1]]))
    const answers = { [`${FIRST}/address/${ADDRESS}/txs`]: json([tx(id(500), null, [[ADDRESS, 9]]), ...first]), [`${FIRST}/address/${ADDRESS}/txs/chain/${id(76)}`]: json(second) }
    const all = client(answers)
    expect(await all.client.addressTxs(ADDRESS)).toHaveLength(50)
    expect(all.requests).toHaveLength(2)
    const recent = client(answers)
    const listed = await recent.client.addressTxs(ADDRESS, { sinceHeight: 890 })
    expect(listed.map((entry) => entry.height)).toEqual([null, ...Array.from({ length: 11 }, (_, n) => 900 - n)])
    expect(recent.requests).toHaveLength(1)
  })

  it('keeps paging when unconfirmed transactions fill part of the first page, and when they fill all of it', async () => {
    const pending = (from: number, count: number): unknown[] => Array.from({ length: count }, (_, n) => tx(id(from + n), null, [[ADDRESS, 1]]))
    const confirmed = (count: number): unknown[] => Array.from({ length: count }, (_, n) => tx(id(100 - n), 900 - n, [[ADDRESS, 1]]))
    const some = client({ [`${FIRST}/address/${ADDRESS}/txs`]: json([...pending(500, 30), ...confirmed(20)]), [`${FIRST}/address/${ADDRESS}/txs/chain/${id(81)}`]: json(confirmed(0)) })
    expect(await some.client.addressTxs(ADDRESS)).toHaveLength(50)
    expect(some.requests.map((request) => request.url)).toEqual([`${FIRST}/address/${ADDRESS}/txs`, `${FIRST}/address/${ADDRESS}/txs/chain/${id(81)}`])
    const all = client({ [`${FIRST}/address/${ADDRESS}/txs`]: json(pending(500, 50)), [`${FIRST}/address/${ADDRESS}/txs/chain`]: json(confirmed(10)) })
    expect(await all.client.addressTxs(ADDRESS)).toHaveLength(60)
    expect(all.requests).toHaveLength(2)
  })

  it('is over the limit, not cut short, when an address has more transactions than the module carries', async () => {
    const page = (from: number): unknown => Array.from({ length: 25 }, (_, n) => tx(id(from - n), 100_000 - (from - n), [[ADDRESS, 1]]))
    const answers: Record<string, Reply> = { [`${FIRST}/address/${ADDRESS}/txs`]: json(page(5000)) }
    for (let from = 5000; from > 5000 - 25 * 45; from -= 25) answers[`${FIRST}/address/${ADDRESS}/txs/chain/${id(from - 24)}`] = json(page(from - 25))
    expect(await failure(client(answers).client.addressTxs(ADDRESS))).toBe('limit')
  })
})

describe('broadcast', () => {
  const RAW = new Uint8Array([2, 0, 0, 0, 1, 0xff])

  it('posts the transaction as hexadecimal to the first server and answers its id', async () => {
    const { client: esplora, requests } = client({ [`${FIRST}/tx`]: text(`${TXID}\n`) })
    expect(await esplora.broadcast(RAW)).toBe(TXID)
    expect(requests).toEqual([{ method: 'POST', url: `${FIRST}/tx`, body: '02000000 01ff'.replace(' ', '') }])
  })

  it('is sent once: a server that fails is not retried and no other server is given the transaction', async () => {
    for (const first of [new Error('reset'), text('oops', 500), text('', 200), text('not an id', 200)]) {
      const { client: esplora, requests } = client({ [`${FIRST}/tx`]: first, [`${SECOND}/tx`]: text(TXID) })
      expect(await failure(esplora.broadcast(RAW))).toBe('unavailable')
      expect(requests).toHaveLength(1)
    }
  })

  it('gives up on a send whose answer never ends once the call has no time left, and gives no other server the transaction', async () => {
    const silent = new Response(new ReadableStream({ start () {} }), { status: 200 })
    const made = rig({ [`${FIRST}/tx`]: silent, [`${SECOND}/tx`]: text(TXID) })
    const esplora = createEsploraClient({ fetch: made.fetch, endpoints: [FIRST, SECOND] })
    expect(await failure(esplora.broadcast(RAW, { deadlineAt: Date.now() + 50 }))).toBe('unavailable')
    expect(made.requests.map((request) => request.url)).toEqual([`${FIRST}/tx`])
  })

  it('answers invalid for bytes the server refuses as a transaction, without asking another server', async () => {
    const { client: esplora, requests } = client({ [`${FIRST}/tx`]: text('sendrawtransaction RPC error: {"code":-22,"message":"TX decode failed"}', 400), [`${SECOND}/tx`]: text(TXID) })
    expect(await failure(esplora.broadcast(RAW))).toBe('invalid')
    expect(requests).toHaveLength(1)
  })
})
