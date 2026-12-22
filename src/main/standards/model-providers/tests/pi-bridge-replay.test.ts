// The signed thinking of a conversation given back to the model that wrote it, on the API-key route: which models, whose conversation, what the library then
// sends, and what is never kept. The request is the one the library builds, read from a fixture that speaks the Messages format
// (test/integrations/model-server.ts); nothing here reaches a service.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { startModelServer } from '../../../../../test/integrations/model-server.ts'
import type { ModelServer } from '../../../../../test/integrations/model-server.ts'
import { createFakeKeyring } from '../../../passwords/dev-password-storage.js'
import { createCallLedger } from '../call-ledger.js'
import type { ModelConnection } from '../connection.js'
import { KINDS, CONNECTION_KINDS } from '../connection-kinds.js'
import { createCredentialVault } from '../../../keyring/credential-vault.js'
import { createModelHealth } from '../model-health.js'
import { createModelProvider } from '../model-provider.js'
import type { ModelFinal, ModelItem, ModelMessage, ModelPart, ModelRequest } from '../model-types.js'
import { conversationOf, createPiRunner, modelOf, replayModels } from '../pi-bridge.js'
import { turnHash } from '../replay-turns.js'
import { createThinkingStore } from '../thinking-store.js'
import type { ThinkingStore } from '../thinking-store.js'
import { NOW, context, read } from './provider-support.js'

const KEY = 'sk-replay-key-0123456789'
const SIGNATURE = 'fixture-signature'
/** The models the library's catalogue marks as thinking adaptively and as taking the service's binding controls. */
const REPLAYS = ['claude-fable-5-1', 'claude-haiku-5-5', 'claude-opus-5', 'claude-opus-5-5', 'claude-sonnet-5-5'] as const
/** Models it marks as thinking adaptively and not as taking the binding controls. */
const UNMARKED = ['claude-sonnet-5', 'claude-fable-5', 'claude-opus-4-8', 'claude-opus-4-7'] as const
const TOOL = { name: 'get_time', description: 'Tells the time.', parameters: '{"type":"object","properties":{}}' }
const FIRST: ModelMessage = { role: 'user', parts: [{ type: 'text', text: 'What time is it?' }] }
const BINDING = 'thinking-binding-controls-2026-08-01'

const entry = (id: string) => ({ id, name: id, contextTokens: 200000, outputTokens: 8192, tools: true, images: true })
const connectionTo = (baseUrl: string, ids: readonly string[]): ModelConnection =>
  ({ id: 'model-0123456789ab', kind: 'anthropic', name: 'Fixture', baseUrl, billing: 'per-request', addedAt: NOW, refreshedAt: NOW, models: ids.map(entry) })
const live = (over: { signal?: AbortSignal } = {}) => context({ deadlineAt: Date.now() + 30_000, ...over })

interface Block { readonly type: string, readonly thinking?: string, readonly signature?: string, readonly text?: string, readonly id?: string }
interface Wire {
  readonly thinking?: Record<string, unknown>
  readonly output_config?: unknown
  readonly messages?: Array<{ role: string, content: Block[] }>
}
const wire = (server: ModelServer, index = -1): Wire => JSON.parse(server.requests.at(index)?.body ?? '{}') as Wire
const betas = (server: ModelServer, index = -1): string => server.requests.at(index)?.headers['anthropic-beta'] ?? ''
const assistants = (server: ModelServer, index = -1): Block[][] => (wire(server, index).messages ?? []).filter((message) => message.role === 'assistant').map((message) => message.content)

/** The turn a caller holds of an answer it was handed: the words (joined, as a caller that keeps a turn would) and the calls, and nothing else: it was handed no signature. */
const turnOf = (items: readonly ModelItem[]): ModelMessage => ({
  role: 'assistant',
  parts: [
    { type: 'text', text: items.flatMap((item) => item.type === 'text' ? [item.text ?? ''] : []).join('') },
    ...items.flatMap((item): ModelPart[] => item.type === 'toolCall' ? [{ type: 'toolCall', id: item.id ?? '', name: item.name ?? '', arguments: item.arguments ?? '{}' }] : [])
  ]
})
const toolResult: ModelMessage = { role: 'tool', toolCallId: 'toolu_1', parts: [{ type: 'text', text: '12:00' }] }
const AFTER_ONE = (items: readonly ModelItem[]): ModelMessage[] => [FIRST, turnOf(items), toolResult]

