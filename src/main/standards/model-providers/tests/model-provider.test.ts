import { describe, expect, it } from 'vitest'
import { FAILURE_WORDS } from '../failure-kinds.js'
import { ASK, CONNECTION, LOCAL, NOW, answering, build, context, failingOnTheWire, fakeRunner, message, read } from './provider-support.js'
import type { StoredChoice } from '../model-choice.js'
import type { EffortLevel, ModelRequest } from '../model-types.js'

const respond = async (built: Awaited<ReturnType<typeof build>>, request: ModelRequest = ASK, ctx = context()) => await built.provider.call('LLM_0_1', 'respond', [request], ctx)

describe('models', () => {
  it('lists the models of the connection, a copy each, once it holds a key', async () => {
    const built = await build()
    const listed = await built.provider.call('LLM_0_1', 'models', [], context()) as Array<Record<string, unknown>>
    expect(listed.map((model) => model.id)).toEqual(['small', 'large'])
    expect(listed[0]).toEqual({ id: 'small', name: 'Small', contextTokens: 8192, outputTokens: 1024, tools: true, images: false })
  })

  it('is unavailable, with the reason auth, while a hosted service has no key', async () => {
    const built = await build({ key: null })
    await expect(built.provider.call('LLM_0_1', 'models', [], context())).rejects.toMatchObject({ code: 'unavailable', platformCode: 'auth' })
  })

  it('lists the models of a server on this computer with no key at all', async () => {
    const built = await build({ connection: LOCAL, key: null })
    expect(await built.provider.call('LLM_0_1', 'models', [], context())).toHaveLength(2)
  })

  it('knows no other function', async () => {
    const built = await build()
    await expect(built.provider.call('LLM_0_1', 'chat', [], context())).rejects.toMatchObject({ code: 'invalid' })
  })
})

