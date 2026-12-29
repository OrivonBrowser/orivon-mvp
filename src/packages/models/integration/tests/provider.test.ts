import { describe, expect, it } from 'vitest'
import { ASK, context, fakePlan, fakeSecrets, model, read, rig } from './support.js'

const call = async (r: ReturnType<typeof rig>, request: object = ASK, over: Parameters<typeof context>[0] = {}) => await read(r.provider.respond?.(context(over), request))
const models = async (r: ReturnType<typeof rig>) => await r.provider.models?.(context()) as Array<{ id: string, known?: object }>
const ran = (r: ReturnType<typeof rig>): string[] => r.engine.calls.map((each) => each.connection.id)

describe('the list of models', () => {
  it('lists every model of the connections that are on, once, with the maker\'s id where the engine knows it', async () => {
    const r = rig()
    await r.add({ models: [model('small')] })
    await r.local()
    const off = await r.add({ models: [model('secret')] })
    r.store.change(off, { on: false })
    const list = await models(r)
    expect(list.map((each) => each.id)).toEqual(['small', 'large'])
    expect(list[1]).toMatchObject({ known: { id: 'maker/large', name: 'Large' } })
    expect(list[0]).not.toHaveProperty('known')
  })

  it('is unavailable with no connection, or only one whose key is missing', async () => {
    const r = rig()
    await expect(models(r)).rejects.toThrow()
    const hosted = await r.add()
    r.keys.remove(hosted)
    await expect(models(r)).rejects.toThrow()
  })

  it('still lists the models of a plan that is signed out while paying per request is off, so a call for one is the plan\'s; not one that is off, nor with paying allowed', async () => {
    const plan = fakePlan()
    const r = rig({ plan })
    const id = await r.plan()
    plan.signedOut.add(id)
    expect((await models(r)).map((each) => each.id)).toEqual(['small'])
    r.store.setPaid(true)
    await expect(models(r)).rejects.toThrow()
    r.store.setPaid(false)
    r.store.change(id, { on: false })
    await expect(models(r)).rejects.toThrow()
  })
})

