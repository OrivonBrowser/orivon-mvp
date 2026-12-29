import { describe, expect, it, vi } from 'vitest'
import { MAX_FAILURE_DETAIL } from '../../integrations/host-protocol.js'
import { installHostApi } from '../integration-host-world.js'
import type { HostBridge, HostDispatch, HostPull } from '../integration-host-surface.js'

const CODE = 'ETH_NET_0_1_READONLY'

interface Api {
  readonly version: number
  readonly provide: (code: unknown, implementation: unknown, options?: unknown) => void
  readonly use: (codes: unknown, options?: unknown) => Promise<any>
}

interface Provided { code: string, names: readonly string[], dispatch: HostDispatch, abort: (id: number) => void, pull: HostPull, atOnce: number | undefined }

type Writable<T> = { -readonly [K in keyof T]: T[K] }

function fakeBridge (): Writable<HostBridge> & { provided: Provided[], used: unknown[][], called: unknown[][], lines: unknown[][], conditions: unknown[][], reports: unknown[][] } {
  const provided: Provided[] = []
  const used: unknown[][] = []
  const called: unknown[][] = []
  const lines: unknown[][] = []
  const conditions: unknown[][] = []
  const reports: unknown[][] = []
  return {
    provided,
    used,
    called,
    lines,
    conditions,
    condition: (id, words, standing) => { conditions.push(standing === undefined ? [id, words] : [id, words, standing]) },
    reports,
    report: (facts, detail) => { reports.push([facts, detail]) },
    onForget: () => {},
    progress: (id, detail, fraction) => { lines.push([id, detail, fraction]) },
    provide: (code, names, dispatch, abort, pull, atOnce) => { provided.push({ code, names, dispatch, abort, pull, atOnce }) },
    use: async (codes, groups) => { used.push([codes, groups]); return await Promise.resolve(codes.map((code) => code === CODE ? { code, functions: ['chainId', 'getBalance'] } : null)) },
    callCode: async (code, fn, args, serving) => { called.push([code, fn, args, serving]); return await Promise.resolve(42) },
    callStream: (code, fn, args, serving) => { called.push([code, fn, args, serving, 'stream']); return { next: async () => await Promise.resolve({ done: true, value: undefined }), cancel: () => {} } }
  }
}

/** The installer as the main world gets it: its source text, evaluated afresh with nothing of this module around it. */
const serialised = new Function(`return (${installHostApi.toString()})`)() as typeof installHostApi

function stand (bridge: HostBridge = fakeBridge(), install: typeof installHostApi = serialised): { target: { orivonIntegration?: unknown }, api: Api } {
  const target: { orivonIntegration?: unknown } = {}
  install(bridge, target)
  return { target, api: target.orivonIntegration as Api }
}

const thrown = (run: () => unknown): unknown => { try { run() } catch (error) { return error } return undefined }

describe('agent in the main world', () => {
  const step = { code: 'IPFS_0_1', fn: 'add', why: 'Keep the note' }
  const withPlan = (plan: NonNullable<HostBridge['plan']>): HostBridge => ({ ...fakeBridge(), plan })

  it('stands only when the bridge has the plan member, frozen, beside provide, use and version', () => {
    const { api } = stand(withPlan(async () => {}))
    expect(Object.keys(api).sort()).toEqual(['agent', 'condition', 'limit', 'onForget', 'provide', 'refusal', 'report', 'unavailable', 'unsent', 'use', 'version'])
    const agent = (api as unknown as { agent: Record<string, unknown> }).agent
    expect(Object.keys(agent)).toEqual(['plan'])
    expect(Object.isFrozen(agent)).toBe(true)
    const both = (stand({ ...fakeBridge(), plan: async () => {}, mode: async () => 'manual' }).api as unknown as { agent: Record<string, unknown> }).agent
    expect(Object.keys(both).sort()).toEqual(['mode', 'plan'])
    expect(Object.isFrozen(both)).toBe(true)
    expect(Object.keys(stand().api)).not.toContain('agent')
  })

  it('hands the bridge the steps as plain text, once each', async () => {
    const seen: unknown[] = []
    const { api } = stand(withPlan(async (steps) => { seen.push(steps) }))
    await (api as unknown as { agent: { plan: (steps: unknown) => Promise<void> } }).agent.plan([step])
    expect(seen).toEqual([[step]])
  })

  it('refuses what is not a list of steps of three texts before the bridge hears of it', async () => {
    const seen: unknown[] = []
    const { api } = stand(withPlan(async (steps) => { seen.push(steps) }))
    const plan = (api as unknown as { agent: { plan: (steps: unknown) => Promise<void> } }).agent.plan
    for (const bad of ['add', null, [null], [[]], [{ code: 'IPFS_0_1', fn: 'add' }], [{ ...step, why: 7 }], [{ ...step, extra: 1 }]]) {
      await expect(plan(bad)).rejects.toMatchObject({ code: 'invalid', name: 'OrivonError' })
    }
    expect(seen).toEqual([])
  })

  it('rejects with an error carrying the code of the browser\'s refusal', async () => {
    const { api } = stand(withPlan(async () => { throw { code: 'denied', message: 'this call is not allowed' } }))
    await expect((api as unknown as { agent: { plan: (steps: unknown) => Promise<void> } }).agent.plan([step])).rejects.toMatchObject({ code: 'denied', name: 'OrivonError' })
  })
})