describe('the models whose signed thinking is given back', () => {
  it('are the models the library marks as thinking adaptively that take its binding controls, and no others', async () => {
    expect([...await replayModels('anthropic')].sort()).toEqual([...REPLAYS])
  })

  it('are none of a kind that is not spoken through the Messages adapter', async () => {
    for (const kind of CONNECTION_KINDS.filter((each) => KINDS[each].api !== 'anthropic-messages')) expect([...await replayModels(kind)], kind).toEqual([])
  })

  it('are given the library\'s adaptive mark and not its binding mark, which would add per-message effort and an effort of low', async () => {
    const held = connectionTo('https://api.anthropic.com', REPLAYS)
    for (const id of REPLAYS) expect(modelOf(held, entry(id), true).compat, id).toEqual({ forceAdaptiveThinking: true })
  })
})

describe('a conversation as the library is given it', () => {
  const own = { api: 'anthropic-messages', provider: 'model-0123456789ab', model: 'claude-sonnet-5-5' } as const
  const kept = [{ type: 'thinking', thinking: 'Weighing.', thinkingSignature: SIGNATURE }, { type: 'text', text: 'Let me look.' }, { type: 'toolCall', id: 'toolu_1', name: 'get_time', arguments: { zone: 'UTC' } }] as const
  const asked = (assistant: ModelMessage): ModelRequest => ({ input: [FIRST, assistant, toolResult] })
  const said = (text: string, ...calls: ModelPart[]): ModelMessage => ({ role: 'assistant', parts: [{ type: 'text', text }, ...calls] })
  const call: ModelPart = { type: 'toolCall', id: 'toolu_1', name: 'get_time', arguments: '{"zone":"UTC"}' }
  /** A scope that holds one turn, the one a caller that says `Let me look.` and calls `get_time` with `arguments_` holds. */
  const holding = (arguments_: unknown) => {
    const holds = turnHash(['Let me look.'], [{ id: 'toolu_1', name: 'get_time', arguments: arguments_ }])
    return { find: (hash: string) => hash === holds ? [...kept] : undefined, keep: () => {} }
  }

  it('gives an earlier turn that was kept back as the model\'s own message, with the blocks it sent in the order it sent them', () => {
    const library = conversationOf(asked(said('Let me look.', call)), { turns: holding({ zone: 'UTC' }), own }).messages
    expect(library[1]).toMatchObject({ role: 'assistant', provider: own.provider, api: own.api, model: own.model, stopReason: 'toolUse', content: kept })
  })

  it('finds the turn whether the caller holds its words whole, in the pieces they streamed, trimmed or with a blank piece, and its arguments in any order', () => {
    const turns = holding({ zone: 'UTC', at: 1 })
    const arguments_ = '{"at":1,"zone":"UTC"}'
    for (const parts of [
      [{ type: 'text', text: 'Let me look.' }],
      [{ type: 'text', text: 'Let me ' }, { type: 'text', text: 'look.' }],
      [{ type: 'text', text: '  Let me look.\n' }],
      [{ type: 'text', text: 'Let me ' }, { type: 'text', text: '\n\n' }, { type: 'text', text: 'look.' }]
    ] as ModelPart[][]) {
      const library = conversationOf(asked({ role: 'assistant', parts: [...parts, { ...call, arguments: arguments_ }] }), { turns, own }).messages
      expect(library[1], JSON.stringify(parts)).toMatchObject({ provider: own.provider })
    }
  })

  it('leaves a turn that was not kept, or that the caller changed, as history', () => {
    const changed = conversationOf(asked(said('Let me check.', call)), { turns: holding({ zone: 'UTC' }), own }).messages[1]
    const plain = conversationOf(asked(said('Let me look.', call))).messages[1]
    for (const message of [changed, plain]) expect(message).toMatchObject({ role: 'assistant', provider: 'orivon-history', api: 'orivon-history', model: 'history' })
  })
})