describe('a call', () => {
  it('is answered by the first connection in the person\'s order with its key read for that call, and counted', async () => {
    const r = rig()
    const first = await r.add()
    await r.local()
    const answer = await call(r)
    expect(answer.items).toEqual([{ type: 'text', text: 'Hello' }])
    expect(answer.final?.stopReason).toBe('end')
    expect(ran(r)).toEqual([first])
    expect(r.engine.calls[0]).toMatchObject({ apiKey: `sk-key-of-${first}`, caller: 'site-a', model: { id: 'small' } })
    expect(r.usage.today(first)).toMatchObject({ calls: 1, inputTokens: 10, outputTokens: 4, outcomes: { end: 1 } })
  })

  it('gives a server of this computer a stand-in key', async () => {
    const r = rig()
    await r.local()
    await call(r)
    expect(r.engine.calls[0]?.apiKey).toBe('orivon-local')
  })

  it('runs the model named, else the one chosen while it is listed, else the first', async () => {
    const r = rig()
    const id = await r.add()
    r.store.setChoice(id, { model: 'large', effort: 'high' })
    await call(r)
    await call(r, { ...ASK, model: 'small' })
    r.store.setChoice(id, { model: 'gone' })
    await call(r)
    expect(r.engine.calls.map((each) => each.model.id)).toEqual(['large', 'small', 'small'])
    expect(r.engine.calls[0]?.effort).toBe('high')
    expect(r.engine.calls[1]).not.toHaveProperty('effort')
  })

  it('passes over a connection whose model cannot do what is asked, and is unavailable when none can, never invalid', async () => {
    const asking = { ...ASK, tools: [{ name: 't', description: 'd', parameters: '{}' }] }
    const r = rig()
    await r.add({ models: [model('small', { tools: false })] })
    const second = await r.local()
    await call(r, asking)
    expect(ran(r)).toEqual([second])

    const none = rig()
    await none.add({ models: [model('small', { tools: false })] })
    const failed = (await call(none, asking)).error
    expect(failed).toBeDefined()
    expect(failed?.code).toBeUndefined()
    expect(ran(none)).toEqual([])
  })

  it('does not move from a plan whose model cannot do what is asked to a connection that bills, while paying is off', async () => {
    const r = rig({ plan: fakePlan() })
    r.store.setModels(await r.plan(), [model('small', { images: false })])
    await r.add({ models: [model('small', { images: true })] })
    r.store.setPaid(false)
    const picture = { input: [{ role: 'user', parts: [{ type: 'image', mediaType: 'image/png', data: new Uint8Array(4) }] }] }
    expect((await call(r, picture)).error?.code).toBe('limit')
    expect(ran(r)).toEqual([])
  })

  it('passes over a connection that does not list the model, and is unavailable when none does', async () => {
    const r = rig()
    await r.add({ models: [model('small')] })
    const second = await r.local()
    await call(r, { ...ASK, model: 'large' })
    expect(ran(r)).toEqual([second])
    const none = await call(r, { ...ASK, model: 'nope' })
    expect(none.error).toBeDefined()
    expect(none.error?.code).toBeUndefined()
  })

  it('moves to the next connection when one fails before its first item, and not after', async () => {
    const r = rig()
    const first = await r.add()
    const second = await r.local()
    r.engine.answers.set(first, 'connection')
    expect((await call(r)).final?.stopReason).toBe('end')
    expect(ran(r)).toEqual([first, second])
    expect(r.health.stateOf(first)).toBe('failing')
    expect(r.usage.today(first).outcomes).toEqual({ connection: 1 })
    r.engine.calls.length = 0
    r.engine.answers.set(first, 'fails-after-item')
    const broken = await call(r)
    expect(broken.error).toBeDefined()
    expect(ran(r)).toEqual([first])
  })

  it('refuses a request that breaks the rules as invalid, has none for one no model can take, and asks nothing', async () => {
    const r = rig()
    await r.add()
    expect((await call(r, { input: [] })).error?.code).toBe('invalid')
    expect((await call(r, { input: [{ role: 'user', parts: [{ type: 'image', mediaType: 'image/png', data: new Uint8Array([1]) }] }] })).error).toMatchObject({ message: 'no connection can answer' })
    expect(r.engine.calls).toEqual([])
  })

  it('ends cancelled when the router withdraws it', async () => {
    const r = rig()
    const id = await r.add()
    const stop = new AbortController()
    stop.abort()
    r.engine.answers.set(id, 'connection')
    const answer = await call(r, ASK, { signal: stop.signal })
    expect(answer.final?.stopReason).toBe('cancelled')
    expect(r.health.stateOf(id)).toBe('connected')
  })

  it('arms no timer for a call with no deadline', async () => {
    const r = rig()
    await r.add()
    expect((await call(r, ASK, { deadlineAt: Number.POSITIVE_INFINITY })).final?.stopReason).toBe('end')
  })
})

describe('who pays', () => {
  const planned = async () => {
    const r = rig({ plan: fakePlan() })
    const plan = await r.plan()
    const metered = await r.add()
    return { r, plan, metered }
  }

  it('does not go from a plan that missed to a connection paid per request, and ends limit with no words about the service', async () => {
    const { r, plan } = await planned()
    r.engine.answers.set(plan, 'usage-limit')
    const answer = await call(r)
    expect(answer.error?.code).toBe('limit')
    expect(answer.error?.message).not.toMatch(/plan.*spent|ChatGPT|api\./)
    expect(ran(r)).toEqual([plan])
  })

  it('does not go from a plan that is signed out, or has no sign-in here, to a connection paid per request', async () => {
    const plan = fakePlan()
    const r = rig({ plan })
    const planned = await r.plan()
    await r.add()
    plan.signedOut.add(planned)
    expect((await call(r)).error?.code).toBe('limit')
    expect(ran(r)).toEqual([])
  })

  it('holds back a connection paid per request when a row above the package was passed over, and no other kind', async () => {
    const paid = rig()
    await paid.add()
    expect((await call(paid, ASK, { passedOver: true })).error?.code).toBe('limit')
    expect(paid.engine.calls).toEqual([])
    const free = rig()
    await free.add()
    await free.local()
    expect((await call(free, ASK, { passedOver: true })).final?.stopReason).toBe('end')
    expect(free.engine.calls.map((each) => each.connection.name)).toEqual(['Home'])
    const allowed = rig()
    await allowed.add()
    allowed.store.setPaid(true)
    expect((await call(allowed, ASK, { passedOver: true })).final?.stopReason).toBe('end')
  })

  it('goes on to a connection paid per request when the person turned that on', async () => {
    const { r, plan, metered } = await planned()
    r.store.setPaid(true)
    r.engine.answers.set(plan, 'usage-limit')
    expect((await call(r)).final?.stopReason).toBe('end')
    expect(ran(r)).toEqual([plan, metered])
  })

  it('still asks a connection that costs nothing, and only then ends limit', async () => {
    const { r, plan } = await planned()
    const local = await r.local()
    r.engine.answers.set(plan, 'usage-limit')
    expect((await call(r)).final?.stopReason).toBe('end')
    expect(ran(r)).toEqual([plan, local])
    r.engine.answers.set(local, 'connection')
    expect((await call(r)).error?.code).toBe('limit')
  })

  it('leaves a spent plan alone until it is due, and still ends limit', async () => {
    const { r, plan } = await planned()
    r.engine.answers.set(plan, 'usage-limit')
    await call(r)
    r.engine.calls.length = 0
    expect((await call(r)).error?.code).toBe('limit')
    expect(ran(r)).toEqual([])
    r.advance(11 * 60_000)
    await call(r)
    expect(ran(r)).toEqual([plan])
  })

  it('counts a plan that does not list the model as not tried: the answer is another connection\'s, or unavailable', async () => {
    const { r, metered } = await planned()
    await call(r, { ...ASK, model: 'large' })
    expect(ran(r)).toEqual([metered])
  })

  it('asks a connection paid per request that comes first, whatever the switch', async () => {
    const { r, metered } = await planned()
    r.store.move(metered, 'up')
    await call(r)
    expect(ran(r)).toEqual([metered])
  })
})

