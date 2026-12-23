// The rule about money, over the two packages that hold it, the real router and the real face of a site: with "paying per request" off in both, no call reaches a connection billed
// by the request because the plan the person put above it is signed out, slow, failing or forgotten. The Claude Code package runs its fixture program; the AI models package
// answers with a hand-written engine, whose calls are what would have been billed.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { IntegrationImplementation } from '../../contracts/index.js'
import { answeredByRow } from '../../main/standards/error-marks.js'
import { declined, limited } from '../../integrations/condition-report.js'
import { createIntegrationProvider } from '../../main/standards/integration-provider.js'
import type { IntegrationProviderOptions } from '../../main/standards/integration-provider.js'
import { SOURCE_WAIT_MS } from '../../main/standards/site-models/site-face.js'
import { MODEL, SITE, modelsOf, respondOf, rig as routerRig } from '../../main/standards/site-models/tests/face-support.js'
import type { Rig } from '../../main/standards/site-models/tests/face-support.js'
import { createOfficialRegistry } from '../../standards/official/index.js'
import { fail } from '../../broker/errors.js'
import { createClaudeProvider } from '../claude-code/integration/provider.js'
import { createSettings } from '../claude-code/integration/settings.js'
import { fakeNative } from '../claude-code/tests/fake-native.js'
import type { FakeNative } from '../claude-code/tests/fake-native.js'
import { createProvider } from '../models/integration/provider.js'
import { context, fakePlan, model, rig as modelsRig } from '../models/integration/tests/support.js'

const OPUS = 'claude-opus-4-8'
/** What the program lists: its default by an alias, and one model by the maker's own id, which a key offers under the same id. */
const LISTED = [{ value: 'default', displayName: 'Default', resolvedModel: OPUS }, { value: 'claude-haiku-4-5', displayName: 'Haiku', resolvedModel: 'claude-haiku-4-5' }]
const SIGNED_OUT = { auth: { loggedIn: false, authMethod: 'none' } }
const AGENT = integrationPrincipal('https://agent.example', 'agent') as Principal

const made: FakeNative[] = []
afterEach(async () => {
  vi.useRealTimers()
  for (const each of made.splice(0)) await each.dispose()
})

const host = { refusal: (reason: string) => declined(new Error(reason)), limit: (reason: string) => limited(new Error(reason)), condition: () => {} }

/** The provider the router holds of a package's page: the page's functions behind the adapter every installed integration has. */
function installed (name: string, page: () => Promise<IntegrationImplementation>, router: () => Rig['router'], over: Partial<IntegrationProviderOptions> = {}): ReturnType<typeof createIntegrationProvider> {
  // As the real channel does, what a function of the page throws is marked as the row's own answer; a page that cannot be reached throws before this.
  const own = (error: unknown): unknown => answeredByRow(error as Error)
  const marked = (stream: AsyncGenerator<unknown, unknown>): AsyncIterable<unknown> => ({
    [Symbol.asyncIterator]: () => ({ next: async () => await stream.next().catch((error: unknown) => { throw own(error) }), return: async (value?: unknown) => await stream.return(value) })
  })
  const channel = {
    call: async ({ fn, args, signal, deadlineAt, passedOver }: { fn: string, args: readonly unknown[], signal: AbortSignal, deadlineAt: number, passedOver?: true }) => {
      const run = (await page())[fn] as (context: unknown, ...args: readonly unknown[]) => unknown
      try {
        const value = await run(context({ signal, deadlineAt, ...(passedOver === undefined ? {} : { passedOver }) }), ...args)
        return fn === 'respond' ? marked(value as AsyncGenerator<unknown, unknown>) : value
      } catch (error) {
        throw own(error)
      }
    }
  }
  return createIntegrationProvider({
    principal: integrationPrincipal(`https://${name}.example`, name) as Principal, name, where: 'a hidden page', codes: [MODEL],
    channelFor: async () => channel as unknown as Awaited<ReturnType<IntegrationProviderOptions['channelFor']>>,
    partiesOf: (asked) => router().partiesOf(asked), registry: createOfficialRegistry().asView(), strike: () => {}, ...over
  })
}

/** The AI models package over what `rig` holds, with the refusals the browser hands a page. */
const modelsPage = (r: ReturnType<typeof modelsRig>): IntegrationImplementation => createProvider({ ...r.shared, errors: host, now: Date.now })

