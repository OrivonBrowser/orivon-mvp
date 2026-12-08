import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Hex } from 'viem'
import { answerEthRpc } from '../eth-rpc.js'
import type { EthSource } from '../eth-rpc.js'
import { ASK_LOGS_METHOD } from '../../../../protocols/verifier-host/light-client/server-ask.js'
import { FIRST_PIECE_BLOCKS, PIECE_OVERHEAD_MS, REPLY_MARGIN_MS, WHOLE_RETRY_MS, namedBlocks, planPiece, readLogs } from '../log-reads.js'
import { ResolutionError } from '../../../../protocols/resolution/records.js'
import type { EthRpcReply, HostRequest } from '../../../../protocols/verifier-host/protocol.js'

type Read = Extract<HostRequest, { kind: 'eth-rpc' }>
const ADDRESS = '0x'.padEnd(42, '1')
const logs = (fromBlock: string, toBlock: string, extra: Partial<Read> = {}): Read => ({ kind: 'eth-rpc', method: 'eth_getLogs', params: [{ fromBlock, toBlock, address: [ADDRESS] }], ...extra })
const hex = (block: number): string => `0x${block.toString(16)}`
const HEAD = 0x100000
const FROM = 0x1000
/** A range of 1024 blocks, the widest a page may ask. */
const WIDE = logs(hex(FROM), hex(FROM + 1023))
const numberOf = (tag: unknown): number => tag === undefined || tag === 'latest' ? HEAD : Number(BigInt(tag as string))
const log = (block: number): { blockNumber: string, logIndex: string, address: string } => ({ blockNumber: hex(block), logIndex: '0x0', address: ADDRESS })

interface World {
  /** The blocks the execution servers say hold a log. */
  named: number[]
  /** The blocks whose logs the light client proves, when they are not the named ones. */
  proven?: number[]
  /** What a single request for a range does instead of answering from `named`. */
  whole?: (filter: Record<string, unknown>, signal: AbortSignal | undefined) => Promise<unknown>
  /** Wipes what the light client says of a piece. */
  piece?: (from: number, to: number) => unknown
}

/** A light client and the servers behind it: a single request is answered from the blocks the servers name, a piece by what the client proves of its blocks. */
function chain (world: World, overrides: Partial<EthSource> = {}) {
  let clock = 0
  const asks: Array<{ from: number, to: number, filter: Record<string, unknown>, signal: AbortSignal | undefined }> = []
  const pieces: Array<{ from: number, to: number }> = []
  const source: EthSource = {
    provider: {
      request: async ({ method, params, signal }) => {
        if (method === ASK_LOGS_METHOD) {
          const filter = (params as Array<Record<string, unknown>>)[0]!
          asks.push({ from: numberOf(filter['fromBlock']), to: numberOf(filter['toBlock']), filter, signal })
          if (world.whole !== undefined) return await world.whole(filter, signal)
          return world.named.filter((block) => block >= numberOf(filter['fromBlock']) && block <= numberOf(filter['toBlock'])).map(log)
        }
        if (method !== 'eth_getLogs') return { number: hex(HEAD) }
        const filter = (params as Array<Record<string, unknown>>)[0]!
        const from = numberOf(filter['fromBlock'])
        const to = numberOf(filter['toBlock'])
        pieces.push({ from, to })
        clock += to - from + 1
        await Promise.resolve()
        if (world.piece !== undefined) return world.piece(from, to)
        return (world.proven ?? world.named).filter((block) => block >= from && block <= to).map(log)
      }
    },
    status: () => ({ state: 'synced', block: HEAD, at: 1 }),
    ccipRequest: vi.fn(async (): Promise<Hex> => '0x'),
    by: 'helios',
    ...overrides
  }
  return { source, asks, pieces, now: () => clock, advance: (ms: number) => { clock += ms } }
}

const ok = (reply: EthRpcReply): Extract<EthRpcReply, { ok: true }> => {
  if (!reply.ok) throw new Error(`expected an answer, got ${reply.failure}: ${reply.reason}`)
  return reply
}
const failure = (reply: EthRpcReply): Extract<EthRpcReply, { ok: false }> => {
  if (reply.ok) throw new Error('expected a failure')
  return reply
}