describe('agent.mode in the main world', () => {
  const withMode = (mode: NonNullable<HostBridge['mode']>): HostBridge => ({ ...fakeBridge(), plan: async () => {}, mode })
  const modeOf = (api: Api): (() => Promise<unknown>) => (api as unknown as { agent: { mode: () => Promise<unknown> } }).agent.mode

  it('hands the page what the bridge reads, a call at a time, and takes no argument that could set it', async () => {
    let chosen: 'manual' | 'plan' = 'plan'
    const calls: unknown[][] = []
    const { api } = stand(withMode(async (...args: unknown[]) => { calls.push(args); return chosen }))
    const mode = modeOf(api) as (...args: unknown[]) => Promise<unknown>
    await expect(mode()).resolves.toBe('plan')
    chosen = 'manual'
    await expect(mode('auto')).resolves.toBe('manual')
    expect(calls).toEqual([[], []])
  })

  it('rejects with an error carrying the code of the browser\'s refusal', async () => {
    const { api } = stand(withMode(async () => { throw { code: 'denied', message: 'this integration is not an AI agent' } }))
    await expect(modeOf(api)()).rejects.toMatchObject({ code: 'denied', name: 'OrivonError' })
  })
})

describe('the surface standing in the main world', () => {
  it('removes the slot the installers before it shared, so no script of the page finds a builder', () => {
    const slot = Symbol.for('orivon.surface-builders')
    const target: Record<symbol, unknown> & { orivonIntegration?: unknown } = {}
    Reflect.defineProperty(target, slot, { value: {}, configurable: true, enumerable: false })
    serialised(fakeBridge(), target)
    expect(Reflect.getOwnPropertyDescriptor(target, slot)).toBeUndefined()
    expect(target.orivonIntegration).toBeDefined()
  })

  it('is version 0 with provide, use and unavailable and nothing else, frozen, and cannot be replaced', () => {
    const { target, api } = stand()
    expect(Object.keys(api).sort()).toEqual(['condition', 'limit', 'onForget', 'provide', 'refusal', 'report', 'unavailable', 'unsent', 'use', 'version'])
    expect(api.version).toBe(0)
    expect(Object.isFrozen(api)).toBe(true)
    expect(Object.getOwnPropertyDescriptor(target, 'orivonIntegration')).toMatchObject({ writable: false, configurable: false, enumerable: true })
  })

  it('stands secrets when the installer left it, takes it off the window at once, and has none when none was left', () => {
    const secrets = Object.freeze({ available: async () => await Promise.resolve(true), encrypt: async () => await Promise.resolve(new Uint8Array()), decrypt: async () => await Promise.resolve(new Uint8Array()) })
    const key = Symbol.for('orivon.integration-secrets')
    const target: { orivonIntegration?: unknown } & Record<symbol, unknown> = { [key]: secrets }
    serialised(fakeBridge(), target)
    const api = target.orivonIntegration as Api & { secrets?: unknown }
    expect(Object.keys(api).sort()).toEqual(['condition', 'limit', 'onForget', 'provide', 'refusal', 'report', 'secrets', 'unavailable', 'unsent', 'use', 'version'])
    expect(api.secrets).toBe(secrets)
    expect(Reflect.getOwnPropertyDescriptor(target, key)).toBeUndefined()
    expect('secrets' in stand().api).toBe(false)
  })

  it('stands testValue when a test build left it, takes it off the window at once, and has none when none was left', () => {
    const testValue = (name?: unknown): string | undefined => name === 'orivon.fixture' ? 'value' : undefined
    const key = Symbol.for('orivon.integration-test-value')
    const target: { orivonIntegration?: unknown } & Record<symbol, unknown> = { [key]: testValue }
    serialised(fakeBridge(), target)
    const api = target.orivonIntegration as Api & { testValue?: (name: unknown) => string | undefined }
    expect(Object.keys(api).sort()).toEqual(['condition', 'limit', 'onForget', 'provide', 'refusal', 'report', 'testValue', 'unavailable', 'unsent', 'use', 'version'])
    expect(api.testValue?.('orivon.fixture')).toBe('value')
    expect(Reflect.getOwnPropertyDescriptor(target, key)).toBeUndefined()
    expect('testValue' in stand().api).toBe(false)
  })

  it('needs nothing outside its own body: the source evaluated alone works the same as the module', () => {
    const bridge = fakeBridge()
    stand(bridge, serialised).api.provide(CODE, { chainId: () => 1 })
    expect(bridge.provided.map((entry) => entry.code)).toEqual([CODE])
  })
})

