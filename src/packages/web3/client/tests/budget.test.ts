import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ByteBudget } from '../budget.js'
import { LIMITS } from '../limits.js'
import { Memo } from '../memo.js'
import type { Turns } from '../memo.js'
import { failure } from './synthetic.test-helpers.js'

const forever = new AbortController().signal

/** What an entry of `bytes` bytes under a key of `keyLength` characters costs: its bytes, two for each character of the key, and the objects that hold it. */
const cost = (bytes: number, keyLength = 1): number => bytes + keyLength * 2 + LIMITS.entryBytes

/** A memo of byte arrays, each kept for what `cost` says. */
const bytesMemo = (budget?: ByteBudget, maxBytes = Infinity): Memo<Uint8Array> => new Memo<Uint8Array>(64, maxBytes, (value) => value.length, budget)

/** What `make` is asked for, so a test can tell a value that was kept from one that was made again. */
function maker () {
  const made: string[] = []
  return { made, make: (key: string, length: number) => (): Promise<Uint8Array> => { made.push(key); return Promise.resolve(new Uint8Array(length)) } }
}

describe('a budget over the memos of several mounts', () => {
  it('drops what was used least recently first, whichever memo holds it', async () => {
    const budget = new ByteBudget(2 * cost(40) + 10)
    const first = bytesMemo(budget)
    const second = bytesMemo(budget)
    const { made, make } = maker()
    await first.get('a', forever, make('a', 40))
    await second.get('b', forever, make('b', 40))
    await first.get('a', forever, make('a', 40))
    await second.get('c', forever, make('c', 40))
    expect(budget.held).toBe(2 * cost(40))
    await first.get('a', forever, make('a', 40))
    await second.get('b', forever, make('b', 40))
    expect(made).toEqual(['a', 'b', 'c', 'b'])
  })

  it('counts the key an answer is kept under, so an answer with no bytes still costs something', async () => {
    const budget = new ByteBudget(10 * LIMITS.entryBytes)
    const memo = bytesMemo(budget)
    await memo.get('k'.repeat(100), forever, () => Promise.resolve(new Uint8Array(0)))
    expect(budget.held).toBe(cost(0, 100))
  })

  it('keeps the entry it was just given even when that one alone is over the budget', async () => {
    const budget = new ByteBudget(10)
    const memo = bytesMemo(budget)
    const { made, make } = maker()
    await memo.get('a', forever, make('a', 50))
    await memo.get('a', forever, make('a', 50))
    expect(made).toEqual(['a'])
    await memo.get('b', forever, make('b', 5))
    await memo.get('a', forever, make('a', 50))
    expect(made).toEqual(['a', 'b', 'a'])
  })

  it('lets go of what a memo trims, clears or forgets after a failure', async () => {
    const budget = new ByteBudget(10 * LIMITS.entryBytes)
    const memo = bytesMemo(budget, cost(60) + 10)
    await memo.get('a', forever, () => Promise.resolve(new Uint8Array(60)))
    await memo.get('b', forever, () => Promise.resolve(new Uint8Array(60)))
    expect(budget.held).toBe(cost(60))
    await memo.get('c', forever, () => Promise.reject(new Error('down'))).catch(() => undefined)
    expect(budget.held).toBe(cost(60))
    memo.clear()
    expect(budget.held).toBe(0)
  })

  it('does not drop a value that is still being made, which holds nothing yet', async () => {
    const budget = new ByteBudget(cost(30) + 10)
    const memo = bytesMemo(budget)
    let finish: (value: Uint8Array) => void = () => undefined
    const slow = memo.get('slow', forever, () => new Promise<Uint8Array>((resolve) => { finish = resolve }))
    await memo.get('a', forever, () => Promise.resolve(new Uint8Array(30)))
    await memo.get('b', forever, () => Promise.resolve(new Uint8Array(30)))
    finish(new Uint8Array(1))
    expect((await slow).length).toBe(1)
  })
})