describe('respond', () => {
  it('streams the items of the answer, then the final value, and asks the library with the key and the whole request', async () => {
    const built = await build()
    const answer = await read(await respond(built))
    expect(answer.items).toEqual([{ type: 'text', text: 'Hello' }, { type: 'text', text: ', world' }, { type: 'usage', usage: { inputTokens: 10, outputTokens: 4 } }])
    expect(answer.final).toEqual({ stopReason: 'end', usage: { inputTokens: 10, outputTokens: 4 } })
    const call = built.runner.calls[0]
    expect(call?.apiKey).toBe('sk-test-key-0123456789')
    expect(call?.entry.id).toBe('small')
    expect(call?.request).toBe(ASK)
  })

  it('serves the model the request names', async () => {
    const built = await build()
    await read(await respond(built, { ...ASK, model: 'large' }))
    expect(built.runner.calls[0]?.entry.id).toBe('large')
  })

  it('serves the model the person chose when the request names none, and the model the request names when it does', async () => {
    const built = await build({ choice: () => ({ model: 'large' }) })
    await read(await respond(built))
    expect(built.runner.calls[0]?.entry.id).toBe('large')
    await read(await respond(built, { ...ASK, model: 'small' }))
    expect(built.runner.calls[1]?.entry.id, 'a request that names a model still gets it').toBe('small')
    expect(built.ledger.entries().map((entry) => entry.model)).toEqual(['large', 'small'])
  })

  it('serves the first model when the one chosen is no longer listed, or none is chosen, and says nothing is wrong with the call', async () => {
    const gone = await build({ choice: () => ({ model: 'withdrawn' }) })
    expect((await read(await respond(gone))).error).toBeUndefined()
    expect(gone.runner.calls[0]?.entry.id).toBe('small')
    expect(gone.ledger.entries()[0]?.model).toBe('small')
    const none = await build({ choice: () => ({}) })
    await read(await respond(none))
    expect(none.runner.calls[0]?.entry.id).toBe('small')
  })

  it('reads the choice again for each call', async () => {
    let chosen: StoredChoice = { model: 'large' }
    const built = await build({ choice: () => chosen })
    await read(await respond(built))
    chosen = {}
    await read(await respond(built))
    expect(built.runner.calls.map((call) => call.entry.id)).toEqual(['large', 'small'])
  })

  it('records the call without its content, and tells the health that it answered', async () => {
    const built = await build()
    built.health.failed(CONNECTION.id, 'connection')
    await read(await respond(built))
    expect(built.ledger.entries()).toEqual([{ at: NOW, caller: 'https://bisq.eth', provider: CONNECTION.id, model: 'small', destination: 'https://api.example.test', inputTokens: 10, outputTokens: 4, outcome: 'end' }])
    expect(JSON.stringify(built.ledger.entries())).not.toMatch(/weather|sk-test/)
    expect(built.health.stateOf(CONNECTION.id)).toBe('connected')
  })

  it('refuses a request that breaks the rules of the code before it asks the library, and records it', async () => {
    const built = await build()
    const answer = await read(await respond(built, { input: [] }))
    expect(answer.error).toMatchObject({ code: 'invalid' })
    expect(built.runner.calls).toHaveLength(0)
    expect(built.ledger.entries()[0]?.outcome).toBe('invalid')
    expect(built.health.stateOf(CONNECTION.id)).toBe('connected')
  })

  it('refuses what the model cannot do as invalid, and a model the connection does not list as unavailable', async () => {
    const built = await build()
    const image: ModelRequest = { input: [{ role: 'user', parts: [{ type: 'image', mediaType: 'image/png', data: new Uint8Array(1) }] }] }
    expect((await read(await respond(built, image))).error).toMatchObject({ code: 'invalid' })
    const unknown = await read(await respond(built, { ...ASK, model: 'no-such-model-0' }))
    expect(unknown.error).toMatchObject({ code: 'unavailable', platformCode: 'model-unavailable' })
    expect(built.runner.calls).toHaveLength(0)
    expect(built.health.stateOf(CONNECTION.id), 'a model it never listed says nothing about the connection').toBe('connected')
  })

  it('records the model a refused call asked for as unlisted, never as the caller wrote it, and a model it lists by its id', async () => {
    const built = await build()
    for (const asked of ['no-such-model-0', 'alice@example.com', '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', 'ft:gpt-4o-mini:acme-corp:support-bot:9ZxYwV1']) {
      expect((await read(await respond(built, { ...ASK, model: asked }))).error).toMatchObject({ platformCode: 'model-unavailable' })
    }
    expect((await read(await respond(built, { input: [], model: 'alice@example.com' }))).error).toMatchObject({ code: 'invalid' })
    expect((await read(await respond(built, { ...ASK, model: 'large' }))).error).toBeUndefined()
    expect(built.ledger.entries().map((entry) => [entry.model, entry.outcome])).toEqual([['unlisted', 'model-unavailable'], ['unlisted', 'model-unavailable'], ['unlisted', 'model-unavailable'], ['unlisted', 'model-unavailable'], ['unlisted', 'invalid'], ['large', 'end']])
    expect(JSON.stringify(built.ledger.entries())).not.toMatch(/alice|0x5aAe|acme|no-such-model/)
  })

  it('records a model the connection lists by its id even when the request is refused as invalid, and the first one it lists for a request that names none', async () => {
    const built = await build()
    await read(await respond(built, { input: [], model: 'large' }))
    await read(await respond(built, { input: [] }))
    expect(built.ledger.entries().map((entry) => [entry.model, entry.outcome])).toEqual([['large', 'invalid'], ['small', 'invalid']])
  })

  it('records the word none for a request that names no model of a connection that lists none', async () => {
    const built = await build({ connection: { ...CONNECTION, models: [] } })
    expect((await read(await respond(built))).error).toMatchObject({ platformCode: 'model-unavailable' })
    expect(built.ledger.entries().map((entry) => entry.model)).toEqual(['none'])
  })

  it('is unavailable, and needs sign-in, while a hosted service has no key', async () => {
    const built = await build({ key: null })
    const answer = await read(await respond(built))
    expect(answer.error).toMatchObject({ code: 'unavailable', platformCode: 'auth' })
    expect(built.health.stateOf(CONNECTION.id)).toBe('needs-sign-in')
    expect(built.runner.calls).toHaveLength(0)
  })

  it('asks a server of this computer with a placeholder key when it has none', async () => {
    const built = await build({ connection: LOCAL, key: null })
    await read(await respond(built))
    expect(built.runner.calls[0]?.apiKey).toBe('orivon-local')
  })
})

