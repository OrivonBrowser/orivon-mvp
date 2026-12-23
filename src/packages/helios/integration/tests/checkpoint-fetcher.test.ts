import { describe, expect, it } from 'vitest'
import { slotTimestamp } from '../checkpoint.js'
import { BACKOFF_STEPS_MS, CheckpointFetcher, FIRST_BACKOFF_MS, HURRY_FLOOR_MS, MAX_BACKOFF_MS } from '../checkpoint-fetch.js'
import type { FetchOutcome } from '../checkpoint-fetch.js'
import { A, B, ROOT, SLOT } from './beacon-servers.js'

describe('CheckpointFetcher', () => {
  const success: FetchOutcome = { ok: true, checkpoint: { root: ROOT, slot: SLOT, timestamp: slotTimestamp(SLOT), servers: [A, B] } }
  const failure: FetchOutcome = { ok: false, problem: 'disagree' }

  function fetcher (outcomes: Array<FetchOutcome | Error | Promise<FetchOutcome>>, backoff?: { firstMs: number, maxMs: number }): { fetcher: CheckpointFetcher, clock: { now: number }, runs: () => number } {
    const clock = { now: 1_000_000 }
    let runs = 0
    const instance = new CheckpointFetcher({
      run: async () => {
        const next = outcomes[runs++]
        if (next instanceof Error) throw next
        return await next!
      },
      now: () => clock.now,
      ...(backoff !== undefined && { backoff })
    })
    return { fetcher: instance, clock, runs: () => runs }
  }

  it('shares one attempt among callers while it is in flight', async () => {
    let release: (outcome: FetchOutcome) => void = () => {}
    const { fetcher: f, runs } = fetcher([new Promise<FetchOutcome>((resolve) => { release = resolve })])
    const first = f.renew()
    const second = f.renew()
    expect(f.mayAttempt()).toBe(false)
    release(success)
    expect(await first).toBe(await second)
    expect(runs()).toBe(1)
  })

  it('does not ask again within the wait after a failure, and answers with the same reason', async () => {
    const { fetcher: f, clock, runs } = fetcher([failure, success])
    expect(await f.renew()).toEqual(failure)
    expect(f.mayAttempt()).toBe(false)
    clock.now += FIRST_BACKOFF_MS - 1
    expect(await f.renew()).toEqual(failure)
    expect(runs()).toBe(1)
    expect(f.lastProblem()).toBe('disagree')
  })

  it('asks again once the wait has passed, and forgets the failure after a success', async () => {
    const { fetcher: f, clock, runs } = fetcher([failure, success])
    await f.renew()
    clock.now += FIRST_BACKOFF_MS
    expect(f.mayAttempt()).toBe(true)
    expect(await f.renew()).toEqual(success)
    expect(runs()).toBe(2)
    expect(f.lastProblem()).toBeUndefined()
    expect(f.mayAttempt()).toBe(true)
  })

  it('waits 10 s, 30 s, 1 min, 5 min and then 15 min after failures in a row', async () => {
    const { fetcher: f, clock } = fetcher(Array.from({ length: 7 }, () => failure))
    const waits: number[] = []
    for (let i = 0; i < 7; i++) {
      await f.renew()
      const before = clock.now
      while (!f.mayAttempt()) clock.now += 1000
      waits.push(clock.now - before)
    }
    expect(BACKOFF_STEPS_MS).toEqual([10_000, 30_000, 60_000, 300_000, 900_000])
    expect(waits).toEqual([10_000, 30_000, 60_000, 300_000, 900_000, 900_000, 900_000])
  })

  it('ends a wait at once when hurried, but starts no two attempts within the floor', async () => {
    const { fetcher: f, clock, runs } = fetcher([failure, failure, failure, failure, success])
    await f.renew()
    clock.now += FIRST_BACKOFF_MS
    await f.renew()
    clock.now += HURRY_FLOOR_MS - 1
    f.hurry()
    expect(f.mayAttempt()).toBe(false)
    clock.now += 1
    f.hurry()
    expect(f.mayAttempt()).toBe(true)
    await f.renew()
    expect(runs()).toBe(3)
    // The hurry kept the count of failures: the wait after this one is the third step.
    clock.now += 60_000 - 1
    expect(f.mayAttempt()).toBe(false)
  })

  it('counts a run that throws as unreachable', async () => {
    const { fetcher: f } = fetcher([new Error('boom')])
    expect(await f.renew()).toMatchObject({ ok: false, problem: 'unreachable' })
    expect(f.mayAttempt()).toBe(false)
  })

  it('forgets a failure and its wait when reset, and starts the wait again from the first', async () => {
    const { fetcher: f, clock, runs } = fetcher([failure, failure, failure])
    await f.renew()
    clock.now += FIRST_BACKOFF_MS
    await f.renew()
    expect(f.lastProblem()).toBe('disagree')
    f.reset()
    expect(f.lastProblem()).toBeUndefined()
    expect(f.mayAttempt()).toBe(true)
    await f.renew()
    expect(runs()).toBe(3)
    clock.now += FIRST_BACKOFF_MS
    expect(f.mayAttempt()).toBe(true)
  })

  it('ends the wait when the clock is set back past any wait there is', async () => {
    const { fetcher: f, clock } = fetcher([failure, failure])
    await f.renew()
    clock.now -= MAX_BACKOFF_MS
    expect(f.mayAttempt()).toBe(true)
  })

  it('leaves no failure behind from an attempt that began before a reset', async () => {
    let release: (outcome: FetchOutcome) => void = () => {}
    const { fetcher: f } = fetcher([new Promise<FetchOutcome>((resolve) => { release = resolve })])
    const attempt = f.renew()
    f.reset()
    release(failure)
    expect(await attempt).toEqual(failure)
    expect(f.lastProblem()).toBeUndefined()
    expect(f.mayAttempt()).toBe(true)
  })

  it('waits the time it was given after a failure, doubling to the longest, instead of the ordinary wait', async () => {
    const { fetcher: f, clock, runs } = fetcher([failure, failure, failure, success], { firstMs: 10_000, maxMs: 25_000 })
    await f.renew()
    clock.now += 9_999
    expect(f.mayAttempt()).toBe(false)
    clock.now += 1
    expect(f.mayAttempt()).toBe(true)
    await f.renew()
    clock.now += 19_999
    expect(f.mayAttempt()).toBe(false)
    clock.now += 1
    await f.renew()
    clock.now += 24_999
    expect(f.mayAttempt(), 'the third wait is cut to the longest').toBe(false)
    clock.now += 1
    expect(f.mayAttempt()).toBe(true)
    expect(runs()).toBe(3)
  })
})
