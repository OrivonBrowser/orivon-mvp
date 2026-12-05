import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { USE_LIMITS } from '../../../contracts/index.js'
import { MAX_CALL_DEPTH, topLevel } from '../../../standards/call-context.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { keyedModuleJson, moduleJson } from '../../../standards/tests/module-fixture.js'
import { createCallTracker } from '../call-tracker.js'
import { createStandardRouter, type CodeProvider, type ProviderContext, type ProviderTable } from '../standard-router.js'

const SITE = 'https://bisq.eth'
const NET = 'BTC_NET_0_1'
const NAMES = 'NAMES_0_1'
const ACCESS = 'CRYPTO_ACCESS_0_1'
const BROWSER = 'internal:browser'

const cryptoAccess = OFFICIAL_MODULES.find((module) => module.code === ACCESS) as StandardModule

/** BTC_NET_0_1 whose broadcast group is answered by the core. */
function netWithCoreGroup (): StandardModule {
  const module = moduleJson()
  module.groups.broadcast.coreAnswered = true
  return module as StandardModule
}

function registryOf (...modules: StandardModule[]) {
  return createStandardRegistry(modules)
}

function provider (id: string, answer: (fn: string, args: readonly unknown[], ctx: ProviderContext) => unknown, extra: Partial<CodeProvider> = {}): CodeProvider & { calls: Array<{ code: string, fn: string, ctx: ProviderContext }> } {
  const calls: Array<{ code: string, fn: string, ctx: ProviderContext }> = []
  return {
    id,
    name: id,
    where: 'this computer',
    codes: [NET],
    ...extra,
    calls,
    async call (code, fn, args, ctx) {
      calls.push({ code, fn, ctx })
      return answer(fn, args, ctx)
    }
  }
}

function table (ordered: Record<string, CodeProvider[]>, core: Record<string, CodeProvider[]> = {}, walked?: Record<string, CodeProvider[]>): ProviderTable {
  return {
    providersFor: (code) => ordered[code] ?? [],
    coreFor: (code) => core[code] ?? [],
    ...(walked === undefined ? {} : { walkFor: (code: string) => walked[code] ?? [] })
  }
}

const never = new AbortController().signal

/** NAMES_0_1 as the official module has it: routed by its name argument, with a browser-only function that carries no key. */
function byName (): StandardModule {
  const keyed = keyedModuleJson()
  keyed.keyedBy = { arg: 'name', kind: 'namespace' }
  keyed.functions.resolve.args = [{ name: 'name', type: { kind: 'string', maxLength: 253 } }]
  return keyed as StandardModule
}

function build (providers: ProviderTable, modules: StandardModule[] = [moduleJson() as StandardModule, byName(), cryptoAccess], now: () => number = Date.now) {
  const tracker = createCallTracker({ now })
  const router = createStandardRouter({ registry: registryOf(...modules).asView(), providers, now, tracker })
  return { router, tracker }
}

const useCall = (code: string, fn: string, args: readonly unknown[], caller = SITE, deadlineMs = 10_000, now = Date.now()) =>
  ({ ...topLevel(caller, now, deadlineMs), code, fn, args })