/** Claude Code first and an API key second, each offering the same two models, with the paid switch of both packages off. */
async function setup (over: { readonly page?: (answers: IntegrationImplementation) => Promise<IntegrationImplementation>, readonly first?: Partial<IntegrationProviderOptions>, readonly setAside?: () => boolean, readonly program?: Record<string, unknown>, readonly billing?: 'none' } = {}) {
  const fake = fakeNative({ models: LISTED, ...over.program })
  made.push(fake)
  const stored = new Map<string, string>()
  const settings = createSettings({ getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => { stored.set(key, value) }, removeItem: (key) => { stored.delete(key) } })
  const start = (): IntegrationImplementation => createClaudeProvider({ native: fake.native, settings, host, now: Date.now, changed: () => {} }).implementation
  let claude = start()

  const paid = modelsRig()
  Object.assign(paid.engine, { knownOf: async (_kind: unknown, id: string) => ({ id, name: id }) })
  await paid.add({ models: [model(OPUS), model('claude-haiku-4-5'), model('key-only-model')], ...(over.billing === undefined ? {} : { baseUrl: 'http://127.0.0.1:11434/v1', billing: 'none' as const }) })

  const rigged: Rig = routerRig([
    installed('claude-code', async () => over.page === undefined ? claude : await over.page(claude), () => rigged.router, over.first),
    installed('models', async () => modelsPage(paid), () => rigged.router)
  ], { sites: [SITE, AGENT], setAside: (id) => id.includes('claude-code') && over.setAside?.() === true })
  return { fake, settings, rigged, billed: () => paid.engine.calls.length, restart: () => { claude = start() } }
}

describe('a call the plan above cannot answer, with paying per request off', () => {
  it('ends with `limit` at the first call after a sign-out and at each one after it', async () => {
    const s = await setup()
    expect((await respondOf(s.rigged, { model: OPUS })).final?.stopReason).toBe('end')
    s.fake.be({ models: LISTED, ...SIGNED_OUT })
    for (const call of [1, 2, 3]) expect((await respondOf(s.rigged, { model: OPUS })).error?.code, `call ${String(call)}`).toBe('limit')
    expect(s.billed()).toBe(0)
  })

  it('ends with `limit` when the plan ended between the list and the call', async () => {
    const s = await setup()
    expect((await modelsOf(s.rigged) as Array<{ id: string }>).map((each) => each.id)).toContain(OPUS)
    s.fake.be({ models: LISTED, ...SIGNED_OUT })
    expect((await respondOf(s.rigged, { model: OPUS })).error?.code).toBe('limit')
    expect(s.billed()).toBe(0)
  })

  it('ends with `limit` when the page that knew the models is gone: put to sleep, or its package turned off and on', async () => {
    const s = await setup()
    await respondOf(s.rigged, { model: OPUS })
    s.fake.be({ models: LISTED, ...SIGNED_OUT })
    s.restart()
    for (const call of [1, 2]) expect((await respondOf(s.rigged, { model: OPUS })).error?.code, `call ${String(call)}`).toBe('limit')
    expect(s.billed()).toBe(0)
  })

  it('ends with `limit` when the list did not come in time', async () => {
    const s = await setup({ page: async () => await new Promise(() => {}) })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const answer = respondOf(s.rigged, { model: OPUS })
    await vi.advanceTimersByTimeAsync(SOURCE_WAIT_MS)
    expect((await answer).error?.code).toBe('limit')
    expect(s.billed()).toBe(0)
  })

  it('is still the plan\'s when the program is signed in but no longer says which models it offers', async () => {
    const s = await setup()
    await respondOf(s.rigged, { model: OPUS })
    s.fake.be({ models: undefined })
    s.restart()
    expect((await respondOf(s.rigged, { model: OPUS })).final?.stopReason).toBe('end')
    expect(s.billed()).toBe(0)
  })

  it('ends with `limit` for an agent too, which names a model by the id the plan itself listed', async () => {
    const s = await setup()
    await respondOf(s.rigged, { model: 'claude-haiku-4-5' }, AGENT)
    s.fake.be({ models: LISTED, ...SIGNED_OUT })
    s.restart()
    for (const call of [1, 2]) expect((await respondOf(s.rigged, { model: 'claude-haiku-4-5' }, AGENT)).error?.code, `call ${String(call)}`).toBe('limit')
    expect(s.billed()).toBe(0)
  })
})

