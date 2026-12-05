import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NAME_CHANGE_CAP_MS, NAME_CHANGE_FIRST_MS, nameChangeForgetter } from '../name-change-forget.js'
import type { NameLanding } from '../name-change-forget.js'

const SECOND = 1000
const MINUTE = 60 * SECOND

/** A browser that caches the first thing it reads of a name until it is told to drop it, over a chain whose record changes when the test says. */
function world (landing: (chain: { record: string }) => NameLanding | 'throws' = (chain) => chain.record === 'new' ? 'landed' : 'pending') {
  const chain = { record: 'old' }
  const state: { cached: string | undefined, forgotten: number[], ended: boolean[] } = { cached: undefined, forgotten: [], ended: [] }
  const started = Date.now()
  const told = nameChangeForgetter({
    forget: () => { state.cached = undefined; state.forgotten.push(Date.now() - started) },
    ended: (seen) => { state.ended.push(seen) }
  })
  const read = (): string => { state.cached ??= chain.record; return state.cached }
  const asked = vi.fn(async () => {
    const answer = landing(chain)
    if (answer === 'throws') throw new Error('node gone')
    return answer
  })
  return { chain, state, told, read, asked }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('what the browser drops of a name once a call that changes it was signed', () => {
  it('drops each name at once', () => {
    const forget = vi.fn()
    nameChangeForgetter({ forget })(['site.eth', 'other.eth'], undefined)
    expect(forget.mock.calls).toEqual([['site.eth'], ['other.eth']])
  })

  it('serves the new record, and never the old one again, for a change mined at minute 3 and seen by the first read after it', async () => {
    const { chain, state, told, read, asked } = world()
    told(['site.eth'], asked)
    const served: { at: number, record: string }[] = []
    const loads = setInterval(() => { served.push({ at: Date.now(), record: read() }) }, 7 * SECOND)
    const started = Date.now()
    await vi.advanceTimersByTimeAsync(3 * MINUTE)
    chain.record = 'new'
    await vi.advanceTimersByTimeAsync(20 * MINUTE)
    clearInterval(loads)
    expect(state.ended).toEqual([true])
    const last = state.forgotten[state.forgotten.length - 1] ?? 0
    // The change was mined at 180 s: the read that showed it is a minute at most after, the last drop is one step after that read, and nothing is dropped after it.
    expect(last).toBeGreaterThan(3 * MINUTE)
    expect(last).toBeLessThanOrEqual(5 * MINUTE)
    const after = served.filter((load) => load.at - started > last)
    expect(after.length).toBeGreaterThan(100)
    expect(after.every((load) => load.record === 'new')).toBe(true)
    expect(state.cached).toBe('new')
  })

  it('drops it again after the read that showed the change, not before: a load between the drop and the read caches the old record', async () => {
    const { chain, state, told, read } = world()
    // The page loads at 4 s, after the signature and before the read at 5 s; the change is mined at 4.5 s.
    const asked = vi.fn(async (): Promise<NameLanding> => chain.record === 'new' ? 'landed' : 'pending')
    told(['site.eth'], asked)
    await vi.advanceTimersByTimeAsync(4 * SECOND)
    expect(read()).toBe('old')
    chain.record = 'new'
    await vi.advanceTimersByTimeAsync(NAME_CHANGE_FIRST_MS)
    expect(state.ended).toEqual([true])
    expect(state.cached).toBeUndefined()
    expect(read()).toBe('new')
  })

  it('drops once more one step after the read that showed the change, for a walk through another node that kept the old record after it', async () => {
    const { chain, state, told, read, asked } = world()
    chain.record = 'new'
    told(['site.eth'], asked)
    await vi.advanceTimersByTimeAsync(NAME_CHANGE_FIRST_MS)
    expect(state.ended).toEqual([true])
    expect(state.forgotten).toEqual([0, NAME_CHANGE_FIRST_MS])
    // A walk that read an older block than the landing read caches the old record after the drop that followed it.
    state.cached = 'old'
    await vi.advanceTimersByTimeAsync(2 * NAME_CHANGE_FIRST_MS)
    expect(state.forgotten, 'one step after: the wait that would have come next').toEqual([0, NAME_CHANGE_FIRST_MS, 3 * NAME_CHANGE_FIRST_MS])
    expect(read()).toBe('new')
    await vi.advanceTimersByTimeAsync(NAME_CHANGE_CAP_MS)
    expect(state.forgotten, 'and no more').toHaveLength(3)
    expect(asked).toHaveBeenCalledTimes(1)
  })

  it('keeps dropping on a back-off that doubles and stops at the cap, leaving the name uncached and saying the change was not seen yet', async () => {
    const { state, told, read, asked } = world(() => 'pending')
    told(['site.eth'], asked)
    await vi.advanceTimersByTimeAsync(NAME_CHANGE_CAP_MS + 10 * MINUTE)
    // At once, then 5 s, 10 s, 20 s, 40 s and then every minute, to 15 minutes.
    expect(state.forgotten.slice(0, 6)).toEqual([0, 5 * SECOND, 15 * SECOND, 35 * SECOND, 75 * SECOND, 135 * SECOND])
    expect(state.forgotten[state.forgotten.length - 1]).toBe(NAME_CHANGE_CAP_MS)
    expect(state.forgotten.length).toBeLessThan(25)
    expect(state.ended).toEqual([false])
    expect(state.cached).toBeUndefined()
    expect(read()).toBe('old')
  })

  it('treats a node that cannot be read, or throws, as a change not yet seen: the name goes on being dropped and the call that was signed is not troubled', async () => {
    const { state, told, asked } = world(() => 'throws')
    expect(() => { told(['site.eth'], asked) }).not.toThrow()
    await vi.advanceTimersByTimeAsync(NAME_CHANGE_CAP_MS)
    expect(state.forgotten[state.forgotten.length - 1]).toBe(NAME_CHANGE_CAP_MS)
    expect(state.ended).toEqual([false])
    const silent = world(() => 'unread')
    silent.told(['site.eth'], silent.asked)
    await vi.advanceTimersByTimeAsync(NAME_CHANGE_CAP_MS)
    expect(silent.state.ended).toEqual([false])
  })

  it('asks the node once for each time it drops, and no more after the change is seen', async () => {
    const { chain, told, asked } = world()
    told(['site.eth'], asked)
    await vi.advanceTimersByTimeAsync(20 * SECOND)
    expect(asked).toHaveBeenCalledTimes(2)
    chain.record = 'new'
    await vi.advanceTimersByTimeAsync(NAME_CHANGE_CAP_MS)
    expect(asked).toHaveBeenCalledTimes(3)
  })

  it('drops by the same back-off for a call whose result the browser cannot spell, and says nothing of whether it was seen', async () => {
    const { state, told } = world()
    told(['site.eth'], undefined)
    await vi.advanceTimersByTimeAsync(NAME_CHANGE_CAP_MS + MINUTE)
    expect(state.forgotten[state.forgotten.length - 1]).toBe(NAME_CHANGE_CAP_MS)
    expect(state.ended).toEqual([])
  })

  it('drops a name once for a call that carries it twice, and drops nothing for a call that carries none', async () => {
    const forget = vi.fn()
    const told = nameChangeForgetter({ forget })
    told(['site.eth', 'site.eth', ''], undefined)
    expect(forget.mock.calls).toEqual([['site.eth']])
    told([], undefined)
    await vi.advanceTimersByTimeAsync(NAME_CHANGE_FIRST_MS)
    expect(forget.mock.calls).toEqual([['site.eth'], ['site.eth']])
  })

  it('never throws: a failure to drop is nothing to the call that was signed, and the other names are still dropped', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const forget = vi.fn((name: string) => { if (name === 'a.eth') throw new Error('host gone') })
    expect(() => { nameChangeForgetter({ forget })(['a.eth', 'b.eth'], undefined) }).not.toThrow()
    expect(forget.mock.calls).toEqual([['a.eth'], ['b.eth']])
    error.mockRestore()
  })

  it('logs a hook that throws while it follows the landing, and the page is not troubled by a rejection nobody handles', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    const told = nameChangeForgetter({ forget: () => {}, ended: () => { throw new Error('hook gone') } })
    told(['site.eth'], async () => 'landed')
    await vi.advanceTimersByTimeAsync(NAME_CHANGE_FIRST_MS)
    process.off('unhandledRejection', unhandled)
    expect(error).toHaveBeenCalledTimes(1)
    expect(unhandled).not.toHaveBeenCalled()
    error.mockRestore()
  })

  it('drops at most a few names of one call', () => {
    const forget = vi.fn()
    nameChangeForgetter({ forget })(Array.from({ length: 40 }, (_, index) => `n${String(index)}.eth`), undefined)
    expect(forget).toHaveBeenCalledTimes(8)
  })
})
