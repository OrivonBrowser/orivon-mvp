// Which models are asked to think, and what the library then sends: the catalogue's adaptive models are given thinking with its summary shown, and
// every other model, kind and unknown id is sent exactly as before. The request is the one the library builds, read from a fixture that speaks the
// Messages format (test/integrations/model-server.ts); nothing here reaches a service.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ModelEntry, ModelRequest } from '../../../../standards/llm/model-types.js'
import type { EngineConnection } from '../connection-kinds.js'
import { adaptiveModels, conversationOf, effortLevelsOf, modelOf } from '../pi-bridge.js'
import { engineCall, read } from './engine-support.js'
import { startModelServer } from '../../../../../test/integrations/model-server.ts'
import type { ModelServer } from '../../../../../test/integrations/model-server.ts'
import { CONNECTION_KINDS, KINDS } from '../connection-kinds.js'

const KEY = 'sk-thinking-key-0123456789'
const ADAPTIVE = ['claude-sonnet-5-5', 'claude-sonnet-5', 'claude-opus-5-5', 'claude-opus-5', 'claude-opus-4-8', 'claude-opus-4-7', 'claude-fable-5', 'claude-fable-5-1', 'claude-haiku-5-5'] as const
/** Models the library's catalogue names without the mark: they think only with a budget of tokens, which is never sent. */
const BUDGETED = ['claude-sonnet-4-5', 'claude-haiku-4-5', 'claude-opus-4-5'] as const
const UNKNOWN = 'claude-next-9-9'

const entry = (id: string): ModelEntry => ({ id, name: id, contextTokens: 200000, outputTokens: 8192, tools: true, images: true })
const connectionTo = (kind: EngineConnection['kind'], baseUrl: string, ids: readonly string[]): EngineConnection =>
  ({ id: 'model-0123456789ab', kind, name: 'Fixture', baseUrl, models: ids.map(entry) })
const ask = (text: string, extra: Partial<ModelRequest> = {}): ModelRequest => ({ input: [{ role: 'user', parts: [{ type: 'text', text }] }], ...extra })

interface Wire {
  readonly thinking?: unknown
  readonly output_config?: unknown
  readonly temperature?: unknown
  readonly messages?: Array<{ role: string, content: Array<{ type: string, signature?: unknown }> }>
}
const sentTo = (server: ModelServer): Wire => JSON.parse(server.requests.at(-1)?.body ?? '{}') as Wire
const betas = (server: ModelServer): string => server.requests.at(-1)?.headers['anthropic-beta'] ?? ''

describe('the models of the catalogue that think adaptively', () => {
  it('are the Claude models the library marks, and no other Anthropic model', async () => {
    const asked = await adaptiveModels('anthropic')
    for (const id of ADAPTIVE) expect(asked.has(id), id).toBe(true)
    for (const id of [...BUDGETED, UNKNOWN]) expect(asked.has(id), id).toBe(false)
  })

  it('are none for a kind that is not spoken through the Messages adapter', async () => {
    for (const kind of CONNECTION_KINDS.filter((each) => KINDS[each].api !== 'anthropic-messages')) expect([...await adaptiveModels(kind)], kind).toEqual([])
  })
})

describe('the efforts a model takes', () => {
  it('are every level for a model that thinks adaptively, `xhigh` only where the catalogue maps it natively, and none for any other model', async () => {
    const levels = await effortLevelsOf('anthropic')
    for (const id of ADAPTIVE) expect(levels.get(id), id).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
    expect(levels.get('claude-opus-4-6'), 'a 4.6 model takes no xhigh').toEqual(['low', 'medium', 'high', 'max'])
    expect(levels.get('claude-sonnet-4-6')).toEqual(['low', 'medium', 'high', 'max'])
    for (const id of [...BUDGETED, UNKNOWN]) expect(levels.has(id), id).toBe(false)
    expect([...levels.keys()].sort(), 'the same models that think').toEqual([...await adaptiveModels('anthropic')].sort())
  })

  it('are none for a kind that is not spoken through the Messages adapter', async () => {
    for (const kind of CONNECTION_KINDS.filter((each) => KINDS[each].api !== 'anthropic-messages')) expect((await effortLevelsOf(kind)).size, kind).toBe(0)
  })
})