describe('a call the plan above was never able to say a word about, with paying per request off', () => {
  /** A call naming the maker's id by a site, then by an agent: each ends `limit` and nothing is billed. */
  async function heldBack (s: Awaited<ReturnType<typeof setup>>): Promise<void> {
    for (const caller of [SITE, AGENT]) expect((await respondOf(s.rigged, { model: OPUS }, caller)).error?.code, caller).toBe('limit')
    expect(s.billed()).toBe(0)
  }
  const gone = async (): Promise<never> => await Promise.reject(fail('unavailable', 'the host is gone'))

  it('ends with `limit` when the Claude Code page crashes', async () => {
    await heldBack(await setup({ first: { channelFor: gone as unknown as IntegrationProviderOptions['channelFor'] } }))
  })

  it('ends with `limit` when the Claude Code page is set aside for failing', async () => {
    await heldBack(await setup({ setAside: () => true }))
  })

  it('ends with `limit` when the site is on a route Claude Code refuses', async () => {
    await heldBack(await setup({ first: { serves: () => { throw fail('unavailable', 'no tunnel for it') } } }))
  })

  it('ends with `limit` when Claude Code never listed its models', async () => {
    await heldBack(await setup({ program: SIGNED_OUT }))
  })

  it('ends with `limit` for an agent that names a model of a usable program that never listed its own, whose aliases are still offered', async () => {
    const s = await setup({ program: { models: undefined } })
    expect((await modelsOf(s.rigged, AGENT) as Array<{ id: string }>).map((each) => each.id)).toContain('sonnet')
    expect((await respondOf(s.rigged, { model: OPUS }, AGENT)).error?.code).toBe('limit')
    expect(s.billed()).toBe(0)
  })

  it('lets a connection that costs nothing answer, whatever was passed over', async () => {
    const s = await setup({ first: { channelFor: gone as unknown as IntegrationProviderOptions['channelFor'] }, billing: 'none' })
    expect((await respondOf(s.rigged, { model: OPUS })).final?.stopReason).toBe('end')
    expect(s.billed()).toBe(1)
  })
})

describe('a model the plan says it does not offer', () => {
  it('is answered by the key for a site and for an agent', async () => {
    const s = await setup()
    for (const caller of [SITE, AGENT]) expect((await respondOf(s.rigged, { model: 'key-only-model' }, caller)).final?.stopReason, caller).toBe('end')
    expect(s.billed()).toBe(2)
  })
})

describe('a ChatGPT plan and an aggregator that names the same model otherwise, inside the AI models package', () => {
  const GPT = 'gpt-5.5'
  /** The two connections in the order given, behind the face; the engine says which model of the maker's each id is. */
  async function both (order: ReadonlyArray<'plan' | 'aggregator'>) {
    const plan = fakePlan()
    const r = modelsRig({ plan })
    Object.assign(r.engine, { knownOf: async (_kind: unknown, id: string) => ({ id: id.replace(/^openai\//, ''), name: GPT }) })
    const ids: Record<string, string> = {}
    for (const each of order) ids[each] = each === 'plan' ? await r.plan() : await r.add({ models: [model(`openai/${GPT}`)] })
    r.store.setModels(ids['plan'] as string, [model(GPT)])
    const rigged: Rig = routerRig([installed('models', async () => modelsPage(r), () => rigged.router)])
    return { rigged, signOut: () => { plan.signedOut.add(ids['plan'] as string) }, setPaid: (on: boolean) => { r.store.setPaid(on) }, asked: () => r.engine.calls.map((call) => Object.keys(ids).find((name) => ids[name] === call.connection.id)) }
  }

  it('ends with `limit` when the plan asked first is signed out', async () => {
    const s = await both(['plan', 'aggregator'])
    s.signOut()
    expect((await modelsOf(s.rigged) as Array<{ id: string }>).map((each) => each.id)).toEqual([GPT])
    expect((await respondOf(s.rigged, { model: GPT })).error?.code).toBe('limit')
    expect(s.asked()).toEqual([])
  })

  it('is answered by the aggregator when the person put it first, or allows paying per request', async () => {
    const first = await both(['aggregator', 'plan'])
    first.signOut()
    expect((await respondOf(first.rigged, { model: GPT })).error).toBeUndefined()
    expect(first.asked()).toEqual(['aggregator'])
    const allowed = await both(['plan', 'aggregator'])
    allowed.signOut()
    allowed.setPaid(true)
    expect((await respondOf(allowed.rigged, { model: GPT })).error).toBeUndefined()
    expect(allowed.asked()).toEqual(['aggregator'])
  })
})

describe('what the rule leaves alone', () => {
  it('lets the key answer once the person allows it on the Claude Code page', async () => {
    const s = await setup()
    await respondOf(s.rigged, { model: OPUS })
    s.fake.be({ models: LISTED, ...SIGNED_OUT })
    s.settings.setPaid(true)
    expect((await respondOf(s.rigged, { model: OPUS })).items).toEqual([{ type: 'text', text: 'Hello' }])
    expect(s.billed()).toBe(1)
  })

  it('lets the key answer for a model the plan does not offer', async () => {
    const s = await setup()
    await respondOf(s.rigged, { model: OPUS })
    s.fake.be({ models: LISTED.slice(1) })
    s.restart()
    // The kept list still names the model at the first call, whose question brings the new one.
    await respondOf(s.rigged, { model: OPUS })
    expect((await respondOf(s.rigged, { model: OPUS })).items).toEqual([{ type: 'text', text: 'Hello' }])
  })
})