let said: ReturnType<typeof vi.spyOn>
beforeEach(() => { said = vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { said.mockRestore() })

describe('a log query over a wide range, asked of the servers once first', () => {
  it('is one request when no log is named, and answers an empty list', async () => {
    const world = chain({ named: [] })
    const reply = ok(await answerEthRpc(WIDE, world.source, undefined, world.now))
    expect(reply.result).toEqual([])
    expect(world.asks).toHaveLength(1)
    expect(world.asks[0]).toMatchObject({ from: FROM, to: FROM + 1023 })
    expect(world.asks[0]!.filter['address']).toEqual([ADDRESS])
    expect(world.pieces, 'the light client was asked for a range nothing was named in').toEqual([])
    // Proven present, never complete: every log in the list was checked against its block, and a list of none holds nothing to check.
    expect(reply.answeredBy).toEqual({ provider: 'helios', proven: true })
  })

  it('asks the client only for the stretches that hold a named log, and answers what the client proved there', async () => {
    const world = chain({ named: [FROM + 300, FROM + 900] })
    const reply = ok(await answerEthRpc(WIDE, world.source, undefined, world.now))
    expect(world.asks).toHaveLength(1)
    expect(world.pieces).toHaveLength(2)
    expect(world.pieces[0]!.from <= FROM + 300 && FROM + 300 <= world.pieces[0]!.to).toBe(true)
    expect(world.pieces[1]!.from <= FROM + 900 && FROM + 900 <= world.pieces[1]!.to).toBe(true)
    expect(world.pieces[0]!.from).toBeGreaterThan(FROM)
    expect((reply.result as Array<{ blockNumber: string }>).map((one) => Number(BigInt(one.blockNumber)))).toEqual([FROM + 300, FROM + 900])
    expect(reply.answeredBy.pieces).toBe(2)
  })

  it('counts a single stretch the client checked as no more than one piece, as a range checked whole is', async () => {
    const world = chain({ named: [FROM + 5] })
    const reply = ok(await answerEthRpc(WIDE, world.source, undefined, world.now))
    expect(world.pieces).toHaveLength(1)
    expect(reply.answeredBy).not.toHaveProperty('pieces')
  })

  it('gives a log the servers named and the client did not return to no one', async () => {
    const world = chain({ named: [FROM + 40, FROM + 700], proven: [FROM + 700] })
    const reply = ok(await answerEthRpc(WIDE, world.source, undefined, world.now))
    expect((reply.result as Array<{ blockNumber: string }>).map((one) => Number(BigInt(one.blockNumber)))).toEqual([FROM + 700])
  })

  it('answers what the client returned for a stretch even when the single request did not name it', async () => {
    const world = chain({ named: [FROM + 40], proven: [FROM + 40, FROM + 41] })
    const reply = ok(await answerEthRpc(WIDE, world.source, undefined, world.now))
    expect((reply.result as unknown[])).toHaveLength(2)
  })

  it('refuses the query, with none of its logs, when the client refuses a stretch, as a query in pieces always did', async () => {
    const world = chain({ named: [FROM + 40, FROM + 700], piece: (from) => { if (from > FROM + 100) throw new ResolutionError('unverifiable', 'the light client refused an answer', true); return [log(FROM + 40)] } })
    const reply = failure(await answerEthRpc(WIDE, world.source, undefined, world.now))
    expect(reply).toMatchObject({ failure: 'unverifiable' })
    expect(reply).not.toHaveProperty('result')
  })

  it('is asked of the client in pieces as before when the single request fails, and says so once', async () => {
    const whole = chain({ named: [FROM + 300], whole: async () => { throw new Error('the execution servers gave no list of logs: answered 429') } })
    const reply = ok(await answerEthRpc(WIDE, whole.source, undefined, whole.now))
    expect(whole.asks).toHaveLength(1)
    expect(whole.pieces[0]).toMatchObject({ from: FROM, to: FROM + FIRST_PIECE_BLOCKS - 1 })
    expect(whole.pieces.at(-1)!.to).toBe(FROM + 1023)
    expect(reply.answeredBy.pieces).toBe(whole.pieces.length)
    expect((reply.result as unknown[])).toHaveLength(1)
    expect(said.mock.calls.filter((call: unknown[]) => String(call[0]).includes('whole range'))).toHaveLength(1)
  })

  it('does not ask the servers for a whole range again for a while after they failed to answer one, and asks again after it', async () => {
    const world = chain({ named: [], whole: async () => { throw new Error('the execution servers gave no list of logs: a JSON-RPC error') } })
    await answerEthRpc(WIDE, world.source, undefined, world.now)
    await answerEthRpc(WIDE, world.source, undefined, world.now)
    expect(world.asks).toHaveLength(1)
    world.advance(WHOLE_RETRY_MS + 1)
    await answerEthRpc(WIDE, world.source, undefined, world.now)
    expect(world.asks).toHaveLength(2)
    expect(said.mock.calls.filter((call: unknown[]) => String(call[0]).includes('whole range'))).toHaveLength(2)
  })

  it('falls back to pieces for a server that caps ranges, and answers a range under the cap whole', async () => {
    const capped = chain({ named: [] }, {})
    const provider = capped.source.provider.request
    capped.source.provider.request = async (args) => {
      if (args.method === ASK_LOGS_METHOD) {
        const filter = (args.params as Array<Record<string, unknown>>)[0]!
        if (numberOf(filter['toBlock']) - numberOf(filter['fromBlock']) + 1 > 50) throw new Error('the execution servers gave no list of logs: a JSON-RPC error')
      }
      return await provider(args)
    }
    expect(ok(await answerEthRpc(WIDE, capped.source, undefined, capped.now)).result).toEqual([])
    expect(capped.pieces.length).toBeGreaterThan(2)
    const under = chain({ named: [] })
    expect(ok(await answerEthRpc(logs(hex(FROM), hex(FROM + 39)), under.source, undefined, under.now)).result).toEqual([])
    expect(under.pieces).toEqual([])
  })

  it.each([
    ['not a list', { not: 'a list' }],
    ['a log with no block', [{ logIndex: '0x0' }]],
    ['a log of a pending block', [{ blockNumber: null }]],
    ['a log below the range', [log(FROM - 1)]],
    ['a log above the range', [log(FROM + 1024)]]
  ])('does not use a single answer that is %s, and asks in pieces', async (_name, answer) => {
    const world = chain({ named: [FROM + 300], whole: async () => answer })
    const reply = ok(await answerEthRpc(WIDE, world.source, undefined, world.now))
    expect(world.pieces.at(-1)!.to).toBe(FROM + 1023)
    expect((reply.result as unknown[])).toHaveLength(1)
  })

  it('is not asked when the range is no wider than the first piece, by a hash, or for a test endpoint', async () => {
    const narrow = chain({ named: [] })
    await answerEthRpc(logs(hex(FROM), hex(FROM + FIRST_PIECE_BLOCKS - 1)), narrow.source, undefined, narrow.now)
    expect(narrow.asks).toEqual([])
    expect(narrow.pieces).toHaveLength(1)
    const byHash = chain({ named: [] })
    await answerEthRpc({ kind: 'eth-rpc', method: 'eth_getLogs', params: [{ blockHash: `0x${'ab'.repeat(32)}` }] }, byHash.source, undefined, byHash.now)
    expect(byHash.asks).toEqual([])
    const fixture = chain({ named: [] }, { by: 'fixture' })
    await answerEthRpc(WIDE, fixture.source, undefined, fixture.now)
    expect(fixture.asks).toEqual([])
  })

  it('is not refused for the blocks nothing was named in, as the same range read in pieces alone is when its first stretch is slow', async () => {
    const slow = (named: number[], whole?: World['whole']): ReturnType<typeof chain> => {
      const world: ReturnType<typeof chain> = chain({ named, ...(whole !== undefined && { whole }), piece: (from, to) => { world.advance(PIECE_OVERHEAD_MS + 600); return named.filter((block) => block >= from && block <= to).map(log) } })
      return world
    }
    const knowing = slow([FROM + 5, FROM + 600])
    expect(ok(await answerEthRpc(WIDE, knowing.source, undefined, knowing.now)).result).toHaveLength(2)
    const blind = slow([FROM + 5, FROM + 600], async () => { throw new Error('the execution servers gave no list of logs: answered 429') })
    expect(failure(await answerEthRpc(WIDE, blind.source, undefined, blind.now)).reason).toContain('cannot be checked in time')
  })

  it('is never sent by a page: the method is not one it may ask', async () => {
    const world = chain({ named: [] })
    const reply = failure(await answerEthRpc({ kind: 'eth-rpc', method: ASK_LOGS_METHOD, params: [{ fromBlock: '0x0', toBlock: '0x400' }] }, world.source, undefined, world.now))
    expect(reply.failure).toBe('refused')
    expect(world.asks).toEqual([])
  })

  it('gives the request a whole number of milliseconds to end in, whatever the clock reads', async () => {
    const world = chain({ named: [] })
    let reads = 0
    expect(ok(await answerEthRpc(logs(hex(FROM), hex(FROM + 1023), { deadlineMs: 12_000 }), world.source, undefined, () => world.now() + 0.4285 * reads++)).result).toEqual([])
    expect(world.asks).toHaveLength(1)
  })

  it('is asked after the client is ready, as Helios checks the head it has proved before it relays any answer', async () => {
    const seen: string[] = []
    const world = chain({ named: [] })
    const provider = world.source.provider.request
    world.source.provider.request = async (args) => { seen.push(args.method); return await provider(args) }
    await answerEthRpc(WIDE, world.source, undefined, world.now)
    expect(seen).toEqual(['eth_getBlockByNumber', ASK_LOGS_METHOD])
  })

  it('is not asked, and nothing is read, when the client is not ready', async () => {
    const world = chain({ named: [] })
    const provider = world.source.provider.request
    world.source.provider.request = async (args) => {
      if (args.method === 'eth_getBlockByNumber') throw new ResolutionError('not-synced', 'Helios is still syncing; reload in a moment')
      return await provider(args)
    }
    expect(failure(await answerEthRpc(WIDE, world.source, undefined, world.now)).failure).toBe('unavailable')
    expect(world.asks).toEqual([])
  })

  it('ends with the call when it is cancelled while the servers are asked, and asks the client for nothing', async () => {
    const controller = new AbortController()
    const world = chain({ named: [FROM + 300], whole: async () => { controller.abort(); throw new Error('the execution servers gave no list of logs: the request was cancelled') } })
    expect(failure(await answerEthRpc(WIDE, world.source, controller.signal, world.now)).failure).toBe('unavailable')
    expect(world.pieces).toEqual([])
    expect(said.mock.calls.filter((call: unknown[]) => String(call[0]).includes('whole range'))).toEqual([])
  })

  it('hands the call\'s own signal to the request, and lets it end after a wait of its own', async () => {
    const controller = new AbortController()
    let given: AbortSignal | undefined
    const world = chain({ named: [], whole: async (_filter, signal) => { given = signal; return [] } })
    await answerEthRpc(WIDE, world.source, controller.signal, world.now)
    expect(given).toBeDefined()
    expect(given!.aborted).toBe(false)
    controller.abort()
    expect(given!.aborted).toBe(true)
  })

  /** A single request that answers nothing until the signal it was given ends, as a server held back by a rate limit does. */
  const stuck = async (_filter: Record<string, unknown>, signal: AbortSignal | undefined): Promise<unknown> => await new Promise((_resolve, reject) => { signal?.addEventListener('abort', () => { reject(signal.reason) }, { once: true }) })

  it('refuses the query as too slow, and does not read it in pieces, when the single request is still waited on as the call\'s time ends', async () => {
    const world = chain({ named: [FROM + 300], whole: stuck })
    const reply = failure(await answerEthRpc(logs(hex(FROM), hex(FROM + 1023), { deadlineMs: REPLY_MARGIN_MS + 60 }), world.source, undefined, world.now))
    expect(reply.failure).toBe('refused')
    expect(reply.reason).toMatch(/cannot be checked in time/)
    expect(world.asks).toHaveLength(1)
    expect(world.pieces, 'a wait that ran out was made worse by asking the same paced server for six pieces').toEqual([])
  })

  it('does not remember a wait that ran out: the next range is asked of the servers whole', async () => {
    const world = chain({ named: [], whole: stuck })
    const wide = logs(hex(FROM), hex(FROM + 1023), { deadlineMs: REPLY_MARGIN_MS + 60 })
    await answerEthRpc(wide, world.source, undefined, world.now)
    await answerEthRpc(wide, world.source, undefined, world.now)
    expect(world.asks).toHaveLength(2)
    expect(said.mock.calls.filter((call: unknown[]) => String(call[0]).includes('asked of the light client alone'))).toEqual([])
  })

  it('waits for the single request for as long as the call has time, and answers what it names', async () => {
    const world = chain({ named: [], whole: async () => await new Promise((resolve) => setTimeout(() => { resolve([]) }, 150)) })
    const reply = ok(await answerEthRpc(logs(hex(FROM), hex(FROM + 1023), { deadlineMs: REPLY_MARGIN_MS + 5_000 }), world.source, undefined, world.now))
    expect(reply.result).toEqual([])
    expect(world.pieces).toEqual([])
  })

  it.each([
    ['a status', 'the execution servers gave no list of logs: answered 403'],
    ['a JSON-RPC error', 'the execution servers gave no list of logs: a JSON-RPC error']
  ])('reads in pieces, and remembers it, when the servers answer %s: they cannot answer the range', async (_name, message) => {
    const world = chain({ named: [FROM + 300], whole: async () => { throw new Error(message) } })
    const reply = ok(await answerEthRpc(WIDE, world.source, undefined, world.now))
    expect((reply.result as unknown[])).toHaveLength(1)
    expect(world.pieces.length).toBeGreaterThan(1)
    await answerEthRpc(WIDE, world.source, undefined, world.now)
    expect(world.asks).toHaveLength(1)
  })
})

describe('planPiece, given the blocks that will be checked', () => {
  it('projects the pace over those blocks and not over the stretches nothing was named in', () => {
    const slowFirst = { blocks: 16, ms: PIECE_OVERHEAD_MS + 600 }
    expect(planPiece(1008, 1100, 27_000, slowFirst)).toEqual({ stop: true })
    expect(planPiece(1008, 1100, 27_000, slowFirst, 16)).toEqual({ blocks: 64 })
    expect(planPiece(10, 1100, 27_000, slowFirst, 500)).toEqual({ blocks: 10 })
    expect(planPiece(1008, 26_900, 27_000, slowFirst, 16)).toEqual({ stop: true })
  })
})

describe('namedBlocks', () => {
  it('lists the blocks of a list of logs of the range, in order and each once', () => {
    expect(namedBlocks([log(30), log(10), log(30), log(20)], 10, 30)).toEqual([10, 20, 30])
    expect(namedBlocks([], 10, 30)).toEqual([])
  })

  it('believes nothing of an answer that is not a list of logs of the range', () => {
    expect(namedBlocks(undefined, 10, 30)).toBeUndefined()
    expect(namedBlocks([log(9)], 10, 30)).toBeUndefined()
    expect(namedBlocks([log(31)], 10, 30)).toBeUndefined()
    expect(namedBlocks([log(10), 'a log'], 10, 30)).toBeUndefined()
    expect(namedBlocks([{ blockNumber: '10' }], 10, 30)).toBeUndefined()
    expect(namedBlocks([{ blockNumber: `0x${'f'.repeat(17)}` }], 10, 30)).toBeUndefined()
  })
})

describe('readLogs, given the blocks the servers named', () => {
  const deps = (whole: (waitMs: number) => Promise<readonly number[] | 'too slow' | undefined>, request: (filter: Record<string, unknown>) => Promise<unknown> = async () => []) => ({
    request, ready: async () => {}, convert: (one: unknown) => one, now: () => 0, whole: async (_filter: Record<string, unknown>, _from: number, _to: number, waitMs: number) => await whole(waitMs)
  })

  it('waits for the servers for all the time the call has left, whatever that is', async () => {
    const waits: number[] = []
    await readLogs({}, 0, 1023, 0, 57_000, deps(async (waitMs) => { waits.push(waitMs); return [] }))
    await readLogs({}, 0, 1023, 0, 6_000, deps(async (waitMs) => { waits.push(waitMs); return [] }))
    expect(waits).toEqual([57_000, 6_000])
  })

  it('waits a whole number of milliseconds, as a timeout is', async () => {
    const waits: number[] = []
    await readLogs({}, 0, 1023, 0.25, 9_000, { ...deps(async (waitMs) => { waits.push(waitMs); return [] }), now: () => 1_000.4285 })
    expect(waits).toEqual([7_999])
  })

  it('refuses the range as too slow, asking the client nothing, when the servers were waited on until the time ran out', async () => {
    const request = vi.fn(async () => [])
    const read = await readLogs({}, 0, 1023, 0, 20_000, deps(async () => 'too slow', request))
    expect(read).toMatchObject({ ok: false })
    expect(read.ok ? '' : read.reason).toMatch(/cannot be checked in time/)
    expect(request).not.toHaveBeenCalled()
  })

  it('asks no one when the call has no time left for a single request', async () => {
    const asked = vi.fn(async () => [] as number[])
    await readLogs({}, 0, 1023, 0, 0, deps(asked))
    expect(asked).not.toHaveBeenCalled()
  })
})