describe('the model the library is given', () => {
  const anthropic = connectionTo('anthropic', 'https://api.anthropic.com', [...ADAPTIVE, ...BUDGETED, UNKNOWN])
  const made = async (id: string) => modelOf(anthropic, entry(id), (await adaptiveModels('anthropic')).has(id))

  it('thinks, with the library\'s adaptive mark and no other, when the catalogue marks it', async () => {
    for (const id of ADAPTIVE) expect(await made(id), id).toMatchObject({ id, api: 'anthropic-messages', reasoning: true, compat: { forceAdaptiveThinking: true } })
    expect((await made('claude-sonnet-5-5')).compat, 'no per-message effort and no binding controls').toEqual({ forceAdaptiveThinking: true })
  })

  it('does not think when the catalogue names it without the mark, nor when it does not name it', async () => {
    for (const id of [...BUDGETED, UNKNOWN]) {
      const model = await made(id)
      expect(model.reasoning, id).toBe(false)
      expect(model.compat, id).toBeUndefined()
    }
  })

  it('does not think on a kind of another adapter, whatever id it lists', async () => {
    for (const kind of CONNECTION_KINDS.filter((each) => KINDS[each].api !== 'anthropic-messages')) {
      const held = connectionTo(kind, 'https://api.example.test/v1', ['claude-sonnet-5-5'])
      const model = modelOf(held, entry('claude-sonnet-5-5'), (await adaptiveModels(kind)).has('claude-sonnet-5-5'))
      expect(model.reasoning, kind).toBe(false)
      expect(JSON.stringify(model.compat ?? {}), kind).not.toContain('forceAdaptiveThinking')
    }
  })
})

