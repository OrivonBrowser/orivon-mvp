import { describe, expect, it } from 'vitest'
import { planRequestBody } from '../../plan/plan-request.js'
import { createEngine } from '../engine-adapter.js'
import { limited } from '../plan-adapter.js'
import { ASK, model, read } from './support.js'
import type { EngineCall, EngineItem } from '../../engine-port.js'

const connection = { id: 'model-0123456789ab', kind: 'openai', name: 'Test', baseUrl: 'https://api.openai.com/v1', models: [model('small')] } as const

function call (fetch: EngineCall['fetch'], over: Partial<EngineCall> = {}): EngineCall {
  return { connection, model: model('small'), apiKey: 'sk-test', request: ASK, fetch, signal: new AbortController().signal, ...over }
}

describe('the engine over the port', () => {
  it('turns a refusal into a kind with its own words, never the service\'s, and says a request left', async () => {
    const engine = createEngine({ planRequest: planRequestBody, now: Date.now })
    const answer = await read(engine.answer(call(async () => new Response('{"error":{"message":"Incorrect API key sk-leaked-9999","code":"invalid_api_key"}}', { status: 401 }))))
    expect(answer.error).toMatchObject({ kind: 'auth', sent: true })
    expect(answer.error?.message).not.toContain('sk-leaked')
  }, 30_000)

  it('sends the service a key of the asker in place of the conversation id they wrote', async () => {
    const engine = createEngine({ planRequest: planRequestBody, now: Date.now })
    const bodies: string[] = []
    const fetch = async (_url: string, init?: RequestInit): Promise<Response> => { bodies.push(String(init?.body)); return new Response('{}', { status: 500 }) }
    await read(engine.answer(call(fetch, { request: { ...ASK, conversationId: 'my-own-conversation' }, caller: 'site-a' })))
    await read(engine.answer(call(fetch, { request: { ...ASK, conversationId: 'my-own-conversation' }, caller: 'site-b' })))
    const keys = bodies.map((body) => (JSON.parse(body) as { prompt_cache_key?: string }).prompt_cache_key)
    expect(bodies.join()).not.toContain('my-own-conversation')
    expect(keys[0]).toBeTruthy()
    expect(keys[0]).not.toBe(keys[1])
  }, 30_000)
})

describe('the plan\'s output limit', () => {
  it('ends the answer as length at the request\'s limit and stops the request upstream', async () => {
    let stopped = false
    async function * answer (): AsyncGenerator<EngineItem, { stopReason: 'end', usage: { inputTokens: number, outputTokens: number } }> {
      yield { type: 'text', text: 'word '.repeat(100) }
      yield { type: 'text', text: 'more' }
      return { stopReason: 'end', usage: { inputTokens: 1, outputTokens: 1 } }
    }
    const cut = await read(limited(answer(), { ...ASK, maxOutputTokens: 5 }, () => { stopped = true }))
    expect(cut.final?.stopReason).toBe('length')
    expect(cut.items).toHaveLength(1)
    expect((cut.items[0]?.text ?? '').length).toBeLessThan(20)
    expect(stopped).toBe(true)
  })
})
