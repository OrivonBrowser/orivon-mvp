// The model library against a server on a loopback port that speaks the OpenAI stream (test/integrations/model-server.ts): the items and the final
// value it makes, the request it sends, and each way the server can fail, read through the runner and the event mapping.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { FailureKind } from '../../../../standards/llm/failure-words.js'
import type { ModelRequest } from '../../../../standards/llm/model-types.js'
import type { EngineConnection } from '../connection-kinds.js'
import { conversationOf } from '../pi-bridge.js'
import { engineCall, read, runnerForTests } from './engine-support.js'
import { startModelServer } from '../../../../../test/integrations/model-server.ts'
import type { ModelServer, Plan } from '../../../../../test/integrations/model-server.ts'

const KEY = 'sk-placeholder-0123456789'
let server: ModelServer
let connection: EngineConnection

beforeAll(async () => {
  server = await startModelServer()
  connection = { id: 'model-0123456789ab', kind: 'openai-compatible', name: 'Fixture', baseUrl: server.baseUrl,
    models: [{ id: 'fixture-small', name: 'Fixture small', contextTokens: 8192, outputTokens: 1024, tools: true, images: false }] }
})
afterAll(async () => { await server.close() })
beforeEach(() => { server.requests.length = 0 })

function provider (held: EngineConnection = connection) {
  const runner = runnerForTests()
  return { call: engineCall(held, KEY, { runner }), runner }
}

const ask = (text: string, extra: Partial<ModelRequest> = {}): ModelRequest => ({ input: [{ role: 'user', parts: [{ type: 'text', text }] }], ...extra })

describe('the answer, read from a server', () => {
  it('streams text and usage, and sends the key, the model and the conversation', async () => {
    const { call } = provider()
    const answer = await read(call(ask('script:plain', { instructions: 'Answer briefly.' })))
    expect(answer.error).toBeUndefined()
    expect(answer.items.filter((item) => item.type === 'text').map((item) => item.text).join('')).toBe('Hello, world')
    expect(answer.final).toEqual({ stopReason: 'end', usage: { inputTokens: 10, outputTokens: 4 } })
    expect(server.requests).toHaveLength(1)
    expect(server.requests[0]).toMatchObject({ method: 'POST', path: '/v1/chat/completions', authorization: `Bearer ${KEY}`, model: 'fixture-small', messages: 2, stream: true, last: 'script:plain' })
  })

  it('streams a tool call whole, with its arguments as JSON text', async () => {
    const { call } = provider()
    server.queue('tool')
    const request = ask('What time is it?', { tools: [{ name: 'get_time', description: 'Tells the time.', parameters: '{"type":"object","properties":{"zone":{"type":"string"}}}' }] })
    const answer = await read(call(request))
    expect(answer.items.find((item) => item.type === 'toolCall')).toEqual({ type: 'toolCall', id: 'call_1', name: 'get_time', arguments: '{"zone":"UTC"}' })
    expect(answer.final?.stopReason).toBe('tool')
    expect(server.requests[0]?.tools).toEqual(['get_time'])
  })

  it('sends the tool result back as the conversation, naming the tool', async () => {
    const { call } = provider()
    const request: ModelRequest = { input: [
      { role: 'user', parts: [{ type: 'text', text: 'Time?' }] },
      { role: 'assistant', parts: [{ type: 'toolCall', id: 'call_1', name: 'get_time', arguments: '{}' }] },
      { role: 'tool', toolCallId: 'call_1', parts: [{ type: 'text', text: '12:00' }] }
    ] }
    const answer = await read(call(request))
    expect(answer.final?.stopReason).toBe('end')
    expect(server.requests[0]).toMatchObject({ messages: 3, last: '12:00' })
  })

  it('ends as refused, with no error, when the server filters the answer', async () => {
    const { call } = provider()
    server.queue('refusal')
    expect((await read(call(ask('x')))).final?.stopReason).toBe('refused')
  })

  it('holds the providers of this browser\'s connections and no other', async () => {
    const { call, runner } = provider()
    await read(call(ask('x')))
    expect(runner.providers()).toEqual([connection.id])
    runner.forget(connection.id)
    expect(runner.providers()).toEqual([])
  })
})

