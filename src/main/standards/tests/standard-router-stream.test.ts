import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { USE_LIMITS } from '../../../contracts/index.js'
import { topLevel } from '../../../standards/call-context.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson, streamModuleJson } from '../../../standards/tests/module-fixture.js'
import type { ProviderOutcomes } from '../../../integrations/strikes.js'
import { createCallTracker } from '../call-tracker.js'
import { createStandardRouter, type CodeProvider, type ProviderContext, type ProviderTable } from '../standard-router.js'

const SITE = 'https://bisq.eth'
const NET = 'BTC_NET_0_1'
const WATCH = 'watchBlocks'
const BROWSER = 'internal:browser'
const never = new AbortController().signal
type Json = Record<string, any>
type Step = IteratorResult<unknown, unknown>
type Stream = AsyncIterable<unknown, unknown, undefined>

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

/** A provider's stream that the test drives by hand: what it is handed, what it sends and when. */
function driven () {
  const pulls: Array<{ resolve: (step: Step) => void, reject: (error: unknown) => void }> = []
  const buffered: Array<{ step?: Step, error?: unknown }> = []
  const seen = { nexts: 0, returned: 0 }
  const deliver = (outcome: { step?: Step, error?: unknown }): void => {
    const pull = pulls.shift()
    if (pull === undefined) buffered.push(outcome)
    else if ('error' in outcome) pull.reject(outcome.error)
    else pull.resolve(outcome.step as Step)
  }
  const iterator: AsyncIterator<unknown, unknown, undefined> = {
    next () {
      seen.nexts += 1
      const ready = buffered.shift()
      if (ready !== undefined) return 'error' in ready ? Promise.reject(ready.error) : Promise.resolve(ready.step as Step)
      return new Promise<Step>((resolve, reject) => { pulls.push({ resolve, reject }) })
    },
    async return () {
      seen.returned += 1
      return { done: true as const, value: undefined }
    }
  }
  const iterable: Stream = { [Symbol.asyncIterator]: () => iterator }
  return {
    iterable,
    seen,
    item: (value: unknown): void => { deliver({ step: { done: false, value } }) },
    end: (value: unknown): void => { deliver({ step: { done: true, value } }) },
    fail: (error: unknown): void => { deliver({ error }) },
    deliverStep: (step: unknown): void => { deliver({ step: step as Step }) }
  }
}

type Provider = CodeProvider & { contexts: ProviderContext[] }

function provider (id: string, open: (ctx: ProviderContext) => unknown, extra: Partial<CodeProvider> = {}): Provider {
  const contexts: ProviderContext[] = []
  return {
    id,
    name: id,
    where: 'this computer',
    codes: [NET],
    ...extra,
    contexts,
    async call (_code, _fn, _args, ctx) {
      contexts.push(ctx)
      return open(ctx) as never
    }
  }
}

const table = (...ordered: CodeProvider[]): ProviderTable => ({ providersFor: (code) => code === NET ? ordered : [], coreFor: () => [] })

function build (providers: ProviderTable, over: { module?: Json, outcomes?: ProviderOutcomes } = {}) {
  const registry = createStandardRegistry([(over.module ?? streamModuleJson()) as StandardModule])
  const tracker = createCallTracker({ now: Date.now })
  const router = createStandardRouter({ registry: registry.asView(), providers, now: Date.now, tracker, ...(over.outcomes === undefined ? {} : { outcomes: () => over.outcomes }) })
  return { router, tracker }
}

const watch = (caller = SITE) => ({ ...topLevel(caller, Date.now(), 10_000), code: NET, fn: WATCH, args: [5] })
const flush = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }

/** Whether `promise` has settled yet, without waiting for it and without leaving a rejection unhandled. */
function watching (promise: Promise<unknown>): { readonly settled: boolean } {
  const state = { settled: false }
  promise.then(() => { state.settled = true }, () => { state.settled = true })
  return state
}