describe('a conversation id', () => {
  const talk = (conversationId: string): ModelRequest => ({ ...ASK, conversationId })

  it('reaches the library as a key of the caller, never as the caller wrote it: the same for one caller twice, another for a caller that chose the same id', async () => {
    let caller = 'https://one.eth'
    const built = await build({ caller: () => caller })
    await read(await respond(built, talk('talk')))
    await read(await respond(built, talk('talk')))
    caller = 'https://two.eth'
    await read(await respond(built, talk('talk')))
    const [first, again, other] = built.runner.calls.map((call) => call.request.conversationId)
    expect(first).toBeDefined()
    expect(again).toBe(first)
    expect(other).toBeDefined()
    expect(other).not.toBe(first)
    for (const key of [first, other]) {
      expect(key).not.toBe('talk')
      expect(key).not.toContain('talk')
      expect(key).not.toMatch(/one\.eth|two\.eth/)
    }
  })

  it('changes nothing else of the request, and gives a request with no id to the library as it is', async () => {
    const built = await build()
    await read(await respond(built, { ...ASK, conversationId: 'talk', instructions: 'Answer briefly.', maxOutputTokens: 100 }))
    await read(await respond(built))
    expect(built.runner.calls[0]?.request).toMatchObject({ input: ASK.input, instructions: 'Answer briefly.', maxOutputTokens: 100 })
    expect(built.runner.calls[1]?.request).toBe(ASK)
  })

  it('is another key in another connection, since a service is told nothing that links its calls to another service\'s', async () => {
    const one = await build()
    const two = await build({ connection: LOCAL })
    await read(await respond(one, talk('talk')))
    await read(await respond(two, talk('talk')))
    expect(one.runner.calls[0]?.request.conversationId).not.toBe(two.runner.calls[0]?.request.conversationId)
  })
})

describe('a failure', () => {
  it.each([
    [429, '{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}', 'usage-limit', 'usage-limit'],
    [429, '{"error":{"code":"subscription_sharing_workplace_individual_usage_limit_exceeded"}}', 'usage-limit', 'usage-limit'],
    [401, '{"error":{"code":"invalid_api_key"}}', 'auth', 'needs-sign-in'],
    [429, '{"error":{"code":"rate_limit_exceeded"}}', 'rate-limit', 'failing'],
    [413, '', 'too-large', 'failing'],
    [404, '{"error":{"code":"model_not_found"}}', 'model-unavailable', 'failing'],
    [504, '', 'timeout', 'failing'],
    [503, '', 'connection', 'failing']
  ] as const)('of %s %s is unavailable with the reason %s, before any item', async (status, body, reason, state) => {
    const built = await build({ runner: failingOnTheWire(status, body), base: answering(status, body) })
    const answer = await read(await respond(built))
    expect(answer.items).toEqual([])
    expect(answer.error).toMatchObject({ code: 'unavailable', platformCode: reason, message: FAILURE_WORDS[reason] })
    expect(built.health.stateOf(CONNECTION.id)).toBe(state)
    expect(built.ledger.entries()[0]?.outcome).toBe(reason)
  })

  it('never puts the body of the response in the error', async () => {
    const built = await build({ runner: failingOnTheWire(401, 'private words from the service'), base: answering(401, 'private words from the service') })
    const answer = await read(await respond(built))
    expect(JSON.stringify(answer.error)).not.toContain('private words')
  })

  it('is a connection failure when the request never reaches the service', async () => {
    const runner = fakeRunner()
    runner.script = (call) => (async function * () {
      await call.fetch(`${call.connection.baseUrl}/chat/completions`)
      yield { type: 'error', reason: 'error', error: message('error', 'Connection error.') }
    })()
    const built = await build({ runner, base: async () => { throw new Error('connect ECONNREFUSED 127.0.0.1:443') } })
    expect((await read(await respond(built))).error).toMatchObject({ platformCode: 'connection' })
  })

  it('after an item is the error of the stream, and the library is not asked again', async () => {
    const runner = fakeRunner([{ type: 'text_delta', delta: 'Start' }, { type: 'error', reason: 'error', error: message('error', 'Stream ended without finish_reason') }])
    const built = await build({ runner })
    const answer = await read(await respond(built))
    expect(answer.items).toEqual([{ type: 'text', text: 'Start' }])
    expect(answer.error).toMatchObject({ code: 'unavailable', platformCode: 'connection' })
    expect(runner.calls).toHaveLength(1)
  })

  it('ends as refused, with no error, when the model would not answer', async () => {
    const runner = fakeRunner([{ type: 'error', reason: 'error', error: message('error', 'Provider finish_reason: content_filter') }])
    const answer = await read(await respond(await build({ runner })))
    expect(answer).toMatchObject({ items: [], final: { stopReason: 'refused' } })
  })
})

