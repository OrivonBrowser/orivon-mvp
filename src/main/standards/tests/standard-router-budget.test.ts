// What the router counts of a metered group and when it refuses: over the real broker half (a code-grant ledger, the day's count and the
// capability that opens a budget), a fixture module that meters tokens, and providers the test writes by hand.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createUseCapability } from '../../../broker/capabilities/use.js'
import { fail } from '../../../broker/errors.js'
import { CodeGrantLedger } from '../../../broker/grants/code-grant-ledger.js'
import { DEFAULT_DAILY_BUDGET } from '../../../broker/grants/code-grant-storage.js'
import type { CodeGrantStorage, PersistedCodeGrant } from '../../../broker/grants/code-grant-storage.js'
import { MeterLedger } from '../../../broker/grants/meter-ledger.js'
import type { MeterRow, MeterStorage } from '../../../broker/grants/meter-storage.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { BUDGET_REASON } from '../../../contracts/index.js'
import { topLevel } from '../../../standards/call-context.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { meteredModuleJson, moduleJson } from '../../../standards/tests/module-fixture.js'
import { createStandardRouter, type CodeProvider, type ProviderContext, type ProviderTable } from '../standard-router.js'

const CODE = 'TOKENS_0_1@tokens.eth'
const SITE = 'https://bisq.eth'
const ASSISTANT = integrationPrincipal(SITE, 'assistant') ?? ''
const BROWSER = 'internal:browser'
const never = new AbortController().signal
const REQUEST = { prompt: 'hi', maxOutputTokens: 500 }
const MORNING = (): number => new Date(2026, 10, 6, 10).getTime()

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(MORNING()) })
afterEach(() => { vi.useRealTimers() })

const flush = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }

