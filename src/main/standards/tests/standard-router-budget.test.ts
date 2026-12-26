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
import { meteredInputModuleJson, meteredModuleJson, moduleJson } from '../../../standards/tests/module-fixture.js'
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

function provider (id: string, handlers: Handlers, extra: { meterOverhead?: number } = {}): CodeProvider & { asked: string[] } {
  const asked: string[] = []
  return {
    id,
    name: id,
    where: 'this computer',
    codes: [CODE],
    asked,
    ...extra,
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

  it('counts the bound when the provider fails the call with an error that does not say it spent nothing', async () => {
    const built = build([provider('p', { answer: () => { throw fail('timeout', 'it took too long') } })], { budget: 100_000 })
    expect(await codeOf(built.router.forBroker.call(call('answer', [REQUEST]), never))).toBe('timeout')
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

  it('never refuses an integration that was given no figure, however much it has spent, and counts what it spends', async () => {
    const built = build([provider('p', { answer: () => ({ text: 'ok', usage: used(DEFAULT_DAILY_BUDGET) }) })])
    built.use.grantPrincipal(ASSISTANT, built.use.plan(SITE, [CODE]), { decision: 'remembered', groups: [{ code: CODE, groups: ['spend'] }] }, { askedAtInstall: true })
    for (let call_ = 0; call_ < 3; call_ += 1) await built.router.forBroker.call(call('answer', [REQUEST], ASSISTANT), never)
    expect(built.usedBy(ASSISTANT)).toBe(3 * DEFAULT_DAILY_BUDGET)
  })

  it('holds a site that was only given the default to the default', async () => {
    const built = build([provider('p', { answer: () => ({ text: 'ok', usage: used(DEFAULT_DAILY_BUDGET) }) })])
    built.use.grant(SITE, built.use.plan(SITE, [CODE]), { decision: 'remembered', groups: [{ code: CODE, groups: ['spend'] }] })
    await built.router.forBroker.call(call('answer', [REQUEST]), never)
    expect(await codeOf(built.router.forBroker.call(call('answer', [REQUEST]), never))).toBe('limit')
  })

  it('does not budget the browser\'s own calls', async () => {
    const built = build([provider('p', { answer: () => ({ text: 'ok', usage: used(1000) }) })], { budget: 1 })
    await built.router.callInternal(BROWSER, CODE, 'answer', [REQUEST], {})
    await built.router.callInternal(BROWSER, CODE, 'answer', [REQUEST], {})
    expect(built.usedBy(BROWSER)).toBe(0)
    expect(built.meter.today()).toEqual([])
  })
})

describe('a call nested in the chain of a site: the share that site may spend through the integration', () => {
  const ROOT_A = 'https://a.eth'
  const ROOT_B = 'https://b.eth'
  /** What the integration's own call asks of the router for the site `root` it serves; with no root, the integration's own. */
  const nestedIn = (root: string | undefined, fn = 'answer', args: readonly unknown[] = [REQUEST]) => ({ ...topLevel(ASSISTANT, Date.now(), 20_000, root), code: CODE, fn, args })
  const spending = (tokens: number) => provider('p', { answer: () => ({ text: 'ok', usage: used(tokens) }), respond: async function * () { return { stopReason: 'end', usage: used(tokens) } } })

  it('refuses the site that has spent its share, answers another site, and still answers the integration\'s own call', async () => {
    const only = spending(60)
    const built = build([only], { budget: 200 })
    await built.router.forBroker.call(nestedIn(ROOT_A), never)
    await built.router.forBroker.call(nestedIn(ROOT_A), never)
    expect(built.usedBy(ASSISTANT), 'sixty is under a hundred, so the second call is answered although it takes the site past it').toBe(120)
    const asked = only.asked.length

    await expect(built.router.forBroker.call(nestedIn(ROOT_A), never)).rejects.toMatchObject({ code: 'limit', platformCode: BUDGET_REASON })
    await expect(built.router.forBroker.stream(nestedIn(ROOT_A, 'respond'), never)).rejects.toMatchObject({ code: 'limit', platformCode: BUDGET_REASON })
    expect(only.asked.length, 'no provider was asked for either').toBe(asked)
    expect(built.usedBy(ASSISTANT), 'a refusal counts nothing').toBe(120)
    expect(built.meter.refused(ASSISTANT, CODE, 'spend')).toBe(2)

    await expect(built.router.forBroker.call(nestedIn(ROOT_B), never), 'another site has a share of its own').resolves.toMatchObject({ text: 'ok' })
    await expect(built.router.forBroker.call(nestedIn(undefined), never), 'the integration\'s own call is held to the total only').resolves.toMatchObject({ text: 'ok' })
    expect(built.usedBy(ASSISTANT)).toBe(240)
  })

  it('holds every call to the integration\'s total, whichever site it serves', async () => {
    const built = build([spending(60)], { budget: 200 })
    for (const root of [ROOT_A, ROOT_A, ROOT_B, undefined]) await built.router.forBroker.call(nestedIn(root), never)
    expect(built.usedBy(ASSISTANT)).toBe(240)
    expect(built.meter.usedForRoot(ASSISTANT, CODE, 'spend', ROOT_B), 'the second site is under its share').toBe(60)
    expect(await codeOf(built.router.forBroker.call(nestedIn(ROOT_B), never))).toBe('limit')
    expect(await codeOf(built.router.forBroker.call(nestedIn('https://c.eth'), never)), 'and so is a site that spent nothing').toBe('limit')
    expect(await codeOf(built.router.forBroker.call(nestedIn(undefined), never))).toBe('limit')
  })

  it('counts a nested call under the site by what the provider reported, and the integration\'s call for nothing but the total', async () => {
    const built = build([spending(60)], { budget: 1000 })
    await built.router.forBroker.call(nestedIn(ROOT_A), never)
    await built.router.forBroker.call(nestedIn(undefined), never)
    expect(built.meter.usedForRoot(ASSISTANT, CODE, 'spend', ROOT_A)).toBe(60)
    expect(built.usedBy(ASSISTANT)).toBe(120)
  })

  it('does not take a share from a site\'s own call, whatever it serves', async () => {
    const built = build([spending(60)], { budget: 100 })
    const served = { ...topLevel(SITE, Date.now(), 20_000, ROOT_A), code: CODE, fn: 'answer', args: [REQUEST] }
    await built.router.forBroker.call(served, never)
    await built.router.forBroker.call(served, never)
    expect(built.usedBy(SITE), 'a site holds the budget alone: no share applies to it').toBe(120)
    expect(built.meter.usedForRoot(SITE, CODE, 'spend', ROOT_A)).toBe(0)
  })

  it('is still spent after a restart, for the site and for no other', async () => {
    const disks: Disks = { grants: memoryGrants(), meter: memoryMeter() }
    const before = build([spending(60)], { budget: 200, disks })
    await before.router.forBroker.call(nestedIn(ROOT_A), never)
    await before.router.forBroker.call(nestedIn(ROOT_A), never)

    const only = spending(60)
    const after = build([only], { disks })
    expect(await codeOf(after.router.forBroker.call(nestedIn(ROOT_A), never))).toBe('limit')
    expect(only.asked).toEqual([])
    await expect(after.router.forBroker.call(nestedIn(ROOT_B), never)).resolves.toMatchObject({ text: 'ok' })
    vi.setSystemTime(new Date(2026, 10, 7, 0, 5))
    await expect(after.router.forBroker.call(nestedIn(ROOT_A), never)).resolves.toMatchObject({ text: 'ok' })
  })

  it('goes with the integration when it is forgotten', async () => {
    const built = build([spending(60)], { budget: 200 })
    await built.router.forBroker.call(nestedIn(ROOT_A), never)
    expect(built.disks.meter.read(ASSISTANT)?.some((row) => row.root !== undefined)).toBe(true)
    built.grants.forgetPrincipal(ASSISTANT)
    expect(built.meter.usedForRoot(ASSISTANT, CODE, 'spend', ROOT_A)).toBe(0)
    expect(built.disks.meter.read(ASSISTANT)).toBeUndefined()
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

  it('counts the bound when the stream ends by its time or its asker leaves, with nobody reading it', async () => {
    for (const end of ['time', 'asker'] as const) {
      const built = build([provider('p', { respond: streaming(['a'], { stopReason: 'end', usage: used(5) }, gate().opened) })], { budget: 100_000 })
      const leaving = new AbortController()
      const stream = await built.router.forBroker.stream(call('respond', [REQUEST]), leaving.signal)
      await stream.next()
      if (end === 'asker') leaving.abort()
      await vi.advanceTimersByTimeAsync(16 * 60_000)
      expect(built.usedBy(SITE), end).toBe(500)
    }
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

  it('counts the bound when the stream fails before its first item with an error that does not say it spent nothing', async () => {
    const built = build([provider('p', { respond: () => { throw fail('timeout', 'it took too long') } })], { budget: 100_000 })
    expect(await codeOf(built.router.forBroker.stream(call('respond', [REQUEST]), never))).toBe('timeout')
    expect(built.usedBy(SITE)).toBe(500)
  })

  it.each(['invalid', 'limit'] as const)('counts nothing when the provider ends a plain call or a stream with %s before it sends anything', async (code) => {
    const refuse = (): never => { throw fail(code, 'no') }
    const built = build([provider('p', { answer: refuse, respond: refuse })], { budget: 100_000 })
    expect(await codeOf(built.router.forBroker.call(call('answer', [REQUEST]), never))).toBe(code)
    expect(await codeOf(built.router.forBroker.stream(call('respond', [REQUEST]), never))).toBe(code)
    expect(built.usedBy(SITE)).toBe(0)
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

/** The request of a module whose meter counts the input: a prompt, pictures, and an output limit. */
const asking = (over: Record<string, unknown> = {}) => ({ prompt: 'hi', maxOutputTokens: 1, ...over })
const picture = (length = 10) => new Uint8Array(length)
const withInput = (providers: CodeProvider[], budget = 1_000_000_000) => build(providers, { budget, module: meteredInputModuleJson() })

/** Opens the stream, reads `items` of it and cancels it, unless `cancel` is false. */
const read = async (built: ReturnType<typeof withInput>, request: unknown, items = 1, cancel = true) => {
  const stream = await built.router.forBroker.stream(call('respond', [request]), never)
  for (let index = 0; index < items; index += 1) await stream.next()
  if (cancel) stream.cancel()
  return stream
}

describe('calls under way of a metered group', () => {
  const running = () => withInput([provider('p', { respond: streaming([{ text: 'a' }], { stopReason: 'end', usage: used(5) }, gate().opened) })], 1000)

  it('leave no room for a further one once what they may use reaches the budget, and give the room back when they end', async () => {
    const built = running()
    const big = asking({ maxOutputTokens: 600 })
    const first = await read(built, big, 1, false)
    const second = await read(built, big, 1, false)
    expect(await codeOf(built.router.forBroker.stream(call('respond', [big]), never).then(async (stream) => await stream.next()))).toBe('limit')
    first.cancel()
    second.cancel()
    expect(built.usedBy(SITE)).toBeGreaterThanOrEqual(1200)
  })
})

describe('a call that ends with no report: what it counts besides its output bound', () => {
  const idle = (final: unknown = { stopReason: 'end' }) => provider('p', { respond: streaming([{ text: 'a' }, { text: 'b' }], final, gate().opened) })

  it('counts the input the provider was sent when the page cancels after the first item, though the request allows one token of output', async () => {
    const built = withInput([idle()])
    await read(built, asking({ prompt: 'x'.repeat(900 * 1024) }))
    expect(built.usedBy(SITE)).toBeGreaterThanOrEqual(900 * 1024 + 1)
    expect(built.usedBy(SITE)).toBeLessThan(900 * 1024 + 200)
  })

  it('counts each picture at the ceiling, whatever its length', async () => {
    const built = withInput([idle()])
    await read(built, asking({ pictures: [picture(10), picture(3000), picture(900_000)] }))
    expect(built.usedBy(SITE)).toBeGreaterThanOrEqual(1 + 3 * 5000)
    expect(built.usedBy(SITE)).toBeLessThan(1 + 3 * 5000 + 200)
  })

  const PROMPT = 'x'.repeat(40_000)

  it('counts the input of a stream the provider cuts off after an item', async () => {
    const built = withInput([provider('p', { respond: () => (async function * () { yield { text: 'a' }; throw fail('unavailable', 'lost the source') })() })])
    const stream = await read(built, asking({ prompt: PROMPT }), 1, false)
    expect(await codeOf(stream.next())).toBe('unavailable')
    expect(built.usedBy(SITE)).toBeGreaterThanOrEqual(40_001)
  })

  it('counts the input of a stream that sends no item in time', async () => {
    const built = withInput([provider('p', { respond: () => (async function * () { yield { text: 'a' }; await new Promise(() => {}) })() })])
    const stream = await read(built, asking({ prompt: PROMPT }), 1, false)
    const next = codeOf(stream.next())
    await vi.advanceTimersByTimeAsync(21_000)
    expect(await next).toBe('timeout')
    expect(built.usedBy(SITE)).toBeGreaterThanOrEqual(40_001)
  })

  it('counts the input of a stream whose final value holds no usage', async () => {
    const built = withInput([provider('p', { respond: streaming([{ text: 'a' }], { stopReason: 'end' }) })])
    await read(built, asking({ prompt: PROMPT }), 2, false)
    expect(built.usedBy(SITE)).toBeGreaterThanOrEqual(40_001)
  })

  it('counts the input of a stream whose final value breaks its shape', async () => {
    const built = withInput([provider('p', { respond: streaming([{ text: 'a' }], { stopReason: 'end', usage: { inputTokens: 'x', outputTokens: 1 } }) })])
    const stream = await read(built, asking({ prompt: PROMPT }), 1, false)
    expect(await codeOf(stream.next())).toBe('invalid')
    expect(built.usedBy(SITE)).toBeGreaterThanOrEqual(40_001)
  })

  it('counts the input of a call that is not a stream, when its answer says nothing of what it used', async () => {
    const built = withInput([provider('p', { answer: () => ({ text: 'ok' }) })])
    await built.router.forBroker.call(call('answer', [asking({ prompt: 'x'.repeat(30_000) })]), never)
    expect(built.usedBy(SITE)).toBeGreaterThanOrEqual(30_001)
  })

  it('counts a call that the provider failed at the input it was sent', async () => {
    const built = withInput([provider('p', { answer: () => { throw fail('timeout', 'it took too long') } })])
    expect(await codeOf(built.router.forBroker.call(call('answer', [asking({ prompt: 'x'.repeat(30_000) })]), never))).toBe('timeout')
    expect(built.usedBy(SITE)).toBeGreaterThanOrEqual(30_001)
  })

  it('refuses the next call, with the reason budget, once the input has taken the day past the budget', async () => {
    const built = withInput([idle()], 500_000)
    await read(built, asking({ prompt: 'x'.repeat(900 * 1024) }))
    expect(await codeOf(built.router.forBroker.call(call('answer', [asking()]), never))).toBe('limit')
  })
})

describe('a stream that delivered a usage item: the least it counts', () => {
  const usageItem = (tokens: number) => ({ usage: used(tokens) })
  const held = () => gate().opened

  it('counts at least the last usage item when the page cancels, though the request bounds it far lower', async () => {
    const built = withInput([provider('p', { respond: streaming([{ text: 'a' }, usageItem(50_000)], { stopReason: 'end' }, held()) })])
    await read(built, asking(), 2)
    expect(built.usedBy(SITE)).toBeGreaterThanOrEqual(50_000)
    expect(built.usedBy(SITE)).toBeLessThan(50_000 + 200)
  })

  it('counts the largest of several usage items, so a later lower one does not take the floor down', async () => {
    const built = withInput([provider('p', { respond: streaming([usageItem(20_000), usageItem(60_000), usageItem(10_000)], { stopReason: 'end' }, held()) })])
    await read(built, asking(), 3)
    expect(built.usedBy(SITE)).toBe(60_000)
  })

  it('counts the bound when it is above the usage item', async () => {
    const built = withInput([provider('p', { respond: streaming([usageItem(100)], { stopReason: 'end' }, held()) })])
    await read(built, asking({ prompt: 'x'.repeat(5000) }), 1)
    expect(built.usedBy(SITE)).toBeGreaterThanOrEqual(5001)
  })

  it('counts at least the usage item when the stream fails after it, and when the final value holds no usage', async () => {
    const cut = withInput([provider('p', { respond: () => (async function * () { yield usageItem(70_000); throw fail('unavailable', 'lost the source') })() })])
    const stream = await read(cut, asking(), 1, false)
    expect(await codeOf(stream.next())).toBe('unavailable')
    expect(cut.usedBy(SITE)).toBeGreaterThanOrEqual(70_000)

    const quiet = withInput([provider('p', { respond: streaming([usageItem(80_000)], { stopReason: 'end' }) })])
    await read(quiet, asking(), 2, false)
    expect(quiet.usedBy(SITE)).toBeGreaterThanOrEqual(80_000)
  })

  it('counts the usage item that is the stream\'s first, which the router has already read when the stream opens', async () => {
    const built = withInput([provider('p', { respond: streaming([usageItem(90_000)], { stopReason: 'end' }, held()) })])
    const stream = await built.router.forBroker.stream(call('respond', [asking()]), never)
    stream.cancel()
    expect(built.usedBy(SITE)).toBeGreaterThanOrEqual(90_000)
  })

  it('reads a usage item of a module whose meter counts no input', async () => {
    const module = meteredModuleJson()
    const tokens = { kind: 'integer', min: 0, max: 1_000_000_000 }
    module.functions.respond.result.item = { kind: 'object', fields: { usage: { kind: 'object', fields: { inputTokens: tokens, outputTokens: tokens } } } }
    const built = build([provider('p', { respond: streaming([{ usage: used(40_000) }], { stopReason: 'end' }, held()) })], { budget: 1_000_000, module })
    const stream = await built.router.forBroker.stream(call('respond', [REQUEST]), never)
    stream.cancel()
    expect(built.usedBy(SITE)).toBe(40_000)
  })

  it('counts what the final value reports, as before, when one ends the stream', async () => {
    const built = withInput([provider('p', { respond: streaming([usageItem(50_000)], { stopReason: 'end', usage: used(30) }) })])
    await read(built, asking({ prompt: 'x'.repeat(5000) }), 2, false)
    expect(built.usedBy(SITE), 'the report is the provider\'s total, whatever the input and the items were').toBe(30)
  })
})

describe('what a provider adds to every call', () => {
  const held = () => gate().opened

  it('is counted besides the bound and the input of a call the page cancels', async () => {
    const built = withInput([provider('p', { respond: streaming([{ text: 'a' }], { stopReason: 'end' }, held()) }, { meterOverhead: 700 })])
    await read(built, asking({ prompt: 'x'.repeat(1000) }))
    expect(built.usedBy(SITE)).toBeGreaterThanOrEqual(1 + 1000 + 700)
    expect(built.usedBy(SITE)).toBeLessThan(1 + 1000 + 700 + 200)
  })

  it('is the overhead of the provider that took the call, not of one that answered unavailable before it', async () => {
    const down = provider('down', { respond: () => { throw fail('unavailable', 'down') } }, { meterOverhead: 90_000 })
    const built = withInput([down, provider('p', { respond: streaming([{ text: 'a' }], { stopReason: 'end' }, held()) }, { meterOverhead: 300 })])
    await read(built, asking())
    expect(built.usedBy(SITE)).toBeGreaterThanOrEqual(1 + 300)
    expect(built.usedBy(SITE)).toBeLessThan(1 + 300 + 200)
  })

  it('is counted for a call a provider failed', async () => {
    const failing = withInput([provider('p', { answer: () => { throw fail('timeout', 'it took too long') } }, { meterOverhead: 400 })])
    expect(await codeOf(failing.router.forBroker.call(call('answer', [asking()]), never))).toBe('timeout')
    expect(failing.usedBy(SITE)).toBeGreaterThanOrEqual(1 + 400)
  })

  it('is not counted when the provider reports what the call used', async () => {
    const built = withInput([provider('p', { respond: streaming([{ text: 'a' }], { stopReason: 'end', usage: used(25) }) }, { meterOverhead: 400 })])
    await read(built, asking(), 2, false)
    expect(built.usedBy(SITE)).toBe(25)
  })

  it('is added to the bound of a module whose meter counts no input', async () => {
    const built = build([provider('p', { answer: () => ({ text: 'ok' }) }, { meterOverhead: 400 })], { budget: 100_000 })
    await built.router.forBroker.call(call('answer', [REQUEST]), never)
    expect(built.usedBy(SITE)).toBe(500 + 400)
  })
})