describe('a picture in the result of a tool', () => {
  const PICTURE = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 250)
  const base64 = Buffer.from(PICTURE).toString('base64')
  const shot = (model: string): ModelRequest => ({ model, input: [
    { role: 'user', parts: [{ type: 'text', text: 'How does the page look?' }] },
    { role: 'assistant', parts: [{ type: 'toolCall', id: 'call_1', name: 'screenshot', arguments: '{}' }] },
    { role: 'tool', toolCallId: 'call_1', parts: [{ type: 'text', text: 'the page' }, { type: 'image', mediaType: 'image/png', data: PICTURE }] }
  ] })
  const seeing = (): EngineConnection => ({ ...connection, models: [{ id: 'fixture-eyes', name: 'Fixture eyes', contextTokens: 8192, outputTokens: 1024, tools: true, images: true }] })

  it('is the image content of the library\'s tool result, beside its text, named for the call it answers', async () => {
    expect((await conversationOf(shot('fixture-eyes'))).messages[2]).toMatchObject({ role: 'toolResult', toolCallId: 'call_1', toolName: 'screenshot', content: [{ type: 'text', text: 'the page' }, { type: 'image', data: base64, mimeType: 'image/png' }] })
  })

  it('is sent to the service by a model that reads pictures', async () => {
    const { call } = provider(seeing())
    const answer = await read(call(shot('fixture-eyes')))
    expect(answer.error).toBeUndefined()
    expect(server.requests).toHaveLength(1)
    expect(server.requests[0]?.body, 'the bytes of the picture are in the request the service got').toContain(base64)
  })

  it('is refused, in the words of the rules of the code, for a model that reads none, and nothing is sent', async () => {
    const { call } = provider()
    const answer = await read(call(shot('fixture-small')))
    expect(answer.error).toMatchObject({ code: 'invalid', message: 'this model reads no images' })
    expect(server.requests).toHaveLength(0)
  })
})

describe('cancel', () => {
  it('closes the server\'s socket when the call is withdrawn', async () => {
    const { call } = provider()
    const controller = new AbortController()
    server.queue('hang')
    const stream = call(ask('x'), { signal: controller.signal })
    expect((await stream.next()).value).toMatchObject({ type: 'text', text: 'Starting' })
    const before = server.closedEarly()
    const next = stream.next()
    controller.abort()
    expect(await next).toMatchObject({ done: true, value: { stopReason: 'cancelled' } })
    await server.waitClosed(before + 1)
  })

  it('closes the server\'s socket when the reader stops reading', async () => {
    const { call } = provider()
    server.queue('hang')
    const stream = call(ask('x'))
    await stream.next()
    const before = server.closedEarly()
    await stream.return(undefined as never)
    await server.waitClosed(before + 1)
  })
})

describe('each way the server can fail', () => {
  it.each<[Plan, FailureKind]>([
    ['plan-limit', 'usage-limit'], ['workplace-limit', 'usage-limit'], ['quota', 'usage-limit'], ['rate-limit', 'rate-limit'], ['auth', 'auth'],
    ['too-large', 'too-large'], ['model-missing', 'model-unavailable'], ['server-error', 'connection']
  ])('%s before the first item is unavailable with the reason %s, once, with no retry', async (plan, reason) => {
    const { call } = provider()
    server.queue(plan)
    const answer = await read(call(ask('x')))
    expect(answer.items).toEqual([])
    expect(answer.error).toMatchObject({ code: 'unavailable', platformCode: reason })
    expect(server.requests, 'the library made one request').toHaveLength(1)
  })

  it('after the first item is the error of the stream', async () => {
    const { call } = provider()
    server.queue('stream-error')
    const answer = await read(call(ask('x')))
    expect(answer.items.some((item) => item.type === 'text')).toBe(true)
    expect(answer.error).toMatchObject({ code: 'unavailable' })
  })

  it('when the server drops the socket is a connection failure', async () => {
    const { call } = provider()
    server.queue('drop')
    const answer = await read(call(ask('x')))
    expect(answer.error).toMatchObject({ code: 'unavailable', platformCode: 'connection' })
  })

  it('when the server redirects is a failure, and the redirect is not followed', async () => {
    const { call } = provider()
    server.queue('redirect')
    const answer = await read(call(ask('x')))
    expect(answer.error).toMatchObject({ code: 'unavailable' })
    expect(server.requests).toHaveLength(1)
  })

  it('reaches only the address of the connection', async () => {
    const { call } = provider()
    await read(call(ask('x')))
    expect(server.requests.every((request) => request.path.startsWith('/v1/'))).toBe(true)
  })
})