describe('provide', () => {
  it('hands the bridge the names of the functions and a dispatcher, and keeps the functions in the main world', () => {
    const bridge = fakeBridge()
    const { api } = stand(bridge)
    api.provide(CODE, { chainId: () => 1, getBalance: () => '0x0' })
    expect(bridge.provided[0]?.names).toEqual(['chainId', 'getBalance'])
    expect(typeof bridge.provided[0]?.dispatch).toBe('function')
  })

  it('hands the bridge the number of calls the page answers at once, and none when the page gave none', () => {
    const bridge = fakeBridge()
    const { api } = stand(bridge)
    api.provide(CODE, { chainId: () => 1 }, { atOnce: 12 })
    for (const none of [undefined, {}, { atOnce: undefined }, { later: 1 }]) api.provide(CODE, { chainId: () => 1 }, none)
    expect(bridge.provided.map((entry) => entry.atOnce)).toEqual([12, undefined, undefined, undefined, undefined])
  })

  it('throws invalid for options that are no object or a number that is no number, and provides nothing', () => {
    const bridge = fakeBridge()
    const { api } = stand(bridge)
    for (const bad of [null, 12, 'x', { atOnce: '12' }, { atOnce: null }, { atOnce: [12] }]) {
      expect(thrown(() => { api.provide(CODE, { chainId: () => 1 }, bad) }), JSON.stringify(bad)).toMatchObject({ name: 'OrivonError', code: 'invalid' })
    }
    expect(bridge.provided).toEqual([])
  })

  it('throws a real Error carrying the code for what is malformed, and for what the browser refuses', () => {
    const bridge = fakeBridge()
    const { api } = stand(bridge)
    for (const bad of [[5, {}], [CODE, null], [CODE, []], [CODE, { f: 'x' }]] as const) {
      const error = thrown(() => { api.provide(bad[0], bad[1]) })
      expect(error instanceof Error, JSON.stringify(bad)).toBe(true)
      expect(error).toMatchObject({ name: 'OrivonError', code: 'invalid' })
    }
    bridge.provide = () => { throw { name: 'OrivonError', message: 'provided already', code: 'invalid' } }
    expect(thrown(() => { api.provide(CODE, { chainId: () => 1 }) })).toMatchObject({ code: 'invalid', message: 'provided already' })
  })
})

