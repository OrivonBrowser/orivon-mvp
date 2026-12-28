import { describe, expect, it } from 'vitest'
import { USE_LIMITS } from '../../contracts/index.js'
import { runConformance, type ConformanceInvoke } from '../conformance.js'
import type { StandardModule } from '../module-format.js'
import { streamModuleJson } from './module-fixture.js'

class Coded extends Error {
  constructor (readonly code: string) { super(code) }
}

function moduleWith (vectors: unknown[]): StandardModule {
  const module = streamModuleJson()
  module.behaviour.vectors = vectors
  return module as StandardModule
}

const watch = (expectation: unknown, args: unknown[] = [5]): unknown => ({ fn: 'watchBlocks', args, expect: expectation })

/** A stream of the heights after `from`, two of them, that ends having sent two. */
const good: ConformanceInvoke = async (fn, args) => {
  if (fn !== 'watchBlocks') throw new Coded('unavailable')
  const from = args[0] as number
  return (async function * () {
    yield from + 1
    yield from + 2
    return { sent: 2 }
  })()
}

describe('runConformance for a function that streams', () => {
  it('passes a vector that states the items and the final value, in order', async () => {
    const report = await runConformance(moduleWith([watch({ kind: 'stream', items: [6, 7], final: { sent: 2 } })]), good)
    expect(report).toEqual({ passed: 1, answered: 1, ran: 1, skipped: 0, failed: [] })
  })

  it('fails on another item, another order, a missing or extra item, and another final value', async () => {
    const module = moduleWith([
      watch({ kind: 'stream', items: [6, 8], final: { sent: 2 } }),
      watch({ kind: 'stream', items: [7, 6], final: { sent: 2 } }),
      watch({ kind: 'stream', items: [6], final: { sent: 2 } }),
      watch({ kind: 'stream', items: [6, 7, 8], final: { sent: 2 } }),
      watch({ kind: 'stream', items: [6, 7], final: { sent: 3 } })
    ])
    const report = await runConformance(module, good)
    expect(report.passed).toBe(0)
    expect(report.failed).toHaveLength(5)
    expect(report.failed[0]?.reason).toContain('expected')
  })

  it('passes a shape vector on a stream whose items and final value have the declared shapes', async () => {
    const report = await runConformance(moduleWith([watch({ kind: 'shape' })]), good)
    expect(report).toMatchObject({ passed: 1, answered: 1, failed: [] })
  })

  it('fails an item that breaks the declared shape, even when the vector only asks for the shape', async () => {
    const bad: ConformanceInvoke = async () => (async function * () { yield 'six'; return { sent: 1 } })()
    const report = await runConformance(moduleWith([watch({ kind: 'shape' })]), bad)
    expect(report.failed).toEqual([{ fn: 'watchBlocks', reason: expect.stringContaining('item') }])
  })

  it('fails a final value that breaks the declared shape', async () => {
    const bad: ConformanceInvoke = async () => (async function * () { yield 6; return { sent: 'one' } })()
    const report = await runConformance(moduleWith([watch({ kind: 'shape' })]), bad)
    expect(report.failed).toEqual([{ fn: 'watchBlocks', reason: expect.stringContaining('final') }])
  })

  it('fails a stream past the bytes one item or all of it may carry', async () => {
    const module = streamModuleJson()
    module.functions.watchBlocks.result.item = { kind: 'bytes', maxBytes: 200_000 }
    module.behaviour.vectors = [watch({ kind: 'shape' })]
    const big: ConformanceInvoke = async () => (async function * () { yield new Uint8Array(USE_LIMITS.streamItemBytes + 1); return { sent: 1 } })()
    expect((await runConformance(module as StandardModule, big)).failed).toEqual([{ fn: 'watchBlocks', reason: expect.stringContaining('item') }])
    const long: ConformanceInvoke = async () => (async function * () {
      for (let sent = 0; sent <= USE_LIMITS.streamTotalBytes / USE_LIMITS.streamItemBytes; sent += 1) yield new Uint8Array(USE_LIMITS.streamItemBytes)
      return { sent: 1 }
    })()
    expect((await runConformance(module as StandardModule, long)).failed).toEqual([{ fn: 'watchBlocks', reason: expect.stringContaining('in all') }])
  })

  it('fails a stream function that answers one plain value, since the function streams', async () => {
    const plain: ConformanceInvoke = async () => ({ sent: 0 })
    const report = await runConformance(moduleWith([watch({ kind: 'shape' })]), plain)
    expect(report.failed).toEqual([{ fn: 'watchBlocks', reason: expect.stringContaining('stream') }])
  })

  it('passes an error vector when the stream ends with that code, whether it fails before an item or after', async () => {
    const before: ConformanceInvoke = async () => (async function * () { throw new Coded('unavailable') })()
    const after: ConformanceInvoke = async () => (async function * () { yield 6; throw new Coded('unavailable') })()
    const refused: ConformanceInvoke = async () => { throw new Coded('unavailable') }
    for (const invoke of [before, after, refused]) {
      const report = await runConformance(moduleWith([watch({ kind: 'error', code: 'unavailable' })]), invoke)
      expect(report).toEqual({ passed: 1, answered: 0, ran: 1, skipped: 0, failed: [] })
    }
  })

  it('fails an error vector for another code, and one the stream satisfies by finishing', async () => {
    const other: ConformanceInvoke = async () => (async function * () { throw new Coded('limit') })()
    expect((await runConformance(moduleWith([watch({ kind: 'error', code: 'unavailable' })]), other)).failed).toEqual([{ fn: 'watchBlocks', reason: 'rejected with limit, expected unavailable' }])
    expect((await runConformance(moduleWith([watch({ kind: 'error', code: 'unavailable' })]), good)).failed).toEqual([{ fn: 'watchBlocks', reason: 'answered, expected unavailable' }])
  })

  it('fails a vector that expects an answer when the stream ends with an error', async () => {
    const broken: ConformanceInvoke = async () => (async function * () { yield 6; throw new Coded('timeout') })()
    const report = await runConformance(moduleWith([watch({ kind: 'shape' })]), broken)
    expect(report.failed).toEqual([{ fn: 'watchBlocks', reason: 'rejected with timeout, expected an answer' }])
  })

  it('never hands the implementation arguments the core would refuse', async () => {
    let called = false
    const invoke: ConformanceInvoke = async () => { called = true; return good('watchBlocks', [1]) }
    const report = await runConformance(moduleWith([watch({ kind: 'error', code: 'invalid' }, ['x'])]), invoke)
    expect(called).toBe(false)
    expect(report.passed).toBe(1)
  })

  it('compares bytes in items and in the final value as hexadecimal', async () => {
    const module = streamModuleJson()
    module.functions.watchBlocks.result = { kind: 'stream', item: { kind: 'bytes', maxBytes: 8 }, final: { kind: 'bytes', maxBytes: 8 } }
    module.behaviour.vectors = [watch({ kind: 'stream', items: ['0a0b', 'ff'], final: '00' })]
    const bytes: ConformanceInvoke = async () => (async function * () { yield Uint8Array.from([10, 11]); yield Uint8Array.from([255]); return Uint8Array.from([0]) })()
    expect(await runConformance(module as StandardModule, bytes)).toMatchObject({ passed: 1, failed: [] })
  })

  it('holds each wait for an item, and the first, to the function\'s deadline, and ends the iterator it gave up on', async () => {
    const waits: number[] = []
    const fires: Array<() => void> = []
    const timer = (callback: () => void, ms: number): (() => void) => { waits.push(ms); fires.push(callback); return () => {} }
    let returned = 0
    const stalled: ConformanceInvoke = async () => ({
      [Symbol.asyncIterator] () {
        return {
          next: () => new Promise<IteratorResult<unknown, unknown>>(() => {}),
          return: async () => { returned += 1; return { done: true as const, value: undefined } }
        }
      }
    })
    const pending = runConformance(moduleWith([watch({ kind: 'error', code: 'timeout' })]), stalled, { timer })
    await new Promise((resolve) => setImmediate(resolve))
    fires.at(-1)?.()
    expect(await pending).toMatchObject({ passed: 1, failed: [] })
    expect(waits).toContain(30000)
    expect(returned).toBe(1)
  })

  it('cancels the timers when the stream finishes', async () => {
    let started = 0
    let cancelled = 0
    const timer = (): (() => void) => { started += 1; return () => { cancelled += 1 } }
    await runConformance(moduleWith([watch({ kind: 'shape' })]), good, { timer })
    expect(started).toBeGreaterThan(0)
    expect(cancelled).toBe(started)
  })

  it('still runs the vectors of a function that does not stream as it did', async () => {
    const module = streamModuleJson()
    module.behaviour.vectors = [{ fn: 'getBlockHeight', args: [], expect: { kind: 'equals', value: 7 } }]
    expect(await runConformance(module as StandardModule, async () => 7)).toMatchObject({ passed: 1, failed: [] })
  })
})
