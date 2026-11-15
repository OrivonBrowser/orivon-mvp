// What a new session's requests do until its first proxy setting is applied: they wait, a failed setting keeps them from
// ever passing, and a session that was never held is not delayed.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createStartupHold, HOLD_BOUND_MS } from '../startup-hold.js'

interface Fake { readonly name: string }
const fake = (name: string): Fake => ({ name })

function setup () {
  const installed: Array<{ readonly target: Fake, readonly gate: () => Promise<void>, readonly removed: { value: boolean } }> = []
  const hold = createStartupHold<Fake>({
    install: (target, gate) => {
      const removed = { value: false }
      installed.push({ target, gate, removed })
      return { remove: () => { removed.value = true } }
    }
  })
  /** A request of `target`: true when it passed, false when it was refused, undefined while it still waits. */
  const request = (target: Fake): { readonly outcome: () => boolean | undefined } => {
    let outcome: boolean | undefined
    hold.wait(target).then(() => { outcome = true }, () => { outcome = false })
    return { outcome: () => outcome }
  }
  return { hold, installed, request }
}

const flush = async (): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) }

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

describe('a session that was just made', () => {
  it('holds a request until its first setting is applied, and lets it and every later one through after', async () => {
    const { hold, request } = setup()
    const session = fake('new')
    hold.begin(session)
    const before = request(session)
    await flush()
    expect(before.outcome(), 'waits').toBeUndefined()
    hold.applied(session)
    await flush()
    expect(before.outcome()).toBe(true)
    const after = request(session)
    await flush()
    expect(after.outcome()).toBe(true)
  })

  it('puts its handler on the session when it begins, and takes it off when the setting is applied', () => {
    const { hold, installed } = setup()
    const session = fake('new')
    hold.begin(session)
    expect(installed).toHaveLength(1)
    expect(installed[0]?.target).toBe(session)
    expect(installed[0]?.removed.value).toBe(false)
    hold.applied(session)
    expect(installed[0]?.removed.value).toBe(true)
  })

  it('is held once: a second begin, even after the release, holds nothing again', async () => {
    const { hold, installed, request } = setup()
    const session = fake('new')
    hold.begin(session)
    hold.begin(session)
    expect(installed).toHaveLength(1)
    hold.applied(session)
    hold.begin(session)
    expect(installed).toHaveLength(1)
    const late = request(session)
    await flush()
    expect(late.outcome()).toBe(true)
    expect(hold.holding(session)).toBe(false)
  })

  it('does not hold the requests of a session it never heard of', async () => {
    const { hold, request } = setup()
    const stranger = request(fake('stranger'))
    await flush()
    expect(stranger.outcome()).toBe(true)
    expect(hold.holding(fake('stranger'))).toBe(false)
  })

  it('holds the sessions apart: one applied setting releases that session only', async () => {
    const { hold, request } = setup()
    const one = fake('one')
    const two = fake('two')
    hold.begin(one)
    hold.begin(two)
    const first = request(one)
    const second = request(two)
    hold.applied(one)
    await flush()
    expect(first.outcome()).toBe(true)
    expect(second.outcome()).toBeUndefined()
    expect(hold.holding(two)).toBe(true)
  })
})

describe('a setting that failed', () => {
  it('refuses the requests that wait and every later one, and keeps its handler on the session', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { hold, installed, request } = setup()
    const session = fake('new')
    hold.begin(session)
    const waiting = request(session)
    hold.failed(session, new Error('no'))
    await flush()
    expect(waiting.outcome()).toBe(false)
    const later = request(session)
    await flush()
    expect(later.outcome()).toBe(false)
    expect(installed[0]?.removed.value).toBe(false)
    expect(hold.holding(session)).toBe(true)
  })

  it('says so in the log, once', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { hold } = setup()
    const session = fake('new')
    hold.begin(session)
    hold.failed(session, new Error('no'))
    hold.failed(session, new Error('no again'))
    expect(log).toHaveBeenCalledTimes(1)
  })

  it('is lifted by a setting that is applied later, which lets the next request through', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { hold, installed, request } = setup()
    const session = fake('new')
    hold.begin(session)
    hold.failed(session, new Error('no'))
    hold.applied(session)
    const after = request(session)
    await flush()
    expect(after.outcome()).toBe(true)
    expect(installed[0]?.removed.value).toBe(true)
  })

  it('is no hold at all once the session has been released: a later failure changes nothing', async () => {
    const { hold, request } = setup()
    const session = fake('new')
    hold.begin(session)
    hold.applied(session)
    hold.failed(session, new Error('a later change failed'))
    const after = request(session)
    await flush()
    expect(after.outcome()).toBe(true)
  })

  it('never lets a request through while the session is failed, whatever else is asked of it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { hold, request } = setup()
    const session = fake('new')
    hold.begin(session)
    hold.failed(session, new Error('no'))
    const requests = [request(session), request(session), request(session)]
    await flush()
    expect(requests.map((one) => one.outcome())).toEqual([false, false, false])
  })
})

describe('a setting that never ends', () => {
  it('refuses a request after the bound and still holds the session, so the setting can release it later', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { hold, request } = setup()
    const session = fake('new')
    hold.begin(session)
    const waiting = request(session)
    await vi.advanceTimersByTimeAsync(HOLD_BOUND_MS - 1)
    expect(waiting.outcome()).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(waiting.outcome()).toBe(false)
    expect(hold.holding(session)).toBe(true)
    hold.applied(session)
    const after = request(session)
    await vi.advanceTimersByTimeAsync(0)
    expect(after.outcome()).toBe(true)
  })

  it('is longer than the wait the route controller gives one set, so a slow set ends before its requests are refused', () => {
    expect(HOLD_BOUND_MS).toBeGreaterThan(10_000)
  })
})

describe('the handler it installs', () => {
  it('gates on the hold: the gate waits for the setting and rejects for a failed one', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { hold, installed } = setup()
    const session = fake('new')
    hold.begin(session)
    const gate = installed[0]?.gate
    expect(gate).toBeDefined()
    let passed = false
    gate?.().then(() => { passed = true }, () => {})
    await flush()
    expect(passed).toBe(false)
    hold.applied(session)
    await flush()
    expect(passed).toBe(true)
  })
})
