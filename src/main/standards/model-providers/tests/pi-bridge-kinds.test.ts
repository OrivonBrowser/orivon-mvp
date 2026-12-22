// Each kind of connection against a fixture that speaks its service's wire format (test/integrations/model-server.ts): the library's adapter for the
// kind reads the stream into the items and the final value of `LLM_0_1`, sends the key the way the service takes it, replays a tool call and its result,
// tells a refused key as `auth`, and says nothing of the platform the browser runs on.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { FLAVOR_MODEL, startModelServer } from '../../../../../test/integrations/model-server.ts'
import type { Flavor, ModelServer } from '../../../../../test/integrations/model-server.ts'
import { createFakeKeyring } from '../../../passwords/dev-password-storage.js'
import { createCallLedger } from '../call-ledger.js'
import type { ModelConnection } from '../connection.js'
import { KINDS } from '../connection-kinds.js'
import { createCredentialVault } from '../../../keyring/credential-vault.js'
import { createModelHealth } from '../model-health.js'
import { createModelProvider } from '../model-provider.js'
import type { ModelRequest } from '../model-types.js'
import { createPiRunner } from '../pi-bridge.js'
import { NOW, context, read } from './provider-support.js'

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
const live = () => context({ deadlineAt: Date.now() + 30_000 })
const TOOL = { name: 'get_time', description: 'Tells the time.', parameters: '{"type":"object","properties":{"zone":{"type":"string"}}}' }