async function codeOf (promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

/** Opens a stream over one driven provider that has already sent `first`, and reads that item. */
async function opened (first: unknown = 6, over: Parameters<typeof build>[1] = {}) {
  const sent = driven()
  const only = provider('only', () => sent.iterable)
  const built = build(table(only), over)
  const pending = built.router.stream(watch(), never)
  await flush()
  sent.item(first)
  const stream = await pending
  expect(await stream.next()).toEqual({ done: false, value: first })
  return { ...built, stream, sent, only }
}

describe('a stream through the router', () => {
  it('gives the items in order, then the final value, then nothing', async () => {
    const only = provider('only', () => (async function * () { yield 6; yield 7; return { sent: 2 } })())
    const { router } = build(table(only))
    const stream = await router.stream(watch(), never)
    expect(await stream.next()).toEqual({ done: false, value: 6 })
    expect(await stream.next()).toEqual({ done: false, value: 7 })
    expect(await stream.next()).toEqual({ done: true, value: { sent: 2 } })
    expect(await stream.next()).toEqual({ done: true, value: undefined })
  })

  it('is a stream of an empty run when the provider ends with no item', async () => {
    const only = provider('only', () => (async function * () { return { sent: 0 } })())
    const { router } = build(table(only))
    const stream = await router.stream(watch(), never)
    expect(await stream.next()).toEqual({ done: true, value: { sent: 0 } })
  })

  it('answers once the first item is in, not before', async () => {
    const sent = driven()
    const { router } = build(table(provider('only', () => sent.iterable)))
    const pending = router.stream(watch(), never)
    const state = watching(pending)
    await flush()
    expect(state.settled).toBe(false)
    sent.item(6)
    await flush()
    expect(state.settled).toBe(true)
  })

  it('hands the provider the depth, the stream\'s own end and a signal, never the site, the party or the code', async () => {
    const sent = driven()
    const only = provider('only', () => sent.iterable)
    const { router } = build(table(only))
    const started = Date.now()
    const call = { ...watch(), onBehalfOf: 'the load of bisq.eth' }
    const pending = router.stream(call, never)
    await flush()
    sent.item(1)
    await pending
    const ctx = only.contexts[0] as ProviderContext
    expect(Object.keys(ctx).sort()).toEqual(['deadlineAt', 'depth', 'prove', 'signal'])
    expect(ctx).toMatchObject({ depth: 1, deadlineAt: started + USE_LIMITS.maxStreamMs })
    expect(JSON.stringify(ctx)).not.toContain('bisq.eth')
  })

  it('refuses a function that streams through `call`, and one that does not through `stream`', async () => {
    const { router } = build(table(provider('only', () => 7)))
    expect(await codeOf(router.call(watch(), never))).toBe('invalid')
    expect(await codeOf(router.stream({ ...watch(), fn: 'getBlockHeight', args: [] }, never))).toBe('invalid')
  })

  it('gives the answer invalid when a provider sends a stream for a function that does not stream', async () => {
    const { router } = build(table(provider('only', () => (async function * () { yield 7; return 7 })())))
    expect(await codeOf(router.call({ ...watch(), fn: 'getBlockHeight', args: [] }, never))).toBe('invalid')
  })

  it('refuses a browser-only group to a page, and gives it to the browser\'s own door', async () => {
    const module = streamModuleJson()
    module.groups.read.browserOnly = true
    const sent = driven()
    const { router } = build(table(provider('only', () => sent.iterable)), { module })
    expect(await codeOf(router.forBroker.stream(watch(), never))).toBe('denied')
    sent.item(1)
    await expect(router.streamInternal(BROWSER, NET, WATCH, [5], {})).resolves.toBeDefined()
    expect('streamInternal' in router.forBroker).toBe(false)
  })

  it('is listed on the status line from its start to its end, and for the whole walk across providers', async () => {
    const sent = driven()
    const down = provider('down', () => { throw fail('unavailable', 'down') })
    const next = provider('next', () => { return sent.iterable })
    const { router, tracker } = build(table(down, next))
    const pending = router.stream(watch(), never)
    await flush()
    expect(tracker.list()).toHaveLength(1)
    sent.item(1)
    const stream = await pending
    expect(tracker.list()).toHaveLength(1)
    sent.end({ sent: 1 })
    await stream.next()
    await stream.next()
    expect(tracker.list()).toHaveLength(0)
  })

  it('is not listed once a walk that found no provider has ended', async () => {
    const { router, tracker } = build(table(provider('down', () => { throw fail('unavailable', 'down') })))
    expect(await codeOf(router.stream(watch(), never))).toBe('unavailable')
    expect(tracker.list()).toHaveLength(0)
  })
})

describe('the providers\' order, until the first item', () => {
  it('goes to the next provider when the first is unavailable before any item, however it fails', async () => {
    const refuses = provider('refuses', () => { throw fail('unavailable', 'down') })
    const throwsAtStart = provider('throws', () => (async function * () { throw new TypeError('internal detail') })())
    const failsFirstRead = provider('fails', () => { const sent = driven(); sent.fail(fail('unavailable', 'gone')); return sent.iterable })
    const answers = provider('answers', () => (async function * () { yield 6; return { sent: 1 } })())
    const { router } = build(table(refuses, throwsAtStart, failsFirstRead, answers))
    const stream = await router.stream(watch(), never)
    expect(await stream.next()).toEqual({ done: false, value: 6 })
    expect([refuses, throwsAtStart, failsFirstRead].map((one) => one.contexts.length)).toEqual([1, 1, 1])
  })

  it('ends the call as it is, with no other provider asked, for a failure that is not unavailable', async () => {
    const limited = provider('limited', () => { throw fail('limit', 'busy') })
    const spare = provider('spare', () => (async function * () { yield 6; return { sent: 1 } })())
    const { router } = build(table(limited, spare))
    expect(await codeOf(router.stream(watch(), never))).toBe('limit')
    expect(spare.contexts).toHaveLength(0)
  })

  it('is unavailable when no provider is left, and when none answers the code', async () => {
    const { router } = build(table(provider('a', () => { throw fail('unavailable', 'a') }), provider('b', () => { throw fail('unavailable', 'b') })))
    expect(await codeOf(router.stream(watch(), never))).toBe('unavailable')
    expect(await codeOf(build(table()).router.stream(watch(), never))).toBe('unavailable')
  })

  it('gives a provider that sent one plain value for a stream the answer invalid, and asks no other', async () => {
    const plain = provider('plain', () => ({ sent: 0 }))
    const spare = provider('spare', () => (async function * () { return { sent: 0 } })())
    const { router } = build(table(plain, spare))
    expect(await codeOf(router.stream(watch(), never))).toBe('invalid')
    expect(spare.contexts).toHaveLength(0)
  })

  it('ends the call timeout when the first item does not come in time, asks no other provider, and cuts the first off', async () => {
    const sent = driven()
    const slow = provider('slow', () => sent.iterable)
    const spare = provider('spare', () => (async function * () { return { sent: 0 } })())
    const { router } = build(table(slow, spare))
    const outcome = codeOf(router.stream(watch(), never))
    await vi.advanceTimersByTimeAsync(30_000)
    expect(await outcome).toBe('timeout')
    expect(spare.contexts).toHaveLength(0)
    expect(slow.contexts[0]?.signal.aborted).toBe(true)
    expect(sent.seen.returned).toBe(1)
  })

  it('tells who answered and who missed, as a call does', async () => {
    const heard: string[] = []
    const outcomes: ProviderOutcomes = { asked: () => true, answered: (id) => { heard.push(`answered ${id}`) }, missed: (id) => { heard.push(`missed ${id}`) } }
    const sent = driven()
    const slow = provider('slow', () => sent.iterable)
    const { router } = build(table(slow), { outcomes })
    const outcome = codeOf(router.stream(watch(), never))
    await vi.advanceTimersByTimeAsync(30_000)
    await outcome
    const good = build(table(provider('good', () => (async function * () { yield 1; return { sent: 1 } })())), { outcomes })
    await good.router.stream(watch(), never)
    expect(heard).toEqual(['missed slow', 'answered good'])
  })
})

describe('once an item has gone out', () => {
  it('stays with that provider: a failure ends the stream, and no other provider takes over', async () => {
    const first = provider('first', () => (async function * () { yield 6; throw fail('unavailable', 'gone') })())
    const spare = provider('spare', () => (async function * () { yield 9; return { sent: 1 } })())
    const { router } = build(table(first, spare))
    const stream = await router.stream(watch(), never)
    expect(await stream.next()).toEqual({ done: false, value: 6 })
    expect(await codeOf(stream.next())).toBe('unavailable')
    expect(await stream.next()).toEqual({ done: true, value: undefined })
    expect(spare.contexts).toHaveLength(0)
  })

  it('words a provider\'s own failure as the router does, so nothing it threw reaches the page', async () => {
    const first = provider('first', () => (async function * () { yield 6; throw new TypeError('internal detail /home/x') })())
    const { router } = build(table(first))
    const stream = await router.stream(watch(), never)
    await stream.next()
    const error = await stream.next().catch((caught: Error) => caught)
    expect(error).toMatchObject({ code: 'unavailable' })
    expect(String((error as Error).message)).not.toContain('/home/x')
  })

  it('forwards the codes a call forwards: a limit, a timeout, a denial', async () => {
    for (const code of ['limit', 'timeout', 'denied'] as const) {
      const sent = driven()
      const { router } = build(table(provider('p', () => sent.iterable)))
      const pending = router.stream(watch(), never)
      await flush()
      sent.item(1)
      const stream = await pending
      await stream.next()
      sent.fail(fail(code, 'say'))
      expect(await codeOf(stream.next())).toBe(code)
    }
  })
})

describe('the time a stream may take', () => {
  it('runs no wait while nobody asks for the next item: the provider is read when the page reads', async () => {
    const { stream, sent, only } = await opened()
    await vi.advanceTimersByTimeAsync(600_000)
    sent.item(7)
    expect(await stream.next()).toEqual({ done: false, value: 7 })
    expect(only.contexts[0]?.signal.aborted).toBe(false)
  })

  it('ends with timeout when no item comes within the function\'s deadline, cuts the provider off, and then reads nothing', async () => {
    const { stream, sent, only } = await opened()
    const outcome = codeOf(stream.next())
    await vi.advanceTimersByTimeAsync(29_999)
    sent.item(7)
    expect(await outcome).toBe('resolved')
    const late = codeOf(stream.next())
    await vi.advanceTimersByTimeAsync(30_000)
    expect(await late).toBe('timeout')
    expect(only.contexts[0]?.signal.aborted).toBe(true)
    expect(sent.seen.returned).toBe(1)
    expect(await stream.next()).toEqual({ done: true, value: undefined })
  })

  it('waits for an item no longer than the browser\'s own bound, whatever the module says is shorter', async () => {
    const module = streamModuleJson()
    module.functions.watchBlocks.deadlineMs = 2_000
    const { stream } = await opened(6, { module })
    const outcome = codeOf(stream.next())
    await vi.advanceTimersByTimeAsync(2_000)
    expect(await outcome).toBe('timeout')
  })

  it('ends with timeout when the stream has run for its whole bound, though items keep coming and nobody is waiting', async () => {
    const { stream, sent, only } = await opened()
    await vi.advanceTimersByTimeAsync(USE_LIMITS.maxStreamMs)
    expect(only.contexts[0]?.signal.aborted).toBe(true)
    sent.item(7)
    expect(await codeOf(stream.next())).toBe('timeout')
    expect(sent.seen.returned).toBe(1)
  })

  it('is over when what is left of a parent call\'s time is, when it is a call made inside another', async () => {
    const outer = provider('outer', () => 7)
    const sent = driven()
    const inner = provider('inner', () => sent.iterable, { codes: ['NEST_NET_0_1'] })
    const nest = streamModuleJson()
    nest.code = 'NEST_NET_0_1'
    const registry = createStandardRegistry([moduleJson() as StandardModule, nest as StandardModule])
    const router = createStandardRouter({ registry: registry.asView(), providers: { providersFor: (code) => code === NET ? [outer] : code === 'NEST_NET_0_1' ? [inner] : [], coreFor: () => [] }, now: Date.now })
    await router.call({ ...topLevel(SITE, Date.now(), 10_000), code: NET, fn: 'getBlockHeight', args: [] }, never)
    const parent = outer.contexts[0] as ProviderContext
    const pending = router.streamInternal(BROWSER, 'NEST_NET_0_1', WATCH, [5], { parent })
    await flush()
    sent.item(1)
    const stream = await pending
    expect(inner.contexts[0]).toMatchObject({ depth: 2, deadlineAt: parent.deadlineAt - 250 })
    await stream.next()
    const late = codeOf(stream.next())
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await late).toBe('timeout')
  })
})

