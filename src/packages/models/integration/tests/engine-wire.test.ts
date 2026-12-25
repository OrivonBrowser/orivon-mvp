// The engine port as the package runs it (`engine-adapter.ts`), over a real request: what the service is sent, what of a conversation is given back to
// whom, and that the key leaves only by the guarded `fetch`. The service is a fixture on a loopback port, or a `fetch` the test writes.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_OUTPUT_TOKENS } from '../../../../standards/llm/model-types.js'
import { planRequestBody } from '../../plan/plan-request.js'
import { createEngine } from '../engine-adapter.js'
import type { EngineCall, EngineItem, EngineModel, EngineRequest, ModelEngine } from '../../engine-port.js'
import { startModelServer } from '../../../../../test/integrations/model-server.ts'
import type { ModelServer } from '../../../../../test/integrations/model-server.ts'
import { ASK, model, read } from './support.js'

// test:changed reads src/packages/models/engine/

const KEY = 'sk-engine-wire-key-0123456789'
const SIGNATURE = 'fixture-signature'
const TOOL = { name: 'get_time', description: 'Tells the time.', parameters: '{"type":"object","properties":{}}' }
const CLAUDE = model('claude-sonnet-5-5', { contextTokens: 200000, outputTokens: 64000 })

let server: ModelServer
beforeAll(async () => { server = await startModelServer({ flavor: 'anthropic', key: KEY }) })
afterAll(async () => { await server.close() })
beforeEach(() => { server.requests.length = 0 })

const engineNow = (): ModelEngine => createEngine({ planRequest: planRequestBody, now: Date.now })
function call (request: EngineRequest, over: Partial<EngineCall> = {}, entry: EngineModel = CLAUDE): EngineCall {
  return { connection: { id: 'model-0123456789ab', kind: 'anthropic', name: 'Fixture', baseUrl: server.baseUrl, models: [entry] }, model: entry, apiKey: KEY, request, fetch: async (url, init) => await fetch(url, init), signal: new AbortController().signal, ...over }
}
const lastBody = (): { max_tokens?: number } => JSON.parse(server.requests.at(-1)?.body ?? '{}') as { max_tokens?: number }

describe('the output a request may be answered with', () => {
  it('is the default the module\'s meter counts when the request names none, and the named limit up to what the model can write', async () => {
    const engine = engineNow()
    const sent = async (extra: Partial<EngineRequest>): Promise<unknown> => { await read(engine.answer(call({ ...ASK, ...extra }))); return lastBody().max_tokens }
    expect(await sent({})).toBe(DEFAULT_OUTPUT_TOKENS)
    expect(await sent({ maxOutputTokens: 100 })).toBe(100)
    expect(await sent({ maxOutputTokens: 20_000 })).toBe(20_000)
    expect(await sent({ maxOutputTokens: 900_000 })).toBe(64_000)
  }, 60_000)
})

describe('the signed thinking of a conversation', () => {
  const FIRST = ASK.input[0] as EngineRequest['input'][number]
  async function twoSteps (first: Partial<EngineCall>, second: Partial<EngineCall>): Promise<string> {
    const engine = engineNow()
    const ask = async (input: EngineRequest['input'], over: Partial<EngineCall>) => await read(engine.answer(call({ input, tools: [TOOL], conversationId: 'conversation-1' }, over)))
    server.queue('thinking-tool')
    const answer = await ask([FIRST], first)
    expect(answer.error).toBeUndefined()
    const turn: EngineRequest['input'][number] = {
      role: 'assistant',
      parts: [
        { type: 'text', text: answer.items.flatMap((item: EngineItem) => item.type === 'text' ? [item.text ?? ''] : []).join('') },
        ...answer.items.flatMap((item: EngineItem) => item.type === 'toolCall' ? [{ type: 'toolCall' as const, id: item.id ?? '', name: item.name ?? '', arguments: item.arguments ?? '{}' }] : [])
      ]
    }
    await ask([FIRST, turn, { role: 'tool', toolCallId: 'toolu_1', parts: [{ type: 'text', text: '12:00' }] }], second)
    return server.requests.at(-1)?.body ?? ''
  }

  it('is given back to the asker that had it, under the same key', async () => {
    expect(await twoSteps({ caller: 'site-a' }, { caller: 'site-a' })).toContain(SIGNATURE)
  }, 60_000)

  it('is never given to another asker that wrote the same conversation id', async () => {
    expect(await twoSteps({ caller: 'site-a' }, { caller: 'site-b' })).not.toContain(SIGNATURE)
  }, 60_000)

  it('is kept for no call the browser names no asker for', async () => {
    expect(await twoSteps({}, {})).not.toContain(SIGNATURE)
  }, 60_000)

  it('is forgotten with its connection', async () => {
    const engine = engineNow()
    server.queue('thinking-tool')
    await read(engine.answer(call({ ...ASK, tools: [TOOL], conversationId: 'conversation-1' }, { caller: 'site-a' })))
    expect(engine.thinkingHeld('model-0123456789ab').turns).toBe(1)
    engine.forget('model-0123456789ab')
    expect(engine.thinkingHeld('model-0123456789ab').turns).toBe(0)
  }, 60_000)
})

