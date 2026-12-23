// The rule about money, over the two packages that hold it, the real router and the real face of a site: with "paying per request" off in both, no call reaches a connection billed
// by the request because the plan the person put above it is signed out, slow, failing or forgotten. The Claude Code package runs its fixture program; the AI models package
// answers with a hand-written engine, whose calls are what would have been billed.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { IntegrationImplementation } from '../../contracts/index.js'
import { declined, limited } from '../../integrations/condition-report.js'
import { createIntegrationProvider } from '../../main/standards/integration-provider.js'
import type { IntegrationProviderOptions } from '../../main/standards/integration-provider.js'
import { SOURCE_WAIT_MS } from '../../main/standards/site-models/site-face.js'
import { MODEL, SITE, modelsOf, respondOf, rig as routerRig } from '../../main/standards/site-models/tests/face-support.js'
import type { Rig } from '../../main/standards/site-models/tests/face-support.js'
import { createOfficialRegistry } from '../../standards/official/index.js'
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
function installed (name: string, page: () => Promise<IntegrationImplementation>, router: () => Rig['router']): ReturnType<typeof createIntegrationProvider> {
  const channel = { call: async ({ fn, args, signal, deadlineAt }: { fn: string, args: readonly unknown[], signal: AbortSignal, deadlineAt: number }) => await ((await page())[fn] as (context: unknown, ...args: readonly unknown[]) => unknown)(context({ signal, deadlineAt }), ...args) }
  return createIntegrationProvider({
    principal: integrationPrincipal(`https://${name}.example`, name) as Principal, name, where: 'a hidden page', codes: [MODEL],
    channelFor: async () => channel as unknown as Awaited<ReturnType<IntegrationProviderOptions['channelFor']>>,
    partiesOf: (asked) => router().partiesOf(asked), registry: createOfficialRegistry().asView(), strike: () => {}
  })
}

/** The AI models package over what `rig` holds, with the refusals the browser hands a page. */
const modelsPage = (r: ReturnType<typeof modelsRig>): IntegrationImplementation => createProvider({ ...r.shared, errors: host, now: Date.now })

/** Claude Code first and an API key second, each offering the same two models, with the paid switch of both packages off. */
async function setup (over: { readonly page?: (answers: IntegrationImplementation) => Promise<IntegrationImplementation> } = {}) {
  const fake = fakeNative({ models: LISTED })
  made.push(fake)
  const stored = new Map<string, string>()
  const settings = createSettings({ getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => { stored.set(key, value) }, removeItem: (key) => { stored.delete(key) } })
  const start = (): IntegrationImplementation => createClaudeProvider({ native: fake.native, settings, host, now: Date.now, changed: () => {} }).implementation
  let claude = start()

  const paid = modelsRig()
  Object.assign(paid.engine, { knownOf: async (_kind: unknown, id: string) => ({ id, name: id }) })
  await paid.add({ models: [model(OPUS), model('claude-haiku-4-5')] })

  const rigged: Rig = routerRig([
    installed('claude-code', async () => over.page === undefined ? claude : await over.page(claude), () => rigged.router),
    installed('models', async () => modelsPage(paid), () => rigged.router)
  ], { sites: [SITE, AGENT] })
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