describe('the shape of what a stream carries', () => {
  const bytesModule = (): Json => {
    const module = streamModuleJson()
    module.functions.watchBlocks.result = { kind: 'stream', item: { kind: 'bytes', maxBytes: 200_000 }, final: { kind: 'bytes', maxBytes: 200_000 } }
    return module
  }

  it('ends the call invalid for a first item that breaks its shape, and asks no other provider', async () => {
    const wrong = provider('wrong', () => (async function * () { yield 'six'; return { sent: 1 } })())
    const spare = provider('spare', () => (async function * () { yield 6; return { sent: 1 } })())
    const { router } = build(table(wrong, spare))
    expect(await codeOf(router.stream(watch(), never))).toBe('invalid')
    expect(spare.contexts).toHaveLength(0)
  })

  it('ends a stream invalid at an item that breaks its shape, cuts the provider off and drops what it sends after', async () => {
    const { stream, sent, only } = await opened()
    sent.item('seven')
    expect(await codeOf(stream.next())).toBe('invalid')
    expect(only.contexts[0]?.signal.aborted).toBe(true)
    expect(sent.seen.returned).toBe(1)
    sent.item(8)
    await flush()
    expect(await stream.next()).toEqual({ done: true, value: undefined })
  })

  it('ends a stream invalid at a final value that breaks its shape', async () => {
    const { stream, sent } = await opened()
    sent.end({ sent: 'one' })
    expect(await codeOf(stream.next())).toBe('invalid')
  })

  it('ends a stream invalid when the iterator answers something that is no step, or a step that cannot be read', async () => {
    for (const step of [undefined, 7, { get done (): boolean { throw new Error('no') } }]) {
      const first = driven()
      const { router } = build(table(provider('p', () => first.iterable)))
      const pending = router.stream(watch(), never)
      await flush()
      first.item(1)
      const stream = await pending
      await stream.next()
      first.deliverStep(step)
      expect(await codeOf(stream.next())).toBe('invalid')
    }
  })

  it('ends a stream limit at an item past the bytes one item may carry', async () => {
    const module = bytesModule()
    const { stream, sent } = await opened(new Uint8Array(USE_LIMITS.streamItemBytes), { module })
    sent.item(new Uint8Array(USE_LIMITS.streamItemBytes + 1))
    expect(await codeOf(stream.next())).toBe('limit')
  })

  it('ends a stream limit at the item that takes it past the bytes a stream may carry in all', async () => {
    const module = bytesModule()
    const { stream, sent } = await opened(new Uint8Array(USE_LIMITS.streamItemBytes), { module })
    const fits = USE_LIMITS.streamTotalBytes / USE_LIMITS.streamItemBytes
    for (let count = 1; count < fits; count += 1) {
      sent.item(new Uint8Array(USE_LIMITS.streamItemBytes))
      expect(await stream.next()).toMatchObject({ done: false })
    }
    sent.item(new Uint8Array(1))
    expect(await codeOf(stream.next())).toBe('limit')
  })

  it('ends a first item past the bytes one item may carry as limit', async () => {
    const sent = driven()
    const { router } = build(table(provider('p', () => sent.iterable)), { module: bytesModule() })
    const outcome = codeOf(router.stream(watch(), never))
    await flush()
    sent.item(new Uint8Array(USE_LIMITS.streamItemBytes + 1))
    expect(await outcome).toBe('limit')
  })
})

