// A mount call that runs out of its time while lines of it still arrive is made again.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { watchMount } from '../mount-progress.js'
import { askedWhileArriving } from '../moving-call.js'
import type { MovingCall } from '../moving-call.js'

const CALL_MS = 30_000

describe('a mount call that runs out of its time', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  /** Calls that fail after `CALL_MS`, saying a line at `lineAt` into each; the `answers`th answers instead. */
  function run (lineAt: number | undefined, answers = Number.POSITIVE_INFINITY) {
    const shown: string[] = []
    const moved = vi.fn()
    let calls = 0
    const call: MovingCall['call'] = async (report) => {
      const mine = ++calls
      report?.('starting')
      if (lineAt !== undefined) setTimeout(() => { report?.(`${String(mine)} chunks`) }, lineAt)
      return await new Promise((resolve, reject) => { setTimeout(() => { if (mine === answers) resolve('mounted'); else reject(new Error('did not answer in time')) }, CALL_MS) })
    }
    const signal = new AbortController()
    const ended = watchMount({ received: moved, waiting: async (work) => await work }, async () => await askedWhileArriving({ call, callMs: CALL_MS, signal: signal.signal, report: (line) => { shown.push(line) } }))
      .then((value) => value, (error: unknown) => (error as Error).message)
    return { ended, shown, moved, calls: () => calls, signal }
  }

  it('is made again while lines arrive, its lines moving the mount, and shows no line of a start twice', async () => {
    const load = run(17_000, 3)
    await vi.advanceTimersByTimeAsync(3 * CALL_MS)
    expect(await load.ended).toBe('mounted')
    expect(load.calls()).toBe(3)
    expect(load.moved).toHaveBeenCalledTimes(3)
    expect(load.shown).toEqual(['starting', '1 chunks', '2 chunks', '3 chunks'])
  })

  it('is made once when it says nothing but what it says as it starts', async () => {
    const load = run(undefined)
    await vi.advanceTimersByTimeAsync(2 * CALL_MS)
    expect(await load.ended).toBe('did not answer in time')
    expect([load.calls(), load.moved.mock.calls.length]).toEqual([1, 0])
  })

  it('is not made again once the mount has ended', async () => {
    const load = run(17_000)
    setTimeout(() => { load.signal.abort() }, CALL_MS - 1)
    await vi.advanceTimersByTimeAsync(2 * CALL_MS)
    expect(await load.ended).toBe('did not answer in time')
    expect(load.calls()).toBe(1)
  })

  it('is made again for a read no mount deadline bounds, while lines arrive', async () => {
    let calls = 0
    const read = askedWhileArriving({
      call: async (report) => await new Promise((resolve, reject) => {
        const mine = ++calls
        setTimeout(() => { report?.('a chunk') }, 17_000)
        setTimeout(() => { if (mine === 2) resolve('read'); else reject(new Error('did not answer in time')) }, CALL_MS)
      }),
      callMs: CALL_MS,
      signal: undefined,
      report: () => {},
      limitMs: 135_000
    })
    await vi.advanceTimersByTimeAsync(2 * CALL_MS)
    expect([await read, calls]).toEqual(['read', 2])
  })

  it('ends a read that trickles for ever within its limit', async () => {
    let calls = 0
    const read = askedWhileArriving({
      call: async (report) => await new Promise((_resolve, reject) => {
        calls++
        setTimeout(() => { report?.('a chunk') }, 17_000)
        setTimeout(() => { reject(new Error('did not answer in time')) }, CALL_MS)
      }),
      callMs: CALL_MS,
      signal: undefined,
      report: () => {},
      limitMs: 135_000
    }).catch((error: unknown) => (error as Error).message)
    await vi.advanceTimersByTimeAsync(135_000)
    expect([await read, calls]).toEqual(['did not answer in time', 4])
  })
})
