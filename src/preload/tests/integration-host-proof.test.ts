import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_FAILURE_DETAIL } from '../../integrations/host-protocol.js'
import { installHostApi } from '../integration-host-world.js'
import { createHostRuntime } from '../integration-host-surface.js'
import type { ChannelEnd, HostBridge, HostDispatch, HostRuntime } from '../integration-host-surface.js'

const CODE = 'ETH_NET_0_1_READONLY'

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }) })
afterEach(() => { vi.useRealTimers() })

const settle = async (ms = 0): Promise<void> => { await vi.advanceTimersByTimeAsync(ms) }

/** The installer as the main world gets it: its source text, evaluated afresh with nothing of this module around it. */
const serialised = new Function(`return (${installHostApi.toString()})`)() as typeof installHostApi

interface Api {
  readonly provide: (code: unknown, implementation: unknown) => void
  readonly use: (codes: unknown, options?: unknown) => Promise<any>
  readonly unavailable: (words: unknown) => Error & { code: string }
  readonly refusal: (reason: unknown, words?: unknown) => Error & { code: string }
  readonly limit: (reason: unknown, words?: unknown) => Error & { code: string }
}

type Fn = (context: { prove: (block?: unknown) => void }, ...args: unknown[]) => unknown

/** A document that provides `chainId` with `fn`, and the dispatcher the bridge was handed. */
function standing (fn: Fn, bridge: Partial<HostBridge> = {}): { api: Api, dispatch: HostDispatch, called: unknown[][] } {
  const called: unknown[][] = []
  let dispatch: HostDispatch | undefined
  const full: HostBridge = {
    onForget: () => {},
    provide: (_code, _names, handed) => { dispatch = handed },
    use: async (codes) => await Promise.resolve(codes.map((code) => ({ code, functions: ['chainId'], streams: ['watch'] }))),
    callCode: async (...args) => { called.push([...args]); return await Promise.resolve(args[4] === undefined ? 42 : { value: 42, proven: true, block: 9 }) },
    callStream: () => ({ next: async () => await Promise.resolve({ done: true, value: undefined }), cancel: () => {} }),
    progress: () => {},
    condition: () => {},
    report: () => {},
    ...bridge
  }
  const target: { orivonIntegration?: unknown } = {}
  serialised(full, target)
  const api = target.orivonIntegration as Api
  api.provide(CODE, { chainId: fn })
  return { api, dispatch: dispatch as HostDispatch, called }
}

const run = async (dispatch: HostDispatch, id = 1): Promise<any> => await dispatch(id, 'chainId', 1, Date.now() + 60_000, [])

describe('a function saying its answer is proven, in the main world', () => {
  it('is dispatched with the value and the mark beside it, and the block when it named one', async () => {
    const { dispatch } = standing((context) => { context.prove(19_000_000); return 1 })
    expect(await run(dispatch)).toEqual({ ok: true, value: 1, proven: true, block: 19_000_000 })
    const none = standing((context) => { context.prove(); return 1 })
    expect(await run(none.dispatch)).toEqual({ ok: true, value: 1, proven: true })
  })

  it('says nothing for a function that did not, and starts each call unproven', async () => {
    let first = true
    const { dispatch } = standing((context) => { if (first) context.prove(5); first = false; return 1 })
    expect(await run(dispatch, 1)).toMatchObject({ proven: true })
    expect(await run(dispatch, 2)).toEqual({ ok: true, value: 1 })
  })

  it('drops a block that is no whole number from 0 to 9007199254740991, leaving the answer unproven, and replaces the block on a later call', async () => {
    for (const block of [1.5, -1, Number.NaN, Infinity, '7', 2 ** 53, {}, null]) {
      const { dispatch } = standing((context) => { context.prove(block); return 1 })
      expect(await run(dispatch), String(block)).toEqual({ ok: true, value: 1 })
    }
    const { dispatch } = standing((context) => { context.prove(1); context.prove(2); context.prove(Number.NaN); return 1 })
    expect(await run(dispatch)).toEqual({ ok: true, value: 1, proven: true, block: 2 })
  })

  it('says nothing after the call ended, and nothing for a function that streams its result', async () => {
    let late: ((block?: unknown) => void) | undefined
    const { dispatch } = standing((context) => { late = context.prove; return 1 })
    expect(await run(dispatch)).toEqual({ ok: true, value: 1 })
    expect(() => late?.(3)).not.toThrow()
    const streaming = standing((context) => { context.prove(3); return (async function * () { yield 1 })() })
    expect(await run(streaming.dispatch)).toEqual({ ok: true, stream: true })
  })

  it('never throws, whatever it is handed', async () => {
    const { dispatch } = standing((context) => {
      expect(() => { context.prove(...([{ get valueOf () { throw new Error('a getter') } }] as [unknown])) }).not.toThrow()
      return 1
    })
    expect(await run(dispatch)).toMatchObject({ ok: true })
  })
})