describe('a call dispatched to a provided function', () => {
  function provideOne (implementation: Record<string, unknown>): { bridge: ReturnType<typeof fakeBridge>, run: (fn: string, ...args: unknown[]) => Promise<unknown>, abort: (id: number) => void } {
    const bridge = fakeBridge()
    stand(bridge).api.provide(CODE, implementation)
    const entry = bridge.provided[0] as Provided
    return { bridge, run: async (fn, ...args) => await entry.dispatch(7, fn, 2, 5000, args), abort: entry.abort }
  }

  it('runs it with a context of the depth, the deadline, a signal, a use bound to the call, a progress and a prove, then the arguments, and answers its value', async () => {
    const seen: unknown[] = []
    const { run } = provideOne({ getBalance: (context: Record<string, unknown>, address: string) => { seen.push(Object.keys(context).sort(), context.depth, context.deadlineAt, context.signal instanceof AbortSignal, Object.isFrozen(context), address); return '0x1' } })
    await expect(run('getBalance', '0xabc')).resolves.toEqual({ ok: true, value: '0x1' })
    expect(seen).toEqual([['deadlineAt', 'depth', 'progress', 'prove', 'signal', 'use'], 2, 5000, true, true, '0xabc'])
  })

  it('hands a progress that returns nothing and never throws, whatever it is given', async () => {
    const { run } = provideOne({ getBalance: (context: { progress: (...args: unknown[]) => unknown }) => [context.progress('asking a node', 0.5), context.progress(), context.progress(7, 'x'), context.progress('x'.repeat(500))] })
    await expect(run('getBalance')).resolves.toEqual({ ok: true, value: [undefined, undefined, undefined, undefined] })
  })

  it('carries a line to the bridge with the id of the call it is made in, as text and a number alone, and cut before it crosses', async () => {
    const { bridge, run } = provideOne({
      getBalance: (context: { progress: (...args: unknown[]) => unknown }) => {
        context.progress('asking a node', 0.5)
        context.progress('no fraction')
        context.progress('odd fraction', '0.5')
        context.progress({ toString: () => 'object' }, 0.2)
        context.progress(undefined)
        context.progress('y'.repeat(100_000))
      }
    })
    await run('getBalance')
    expect(bridge.lines).toEqual([[7, 'asking a node', 0.5], [7, 'no fraction', undefined], [7, 'odd fraction', undefined], [7, 'y'.repeat(1024), undefined]])
  })

  it('lets a bridge that throws, or one that returns something, change nothing the integration sees', async () => {
    const bridge = fakeBridge()
    bridge.progress = () => { throw new Error('the channel broke') }
    stand(bridge).api.provide(CODE, { getBalance: (context: { progress: (...args: unknown[]) => unknown }) => context.progress('a line') })
    const entry = bridge.provided[0] as Provided
    await expect(entry.dispatch(7, 'getBalance', 1, 5000, [])).resolves.toEqual({ ok: true, value: undefined })
  })

  it('answers the code of an error it threw, read here before the bridge can drop it, whether it threw or rejected', async () => {
    const { run } = provideOne({
      chainId: () => { throw Object.assign(new Error('bad address'), { code: 'invalid' }) },
      getBalance: async () => await Promise.reject(Object.assign(new Error('slow'), { code: 'limit' }))
    })
    await expect(run('chainId')).resolves.toEqual({ ok: false, code: 'invalid', message: 'bad address' })
    await expect(run('getBalance')).resolves.toEqual({ ok: false, code: 'limit', message: 'slow' })
  })

  it('answers unavailable for anything else it threw, including a getter that throws', async () => {
    const hostile = { get code (): string { throw new Error('getter') } }
    const { run } = provideOne({ chainId: () => { throw 'text' }, getBalance: () => { throw hostile } })
    await expect(run('chainId')).resolves.toEqual({ ok: false, code: 'unavailable', message: 'text' })
    await expect(run('getBalance')).resolves.toEqual({ ok: false, code: 'unavailable' })
  })

  it('answers the words of what it threw for the browser\'s log: an error\'s message, or the text itself, cut to the length of a text record, and nothing from a message that is no text or a getter that throws', async () => {
    const hostile = { get message (): string { throw new Error('getter') } }
    const { run } = provideOne({
      chainId: () => { throw Object.assign(new Error('x'.repeat(5_000)), { code: 'denied' }) },
      getBalance: () => { throw hostile },
      getBlock: () => { throw { message: 42, code: 'limit' } },
      getLogs: () => { throw null }
    })
    const cut = await run('chainId') as { ok: boolean, code: string, message: string }
    expect(cut).toMatchObject({ ok: false, code: 'denied' })
    expect(cut.message).toBe('x'.repeat(MAX_FAILURE_DETAIL))
    await expect(run('getBalance')).resolves.toEqual({ ok: false, code: 'unavailable' })
    await expect(run('getBlock')).resolves.toEqual({ ok: false, code: 'limit' })
    await expect(run('getLogs')).resolves.toEqual({ ok: false, code: 'unavailable' })
  })

  it('fires the signal of the call a cancel names, and of no other', async () => {
    let signal: AbortSignal | undefined
    const { run, abort } = provideOne({ chainId: (context: { signal: AbortSignal }) => { signal = context.signal; return new Promise(() => {}) } })
    void run('chainId')
    await Promise.resolve()
    abort(8)
    expect(signal?.aborted).toBe(false)
    abort(7)
    expect(signal?.aborted).toBe(true)
  })

  it('makes the use in its context a call inside this one: its handles carry the call\'s id', async () => {
    const { bridge, run } = provideOne({
      chainId: async (context: { use: Api['use'] }) => {
        const handle = await context.use(CODE)
        return await handle.chainId()
      }
    })
    await expect(run('chainId')).resolves.toEqual({ ok: true, value: 42 })
    expect(bridge.called).toEqual([[CODE, 'chainId', [], 7]])
  })
})

describe('report in the main world', () => {
  interface Says { readonly report: (facts?: unknown, detail?: unknown) => unknown }
  const standing = (): { bridge: ReturnType<typeof fakeBridge>, says: Says } => {
    const bridge = fakeBridge()
    const target: { orivonIntegration?: unknown } = {}
    installHostApi(bridge, target)
    return { bridge, says: target.orivonIntegration as Says }
  }

  it('hands a bounded copy to the bridge, and never throws', () => {
    const { bridge, says } = standing()
    expect(says.report({ count: 3, on: true, word: 'x'.repeat(100) }, 'what I did')).toBeUndefined()
    expect(bridge.reports).toEqual([[{ count: 3, on: true, word: 'x'.repeat(49) }, 'what I did']])
    expect(() => says.report({ get bad (): number { throw new Error('a getter that throws') } })).not.toThrow()
    says.report([1])
    says.report(Object.fromEntries(Array.from({ length: 129 }, (_, i) => [`k${i}`, i])), 4)
    expect(bridge.reports.slice(1)).toEqual([[null, undefined], [null, undefined], [null, null]])
  })
})

