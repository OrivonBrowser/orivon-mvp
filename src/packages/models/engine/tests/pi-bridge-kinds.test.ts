// Each kind of connection against a fixture that speaks its service's wire format (test/integrations/model-server.ts): the library's adapter for the
// kind reads the stream into the items and the final value of `LLM_0_1`, sends the key the way the service takes it, replays a tool call and its result,
// tells a refused key as `auth`, and says nothing of the platform the browser runs on.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ModelRequest } from '../../../../standards/llm/model-types.js'
import type { EngineConnection } from '../connection-kinds.js'
import { engineCall, read } from './engine-support.js'
import { FLAVOR_MODEL, startModelServer } from '../../../../../test/integrations/model-server.ts'
import type { Flavor, ModelServer } from '../../../../../test/integrations/model-server.ts'

const KEY = 'sk-kind-key-0123456789'
const KINDS_UNDER_TEST: ReadonlyArray<{ kind: Flavor, path: string, id: string, sent: (headers: Readonly<Record<string, string | undefined>>) => string | undefined }> = [
  { kind: 'openai', path: '/v1/responses', id: 'call_1_fc_fixture', sent: (h) => h.authorization },
  { kind: 'anthropic', path: '/v1/messages', id: 'toolu_1', sent: (h) => h['x-api-key'] },
  { kind: 'gemini', path: '/v1beta/openai/chat/completions', id: 'call_1', sent: (h) => h.authorization },
  { kind: 'xai', path: '/v1/responses', id: 'call_1_fc_fixture', sent: (h) => h.authorization },
  { kind: 'openrouter', path: '/api/v1/chat/completions', id: 'call_1', sent: (h) => h.authorization },
  { kind: 'ollama', path: '/v1/chat/completions', id: 'call_1', sent: (h) => h.authorization }
]

const ask = (text: string, extra: Partial<ModelRequest> = {}): ModelRequest => ({ input: [{ role: 'user', parts: [{ type: 'text', text }] }], ...extra })
const TOOL = { name: 'get_time', description: 'Tells the time.', parameters: '{"type":"object","properties":{"zone":{"type":"string"}}}' }

describe.each(KINDS_UNDER_TEST)('a connection of kind $kind', ({ kind, path, sent }) => {
  let server: ModelServer
  let connection: EngineConnection
  beforeAll(async () => {
    server = await startModelServer({ flavor: kind, key: KEY })
    connection = { id: 'model-0123456789ab', kind, name: 'Fixture', baseUrl: server.baseUrl, 
      models: [{ id: FLAVOR_MODEL[kind], name: 'Fixture model', contextTokens: 200000, outputTokens: 8192, tools: true, images: true }] }
  })
  afterAll(async () => { await server.close() })

  function provider (key = KEY) {
    server.requests.length = 0
    return engineCall(connection, key)
  }

  it('streams the text and the usage in the order the service sent them, with the key the way the service takes it', async () => {
    const call = provider()
    const answer = await read(call(ask('script:plain', { instructions: 'Answer briefly.' })))
    expect(answer.error).toBeUndefined()
    expect(answer.items.filter((item) => item.type === 'text').map((item) => item.text)).toEqual(['Hello', ', ', 'world'])
    expect(answer.final).toEqual({ stopReason: 'end', usage: { inputTokens: 10, outputTokens: 4 } })
    expect(server.requests).toHaveLength(1)
    expect(server.requests[0]).toMatchObject({ method: 'POST', model: FLAVOR_MODEL[kind], stream: true })
    expect(server.requests[0]?.path.split('?')[0]).toBe(path)
    expect(sent(server.requests[0]?.headers ?? {})).toContain(KEY)
  })

  it('streams a tool call whole, and takes the call back with its result in the next turn', async () => {
    const call = provider()
    server.queue('tool')
    const first = await read(call(ask('What time is it?', { tools: [TOOL] })))
    const asked = first.items.find((item) => item.type === 'toolCall')
    expect(asked).toMatchObject({ type: 'toolCall', name: 'get_time', arguments: '{"zone":"UTC"}' })
    expect(asked?.id).toMatch(/^[A-Za-z0-9_|-]{1,64}$/)
    expect(first.final?.stopReason).toBe('tool')
    expect(server.requests[0]?.tools).toEqual(['get_time'])
    const next: ModelRequest = { tools: [TOOL], input: [
      { role: 'user', parts: [{ type: 'text', text: 'What time is it?' }] },
      { role: 'assistant', parts: [{ type: 'toolCall', id: asked?.id ?? '', name: 'get_time', arguments: '{"zone":"UTC"}' }] },
      { role: 'tool', toolCallId: asked?.id ?? '', parts: [{ type: 'text', text: '12:00' }] }
    ] }
    const second = await read(call(next))
    expect(second.error).toBeUndefined()
    expect(second.final?.stopReason).toBe('end')
    expect(server.requests).toHaveLength(2)
  })

  it('is told as auth when the service refuses the key, with one request and no retry', async () => {
    const call = provider('sk-wrong-key-0123456789')
    const answer = await read(call(ask('x')))
    expect(answer.items).toEqual([])
    expect(answer.error).toMatchObject({ code: 'unavailable', platformCode: 'auth' })
    expect(server.requests).toHaveLength(1)
  })

  it('tells the service the name of the browser and nothing of the computer or of the library', async () => {
    const call = provider()
    await read(call(ask('x')))
    const headers = server.requests[0]?.headers ?? {}
    expect(headers['user-agent']).toBe('Orivon')
    expect(Object.keys(headers).filter((name) => name.startsWith('x-stainless'))).toEqual([])
    expect(JSON.stringify(headers)).not.toMatch(/linux|darwin|win32|node\/|pi\/|x64|arm64/i)
  })

  it('never presents itself as another program: no such name, sign-in header or words in what it sends', async () => {
    const call = provider()
    await read(call(ask('x', { instructions: 'Answer briefly.', tools: [TOOL] })))
    const request = server.requests[0]
    expect(JSON.stringify(request?.headers)).not.toMatch(/claude-cli|claude-code|oauth|x-app/i)
    expect(request?.body).not.toMatch(/Claude Code|Codex|claude_code/i)
  })
})

describe('an Anthropic key that is a plan\'s sign-in token', () => {
  it('is never sent: the call fails as auth before any request', async () => {
    const server = await startModelServer({ flavor: 'anthropic' })
    try {
      const connection: EngineConnection = { id: 'model-0123456789ab', kind: 'anthropic', name: 'Fixture', baseUrl: server.baseUrl, 
        models: [{ id: FLAVOR_MODEL.anthropic, name: 'Fixture model', contextTokens: 200000, outputTokens: 8192, tools: true, images: true }] }
      const answer = await read(engineCall(connection, 'sk-ant-oat01-0123456789')(ask('x')))
      expect(answer.error).toMatchObject({ code: 'unavailable', platformCode: 'auth' })
      expect(server.requests).toEqual([])
    } finally {
      await server.close()
    }
  })
})
