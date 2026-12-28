import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { declaredEntry, declaredProvides, isDeclaredEntry } from '../integration-host-launch.js'
import { createHostRuntime, REQUEST_TIMEOUT_MS } from '../integration-host-surface.js'
import type { ChannelEnd, HostBridge } from '../integration-host-surface.js'
import { MAX_FAILURE_DETAIL } from '../../integrations/host-protocol.js'
import type { FromIntegration } from '../../integrations/host-protocol.js'

const PREFIX = '--orivon-integration-entry='
const CODE = 'ETH_NET_0_1_READONLY'

interface FakeEnd extends ChannelEnd { started: number, closed: number, sent: unknown[], arrive: (data: unknown, ports?: unknown[]) => void }

function end (): FakeEnd {
  const port: FakeEnd = {
    started: 0,
    closed: 0,
    sent: [],
    onmessage: null,
    start: () => { port.started += 1 },
    close: () => { port.closed += 1 },
    postMessage: (message) => { port.sent.push(message) },
    arrive: (data, ports) => { port.onmessage?.(ports === undefined ? { data } : { data, ports }) }
  }
  return port
}

const flush = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }
const refused = (run: () => unknown): unknown => { try { run() } catch (error) { return error } return undefined }

/** A pull for a provide that returns no stream: the document never has one to read. */
const noPull = async (): Promise<unknown> => await Promise.resolve({ ok: false, code: 'closed' })