describe('what the library sends for a conversation, read from a fixture of the Messages format', () => {
  let server: ModelServer
  let store: ThinkingStore
  let who: string
  beforeAll(async () => { server = await startModelServer({ flavor: 'anthropic', key: KEY }) })
  afterAll(async () => { await server.close() })
  beforeEach(() => { server.requests.length = 0; store = createThinkingStore(); who = 'https://bisq.eth' })

  /** One provider for a connection, as the service makes one: it keeps the key it makes of a conversation id for the whole of its life. */
  async function providerFor (ids: readonly string[]) {
    const held = connectionTo(server.baseUrl, ids)
    const vault = createCredentialVault({ path: join(mkdtempSync(join(tmpdir(), 'orivon-pi-replay-')), 'credentials.json'), storage: createFakeKeyring() })
    await vault.put(held.id, KEY)
    return createModelProvider({ connection: held, vault, ledger: createCallLedger({ now: Date.now }), health: createModelHealth(Date.now), runner: createPiRunner(), fetchFor: () => globalThis.fetch, partiesOf: () => ({ caller: who }), thinking: store, now: Date.now })
  }
  async function providerOf (ids: readonly string[]) {
    const made = await providerFor(ids)
    return async (request: ModelRequest) => await read(await made.call('LLM_0_1', 'respond', [{ conversationId: 'conversation-1', tools: [TOOL], ...request }], live()))
  }
  const firstStep = async (ask: (request: ModelRequest) => ReturnType<typeof read>, model = 'claude-sonnet-5-5', extra: Partial<ModelRequest> = {}) => {
    server.queue('thinking-tool')
    const answer = await ask({ model, input: [FIRST], ...extra })
    expect(answer.error).toBeUndefined()
    expect(answer.final?.stopReason).toBe('tool')
    return answer
  }

  it('hands the model its own thinking of the step before, signed, with the binding beta and drop_block', async () => {
    const ask = await providerOf(REPLAYS)
    const first = await firstStep(ask)
    expect(wire(server, 0).thinking, 'the first step has no thinking to give back, so it carries no binding').toEqual({ type: 'adaptive', display: 'summarized' })
    expect(betas(server, 0)).not.toContain(BINDING)
    expect(first.items.map((item) => item.type === 'usage' ? 'usage' : `${item.type}:${item.text ?? item.name ?? ''}`)).toEqual(['reasoning:Weighing ', 'reasoning:the two options.', 'text:Let me ', 'text:look.', 'toolCall:get_time', 'usage'])

    const second = await ask({ model: 'claude-sonnet-5-5', input: AFTER_ONE(first.items) })
    expect(second.error).toBeUndefined()
    const [thinking, ...rest] = assistants(server)[0] ?? []
    expect(thinking, 'the thinking block comes first, with the summary and the signature it was sent').toEqual({ type: 'thinking', thinking: 'Weighing the two options.', signature: SIGNATURE })
    expect(rest.map((block) => block.type), 'the words and the call follow in the order they came').toEqual(['text', 'tool_use'])
    expect(rest[0]?.text).toBe('Let me look.')
    expect(wire(server).thinking).toEqual({ type: 'adaptive', display: 'summarized', block_binding: { prefix_mismatch_behavior: 'drop_block' } })
    expect(wire(server).output_config, 'no effort is sent, no marker of one').toBeUndefined()
    expect(betas(server)).toContain(BINDING)
    expect(betas(server)).not.toMatch(/mid-conversation/)
    expect(server.requests.at(-1)?.body).not.toMatch(/input_transformations|"role":"system"/)
  })

  it.each(REPLAYS)('does so for %s', async (id) => {
    const ask = await providerOf(REPLAYS)
    const first = await firstStep(ask, id)
    await ask({ model: id, input: AFTER_ONE(first.items) })
    expect(assistants(server)[0]?.[0]).toMatchObject({ type: 'thinking', signature: SIGNATURE })
    expect(betas(server)).toContain(BINDING)
  })

  it.each(UNMARKED)('gives nothing back to %s, and keeps nothing of it', async (id) => {
    const ask = await providerOf(UNMARKED)
    const first = await firstStep(ask, id)
    await ask({ model: id, input: AFTER_ONE(first.items) })
    expect(assistants(server)[0]?.map((block) => block.type)).toEqual(['text', 'tool_use'])
    expect(server.requests.at(-1)?.body).not.toMatch(/block_binding|signature/)
    expect(betas(server)).not.toContain(BINDING)
    expect(store.held().turns).toBe(0)
  })

  it('never lets the caller see a signature: no item and no final value carries it', async () => {
    const ask = await providerOf(REPLAYS)
    const first = await firstStep(ask)
    expect(JSON.stringify(first)).not.toContain(SIGNATURE)
    expect(store.held().turns, 'it was kept all the same').toBe(1)
  })

  it('gives a turn the caller changed back as history, with no binding because no block is given back', async () => {
    const ask = await providerOf(REPLAYS)
    const first = await firstStep(ask)
    const edited = turnOf(first.items.map((item) => item.type === 'text' && item.text === 'look.' ? { ...item, text: 'check.' } : item))
    await ask({ model: 'claude-sonnet-5-5', input: [FIRST, edited, toolResult] })
    expect(assistants(server)[0]?.map((block) => block.type)).toEqual(['text', 'tool_use'])
    expect(wire(server).thinking).toEqual({ type: 'adaptive', display: 'summarized' })
    expect(betas(server)).not.toContain(BINDING)
  })

  it('gives a caller\'s turn back to that caller alone, even when another uses the same conversation id', async () => {
    const ask = await providerOf(REPLAYS)
    const first = await firstStep(ask)
    who = 'https://other.eth'
    await ask({ model: 'claude-sonnet-5-5', input: AFTER_ONE(first.items) })
    expect(assistants(server)[0]?.map((block) => block.type), 'another caller that wrote the same id and the same turn gets nothing').toEqual(['text', 'tool_use'])
    expect(server.requests.at(-1)?.body).not.toContain(SIGNATURE)
    who = 'https://bisq.eth'
    await ask({ model: 'claude-sonnet-5-5', input: AFTER_ONE(first.items) })
    expect(assistants(server)[0]?.[0]).toMatchObject({ type: 'thinking', signature: SIGNATURE })
  })

  it('gives it back to the model that wrote it and to no other model of the same conversation', async () => {
    const ask = await providerOf(REPLAYS)
    const first = await firstStep(ask, 'claude-sonnet-5-5')
    await ask({ model: 'claude-opus-5-5', input: AFTER_ONE(first.items) })
    expect(server.requests.at(-1)?.body).not.toContain(SIGNATURE)
  })

  it('keeps nothing of a conversation that has no id, and gives nothing back', async () => {
    const ask = await providerOf(REPLAYS)
    const first = await firstStep(ask, 'claude-sonnet-5-5', { conversationId: undefined as unknown as string })
    expect(store.held().turns).toBe(0)
    await ask({ model: 'claude-sonnet-5-5', input: AFTER_ONE(first.items), conversationId: undefined as unknown as string })
    expect(server.requests.at(-1)?.body).not.toContain(SIGNATURE)
  })

  it('keeps nothing of a call that was cancelled after the thinking was complete', async () => {
    const made = await providerFor(REPLAYS)
    server.queue('thinking-hang')
    const controller = new AbortController()
    const stream = await made.call('LLM_0_1', 'respond', [{ model: 'claude-sonnet-5-5', conversationId: 'conversation-1', input: [FIRST] }], live({ signal: controller.signal })) as AsyncGenerator<ModelItem, ModelFinal>
    const types: string[] = []
    for (;;) {
      const step = await stream.next()
      if (step.done === true) {
        expect(step.value.stopReason).toBe('cancelled')
        break
      }
      types.push(step.value.type)
      if (step.value.type === 'text') controller.abort()
    }
    expect(types, 'the thinking had come').toContain('reasoning')
    expect(store.held()).toEqual({ conversations: 0, turns: 0, bytes: 0 })
  })
})
