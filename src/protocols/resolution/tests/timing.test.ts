import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deadlineSignal, sleepOrAbort, unlessAborted, withTimeout } from '../timing.js'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('withTimeout', () => {
  it('answers with the promise, and leaves no timer behind', async () => {
    await expect(withTimeout(Promise.resolve('ok'), 1_000, 'work')).resolves.toBe('ok')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('rejects once the time passes first, naming what took too long', async () => {
    const late = expect(withTimeout(new Promise(() => {}), 2_000, 'the proxy check')).rejects.toThrow('the proxy check took longer than 2 s')
    await vi.advanceTimersByTimeAsync(2_000)
    await late
  })
})

describe('sleepOrAbort', () => {
  it('waits the full time, then stops listening to the signal', async () => {
    const controller = new AbortController()
    const removed = vi.spyOn(controller.signal, 'removeEventListener')
    let done = false
    const sleeping = sleepOrAbort(500, controller.signal).then(() => { done = true })
    await vi.advanceTimersByTimeAsync(499)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await sleeping
    expect(removed).toHaveBeenCalledWith('abort', expect.any(Function))
  })

  it('returns early, clearing its timer, once the signal aborts', async () => {
    const controller = new AbortController()
    const sleeping = sleepOrAbort(60_000, controller.signal)
    controller.abort()
    await sleeping
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('unlessAborted', () => {
  it('rejects with the signal\'s reason while the work carries on for whoever else waits on it', async () => {
    let finish!: (value: string) => void
    const work = new Promise<string>((resolve) => { finish = resolve })
    const controller = new AbortController()
    const leaving = unlessAborted(work, controller.signal)
    controller.abort(new Error('the client left'))
    await expect(leaving).rejects.toThrow('the client left')
    finish('done')
    await expect(work).resolves.toBe('done')
  })

  it('rejects at once for a signal that already fired, and passes through with none', async () => {
    const controller = new AbortController()
    controller.abort(new Error('gone'))
    await expect(unlessAborted(Promise.resolve(1), controller.signal)).rejects.toThrow('gone')
    await expect(unlessAborted(Promise.resolve(2), undefined)).resolves.toBe(2)
  })
})

describe('deadlineSignal', () => {
  it('aborts when the time passes, says so, and leaves no timer once disposed', async () => {
    const parent = new AbortController()
    const limit = deadlineSignal(parent.signal, 1_000)
    await vi.advanceTimersByTimeAsync(999)
    expect(limit.signal.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(limit.signal.aborted).toBe(true)
    expect(limit.timeout.aborted).toBe(true)
    limit.dispose()
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([Infinity, 2 ** 31, Number.NaN])('sets no timer for a limit of %s, so only the parent aborts it', async (ms) => {
    const parent = new AbortController()
    const limit = deadlineSignal(parent.signal, ms)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(limit.signal.aborted).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    parent.abort()
    expect(limit.signal.aborted).toBe(true)
    expect(limit.timeout.aborted).toBe(false)
    limit.dispose()
  })

  it('aborts with its parent and is not expired then', () => {
    const parent = new AbortController()
    const limit = deadlineSignal(parent.signal, 1_000)
    parent.abort(new Error('left'))
    expect(limit.signal.aborted).toBe(true)
    expect(limit.signal.reason).toEqual(new Error('left'))
    expect(limit.timeout.aborted).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('starts aborted for a parent that already was, with no timer', () => {
    const parent = new AbortController()
    parent.abort()
    const limit = deadlineSignal(parent.signal, 1_000)
    expect(limit.signal.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
    limit.dispose()
  })

  it('stops listening to the parent once disposed', () => {
    const parent = new AbortController()
    const removed = vi.spyOn(parent.signal, 'removeEventListener')
    deadlineSignal(parent.signal, 1_000).dispose()
    expect(removed).toHaveBeenCalledWith('abort', expect.any(Function))
    expect(vi.getTimerCount()).toBe(0)
  })
})
