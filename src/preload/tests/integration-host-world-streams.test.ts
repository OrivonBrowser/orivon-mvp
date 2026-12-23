import { describe, expect, it, vi } from 'vitest'
import { installSurfaceCodeStream } from '../surface/main-world-code-stream.js'
import { installSurfaceErrors } from '../surface/main-world-errors.js'
import { LIMITS } from '../../contracts/index.js'
import { installHostApi } from '../integration-host-world.js'
import type { HostBridge, HostDispatch, HostPull } from '../integration-host-surface.js'

// The streams in an integration's host document (integration-host-world.ts, in the main world): a function it provides that returns an async
// iterable, held until the browser pulls it or cancels it, and a handle's function that streams, which gives a CodeStream at once.

const CODE = 'BTC_NET_0_1'

interface Api {
  readonly provide: (code: unknown, implementation: unknown) => void
  readonly use: (codes: unknown, options?: unknown) => Promise<any>
}

type StreamSource = ReturnType<HostBridge['callStream']>

interface Provided { names: readonly string[], dispatch: HostDispatch, abort: (id: number) => void, pull: HostPull }

function stand (extra: Partial<HostBridge> = {}): { api: Api, provided: Provided[], streamed: unknown[][], bridge: HostBridge } {
  const provided: Provided[] = []
  const streamed: unknown[][] = []
  const bridge: HostBridge = {
    onForget: () => {},
    provide: (_code, names, dispatch, abort, pull) => { provided.push({ names, dispatch, abort, pull }) },
    use: async (codes) => await Promise.resolve(codes.map((code) => ({ code, functions: ['getBlockHeight', 'watchBlocks'], streams: ['watchBlocks'] }))),
    callCode: async () => await Promise.resolve(42),
    callStream: (code, fn, args, serving) => { streamed.push([code, fn, args, serving]); return { next: async () => await Promise.resolve({ done: true, value: undefined }), cancel: () => {} } },
    progress: () => {},
    condition: () => {},
    report: () => {},
    ...extra
  }
  const target: { orivonIntegration?: unknown } = {}
  for (const install of [installSurfaceErrors, installSurfaceCodeStream]) install(LIMITS, target)
  installHostApi(bridge, target)
  return { api: target.orivonIntegration as Api, provided, streamed, bridge }
}

/** A function the page provides that returns an async generator over `items`, ending with `final`, noting how the generator was left. */
function generated (items: readonly unknown[], final: unknown, log: string[]): (context: { signal: AbortSignal }) => AsyncGenerator<unknown, unknown, undefined> {
  return (context) => (async function * () {
    context.signal.addEventListener('abort', () => { log.push('signal') })
    try {
      for (const item of items) yield item
      return final
    } finally {
      log.push('left')
    }
  })()
}

const flush = async (): Promise<void> => { for (let turn = 0; turn < 5; turn++) await Promise.resolve() }

describe('a provided function that returns an async iterable', () => {
  it('answers the dispatch with a stream and no value, and reads nothing until the browser pulls', async () => {
    const { api, provided } = stand()
    let started = 0
    api.provide(CODE, { watchBlocks: () => (async function * () { started += 1; yield 6 })() })

    await expect(provided[0]!.dispatch(7, 'watchBlocks', 1, 5_000, [1])).resolves.toEqual({ ok: true, stream: true })
    await flush()

    expect(started).toBe(0)
  })

  it('gives each item and then the final value to the pulls, and lets the stream go when it is over', async () => {
    const log: string[] = []
    const { api, provided } = stand()
    api.provide(CODE, { watchBlocks: generated([6, 7], { sent: 2 }, log) })
    await provided[0]!.dispatch(7, 'watchBlocks', 1, 5_000, [])

    await expect(provided[0]!.pull(7)).resolves.toEqual({ ok: true, done: false, value: 6 })
    await expect(provided[0]!.pull(7)).resolves.toEqual({ ok: true, done: false, value: 7 })
    await expect(provided[0]!.pull(7)).resolves.toEqual({ ok: true, done: true, value: { sent: 2 } })
    await expect(provided[0]!.pull(7)).resolves.toEqual({ ok: false, code: 'closed' })
    expect(log).toEqual(['left'])
  })

  it('answers the code a throw inside the stream carried, read here, and lets the stream go', async () => {
    const { api, provided } = stand()
    api.provide(CODE, { watchBlocks: () => (async function * () { yield 1; throw Object.assign(new Error('gone'), { code: 'limit' }) })() })
    await provided[0]!.dispatch(7, 'watchBlocks', 1, 5_000, [])

    await expect(provided[0]!.pull(7)).resolves.toEqual({ ok: true, done: false, value: 1 })
    await expect(provided[0]!.pull(7)).resolves.toEqual({ ok: false, code: 'limit' })
    await expect(provided[0]!.pull(7)).resolves.toEqual({ ok: false, code: 'closed' })
  })

  it('fires the signal and gives the iterator back on abort, so a provider that cleans up in finally does', async () => {
    const log: string[] = []
    const { api, provided } = stand()
    api.provide(CODE, { watchBlocks: generated([6, 7], 'end', log) })
    await provided[0]!.dispatch(7, 'watchBlocks', 1, 5_000, [])
    await provided[0]!.pull(7)

    provided[0]!.abort(7)
    await flush()

    expect(log).toEqual(['signal', 'left'])
    await expect(provided[0]!.pull(7)).resolves.toEqual({ ok: false, code: 'closed' })
  })

  it('does not call an abort for another call\'s stream on this one', async () => {
    const log: string[] = []
    const { api, provided } = stand()
    api.provide(CODE, { watchBlocks: generated([6], 'end', log) })
    await provided[0]!.dispatch(7, 'watchBlocks', 1, 5_000, [])

    provided[0]!.abort(8)
    await flush()

    expect(log).toEqual([])
    await expect(provided[0]!.pull(7)).resolves.toEqual({ ok: true, done: false, value: 6 })
  })

  it('refuses a stream whose call was already cancelled while the function was still working', async () => {
    const log: string[] = []
    const { api, provided } = stand()
    let release: () => void = () => {}
    api.provide(CODE, {
      watchBlocks: async (context: { signal: AbortSignal }) => {
        await new Promise<void>((resolve) => { release = resolve })
        return generated([6], 'end', log)(context)
      }
    })

    const dispatched = provided[0]!.dispatch(7, 'watchBlocks', 1, 5_000, [])
    await flush()
    provided[0]!.abort(7)
    release()

    await expect(dispatched).resolves.toEqual({ ok: false, code: 'closed' })
    await flush()
    await expect(provided[0]!.pull(7)).resolves.toEqual({ ok: false, code: 'closed' })
  })

  it('still answers a plain value as a value, and a value that only looks like a stream is not one', async () => {
    const { api, provided } = stand()
    api.provide(CODE, { getBlockHeight: () => 812, watchBlocks: () => ({ [Symbol.asyncIterator]: 'not a function' }) })

    await expect(provided[0]!.dispatch(7, 'getBlockHeight', 1, 5_000, [])).resolves.toEqual({ ok: true, value: 812 })
    await expect(provided[0]!.dispatch(8, 'watchBlocks', 1, 5_000, [])).resolves.toMatchObject({ ok: true, value: expect.anything() })
  })
})