describe('where a key is', () => {
  it('is kept sealed, opened for the call, and in memory only where nothing can be sealed', async () => {
    const r = rig()
    const id = await r.add()
    expect([...r.kept.held.values()].join()).not.toContain(`sk-key-of-${id}`)
    const open = rig({ secrets: fakeSecrets(false) })
    const second = await open.add()
    expect([...open.kept.held.keys()]).not.toContain(`key:${second}`)
    await call(open)
    expect(open.engine.calls[0]?.apiKey).toBe(`sk-key-of-${second}`)
  })
})

describe('what is kept of a call', () => {
  it('holds no site, conversation, model or word of it, whether it was answered, refused or asked for a model nobody lists', async () => {
    const r = rig()
    await r.add()
    const over = { siteId: 'https://private-site.eth' }
    await call(r, { ...ASK, conversationId: 'my-conversation' }, over)
    await call(r, { ...ASK, model: 'alice@example.com' }, over)
    await call(r, { input: [] }, over)
    expect([...r.kept.held].filter(([name]) => !name.startsWith('key:') && name !== 'connections').join()).not.toMatch(/private-site|my-conversation|alice|weather|Hello|small|large/)
  })

  it('takes no model it was asked for into the connections kept', async () => {
    const r = rig()
    await r.add()
    await call(r, { ...ASK, model: 'alice@example.com' }, { siteId: 'https://private-site.eth' })
    expect([...r.kept.held.values()].join()).not.toMatch(/alice|private-site/)
  })
})

describe('a call nobody reads any more', () => {
  it.each(['the reader stops', 'the router withdraws it'])('ends the request at the service when %s', async (how) => {
    const r = rig()
    await r.add()
    let signal: AbortSignal | undefined
    r.engine.answer = async function * (asked) {
      signal = asked.signal
      yield { type: 'text', text: 'One' }
      await new Promise<void>((resolve) => { asked.signal.addEventListener('abort', () => { resolve() }, { once: true }) })
      return { stopReason: 'cancelled', usage: { inputTokens: 1, outputTokens: 1 } }
    }
    const stop = new AbortController()
    const stream = r.provider.respond?.(context({ signal: stop.signal }), ASK) as AsyncGenerator<unknown, unknown>
    await stream.next()
    expect(signal?.aborted).toBe(false)
    if (how === 'the reader stops') await stream.return(undefined)
    else { const next = stream.next(); stop.abort(); await next }
    expect(signal?.aborted).toBe(true)
  })
})

describe('a connection to a plan', () => {
  it('is asked with the sign-in\'s access token and never with anything kept as a key', async () => {
    const r = rig({ plan: fakePlan() })
    const id = await r.plan()
    await r.keys.put(id, 'sk-kept-under-the-plan')
    await call(r)
    expect(r.engine.calls[0]?.apiKey).toBe('access')
  })

  it('is not asked at all where there is no way to sign in', async () => {
    const r = rig()
    const id = await r.plan()
    await r.keys.put(id, 'sk-kept-under-the-plan')
    expect((await call(r)).error).toBeDefined()
    expect(r.engine.calls).toEqual([])
  })
})