describe.each(KINDS_UNDER_TEST)('a connection of kind $kind', ({ kind, path, sent }) => {
  let server: ModelServer
  let connection: ModelConnection
  beforeAll(async () => {
    server = await startModelServer({ flavor: kind, key: KEY })
    connection = { id: 'model-0123456789ab', kind, name: 'Fixture', baseUrl: server.baseUrl, billing: KINDS[kind].billing === 'by-address' ? 'none' : KINDS[kind].billing, addedAt: NOW, refreshedAt: NOW,
      models: [{ id: FLAVOR_MODEL[kind], name: 'Fixture model', contextTokens: 200000, outputTokens: 8192, tools: true, images: true }] }
  })
  afterAll(async () => { await server.close() })

  async function provider (key = KEY) {
    const vault = createCredentialVault({ path: join(mkdtempSync(join(tmpdir(), 'orivon-pi-kinds-')), 'credentials.json'), storage: createFakeKeyring() })
    await vault.put(connection.id, key)
    server.requests.length = 0
    return createModelProvider({ connection, vault, ledger: createCallLedger({ now: Date.now }), health: createModelHealth(Date.now), runner: createPiRunner(), fetchFor: () => globalThis.fetch, partiesOf: () => ({ caller: 'https://bisq.eth' }), now: Date.now })
  }

  it('streams the text and the usage in the order the service sent them, with the key the way the service takes it', async () => {
    const made = await provider()
    const answer = await read(await made.call('LLM_0_1', 'respond', [ask('script:plain', { instructions: 'Answer briefly.' })], live()))
    expect(answer.error).toBeUndefined()
    expect(answer.items.filter((item) => item.type === 'text').map((item) => item.text)).toEqual(['Hello', ', ', 'world'])
    expect(answer.final).toEqual({ stopReason: 'end', usage: { inputTokens: 10, outputTokens: 4 } })
    expect(server.requests).toHaveLength(1)
    expect(server.requests[0]).toMatchObject({ method: 'POST', model: FLAVOR_MODEL[kind], stream: true })
    expect(server.requests[0]?.path.split('?')[0]).toBe(path)
    expect(sent(server.requests[0]?.headers ?? {})).toContain(KEY)
  })

  it('streams a tool call whole, and takes the call back with its result in the next turn', async () => {
    const made = await provider()
    server.queue('tool')
    const first = await read(await made.call('LLM_0_1', 'respond', [ask('What time is it?', { tools: [TOOL] })], live()))
    const call = first.items.find((item) => item.type === 'toolCall')
    expect(call).toMatchObject({ type: 'toolCall', name: 'get_time', arguments: '{"zone":"UTC"}' })
    expect(call?.id).toMatch(/^[A-Za-z0-9_|-]{1,64}$/)
    expect(first.final?.stopReason).toBe('tool')
    expect(server.requests[0]?.tools).toEqual(['get_time'])
    const next: ModelRequest = { tools: [TOOL], input: [
      { role: 'user', parts: [{ type: 'text', text: 'What time is it?' }] },
      { role: 'assistant', parts: [{ type: 'toolCall', id: call?.id ?? '', name: 'get_time', arguments: '{"zone":"UTC"}' }] },
      { role: 'tool', toolCallId: call?.id ?? '', parts: [{ type: 'text', text: '12:00' }] }
    ] }
    const second = await read(await made.call('LLM_0_1', 'respond', [next], live()))
    expect(second.error).toBeUndefined()
    expect(second.final?.stopReason).toBe('end')
    expect(server.requests).toHaveLength(2)
  })

  it('is told as auth when the service refuses the key, with one request and no retry', async () => {
    const made = await provider('sk-wrong-key-0123456789')
    const answer = await read(await made.call('LLM_0_1', 'respond', [ask('x')], live()))
    expect(answer.items).toEqual([])
    expect(answer.error).toMatchObject({ code: 'unavailable', platformCode: 'auth' })
    expect(server.requests).toHaveLength(1)
  })

  it('tells the service the name of the browser and nothing of the computer or of the library', async () => {
    const made = await provider()
    await read(await made.call('LLM_0_1', 'respond', [ask('x')], live()))
    const headers = server.requests[0]?.headers ?? {}
    expect(headers['user-agent']).toBe('Orivon')
    expect(Object.keys(headers).filter((name) => name.startsWith('x-stainless'))).toEqual([])
    expect(JSON.stringify(headers)).not.toMatch(/linux|darwin|win32|node\/|pi\/|x64|arm64/i)
  })

  it('never presents itself as another program: no such name, sign-in header or words in what it sends', async () => {
    const made = await provider()
    await read(await made.call('LLM_0_1', 'respond', [ask('x', { instructions: 'Answer briefly.', tools: [TOOL] })], live()))
    const request = server.requests[0]
    expect(JSON.stringify(request?.headers)).not.toMatch(/claude-cli|claude-code|oauth|x-app/i)
    expect(request?.body).not.toMatch(/Claude Code|Codex|claude_code/i)
  })
})

describe('an Anthropic key that is a plan\'s sign-in token', () => {
  it('is never sent: the call fails as auth before any request', async () => {
    const server = await startModelServer({ flavor: 'anthropic' })
    try {
      const connection: ModelConnection = { id: 'model-0123456789ab', kind: 'anthropic', name: 'Fixture', baseUrl: server.baseUrl, billing: 'per-request', addedAt: NOW, refreshedAt: NOW,
        models: [{ id: FLAVOR_MODEL.anthropic, name: 'Fixture model', contextTokens: 200000, outputTokens: 8192, tools: true, images: true }] }
      const vault = createCredentialVault({ path: join(mkdtempSync(join(tmpdir(), 'orivon-pi-kinds-')), 'credentials.json'), storage: createFakeKeyring() })
      await vault.put(connection.id, 'sk-ant-oat01-0123456789')
      const made = createModelProvider({ connection, vault, ledger: createCallLedger({ now: Date.now }), health: createModelHealth(Date.now), runner: createPiRunner(), fetchFor: () => globalThis.fetch, partiesOf: () => ({ caller: 'https://bisq.eth' }), now: Date.now })
      const answer = await read(await made.call('LLM_0_1', 'respond', [ask('x')], live()))
      expect(answer.error).toMatchObject({ code: 'unavailable', platformCode: 'auth' })
      expect(server.requests).toEqual([])
    } finally {
      await server.close()
    }
  })
})