describe('a budget that lets a value give up its bytes before it is dropped', () => {
  /** A value whose bytes can be shed while its place stays: it costs `PLACES` after. */
  const PLACES = 20
  interface Sheddable { bytes: number }
  const sheddableMemo = (budget: ByteBudget): Memo<Sheddable> => new Memo<Sheddable>(64, Infinity, (value) => value.bytes, budget, { shed: (value) => { value.bytes = PLACES } })

  it('sheds the entries used longest ago before it drops any, and keeps the one just added whole', async () => {
    const budget = new ByteBudget(cost(100) + cost(PLACES) + 10)
    const memo = sheddableMemo(budget)
    const first: Sheddable = { bytes: 100 }
    const second: Sheddable = { bytes: 100 }
    await memo.get('a', forever, () => Promise.resolve(first))
    await memo.get('b', forever, () => Promise.resolve(second))
    expect(first.bytes).toBe(PLACES)
    expect(second.bytes).toBe(100)
    expect(budget.held).toBe(cost(PLACES) + cost(100))
    expect(await memo.get('a', forever, () => Promise.reject(new Error('made again')))).toBe(first)
  })

  it('drops the shed entries too, the oldest first, when giving up their bytes was not enough', async () => {
    const budget = new ByteBudget(2 * cost(PLACES) + 10)
    const memo = sheddableMemo(budget)
    const made: string[] = []
    const make = (key: string) => (): Promise<Sheddable> => { made.push(key); return Promise.resolve({ bytes: 100 }) }
    await memo.get('a', forever, make('a'))
    await memo.get('b', forever, make('b'))
    await memo.get('c', forever, make('c'))
    expect(budget.held).toBeLessThanOrEqual(2 * cost(PLACES) + 10 + cost(100))
    await memo.get('a', forever, make('a'))
    expect(made).toEqual(['a', 'b', 'c', 'a'])
  })

  it('counts a value again as what it holds now once it was measured', async () => {
    const budget = new ByteBudget(10 * cost(100))
    const memo = sheddableMemo(budget)
    const value: Sheddable = { bytes: 10 }
    await memo.get('a', forever, () => Promise.resolve(value))
    expect(budget.held).toBe(cost(10))
    value.bytes = 500
    memo.measure('a')
    expect(budget.held).toBe(cost(500))
    memo.measure('missing')
    expect(budget.held).toBe(cost(500))
  })
})

describe('a memo\'s own bound is met before the budget it shares is asked', () => {
  it('drops this memo\'s oldest answer rather than another memo\'s, when the memo itself is over its bound', async () => {
    const budget = new ByteBudget(2 * cost(40) + 10)
    const other = bytesMemo(budget)
    const own = bytesMemo(budget, cost(40) + 10)
    const { made, make } = maker()
    await other.get('x', forever, make('x', 40))
    await own.get('a', forever, make('a', 40))
    await own.get('b', forever, make('b', 40))
    await other.get('x', forever, make('x', 40))
    expect(made).toEqual(['x', 'a', 'b'])
  })
})

