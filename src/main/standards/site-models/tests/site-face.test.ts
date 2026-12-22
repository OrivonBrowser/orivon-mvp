// What a site reads of the person's models through the face: one list in the browser's own ids, a call answered by the first connection in the person's
// order that offers the model and passes the rule about who pays, and nothing a site can send that picks a connection. Over the real router and module.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { CLAUDE_CODE_ID } from '../../claude-code/limits.js'
import { failureError } from '../../model-providers/failure-kinds.js'
import { HELLO, MODEL, OTHER_SITE, SITE, SONNET_KNOWN, answers, failsAfterFirst, failsFirst, fake, model, modelsOf, refusesAtOnce, respondOf, rig } from './face-support.js'

const KEY_CONNECTION = 'model-aaaaaaaaaaaa'
const AGGREGATOR = 'model-bbbbbbbbbbbb'
const LOCAL = 'model-eeeeeeeeeeee'
const SONNET = SONNET_KNOWN.id

/** An API key and a plan that offer the same model: the key by the maker's id, the plan by an alias of its own, both saying which model it is. */
function pair (over: { plan?: Parameters<typeof fake>[0]['respond'], key?: Parameters<typeof fake>[0]['respond'] } = {}) {
  const key = fake({ id: KEY_CONNECTION, billing: 'per-request', models: [model('claude-sonnet-5-5', { known: SONNET_KNOWN, contextTokens: 1_000_000, outputTokens: 128_000, images: true })], ...over.key === undefined ? {} : { respond: over.key } })
  const plan = fake({ id: CLAUDE_CODE_ID, billing: 'subscription', models: [model('sonnet', { known: SONNET_KNOWN, contextTokens: 200_000, outputTokens: 32_000, images: false })], ...over.plan === undefined ? {} : { respond: over.plan } })
  return { key, plan }
}

describe('models, for a site', () => {
  it('is one entry for a model two connections offer, under the browser\'s id and name, with the least either allows', async () => {
    const { key, plan } = pair()
    const listed = await modelsOf(rig([key, plan]))
    expect(listed).toEqual([{ id: SONNET, name: 'Claude Sonnet 5.5', contextTokens: 200_000, outputTokens: 32_000, tools: true, images: false }])
  })

  it('does not change with the order of the connections', async () => {
    const { key, plan } = pair()
    const rigged = rig([key, plan])
    const before = await modelsOf(rigged)
    rigged.order = [plan, key]
    expect(await modelsOf(rigged)).toEqual(before)
  })

  it('names a model no provider says it knows by an id of this site alone, and by what it can do', async () => {
    const local = fake({ id: LOCAL, billing: 'none', models: [model('llama3.2:latest', { name: 'Llama 3.2', images: false })] })
    const rigged = rig([local])
    const mine = await modelsOf(rigged, SITE) as Array<{ id: string, name: string }>
    const theirs = await modelsOf(rigged, OTHER_SITE) as Array<{ id: string }>
    const again = await modelsOf(rigged, SITE) as Array<{ id: string }>
    expect(mine).toHaveLength(1)
    expect(mine[0]?.id).toMatch(/^m-[0-9a-f]{24}$/)
    expect(again[0]?.id).toBe(mine[0]?.id)
    expect(theirs[0]?.id).not.toBe(mine[0]?.id)
    expect(mine[0]?.name).toBe('Chat model with tools')
    expect(JSON.stringify(mine)).not.toMatch(/llama|latest|Llama/)
  })

  it('leaves out a connection that cannot list, and is unavailable when none can', async () => {
    const down = fake({ id: AGGREGATOR, billing: 'per-request', models: async () => { throw failureError('auth') } })
    const { key } = pair()
    expect(await modelsOf(rig([down, key]))).toHaveLength(1)
    expect(await modelsOf(rig([down]))).toMatchObject({ code: 'unavailable' })
  })

  describe('with a connection that never answers', () => {
    beforeEach(() => { vi.useFakeTimers() })
    afterEach(() => { vi.useRealTimers() })

    it('lists what the others hold without waiting for it', async () => {
      const hung = fake({ id: AGGREGATOR, billing: 'per-request', models: () => new Promise(() => {}) })
      const { key } = pair()
      const pending = modelsOf(rig([hung, key]))
      await vi.advanceTimersByTimeAsync(6_000)
      expect(await pending).toHaveLength(1)
    })
  })

  it('is each provider\'s own list, in its own ids, for an integration of the person and for the browser', async () => {
    const { key, plan } = pair()
    const rigged = rig([key, plan])
    const integration = integrationPrincipal(SITE, 'assistant') ?? ''
    expect(rigged.face.providersFor(MODEL, integration)).toEqual(rigged.order)
    expect(rigged.face.providersFor(MODEL, 'internal:browser')).toEqual(rigged.order)
    expect(rigged.face.providersFor(MODEL)).toEqual(rigged.order)
    expect(rigged.face.providersFor(MODEL, SITE)).not.toEqual(rigged.order)
    expect(rigged.face.providersFor('NAMES_0_1', SITE)).toEqual([])
  })
})