describe('what the library sends, read from a fixture of the Messages format', () => {
  let server: ModelServer
  beforeAll(async () => { server = await startModelServer({ flavor: 'anthropic', key: KEY }) })
  afterAll(async () => { await server.close() })
  beforeEach(() => { server.requests.length = 0 })

  const anthropic = (ids: readonly string[]): EngineConnection => connectionTo('anthropic', server.baseUrl, ids)
  const call = async (held: EngineConnection, request: ModelRequest) => await read(engineCall(held, KEY)(request))

  it.each(ADAPTIVE)('asks %s for adaptive thinking whose summary is shown, with no effort, no budget and no way to switch it off', async (id) => {
    const answer = await call(anthropic(ADAPTIVE), ask('x', { model: id }))
    expect(answer.error).toBeUndefined()
    const wire = sentTo(server)
    expect(server.requests[0]?.model).toBe(id)
    expect(wire.thinking).toEqual({ type: 'adaptive', display: 'summarized' })
    expect(wire.output_config, 'the model keeps its own effort').toBeUndefined()
    expect(wire.temperature).toBeUndefined()
    expect(server.requests[0]?.body).not.toMatch(/budget_tokens|disabled|block_binding|tool_addition/)
    expect(betas(server), 'no per-message effort and no binding controls').not.toMatch(/thinking-binding|mid-conversation|interleaved-thinking/)
  })

  it.each([...BUDGETED, UNKNOWN])('sends %s as it was sent before: no thinking of any kind', async (id) => {
    const answer = await call(anthropic([...BUDGETED, UNKNOWN]), ask('x', { model: id }))
    expect(answer.error).toBeUndefined()
    const wire = sentTo(server)
    expect(wire.thinking).toBeUndefined()
    expect(wire.output_config).toBeUndefined()
    expect(server.requests[0]?.body).not.toMatch(/thinking|budget_tokens|disabled/)
  })

  it.each(['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-opus-4-8', 'claude-opus-4-6'])('sends the effort asked for to %s as `output_config` alone: thinking is asked as before, with no per-message effort and no binding controls', async (id) => {
    const answer = await read(engineCall(anthropic([...ADAPTIVE, 'claude-opus-4-6']), KEY, { effort: 'max' })(ask('x', { model: id })))
    expect(answer.error).toBeUndefined()
    const wire = sentTo(server)
    expect(wire.output_config).toEqual({ effort: 'max' })
    expect(wire.thinking).toEqual({ type: 'adaptive', display: 'summarized' })
    expect(server.requests[0]?.body).not.toMatch(/budget_tokens|disabled|block_binding|tool_addition/)
    expect(betas(server), 'no per-message effort and no binding controls').not.toMatch(/thinking-binding|mid-conversation|interleaved-thinking/)
    expect(JSON.stringify(wire.messages), 'no effort marker among the messages').not.toMatch(/output_config|effort/)
  })

  it('sends no effort when none is asked for', async () => {
    await call(anthropic(ADAPTIVE), ask('x', { model: 'claude-opus-5-5' }))
    expect(sentTo(server).output_config, 'the model keeps its own effort').toBeUndefined()
  })

  it('reads the summary into reasoning items, in the order it came, before the text', async () => {
    server.queue('thinking')
    const answer = await call(anthropic(ADAPTIVE), ask('x', { model: 'claude-sonnet-5-5' }))
    expect(answer.error).toBeUndefined()
    expect(answer.items.map((item) => item.type === 'usage' ? 'usage' : `${item.type}:${item.text ?? ''}`)).toEqual(['reasoning:Weighing ', 'reasoning:the two options.', 'text:Hello', 'text:, ', 'text:world', 'usage'])
    expect(answer.final?.stopReason).toBe('end')
  })

  it('sends no thinking block for a conversation with nothing kept (no id, no store): an earlier turn is text and calls, signed by no one', async () => {
    const request: ModelRequest = { model: 'claude-opus-5-5', tools: [{ name: 'get_time', description: 'Tells the time.', parameters: '{"type":"object","properties":{}}' }], input: [
      { role: 'user', parts: [{ type: 'text', text: 'What time is it?' }] },
      { role: 'assistant', parts: [{ type: 'text', text: 'I will look.' }, { type: 'toolCall', id: 'toolu_1', name: 'get_time', arguments: '{}' }] },
      { role: 'tool', toolCallId: 'toolu_1', parts: [{ type: 'text', text: '12:00' }] },
      { role: 'assistant', parts: [{ type: 'text', text: 'It is noon.' }] },
      { role: 'user', parts: [{ type: 'text', text: 'And in an hour?' }] }
    ] }
    const library = (await conversationOf(request)).messages.filter((message) => message.role === 'assistant')
    expect(library.every((message) => message.role === 'assistant' && message.provider === 'orivon-history' && message.content.every((block) => block.type !== 'thinking')), 'the library takes the earlier turns as another model\'s, with no thinking in them').toBe(true)
    const answer = await call(anthropic(ADAPTIVE), request)
    expect(answer.error).toBeUndefined()
    const wire = sentTo(server)
    expect(wire.thinking, 'the new turn is asked to think').toEqual({ type: 'adaptive', display: 'summarized' })
    const earlier = (wire.messages ?? []).filter((message) => message.role === 'assistant')
    expect(earlier, 'both earlier turns are sent').toHaveLength(2)
    expect(earlier.flatMap((message) => message.content.map((block) => block.type))).toEqual(['text', 'tool_use', 'text'])
    expect(server.requests[0]?.body, 'no thinking block, redacted block or signature of any kind').not.toMatch(/"type":"(?:redacted_)?thinking"|signature/)
  })

  it('sends no thinking to a Claude model named on a kind spoken through another adapter', async () => {
    const chat = await startModelServer()
    try {
      const held = connectionTo('openai-compatible', chat.baseUrl, ['claude-sonnet-5-5'])
      const answer = await read(engineCall(held, KEY)(ask('x', { model: 'claude-sonnet-5-5' })))
      expect(answer.error).toBeUndefined()
      expect(chat.requests[0]?.body).not.toMatch(/thinking|reasoning/)
    } finally {
      await chat.close()
    }
  })
})