describe('work shared by the callers that wait for it', () => {
  const GRACE = 1_000

  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  /** Work that ends when told to, and says whether it was. */
  function hanging () {
    const state = { started: 0, stopped: 0 }
    const make = (work: AbortSignal): Promise<Uint8Array> => new Promise((_resolve, reject) => {
      state.started++
      work.addEventListener('abort', () => { state.stopped++; reject(new Error('stopped')) })
    })
    return { state, make }
  }

  const memoWith = (options: { readonly maxParked?: number } = {}): Memo<Uint8Array, string> => new Memo<Uint8Array, string>(64, Infinity, (value) => value.length, undefined, { graceMs: GRACE, ...options })

  it('starts nothing for a caller that has already given up', async () => {
    const memo = bytesMemo()
    const gone = new AbortController()
    gone.abort()
    const { state, make } = hanging()
    expect((await failure(memo.get('a', gone.signal, make))).code).toBe('aborted')
    expect(state.started).toBe(0)
  })

  it('goes on while one caller still waits, parks the work when the last has given up, and stops it once the grace period passes', async () => {
    const memo = memoWith()
    const { state, make } = hanging()
    const one = new AbortController()
    const two = new AbortController()
    const first = failure(memo.get('a', one.signal, make))
    const second = failure(memo.get('a', two.signal, make))
    expect(state.started).toBe(1)
    one.abort()
    expect((await first).code).toBe('aborted')
    expect(state.stopped).toBe(0)
    two.abort()
    expect((await second).code).toBe('aborted')
    await vi.advanceTimersByTimeAsync(GRACE - 1)
    expect(state.stopped).toBe(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(state.stopped).toBe(1)
  })

  it('gives a read that comes in the grace period the work its last reader left, and asks again only after the period', async () => {
    const memo = memoWith()
    let finish: (value: Uint8Array) => void = () => undefined
    let started = 0
    const make = (): Promise<Uint8Array> => new Promise((resolve) => { started++; finish = resolve })
    const gone = new AbortController()
    const first = failure(memo.get('a', gone.signal, make))
    gone.abort()
    await first
    await vi.advanceTimersByTimeAsync(GRACE - 1)
    const retry = memo.get('a', forever, make)
    await vi.advanceTimersByTimeAsync(5 * GRACE)
    finish(new Uint8Array(3))
    expect((await retry).length).toBe(3)
    expect(started).toBe(1)

    const left = new AbortController()
    const again = failure(memo.get('b', left.signal, make))
    left.abort()
    await again
    await vi.advanceTimersByTimeAsync(GRACE)
    void memo.get('b', forever, make).catch(() => undefined)
    expect(started).toBe(3)
  })

  it('keeps what a work finished while it was parked, so the next read is answered from it', async () => {
    const memo = memoWith()
    let finish: (value: Uint8Array) => void = () => undefined
    let started = 0
    const make = (): Promise<Uint8Array> => new Promise((resolve) => { started++; finish = resolve })
    const gone = new AbortController()
    const first = failure(memo.get('a', gone.signal, make))
    gone.abort()
    await first
    finish(new Uint8Array(7))
    await vi.advanceTimersByTimeAsync(10 * GRACE)
    expect((await memo.get('a', forever, make)).length).toBe(7)
    expect(started).toBe(1)
  })

  it('stops the work still under way when the memo is cleared, parked or not', async () => {
    const memo = memoWith()
    const { state, make } = hanging()
    const waiting = memo.get('a', forever, make).catch(() => 'stopped')
    memo.clear()
    expect(await waiting).toBe('stopped')
    expect(state.stopped).toBe(1)

    const gone = new AbortController()
    const parked = failure(memo.get('b', gone.signal, make))
    gone.abort()
    await parked
    memo.clear()
    expect(state.stopped).toBe(2)
  })

  it('stops the work parked longest ago when more are parked than a memo keeps', async () => {
    const memo = memoWith({ maxParked: 2 })
    const { state, make } = hanging()
    for (const key of ['a', 'b', 'c']) {
      const gone = new AbortController()
      const waiting = failure(memo.get(key, gone.signal, make))
      gone.abort()
      await waiting
    }
    expect(state.started).toBe(3)
    expect(state.stopped).toBe(1)
  })

  describe('what parked work sends', () => {
    it('asks the newest reader, so a retry that comes in the grace period is the one that carries what is left', async () => {
      const memo = memoWith()
      const through: string[] = []
      let release: () => void = () => undefined
      const hold = new Promise<void>((resolve) => { release = resolve })
      const make = async (_work: AbortSignal, turns: Turns<string>): Promise<Uint8Array> => {
        through.push((await turns()).via)
        await hold
        through.push((await turns()).via)
        return new Uint8Array(1)
      }
      const gone = new AbortController()
      const first = failure(memo.get('a', gone.signal, make, 'first'))
      await vi.advanceTimersByTimeAsync(0)
      gone.abort()
      await first
      release()
      await vi.advanceTimersByTimeAsync(10)
      expect(through).toEqual(['first'])
      const retry = memo.get('a', forever, make, 'retry')
      await vi.advanceTimersByTimeAsync(0)
      expect((await retry).length).toBe(1)
      expect(through).toEqual(['first', 'retry'])
    })

    it('holds a request until a reader comes, and ends it aborted when the grace period passes with none', async () => {
      const memo = memoWith()
      const outcome: string[] = []
      let proceed: () => void = () => undefined
      const gate = new Promise<void>((resolve) => { proceed = resolve })
      const make = async (_work: AbortSignal, turns: Turns<string>): Promise<Uint8Array> => {
        await gate
        try {
          await turns()
          outcome.push('sent')
        } catch (error) {
          outcome.push((error as { code?: string }).code ?? 'other')
          throw error
        }
        return new Uint8Array(0)
      }
      const gone = new AbortController()
      const first = failure(memo.get('a', gone.signal, make, 'first'))
      gone.abort()
      await first
      proceed()
      await vi.advanceTimersByTimeAsync(GRACE - 1)
      expect(outcome).toEqual([])
      await vi.advanceTimersByTimeAsync(1)
      expect(outcome).toEqual(['aborted'])
    })

    it('tells a reader that left apart from the others, so a request it carried can be sent again', async () => {
      const memo = memoWith()
      const lefts: boolean[] = []
      let release: () => void = () => undefined
      const hold = new Promise<void>((resolve) => { release = resolve })
      const make = async (_work: AbortSignal, turns: Turns<string>): Promise<Uint8Array> => {
        const turn = await turns()
        await hold
        lefts.push(turn.left.aborted)
        return new Uint8Array(0)
      }
      const gone = new AbortController()
      const first = failure(memo.get('a', gone.signal, make, 'first'))
      await vi.advanceTimersByTimeAsync(0)
      const second = memo.get('a', forever, make, 'second')
      gone.abort()
      await first
      release()
      await second
      expect(lefts).toEqual([true])
    })
  })
})