describe('condition in the main world', () => {
  interface Says { readonly condition: (id?: unknown, words?: unknown, options?: unknown) => unknown }
  const stood = (bridge = fakeBridge()): { bridge: ReturnType<typeof fakeBridge>, says: Says } => ({ bridge, says: stand(bridge).api as unknown as Says })

  it('hands the bridge the id and the words, or the id alone to clear it, and returns nothing', () => {
    const { bridge, says } = stood()
    expect(says.condition('vaults', 'the operators disagree')).toBeUndefined()
    expect(says.condition('vaults')).toBeUndefined()
    expect(bridge.conditions).toEqual([['vaults', 'the operators disagree'], ['vaults', undefined]])
  })

  it('hands the bridge the mark of a standing report only for `{ standing: true }`, whatever else the third argument is', () => {
    const { bridge, says } = stood()
    says.condition('client', 'down', { standing: true })
    says.condition('client', 'down', { standing: false })
    says.condition('client', 'down', { standing: 'yes' })
    says.condition('client', 'down', 'standing')
    says.condition('client', 'down', null)
    says.condition('client', 'down', { get standing (): boolean { throw new Error('a getter that throws') } })
    expect(bridge.conditions).toEqual([['client', 'down', true], ['client', 'down'], ['client', 'down'], ['client', 'down'], ['client', 'down'], ['client', 'down']])
  })

  it('sends an id that is no text, and words that are given and are no text, as the empty text, which the browser drops and logs', () => {
    const { bridge, says } = stood()
    says.condition(7, 'words')
    says.condition(undefined)
    says.condition({ toString: () => 'vaults' }, 'words')
    says.condition('vaults', null)
    says.condition('vaults', { toString: () => 'words' })
    expect(bridge.conditions).toEqual([['', 'words'], ['', undefined], ['', 'words'], ['vaults', ''], ['vaults', '']])
  })

  it('cuts an id to 64 characters and words to 1,024 before they cross, so a huge string never does', () => {
    const { bridge, says } = stood()
    says.condition('a'.repeat(100_000), 'y'.repeat(100_000))
    expect(bridge.conditions).toEqual([['a'.repeat(64), 'y'.repeat(1024)]])
  })

  it('never throws, whatever the bridge does', () => {
    const bridge = fakeBridge()
    bridge.condition = () => { throw new Error('the channel broke') }
    const { says } = stood(bridge)
    expect(() => says.condition('vaults', 'words')).not.toThrow()
  })
})

describe('refusal in the main world', () => {
  interface Refuses { readonly refusal: (reason?: unknown) => Error }
  function provideOne (implementation: (refusal: Refuses['refusal']) => Record<string, unknown>): { run: (fn: string) => Promise<unknown>, pull: (id: number) => Promise<unknown> } {
    const bridge = fakeBridge()
    const api = stand(bridge).api as unknown as Api & Refuses
    api.provide(CODE, implementation(api.refusal))
    const entry = bridge.provided[0] as Provided
    return { run: async (fn) => await entry.dispatch(7, fn, 1, 5000, []), pull: entry.pull }
  }

  it('makes a real error that carries invalid and the reason, for a function to throw', () => {
    const { refusal } = stand().api as unknown as Refuses
    const error = refusal('the explorer rejected the transaction')
    expect(error instanceof Error).toBe(true)
    expect(error).toMatchObject({ name: 'OrivonError', code: 'invalid', message: 'the explorer rejected the transaction' })
  })

  it('reads a reason that is not text as empty, cuts a long one, and never throws', () => {
    const { refusal } = stand().api as unknown as Refuses
    for (const reason of [undefined, null, 7, {}, ['no']]) expect(refusal(reason).message, JSON.stringify(reason)).toBe('')
    expect(refusal('r'.repeat(10_000)).message).toHaveLength(2048)
  })

  it('answers a function that threw it as declined, with the reason as the words for the log', async () => {
    const { run } = provideOne((refusal) => ({ chainId: () => { throw refusal('no such chain') }, getBalance: async () => await Promise.reject(refusal('not that address')) }))
    await expect(run('chainId')).resolves.toEqual({ ok: false, code: 'invalid', refused: true, message: 'no such chain' })
    await expect(run('getBalance')).resolves.toEqual({ ok: false, code: 'invalid', refused: true, message: 'not that address' })
  })

  it('does not take an error that only carries the code for a refusal, nor one that only looks like one made here', async () => {
    const { run } = provideOne((refusal) => ({
      chainId: () => { throw Object.assign(new Error('bad address'), { code: 'invalid' }) },
      getBalance: () => { throw { ...refusal('copied'), refused: true } },
      getCode: () => { throw Object.assign(Object.create(refusal('prototype')), { message: 'inherited' }) }
    }))
    await expect(run('chainId')).resolves.toEqual({ ok: false, code: 'invalid', message: 'bad address' })
    expect(await run('getBalance')).not.toHaveProperty('refused')
    expect(await run('getCode')).not.toHaveProperty('refused')
  })

  it('answers the read of a stream that threw it as declined, and any other error as the code it carries', async () => {
    const { run, pull } = provideOne((refusal) => ({
      getBalance: async function * () { throw refusal('no') },
      getCode: async function * () { throw Object.assign(new Error('x'), { code: 'invalid' }) }
    }))
    await expect(run('getBalance')).resolves.toEqual({ ok: true, stream: true })
    await expect(pull(7)).resolves.toEqual({ ok: false, code: 'invalid', refused: true })
    await expect(run('getCode')).resolves.toEqual({ ok: true, stream: true })
    await expect(pull(7)).resolves.toEqual({ ok: false, code: 'invalid' })
  })
})

