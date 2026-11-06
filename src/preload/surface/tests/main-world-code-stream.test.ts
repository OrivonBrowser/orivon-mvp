import vm from 'node:vm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installCodeStreamBuilder } from '../main-world-code-stream.js'
import type { StreamSource } from '../main-world-code-stream.js'
import { LIMITS, fakeBridge, fakeSocketBridgeResult, installWithStreams } from './main-world-socket.test-helpers.js'

// The CodeStream a handle gives for a function that streams its result (main-world-code-stream.ts, built over the closures main-world-socket.ts
// bridges): what `for await`, `result` and `cancel` do, and that the page's own frame is the only one that can start one.

type Step = { done: boolean, value: unknown }
type CodeStream = AsyncIterable<unknown> & { result: Promise<unknown>, cancel: () => void }
type Handle = { code: string, watch: (...args: unknown[]) => CodeStream, balance: (...args: unknown[]) => Promise<unknown> }

const frameNamed = (filename: string): <T>(fn: () => T) => T => new vm.Script('(fn) => fn()', { filename }).runInThisContext() as <T>(fn: () => T) => T
const asPageFrame = frameNamed('https://orivon-test.example/app.js')
const asExtensionFrame = frameNamed('chrome-extension://abcdefghijklmnopabcdefghijklmnop/content.js')

/** A source the test feeds: each `next` waits for the step (or failure) the test pushes. */
function scripted (): { source: StreamSource, push: (step: Step) => void, fail: (error: unknown) => void, reads: () => number, cancels: () => number } {
  const waiting: Array<{ resolve: (step: Step) => void, reject: (error: unknown) => void }> = []
  const queued: Array<{ step?: Step, error?: unknown }> = []
  let reads = 0
  let cancels = 0
  const settle = (outcome: { step?: Step, error?: unknown }): void => {
    const reader = waiting.shift()
    if (reader === undefined) queued.push(outcome)
    else if (outcome.step !== undefined) reader.resolve(outcome.step)
    else reader.reject(outcome.error)
  }
  return {
    source: {
      next: async () => await new Promise<Step>((resolve, reject) => {
        reads += 1
        const early = queued.shift()
        if (early === undefined) waiting.push({ resolve, reject })
        else if (early.step !== undefined) resolve(early.step)
        else reject(early.error)
      }),
      cancel: () => { cancels += 1 }
    },
    push: (step) => { settle({ step }) },
    fail: (error) => { settle({ error }) },
    reads: () => reads,
    cancels: () => cancels
  }
}

/** The handle `orivon.use` gives for BTC_NET_0_1 over a bridge whose `useStream` hands out `source()`, and what it was started with. */
async function handleOf (source: () => StreamSource): Promise<{ handle: Handle, started: Array<[string, string, unknown[]]> }> {
  const started: Array<[string, string, unknown[]]> = []
  const target: Record<string, unknown> = {}
  installWithStreams({
    ...fakeBridge(fakeSocketBridgeResult()),
    useRequest: async (codes) => codes.map((code) => ({ code, functions: ['watch', 'balance'], streams: ['watch'] })),
    useCall: async () => 7,
    useStream: (code, fn, args) => { started.push([code, fn, [...args]]); return source() }
  }, LIMITS, target)
  const use = (target.orivon as { use: (code: string) => Promise<Handle> }).use
  return { handle: await asPageFrame(async () => await use('BTC_NET_0_1')), started }
}

const unhandled: unknown[] = []
const onUnhandled = (reason: unknown): void => { unhandled.push(reason) }
beforeEach(() => { unhandled.length = 0; process.on('unhandledRejection', onUnhandled) })
afterEach(() => { process.off('unhandledRejection', onUnhandled) })

/** Lets every pending microtask and the next macrotask run, which is when an unhandled rejection is reported. */
const turns = async (): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, 5) }) }