describe('a handle\'s function that streams its result, in the document', () => {
  it('gives its CodeStream at once and opens the stream inside the call it is made in', async () => {
    const { api, provided, streamed } = stand()
    api.provide(CODE, {
      getBlockHeight: async (context: { use: Api['use'] }) => {
        const handle = await context.use(CODE)
        const stream = handle.watchBlocks(3)
        expect(stream).not.toBeInstanceOf(Promise)
        stream.cancel()
        return 1
      },
      watchBlocks: () => (async function * () { yield 1 })()
    })

    await provided[0]!.dispatch(7, 'getBlockHeight', 1, 5_000, [])

    expect(streamed).toEqual([[CODE, 'watchBlocks', [3], 7]])
  })

  it('opens a stream of its own behalf, with no call to serve, from the surface\'s own use', async () => {
    const { api, streamed } = stand()

    const handle = await api.use(CODE)
    handle.watchBlocks(9).cancel()

    expect(streamed).toEqual([[CODE, 'watchBlocks', [9], undefined]])
    expect(typeof handle.getBlockHeight).toBe('function')
  })

  it('iterates the items the browser answers, in order, with the final value on result', async () => {
    const steps = [{ done: false, value: 6 }, { done: false, value: 7 }, { done: true, value: { sent: 2 } }]
    const { api } = stand({ callStream: () => ({ next: async () => await Promise.resolve(steps.shift() ?? { done: true, value: undefined }), cancel: () => {} }) })
    const handle = await api.use(CODE)
    const stream = handle.watchBlocks()

    const seen: unknown[] = []
    for await (const item of stream) seen.push(item)

    expect(seen).toEqual([6, 7])
    await expect(stream.result).resolves.toEqual({ sent: 2 })
  })

  it('cancels the browser\'s stream when the loop is left, and throws what the browser refused with as a real Error', async () => {
    const cancel = vi.fn()
    const { api } = stand({ callStream: () => ({ next: async () => await Promise.resolve({ done: false, value: 1 }), cancel }) })
    const handle = await api.use(CODE)

    for await (const item of handle.watchBlocks()) { void item; break }
    expect(cancel).toHaveBeenCalledTimes(1)

    const failing = stand({ callStream: () => ({ next: async () => await Promise.reject({ name: 'OrivonError', message: 'no', code: 'denied' }), cancel: () => {} }) })
    const stream = (await failing.api.use(CODE)).watchBlocks()
    const failure = await (async () => { for await (const item of stream) void item })().catch((error: unknown) => error)
    expect(failure instanceof Error).toBe(true)
    expect(failure).toMatchObject({ name: 'OrivonError', code: 'denied' })
  })

  it('reads a stream that could not be started as a stream that fails', async () => {
    const { api } = stand({ callStream: () => { throw { name: 'OrivonError', message: 'queue full', code: 'limit' } } })
    const stream = (await api.use(CODE)).watchBlocks()

    await expect((async () => { for await (const item of stream) void item })()).rejects.toMatchObject({ code: 'limit' })
  })

  it('refuses a stream function when the document has no builder for it', async () => {
    const target: { orivonIntegration?: unknown } = {}
    installHostApi({
      provide: () => {}, onForget: () => {}, use: async () => await Promise.resolve([{ code: CODE, functions: ['watchBlocks'], streams: ['watchBlocks'] }]), callCode: async () => await Promise.resolve(1),
      callStream: () => ({ next: async () => await Promise.resolve({ done: true, value: undefined }), cancel: () => {} }),
      progress: () => {}, condition: () => {}, report: () => {}
    }, target)
    const handle = await (target.orivonIntegration as Api).use(CODE)

    expect(() => handle.watchBlocks()).toThrow(expect.objectContaining({ code: 'denied' }))
  })
})