describe('use', () => {
  it('answers one handle for one code and a frozen list for a list, null for a code nothing granted', async () => {
    const bridge = fakeBridge()
    const { api } = stand(bridge)
    const handle = await api.use(CODE)
    expect(handle.code).toBe(CODE)
    expect(Object.isFrozen(handle)).toBe(true)
    expect(Object.keys(handle).sort()).toEqual(['chainId', 'code', 'getBalance'])
    const list = await api.use([CODE, 'BTC_NET_0_1'], { groups: ['read'] })
    expect(Object.isFrozen(list)).toBe(true)
    expect(list[1]).toBeNull()
    expect(bridge.used.at(-1)).toEqual([[CODE, 'BTC_NET_0_1'], ['read']])
    await handle.getBalance('0xabc')
    expect(bridge.called).toEqual([[CODE, 'getBalance', ['0xabc'], undefined]])
  })

  it('rejects a malformed request as invalid before it asks, and a refusal of the browser as a real Error carrying its code', async () => {
    const bridge = fakeBridge()
    const { api } = stand(bridge)
    await expect(api.use(5)).rejects.toMatchObject({ code: 'invalid' })
    await expect(api.use([CODE, 5])).rejects.toMatchObject({ code: 'invalid' })
    await expect(api.use(CODE, 'x')).rejects.toMatchObject({ code: 'invalid' })
    await expect(api.use(CODE, { groups: 'read' })).rejects.toMatchObject({ code: 'invalid' })
    expect(bridge.used).toEqual([])
    bridge.use = async () => await Promise.reject({ name: 'OrivonError', message: 'no', code: 'denied' })
    const error = await api.use(CODE).catch((caught: unknown) => caught)
    expect(error instanceof Error).toBe(true)
    expect(error).toMatchObject({ name: 'OrivonError', code: 'denied' })
  })

  it('keeps the budget reason on the error a refused call rejects with, and gives any other refusal none', async () => {
    const bridge = fakeBridge()
    const { api } = stand(bridge)
    const handle = await api.use(CODE)
    bridge.callCode = async () => await Promise.reject({ name: 'OrivonError', message: 'spent', code: 'limit', platformCode: 'budget' })
    await expect(handle.getBalance('0xabc')).rejects.toMatchObject({ name: 'OrivonError', code: 'limit', platformCode: 'budget' })
    bridge.callCode = async () => await Promise.reject({ name: 'OrivonError', message: 'busy', code: 'limit' })
    const held = await handle.getBalance('0xabc').catch((caught: unknown) => caught)
    expect(held).toMatchObject({ code: 'limit' })
    expect(held).not.toHaveProperty('platformCode')
  })

  it('rejects a handle call the browser refused with a real Error carrying the code', async () => {
    const bridge = fakeBridge()
    const { api } = stand(bridge)
    const handle = await api.use(CODE)
    bridge.callCode = async () => await Promise.reject({ name: 'OrivonError', message: 'too many', code: 'limit' })
    const error = await handle.chainId().catch((caught: unknown) => caught)
    expect(error instanceof Error).toBe(true)
    expect(error).toMatchObject({ code: 'limit' })
  })

  it('refuses an answer that does not fit what was asked, and a function name that could shadow the handle', async () => {
    const bridge = fakeBridge()
    const { api } = stand(bridge)
    bridge.use = async () => await Promise.resolve([] as never)
    await expect(api.use(CODE)).rejects.toMatchObject({ code: 'unavailable' })
    bridge.use = vi.fn(async () => await Promise.resolve([{ code: CODE, functions: ['code', '__proto__', 'bad name', 'chainId'] }]))
    const handle = await api.use(CODE)
    expect(Object.keys(handle).sort()).toEqual(['chainId', 'code'])
    expect(handle.code).toBe(CODE)
  })
})