describe('respond, for a site', () => {
  it('is answered by the first connection in the person\'s order that offers the model, which is asked by its own id', async () => {
    const aggregator = fake({ id: AGGREGATOR, billing: 'per-request', models: [model('anthropic/claude-sonnet-5.5', { known: SONNET_KNOWN })] })
    const { key, plan } = pair()
    const rigged = rig([aggregator, key, plan])
    const answer = await respondOf(rigged, { model: SONNET })
    expect(answer.error).toBeUndefined()
    expect(answer.items).toEqual(HELLO)
    expect(aggregator.asked.find((each) => each.fn === 'respond')?.request?.model).toBe('anthropic/claude-sonnet-5.5')
    expect(key.asked.filter((each) => each.fn === 'respond')).toEqual([])
  })

  it('follows the person when they move another connection first, and the site reads the same bytes beside the text', async () => {
    const { key, plan } = pair({ key: answers([{ type: 'text', text: 'From the key' }]), plan: answers([{ type: 'text', text: 'From the plan' }]) })
    const rigged = rig([key, plan])
    const first = await respondOf(rigged, { model: SONNET })
    rigged.order = [plan, key]
    const second = await respondOf(rigged, { model: SONNET })
    expect(first.items).toEqual([{ type: 'text', text: 'From the key' }])
    expect(second.items).toEqual([{ type: 'text', text: 'From the plan' }])
    expect(plan.asked.find((each) => each.fn === 'respond')?.request?.model, 'the program is asked by its alias').toBe('sonnet')
    expect(key.asked.find((each) => each.fn === 'respond')?.request?.model).toBe('claude-sonnet-5-5')
    expect(JSON.stringify({ ...second, items: [] })).toBe(JSON.stringify({ ...first, items: [] }))
  })

  it('is answered by a model no provider says it knows through the id of this site, and by no other site\'s id for it', async () => {
    const local = fake({ id: LOCAL, billing: 'none', models: [model('llama3.2:latest')] })
    const rigged = rig([local])
    const mine = (await modelsOf(rigged, SITE) as Array<{ id: string }>)[0]?.id ?? ''
    const theirs = (await modelsOf(rigged, OTHER_SITE) as Array<{ id: string }>)[0]?.id ?? ''
    expect((await respondOf(rigged, { model: mine }, SITE)).items).toEqual(HELLO)
    expect(local.asked.find((each) => each.fn === 'respond')?.request?.model).toBe('llama3.2:latest')
    expect(await respondOf(rigged, { model: theirs }, SITE)).toMatchObject({ error: { code: 'unavailable' } })
  })

  it('does not take a connection\'s own id for a model, nor one it does not offer', async () => {
    const aggregator = fake({ id: AGGREGATOR, billing: 'per-request', models: [model('anthropic/claude-sonnet-5.5', { known: SONNET_KNOWN }), model('llama3.2:latest')] })
    const rigged = rig([aggregator])
    for (const asked of ['anthropic/claude-sonnet-5.5', 'llama3.2:latest', 'sonnet', 'no-such-model']) {
      expect(await respondOf(rigged, { model: asked }), asked).toMatchObject({ items: [], error: { code: 'unavailable' } })
    }
    expect(aggregator.asked.filter((each) => each.fn === 'respond')).toEqual([])
  })

  it('has no field a site can send to pick a connection', async () => {
    const { key, plan } = pair()
    const rigged = rig([key, plan])
    for (const field of ['provider', 'connection', 'via']) {
      expect(await respondOf(rigged, { model: SONNET, [field]: key.id } as never), field).toMatchObject({ error: { code: 'invalid' } })
    }
    expect(key.asked.filter((each) => each.fn === 'respond')).toEqual([])
  })

  it('is answered by the first connection\'s default model when the request names none', async () => {
    const { key, plan } = pair()
    const rigged = rig([plan, key])
    await respondOf(rigged, {})
    expect(plan.asked.find((each) => each.fn === 'respond')?.request?.model).toBeUndefined()
    expect(key.asked.filter((each) => each.fn === 'respond')).toEqual([])
  })

  it('is answered by a plan as by an API key', async () => {
    const { plan } = pair()
    const answer = await respondOf(rig([plan]), { model: SONNET })
    expect(answer.items).toEqual(HELLO)
    expect(answer.final?.stopReason).toBe('end')
  })

  it('goes on to the next connection when the first fails before an item, and never after one', async () => {
    const { key, plan } = pair({ key: failsFirst(failureError('connection')), plan: answers([{ type: 'text', text: 'From the plan' }]) })
    expect((await respondOf(rig([key, plan]), { model: SONNET })).items).toEqual([{ type: 'text', text: 'From the plan' }])
    const broken = pair({ key: failsAfterFirst(failureError('connection')), plan: answers([{ type: 'text', text: 'From the plan' }]) })
    const after = await respondOf(rig([broken.key, broken.plan]), { model: SONNET })
    expect(after.items).toEqual([HELLO[0]])
    expect(after.error?.code).toBe('unavailable')
    expect(broken.plan.asked.filter((each) => each.fn === 'respond')).toEqual([])
  })
})