async function code (promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('ordered providers', () => {
  it('asks the first provider in the order and returns its answer', async () => {
    const first = provider('first', () => 7)
    const second = provider('second', () => 9)
    const { router } = build(table({ [NET]: [first, second] }))
    await expect(router.call(useCall(NET, 'getBlockHeight', []), never)).resolves.toBe(7)
    expect(second.calls).toHaveLength(0)
  })

  it('hands the provider the module code, the function and a context of depth, deadline and signal, never the site, the party or the profile', async () => {
    const only = provider('only', () => 7)
    const { router } = build(table({ [NET]: [only] }))
    const call = { ...useCall('BTC_NET_0_1_READONLY', 'getBlockHeight', []), onBehalfOf: 'the load of bisq.eth' }
    await router.call(call, never)
    const ctx = only.calls[0]?.ctx as ProviderContext
    expect(only.calls[0]?.code).toBe(NET)
    expect(Object.keys(ctx).sort()).toEqual(['deadlineAt', 'depth', 'prove', 'signal'])
    expect(ctx).toMatchObject({ depth: 1, deadlineAt: call.deadlineAt })
    expect(ctx.signal).toBeInstanceOf(AbortSignal)
    for (const leaked of ['caller', 'onBehalfOf', 'code', 'fn', 'args']) expect(leaked in ctx).toBe(false)
    expect(JSON.stringify(ctx)).not.toContain('bisq.eth')
  })

  it('goes to the next provider only when the first is unavailable', async () => {
    const down = provider('down', () => { throw fail('unavailable', 'the node is down') })
    const up = provider('up', () => 9)
    const { router } = build(table({ [NET]: [down, up] }))
    await expect(router.call(useCall(NET, 'getBlockHeight', []), never)).resolves.toBe(9)
    expect(down.calls).toHaveLength(1)
  })

  it('treats a provider that throws something that is no OrivonError as unavailable', async () => {
    const broken = provider('broken', () => { throw new TypeError('internal detail /home/x') })
    const up = provider('up', () => 9)
    const { router } = build(table({ [NET]: [broken, up] }))
    await expect(router.call(useCall(NET, 'getBlockHeight', []), never)).resolves.toBe(9)
  })

  it.each(['timeout', 'denied', 'limit', 'invalid'] as const)('does not fall back after %s and passes that code on without the provider\'s words', async (kind) => {
    const refusing = provider('refusing', () => { throw fail(kind, 'detail naming refusing') })
    const spare = provider('spare', () => 9)
    const { router } = build(table({ [NET]: [refusing, spare] }))
    const error = await router.call(useCall(NET, 'getBlockHeight', []), never).catch((caught: Error) => caught)
    expect((error as { code: string }).code).toBe(kind)
    expect((error as Error).message).not.toContain('refusing')
    expect(spare.calls).toHaveLength(0)
  })

  it('reads any other code a provider throws as unavailable, so the next provider is asked', async () => {
    const odd = provider('odd', () => { throw fail('internal', 'a fault in odd') })
    const up = provider('up', () => 9)
    const { router } = build(table({ [NET]: [odd, up] }))
    await expect(router.call(useCall(NET, 'getBlockHeight', []), never)).resolves.toBe(9)
  })

  it('is unavailable when every provider is, or there is none, saying the same in both cases', async () => {
    const down = provider('down', () => { throw fail('unavailable', 'x') })
    const none = build(table({}))
    const all = build(table({ [NET]: [down, down] }))
    const noneError = await none.router.call(useCall(NET, 'getBlockHeight', []), never).catch((caught: Error) => caught)
    const allError = await all.router.call(useCall(NET, 'getBlockHeight', []), never).catch((caught: Error) => caught)
    expect((noneError as { code: string }).code).toBe('unavailable')
    expect((allError as Error).message).toBe((noneError as Error).message)
  })

  it('skips a provider in the table that does not declare the code', async () => {
    const stray = provider('stray', () => 1, { codes: ['ETH_NET_0_1'] })
    const { router } = build(table({ [NET]: [stray] }))
    expect(await code(router.call(useCall(NET, 'getBlockHeight', []), never))).toBe('unavailable')
    expect(stray.calls).toHaveLength(0)
  })

  it('refuses an unknown code and a function the code does not have', async () => {
    const { router } = build(table({ [NET]: [provider('p', () => 1)] }))
    expect(await code(router.call(useCall('XMR_0_1', 'x', []), never))).toBe('unavailable')
    expect(await code(router.call(useCall(NET, 'nope', []), never))).toBe('invalid')
  })

  it('refuses arguments that break the declared shape before any provider hears of them', async () => {
    const only = provider('only', () => [])
    const { router } = build(table({ [NET]: [only] }))
    expect(await code(router.call(useCall(NET, 'getUTXOs', ['not hex']), never))).toBe('invalid')
    expect(only.calls).toHaveLength(0)
  })

  it('refuses an answer that breaks the declared shape without trying the next provider', async () => {
    const wrong = provider('wrong', () => 'a string for a height')
    const spare = provider('spare', () => 9)
    const { router } = build(table({ [NET]: [wrong, spare] }))
    expect(await code(router.call(useCall(NET, 'getBlockHeight', []), never))).toBe('invalid')
    expect(spare.calls).toHaveLength(0)
  })

  it('answers hasProvider from the table alone', () => {
    const { router } = build(table({ [NET]: [provider('p', () => 1)] }))
    expect(router.hasProvider(NET, SITE)).toBe(true)
    expect(router.hasProvider('BTC_NET_0_1_READONLY', SITE)).toBe(true)
    expect(router.hasProvider('XMR_0_1', SITE)).toBe(false)
    expect(router.hasProvider('ETH_NET_0_1', SITE)).toBe(false)
  })

  it('counts browser-only groups for an internal principal on the full router, and never on the broker\'s door', () => {
    const internalOnly = keyedModuleJson()
    delete internalOnly.keyedBy
    delete internalOnly.groups.resolve
    delete internalOnly.functions.resolve
    const { router } = build(table({ [NAMES]: [provider('p', () => 1, { codes: [NAMES] })] }), [internalOnly as StandardModule])
    expect(router.hasProvider(NAMES, BROWSER)).toBe(true)
    expect(router.hasProvider(NAMES, SITE)).toBe(false)
    expect(router.forBroker.hasProvider(NAMES, BROWSER)).toBe(false)
  })
})

describe('depth and deadline', () => {
  it('refuses a chain deeper than the limit with limit, before any provider', async () => {
    const only = provider('only', () => 7)
    const { router } = build(table({ [NET]: [only] }))
    const call = { ...useCall(NET, 'getBlockHeight', []), depth: MAX_CALL_DEPTH + 1 }
    expect(await code(router.call(call, never))).toBe('limit')
    expect(await code(router.call({ ...call, depth: MAX_CALL_DEPTH }, never))).toBe('resolved')
    expect(only.calls).toHaveLength(1)
  })

  it('refuses a call with no time left with timeout, before any provider', async () => {
    const only = provider('only', () => 7)
    const { router } = build(table({ [NET]: [only] }))
    const call = { ...useCall(NET, 'getBlockHeight', []), deadlineAt: Date.now() }
    expect(await code(router.call(call, never))).toBe('timeout')
    expect(only.calls).toHaveLength(0)
  })

  it('times out a provider that outlives the deadline, aborts its signal, and does not try the next', async () => {
    const slow = provider('slow', () => new Promise(() => {}))
    const spare = provider('spare', () => 9)
    const { router, tracker } = build(table({ [NET]: [slow, spare] }))
    const settled = code(router.call(useCall(NET, 'getBlockHeight', [], SITE, 5_000), never))
    expect(tracker.list()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(5_001)
    expect(await settled).toBe('timeout')
    expect(slow.calls[0]?.ctx.signal.aborted).toBe(true)
    expect(spare.calls).toHaveLength(0)
    expect(tracker.list()).toHaveLength(0)
  })

  it('gives the next provider only what is left of the deadline', async () => {
    const down = provider('down', async () => {
      await new Promise((resolve) => setTimeout(resolve, 2_000))
      throw fail('unavailable', 'x')
    })
    const up = provider('up', () => 9)
    const { router } = build(table({ [NET]: [down, up] }))
    const call = useCall(NET, 'getBlockHeight', [], SITE, 10_000)
    const settled = router.call(call, never)
    await vi.advanceTimersByTimeAsync(2_001)
    await expect(settled).resolves.toBe(9)
    expect(up.calls[0]?.ctx.deadlineAt).toBe(call.deadlineAt)
  })

  it('stops waiting when the page leaves, and the call ends its tracker entry', async () => {
    const slow = provider('slow', () => new Promise(() => {}))
    const { router, tracker } = build(table({ [NET]: [slow] }))
    const left = new AbortController()
    const settled = code(router.call(useCall(NET, 'getBlockHeight', []), left.signal))
    left.abort()
    expect(await settled).toBe('closed')
    expect(slow.calls[0]?.ctx.signal.aborted).toBe(true)
    expect(tracker.list()).toHaveLength(0)
  })

  it('refuses at once when the page had already left', async () => {
    const only = provider('only', () => 7)
    const { router } = build(table({ [NET]: [only] }))
    const left = new AbortController()
    left.abort()
    expect(await code(router.call(useCall(NET, 'getBlockHeight', []), left.signal))).toBe('closed')
    expect(only.calls).toHaveLength(0)
  })
})

describe('a call that names its provider, in a test build with a stand-in in the row\'s place', () => {
  it('asks the row it names, though the stand-in takes its turn in a walk, and walks to the stand-in otherwise', async () => {
    const row = provider('row', () => 'row answer', { codes: [NAMES], keys: ['.fixturens', '.eth'] })
    const standIn = provider('stand-in', () => 'stand-in answer', { codes: [NAMES], keys: ['.eth'] })
    const { router } = build(table({ [NAMES]: [row] }, {}, { [NAMES]: [standIn] }), [moduleJson() as StandardModule, byName()])
    expect(await router.callInternal(BROWSER, NAMES, 'resolve', ['site.fixturens'], { provider: 'row' })).toBe('row answer')
    expect(row.calls).toHaveLength(1)
    expect(await router.callInternal(BROWSER, NAMES, 'resolve', ['a.eth'], { provider: 'stand-in' })).toBe('stand-in answer')
    expect(await router.callInternal(BROWSER, NAMES, 'resolve', ['a.eth'], {})).toBe('stand-in answer')
    expect(row.calls).toHaveLength(1)
  })
})

describe('keyed routing', () => {
  const withNames = (providers: ProviderTable) => build(providers, [moduleJson() as StandardModule, byName()])
  const resolve = (name: string) => useCall(NAMES, 'resolve', [name])
  const serving = (id: string, keys?: readonly string[]) => provider(id, () => `${id} answer`, { codes: [NAMES], ...(keys === undefined ? {} : { keys }) })

  it('picks the providers whose declared keys include the namespace of the name, its last label with a dot', async () => {
    const { router } = withNames(table({ [NAMES]: [serving('sol', ['.sol']), serving('ens', ['.eth'])] }))
    await expect(router.call(resolve('bisq.eth'), never)).resolves.toBe('ens answer')
    await expect(router.call(resolve('pay.sol'), never)).resolves.toBe('sol answer')
  })

  it('reads the namespace in lower case, and a name of one label as its own namespace', async () => {
    const { router } = withNames(table({ [NAMES]: [serving('sol', ['.sol']), serving('ens', ['.eth'])] }))
    await expect(router.call(resolve('Bisq.ETH'), never)).resolves.toBe('ens answer')
    await expect(router.call(resolve('eth'), never)).resolves.toBe('ens answer')
  })

  it('falls back among the providers of the namespace only', async () => {
    const down = provider('down', () => { throw fail('unavailable', 'x') }, { codes: [NAMES], keys: ['.eth'] })
    const unrelated = serving('unrelated', ['.sol'])
    const { router } = withNames(table({ [NAMES]: [down, unrelated, serving('both', ['.eth', '.sol'])] }))
    await expect(router.call(resolve('bisq.eth'), never)).resolves.toBe('both answer')
    expect(unrelated.calls).toHaveLength(0)
  })

  it('is unavailable for a namespace no provider declares', async () => {
    const { router } = withNames(table({ [NAMES]: [serving('ens', ['.eth'])] }))
    expect(await code(router.call(resolve('pay.sol'), never))).toBe('unavailable')
  })

  it('serves a provider with no declared keys for every key', async () => {
    const { router } = withNames(table({ [NAMES]: [serving('open')] }))
    await expect(router.call(resolve('pay.sol'), never)).resolves.toBe('open answer')
  })

  it('ignores one trailing dot of a fully qualified name', async () => {
    const { router } = withNames(table({ [NAMES]: [serving('sol', ['.sol']), serving('ens', ['.eth']), serving('open')] }))
    await expect(router.call(resolve('bisq.eth.'), never)).resolves.toBe('ens answer')
  })

  it.each(['', '.', 'bisq..'])('refuses the name %j, which has no last label, as invalid and asks no provider', async (name) => {
    const open = serving('open')
    const { router, tracker } = withNames(table({ [NAMES]: [open] }))
    expect(await code(router.call(resolve(name), never))).toBe('invalid')
    expect(open.calls).toHaveLength(0)
    expect(tracker.list()).toEqual([])
  })

  it('routes a function that carries no key by the order alone', async () => {
    const sorter = provider('sorter', () => true, { codes: [NAMES], keys: ['.sol'] })
    const { router } = withNames(table({ [NAMES]: [sorter] }))
    await expect(router.callInternal(BROWSER, NAMES, 'reorder', [['a']], {})).resolves.toBe(true)
  })

  it('ignores declared keys on a code that is not keyed', async () => {
    const odd = provider('odd', () => 7, { keys: ['anything'] })
    const { router } = build(table({ [NET]: [odd] }))
    await expect(router.call(useCall(NET, 'getBlockHeight', []), never)).resolves.toBe(7)
  })
})

describe('core-answered and browser-only', () => {
  it('sends a coreAnswered code to the registered core providers only, never to an integration', async () => {
    const integration = provider('integration', () => [], { codes: [ACCESS] })
    const core = provider('core', () => ['BTC_NET_0_1'], { codes: [ACCESS] })
    const { router } = build(table({ [ACCESS]: [integration] }, { [ACCESS]: [core] }))
    await expect(router.call(useCall(ACCESS, 'supported', []), never)).resolves.toEqual(['BTC_NET_0_1'])
    expect(integration.calls).toHaveLength(0)
  })

  it('is unavailable when only an integration offers a coreAnswered code', async () => {
    const integration = provider('integration', () => [], { codes: [ACCESS] })
    const { router } = build(table({ [ACCESS]: [integration] }))
    expect(await code(router.call(useCall(ACCESS, 'supported', []), never))).toBe('unavailable')
    expect(router.hasProvider(ACCESS, SITE)).toBe(false)
  })

  it('answers a coreAnswered group by core providers and the module\'s other groups by the person\'s order', async () => {
    const integration = provider('integration', () => 1, { codes: [NET] })
    const core = provider('core', () => 'core', { codes: [NET] })
    const { router } = build(table({ [NET]: [integration] }, { [NET]: [core] }), [netWithCoreGroup()])
    const signed = new Uint8Array([1])
    await expect(router.call(useCall(NET, 'broadcastTransaction', [signed]), never)).resolves.toBe('core')
    await expect(router.call(useCall(NET, 'getBlockHeight', []), never)).resolves.toBe(1)
  })

  it('counts no stand-in for a coreAnswered code, since the router asks it of none', async () => {
    const standIn = provider('stand-in', () => ['BTC_NET_0_1'], { codes: [ACCESS] })
    const { router } = build(table({}, {}, { [ACCESS]: [standIn] }))
    expect(await code(router.call(useCall(ACCESS, 'supported', []), never))).toBe('unavailable')
    expect(router.hasProvider(ACCESS, SITE)).toBe(false)
    expect(standIn.calls).toHaveLength(0)
  })

  it('counts a stand-in for the groups the router asks it of, though a coreAnswered group of the code is answered by the core alone', async () => {
    const standIn = provider('stand-in', () => 1)
    const { router } = build(table({}, {}, { [NET]: [standIn] }), [netWithCoreGroup()])
    expect(router.hasProvider(NET, SITE)).toBe(true)
    await expect(router.call(useCall(NET, 'getBlockHeight', []), never)).resolves.toBe(1)
    expect(await code(router.call(useCall(NET, 'broadcastTransaction', [new Uint8Array([1])]), never))).toBe('unavailable')
  })

  it('refuses a browser-only function to every caller of call, even one named like an internal principal', async () => {
    const only = provider('only', () => true, { codes: [NAMES] })
    const { router } = build(table({ [NAMES]: [only] }))
    for (const caller of [SITE, integrationPrincipal('https://node.example', 'main') ?? '', BROWSER, 'internal:verifier', 'internal:wallet', 'internal:payments']) {
      expect(await code(router.call(useCall(NAMES, 'reorder', [['a']], caller), never))).toBe('denied')
    }
    expect(only.calls).toHaveLength(0)
  })

  it('counts a provider for the groups a site may use, though another group of the code is browser-only', () => {
    const { router } = build(table({ [NAMES]: [provider('p', () => 1, { codes: [NAMES] })] }))
    expect(router.hasProvider(NAMES, SITE)).toBe(true)
  })
})

describe('internal calls', () => {
  it('lets an internal principal call a browser-only function, with the function\'s own deadline and no grant', async () => {
    const only = provider('only', () => true, { codes: [NAMES] })
    const { router } = build(table({ [NAMES]: [only] }))
    await expect(router.callInternal(BROWSER, NAMES, 'reorder', [['a']], {})).resolves.toBe(true)
    expect(only.calls[0]?.ctx).toMatchObject({ depth: 1 })
    expect(only.calls[0]?.ctx.deadlineAt).toBe(Date.now() + 1000)
  })

  it('refuses a principal that is not on the internal list', async () => {
    const only = provider('only', () => 7)
    const { router } = build(table({ [NET]: [only] }))
    for (const caller of [SITE, 'internal:nobody', 'internal:browser2', 'integration:https://a.example#x']) {
      expect(await code(router.callInternal(caller, NET, 'getBlockHeight', [], {}))).toBe('denied')
    }
    expect(only.calls).toHaveLength(0)
  })

  it('keeps whom the call serves for the status line, and tells the provider neither it nor the principal', async () => {
    let finish: (value: unknown) => void = () => {}
    const only = provider('only', () => new Promise((resolve) => { finish = resolve }))
    const { router, tracker } = build(table({ [NET]: [only] }))
    const settled = router.callInternal('internal:verifier', NET, 'getBlockHeight', [], { onBehalfOf: 'the load of bisq.eth' })
    await vi.advanceTimersByTimeAsync(0)
    expect(tracker.list()).toMatchObject([{ caller: 'internal:verifier', onBehalfOf: 'the load of bisq.eth' }])
    expect(Object.keys(only.calls[0]?.ctx ?? {}).sort()).toEqual(['deadlineAt', 'depth', 'prove', 'signal'])
    finish(7)
    await settled
  })

  it('calls only the named provider, and does not fall back from it', async () => {
    const first = provider('first', () => 1)
    const chosen = provider('chosen', () => { throw fail('unavailable', 'x') })
    const spare = provider('spare', () => 3)
    const { router } = build(table({ [NET]: [first, chosen, spare] }))
    expect(await code(router.callInternal(BROWSER, NET, 'getBlockHeight', [], { provider: 'chosen' }))).toBe('unavailable')
    expect(first.calls).toHaveLength(0)
    expect(spare.calls).toHaveLength(0)
    const fine = provider('fine', () => 4)
    const second = build(table({ [NET]: [first, fine] }))
    await expect(second.router.callInternal(BROWSER, NET, 'getBlockHeight', [], { provider: 'fine' })).resolves.toBe(4)
  })

  it('is unavailable for a named provider that is not in the table for the code', async () => {
    const first = provider('first', () => 1)
    const { router } = build(table({ [NET]: [first] }))
    expect(await code(router.callInternal(BROWSER, NET, 'getBlockHeight', [], { provider: 'ghost' }))).toBe('unavailable')
  })

  it('still sends a coreAnswered code to core providers when one is named', async () => {
    const integration = provider('integration', () => [], { codes: [ACCESS] })
    const { router } = build(table({ [ACCESS]: [integration] }))
    expect(await code(router.callInternal(BROWSER, ACCESS, 'supported', [], { provider: 'integration' }))).toBe('unavailable')
  })

  it('checks the shape of the arguments and of the answer, as a page\'s call is', async () => {
    const only = provider('only', () => 'wrong')
    const { router } = build(table({ [NET]: [only] }))
    expect(await code(router.callInternal(BROWSER, NET, 'getUTXOs', ['not hex'], {}))).toBe('invalid')
    expect(await code(router.callInternal(BROWSER, NET, 'getBlockHeight', [], {}))).toBe('invalid')
  })

  it('nests under a parent context: one deeper, less of the deadline, and refused past the depth limit', async () => {
    const only = provider('only', () => 7)
    const { router } = build(table({ [NET]: [only] }))
    const parent = { ...topLevel(SITE, Date.now(), 10_000, 'the load of bisq.eth') }
    await router.callInternal(BROWSER, NET, 'getBlockHeight', [], { parent })
    expect(only.calls[0]?.ctx.depth).toBe(2)
    expect(only.calls[0]?.ctx.deadlineAt).toBeLessThan(parent.deadlineAt)
    expect(await code(router.callInternal(BROWSER, NET, 'getBlockHeight', [], { parent: { ...parent, depth: MAX_CALL_DEPTH } }))).toBe('limit')
  })

  it('lets a provider call on, passing the context it was handed: the party and one more level reach the tracker and the next provider', async () => {
    let finish: (value: unknown) => void = () => {}
    const inner = provider('inner', () => new Promise((resolve) => { finish = resolve }))
    let router: ReturnType<typeof build>['router'] | undefined
    const outer = provider('outer', (_fn, _args, ctx) => router?.callInternal(BROWSER, NET, 'getBlockHeight', [], { parent: ctx, provider: 'inner' }))
    const built = build(table({ [NET]: [outer, inner] }))
    router = built.router
    const settled = built.router.call({ ...useCall(NET, 'getBlockHeight', []), onBehalfOf: 'the load of bisq.eth' }, never)
    await vi.advanceTimersByTimeAsync(0)
    expect(inner.calls[0]?.ctx.depth).toBe(2)
    expect(built.tracker.list()).toMatchObject([
      { caller: SITE, onBehalfOf: 'the load of bisq.eth' },
      { caller: BROWSER, onBehalfOf: 'the load of bisq.eth' }
    ])
    finish(7)
    await expect(settled).resolves.toBe(7)
  })

  it('refuses a provider context the router did not hand out as a parent', async () => {
    const only = provider('only', () => 7)
    const { router } = build(table({ [NET]: [only] }))
    const forged: ProviderContext = { depth: 1, deadlineAt: Date.now() + 10_000, signal: never }
    expect(await code(router.callInternal(BROWSER, NET, 'getBlockHeight', [], { parent: forged }))).toBe('invalid')
    expect(only.calls).toHaveLength(0)
  })

  it('refuses a call made from a provider already at the depth limit', async () => {
    const only = provider('only', () => 7)
    const { router } = build(table({ [NET]: [only] }))
    const deepest = { ...topLevel(SITE, Date.now(), 10_000), depth: MAX_CALL_DEPTH }
    expect(await code(router.callInternal(BROWSER, NET, 'getBlockHeight', [], { parent: deepest }))).toBe('limit')
  })

  it('never lets a nested call outlast the function\'s own deadline, whatever its parent has left', async () => {
    const slow = provider('slow', () => new Promise(() => {}), { codes: [NAMES] })
    const { router } = build(table({ [NAMES]: [slow] }))
    const started = Date.now()
    const parent = topLevel(SITE, started, 10_000)
    const settled = code(router.callInternal(BROWSER, NAMES, 'reorder', [['a']], { parent }))
    await vi.advanceTimersByTimeAsync(1_001)
    expect(await settled).toBe('timeout')
    expect(slow.calls[0]?.ctx.deadlineAt).toBe(started + 1_000)
  })

  it('takes the party of the parent when both a parent and onBehalfOf are given', async () => {
    const only = provider('only', () => new Promise(() => {}))
    const { router, tracker } = build(table({ [NET]: [only] }))
    const parent = topLevel(SITE, Date.now(), 10_000, 'the load of bisq.eth')
    void router.callInternal(BROWSER, NET, 'getBlockHeight', [], { parent, onBehalfOf: 'something else' }).catch(() => {})
    await vi.advanceTimersByTimeAsync(0)
    expect(tracker.list()).toMatchObject([{ onBehalfOf: 'the load of bisq.eth' }])
  })

  it('stops when the abort signal given with it fires', async () => {
    const slow = provider('slow', () => new Promise(() => {}))
    const { router } = build(table({ [NET]: [slow] }))
    const stop = new AbortController()
    const settled = code(router.callInternal(BROWSER, NET, 'getBlockHeight', [], { signal: stop.signal }))
    stop.abort()
    expect(await settled).toBe('closed')
  })
})

describe('who a handed context serves', () => {
  it('tells the browser\'s own code the caller and the party of a context the router handed out, and no one else', async () => {
    const only = provider('only', () => 7)
    const { router } = build(table({ [NET]: [only] }))
    await router.call({ ...useCall(NET, 'getBlockHeight', []), onBehalfOf: 'the load of bisq.eth' }, never)
    const ctx = only.calls[0]?.ctx as ProviderContext
    expect(router.partiesOf(ctx)).toEqual({ caller: SITE, onBehalfOf: 'the load of bisq.eth' })
    expect(router.partiesOf({ ...ctx })).toBeUndefined()
    expect('partiesOf' in router.forBroker).toBe(false)
  })

  it('names the browser\'s caller for a call made inside it, and leaves out a party there is none of', async () => {
    const inner = provider('inner', () => 3)
    const outer = provider('outer', () => 1)
    const { router } = build(table({ [NET]: [outer, inner] }))
    await router.callInternal(BROWSER, NET, 'getBlockHeight', [], { provider: 'inner' })
    expect(router.partiesOf(inner.calls[0]?.ctx as ProviderContext)).toEqual({ caller: BROWSER, internal: true })
  })
})

describe('the router the broker is given', () => {
  it('has no way to make an internal call', () => {
    const { router } = build(table({}))
    expect(typeof router.callInternal).toBe('function')
    const forBroker = router.forBroker
    expect(Object.keys(forBroker).sort()).toEqual(['call', 'hasProvider', 'stream'])
    expect('callInternal' in forBroker).toBe(false)
    expect('streamInternal' in forBroker).toBe(false)
    expect(Object.getPrototypeOf(forBroker)).toBe(Object.prototype)
  })

  it('does not count a browser-only group for a caller that names itself internal', () => {
    const { router } = build(table({ [NAMES]: [provider('p', () => 1, { codes: [NAMES] })] }))
    expect(router.forBroker.hasProvider(NAMES, BROWSER)).toBe(router.forBroker.hasProvider(NAMES, SITE))
  })

  it('still refuses a browser-only function when the caller names itself internal', async () => {
    const only = provider('only', () => true, { codes: [NAMES] })
    const { router } = build(table({ [NAMES]: [only] }))
    expect(await code(router.forBroker.call(useCall(NAMES, 'reorder', [['a']], BROWSER), never))).toBe('denied')
  })
})

describe('the tracker', () => {
  it('holds an entry while a call waits, with the module\'s wait words, and ends it when the call settles either way', async () => {
    let finish: (value: unknown) => void = () => {}
    const pending = provider('pending', () => new Promise((resolve) => { finish = resolve }))
    const { router, tracker } = build(table({ [NET]: [pending] }))
    const settled = router.call({ ...useCall(NET, 'getBlockHeight', []), onBehalfOf: 'the load of bisq.eth' }, never)
    await vi.advanceTimersByTimeAsync(0)
    expect(tracker.list()).toMatchObject([{ caller: SITE, onBehalfOf: 'the load of bisq.eth', code: NET, waitWords: 'Asking your Bitcoin node' }])
    finish(5)
    await settled
    expect(tracker.list()).toEqual([])

    const failing = build(table({ [NET]: [provider('f', () => { throw fail('denied', 'x') })] }))
    await code(failing.router.call(useCall(NET, 'getBlockHeight', []), never))
    expect(failing.tracker.list()).toEqual([])
  })

  it('does not track a call refused before it was routed', async () => {
    const { router, tracker } = build(table({ [NET]: [provider('p', () => 1)] }))
    const heard = vi.fn()
    tracker.onChange(heard)
    await code(router.call(useCall(NET, 'getUTXOs', ['not hex']), never))
    expect(heard).not.toHaveBeenCalled()
  })
})

describe('work that outlives the page\'s interest', () => {
  const height = (): ReturnType<typeof useCall> => useCall(NET, 'getBlockHeight', [])

  /** A call the page gives up on at once, which the provider's work does not notice. */
  async function abandon (router: ReturnType<typeof build>['router'], call = height()): Promise<string> {
    const left = new AbortController()
    const settled = code(router.call(call, left.signal))
    left.abort()
    return await settled
  }

  it('counts a call until the provider\'s work ends, so a page that cancels at once cannot hold more than the in-flight limit of provider calls', async () => {
    const stuck = provider('stuck', () => new Promise(() => {}))
    const { router } = build(table({ [NET]: [stuck] }))
    for (let index = 0; index < USE_LIMITS.inFlightPerCode; index++) expect(await abandon(router)).toBe('closed')
    expect(await abandon(router)).toBe('limit')
    expect(stuck.calls).toHaveLength(USE_LIMITS.inFlightPerCode)
  })

  it('frees the slot when the provider\'s work ends, by an answer or by an error', async () => {
    const ends: Array<{ resolve: (value: unknown) => void, reject: (error: unknown) => void }> = []
    const slow = provider('slow', () => new Promise((resolve, reject) => { ends.push({ resolve, reject }) }))
    const { router } = build(table({ [NET]: [slow] }))
    for (let index = 0; index < USE_LIMITS.inFlightPerCode; index++) await abandon(router)
    expect(await abandon(router)).toBe('limit')
    ends[0]?.resolve(7)
    ends[1]?.reject(new Error('late'))
    await vi.advanceTimersByTimeAsync(0)
    expect(await abandon(router)).toBe('closed')
    expect(await abandon(router)).toBe('closed')
    expect(await abandon(router)).toBe('limit')
    expect(slow.calls).toHaveLength(USE_LIMITS.inFlightPerCode + 2)
  })

  it('frees the slot of a provider that never ends one max call length after the call\'s deadline', async () => {
    const stuck = provider('stuck', () => new Promise(() => {}))
    const { router } = build(table({ [NET]: [stuck] }))
    for (let index = 0; index < USE_LIMITS.inFlightPerCode; index++) await abandon(router)
    expect(await abandon(router)).toBe('limit')
    await vi.advanceTimersByTimeAsync(USE_LIMITS.maxCallMs * 2 + 1)
    expect(await abandon(router)).toBe('closed')
  })

  it('counts a call that timed out the same way', async () => {
    const stuck = provider('stuck', () => new Promise(() => {}))
    const { router } = build(table({ [NET]: [stuck] }))
    for (let index = 0; index < USE_LIMITS.inFlightPerCode; index++) {
      const settled = code(router.call(useCall(NET, 'getBlockHeight', [], SITE, 1_000), never))
      await vi.advanceTimersByTimeAsync(1_001)
      expect(await settled).toBe('timeout')
    }
    expect(await code(router.call(useCall(NET, 'getBlockHeight', [], SITE, 1_000), never))).toBe('limit')
  })

  it('counts per principal and per code', async () => {
    const stuck = provider('stuck', () => new Promise(() => {}))
    const names = provider('names', () => null, { codes: [NAMES] })
    const { router } = build(table({ [NET]: [stuck], [NAMES]: [names] }))
    for (let index = 0; index < USE_LIMITS.inFlightPerCode; index++) await abandon(router)
    expect(await abandon(router)).toBe('limit')
    expect(await abandon(router, useCall(NET, 'getBlockHeight', [], 'https://other.example'))).toBe('closed')
    expect(await code(router.call(useCall(NAMES, 'resolve', ['a.eth']), never))).toBe('resolved')
  })

  it('does not count calls that finished: far more than the limit may run one after another', async () => {
    const only = provider('only', () => 7)
    const { router } = build(table({ [NET]: [only] }))
    for (let index = 0; index < 40; index++) await router.call(height(), never)
    expect(only.calls).toHaveLength(40)
  })

  describe('the browser\'s own calls', () => {
    /** An internal call the browser stops waiting for at once, which the provider's work does not notice. */
    function serve (router: ReturnType<typeof build>['router'], principal = 'internal:verifier', onBehalfOf?: string, named?: string): Promise<string> {
      const left = new AbortController()
      const settled = code(router.callInternal(principal, NET, 'getBlockHeight', [], { ...(onBehalfOf !== undefined && { onBehalfOf }), ...(named !== undefined && { provider: named }), signal: left.signal }))
      left.abort()
      return settled
    }

    it('are counted in flight per internal principal and code until the provider\'s work ends, whatever request each one serves', async () => {
      const stuck = provider('stuck', () => new Promise(() => {}))
      const { router } = build(table({ [NET]: [stuck] }))
      for (let index = 0; index < USE_LIMITS.inFlightPerCode; index++) expect(await serve(router, 'internal:verifier', `the load of ${String(index)}.eth`)).toBe('closed')
      expect(await serve(router, 'internal:verifier', 'the load of another.eth')).toBe('limit')
      expect(stuck.calls).toHaveLength(USE_LIMITS.inFlightPerCode)
    })

    it('are counted per named provider, so a provider that hangs does not starve another', async () => {
      const { router } = build(table({ [NET]: [provider('stuck', () => new Promise(() => {})), provider('fine', () => 5)] }))
      for (let index = 0; index < USE_LIMITS.inFlightPerCode; index++) expect(await serve(router, 'internal:verifier', 'the load of a.eth', 'stuck')).toBe('closed')
      expect(await serve(router, 'internal:verifier', 'the load of a.eth', 'stuck')).toBe('limit')
      await expect(router.callInternal('internal:verifier', NET, 'getBlockHeight', [], { onBehalfOf: 'the load of b.eth', provider: 'fine' })).resolves.toBe(5)
    })

    it('count a call that serves no request as well', async () => {
      const stuck = provider('stuck', () => new Promise(() => {}))
      const { router } = build(table({ [NET]: [stuck] }))
      for (let index = 0; index < USE_LIMITS.inFlightPerCode; index++) expect(await serve(router)).toBe('closed')
      expect(await serve(router)).toBe('limit')
      expect(await serve(router, 'internal:verifier', 'the load of bisq.eth')).toBe('limit')
    })

    it('are counted apart from another internal principal\'s, another code\'s and the page\'s', async () => {
      const stuck = provider('stuck', () => new Promise(() => {}))
      const names = provider('names', () => null, { codes: [NAMES] })
      const { router } = build(table({ [NET]: [stuck], [NAMES]: [names] }))
      for (let index = 0; index < USE_LIMITS.inFlightPerCode; index++) await serve(router)
      expect(await serve(router)).toBe('limit')
      expect(await serve(router, BROWSER)).toBe('closed')
      expect(await abandon(router)).toBe('closed')
      expect(await code(router.callInternal('internal:verifier', NAMES, 'resolve', ['a.eth'], {}))).toBe('resolved')
    })

    it('are not used up by a page that fills its own count', async () => {
      const stuck = provider('stuck', () => new Promise(() => {}))
      const { router } = build(table({ [NET]: [stuck] }))
      for (let index = 0; index < USE_LIMITS.inFlightPerCode; index++) await abandon(router)
      expect(await abandon(router)).toBe('limit')
      expect(await serve(router)).toBe('closed')
    })

    it('free the slot when the provider\'s work ends', async () => {
      const ends: Array<(value: unknown) => void> = []
      const slow = provider('slow', () => new Promise((resolve) => { ends.push(resolve) }))
      const { router } = build(table({ [NET]: [slow] }))
      for (let index = 0; index < USE_LIMITS.inFlightPerCode; index++) await serve(router)
      expect(await serve(router)).toBe('limit')
      ends[0]?.(7)
      await vi.advanceTimersByTimeAsync(0)
      expect(await serve(router)).toBe('closed')
      expect(await serve(router)).toBe('limit')
    })

    it('free the slot of a provider that never ends one max call length after the call\'s deadline', async () => {
      const stuck = provider('stuck', () => new Promise(() => {}))
      const { router } = build(table({ [NET]: [stuck] }))
      for (let index = 0; index < USE_LIMITS.inFlightPerCode; index++) await serve(router)
      expect(await serve(router)).toBe('limit')
      await vi.advanceTimersByTimeAsync(USE_LIMITS.maxCallMs * 2 + 1)
      expect(await serve(router)).toBe('closed')
    })

    it('do not hold a slot for calls that finished: far more than the limit may run one after another', async () => {
      const only = provider('only', () => 7)
      const { router } = build(table({ [NET]: [only] }))
      for (let index = 0; index < 40; index++) await router.callInternal('internal:verifier', NET, 'getBlockHeight', [], { onBehalfOf: `the load of ${String(index)}.eth` })
      expect(only.calls).toHaveLength(40)
    })
  })
})

describe('the token buckets', () => {
  it('lets a burst of 64 calls through and refuses the 65th with limit', async () => {
    const only = provider('only', () => 7)
    const { router } = build(table({ [NET]: [only] }))
    for (let index = 0; index < 64; index++) await router.call(useCall(NET, 'getBlockHeight', []), never)
    expect(await code(router.call(useCall(NET, 'getBlockHeight', []), never))).toBe('limit')
    expect(only.calls).toHaveLength(64)
  })

  it('gives the Web3 Score code a burst of 128, the size of a page\'s score lookups, and every other code 64', async () => {
    const score = provider('score', () => ({ provider: null, level: null }), { codes: ['WEB3_SCORE_0_1'] })
    const { router } = build(table({ WEB3_SCORE_0_1: [score] }), [OFFICIAL_MODULES.find((module) => module.code === 'WEB3_SCORE_0_1') as StandardModule])
    for (let index = 0; index < 128; index++) await router.call(useCall('WEB3_SCORE_0_1', 'websiteScore', ['x']), never)
    expect(await code(router.call(useCall('WEB3_SCORE_0_1', 'websiteScore', ['x']), never))).toBe('limit')
    expect(score.calls).toHaveLength(128)
  })

  it('gives the browser\'s own load through a source that runs as a page a burst sized to a load, and a page that asks for the same code 64', async () => {
    const LOAD = 'DATA_GATHERING_0_1'
    const gatherer = provider('gatherer', (fn) => fn === 'read' ? { found: false, bytes: new Uint8Array(0) } : { bytes: new Uint8Array(0), identity: null }, { codes: [LOAD] })
    const { router } = build(table({ [LOAD]: [gatherer] }), [OFFICIAL_MODULES.find((module) => module.code === LOAD) as StandardModule])
    const load = { onBehalfOf: 'load of bisq.eth', provider: 'gatherer' }
    for (let index = 0; index < 1024; index++) await router.callInternal('internal:verifier', LOAD, 'read', ['m1', '/', 0, 1024], load)
    expect(await code(router.callInternal('internal:verifier', LOAD, 'read', ['m1', '/', 0, 1024], load))).toBe('limit')
    expect(gatherer.calls).toHaveLength(1024)
    expect(await code(router.callInternal('internal:verifier', LOAD, 'read', ['m1', '/', 0, 1024], { ...load, onBehalfOf: 'load of other.eth' })), 'another load has a bucket of its own').toBe('resolved')
    for (let index = 0; index < 64; index++) expect(await code(router.call(useCall(LOAD, 'fetch', ['arw', 'A'.repeat(43)]), never)), String(index)).not.toBe('limit')
    expect(await code(router.call(useCall(LOAD, 'fetch', ['arw', 'A'.repeat(43)]), never))).toBe('limit')
  })

  it('refills 8 a second', async () => {
    const { router } = build(table({ [NET]: [provider('p', () => 7)] }))
    for (let index = 0; index < 64; index++) await router.call(useCall(NET, 'getBlockHeight', []), never)
    await vi.advanceTimersByTimeAsync(1000)
    for (let index = 0; index < 8; index++) expect(await code(router.call(useCall(NET, 'getBlockHeight', []), never))).toBe('resolved')
    expect(await code(router.call(useCall(NET, 'getBlockHeight', []), never))).toBe('limit')
  })

  it('keeps one bucket per principal and code', async () => {
    const { router } = build(table({ [NET]: [provider('p', () => 7)], [NAMES]: [provider('n', () => null, { codes: [NAMES] })] }))
    for (let index = 0; index < 64; index++) await router.call(useCall(NET, 'getBlockHeight', []), never)
    expect(await code(router.call(useCall(NET, 'getBlockHeight', []), never))).toBe('limit')
    expect(await code(router.call(useCall(NET, 'getBlockHeight', [], 'https://other.example'), never))).toBe('resolved')
    expect(await code(router.call(useCall(NAMES, 'resolve', ['a.eth']), never))).toBe('resolved')
  })

  it('does not meter an internal call that serves no request', async () => {
    const { router } = build(table({ [NET]: [provider('p', () => 7)] }))
    for (let index = 0; index < 100; index++) await router.callInternal(BROWSER, NET, 'getBlockHeight', [], {})
  })

  it('meters an internal call by the request it serves: the 65th for one request is refused and another request still resolves', async () => {
    const { router } = build(table({ [NET]: [provider('p', () => 7)], [NAMES]: [provider('n', () => null, { codes: [NAMES] })] }))
    const serve = (onBehalfOf: string) => router.callInternal('internal:verifier', NAMES, 'resolve', ['a.eth'], { onBehalfOf })
    for (let index = 0; index < 64; index++) await serve('the load of bisq.eth')
    expect(await code(serve('the load of bisq.eth'))).toBe('limit')
    expect(await code(serve('the load of other.eth'))).toBe('resolved')
    expect(await code(router.call(useCall(NAMES, 'resolve', ['a.eth']), never))).toBe('resolved')
  })
})