function provideOne (bridge: HostBridge, code = CODE, dispatch: Parameters<HostBridge['provide']>[2] = async () => await Promise.resolve({ ok: true, value: 1 }), abort: (id: number) => void = () => {}): void {
  bridge.provide(code, ['chainId'], dispatch, abort, noPull)
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('which document an integration host is declared to run', () => {
  it('reads the entry from the launch argument', () => {
    expect(declaredEntry(['electron', '--other', `${PREFIX}https://offer.example/host.html`], PREFIX)).toBe('https://offer.example/host.html')
    expect(declaredEntry(['electron'], PREFIX)).toBeUndefined()
  })

  it('accepts exactly the entry and nothing else', () => {
    const entry = 'https://offer.example/host.html'
    expect(isDeclaredEntry('https://offer.example/host.html', entry)).toBe(true)
    expect(isDeclaredEntry('https://offer.example/other.html', entry)).toBe(false)
    expect(isDeclaredEntry('https://offer.example/host.html?x=1', entry)).toBe(false)
    expect(isDeclaredEntry('https://offer.example/host.html#x', entry)).toBe(false)
    expect(isDeclaredEntry('https://evil.example/host.html', entry)).toBe(false)
    expect(isDeclaredEntry('about:blank', entry)).toBe(false)
  })

  it('accepts nothing when no entry was declared or the declaration is not an address', () => {
    expect(isDeclaredEntry('https://offer.example/host.html', undefined)).toBe(false)
    expect(isDeclaredEntry('https://offer.example/host.html', '')).toBe(false)
    expect(isDeclaredEntry('https://offer.example/host.html', 'not an address')).toBe(false)
  })
})

describe('the channel end the document keeps', () => {
  it('keeps the first end the browser hands over and closes any other unread', () => {
    const runtime = createHostRuntime({ [CODE]: ['chainId'] })
    const first = end()
    const second = end()
    expect(runtime.accept(first)).toBe(true)
    expect(runtime.accept(second)).toBe(false)
    expect(first).toMatchObject({ started: 1, closed: 0 })
    expect(second).toMatchObject({ started: 0, closed: 1 })
  })

  it('holds what is sent before the port arrives and sends it in order when it does', () => {
    const runtime = createHostRuntime({ [CODE]: ['chainId'] })
    provideOne(runtime.bridge)
    const port = end()
    runtime.accept(port)
    expect(port.sent).toEqual([{ type: 'ready', provides: [CODE] }])
  })
})

describe('provide', () => {
  it('takes a code once, reports the codes provided, and refuses a second provide, a malformed one and a missing function', () => {
    const runtime = createHostRuntime({ [CODE]: ['chainId'], BTC_NET_0_1: ['chainId'] })
    const port = end()
    runtime.accept(port)
    provideOne(runtime.bridge)
    provideOne(runtime.bridge, 'BTC_NET_0_1')
    expect(port.sent).toEqual([{ type: 'ready', provides: [CODE] }, { type: 'ready', provides: [CODE, 'BTC_NET_0_1'] }])
    expect([...runtime.provided()]).toEqual([[CODE, ['chainId']], ['BTC_NET_0_1', ['chainId']]])
    const dispatch = async (): Promise<unknown> => await Promise.resolve(null)
    expect(refused(() => { runtime.bridge.provide(CODE, ['chainId'], dispatch, () => {}, noPull) })).toMatchObject({ name: 'OrivonError', code: 'invalid' })
    expect(refused(() => { runtime.bridge.provide('', ['chainId'], dispatch, () => {}, noPull) })).toMatchObject({ code: 'invalid' })
    expect(refused(() => { runtime.bridge.provide('A_0_1', [], dispatch, () => {}, noPull) })).toMatchObject({ code: 'invalid' })
    expect(refused(() => { runtime.bridge.provide('A_0_1', [1 as unknown as string], dispatch, () => {}, noPull) })).toMatchObject({ code: 'invalid' })
    expect(refused(() => { runtime.bridge.provide('A_0_1', new Array(65).fill('f') as string[], dispatch, () => {}, noPull) })).toMatchObject({ code: 'invalid' })
    expect(runtime.provided().has('A_0_1')).toBe(false)
  })

  it('refuses a code that is not a standard code, so a later provide still reaches the browser', () => {
    const runtime = createHostRuntime({ [CODE]: ['chainId'] })
    const port = end()
    runtime.accept(port)
    const dispatch = async (): Promise<unknown> => await Promise.resolve(null)
    expect(refused(() => { runtime.bridge.provide(`${CODE} `, ['chainId'], dispatch, () => {}, noPull) })).toMatchObject({ code: 'invalid' })
    provideOne(runtime.bridge)
    expect(port.sent).toEqual([{ type: 'ready', provides: [CODE] }])
  })

  it('tells the browser the largest number of calls the page said it answers at once, and nothing while it said none', () => {
    const runtime = createHostRuntime({ [CODE]: ['chainId'], BTC_NET_0_1: ['chainId'], C_0_1: ['chainId'], D_0_1: ['chainId'] })
    const port = end()
    runtime.accept(port)
    const dispatch = async (): Promise<unknown> => await Promise.resolve(null)
    const provide = (code: string, atOnce?: number): void => { runtime.bridge.provide(code, ['chainId'], dispatch, () => {}, noPull, atOnce) }
    provide(CODE)
    provide('BTC_NET_0_1', 12)
    provide('C_0_1', 3)
    provide('D_0_1')
    expect(port.sent.map((message) => (message as { atOnce?: number }).atOnce)).toEqual([undefined, 12, 12, 12])
    expect(Object.keys(port.sent[0] as object)).toEqual(['type', 'provides'])
  })

  it.each([0, 49, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '16', null])('refuses %s as the number of calls answered at once, and the code is still the page\'s to provide', (atOnce) => {
    const runtime = createHostRuntime({ [CODE]: ['chainId'] })
    const port = end()
    runtime.accept(port)
    const dispatch = async (): Promise<unknown> => await Promise.resolve(null)
    expect(refused(() => { runtime.bridge.provide(CODE, ['chainId'], dispatch, () => {}, noPull, atOnce as number) })).toMatchObject({ code: 'invalid', message: 'atOnce is a whole number from 1 to 48' })
    expect(port.sent).toEqual([])
    provideOne(runtime.bridge)
    expect(port.sent).toEqual([{ type: 'ready', provides: [CODE] }])
  })

  it('throws plain objects, never an Error, so a thrown code survives the bridge', () => {
    const thrown = refused(() => { createHostRuntime({ [CODE]: ['chainId'] }).bridge.provide('', [], (async () => await Promise.resolve(null)) as never, () => {}, noPull) })
    expect(thrown instanceof Error).toBe(false)
    expect(thrown).toMatchObject({ code: 'invalid' })
  })
})

describe('agent.plan', () => {
  const step = { code: 'IPFS_0_1', fn: 'add', why: 'Keep the note' }

  it('is in the bridge of an AI agent\'s host only', () => {
    expect(createHostRuntime({}, undefined, true).bridge.plan).toBeTypeOf('function')
    expect(createHostRuntime({}).bridge.plan).toBeUndefined()
    expect(createHostRuntime({}, undefined, false).bridge.plan).toBeUndefined()
  })

  it('posts the plan as plain data and resolves with nothing when the browser answers it', async () => {
    const runtime = createHostRuntime({}, undefined, true)
    const port = end()
    runtime.accept(port)
    const settled = runtime.bridge.plan?.([step])
    await flush()
    expect(port.sent).toEqual([{ type: 'plan', id: 1, steps: [step] }])
    port.arrive({ type: 'answer', id: 1, ok: true, value: undefined })
    await expect(settled).resolves.toBeUndefined()
  })

  it('rejects with the code of the browser\'s refusal', async () => {
    const runtime = createHostRuntime({}, undefined, true)
    const port = end()
    runtime.accept(port)
    const settled = runtime.bridge.plan?.([step])
    await flush()
    port.arrive({ type: 'answer', id: 1, ok: false, code: 'denied' })
    await expect(settled).rejects.toMatchObject({ code: 'denied' })
  })

  it('copies the steps, so a getter or an extra field the page holds does not travel', async () => {
    const runtime = createHostRuntime({}, undefined, true)
    const port = end()
    runtime.accept(port)
    await expect(runtime.bridge.plan?.([{ ...step, approved: true } as never])).rejects.toMatchObject({ code: 'invalid' })
    await expect(runtime.bridge.plan?.([{ code: 'IPFS_0_1', fn: 'add' } as never])).rejects.toMatchObject({ code: 'invalid' })
    await expect(runtime.bridge.plan?.([{ code: 'IPFS_0_1', fn: 'add', why: 7 } as never])).rejects.toMatchObject({ code: 'invalid' })
    await expect(runtime.bridge.plan?.([])).rejects.toMatchObject({ code: 'invalid' })
    await expect(runtime.bridge.plan?.(Array.from({ length: 17 }, () => step))).rejects.toMatchObject({ code: 'invalid' })
    await expect(runtime.bridge.plan?.('add' as never)).rejects.toMatchObject({ code: 'invalid' })
    expect(port.sent).toEqual([])
  })

  it('times out when the browser never answers', async () => {
    const runtime = createHostRuntime({}, undefined, true)
    runtime.accept(end())
    const settled = runtime.bridge.plan?.([step])
    const assertion = expect(settled).rejects.toMatchObject({ code: 'timeout' })
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS + 1)
    await assertion
  })
})