describe('limit in the main world', () => {
  interface Limits { readonly limit: (reason?: unknown) => Error, readonly refusal: (reason?: unknown) => Error }
  function provideOne (implementation: (made: Limits) => Record<string, unknown>): { run: (fn: string) => Promise<unknown>, pull: (id: number) => Promise<unknown> } {
    const bridge = fakeBridge()
    const api = stand(bridge).api as unknown as Api & Limits
    api.provide(CODE, implementation(api))
    const entry = bridge.provided[0] as Provided
    return { run: async (fn) => await entry.dispatch(7, fn, 1, 5000, []), pull: entry.pull }
  }

  it('makes a real error that carries limit and the reason, reads a reason that is not text as empty, and never throws', () => {
    const { limit } = stand().api as unknown as Limits
    expect(limit('the space is full')).toMatchObject({ name: 'OrivonError', code: 'limit', message: 'the space is full' })
    for (const reason of [undefined, null, 7, {}, ['no']]) expect(limit(reason).message, JSON.stringify(reason)).toBe('')
    expect(limit('r'.repeat(10_000)).message).toHaveLength(2048)
  })

  it('answers a function that threw it with the mark and the reason as the words for the log, and a refusal without it', async () => {
    const { run } = provideOne(({ limit, refusal }) => ({ chainId: () => { throw limit('the space is full') }, getBalance: async () => await Promise.reject(limit('a turn is taken')), getCode: () => { throw refusal('no') } }))
    await expect(run('chainId')).resolves.toEqual({ ok: false, code: 'limit', limited: true, message: 'the space is full' })
    await expect(run('getBalance')).resolves.toEqual({ ok: false, code: 'limit', limited: true, message: 'a turn is taken' })
    expect(await run('getCode')).not.toHaveProperty('limited')
  })

  it('does not take an error that only carries the code limit for one made here, nor one that only looks like one', async () => {
    const { run } = provideOne(({ limit }) => ({
      chainId: () => { throw Object.assign(new Error('a nested call was over its limit'), { code: 'limit' }) },
      getBalance: () => { throw { ...limit('copied'), limited: true } },
      getCode: () => { throw Object.assign(Object.create(limit('prototype')), { message: 'inherited' }) }
    }))
    await expect(run('chainId')).resolves.toEqual({ ok: false, code: 'limit', message: 'a nested call was over its limit' })
    expect(await run('getBalance')).not.toHaveProperty('limited')
    expect(await run('getCode')).not.toHaveProperty('limited')
  })

  it('answers the read of a stream that threw it with the mark, and any other error as the code it carries', async () => {
    const { run, pull } = provideOne(({ limit }) => ({
      getBalance: async function * () { throw limit('no') },
      getCode: async function * () { throw Object.assign(new Error('x'), { code: 'limit' }) }
    }))
    await expect(run('getBalance')).resolves.toEqual({ ok: true, stream: true })
    await expect(pull(7)).resolves.toEqual({ ok: false, code: 'limit', limited: true })
    await expect(run('getCode')).resolves.toEqual({ ok: true, stream: true })
    await expect(pull(7)).resolves.toEqual({ ok: false, code: 'limit' })
  })
})

describe('unsent in the main world', () => {
  interface Unsents { readonly unsent: (words?: unknown) => Error, readonly refusal: (reason?: unknown) => Error, readonly limit: (reason?: unknown) => Error }
  function provideOne (implementation: (made: Unsents) => Record<string, unknown>): { run: (fn: string) => Promise<unknown> } {
    const bridge = fakeBridge()
    const api = stand(bridge).api as unknown as Api & Unsents
    api.provide(CODE, implementation(api))
    const entry = bridge.provided[0] as Provided
    return { run: async (fn) => await entry.dispatch(7, fn, 1, 5000, []) }
  }

  it('makes a real error that carries unavailable and the words, reads words that are not text as none, and never throws', () => {
    const { unsent } = stand().api as unknown as Unsents
    expect(unsent('nothing was sent')).toMatchObject({ name: 'OrivonError', code: 'unavailable', message: 'nothing was sent' })
    for (const words of [undefined, null, 7, {}, ['no']]) expect(unsent(words).message, JSON.stringify(words)).toBe('the integration could not answer')
    expect(unsent('w'.repeat(10_000)).message).toHaveLength(2048)
  })

  it('answers a function that threw it with the mark and the words, and a refusal or a limit without it', async () => {
    const { run } = provideOne(({ unsent, refusal, limit }) => ({ chainId: () => { throw unsent('nothing was sent') }, getBalance: async () => await Promise.reject(unsent('the node is down')), getCode: () => { throw refusal('no') }, getBlock: () => { throw limit('full') } }))
    await expect(run('chainId')).resolves.toEqual({ ok: false, code: 'unavailable', unsent: true, message: 'nothing was sent', words: 'nothing was sent' })
    await expect(run('getBalance')).resolves.toEqual({ ok: false, code: 'unavailable', unsent: true, message: 'the node is down', words: 'the node is down' })
    expect(await run('getCode')).not.toHaveProperty('unsent')
    expect(await run('getBlock')).not.toHaveProperty('unsent')
  })

  it('does not take an error that only carries the code unavailable for one made here, nor one that only looks like one', async () => {
    const { run } = provideOne(({ unsent }) => ({
      chainId: () => { throw Object.assign(new Error('the node is down'), { code: 'unavailable' }) },
      getBalance: () => { throw { ...unsent('copied'), unsent: true } },
      getCode: () => { throw Object.assign(Object.create(unsent('prototype')), { message: 'inherited' }) }
    }))
    expect(await run('chainId')).not.toHaveProperty('unsent')
    expect(await run('getBalance')).not.toHaveProperty('unsent')
    expect(await run('getCode')).not.toHaveProperty('unsent')
  })
})

