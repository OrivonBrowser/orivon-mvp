import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BYTES_PER_TOKEN, ENTRIES_PER_TOKEN, MAX_PRICE_WAIT_MS, createWeighedLane, extraTokens, isWeighedMethod } from '../weighed-calls.js'
import { createControlLimiter } from '../control-limiter.js'

const APP = 'https://app.example'
const OTHER = 'https://other.example'
const names = (count: number): string[] => new Array<string>(count).fill('a')
const never = new AbortController().signal

describe('what a call is worth beyond one token', () => {
  it('a listing by the names it returns, and nothing below the unit', () => {
    expect(extraTokens('fs.readdir', {}, names(ENTRIES_PER_TOKEN - 1))).toBe(0)
    expect(extraTokens('fs.dirReaddir', {}, names(ENTRIES_PER_TOKEN * 3))).toBe(3)
  })

  it('a read by the bytes that came back, a write by the bytes the page sent, whatever came of it', () => {
    expect(extraTokens('fs.readFile', {}, new Uint8Array(BYTES_PER_TOKEN * 4))).toBe(4)
    expect(extraTokens('fs.dirWriteFile', { data: new Uint8Array(BYTES_PER_TOKEN * 2) }, undefined)).toBe(2)
  })

  it('nothing for a call that failed to list or read, or a payload of another shape', () => {
    expect(extraTokens('fs.readdir', null, undefined)).toBe(0)
    expect(extraTokens('fs.writeFile', null, undefined)).toBe(0)
  })

  it('weighs the listings and the whole-file calls, and no other', () => {
    expect(['fs.readdir', 'fs.readFile', 'fs.writeFile', 'fs.dirReaddir', 'fs.dirReadFile', 'fs.dirWriteFile'].every(isWeighedMethod)).toBe(true)
    expect(['fs.stat', 'fs.rename', 'fs.open', 'fs.rm', 'fs.read', 'net.connect'].some(isWeighedMethod)).toBe(false)
  })
})

describe('the lane\'s bounds', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  type Lane = ReturnType<typeof createWeighedLane>
  const lane = (options: { atOnce?: number, msPerToken?: number, maxWaitingBytes?: number } = {}): Lane =>
    createWeighedLane({ atOnce: 1, maxWaiting: 8, msPerToken: 1, maxWaitingBytes: 1_000, now: () => Date.now(), ...options })
  const never = new AbortController().signal
  const stuck = async (): Promise<never> => await new Promise<never>(() => {})
  const listing = async (into: Lane, size: number, method = 'fs.readdir'): Promise<unknown> =>
    await into.run(APP, { method, payload: {}, abandoned: never }, async () => names(size))
  const write = async (into: Lane, bytes: number, work: () => Promise<unknown> = async () => undefined, abandoned = never): Promise<unknown> =>
    await into.run(APP, { method: 'fs.writeFile', payload: { data: new Uint8Array(bytes) }, abandoned }, work)

  it('refuses with the words a rate refusal has, which callers match on', async () => {
    const into = createWeighedLane({ atOnce: 1, maxWaiting: 0, msPerToken: 1, maxWaitingBytes: 1_000, now: () => Date.now() })
    void into.run(APP, { method: 'fs.readdir', payload: {}, abandoned: never }, stuck)
    await expect(listing(into, 1)).rejects.toMatchObject({ code: 'limit', message: 'this origin is calling too frequently; wait and retry' })
  })

  it('holds the next call five seconds at most for one large thing, and for several together', async () => {
    const into = lane({ atOnce: 2, msPerToken: 1_000 })
    await Promise.all([listing(into, ENTRIES_PER_TOKEN * 1_000), listing(into, ENTRIES_PER_TOKEN * 1_000)])
    const started = Date.now()
    let began = -1
    const next = into.run(APP, { method: 'fs.readdir', payload: {}, abandoned: never }, async () => { began = Date.now() - started; return [] })
    await vi.advanceTimersByTimeAsync(10_000)
    await next
    expect(began).toBe(5_000)
  })

  it('does not make the app\'s own files wait on a picked folder that hangs', async () => {
    const into = lane()
    void into.run(APP, { method: 'fs.dirReadFile', payload: {}, abandoned: never }, stuck)
    let done = false
    void listing(into, 1).then(() => { done = true })
    await vi.advanceTimersByTimeAsync(0)
    expect(done).toBe(true)
  })

  it('refuses a write that would take the bytes waiting past the bound, and lets one through alone whatever its size', async () => {
    const into = lane()
    void into.run(APP, { method: 'fs.readdir', payload: {}, abandoned: never }, stuck)
    void write(into, 600)
    await expect(write(into, 600)).rejects.toMatchObject({ code: 'limit', message: 'this origin is calling too frequently; wait and retry' })
    await expect(write(lane(), 5_000)).resolves.toBeUndefined()
  })

  it('gives up a waiting call\'s place and bytes as soon as its caller stops waiting', async () => {
    const into = lane()
    void into.run(APP, { method: 'fs.readdir', payload: {}, abandoned: never }, stuck)
    const gone = new AbortController()
    const work = vi.fn(async () => undefined)
    let code = ''
    void write(into, 900, work, gone.signal).catch((error: { code: string }) => { code = error.code })
    gone.abort()
    await vi.advanceTimersByTimeAsync(0)
    expect(code).toBe('timeout')
    let second = 'waiting'
    void write(into, 900).then(() => { second = 'done' }, () => { second = 'refused' })
    await vi.advanceTimersByTimeAsync(0)
    expect(second).toBe('waiting')
    expect(work).not.toHaveBeenCalled()
  })

  it('gives up its turn at once when its caller stops waiting while it waits out a price', async () => {
    const into = lane({ msPerToken: 1_000 })
    await listing(into, ENTRIES_PER_TOKEN * 4)
    const gone = new AbortController()
    let code = ''
    void write(into, 10, async () => undefined, gone.signal).catch((error: { code: string }) => { code = error.code })
    gone.abort()
    await vi.advanceTimersByTimeAsync(0)
    expect(code).toBe('timeout')
  })
})