describe('a handle\'s function that streams its result', () => {
  it('gives its CodeStream at once, not a promise of one, and starts the stream with the arguments', async () => {
    const feed = scripted()
    const { handle, started } = await handleOf(() => feed.source)

    const stream = asPageFrame(() => handle.watch(5))

    expect(stream).not.toBeInstanceOf(Promise)
    expect(started).toEqual([['BTC_NET_0_1', 'watch', [5]]])
    expect(typeof stream.cancel).toBe('function')
    expect(typeof stream.result.then).toBe('function')
    expect(typeof stream[Symbol.asyncIterator]).toBe('function')
    expect(Object.isFrozen(stream)).toBe(true)
    expect(Object.getPrototypeOf(stream)).toBeNull()
    stream.cancel()
  })

  it('leaves a function that does not stream as a call that answers', async () => {
    const feed = scripted()
    const { handle, started } = await handleOf(() => feed.source)

    await expect(asPageFrame(async () => await handle.balance())).resolves.toBe(7)
    expect(started).toEqual([])
  })

  it('yields the items in order, then settles result with the final value', async () => {
    const feed = scripted()
    const { handle } = await handleOf(() => feed.source)
    const stream = asPageFrame(() => handle.watch())
    feed.push({ done: false, value: 6 })
    feed.push({ done: false, value: 7 })
    feed.push({ done: true, value: { sent: 2 } })

    const seen: unknown[] = []
    for await (const item of stream) seen.push(item)

    expect(seen).toEqual([6, 7])
    await expect(stream.result).resolves.toEqual({ sent: 2 })
    expect(feed.cancels()).toBe(0)
  })

  it('reads only when the loop asks: nothing is requested ahead of the loop', async () => {
    const feed = scripted()
    const { handle } = await handleOf(() => feed.source)
    const stream = asPageFrame(() => handle.watch())
    await turns()
    expect(feed.reads()).toBe(0)

    const iterator = stream[Symbol.asyncIterator]()
    const first = iterator.next()
    await turns()
    expect(feed.reads()).toBe(1)
    feed.push({ done: false, value: 1 })
    await expect(first).resolves.toEqual({ done: false, value: 1 })
    expect(feed.reads()).toBe(1)
    stream.cancel()
  })

  it('takes concurrent reads one at a time, in order', async () => {
    const feed = scripted()
    const { handle } = await handleOf(() => feed.source)
    const iterator = asPageFrame(() => handle.watch())[Symbol.asyncIterator]()

    const reads = [iterator.next(), iterator.next(), iterator.next()]
    await turns()
    expect(feed.reads()).toBe(1)
    feed.push({ done: false, value: 'a' })
    feed.push({ done: false, value: 'b' })
    feed.push({ done: true, value: 'end' })

    await expect(Promise.all(reads)).resolves.toEqual([{ done: false, value: 'a' }, { done: false, value: 'b' }, { done: true, value: undefined }])
  })

  it('cancels when the loop is left early, and result rejects closed', async () => {
    const feed = scripted()
    const { handle } = await handleOf(() => feed.source)
    const stream = asPageFrame(() => handle.watch())
    feed.push({ done: false, value: 1 })
    feed.push({ done: false, value: 2 })

    for await (const item of stream) {
      expect(item).toBe(1)
      break
    }

    expect(feed.cancels()).toBe(1)
    await expect(stream.result).rejects.toMatchObject({ code: 'closed' })
    await turns()
    expect(unhandled).toEqual([])
  })

  it('cancel() ends iteration with no error, rejects result closed, and reaches the source once', async () => {
    const feed = scripted()
    const { handle } = await handleOf(() => feed.source)
    const stream = asPageFrame(() => handle.watch())
    const seen: unknown[] = []
    const looping = (async () => { for await (const item of stream) seen.push(item) })()
    await turns()

    stream.cancel()
    stream.cancel()
    feed.fail({ name: 'OrivonError', code: 'closed', message: 'ended' })

    await expect(looping).resolves.toBeUndefined()
    expect(seen).toEqual([])
    expect(feed.cancels()).toBe(1)
    await expect(stream.result).rejects.toMatchObject({ name: 'OrivonError', code: 'closed' })
    await turns()
    expect(unhandled).toEqual([])
  })

  it('throws the failure that ended the stream as a real OrivonError, from the loop and from result', async () => {
    const feed = scripted()
    const { handle } = await handleOf(() => feed.source)
    const stream = asPageFrame(() => handle.watch())
    feed.push({ done: false, value: 1 })
    feed.fail({ name: 'OrivonError', code: 'timeout', message: 'no item in time' })

    const seen: unknown[] = []
    const failure = await (async () => { for await (const item of stream) seen.push(item) })().catch((error: unknown) => error)

    expect(seen).toEqual([1])
    expect(failure).toBeInstanceOf(Error)
    expect(failure).toMatchObject({ name: 'OrivonError', code: 'timeout', message: 'no item in time' })
    await expect(stream.result).rejects.toBe(failure)
    const again = stream[Symbol.asyncIterator]().next()
    await expect(again).resolves.toEqual({ done: true, value: undefined })
  })

  it('raises no unhandled rejection for a result nobody reads', async () => {
    const feed = scripted()
    const { handle } = await handleOf(() => feed.source)
    const stream = asPageFrame(() => handle.watch())
    feed.fail({ name: 'OrivonError', code: 'unavailable', message: 'gone' })

    await (async () => { for await (const item of stream) void item })().catch(() => {})
    await turns()

    expect(unhandled).toEqual([])
  })

  it('reads a start that could not be made as a stream that fails', async () => {
    const { handle } = await handleOf(() => { throw Object.assign(new Error('declined'), { name: 'OrivonError', code: 'denied' }) })
    const stream = asPageFrame(() => handle.watch())

    await expect((async () => { for await (const item of stream) void item })()).rejects.toMatchObject({ code: 'denied' })
    await expect(stream.result).rejects.toMatchObject({ code: 'denied' })
  })

  it('refuses a caller that is not the page\'s own script, at the call, and starts nothing', async () => {
    const feed = scripted()
    const { handle, started } = await handleOf(() => feed.source)

    expect(() => asExtensionFrame(() => handle.watch())).toThrow(expect.objectContaining({ code: 'denied' }))
    expect(started).toEqual([])
  })

  it('answers a stream\'s step that is not an object as a failure of the browser, not as an item', async () => {
    const feed = scripted()
    const { handle } = await handleOf(() => feed.source)
    const stream = asPageFrame(() => handle.watch())
    feed.push(null as never)

    await expect((async () => { for await (const item of stream) void item })()).rejects.toMatchObject({ code: 'unavailable' })
  })
})

