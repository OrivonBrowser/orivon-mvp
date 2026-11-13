// The conditions a site puts on a step of a series: read through the wallet's own node, at a block that includes the step before, held only by the exact bytes
// the site named, with no CCIP-Read and no answer taken from a node that cannot be read.
import { describe, expect, it } from 'vitest'
import { CHECK_READ_MS, checksHold } from '../series-checks.js'
import type { CheckVerdict, SeriesCheck, SeriesRead } from '../series-checks.js'

const SIGNER = '0x9858effd232b4033e47d90003d41ec34ecaeda94'
const TARGET = '0x00000000000c2e074ec69a0dfb2997ba6c7d2e1e'
const bytes = (...values: number[]): Uint8Array => Uint8Array.from(values)
const check = (result: Uint8Array = bytes(1)): SeriesCheck => ({ to: TARGET, data: bytes(0xaa, 0xbb), result })

interface Node {
  readonly read: SeriesRead
  readonly calls: Array<{ fn: string, args: readonly unknown[] }>
  readonly sleeps: number[]
  readonly ports: { readonly now: () => number, readonly sleep: (ms: number, signal: AbortSignal) => Promise<void> }
  readonly until: () => number
}

/** A node whose head answers `heads` one read at a time (the last one for ever) and whose `call` answers what `answer` says. */
function node (heads: Array<number | Error>, answer: (index: number) => unknown = () => ({ data: bytes(1), revert: null, offchainLookup: null })): Node {
  let time = 10_000
  let calls = 0
  const log: Node['calls'] = []
  const sleeps: number[] = []
  return {
    calls: log,
    sleeps,
    ports: { now: () => time, sleep: async (ms) => { sleeps.push(ms); time += ms } },
    until: () => 10_000 + CHECK_READ_MS,
    read: async (fn, args) => {
      log.push({ fn, args })
      if (fn === 'blockNumber') {
        const head = log.filter((entry) => entry.fn === 'blockNumber').length
        const next = heads[Math.min(head, heads.length) - 1] as number | Error
        if (next instanceof Error) throw next
        return next
      }
      const reply = answer(calls)
      calls += 1
      if (reply instanceof Error) throw reply
      return reply
    }
  }
}

const run = async (n: Node, checks: readonly SeriesCheck[], previousBlock: number | undefined = undefined, signal = new AbortController().signal): Promise<CheckVerdict> =>
  await checksHold(n.read, n.ports, { signer: SIGNER, checks, previousBlock, until: n.until(), pollMs: 2_000 }, signal)

describe('the block a step is read at', () => {
  it('reads the head first and calls at that block as hex, from the signer, with CCIP-Read off', async () => {
    const n = node([4660])
    expect(await run(n, [check()])).toEqual({ held: true, block: 4660 })
    expect(n.calls).toEqual([
      { fn: 'blockNumber', args: [] },
      { fn: 'call', args: [{ from: SIGNER, to: TARGET, data: bytes(0xaa, 0xbb) }, '0x1234', { ccipRead: false }] }
    ])
  })

  it('waits while the node is below the receipt block of the step before, then reads at the block it reached', async () => {
    const n = node([99, 99, 100, 101])
    expect(await run(n, [check()], 100)).toEqual({ held: true, block: 100 })
    expect(n.sleeps).toEqual([2_000, 2_000])
    expect(n.calls.filter((entry) => entry.fn === 'call').map((entry) => entry.args[1])).toEqual(['0x64'])
  })

  it('takes the first head it reads for a step with no step before it', async () => {
    const n = node([3])
    expect(await run(n, [check()], undefined)).toEqual({ held: true, block: 3 })
    expect(n.sleeps).toEqual([])
  })

  it('reads every check of a step at the one block, though the head rises between them', async () => {
    const n = node([50, 51, 52])
    expect(await run(n, [check(), check(), check()])).toEqual({ held: true, block: 50 })
    expect(n.calls.map((entry) => entry.fn)).toEqual(['blockNumber', 'call', 'call', 'call'])
    expect(n.calls.filter((entry) => entry.fn === 'call').map((entry) => entry.args[1])).toEqual(['0x32', '0x32', '0x32'])
  })

  it('stops as unreadable, naming the first check, when the node never reaches the block of the step before', async () => {
    const n = node([10])
    expect(await run(n, [check(), check()], 11)).toEqual({ held: false, why: 'check-unreadable', check: 0 })
    expect(n.calls.some((entry) => entry.fn === 'call')).toBe(false)
    expect(n.sleeps.reduce((sum, ms) => sum + ms, 0)).toBeGreaterThanOrEqual(CHECK_READ_MS)
  })

  it('reads nothing for a step with no checks', async () => {
    const n = node([1])
    expect(await run(n, [])).toEqual({ held: true })
    expect(n.calls).toEqual([])
  })
})

