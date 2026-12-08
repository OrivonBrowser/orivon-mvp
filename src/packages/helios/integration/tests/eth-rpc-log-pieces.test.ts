import { describe, expect, it, vi } from 'vitest'
import type { Hex } from 'viem'
import { ResolutionError } from '../../../../protocols/resolution/records.js'
import { answerEthRpc } from '../eth-rpc.js'
import type { EthSource } from '../eth-rpc.js'
import { ASK_SMALLER_RANGE, LOG_RANGE_TOO_LARGE, LOG_RANGE_TOO_SLOW } from '../eth-rpc-params.js'
import { FIRST_PIECE_BLOCKS, MAX_PIECE_BLOCKS, MIN_PIECE_BLOCKS, PIECE_OVERHEAD_MS, REPLY_MARGIN_MS, planPiece } from '../log-reads.js'
import type { EthRpcReply, HostRequest } from '../../../../protocols/verifier-host/protocol.js'

type Read = Extract<HostRequest, { kind: 'eth-rpc' }>
const logs = (fromBlock: string, toBlock: string, extra: Partial<Read> = {}): Read => ({ kind: 'eth-rpc', method: 'eth_getLogs', params: [{ fromBlock, toBlock, address: ['0x'.padEnd(42, '1')] }], ...extra })
const hex = (block: number): string => `0x${block.toString(16)}`
const blocksOf = (call: { from: number, to: number }): number => call.to - call.from + 1
const HEAD = 0x100000
const numberOf = (tag: unknown): number => tag === undefined || tag === 'latest' ? HEAD : Number(BigInt(tag as string))

/** A light client over a chain where each block of a range costs `msPerBlock` of a clock the test holds, and each block holds `logsPerBlock` logs. */
function chain (msPerBlock: number, logsPerBlock = 0, overrides: Partial<EthSource> = {}) {
  let clock = 0
  let inFlight = 0
  let overlapped = false
  const calls: Array<{ from: number, to: number, filter: Record<string, unknown> }> = []
  const source: EthSource = {
    provider: {
      request: async ({ method, params }) => {
        if (method !== 'eth_getLogs') return { number: hex(HEAD) }
        const filter = (params as Array<Record<string, unknown>>)[0]!
        const from = numberOf(filter['fromBlock'])
        const to = numberOf(filter['toBlock'])
        inFlight += 1
        if (inFlight > 1) overlapped = true
        calls.push({ from, to, filter })
        await Promise.resolve()
        clock += (to - from + 1) * msPerBlock
        inFlight -= 1
        return Array.from({ length: (to - from + 1) * logsPerBlock }, (_, index) => ({ blockNumber: hex(from + Math.floor(index / logsPerBlock)), logIndex: hex(index), address: '0x'.padEnd(42, '1') }))
      }
    },
    status: () => ({ state: 'synced', block: HEAD, at: 1 }),
    ccipRequest: vi.fn(async (): Promise<Hex> => '0x'),
    by: 'helios',
    ...overrides
  }
  return { source, calls, now: () => clock, overlapped: () => overlapped, advance: (ms: number) => { clock += ms } }
}

function failure (reply: EthRpcReply): Extract<EthRpcReply, { ok: false }> {
  if (reply.ok) throw new Error('expected a failure')
  return reply
}

describe('planPiece', () => {
  it('starts with a small piece, or the whole range when it is no wider', () => {
    expect(planPiece(1024, 0, 27_000, undefined)).toEqual({ blocks: FIRST_PIECE_BLOCKS })
    expect(planPiece(5, 0, 27_000, undefined)).toEqual({ blocks: 5 })
  })

  it('grows a piece by a fixed factor while the pace allows, and never past the widest piece or the blocks left', () => {
    const quick = { blocks: 16, ms: 100 }
    expect(planPiece(1008, 100, 27_000, quick)).toEqual({ blocks: 64 })
    expect(planPiece(944, 200, 27_000, { blocks: 64, ms: 100 })).toEqual({ blocks: MAX_PIECE_BLOCKS })
    expect(planPiece(30, 300, 27_000, { blocks: 256, ms: 100 })).toEqual({ blocks: 30 })
  })

  it('reads a pace from the time of a piece less its fixed cost, and sizes the next piece to take about as long as the target', () => {
    // 16 blocks in 1100 ms is 600 ms over the fixed cost: 37.5 ms a block, so 4000 ms holds 106 blocks, and a piece grows to 64 at most.
    expect(planPiece(200, 1100, 27_000, { blocks: 16, ms: PIECE_OVERHEAD_MS + 600 })).toEqual({ blocks: 64 })
    // 64 blocks in 8500 ms is 125 ms a block: a target's worth is 32 blocks.
    expect(planPiece(100, 8500, 27_000, { blocks: 64, ms: PIECE_OVERHEAD_MS + 8000 })).toEqual({ blocks: 32 })
    // Never narrower than the narrowest piece, unless fewer blocks are left.
    expect(planPiece(100, 100, 27_000, { blocks: 16, ms: PIECE_OVERHEAD_MS + 16 * 2_000 })).toEqual({ stop: true })
    expect(planPiece(100, 100, 600_000, { blocks: 16, ms: PIECE_OVERHEAD_MS + 16 * 2_000 })).toEqual({ blocks: MIN_PIECE_BLOCKS })
  })

  it('stops when the blocks left cannot be checked in what is left of the budget, and not for a range that merely has a fixed cost per piece', () => {
    expect(planPiece(1008, 1600, 27_000, { blocks: 16, ms: 1600 })).toEqual({ stop: true })
    expect(planPiece(1008, 400, 27_000, { blocks: 16, ms: 400 })).toEqual({ blocks: 64 })
    expect(planPiece(1008, 26_000, 27_000, { blocks: 256, ms: PIECE_OVERHEAD_MS + 256 * 10 })).toEqual({ stop: true })
  })
})