describe('a function failing in the browser\'s words, in the main world', () => {
  it('throws the error `unavailable` made, and the words travel with the failure', async () => {
    const { api, dispatch } = standing(() => { throw api.unavailable('a sentence') })
    const error = api.unavailable('words')
    expect(error).toMatchObject({ code: 'unavailable', name: 'OrivonError' })
    expect(await run(dispatch)).toEqual({ ok: false, code: 'unavailable', message: 'a sentence', words: 'a sentence' })
  })

  it('carries nothing for text that is no string, and nothing for an error the function made itself with the words on it', async () => {
    const { api, dispatch } = standing(() => { throw api.unavailable({ toString: () => 'x' }) })
    expect(await run(dispatch)).toEqual({ ok: false, code: 'unavailable', message: 'the integration could not answer' })
    const forged = standing(() => { throw Object.assign(new Error('mine'), { code: 'unavailable', words: 'a sentence' }) })
    expect(await run(forged.dispatch)).toEqual({ ok: false, code: 'unavailable', message: 'mine' })
  })

  it('carries the words of an error only for `unavailable`', async () => {
    const { api, dispatch } = standing(() => { const error = api.unavailable('a sentence'); error.code = 'limit'; throw error })
    expect(await run(dispatch)).toEqual({ ok: false, code: 'limit', message: 'a sentence' })
  })

  it('carries the words the error `refusal` and the error `limit` were given beside the reason, which stays the log\'s', async () => {
    const refused = standing(() => { throw refusedApi.refusal('log: the explorer said no', 'the explorer said no') })
    const refusedApi = refused.api
    expect(await run(refused.dispatch)).toEqual({ ok: false, code: 'invalid', refused: true, message: 'log: the explorer said no', words: 'the explorer said no' })
    const limited = standing(() => { throw limitedApi.limit('log: space', 'this site keeps as much as it may') })
    const limitedApi = limited.api
    expect(await run(limited.dispatch)).toEqual({ ok: false, code: 'limit', limited: true, message: 'log: space', words: 'this site keeps as much as it may' })
  })

  it('carries no words for a refusal or a limit made with the reason alone, or with words that are no text', async () => {
    for (const words of [undefined, 7, null, {}]) {
      const refused = standing(() => { throw refusedApi.refusal('why', words) })
      const refusedApi = refused.api
      expect(await run(refused.dispatch), String(words)).toEqual({ ok: false, code: 'invalid', refused: true, message: 'why' })
      const limited = standing(() => { throw limitedApi.limit('why', words) })
      const limitedApi = limited.api
      expect(await run(limited.dispatch), String(words)).toEqual({ ok: false, code: 'limit', limited: true, message: 'why' })
    }
  })

  it('takes no words from an error the function made itself, or from one only carrying the code `invalid` or `limit`', async () => {
    const forged = standing(() => { throw Object.assign(new Error('mine'), { code: 'invalid', refused: true, words: 'a sentence' }) })
    expect(await run(forged.dispatch)).toEqual({ ok: false, code: 'invalid', message: 'mine' })
    const nested = standing(() => { throw Object.assign(new Error('mine'), { code: 'limit', words: 'a sentence' }) })
    expect(await run(nested.dispatch)).toEqual({ ok: false, code: 'limit', message: 'mine' })
    const copied = standing(() => { throw { ...refusedApi.refusal('copied', 'a sentence') } })
    const refusedApi = copied.api
    expect(await run(copied.dispatch)).not.toHaveProperty('words')
  })
})

describe('a request made with proof, in the main world', () => {
  it('asks the bridge for proof on every function of the handle and resolves what it answers', async () => {
    const { api, called } = standing(() => 1)
    const handle = await api.use(CODE, { proof: 'with' })
    expect(await handle.chainId()).toEqual({ value: 42, proven: true, block: 9 })
    expect(called).toEqual([[CODE, 'chainId', [], undefined, 'with']])
    const plain = await api.use(CODE)
    expect(await plain.chainId()).toBe(42)
    expect(called.at(-1)).toEqual([CODE, 'chainId', [], undefined, undefined])
  })

  it('refuses a proof that is neither with nor only, before the bridge hears of it', async () => {
    const { api, called } = standing(() => 1)
    for (const proof of ['always', true, 1, null, '']) await expect(api.use(CODE, { proof }), String(proof)).rejects.toMatchObject({ code: 'invalid' })
    expect(called).toEqual([])
  })

  it('refuses a function that streams its result `invalid` for a call that asked for proof, with nothing sent', async () => {
    let streamed = 0
    const target: { orivonIntegration?: unknown } = {}
    ;(target as Record<symbol, unknown>)[Symbol.for('orivon.surface-builders')] = { makeCodeStream: (source: { next: () => Promise<unknown> }, revive: (error: unknown) => Error) => ({ read: async () => await source.next().catch((error: unknown) => { throw revive(error) }) }) }
    serialised({ provide: () => {}, onForget: () => {}, condition: () => {}, report: () => {}, use: async (codes) => await Promise.resolve(codes.map((code) => ({ code, functions: ['chainId', 'watch'], streams: ['watch'] }))), callCode: async () => await Promise.resolve(1), callStream: () => { streamed += 1; return { next: async () => await Promise.resolve({ done: true, value: undefined }), cancel: () => {} } }, progress: () => {} }, target)
    const handle = await (target.orivonIntegration as Api).use(CODE, { proof: 'only' })
    await expect(handle.watch().read()).rejects.toMatchObject({ code: 'invalid' })
    expect(streamed).toBe(0)
  })
})