describe('what a check holds for', () => {
  it('holds for the very bytes the site named and for nothing else', async () => {
    expect(await run(node([1], () => ({ data: bytes(1, 2, 3), revert: null, offchainLookup: null })), [check(bytes(1, 2, 3))])).toMatchObject({ held: true })
    expect(await run(node([1], () => ({ data: bytes(1, 2, 4), revert: null, offchainLookup: null })), [check(bytes(1, 2, 3))])).toEqual({ held: false, why: 'check-failed', check: 0 })
  })

  it('does not hold for an answer longer or shorter than the bytes named, though it starts with them', async () => {
    const longer = node([1], () => ({ data: bytes(1, 2, 3, 0), revert: null, offchainLookup: null }))
    expect(await run(longer, [check(bytes(1, 2, 3))])).toEqual({ held: false, why: 'check-failed', check: 0 })
    const shorter = node([1], () => ({ data: bytes(1, 2), revert: null, offchainLookup: null }))
    expect(await run(shorter, [check(bytes(1, 2, 3))])).toEqual({ held: false, why: 'check-failed', check: 0 })
  })

  it('holds for an empty answer when the site named no bytes', async () => {
    expect(await run(node([1], () => ({ data: bytes(), revert: null, offchainLookup: null })), [check(bytes())])).toMatchObject({ held: true })
    expect(await run(node([1], () => ({ data: bytes(0), revert: null, offchainLookup: null })), [check(bytes())])).toMatchObject({ held: false })
  })

  it('does not hold for a revert, naming the check', async () => {
    const n = node([1], (index) => index === 0 ? { data: bytes(1), revert: null, offchainLookup: null } : { data: null, revert: bytes(1), offchainLookup: null })
    expect(await run(n, [check(), check(), check()])).toEqual({ held: false, why: 'check-failed', check: 1 })
    expect(n.calls.filter((entry) => entry.fn === 'call')).toHaveLength(2)
  })

  it('does not hold for an offchain lookup, which is never followed', async () => {
    const n = node([1], () => ({ data: null, revert: null, offchainLookup: bytes(0x55, 0x66) }))
    expect(await run(n, [check()])).toEqual({ held: false, why: 'check-failed', check: 0 })
    expect(n.calls.filter((entry) => entry.fn === 'call')).toHaveLength(1)
    expect(n.calls.filter((entry) => entry.fn === 'call').every((entry) => (entry.args[2] as { ccipRead: boolean }).ccipRead === false)).toBe(true)
  })

  it('holds when every check holds, and names the first one that does not', async () => {
    const answers = [bytes(7), bytes(8), bytes(9)]
    const n = node([1], (index) => ({ data: answers[index], revert: null, offchainLookup: null }))
    expect(await run(n, [check(bytes(7)), check(bytes(8)), check(bytes(9))])).toMatchObject({ held: true })
    const second = node([1], (index) => ({ data: answers[index], revert: null, offchainLookup: null }))
    expect(await run(second, [check(bytes(7)), check(bytes(0)), check(bytes(0))])).toEqual({ held: false, why: 'check-failed', check: 1 })
  })
})

describe('a node that cannot be read', () => {
  it('is tried again at each poll, and the check holds once the node answers', async () => {
    const n = node([1], (index) => index < 3 ? new Error('node down') : { data: bytes(1), revert: null, offchainLookup: null })
    expect(await run(n, [check()])).toMatchObject({ held: true })
    expect(n.sleeps).toEqual([2_000, 2_000, 2_000])
  })

  it('stops as unreadable, naming the check, once it has failed for 60 seconds', async () => {
    const n = node([1], () => new Error('node down'))
    expect(await run(n, [check(), check()])).toEqual({ held: false, why: 'check-unreadable', check: 0 })
    const slept = n.sleeps.reduce((sum, ms) => sum + ms, 0)
    expect(slept).toBeGreaterThanOrEqual(CHECK_READ_MS)
    expect(slept).toBeLessThan(CHECK_READ_MS + 2_000)
  })

  it('names the check that could not be read, not the first', async () => {
    const n = node([1], (index) => index === 0 ? { data: bytes(1), revert: null, offchainLookup: null } : new Error('node down'))
    expect(await run(n, [check(), check()])).toEqual({ held: false, why: 'check-unreadable', check: 1 })
  })

  it('is unreadable when the head cannot be read for 60 seconds', async () => {
    const n = node([new Error('node down')])
    expect(await run(n, [check()])).toEqual({ held: false, why: 'check-unreadable', check: 0 })
    expect(n.calls.some((entry) => entry.fn === 'call')).toBe(false)
  })

  it('takes an answer that says nothing as unreadable, never as held', async () => {
    const n = node([1], () => ({ data: null, revert: null, offchainLookup: null }))
    expect(await run(n, [check()])).toEqual({ held: false, why: 'check-unreadable', check: 0 })
    const garbled = node([1], () => 'yes')
    expect(await run(garbled, [check()])).toEqual({ held: false, why: 'check-unreadable', check: 0 })
  })

  it('rejects when the run is aborted, and reads nothing more', async () => {
    const abort = new AbortController()
    const n = node([1], () => { abort.abort(); return new Error('node down') })
    await expect(run(n, [check()], undefined, abort.signal)).rejects.toThrow()
    expect(n.calls.filter((entry) => entry.fn === 'call')).toHaveLength(1)
  })
})