describe('respond, and who pays', () => {
  const spent = failureError('usage-limit')

  it('skips a plan that does not offer the model without counting the plan as missed', async () => {
    const plan = fake({ id: CLAUDE_CODE_ID, billing: 'subscription', models: [model('haiku')] })
    const key = fake({ id: KEY_CONNECTION, billing: 'per-request', models: [model('claude-sonnet-5-5', { known: SONNET_KNOWN })] })
    expect((await respondOf(rig([plan, key]), { model: SONNET })).items).toEqual(HELLO)
    expect(key.asked.filter((each) => each.fn === 'respond')).toHaveLength(1)
  })

  it('does not move a call from a plan that could not answer to a connection paid per request', async () => {
    const { key, plan } = pair({ plan: failsFirst(spent) })
    const rigged = rig([plan, key])
    expect(await respondOf(rigged, { model: SONNET })).toMatchObject({ items: [], error: { code: 'unavailable' } })
    expect(key.asked.filter((each) => each.fn === 'respond')).toEqual([])
  })

  it('asks no provider that does not say how it is paid once a plan could not answer, and still asks one that costs nothing', async () => {
    const plan = fake({ id: CLAUDE_CODE_ID, billing: 'subscription', models: [model('claude-sonnet-5-5', { known: SONNET_KNOWN })], respond: failsFirst(spent) })
    const unsaid = fake({ id: KEY_CONNECTION, models: [model('claude-sonnet-5-5', { known: SONNET_KNOWN })] })
    expect((await respondOf(rig([plan, unsaid]), { model: SONNET })).error).toMatchObject({ code: 'unavailable' })
    expect(unsaid.asked.filter((each) => each.fn === 'respond')).toEqual([])
    const free = fake({ id: KEY_CONNECTION, billing: 'none', models: [model('claude-sonnet-5-5', { known: SONNET_KNOWN })] })
    expect((await respondOf(rig([plan, free]), { model: SONNET })).items).toEqual(HELLO)
  })

  it('counts a plan that refused the call itself, with no stream to give back, as missed too', async () => {
    const { key, plan } = pair({ plan: refusesAtOnce(spent) })
    expect(await respondOf(rig([plan, key]), { model: SONNET })).toMatchObject({ items: [], error: { code: 'unavailable' } })
    expect(key.asked.filter((each) => each.fn === 'respond')).toEqual([])
  })

  it('counts a plan that could not list its models as missed too', async () => {
    const plan = fake({ id: CLAUDE_CODE_ID, billing: 'subscription', models: async () => { throw failureError('auth') } })
    const key = fake({ id: KEY_CONNECTION, billing: 'per-request', models: [model('claude-sonnet-5-5', { known: SONNET_KNOWN })] })
    expect(await respondOf(rig([plan, key]), { model: SONNET })).toMatchObject({ error: { code: 'unavailable' } })
    expect(key.asked.filter((each) => each.fn === 'respond')).toEqual([])
  })

  it('answers from a connection paid per request first when the person put it first', async () => {
    const { key, plan } = pair()
    expect((await respondOf(rig([key, plan]), { model: SONNET })).items).toEqual(HELLO)
    expect(plan.asked.filter((each) => each.fn === 'respond')).toEqual([])
  })

  it('counts a call against the budget of the site by what the connection that answered reported', async () => {
    const { key, plan } = pair()
    const rigged = rig([key, plan])
    await respondOf(rigged, { model: SONNET })
    expect(rigged.usedBy(SITE)).toBe(14)
  })
})
