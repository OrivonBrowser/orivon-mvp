// The question the fronts put to the verifier host: refused until the host's answer is registered, never answered with content or the
// engine by default, asked on the route the front travels, merged while one host's walk is under way, bounded in all, and cancelled when
// no one waits for it.

import { afterEach, describe, expect, it } from 'vitest'
import type { NameOutcome } from '../../../protocols/name-outcome.js'
import { askNameOutcome, MAX_ASKS_IN_FLIGHT, NameOutcomeBusy, pendingNameAsks, setNameOutcomeAsker } from '../name-outcome-asker.js'

afterEach(() => { setNameOutcomeAsker(undefined) })

const never = (): AbortSignal => new AbortController().signal

/** An asker whose answers are held until the test settles them, and that notes when the host is told to stop. */
function held () {
  const calls: Array<{ host: string, route: string | undefined, stopped: () => boolean, settle: (outcome: NameOutcome) => void, fail: (error: Error) => void }> = []
  setNameOutcomeAsker(async (host, route, signal) => await new Promise<NameOutcome>((resolve, reject) => {
    calls.push({ host, route, stopped: () => signal.aborted, settle: resolve, fail: reject })
  }))
  return calls
}

describe('the name outcome asker', () => {
  it('rejects while no answer is registered, so no front sends a name anywhere it was not judged for', async () => {
    await expect(askNameOutcome('shop.orv', undefined, never())).rejects.toThrow()
  })

  it('gives the registered answer for the host asked about, on the route asked on', async () => {
    const asked: Array<[string, string | undefined]> = []
    setNameOutcomeAsker(async (host, route) => { asked.push([host, route]); return { kind: 'engine' } })
    expect(await askNameOutcome('shop.orv', undefined, never())).toEqual({ kind: 'engine' })
    expect(await askNameOutcome('shop.orv', 'nym', never())).toEqual({ kind: 'engine' })
    expect(asked).toEqual([['shop.orv', undefined], ['shop.orv', 'nym']])
  })

  it('rejects again once the answer is taken away', async () => {
    setNameOutcomeAsker(async () => ({ kind: 'content' }))
    setNameOutcomeAsker(undefined)
    await expect(askNameOutcome('shop.orv', undefined, never())).rejects.toThrow()
  })

  it('rejects a question whose connection has already closed, and asks nobody', async () => {
    const calls = held()
    const closed = new AbortController()
    closed.abort()
    await expect(askNameOutcome('shop.orv', undefined, closed.signal)).rejects.toThrow()
    expect(calls).toEqual([])
  })

  it('passes a failure of the host on, so the front answers 503 and guesses nothing', async () => {
    setNameOutcomeAsker(async () => { throw new Error('the verifier host is not running') })
    await expect(askNameOutcome('shop.orv', undefined, never())).rejects.toThrow('not running')
  })
})

describe('questions about one host on one route', () => {
  it('merge into one walk, and each gets the answer', async () => {
    const calls = held()
    const first = askNameOutcome('shop.orv', 'socks5', never())
    const second = askNameOutcome('shop.orv', 'socks5', never())
    const third = askNameOutcome('shop.orv', 'socks5', never())
    expect(calls).toHaveLength(1)
    expect(pendingNameAsks()).toBe(1)
    calls[0]?.settle({ kind: 'content' })
    expect(await Promise.all([first, second, third])).toEqual([{ kind: 'content' }, { kind: 'content' }, { kind: 'content' }])
    expect(pendingNameAsks()).toBe(0)
  })

  it('do not merge across routes, nor across hosts: a walk is made on one route', async () => {
    const calls = held()
    const pending = [askNameOutcome('shop.orv', undefined, never()), askNameOutcome('shop.orv', 'nym', never()), askNameOutcome('shop.orv', 'socks5', never()), askNameOutcome('other.orv', undefined, never())]
    expect(calls.map(({ host, route }) => [host, route])).toEqual([['shop.orv', undefined], ['shop.orv', 'nym'], ['shop.orv', 'socks5'], ['other.orv', undefined]])
    for (const call of calls) call.settle({ kind: 'content' })
    await Promise.all(pending)
  })

  it('walk again once the first is done: a later question is a new one', async () => {
    const calls = held()
    const first = askNameOutcome('shop.orv', undefined, never())
    calls[0]?.settle({ kind: 'content' })
    await first
    const second = askNameOutcome('shop.orv', undefined, never())
    expect(calls).toHaveLength(2)
    calls[1]?.settle({ kind: 'engine' })
    expect(await second).toEqual({ kind: 'engine' })
  })

  it('share a failure, and the next question walks again', async () => {
    const calls = held()
    const first = askNameOutcome('shop.orv', undefined, never())
    const second = askNameOutcome('shop.orv', undefined, never())
    calls[0]?.fail(new Error('the verifier host is not running'))
    await expect(first).rejects.toThrow('not running')
    await expect(second).rejects.toThrow('not running')
    const third = askNameOutcome('shop.orv', undefined, never())
    expect(calls).toHaveLength(2)
    calls[1]?.settle({ kind: 'content' })
    await third
  })
})