describe('agent.mode', () => {
  it('is in the bridge of an AI agent\'s host only', () => {
    expect(createHostRuntime({}, undefined, true).bridge.mode).toBeTypeOf('function')
    expect(createHostRuntime({}).bridge.mode).toBeUndefined()
    expect(createHostRuntime({}, undefined, false).bridge.mode).toBeUndefined()
  })

  it.each(['manual', 'edits', 'plan', 'auto'])('asks the browser with nothing but the id, and resolves with the mode it answers: %s', async (mode) => {
    const runtime = createHostRuntime({}, undefined, true)
    const port = end()
    runtime.accept(port)
    const settled = runtime.bridge.mode?.()
    await flush()
    expect(port.sent).toEqual([{ type: 'mode', id: 1 }])
    port.arrive({ type: 'answer', id: 1, ok: true, value: mode })
    await expect(settled).resolves.toBe(mode)
  })

  it('asks again at every call, so a change between two calls is seen', async () => {
    const runtime = createHostRuntime({}, undefined, true)
    const port = end()
    runtime.accept(port)
    const first = runtime.bridge.mode?.()
    await flush()
    port.arrive({ type: 'answer', id: 1, ok: true, value: 'plan' })
    const second = runtime.bridge.mode?.()
    await flush()
    port.arrive({ type: 'answer', id: 2, ok: true, value: 'edits' })
    await expect(first).resolves.toBe('plan')
    await expect(second).resolves.toBe('edits')
    expect(port.sent).toEqual([{ type: 'mode', id: 1 }, { type: 'mode', id: 2 }])
  })

  it('gives the page no value that is not one of the four modes', async () => {
    const runtime = createHostRuntime({}, undefined, true)
    const port = end()
    runtime.accept(port)
    let id = 0
    for (const value of ['Plan', 'yolo', '', 3, null, undefined, { mode: 'auto' }, ['auto']]) {
      id += 1
      const settled = runtime.bridge.mode?.()
      await flush()
      port.arrive({ type: 'answer', id, ok: true, value })
      await expect(settled).rejects.toMatchObject({ code: 'unavailable' })
    }
  })

  it('rejects with the code of the browser\'s refusal', async () => {
    const runtime = createHostRuntime({}, undefined, true)
    const port = end()
    runtime.accept(port)
    const settled = runtime.bridge.mode?.()
    await flush()
    port.arrive({ type: 'answer', id: 1, ok: false, code: 'denied' })
    await expect(settled).rejects.toMatchObject({ code: 'denied' })
  })

  it('times out when the browser never answers', async () => {
    const runtime = createHostRuntime({}, undefined, true)
    runtime.accept(end())
    const assertion = expect(runtime.bridge.mode?.()).rejects.toMatchObject({ code: 'timeout' })
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS + 1)
    await assertion
  })
})