describe('the lane of weighed calls', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  const lane = (atOnce = 2, maxWaiting = 4): ReturnType<typeof createWeighedLane> => createWeighedLane({ atOnce, maxWaiting, msPerToken: 1, maxWaitingBytes: 1_000, now: () => Date.now() })
  const call = (method = 'fs.readdir', abandoned = never): { method: string, payload: unknown, abandoned: AbortSignal } => ({ method, payload: {}, abandoned })

  /** Starts `count` listings of `size` names, each taking `ms`, and records when each began. */
  function listings (into: ReturnType<typeof createWeighedLane>, count: number, size: number, ms = 1, origin = APP): { began: number[], done: Promise<unknown> } {
    const began: number[] = []
    const start = Date.now()
    const done = Promise.all(Array.from({ length: count }, async () => await into.run(origin, call(), async () => {
      began.push(Date.now() - start)
      await new Promise((resolve) => setTimeout(resolve, ms))
      return names(size)
    })))
    return { began, done }
  }

  it('runs small calls as they come, two at a time, without waiting between them', async () => {
    const { began, done } = listings(lane(), 6, 10, 5)
    await vi.advanceTimersByTimeAsync(100)
    await done
    expect(began).toEqual([0, 0, 5, 5, 10, 10])
  })

  it('makes the next call wait for the price of the one before it', async () => {
    const { began, done } = listings(lane(1), 3, ENTRIES_PER_TOKEN * 40)
    await vi.advanceTimersByTimeAsync(1_000)
    await done
    expect(began).toEqual([0, 41, 82])
  })

  it('adds up the prices of the calls that ran together', async () => {
    const { began, done } = listings(lane(), 4, ENTRIES_PER_TOKEN * 40)
    await vi.advanceTimersByTimeAsync(1_000)
    await done
    expect(began[2]).toBe(81)
  })

  it('refuses a call past the line\'s length with limit, and keeps each origin apart', async () => {
    const into = lane(1, 1)
    const first = listings(into, 2, ENTRIES_PER_TOKEN * 40)
    await expect(into.run(APP, call(), async () => [])).rejects.toMatchObject({ code: 'limit' })
    const other = listings(into, 1, 0, 1, OTHER)
    await vi.advanceTimersByTimeAsync(1_000)
    await Promise.all([first.done, other.done])
    expect(other.began).toEqual([0])
  })

  it('does not run a call whose caller stopped waiting while it was in line', async () => {
    const into = lane(1)
    const first = listings(into, 1, ENTRIES_PER_TOKEN * 500)
    const abandoned = new AbortController()
    const work = vi.fn(async () => [])
    const second = into.run(APP, call('fs.readdir', abandoned.signal), work)
    const refused = expect(second).rejects.toMatchObject({ code: 'timeout' })
    abandoned.abort()
    await vi.advanceTimersByTimeAsync(1_000)
    await refused
    await first.done
    expect(work).not.toHaveBeenCalled()
  })

  it('keeps no call waiting past the longest price when the clock is set back', async () => {
    const into = lane(1)
    const first = listings(into, 1, ENTRIES_PER_TOKEN)
    await vi.advanceTimersByTimeAsync(1)
    await first.done
    vi.setSystemTime(Date.now() - 3_600_000)
    const work = vi.fn(async () => [])
    const second = into.run(APP, call(), work)
    await vi.advanceTimersByTimeAsync(MAX_PRICE_WAIT_MS)
    expect(work).toHaveBeenCalled()
    await second
  })

  it('charges a synchronous call\'s size to the path budget, which the next calls pay', () => {
    const limiter = createControlLimiter(() => Date.now())
    limiter.chargePathIo?.(APP, 'fs.readdir', {}, names(ENTRIES_PER_TOKEN * 4_000))
    expect(limiter.tryPathIo?.(APP)).toBe(false)
    vi.advanceTimersByTime(3_000)
    expect(limiter.tryPathIo?.(APP)).toBe(true)
  })
})