describe('what a stream holds while it runs', () => {
  const many = (count: number) => {
    const all: Array<ReturnType<typeof driven>> = []
    const { router } = build(table(provider('p', () => { const made = driven(); all.push(made); return made.iterable })))
    const open = async (index: number) => {
      const pending = router.stream(watch(), never)
      await flush()
      all[index]?.item(index)
      return await pending
    }
    return { router, all, open, count }
  }

  it('is one call in flight for its code until it ends, then the place is free', async () => {
    const { router, all, open } = many(USE_LIMITS.inFlightPerCode)
    const held = []
    for (let index = 0; index < USE_LIMITS.inFlightPerCode; index += 1) held.push(await open(index))
    expect(await codeOf(router.stream(watch(), never))).toBe('limit')
    held[0]?.cancel()
    await flush()
    const again = router.stream(watch(), never)
    await flush()
    all[USE_LIMITS.inFlightPerCode]?.item(1)
    await expect(again).resolves.toBeDefined()
  })

  it('frees its place when it finishes, and when it fails', async () => {
    const { router, all, open } = many(2)
    const finishing = await open(0)
    const failing = await open(1)
    await finishing.next()
    all[0]?.end({ sent: 1 })
    await expect(finishing.next()).resolves.toEqual({ done: true, value: { sent: 1 } })
    await failing.next()
    all[1]?.fail(fail('unavailable', 'gone'))
    expect(await codeOf(failing.next())).toBe('unavailable')
    await expect(failing.next()).resolves.toEqual({ done: true, value: undefined })
    await flush()
    const held = []
    for (let index = 2; index < USE_LIMITS.inFlightPerCode + 2; index += 1) held.push(await open(index))
    expect(held).toHaveLength(USE_LIMITS.inFlightPerCode)
    expect(await codeOf(router.stream(watch(), never))).toBe('limit')
  })

  it('keeps its place after a cancel until the provider\'s own work has ended', async () => {
    const { router, all, open } = many(USE_LIMITS.inFlightPerCode)
    const held = []
    for (let index = 0; index < USE_LIMITS.inFlightPerCode; index += 1) held.push(await open(index))
    await held[0]?.next()
    const waiting = held[0]?.next()
    await flush()
    held[0]?.cancel()
    await waiting
    await flush()
    expect(await codeOf(router.stream(watch(), never))).toBe('limit')
    all[0]?.item(99)
    await flush()
    const again = router.stream(watch(), never)
    await flush()
    all[USE_LIMITS.inFlightPerCode]?.item(1)
    await expect(again).resolves.toBeDefined()
  })

  it('lets go of a provider that never ends one longest call after the stream\'s own end', async () => {
    const { router, open } = many(USE_LIMITS.inFlightPerCode)
    const held = []
    for (let index = 0; index < USE_LIMITS.inFlightPerCode; index += 1) held.push(await open(index))
    expect(await codeOf(router.stream(watch(), never))).toBe('limit')
    await vi.advanceTimersByTimeAsync(USE_LIMITS.maxStreamMs + USE_LIMITS.maxCallMs + 1_000)
    const again = router.stream(watch(), never)
    await flush()
    expect(await codeOf(Promise.race([again, Promise.resolve('waiting')]))).not.toBe('limit')
  })
})