describe('where a key goes', () => {
  const HOSTED = { id: 'model-0123456789ab', kind: 'openai', name: 'Test', baseUrl: 'https://api.openai.com/v1', models: [model('small')] } as const
  const redirecting = (seen: Array<{ url: string, redirect: unknown }>): EngineCall['fetch'] => async (url, init) => {
    seen.push({ url, redirect: init?.redirect })
    return new Response(null, { status: 302, headers: { location: 'https://elsewhere.example.test/' } })
  }
  const atItsOwnService = (seen: Array<{ url: string, redirect: unknown }>): void => {
    expect(seen.length).toBeGreaterThan(0)
    for (const each of seen) expect([new URL(each.url).origin, each.redirect]).toEqual(['https://api.openai.com', 'error'])
  }

  it('asks an answer of the connection\'s own service and follows no redirect', async () => {
    const seen: Array<{ url: string, redirect: unknown }> = []
    const answer = await read(engineNow().answer({ connection: HOSTED, model: model('small'), apiKey: KEY, request: ASK, fetch: redirecting(seen), signal: new AbortController().signal }))
    expect(answer.error).toBeDefined()
    atItsOwnService(seen)
  }, 30_000)

  it('asks the list of models of the connection\'s own service and follows no redirect', async () => {
    const seen: Array<{ url: string, redirect: unknown }> = []
    expect((await engineNow().list({ kind: 'openai', baseUrl: HOSTED.baseUrl, key: KEY, fetch: redirecting(seen) })).ok).toBe(false)
    atItsOwnService(seen)
  }, 30_000)
})

describe('a model server of the person\'s own that sends little', () => {
  const chunk = (delta: unknown, finish: string | null = null): string => `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'small', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
  const answering = (...chunks: string[]): EngineCall['fetch'] => async () => new Response(`${chunks.join('')}data: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
  const LOCAL = { id: 'model-0123456789ab', kind: 'openai-compatible', name: 'Local', baseUrl: 'http://127.0.0.1:1234/v1', models: [model('small')] } as const
  const ask = async (fetch: EngineCall['fetch']) => await read(engineNow().answer(call({ ...ASK, tools: [TOOL] }, { connection: LOCAL, fetch }, model('small'))))

  it('has its answer counted when it sends no usage', async () => {
    const answer = await ask(answering(chunk({ content: 'hello' }), chunk({}, 'stop')))
    expect(answer.final?.usage.inputTokens).toBeGreaterThan(0)
    expect(answer.final?.usage.outputTokens).toBe(5)
  }, 60_000)

  it('has a tool call with no id carried to the caller with one', async () => {
    const answer = await ask(answering(chunk({ tool_calls: [{ index: 0, type: 'function', function: { name: 'get_time', arguments: '{}' } }] }), chunk({}, 'tool_calls')))
    expect(answer.error).toBeUndefined()
    const made = answer.items.find((item: EngineItem) => item.type === 'toolCall')
    expect(made?.id).not.toBe('')
  }, 60_000)

  it('is told apart from a road that failed when what it sends is no item', async () => {
    const answer = await ask(answering(chunk({ tool_calls: [{ index: 0, id: 'a', type: 'function', function: { arguments: '{}' } }] }), chunk({}, 'tool_calls')))
    expect(answer.error).toMatchObject({ kind: 'rejected' })
  }, 60_000)
})