describe('a question whose connection closes', () => {
  it('rejects for that connection alone, and the walk goes on for the others', async () => {
    const calls = held()
    const leaving = new AbortController()
    const left = askNameOutcome('shop.orv', undefined, leaving.signal)
    const staying = askNameOutcome('shop.orv', undefined, never())
    leaving.abort()
    await expect(left).rejects.toThrow()
    expect(calls[0]?.stopped()).toBe(false)
    calls[0]?.settle({ kind: 'content' })
    expect(await staying).toEqual({ kind: 'content' })
  })

  it('stops the host\'s walk once no connection waits for it, and the next question starts a fresh one', async () => {
    const calls = held()
    const first = new AbortController()
    const second = new AbortController()
    const left = [askNameOutcome('shop.orv', 'nym', first.signal), askNameOutcome('shop.orv', 'nym', second.signal)]
    first.abort()
    expect(calls[0]?.stopped()).toBe(false)
    second.abort()
    await Promise.all(left.map(async (ask) => await expect(ask).rejects.toThrow()))
    expect(calls[0]?.stopped()).toBe(true)
    expect(pendingNameAsks()).toBe(0)
    const again = askNameOutcome('shop.orv', 'nym', never())
    expect(calls).toHaveLength(2)
    expect(calls[1]?.stopped()).toBe(false)
    calls[1]?.settle({ kind: 'content' })
    await again
  })
})

describe('the walks in flight', () => {
  it('are at most MAX_ASKS_IN_FLIGHT in all: one more is refused as busy, a question that merges is not, and the room comes back with each answer', async () => {
    const calls = held()
    const pending = Array.from({ length: MAX_ASKS_IN_FLIGHT }, (_, index) => askNameOutcome(`n${String(index)}.orv`, undefined, never()))
    expect(pendingNameAsks()).toBe(MAX_ASKS_IN_FLIGHT)
    await expect(askNameOutcome('over.orv', undefined, never())).rejects.toBeInstanceOf(NameOutcomeBusy)
    const merged = askNameOutcome('n0.orv', undefined, never())
    expect(calls).toHaveLength(MAX_ASKS_IN_FLIGHT)
    calls[0]?.settle({ kind: 'content' })
    await Promise.all([pending[0], merged])
    const room = askNameOutcome('over.orv', undefined, never())
    expect(calls).toHaveLength(MAX_ASKS_IN_FLIGHT + 1)
    for (const call of calls.slice(1)) call.settle({ kind: 'content' })
    await Promise.all([...pending.slice(1), room])
  })

  it('are told to stop and rejected, whoever waits, when the registered answer is replaced: what the old one was asked is no answer of the new one', async () => {
    const calls = held()
    const waiting = askNameOutcome('shop.orv', undefined, never())
    setNameOutcomeAsker(async () => ({ kind: 'engine' }))
    await expect(waiting).rejects.toThrow()
    expect(calls[0]?.stopped()).toBe(true)
    expect(await askNameOutcome('shop.orv', undefined, never())).toEqual({ kind: 'engine' })
  })
})