describe('a log query over a wide range', () => {
  it('is asked of the light client in pieces, one after another, that cover the range once and in order', async () => {
    const { source, calls, now, overlapped } = chain(1, 2)
    const reply = await answerEthRpc(logs('0x1000', hex(0x1000 + 1023)), source, undefined, now)
    expect(reply).toMatchObject({ ok: true, answeredBy: { provider: 'helios', proven: true } })
    expect(calls.length).toBeGreaterThan(2)
    expect(overlapped(), 'a piece was asked while the one before was still being checked').toBe(false)
    expect(calls[0]).toMatchObject({ from: 0x1000, to: 0x1000 + FIRST_PIECE_BLOCKS - 1 })
    for (const [index, call] of calls.entries()) {
      if (index > 0) expect(call.from).toBe(calls[index - 1]!.to + 1)
      expect(blocksOf(call)).toBeLessThanOrEqual(MAX_PIECE_BLOCKS)
      expect(call.filter['address']).toEqual(['0x'.padEnd(42, '1')])
    }
    expect(calls.at(-1)!.to).toBe(0x1000 + 1023)
    const result = (reply as Extract<EthRpcReply, { ok: true }>).result as Array<{ blockNumber: string }>
    expect(result).toHaveLength(1024 * 2)
    expect(result.map((log) => Number(BigInt(log.blockNumber)))).toEqual(result.map((log) => Number(BigInt(log.blockNumber))).sort((a, b) => a - b))
    expect((reply as Extract<EthRpcReply, { ok: true }>).answeredBy.pieces).toBe(calls.length)
  })

  it('names the pieces in the reply only when there is more than one', async () => {
    const wide = chain(0)
    expect((await answerEthRpc(logs('0x0', hex(FIRST_PIECE_BLOCKS * 3)), wide.source, undefined, wide.now) as Extract<EthRpcReply, { ok: true }>).answeredBy.pieces).toBeGreaterThan(1)
    const narrow = chain(0)
    const one = await answerEthRpc(logs('0x10', hex(0x10 + FIRST_PIECE_BLOCKS - 1)), narrow.source, undefined, narrow.now) as Extract<EthRpcReply, { ok: true }>
    expect(one.answeredBy).not.toHaveProperty('pieces')
    expect(narrow.calls).toHaveLength(1)
  })

  it('is one request, as given, when it is no wider than the first piece, by a name or a hash, or for a test endpoint', async () => {
    const narrow = chain(0)
    await answerEthRpc(logs('latest', 'latest'), narrow.source, undefined, narrow.now)
    expect(narrow.calls).toEqual([expect.objectContaining({ filter: expect.objectContaining({ fromBlock: 'latest', toBlock: 'latest' }) })])
    const byHash = chain(0)
    await answerEthRpc({ kind: 'eth-rpc', method: 'eth_getLogs', params: [{ blockHash: `0x${'ab'.repeat(32)}` }] }, byHash.source, undefined, byHash.now)
    expect(byHash.calls).toHaveLength(1)
    const fixture = chain(0, 0, { by: 'fixture' })
    await answerEthRpc(logs('0x0', '0x3ff'), fixture.source, undefined, fixture.now)
    expect(fixture.calls).toHaveLength(1)
    expect(fixture.calls[0]).toMatchObject({ from: 0, to: 0x3ff })
  })

  it('waits for the client to be ready before the first piece is timed, so a start is not read as a slow range', async () => {
    const seen: string[] = []
    const { source, now, advance } = chain(1)
    const provider = source.provider.request
    source.provider.request = async (args) => {
      seen.push(args.method)
      if (args.method === 'eth_getBlockByNumber') advance(60_000)
      return await provider(args)
    }
    expect(await answerEthRpc(logs('0x0', '0x3ff', { deadlineMs: 120_000 }), source, undefined, now)).toMatchObject({ ok: true })
    expect(seen[0]).toBe('eth_getBlockByNumber')
  })

  it('is refused in words, after one piece, when the pace of that piece shows the range cannot be checked in the call\'s time', async () => {
    const dense = chain(100, 5)
    const reply = failure(await answerEthRpc(logs('0x0', '0x3ff'), dense.source, undefined, dense.now))
    expect(reply.failure).toBe('refused')
    expect(reply.reason).toContain(LOG_RANGE_TOO_SLOW)
    expect(reply.reason).toContain(ASK_SMALLER_RANGE)
    expect(dense.calls, 'work was begun that the call had no time to finish').toHaveLength(1)
  })

  it('is answered when the same range is checked quickly, and the budget is the call\'s own time less the reply margin', async () => {
    const quick = chain(10, 1)
    expect(await answerEthRpc(logs('0x0', '0x3ff'), quick.source, undefined, quick.now)).toMatchObject({ ok: true })
    // 300 blocks at 60 ms: 18 s, inside the default call time.
    const medium = chain(60, 1)
    expect(await answerEthRpc(logs('0x0', hex(299)), medium.source, undefined, medium.now)).toMatchObject({ ok: true })
    // The same range in the 10 s a caller left: the budget is 10 s less the margin.
    const short = chain(60, 1)
    const refused = failure(await answerEthRpc(logs('0x0', hex(299), { deadlineMs: 10_000 }), short.source, undefined, short.now))
    expect(refused.reason).toContain(LOG_RANGE_TOO_SLOW)
    expect(REPLY_MARGIN_MS).toBeGreaterThan(0)
  })

  it('gives none of the logs when a piece fails, and tells a lie of the client from an absence', async () => {
    let asked = 0
    const lying = chain(1, 1, { provider: { request: async ({ method }) => {
      if (method !== 'eth_getLogs') return { number: hex(HEAD) }
      asked += 1
      if (asked === 3) throw new ResolutionError('unverifiable', 'the light client refused an answer', true)
      return [{ blockNumber: '0x1', logIndex: '0x0' }]
    } } })
    const reply = failure(await answerEthRpc(logs('0x0', '0x3ff'), lying.source, undefined, lying.now))
    expect(reply).toMatchObject({ failure: 'unverifiable' })
    expect(reply).not.toHaveProperty('result')
    expect(asked, 'pieces were asked after the one that failed').toBe(3)
  })

  it('is not asked for another piece once the call was cancelled', async () => {
    const controller = new AbortController()
    const { source, calls, now } = chain(1)
    const request = source.provider.request
    source.provider.request = async (args) => {
      const answer = await request(args)
      if (args.method === 'eth_getLogs') controller.abort()
      return answer
    }
    expect(failure(await answerEthRpc(logs('0x0', '0x3ff'), source, controller.signal, now)).failure).toBe('unavailable')
    expect(calls).toHaveLength(1)
  })

  it('is refused in words when its logs are more than one answer holds, in pieces or in one', async () => {
    const heavy = chain(0, 0, { provider: { request: async ({ method, params }) => {
      if (method !== 'eth_getLogs') return { number: hex(HEAD) }
      const filter = (params as Array<Record<string, unknown>>)[0]!
      const span = numberOf(filter['toBlock']) - numberOf(filter['fromBlock']) + 1
      return Array.from({ length: span * 2000 }, () => ({ a: 1, b: 2, c: 3, d: 4, e: 5 }))
    } } })
    const wide = failure(await answerEthRpc(logs('0x0', '0x3ff'), heavy.source, undefined, heavy.now))
    expect(wide).toMatchObject({ failure: 'refused' })
    expect(wide.reason).toContain(LOG_RANGE_TOO_LARGE)
    expect(wide.reason).toContain(ASK_SMALLER_RANGE)
    const narrow = failure(await answerEthRpc(logs('0x0', hex(FIRST_PIECE_BLOCKS - 1)), heavy.source, undefined, heavy.now))
    expect(narrow.reason).toContain(LOG_RANGE_TOO_LARGE)
  })

  it('treats a piece that is not a list as a failure and gives the pieces before it to no one', async () => {
    const odd = chain(0, 0, { provider: { request: async ({ method }) => method === 'eth_getLogs' ? { not: 'a list' } : { number: hex(HEAD) } } })
    expect(failure(await answerEthRpc(logs('0x0', '0x3ff'), odd.source, undefined, odd.now))).toMatchObject({ failure: 'unavailable' })
  })
})
