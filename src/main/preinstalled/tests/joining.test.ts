// A lookup of the score providers waits for the pre-install's try of a provider's packet while one is in hand, once and with a bound, and never for the waits between rounds.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHolds } from '../holds.js'
import { JOIN_WAIT_MS, createJoined } from '../joining.js'

const PROVIDER = 'https://provider.example'
const OTHER = 'https://other.example'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

/** Whether `promise` has settled, after the microtasks queued so far have run. */
async function settledNow (promise: Promise<void>): Promise<boolean> {
  let settled = false
  void promise.then(() => { settled = true })
  await vi.advanceTimersByTimeAsync(0)
  return settled
}

describe('a lookup that waits for the try of a provider packet', () => {
  it('does not wait when no try of one is in hand, and not for a try of a packet that carries no provider', async () => {
    const holds = createHolds()
    const joined = createJoined({ holds, providers: async () => [PROVIDER] })
    expect(await settledNow(joined())).toBe(true)
    const leave = holds.enter([OTHER])
    expect(await settledNow(joined()), 'a pass over another packet').toBe(true)
    leave()
  })

  it('waits while the try is in hand and goes on when the try ends, so the registry is read after the provider joined', async () => {
    const holds = createHolds()
    const joined = createJoined({ holds, providers: async () => [PROVIDER] })
    const providers: string[] = []
    const leave = holds.enter([PROVIDER, OTHER])
    const lookup = joined().then(() => [...providers])
    expect(await settledNow(lookup.then(() => undefined))).toBe(false)
    providers.push('the provider joined')
    leave()
    expect(await lookup, 'the lookup read the providers after the try').toEqual(['the provider joined'])
  })

  it('goes on at the bound when the try does not end, and then waits for no lookup of the same try', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const holds = createHolds()
    const joined = createJoined({ holds, providers: async () => [PROVIDER] })
    const leave = holds.enter([PROVIDER])
    const first = joined()
    await vi.advanceTimersByTimeAsync(JOIN_WAIT_MS - 1)
    expect(await settledNow(first), 'not before the bound').toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await settledNow(first), 'at the bound').toBe(true)
    expect(warn.mock.calls.map((call) => String(call[0])), 'the log says it once, and names no origin').toEqual([`[preinstalled] a lookup of the score providers went on after ${String(JOIN_WAIT_MS / 1000)} s without the packet that carries one, whose try was still in hand`])
    expect(await settledNow(joined()), 'the second lookup of the same try does not wait again').toBe(true)
    leave()
    const next = holds.enter([PROVIDER])
    const again = joined()
    expect(await settledNow(again), 'a new try is waited for').toBe(false)
    next()
    expect(await settledNow(again)).toBe(true)
    warn.mockRestore()
  })

  it('holds every lookup of one try to the one deadline the first began, and says it once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const holds = createHolds()
    const joined = createJoined({ holds, providers: async () => [PROVIDER] })
    const leave = holds.enter([PROVIDER])
    const first = joined()
    await vi.advanceTimersByTimeAsync(11_000)
    const second = joined()
    await vi.advanceTimersByTimeAsync(JOIN_WAIT_MS - 11_000 - 1)
    expect(await settledNow(first), 'not before the bound').toBe(false)
    expect(await settledNow(second), 'not before the first one\'s bound').toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await settledNow(first)).toBe(true)
    expect(await settledNow(second), 'the one that began 11 s later ends with the first, not 11 s after it').toBe(true)
    expect(warn, 'one line for the try').toHaveBeenCalledTimes(1)
    leave()
    warn.mockRestore()
  })

  it('does not wait for the gap between two rounds', async () => {
    const holds = createHolds()
    const joined = createJoined({ holds, providers: async () => [PROVIDER] })
    holds.enter([PROVIDER])()
    expect(await settledNow(joined())).toBe(true)
  })

  it('never rejects: a list of providers that cannot be read is no reason to hold a lookup', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const joined = createJoined({ holds: createHolds(), providers: async () => { throw new Error('unread') } })
    expect(await settledNow(joined())).toBe(true)
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})