describe('what a page may provide', () => {
  const dispatch = (async () => await Promise.resolve(null)) as never
  const attempt = (allowed: Record<string, string[]>, code: string, names: string[]): unknown => refused(() => { createHostRuntime(allowed).bridge.provide(code, names, dispatch, () => {}, noPull) })

  it.each([
    ['a code the declaration does not provide', { [CODE]: ['chainId'] }, 'BTC_NET_0_1', ['chainId']],
    ['a function the module does not define', { [CODE]: ['chainId'] }, CODE, ['chainId', 'notDefined']],
    ['a function of a group the browser answers itself', { [CODE]: ['chainId'] }, CODE, ['chainId', 'sendRawTransaction']],
    ['any code when nothing was declared', {}, CODE, ['chainId']]
  ])('refuses invalid for %s', (_name, allowed, code, names) => {
    expect(attempt(allowed, code, names)).toMatchObject({ code: 'invalid' })
  })

  it('records nothing for a refused provide, and takes an implementation that leaves functions out as well as one that gives them all', () => {
    const runtime = createHostRuntime({ [CODE]: ['chainId', 'getLogs'], 'BTC_NET_0_1': ['getBalance'] })
    expect(refused(() => { runtime.bridge.provide(CODE, ['chainId', 'notDefined'], dispatch, () => {}, noPull) })).toMatchObject({ code: 'invalid' })
    expect(runtime.provided().size).toBe(0)
    runtime.bridge.provide(CODE, ['chainId'], dispatch, () => {}, noPull)
    runtime.bridge.provide('BTC_NET_0_1', ['getBalance'], dispatch, () => {}, noPull)
    expect([...runtime.provided().keys()]).toEqual([CODE, 'BTC_NET_0_1'])
    expect(refused(() => { runtime.bridge.provide(CODE, ['chainId', 'getLogs'], dispatch, () => {}, noPull) })).toMatchObject({ code: 'invalid' })
  })

  it('tells the browser which functions the implementation lacks before it says the code is provided, and nothing when it lacks none or is refused', () => {
    const runtime = createHostRuntime({ [CODE]: ['chainId', 'getLogs'], 'BTC_NET_0_1': ['getBalance'] })
    const port = end()
    runtime.accept(port)
    runtime.bridge.provide(CODE, ['chainId'], dispatch, () => {}, noPull)
    expect(refused(() => { runtime.bridge.provide('BTC_NET_0_1', ['getBalance', 'notDefined'], dispatch, () => {}, noPull) })).toMatchObject({ code: 'invalid' })
    runtime.bridge.provide('BTC_NET_0_1', ['getBalance'], dispatch, () => {}, noPull)
    expect(port.sent).toEqual([{ type: 'lacks', code: CODE, missing: ['getLogs'] }, { type: 'ready', provides: [CODE] }, { type: 'ready', provides: [CODE, 'BTC_NET_0_1'] }])
  })

  it('reads the launch argument, and reads anything unreadable as nothing', () => {
    const prefix = '--orivon-integration-provides='
    expect(declaredProvides(['electron', `${prefix}${JSON.stringify({ [CODE]: ['chainId'] })}`], prefix)).toEqual({ [CODE]: ['chainId'] })
    expect(declaredProvides(['electron'], prefix)).toEqual({})
    for (const bad of ['not json', '[]', '{"X":"chainId"}', '{"X":[1]}']) expect(declaredProvides([`${prefix}${bad}`], prefix)).toEqual({})
  })

})

