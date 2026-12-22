import { afterEach, describe, expect, it, vi } from 'vitest'
import { acquire, principalOf, setup, specOf } from './host-pool-rig.js'

afterEach(() => { vi.useRealTimers() })

const WHAT = 'the installed integrations to be put back'

const deferred = (): { until: Promise<void>, end: () => void, fail: () => void } => {
  let end: () => void = () => {}
  let fail: () => void = () => {}
  const until = new Promise<void>((resolve, reject) => { end = resolve; fail = () => { reject(new Error('failed')) } })
  return { until, end, fail }
}

describe('a pool told to hold its starts', () => {
  it('starts no host until the hold ends, then starts them and says how long the first waited', async () => {
    const { pool, forks, logs } = setup()
    const { until, end } = deferred()
    pool.holdStarts(until, WHAT)

    const started = acquire(pool, 'one')
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(forks.fork).not.toHaveBeenCalled()

    end()
    expect((await started).ok).toBe(true)
    expect(logs.filter((line) => line.includes('a start waited'))).toEqual([expect.stringContaining(`ms for ${WHAT}`)])
    expect((await acquire(pool, 'two')).ok).toBe(true)
    expect(logs.filter((line) => line.includes('a start waited'))).toHaveLength(1)
  })

  it('reads the spec once the hold has ended, so a principal refused meanwhile is refused', async () => {
    const { pool, forks } = setup()
    const { until, end } = deferred()
    pool.holdStarts(until, WHAT)
    let refused = false

    const started = pool.acquire(principalOf('one'), () => refused ? null : specOf('one'), undefined, () => refused ? 'refused for the run' : undefined)
    refused = true
    end()

    expect(await started).toMatchObject({ ok: false, reason: 'unknown' })
    expect(forks.fork).not.toHaveBeenCalled()
  })

  it('refuses every start once what it waited for has failed', async () => {
    const { pool, forks, logs } = setup()
    const { until, fail } = deferred()
    pool.holdStarts(until, WHAT)
    const held = acquire(pool, 'one')
    fail()

    expect(await held).toMatchObject({ ok: false, reason: 'unknown' })
    expect(await acquire(pool, 'two')).toMatchObject({ ok: false, reason: 'unknown' })
    expect(forks.fork).not.toHaveBeenCalled()
    expect(logs.some((line) => line.includes('which failed'))).toBe(true)
  })

  it('keeps no sleep or end waiting, and says after 5 s and every 30 s that it still holds', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { pool, logs } = setup()
    const { until, end } = deferred()
    pool.holdStarts(until, WHAT)
    void acquire(pool, 'one')
    await pool.sleep(principalOf('one'))
    await pool.end(principalOf('one'))

    const said = (): number => logs.filter((line) => line.includes('have been held')).length
    await vi.advanceTimersByTimeAsync(4_999)
    expect(said()).toBe(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(said()).toBe(1)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(said()).toBe(3)

    end()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(said()).toBe(3)
  })
})