describe('the document\'s half of a call with proof and of a call that failed in the browser\'s words', () => {
  interface FakeEnd extends ChannelEnd { sent: Array<Record<string, any>>, arrive: (data: unknown) => void }
  const end = (): FakeEnd => {
    const port: FakeEnd = { sent: [], onmessage: null, start: () => {}, close: () => {}, postMessage: (message) => { port.sent.push(message as Record<string, any>) }, arrive: (data) => { port.onmessage?.({ data }) } }
    return port
  }
  function document (result: unknown): { runtime: HostRuntime, port: FakeEnd } {
    const port = end()
    const runtime = createHostRuntime({ [CODE]: ['chainId'] })
    runtime.bridge.provide(CODE, ['chainId'], async () => await Promise.resolve(result), () => {}, async () => await Promise.resolve(null))
    runtime.accept(port)
    return { runtime, port }
  }
  const call = async (port: FakeEnd): Promise<Record<string, any>> => {
    port.arrive({ type: 'call', id: 1, code: CODE, fn: 'chainId', args: [], depth: 1, deadlineAt: Date.now() + 60_000 })
    await settle()
    return port.sent.find((message) => message['type'] === 'reply') as Record<string, any>
  }

  it('replies with the mark beside the value, and reads it again: a mark that is not true, and a block that is no block number, are left out', async () => {
    expect(await call(document({ ok: true, value: 5, proven: true, block: 19 }).port)).toEqual({ type: 'reply', id: 1, ok: true, value: 5, proven: true, block: 19 })
    expect(await call(document({ ok: true, value: 5, proven: true, block: 1.5 }).port)).toEqual({ type: 'reply', id: 1, ok: true, value: 5, proven: true })
    for (const proven of [false, 'yes', 1, undefined]) expect(await call(document({ ok: true, value: 5, proven, block: 3 }).port), String(proven)).toEqual({ type: 'reply', id: 1, ok: true, value: 5 })
  })

  it('replies with the words of an unavailable failure, and only text, and only as long as a failure\'s words may be', async () => {
    expect(await call(document({ ok: false, code: 'unavailable', words: 'a sentence' }).port)).toEqual({ type: 'reply', id: 1, ok: false, code: 'unavailable', words: 'a sentence' })
    for (const words of [7, null, {}, 'x'.repeat(MAX_FAILURE_DETAIL + 1)]) expect(await call(document({ ok: false, code: 'unavailable', words }).port), String(words)).toEqual({ type: 'reply', id: 1, ok: false, code: 'unavailable' })
    expect(await call(document({ ok: false, code: 'limit', words: 'a sentence' }).port)).toEqual({ type: 'reply', id: 1, ok: false, code: 'limit' })
  })

  it('replies with the words of a declined call and of a limit the function keeps, under the same bound, and with none for a failure that is neither', async () => {
    expect(await call(document({ ok: false, code: 'invalid', refused: true, message: 'log', words: 'a sentence' }).port)).toEqual({ type: 'reply', id: 1, ok: false, code: 'invalid', refused: true, detail: 'log', words: 'a sentence' })
    expect(await call(document({ ok: false, code: 'limit', limited: true, words: 'a sentence' }).port)).toEqual({ type: 'reply', id: 1, ok: false, code: 'limit', limited: true, words: 'a sentence' })
    for (const words of [7, null, {}, 'x'.repeat(MAX_FAILURE_DETAIL + 1)]) {
      expect(await call(document({ ok: false, code: 'invalid', refused: true, words }).port), String(words)).toEqual({ type: 'reply', id: 1, ok: false, code: 'invalid', refused: true })
      expect(await call(document({ ok: false, code: 'limit', limited: true, words }).port), String(words)).toEqual({ type: 'reply', id: 1, ok: false, code: 'limit', limited: true })
    }
    expect(await call(document({ ok: false, code: 'denied', words: 'a sentence' }).port)).toEqual({ type: 'reply', id: 1, ok: false, code: 'denied' })
  })

  it('asks for proof on a request and reads the answer\'s mark beside the value', async () => {
    const { runtime, port } = document(null)
    const asked = runtime.bridge.callCode(CODE, 'chainId', [], 7, 'with')
    await settle()
    const sent = port.sent.find((message) => message['type'] === 'call-code') as Record<string, any>
    expect(sent).toMatchObject({ code: CODE, fn: 'chainId', serving: 7, proof: 'with' })
    port.arrive({ type: 'answer', id: sent['id'], ok: true, value: 3, proven: true, block: 21 })
    await expect(asked).resolves.toEqual({ value: 3, proven: true, block: 21 })
    const plain = runtime.bridge.callCode(CODE, 'chainId', [], undefined)
    await settle()
    const second = port.sent.filter((message) => message['type'] === 'call-code').at(-1) as Record<string, any>
    expect(second).not.toHaveProperty('proof')
    port.arrive({ type: 'answer', id: second['id'], ok: true, value: 4 })
    await expect(plain).resolves.toBe(4)
    const unproven = runtime.bridge.callCode(CODE, 'chainId', [], undefined, 'only')
    await settle()
    port.arrive({ type: 'answer', id: port.sent.filter((message) => message['type'] === 'call-code').at(-1)?.['id'], ok: true, value: 5 })
    await expect(unproven).resolves.toEqual({ value: 5, proven: false })
  })
})