describe('a call from the browser', () => {
  const call = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({ type: 'call', id: 4, code: CODE, fn: 'chainId', args: [], depth: 2, deadlineAt: 99, ...overrides })

  it('runs the function in the main world with the id, the depth, the deadline and the arguments, and replies what it gave', async () => {
    const runtime = createHostRuntime({ [CODE]: ['chainId'] })
    const port = end()
    runtime.accept(port)
    const dispatch = vi.fn(async () => await Promise.resolve({ ok: true, value: { height: 5 } }))
    provideOne(runtime.bridge, CODE, dispatch)
    port.arrive(call({ args: ['0xabc'] }))
    await flush()
    expect(dispatch).toHaveBeenCalledWith(4, 'chainId', 2, 99, ['0xabc'], undefined, undefined, undefined, undefined, undefined)
    expect(port.sent.at(-1)).toEqual({ type: 'reply', id: 4, ok: true, value: { height: 5 } })
  })

  it('hands the function the id of the site the call serves, and none when the call names none', async () => {
    const runtime = createHostRuntime({ [CODE]: ['chainId'] })
    const port = end()
    runtime.accept(port)
    const dispatch = vi.fn(async () => await Promise.resolve({ ok: true, value: null }))
    provideOne(runtime.bridge, CODE, dispatch)
    port.arrive(call({ partition: 'space-a', siteId: 'id-a' }))
    port.arrive(call({ id: 5 }))
    await flush()
    expect(dispatch).toHaveBeenNthCalledWith(1, 4, 'chainId', 2, 99, [], undefined, undefined, 'space-a', 'id-a', undefined)
    expect(dispatch).toHaveBeenNthCalledWith(2, 5, 'chainId', 2, 99, [], undefined, undefined, undefined, undefined, undefined)
  })

  it('hands the function that a row above was passed over only when the call says so', async () => {
    const runtime = createHostRuntime({ [CODE]: ['chainId'] })
    const port = end()
    runtime.accept(port)
    const dispatch = vi.fn(async () => await Promise.resolve({ ok: true, value: null }))
    provideOne(runtime.bridge, CODE, dispatch)
    port.arrive(call({ passedOver: true }))
    await flush()
    expect(dispatch).toHaveBeenNthCalledWith(1, 4, 'chainId', 2, 99, [], undefined, undefined, undefined, undefined, true)
  })

  it('replies the code the function threw, and unavailable for any other spelling or a dispatcher that fails', async () => {
    const runtime = createHostRuntime({ [CODE]: ['chainId'], B_0_1: ['f'] })
    const port = end()
    runtime.accept(port)
    const answers: unknown[] = [{ ok: false, code: 'invalid' }, { ok: false, code: 'bogus' }, { ok: false }, null]
    provideOne(runtime.bridge, CODE, async () => await Promise.resolve(answers.shift()))
    for (const id of [1, 2, 3, 4]) {
      port.arrive(call({ id }))
      await flush()
    }
    expect(port.sent.slice(1)).toEqual([
      { type: 'reply', id: 1, ok: false, code: 'invalid' },
      { type: 'reply', id: 2, ok: false, code: 'unavailable' },
      { type: 'reply', id: 3, ok: false, code: 'unavailable' },
      { type: 'reply', id: 4, ok: false, code: 'unavailable' }
    ])
    runtime.bridge.provide('B_0_1', ['f'], async () => await Promise.reject(new Error('boom')), () => {}, noPull)
    port.arrive(call({ id: 5, code: 'B_0_1', fn: 'f' }))
    await flush()
    expect(port.sent.at(-1)).toEqual({ type: 'reply', id: 5, ok: false, code: 'unavailable' })
  })

  it('replies the words the function failed with, as one line cut to the length a log line may have, and none that are not text', async () => {
    const runtime = createHostRuntime({ [CODE]: ['chainId'] })
    const port = end()
    runtime.accept(port)
    const answers: unknown[] = [
      { ok: false, code: 'denied', message: 'vitalik.og:\n  refused\tby the table' },
      { ok: false, code: 'invalid', message: 'y'.repeat(MAX_FAILURE_DETAIL * 3) },
      { ok: false, code: 'limit', message: 7 },
      { ok: false, code: 'limit', message: '  \n ' }
    ]
    provideOne(runtime.bridge, CODE, async () => await Promise.resolve(answers.shift()))
    for (const id of [1, 2, 3, 4]) {
      port.arrive(call({ id }))
      await flush()
    }
    expect(port.sent.slice(1)).toEqual([
      { type: 'reply', id: 1, ok: false, code: 'denied', detail: 'vitalik.og: refused by the table' },
      { type: 'reply', id: 2, ok: false, code: 'invalid', detail: 'y'.repeat(MAX_FAILURE_DETAIL) },
      { type: 'reply', id: 3, ok: false, code: 'limit' },
      { type: 'reply', id: 4, ok: false, code: 'limit' }
    ])
  })

  it('replies unavailable for a code it did not provide and a function it did not give, and never runs either', async () => {
    const runtime = createHostRuntime({ [CODE]: ['chainId'] })
    const port = end()
    runtime.accept(port)
    const dispatch = vi.fn(async () => await Promise.resolve({ ok: true, value: 1 }))
    provideOne(runtime.bridge, CODE, dispatch)
    port.arrive(call({ id: 1, code: 'BTC_NET_0_1' }))
    port.arrive(call({ id: 2, fn: 'getBalance' }))
    await flush()
    expect(dispatch).not.toHaveBeenCalled()
    expect(port.sent.slice(1)).toEqual([{ type: 'reply', id: 1, ok: false, code: 'unavailable' }, { type: 'reply', id: 2, ok: false, code: 'unavailable' }])
  })

  it('replies a failure for a value the channel cannot carry, rather than going silent', async () => {
    const runtime = createHostRuntime({ [CODE]: ['chainId'] })
    const port = end()
    const post = port.postMessage
    port.postMessage = (message) => {
      if ((message as { type?: string, value?: unknown }).type === 'reply' && (message as { value?: unknown }).value === 'unclonable') throw new Error('DataCloneError')
      post(message)
    }
    runtime.accept(port)
    provideOne(runtime.bridge, CODE, async () => await Promise.resolve({ ok: true, value: 'unclonable' }))
    port.arrive(call())
    await flush()
    expect(port.sent.at(-1)).toEqual({ type: 'reply', id: 4, ok: false, code: 'unavailable' })
  })

  it('aborts the function a cancel names', async () => {
    const runtime = createHostRuntime({ [CODE]: ['chainId'] })
    const port = end()
    runtime.accept(port)
    const abort = vi.fn()
    provideOne(runtime.bridge, CODE, async () => await new Promise(() => {}), abort)
    port.arrive({ type: 'cancel', id: 4 })
    expect(abort).toHaveBeenCalledWith(4)
  })

  it('ignores a message that brings a port, closing the port, and one it cannot read', async () => {
    const runtime = createHostRuntime({ [CODE]: ['chainId'] })
    const port = end()
    runtime.accept(port)
    const dispatch = vi.fn(async () => await Promise.resolve({ ok: true, value: 1 }))
    provideOne(runtime.bridge, CODE, dispatch)
    const brought = { close: vi.fn() }
    port.arrive(call(), [brought])
    port.arrive({ type: 'call', id: 4 })
    port.arrive('text')
    port.arrive(call({ caller: 'https://site.example' }))
    await flush()
    expect(brought.close).toHaveBeenCalledOnce()
    expect(dispatch).not.toHaveBeenCalled()
    expect(port.sent).toHaveLength(1)
  })

  it('has no stream to open in a host that is no tunnel\'s, and says so', () => {
    const runtime = createHostRuntime({ [CODE]: ['chainId'] })
    const port = end()
    runtime.accept(port)
    port.arrive({ type: 'tunnel-open', id: 8, host: 'example.test', port: 443, isolation: 'token' })
    expect(port.sent).toEqual([{ type: 'tunnel-opened', id: 8, ok: false }])
    expect(runtime.tunnel).toBeUndefined()
  })

  it('hands a tunnel host\'s tunnel the way to post and each tunnel-open it receives, and answers none itself', () => {
    const opened: unknown[] = []
    let post: ((message: FromIntegration) => void) | undefined
    const bridge = { provide: () => {} }
    const runtime = createHostRuntime({}, (poster) => { post = poster; return { bridge, open: (message) => { opened.push(message) } } })
    const port = end()
    runtime.accept(port)
    port.arrive({ type: 'tunnel-open', id: 8, host: 'example.test', port: 443, isolation: 'token' })
    expect(opened).toEqual([{ type: 'tunnel-open', id: 8, host: 'example.test', port: 443, isolation: 'token' }])
    expect(port.sent).toEqual([])
    expect(runtime.tunnel).toBe(bridge)
    post?.({ type: 'tunnel-opened', id: 8, ok: true })
    expect(port.sent).toEqual([{ type: 'tunnel-opened', id: 8, ok: true }])
  })

  it('hands a datagram channel to the tunnel, and a host that is no tunnel\'s refuses it as denied', () => {
    const opened: unknown[] = []
    const runtime = createHostRuntime({}, () => ({ bridge: { provide: () => {} }, open: (message) => { opened.push(message) } }))
    const port = end()
    runtime.accept(port)
    port.arrive({ type: 'tunnel-open', id: 8, kind: 'udp', isolation: 'token' })
    expect(opened).toEqual([{ type: 'tunnel-open', id: 8, kind: 'udp', isolation: 'token' }])
    expect(port.sent).toEqual([])

    const other = createHostRuntime({})
    const plain = end()
    other.accept(plain)
    plain.arrive({ type: 'tunnel-open', id: 9, kind: 'udp', isolation: 'token' })
    expect(plain.sent).toEqual([{ type: 'tunnel-opened', id: 9, ok: false, failure: 'denied' }])
  })

  it('drops a tunnel-open without the isolation token as a message it cannot read', () => {
    const opened: unknown[] = []
    const runtime = createHostRuntime({}, () => ({ bridge: { provide: () => {} }, open: (message) => { opened.push(message) } }))
    const port = end()
    runtime.accept(port)
    port.arrive({ type: 'tunnel-open', id: 8, host: 'example.test', port: 443 })
    expect(opened).toEqual([])
  })
})