async function codeOf (promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

const used = (tokens: number) => ({ inputTokens: tokens - Math.floor(tokens / 2), outputTokens: Math.floor(tokens / 2) })
const gate = () => {
  let open: () => void = () => {}
  const opened = new Promise<void>((resolve) => { open = resolve })
  return { opened, open }
}

type Handlers = Readonly<Record<string, (args: readonly unknown[], ctx: ProviderContext) => unknown>>

function provider (id: string, handlers: Handlers): CodeProvider & { asked: string[] } {
  const asked: string[] = []
  return {
    id,
    name: id,
    where: 'this computer',
    codes: [CODE],
    asked,
    async call (_code, fn, args, ctx) {
      asked.push(fn)
      const handler = handlers[fn]
      if (handler === undefined) throw fail('unavailable', 'no such function here')
      return handler(args, ctx) as never
    }
  }
}

const table = (...ordered: CodeProvider[]): ProviderTable => ({ providersFor: (code) => code === CODE ? ordered : [], coreFor: () => [] })

function memoryGrants (): CodeGrantStorage {
  const files = new Map<string, readonly PersistedCodeGrant[]>()
  return { read: (principal) => files.get(principal), write: (principal, rows) => { files.set(principal, rows) }, delete: (principal) => { files.delete(principal) }, listPrincipals: () => [...files.keys()] }
}

function memoryMeter (): MeterStorage {
  const files = new Map<string, readonly MeterRow[]>()
  return { read: (principal) => files.get(principal), write: (principal, rows) => { files.set(principal, rows) }, delete: (principal) => { files.delete(principal) }, listPrincipals: () => [...files.keys()] }
}

interface Disks { grants: CodeGrantStorage, meter: MeterStorage }

/** The browser half as main wires it, with `budget` granted to the site and to the site's integration, over providers in order. */
function build (providers: CodeProvider[], over: { budget?: number, disks?: Disks, wired?: boolean, module?: Record<string, any> } = {}) {
  const disks = over.disks ?? { grants: memoryGrants(), meter: memoryMeter() }
  const meter = new MeterLedger({ storage: disks.meter, now: Date.now })
  const grants = new CodeGrantLedger({ storage: disks.grants, now: Date.now, onForget: (principal) => { meter.forget(principal) } })
  const registry = createStandardRegistry([(over.module ?? meteredModuleJson()) as StandardModule, moduleJson() as StandardModule])
  const use = createUseCapability({ ledger: grants, standards: registry, now: Date.now, canonical: (origin) => origin, meter })
  if (over.budget !== undefined) {
    const answer = { decision: 'remembered' as const, groups: [{ code: CODE, groups: ['spend'], budgets: { spend: over.budget } }] }
    use.grant(SITE, use.plan(SITE, [CODE]), answer)
    use.grantPrincipal(ASSISTANT, use.plan(SITE, [CODE]), answer, { askedAtInstall: true })
  }
  const router = createStandardRouter({ registry: registry.asView(), providers: table(...providers), now: Date.now, ...(over.wired === false ? {} : { budgets: () => use.budgets }) })
  return { router, use, meter, grants, disks, usedBy: (principal: string) => meter.used(principal, CODE, 'spend') }
}

const call = (fn: string, args: readonly unknown[], caller: string = SITE) => ({ ...topLevel(caller, Date.now(), 20_000), code: CODE, fn, args })

describe('a call of a metered function: what it counts as', () => {
  it('counts the tokens the provider reports', async () => {
    const built = build([provider('p', { answer: () => ({ text: 'ok', usage: used(150) }) })], { budget: 1000 })
    await built.router.forBroker.call(call('answer', [REQUEST]), never)
    expect(built.usedBy(SITE)).toBe(150)
  })

  it('counts the bound of the request when the provider reports nothing', async () => {
    const built = build([provider('p', { answer: () => ({ text: 'ok' }) })], { budget: 100_000 })
    await built.router.forBroker.call(call('answer', [REQUEST]), never)
    expect(built.usedBy(SITE)).toBe(500)
  })

  it('counts what the meter states when the request has no bound', async () => {
    const built = build([provider('p', { answer: () => ({ text: 'ok' }) })], { budget: 100_000 })
    await built.router.forBroker.call(call('answer', [{ prompt: 'hi' }]), never)
    expect(built.usedBy(SITE)).toBe(4000)
  })

  it('counts the bound when the usage is malformed, and the call fails invalid', async () => {
    const built = build([provider('p', { answer: () => ({ text: 'ok', usage: { inputTokens: -5, outputTokens: 'many' } }) })], { budget: 100_000 })
    expect(await codeOf(built.router.forBroker.call(call('answer', [REQUEST]), never))).toBe('invalid')
    expect(built.usedBy(SITE)).toBe(500)
  })

  it('counts only the provider that answered when the first one could not', async () => {
    const down = provider('down', { answer: () => { throw fail('unavailable', 'down') } })
    const built = build([down, provider('p', { answer: () => ({ text: 'ok', usage: used(40) }) })], { budget: 1000 })
    await built.router.forBroker.call(call('answer', [REQUEST]), never)
    expect(built.usedBy(SITE)).toBe(40)
  })

  it('counts nothing when no provider could answer', async () => {
    const built = build([provider('down', { answer: () => { throw fail('unavailable', 'down') } })], { budget: 1000 })
    expect(await codeOf(built.router.forBroker.call(call('answer', [REQUEST]), never))).toBe('unavailable')
    expect(built.usedBy(SITE)).toBe(0)
  })

  it('counts the bound when the provider runs past the deadline', async () => {
    const built = build([provider('slow', { answer: () => new Promise(() => {}) })], { budget: 100_000 })
    const pending = codeOf(built.router.forBroker.call(call('answer', [REQUEST]), never))
    await vi.advanceTimersByTimeAsync(21_000)
    expect(await pending).toBe('timeout')
    expect(built.usedBy(SITE)).toBe(500)
  })

  it('counts the bound when the asker leaves a call the provider is working on', async () => {
    const asker = new AbortController()
    const built = build([provider('slow', { answer: () => new Promise(() => {}) })], { budget: 100_000 })
    const pending = codeOf(built.router.forBroker.call(call('answer', [REQUEST]), asker.signal))
    await flush()
    asker.abort()
    expect(await pending).toBe('closed')
    expect(built.usedBy(SITE)).toBe(500)
  })

  it('counts the bound when the provider fails the call with an error that is not unavailable', async () => {
    const built = build([provider('p', { answer: () => { throw fail('invalid', 'the request is wrong') } })], { budget: 100_000 })
    expect(await codeOf(built.router.forBroker.call(call('answer', [REQUEST]), never))).toBe('invalid')
    expect(built.usedBy(SITE)).toBe(500)
  })
})

describe('a call of a metered function: when it is refused', () => {
  it('is refused with limit and the reason budget once the day\'s total has reached the budget, before any provider is asked', async () => {
    const only = provider('p', { answer: () => ({ text: 'ok', usage: used(100) }), respond: async function * () { return { stopReason: 'end', usage: used(100) } } })
    const built = build([only], { budget: 250 })
    for (let index = 0; index < 3; index += 1) await built.router.forBroker.call(call('answer', [REQUEST]), never)
    expect(built.usedBy(SITE)).toBe(300)
    const asked = only.asked.length

    const refused = await built.router.forBroker.call(call('answer', [REQUEST]), never).catch((error: unknown) => error as { code: string, platformCode?: string })
    expect(refused).toMatchObject({ code: 'limit', platformCode: BUDGET_REASON })
    await expect(built.router.forBroker.stream(call('respond', [REQUEST]), never)).rejects.toMatchObject({ code: 'limit', platformCode: BUDGET_REASON })
    expect(only.asked.length, 'no provider was asked').toBe(asked)
    expect(built.usedBy(SITE), 'a refusal counts nothing').toBe(300)
    expect(built.meter.refused(SITE, CODE, 'spend')).toBe(2)
  })

  it('lets a call that is under way finish after the budget is crossed, and refuses the next one', async () => {
    const hold = gate()
    const first = provider('p', {
      answer: async (args) => {
        if ((args[0] as { prompt: string }).prompt === 'slow') await hold.opened
        return { text: 'ok', usage: used(80) }
      }
    })
    const built = build([first], { budget: 100 })
    const slow = built.router.forBroker.call(call('answer', [{ prompt: 'slow', maxOutputTokens: 60 }]), never)
    await flush()
    await built.router.forBroker.call(call('answer', [REQUEST]), never)
    hold.open()
    await expect(slow).resolves.toMatchObject({ text: 'ok' })
    expect(built.usedBy(SITE)).toBe(160)
    expect(await codeOf(built.router.forBroker.call(call('answer', [REQUEST]), never))).toBe('limit')
  })

  it('does not refuse or count a function marked unmetered, even when the budget is spent', async () => {
    const built = build([provider('p', { models: () => ['a'] })], { budget: 10 })
    built.meter.add(SITE, CODE, 'spend', 10)
    await expect(built.router.forBroker.call(call('models', []), never)).resolves.toEqual(['a'])
    expect(built.usedBy(SITE)).toBe(10)
    expect(built.meter.refused(SITE, CODE, 'spend')).toBe(0)
  })

  it('refuses a metered call of a group the caller holds no grant of', async () => {
    const only = provider('p', { answer: () => ({ text: 'ok', usage: used(1) }) })
    const built = build([only])
    expect(await codeOf(built.router.forBroker.call(call('answer', [REQUEST]), never))).toBe('denied')
    expect(only.asked).toEqual([])
  })

  it('answers unavailable, and asks no provider, when the browser has not wired the budgets', async () => {
    const only = provider('p', { answer: () => ({ text: 'ok', usage: used(1) }) })
    const built = build([only], { budget: 1000, wired: false })
    expect(await codeOf(built.router.forBroker.call(call('answer', [REQUEST]), never))).toBe('unavailable')
    expect(only.asked).toEqual([])
  })

  it('starts again at local midnight', async () => {
    const built = build([provider('p', { answer: () => ({ text: 'ok', usage: used(100) }) })], { budget: 100 })
    await built.router.forBroker.call(call('answer', [REQUEST]), never)
    expect(await codeOf(built.router.forBroker.call(call('answer', [REQUEST]), never))).toBe('limit')
    vi.setSystemTime(new Date(2026, 10, 7, 0, 0, 1))
    await expect(built.router.forBroker.call(call('answer', [REQUEST]), never)).resolves.toBeDefined()
    expect(built.usedBy(SITE)).toBe(100)
  })

  it('is still spent after a restart, and stays so until midnight', async () => {
    const disks: Disks = { grants: memoryGrants(), meter: memoryMeter() }
    const before = build([provider('p', { answer: () => ({ text: 'ok', usage: used(100) }) })], { budget: 100, disks })
    await before.router.forBroker.call(call('answer', [REQUEST]), never)

    const only = provider('p', { answer: () => ({ text: 'ok', usage: used(100) }) })
    const after = build([only], { disks })
    expect(await codeOf(after.router.forBroker.call(call('answer', [REQUEST]), never))).toBe('limit')
    expect(only.asked).toEqual([])
    vi.setSystemTime(new Date(2026, 10, 7, 0, 5))
    await expect(after.router.forBroker.call(call('answer', [REQUEST]), never)).resolves.toBeDefined()
  })
})

describe('whose budget a call is counted against', () => {
  it('counts an integration\'s calls against the integration\'s budget, apart from its site\'s, and refuses it past its own', async () => {
    const built = build([provider('p', { answer: () => ({ text: 'ok', usage: used(100) }) })], { budget: 150 })
    await built.router.forBroker.call(call('answer', [REQUEST], ASSISTANT), never)
    await built.router.forBroker.call(call('answer', [REQUEST], ASSISTANT), never)
    expect(built.usedBy(ASSISTANT)).toBe(200)
    expect(await codeOf(built.router.forBroker.call(call('answer', [REQUEST], ASSISTANT), never))).toBe('limit')
    expect(built.usedBy(SITE)).toBe(0)
    await expect(built.router.forBroker.call(call('answer', [REQUEST]), never)).resolves.toBeDefined()
  })

  it('holds an integration that was only given the default to the default', async () => {
    const built = build([provider('p', { answer: () => ({ text: 'ok', usage: used(DEFAULT_DAILY_BUDGET) }) })])
    built.use.grantPrincipal(ASSISTANT, built.use.plan(SITE, [CODE]), { decision: 'remembered', groups: [{ code: CODE, groups: ['spend'] }] }, { askedAtInstall: true })
    await built.router.forBroker.call(call('answer', [REQUEST], ASSISTANT), never)
    expect(await codeOf(built.router.forBroker.call(call('answer', [REQUEST], ASSISTANT), never))).toBe('limit')
  })

  it('does not budget the browser\'s own calls', async () => {
    const built = build([provider('p', { answer: () => ({ text: 'ok', usage: used(1000) }) })], { budget: 1 })
    await built.router.callInternal(BROWSER, CODE, 'answer', [REQUEST], {})
    await built.router.callInternal(BROWSER, CODE, 'answer', [REQUEST], {})
    expect(built.usedBy(BROWSER)).toBe(0)
    expect(built.meter.today()).toEqual([])
  })
})

/** A stream that sends `items` and then waits for the gate before it ends with `final`. */
const streaming = (items: unknown[], final: unknown, hold?: Promise<void>) => () => (async function * () {
  for (const item of items) yield item
  if (hold !== undefined) await hold
  return final
})()

describe('a stream of a metered function', () => {
  it('counts the usage in its final value, when the final value is read', async () => {
    const built = build([provider('p', { respond: streaming(['a', 'b'], { stopReason: 'end', usage: used(75) }) })], { budget: 1000 })
    const stream = await built.router.forBroker.stream(call('respond', [REQUEST]), never)
    expect(await stream.next()).toEqual({ done: false, value: 'a' })
    expect(await stream.next()).toEqual({ done: false, value: 'b' })
    expect(built.usedBy(SITE)).toBe(0)
    expect((await stream.next()).done).toBe(true)
    expect(built.usedBy(SITE)).toBe(75)
    expect(await stream.next()).toEqual({ done: true, value: undefined })
    stream.cancel()
    expect(built.usedBy(SITE), 'counted once').toBe(75)
  })

  it('counts the bound when the final value reports no usage', async () => {
    const built = build([provider('p', { respond: streaming(['a'], { stopReason: 'end' }) })], { budget: 100_000 })
    const stream = await built.router.forBroker.stream(call('respond', [REQUEST]), never)
    await stream.next()
    await stream.next()
    expect(built.usedBy(SITE)).toBe(500)
  })

  it('counts the usage of a stream that ends before it sends an item', async () => {
    const built = build([provider('p', { respond: streaming([], { stopReason: 'end', usage: used(30) }) })], { budget: 1000 })
    const stream = await built.router.forBroker.stream(call('respond', [REQUEST]), never)
    expect(stream).toBeDefined()
    expect(built.usedBy(SITE)).toBe(30)
  })

  it('counts the bound when the final value breaks its shape, and the read fails invalid', async () => {
    const built = build([provider('p', { respond: streaming(['a'], { stopReason: 'end', usage: { inputTokens: 'x', outputTokens: 1 } }) })], { budget: 100_000 })
    const stream = await built.router.forBroker.stream(call('respond', [REQUEST]), never)
    await stream.next()
    expect(await codeOf(stream.next())).toBe('invalid')
    expect(built.usedBy(SITE)).toBe(500)
  })

  it('counts the bound when the page cancels it, whatever it had read', async () => {
    const hold = gate()
    const built = build([provider('p', { respond: streaming(['a', 'b'], { stopReason: 'end', usage: used(5) }, hold.opened) })], { budget: 100_000 })
    const stream = await built.router.forBroker.stream(call('respond', [REQUEST]), never)
    await stream.next()
    stream.cancel()
    stream.cancel()
    expect(built.usedBy(SITE)).toBe(500)
  })

  it('counts the bound when the page cancels it before it reads the final value the provider had ready', async () => {
    const built = build([provider('p', { respond: streaming(['a'], { stopReason: 'end', usage: used(5) }) })], { budget: 100_000 })
    const stream = await built.router.forBroker.stream(call('respond', [REQUEST]), never)
    await stream.next()
    await flush()
    stream.cancel()
    expect(built.usedBy(SITE)).toBe(500)
  })

  it('counts the bound when the provider cuts the stream off by failing after an item', async () => {
    const built = build([provider('p', { respond: () => (async function * () { yield 'a'; throw fail('unavailable', 'lost the source') })() })], { budget: 100_000 })
    const stream = await built.router.forBroker.stream(call('respond', [REQUEST]), never)
    await stream.next()
    expect(await codeOf(stream.next())).toBe('unavailable')
    expect(built.usedBy(SITE)).toBe(500)
  })

  it('counts the bound when no item comes in time', async () => {
    const built = build([provider('p', { respond: () => (async function * () { yield 'a'; await new Promise(() => {}) })() })], { budget: 100_000 })
    const stream = await built.router.forBroker.stream(call('respond', [REQUEST]), never)
    await stream.next()
    const next = codeOf(stream.next())
    await vi.advanceTimersByTimeAsync(21_000)
    expect(await next).toBe('timeout')
    expect(built.usedBy(SITE)).toBe(500)
  })

  it('counts the bound when the asker leaves, and the page ends the stream', async () => {
    const asker = new AbortController()
    const hold = gate()
    const built = build([provider('p', { respond: streaming(['a'], { stopReason: 'end', usage: used(5) }, hold.opened) })], { budget: 100_000 })
    const stream = await built.router.forBroker.stream(call('respond', [REQUEST]), asker.signal)
    await stream.next()
    asker.abort()
    expect(await codeOf(stream.next())).toBe('closed')
    expect(built.usedBy(SITE)).toBe(500)
  })

  it('counts nothing for a provider that could not start the stream, and the usage of the one that did', async () => {
    const down = provider('down', { respond: () => { throw fail('unavailable', 'down') } })
    const built = build([down, provider('p', { respond: streaming(['a'], { stopReason: 'end', usage: used(20) }) })], { budget: 1000 })
    const stream = await built.router.forBroker.stream(call('respond', [REQUEST]), never)
    await stream.next()
    await stream.next()
    expect(built.usedBy(SITE)).toBe(20)
  })

  it('counts nothing when no provider could start it', async () => {
    const built = build([provider('down', { respond: () => { throw fail('unavailable', 'down') } })], { budget: 1000 })
    expect(await codeOf(built.router.forBroker.stream(call('respond', [REQUEST]), never))).toBe('unavailable')
    expect(built.usedBy(SITE)).toBe(0)
  })

  it('counts the bound when the stream fails before its first item with something other than unavailable', async () => {
    const built = build([provider('p', { respond: () => { throw fail('invalid', 'bad request') } })], { budget: 100_000 })
    expect(await codeOf(built.router.forBroker.stream(call('respond', [REQUEST]), never))).toBe('invalid')
    expect(built.usedBy(SITE)).toBe(500)
  })

  it('lets a stream under way finish after the budget is crossed, and refuses the next', async () => {
    const hold = gate()
    const built = build([provider('p', { respond: streaming(['a'], { stopReason: 'end', usage: used(90) }, hold.opened) })], { budget: 100 })
    const first = await built.router.forBroker.stream(call('respond', [REQUEST]), never)
    await first.next()
    built.meter.add(SITE, CODE, 'spend', 100)
    hold.open()
    expect((await first.next()).done).toBe(true)
    expect(built.usedBy(SITE)).toBe(190)
    expect(await codeOf(built.router.forBroker.stream(call('respond', [REQUEST]), never))).toBe('limit')
  })

  it('does not meter the browser\'s own stream', async () => {
    const built = build([provider('p', { respond: streaming(['a'], { stopReason: 'end', usage: used(5) }) })], { budget: 1 })
    const stream = await built.router.streamInternal(BROWSER, CODE, 'respond', [REQUEST], {})
    await stream.next()
    await stream.next()
    expect(built.meter.today()).toEqual([])
  })
})
