import { describe, expect, it } from 'vitest'
import { ByteBudget } from '../budget.js'
import { LIMITS } from '../limits.js'
import { Memo } from '../memo.js'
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

describe('work shared by the callers that wait for it', () => {
  /** Work that ends when told to, and says whether it was. */
  function hanging () {
    const state = { started: 0, stopped: 0 }
    const make = (work: AbortSignal): Promise<Uint8Array> => new Promise((_resolve, reject) => {
      state.started++
      work.addEventListener('abort', () => { state.stopped++; reject(new Error('stopped')) })
    })
    return { state, make }
  }

  it('starts nothing for a caller that has already given up', async () => {
    const memo = bytesMemo()
    const gone = new AbortController()
    gone.abort()
    const { state, make } = hanging()
    expect((await failure(memo.get('a', gone.signal, make))).code).toBe('aborted')
    expect(state.started).toBe(0)
  })

  it('goes on while one caller still waits, and stops when the last has given up', async () => {
    const memo = bytesMemo()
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
    expect(state.stopped).toBe(1)
  })

  it('asks again for what its last caller gave up on', async () => {
    const memo = bytesMemo()
    const { state, make } = hanging()
    const gone = new AbortController()
    const first = failure(memo.get('a', gone.signal, make))
    gone.abort()
    await first
    void memo.get('a', forever, make).catch(() => undefined)
    expect(state.started).toBe(2)
  })

  it('stops the work still under way when the memo is cleared', async () => {
    const memo = bytesMemo()
    const { state, make } = hanging()
    const waiting = memo.get('a', forever, make).catch(() => 'stopped')
    memo.clear()
    expect(await waiting).toBe('stopped')
    expect(state.stopped).toBe(1)
  })
})