describe('a request the document makes', () => {
  it('sends use with its own id and resolves what the browser answers, in order', async () => {
    const runtime = createHostRuntime({ [CODE]: ['chainId'] })
    const port = end()
    runtime.accept(port)
    const asked = runtime.bridge.use([CODE], ['read'])
    expect(port.sent).toEqual([{ type: 'use', id: 1, codes: [CODE], groups: ['read'] }])
    port.arrive({ type: 'answer', id: 1, ok: true, value: [{ code: CODE, functions: ['chainId'] }] })
    await expect(asked).resolves.toEqual([{ code: CODE, functions: ['chainId'] }])
  })

  it('sends call-code with the call it serves, and rejects with the code the browser refused it by, as a plain object', async () => {
    const runtime = createHostRuntime({ [CODE]: ['chainId'] })
    const port = end()
    runtime.accept(port)
    const asked = runtime.bridge.callCode(CODE, 'chainId', [], 7)
    port.arrive({ type: 'answer', id: 1, ok: false, code: 'limit' })
    const error = await asked.catch((caught: unknown) => caught)
    expect(error instanceof Error).toBe(false)
    expect(error).toMatchObject({ name: 'OrivonError', code: 'limit' })
    expect(port.sent[0]).toEqual({ type: 'call-code', id: 1, code: CODE, fn: 'chainId', args: [], serving: 7 })
    runtime.bridge.callCode(CODE, 'chainId', [], undefined).catch(() => {})
    expect(port.sent[1]).toEqual({ type: 'call-code', id: 2, code: CODE, fn: 'chainId', args: [] })
  })

  it('rejects with the budget reason when the browser refused the call for a spent budget', async () => {
    const runtime = createHostRuntime({ [CODE]: ['chainId'] })
    const port = end()
    runtime.accept(port)
    const asked = runtime.bridge.callCode(CODE, 'chainId', [], undefined)
    port.arrive({ type: 'answer', id: 1, ok: false, code: 'limit', platformCode: 'budget' })
    await expect(asked).rejects.toEqual({ name: 'OrivonError', message: 'the browser refused the request', code: 'limit', platformCode: 'budget' })
  })

  it('is held until the port arrives', async () => {
    const runtime = createHostRuntime({ [CODE]: ['chainId'] })
    const asked = runtime.bridge.callCode(CODE, 'chainId', [], undefined)
    const port = end()
    runtime.accept(port)
    expect(port.sent).toEqual([{ type: 'call-code', id: 1, code: CODE, fn: 'chainId', args: [] }])
    port.arrive({ type: 'answer', id: 1, ok: true, value: 3 })
    await expect(asked).resolves.toBe(3)
  })

  it('refuses a request while the browser connects past what it will hold, and a message that is not plain data', async () => {
    const runtime = createHostRuntime({ [CODE]: ['chainId'] })
    const held = Array.from({ length: 64 }, () => runtime.bridge.callCode(CODE, 'chainId', [], undefined))
    held.forEach((promise) => { promise.catch(() => {}) })
    await expect(runtime.bridge.callCode(CODE, 'chainId', [], undefined)).rejects.toMatchObject({ code: 'limit' })
    const port = end()
    port.postMessage = () => { throw new Error('DataCloneError') }
    const other = createHostRuntime({ [CODE]: ['chainId'] })
    other.accept(port)
    await expect(other.bridge.callCode(CODE, 'chainId', [() => 1], undefined)).rejects.toMatchObject({ code: 'invalid' })
  })

  it('ends at the timeout when the browser never answers, and ignores an answer to a request it does not have', async () => {
    const runtime = createHostRuntime({ [CODE]: ['chainId'] })
    const port = end()
    runtime.accept(port)
    const asked = runtime.bridge.use([CODE], undefined)
    asked.catch(() => {})
    port.arrive({ type: 'answer', id: 99, ok: true, value: [] })
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS)
    await expect(asked).rejects.toMatchObject({ code: 'timeout' })
  })
})