describe('cancel', () => {
  it('ends the library\'s request when the router withdraws the call, and answers cancelled', async () => {
    const controller = new AbortController()
    const runner = fakeRunner()
    runner.script = (call) => (async function * () {
      yield { type: 'text_delta', delta: 'Starting' }
      await new Promise<void>((resolve) => {
        if (call.signal.aborted) resolve()
        else call.signal.addEventListener('abort', () => { resolve() }, { once: true })
      })
      yield { type: 'error', reason: 'aborted', error: message('aborted') }
    })()
    const built = await build({ runner })
    const stream = (await respond(built, ASK, context({ signal: controller.signal }))) as AsyncIterator<unknown, unknown>
    expect(await stream.next()).toEqual({ done: false, value: { type: 'text', text: 'Starting' } })
    const next = stream.next()
    controller.abort()
    expect(await next).toMatchObject({ done: true, value: { stopReason: 'cancelled' } })
    expect(runner.calls[0]?.signal.aborted).toBe(true)
    expect(built.ledger.entries()[0]?.outcome).toBe('cancelled')
  })

  it('ends the library\'s request when the router stops reading', async () => {
    const runner = fakeRunner()
    runner.script = () => (async function * () {
      yield { type: 'text_delta', delta: 'One' }
      yield { type: 'text_delta', delta: 'Two' }
      await new Promise(() => {})
    })()
    const built = await build({ runner })
    const stream = (await respond(built)) as AsyncGenerator<unknown, unknown>
    await stream.next()
    await stream.return(undefined)
    expect(runner.calls[0]?.signal.aborted).toBe(true)
    expect(built.ledger.entries()[0]?.outcome).toBe('cancelled')
  })
})

describe('the effort a call is asked to work at', () => {
  const told: Array<[EffortLevel | undefined, boolean]> = []
  const withEffort = async (effort: EffortLevel | undefined, levels: readonly EffortLevel[] | undefined, over: { model?: string } = {}) => {
    told.length = 0
    const runner = fakeRunner()
    if (levels !== undefined) runner.levels.set(over.model ?? 'large', levels)
    const built = await build({ runner, choice: () => ({ ...(over.model === undefined ? { model: 'large' } : { model: over.model }), ...(effort === undefined ? {} : { effort }) }), onEffort: (ran, dropped) => { told.push([ran, dropped]) } })
    await read(await respond(built, { ...ASK }))
    return built
  }

  it('is passed to the library when the model that runs takes it, and the call says so', async () => {
    const built = await withEffort('high', ['low', 'high'])
    expect(built.runner.calls[0]?.effort).toBe('high')
    expect(told).toEqual([['high', false]])
  })

  it('is left out when the model does not take it or the library names no efforts for it, and the call says so', async () => {
    expect((await withEffort('max', ['low', 'high'])).runner.calls[0]).not.toHaveProperty('effort')
    expect(told).toEqual([[undefined, true]])
    expect((await withEffort('high', undefined)).runner.calls[0]).not.toHaveProperty('effort')
    expect(told).toEqual([[undefined, true]])
  })

  it('is none when none was chosen, and the model\'s own applies', async () => {
    const built = await withEffort(undefined, ['low', 'high'])
    expect(built.runner.calls[0]).not.toHaveProperty('effort')
    expect(told).toEqual([[undefined, false]])
  })

  it('is judged on the model that runs, a request\'s own model included, and no effort is asked of a call that was refused', async () => {
    const runner = fakeRunner()
    runner.levels.set('large', ['high'])
    const built = await build({ runner, choice: () => ({ effort: 'high' }) })
    await read(await respond(built, { ...ASK, model: 'large' }))
    await read(await respond(built, { ...ASK, model: 'small' }))
    expect(runner.calls.map((call) => call.effort)).toEqual(['high', undefined])
    await read(await respond(built, { ...ASK, model: 'no-such-model-0' }))
    expect(runner.calls).toHaveLength(2)
  })
})