describe('the site id in the context of a call, and the site ids onForget is handed', () => {
  it('stands in the context beside the partition when the browser sent one, and the context has no member for a call that was sent none', async () => {
    const bridge = fakeBridge()
    const seen: unknown[] = []
    stand(bridge).api.provide(CODE, { getBalance: (context: Record<string, unknown>) => { seen.push([context.partition, context.siteId, Object.keys(context).includes('siteId')]); return null } })
    const entry = bridge.provided[0] as Provided
    await entry.dispatch(7, 'getBalance', 2, 5000, [], undefined, undefined, 'space-a', 'id-a')
    await entry.dispatch(8, 'getBalance', 2, 5000, [], undefined, undefined, 'space-a')
    await entry.dispatch(9, 'getBalance', 2, 5000, [])
    expect(seen).toEqual([['space-a', 'id-a', true], ['space-a', undefined, false], [undefined, undefined, false]])
  })

  it('leaves out a site id that is not text, whatever the bridge passes', async () => {
    const bridge = fakeBridge()
    const seen: unknown[] = []
    stand(bridge).api.provide(CODE, { getBalance: (context: Record<string, unknown>) => { seen.push(Object.keys(context).includes('siteId')); return null } })
    const entry = bridge.provided[0] as Provided
    await entry.dispatch(7, 'getBalance', 2, 5000, [], undefined, undefined, 'space-a', 7 as unknown as string)
    expect(seen).toEqual([false])
  })

  it('hands a page that registers onForget the site ids as a third argument, and a handler of two arguments hears the same as before', () => {
    const bridge = fakeBridge()
    let registered: ((partitions: readonly string[], cleared: boolean, siteIds: readonly string[]) => unknown) | undefined
    bridge.onForget = (handler) => { registered = handler }
    const api = stand(bridge).api as unknown as { onForget: (handler: unknown) => void }
    const three: unknown[][] = []
    api.onForget((...heard: unknown[]) => { three.push(heard) })
    registered?.(['a'], false, ['id-a'])
    registered?.([], true, [])
    expect(three).toEqual([[['a'], false, ['id-a']], [[], true, []]])

    const two = fakeBridge()
    let registeredTwo: ((partitions: readonly string[], cleared: boolean, siteIds: readonly string[]) => unknown) | undefined
    two.onForget = (handler) => { registeredTwo = handler }
    const heardTwo: unknown[][] = []
    ;(stand(two).api as unknown as { onForget: (handler: unknown) => void }).onForget((partitions: unknown, cleared: unknown) => { heardTwo.push([partitions, cleared]) })
    registeredTwo?.(['a'], false, ['id-a'])
    expect(heardTwo).toEqual([[['a'], false]])
  })

  it('does not call a handler of two arguments for ids alone, which it reads none of, and calls one of three for them', () => {
    const bridge = fakeBridge()
    let registered: ((partitions: readonly string[], cleared: boolean, siteIds: readonly string[]) => unknown) | undefined
    bridge.onForget = (handler) => { registered = handler }
    const two: unknown[][] = []
    ;(stand(bridge).api as unknown as { onForget: (handler: unknown) => void }).onForget((partitions: unknown, cleared: unknown) => { two.push([partitions, cleared]) })
    registered?.([], false, ['id-a'])
    registered?.([], true, [])
    expect(two).toEqual([[[], true]])

    const other = fakeBridge()
    let registeredThree: ((partitions: readonly string[], cleared: boolean, siteIds: readonly string[]) => unknown) | undefined
    other.onForget = (handler) => { registeredThree = handler }
    const three: unknown[][] = []
    ;(stand(other).api as unknown as { onForget: (handler: unknown) => void }).onForget((partitions: unknown, cleared: unknown, siteIds: unknown) => { three.push([partitions, cleared, siteIds]) })
    registeredThree?.([], false, ['id-a'])
    expect(three).toEqual([[[], false, ['id-a']]])
  })
})