describe('how long the document waits for the browser', () => {
  const connected = (): { bridge: HostBridge, port: FakeEnd } => {
    const runtime = createHostRuntime({ [CODE]: ['chainId'] })
    const port = end()
    runtime.accept(port)
    return { bridge: runtime.bridge, port }
  }

  it('waits as long as it takes for a function the browser named as having no deadline', async () => {
    const { bridge, port } = connected()
    const used = bridge.use(['ETH_0_1'], undefined)
    port.arrive({ type: 'answer', id: 1, ok: true, value: [{ code: 'ETH_0_1', functions: ['signTransaction', 'chainId'], noDeadline: ['signTransaction'] }] })
    await used
    let outcome: unknown
    void bridge.callCode('ETH_0_1', 'signTransaction', [], undefined).then((value) => { outcome = value }, (error: unknown) => { outcome = error })
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS * 20)
    expect(outcome).toBeUndefined()
    port.arrive({ type: 'answer', id: 2, ok: true, value: 'signed' })
    await flush()
    expect(outcome).toBe('signed')
  })

  it('still ends a request the browser never answers for any other function', async () => {
    const { bridge, port } = connected()
    const used = bridge.use(['ETH_0_1'], undefined)
    port.arrive({ type: 'answer', id: 1, ok: true, value: [{ code: 'ETH_0_1', functions: ['signTransaction', 'chainId'], noDeadline: ['signTransaction'] }] })
    await used
    const asked = bridge.callCode('ETH_0_1', 'chainId', [], undefined).catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS)
    expect(await asked).toMatchObject({ code: 'timeout' })
  })
})