describe('what an integration page puts in the options of `use`, in the main world', () => {
  it('hands the bridge a call with nothing of an option it does not know, whatever the value of it', async () => {
    const { api, called } = standing(() => 1)
    for (const word of ['inherited', 'set', 'unknown', 'always', true, 1, null, '']) {
      const handle = await api.use(CODE, { otherRecords: word })
      await handle.chainId()
      expect(called.at(-1), String(word)).toEqual([CODE, 'chainId', [], undefined, undefined])
    }
  })
})

describe('a function told what its caller asked of the proof', () => {
  it('reads it in its context when the call asked, and finds no member when the call asked nothing or what it did not ask for', async () => {
    const seen: Array<{ has: boolean, proof: unknown }> = []
    const { dispatch } = standing((context) => { seen.push({ has: 'proof' in context, proof: (context as { proof?: unknown }).proof }); return 1 })
    const at = async (id: number, proof?: unknown): Promise<unknown> => await (dispatch as (...rest: unknown[]) => Promise<unknown>)(id, 'chainId', 1, Date.now() + 60_000, [], proof)
    await at(1, 'with')
    await at(2, 'only')
    await at(3)
    await at(4, 'always')
    await at(5, { toString: () => 'with' })
    expect(seen).toEqual([{ has: true, proof: 'with' }, { has: true, proof: 'only' }, { has: false, proof: undefined }, { has: false, proof: undefined }, { has: false, proof: undefined }])
  })

  it('is handed on by the document from the call the browser sent, and a call that carries something else is dropped as any message that breaks the protocol', async () => {
    const handed: unknown[][] = []
    const port: ChannelEnd & { sent: Array<Record<string, any>> } = { sent: [], onmessage: null, start: () => {}, close: () => {}, postMessage: (message) => { port.sent.push(message as Record<string, any>) } }
    const runtime = createHostRuntime({ [CODE]: ['chainId'] })
    runtime.bridge.provide(CODE, ['chainId'], async (...args: unknown[]) => { handed.push(args); return await Promise.resolve({ ok: true, value: 1 }) }, () => {}, async () => await Promise.resolve(null))
    runtime.accept(port)
    const send = async (id: number, extra: Record<string, unknown>): Promise<void> => {
      port.onmessage?.({ data: { type: 'call', id, code: CODE, fn: 'chainId', args: [], depth: 1, deadlineAt: Date.now() + 60_000, ...extra } })
      await settle()
    }
    await send(1, { proof: 'with' })
    await send(2, { proof: 'only' })
    await send(3, {})
    await send(4, { proof: 'always' })
    expect(handed.map((args) => args[5])).toEqual(['with', 'only', undefined])
    expect(port.sent.filter((message) => message['id'] === 4)).toEqual([])
  })
})

describe('a row above that was passed over, in the main world', () => {
  it('is on the context only when the browser said so', async () => {
    const seen: unknown[] = []
    const { dispatch } = standing((context) => { seen.push('passedOver' in context ? (context as { passedOver?: unknown }).passedOver : 'absent'); return 1 })
    await dispatch(1, 'chainId', 1, Date.now() + 60_000, [], undefined, undefined, undefined, undefined, true)
    await run(dispatch, 2)
    expect(seen).toEqual([true, 'absent'])
  })
})