describe('the builder installCodeStreamBuilder leaves for a surface', () => {
  it('leaves one function under a symbol key of the target and refuses a slot already taken', () => {
    const target: Record<symbol, unknown> = {}
    installCodeStreamBuilder(target)
    expect(typeof target[Symbol.for('orivon.code-stream')]).toBe('function')
    expect(Object.keys(target)).toEqual([])
    expect(() => { installCodeStreamBuilder(Object.freeze({})) }).toThrow()
  })

  it('works from its source text alone, as the main world gets it', async () => {
    const serialised = new Function(`return (${installCodeStreamBuilder.toString()})`)() as typeof installCodeStreamBuilder
    const target: Record<symbol, unknown> = {}
    serialised(target)
    const make = target[Symbol.for('orivon.code-stream')] as (source: StreamSource, revive: (error: unknown) => Error) => CodeStream
    const feed = scripted()
    feed.push({ done: false, value: 'x' })
    feed.push({ done: true, value: 'y' })

    const stream = make(feed.source, (error) => error as Error)
    const seen: unknown[] = []
    for await (const item of stream) seen.push(item)

    expect(seen).toEqual(['x'])
    await expect(stream.result).resolves.toBe('y')
  })

  it('hands a page nothing it can use to reach the source: no prototype to walk, nothing to extend', () => {
    const target: Record<symbol, unknown> = {}
    installCodeStreamBuilder(target)
    const make = target[Symbol.for('orivon.code-stream')] as (source: StreamSource, revive: (error: unknown) => Error) => CodeStream
    const stream = make(scripted().source, (error) => error as Error)

    expect(Object.getPrototypeOf(stream)).toBeNull()
    expect(() => { (stream as unknown as Record<string, unknown>).extra = 1 }).toThrow(TypeError)
    expect(() => { (stream as unknown as { cancel: unknown }).cancel = () => {} }).toThrow(TypeError)
    expect(Object.getOwnPropertyNames(stream).sort()).toEqual(['cancel', 'result'])
    stream.cancel()
  })
})