describe('an asker that no longer wants a stream', () => {
  it('reaches the provider with a cancel: its signal fires and its iterator is returned, and the iteration ends with no error', async () => {
    const { stream, sent, only } = await opened()
    const pending = stream.next()
    await flush()
    stream.cancel()
    expect(await pending).toEqual({ done: true, value: undefined })
    expect(only.contexts[0]?.signal.aborted).toBe(true)
    expect(sent.seen.returned).toBe(1)
    expect(await stream.next()).toEqual({ done: true, value: undefined })
  })

  it('drops what a provider sends after the cancel, and reads it no more', async () => {
    const { stream, sent } = await opened()
    const pending = stream.next()
    await flush()
    stream.cancel()
    await pending
    const reads = sent.seen.nexts
    sent.item(8)
    sent.item(9)
    await flush()
    expect(await stream.next()).toEqual({ done: true, value: undefined })
    expect(sent.seen.nexts).toBe(reads)
  })

  it('does nothing to a stream that has ended', async () => {
    const { stream, sent, only } = await opened()
    sent.end({ sent: 1 })
    expect(await stream.next()).toEqual({ done: true, value: { sent: 1 } })
    stream.cancel()
    expect(only.contexts[0]?.signal.aborted).toBe(false)
    expect(sent.seen.returned).toBe(0)
  })

  it('cuts off a provider that is still starting when the stream is cancelled before its first item', async () => {
    const sent = driven()
    const { router } = build(table(provider('p', () => sent.iterable)))
    const controller = new AbortController()
    const outcome = codeOf(router.stream(watch(), controller.signal))
    await flush()
    controller.abort()
    expect(await outcome).toBe('closed')
    sent.item(1)
    await flush()
    expect(sent.seen.returned).toBe(1)
  })

  it('ends a stream closed when the asker has gone, and denied when it left because the grant was taken back', async () => {
    for (const [reason, code] of [[undefined, 'closed'], [fail('denied', 'taken back'), 'denied']] as const) {
      const { router } = build(table(provider('p', () => { const sent = driven(); sent.item(1); return sent.iterable })))
      const controller = new AbortController()
      const stream = await router.stream(watch(), controller.signal)
      await stream.next()
      const waiting = codeOf(stream.next())
      await flush()
      controller.abort(reason)
      expect(await waiting).toBe(code)
    }
  })

  it('refuses a stream whose asker has already gone', async () => {
    const { router } = build(table(provider('p', () => driven().iterable)))
    const gone = new AbortController()
    gone.abort()
    expect(await codeOf(router.stream(watch(), gone.signal))).toBe('closed')
  })
})
