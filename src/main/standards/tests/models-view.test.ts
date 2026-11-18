import { describe, expect, it } from 'vitest'
import { CLAUDE_ROW_ID } from '../claude-code/claude-code-service.js'
import type { ClaudeCodeView } from '../claude-code/claude-code-service.js'
import { listFrom, fallbackList } from '../claude-code/model-list.js'
import { CLAUDE_CODE_ID } from '../claude-code/limits.js'
import type { CallUsage } from '../model-providers/call-ledger.js'
import { MAX_CONNECTIONS, rowIdOf } from '../model-providers/connection.js'
import { CONNECTION_KINDS } from '../model-providers/connection-kinds.js'
import { FAILURE_WORDS } from '../model-providers/failure-kinds.js'
import type { ConnectionView } from '../model-providers/model-service.js'
import { choiceView } from '../model-providers/model-choice.js'
import type { ChoiceView } from '../model-providers/model-choice.js'
import { KIND_CHOICES, modelsList, startOfDay } from '../models-view.js'
import type { ModelsInput } from '../models-view.js'

const NOW = new Date(2026, 10, 6, 15, 30).getTime()
const A = 'model-0123456789ab'
const B = 'model-ba9876543210'
const C = 'model-00aa11bb22cc'

const connection = (id: string, over: Partial<ConnectionView> = {}): ConnectionView => ({
  id, kind: 'anthropic', name: `Name ${id}`, billing: 'per-request', local: false, models: [{ id: 'small', name: 'Small' }], refreshedAt: NOW, state: 'connected', reason: '', ...over
})

const claudeView = (over: Partial<ClaudeCodeView> = {}): ClaudeCodeView => ({
  connected: true, state: 'connected', reason: '', rowId: CLAUDE_ROW_ID, sessions: 0,
  lastCheck: { ok: true, code: 'ok', words: '', pathKind: 'home-install', version: '2.1.296', plan: 'max', at: NOW }, modelList: fallbackList('not-asked'), choice: {}, ...over
})

const input = (over: Partial<ModelsInput> = {}): ModelsInput => ({
  group: [{ id: rowIdOf(A), state: 'on' }, { id: rowIdOf(B), state: 'on' }],
  connections: [connection(A), connection(B, { kind: 'ollama', billing: 'none', local: true })],
  claude: undefined,
  usage: () => undefined,
  isPrivate: false,
  canSignIn: true,
  canClaude: true,
  fallbackToPerRequest: false,
  keysPersist: true,
  ...over
})

describe('the connections as rows in the order they are asked', () => {
  it('lists them in the order of the registry, from 1, whatever order the service keeps them in', () => {
    const list = modelsList(input({ group: [{ id: rowIdOf(B), state: 'on' }, { id: rowIdOf(A), state: 'on' }] }))
    expect(list.rows.map((row) => [row.id, row.position])).toEqual([[B, 1], [A, 2]])
  })

  it('counts the other rows that answer, takes their places in the numbering, and lists them nowhere', () => {
    const list = modelsList(input({ group: [{ id: 'builtin:node', state: 'on' }, { id: rowIdOf(A), state: 'on' }, { id: rowIdOf(B), state: 'off' }] }))
    expect(list.others).toBe(1)
    expect(list.rows.map((row) => [row.id, row.position, row.on])).toEqual([[A, 2, true], [B, 3, false]])
  })

  it('lists a connection whose row is not in the registry yet after the ones that are', () => {
    const list = modelsList(input({ group: [{ id: rowIdOf(B), state: 'on' }], connections: [connection(A), connection(B)] }))
    expect(list.rows.map((row) => row.id)).toEqual([B, A])
  })

  it('says how each is paid and what it offers', () => {
    const [first, second] = modelsList(input()).rows
    expect(first).toMatchObject({ kind: 'anthropic', kindLabel: 'Anthropic', billing: 'per-request', local: false, models: [{ id: 'small', name: 'Small' }] })
    expect(second).toMatchObject({ kind: 'ollama', billing: 'none', local: true })
  })

  it('names the mark of the service each kind is, and none for a server the person runs', () => {
    const kinds = CONNECTION_KINDS.map((kind, at) => connection(`model-${String(at).padStart(12, '0')}`, { kind }))
    const list = modelsList(input({ group: kinds.map((each) => ({ id: rowIdOf(each.id), state: 'on' as const })), connections: kinds }))
    expect(Object.fromEntries(list.rows.map((row) => [row.kind, row.icon]))).toEqual({
      openai: 'openai', anthropic: 'anthropic', gemini: 'gemini', xai: 'xai', openrouter: 'openrouter', ollama: 'ollama', 'openai-compatible': undefined, 'chatgpt-plan': 'openai'
    })
    expect(modelsList(input({ claude: claudeView() })).rows.find((row) => row.kind === 'claude-code')?.icon).toBe('claude')
  })

  it('counts the calls and tokens of today from the record, and zero for a connection nothing was asked of', () => {
    const usage = new Map<string, CallUsage>([[A, { calls: 3, inputTokens: 40, outputTokens: 9 }]])
    const [first, second] = modelsList(input({ usage: (id) => usage.get(id) })).rows
    expect(first).toMatchObject({ calls: 3, inputTokens: 40, outputTokens: 9 })
    expect(second).toMatchObject({ calls: 0, inputTokens: 0, outputTokens: 0 })
  })
})

describe('how a connection is doing', () => {
  it('states the failure in the fixed words of its kind, never in what a service said', () => {
    const list = modelsList(input({ connections: [connection(A, { state: 'failing', reason: 'connection', since: NOW - 60_000 }), connection(B, { state: 'needs-sign-in', reason: 'auth' })] }))
    expect(list.rows[0]).toMatchObject({ state: 'failing', reason: 'connection', words: FAILURE_WORDS.connection, since: NOW - 60_000 })
    expect(list.rows[1]).toMatchObject({ state: 'needs-sign-in', reason: 'auth', words: FAILURE_WORDS.auth })
  })

  it('states when a spent plan is asked again, and no time at which its limit lifts', () => {
    const list = modelsList(input({ connections: [connection(A, { kind: 'chatgpt-plan', billing: 'subscription', state: 'usage-limit', reason: 'usage-limit', since: NOW, retryAt: NOW + 600_000 }), connection(B)] }))
    expect(list.rows[0]).toMatchObject({ state: 'usage-limit', retryAt: NOW + 600_000 })
    expect(Object.keys(list.rows[0] ?? {})).not.toContain('resetAt')
  })

  it('states no time for a connection paid per request: it is not left alone, it is asked on every call', () => {
    const list = modelsList(input({ connections: [connection(A, { billing: 'per-request', state: 'usage-limit', reason: 'usage-limit', since: NOW, retryAt: NOW + 600_000 })] }))
    expect(list.rows[0]).toMatchObject({ state: 'usage-limit' })
    expect(Object.keys(list.rows[0] ?? {})).not.toContain('retryAt')
  })

  it('leaves the words empty for a connection that works, and for a reason it has no words for', () => {
    const list = modelsList(input({ connections: [connection(A), connection(B, { state: 'failing', reason: 'something-new' })] }))
    expect(list.rows.map((row) => row.words)).toEqual(['', ''])
  })
})

describe('the person\'s own Claude Code', () => {
  const group = [{ id: rowIdOf(A), state: 'on' as const }, { id: CLAUDE_ROW_ID, state: 'on' as const }]

  it('is a row only while it is connected, with its version and the plan its login names', () => {
    const connected = modelsList(input({ group, connections: [connection(A)], claude: claudeView() }))
    expect(connected.claudeConnected).toBe(true)
    expect(connected.rows.map((row) => row.id)).toEqual([A, CLAUDE_CODE_ID])
    expect(connected.rows[1]).toMatchObject({ kind: 'claude-code', billing: 'subscription', local: true, position: 2, program: { version: '2.1.296', plan: 'max', modelsFrom: 'not-asked', modelsFallback: '' } })
    const apart = modelsList(input({ group: [{ id: rowIdOf(A), state: 'on' }], connections: [connection(A)], claude: claudeView({ connected: false }) }))
    expect(apart.claudeConnected).toBe(false)
    expect(apart.rows.map((row) => row.id)).toEqual([A])
  })

  it('lists the models the program listed, with what it says of each and the efforts each takes, or its fallback list before it was asked', () => {
    const listed = listFrom({ ok: true, models: [{ id: 'default', name: 'Default (recommended)', description: 'Best for everyday', resolvedModel: 'claude-opus-5-5', effortLevels: ['low', 'high'] }, { id: 'claude-opus-4-8', name: 'Opus 4.8', description: '', resolvedModel: '', effortLevels: [] }] }, undefined)
    const detected = modelsList(input({ group, connections: [connection(A)], claude: claudeView({ modelList: listed }) }))
    expect(detected.rows[1]?.models).toEqual([{ id: 'default', name: 'Default (recommended)', description: 'Best for everyday', effortLevels: ['low', 'high'] }, { id: 'claude-opus-4-8', name: 'Opus 4.8', description: '', effortLevels: [] }])
    expect(JSON.stringify(detected.rows[1]), 'the model the id stands for today is the program\'s to say').not.toMatch(/claude-opus-5-5/)
    expect(detected.rows[1]?.program).toEqual({ version: '2.1.296', plan: 'max', modelsFrom: 'detected', modelsFallback: '' })
    expect(modelsList(input({ group, connections: [connection(A)], claude: claudeView() })).rows[1]?.models.map((model) => model.id)).toEqual(['sonnet', 'opus', 'haiku'])
  })

  it('takes the place it has in the registry and counts its own calls', () => {
    const list = modelsList(input({ group: [{ id: CLAUDE_ROW_ID, state: 'on' }, { id: rowIdOf(A), state: 'on' }], connections: [connection(A)], claude: claudeView(), usage: (id) => id === CLAUDE_CODE_ID ? { calls: 2, inputTokens: 5, outputTokens: 6 } : undefined }))
    expect(list.rows[0]).toMatchObject({ id: CLAUDE_CODE_ID, position: 1, calls: 2, inputTokens: 5, outputTokens: 6 })
  })

  it('states a usage limit it hit, as asked again and never as reset', () => {
    const list = modelsList(input({ group, connections: [connection(A)], claude: claudeView({ state: 'usage-limit', reason: 'usage-limit', since: NOW, retryAt: NOW + 600_000 }) }))
    expect(list.rows[1]).toMatchObject({ state: 'usage-limit', retryAt: NOW + 600_000 })
  })
})

describe('what the person chose', () => {
  const offers = (id: string, ...levels: Array<'low' | 'high'>): ChoiceView => choiceView([{ id: 'big', name: 'Big', description: '', effortLevels: levels }, { id: 'small', name: 'Small', description: '', effortLevels: [] }], 'big', id === '' ? {} : { model: id, ...(levels.length === 0 ? {} : { effort: levels[0] as 'low' }) })

  it('is stated for a connection beside the models it chose from, with the models the service listed and the efforts the library says they take', () => {
    const [first, second] = modelsList(input({ choices: new Map([[A, offers('big', 'low', 'high')]]) })).rows
    expect(first?.models).toEqual([{ id: 'big', name: 'Big', description: '', effortLevels: ['low', 'high'] }, { id: 'small', name: 'Small', description: '', effortLevels: [] }])
    expect(first?.choice).toEqual({ defaultModel: 'big', model: 'big', effort: 'low', modelListed: true, effortListed: true })
    expect(second?.choice, 'a connection the library was not asked about offers its models with no effort and nothing chosen').toEqual({ defaultModel: 'small', model: null, effort: null, modelListed: true, effortListed: true })
    expect(second?.models).toEqual([{ id: 'small', name: 'Small', description: '', effortLevels: [] }])
  })

  it('says when the model chosen is no longer listed, or the effort is not one the model that runs takes', () => {
    const gone = choiceView([{ id: 'big', name: 'Big', description: '', effortLevels: ['low'] }], 'big', { model: 'withdrawn', effort: 'low' })
    const none = choiceView([{ id: 'plain', name: 'Plain', description: '', effortLevels: [] }], 'plain', { effort: 'high' })
    const rows = modelsList(input({ choices: new Map([[A, gone], [B, none]]) })).rows
    expect(rows[0]?.choice).toMatchObject({ model: 'withdrawn', modelListed: false, effortListed: true })
    expect(rows[1]?.choice).toMatchObject({ model: null, effort: 'high', modelListed: true, effortListed: false })
  })

  it('is stated for the person\'s Claude Code from its own list: the default the program names, the model chosen, and whether the program still lists it', () => {
    const listed = listFrom({ ok: true, models: [{ id: 'default', name: 'Default', description: 'Best', resolvedModel: 'x', effortLevels: ['low', 'high'] }, { id: 'opus', name: 'Opus', description: '', resolvedModel: 'y', effortLevels: ['low'] }] }, undefined)
    const group = [{ id: rowIdOf(A), state: 'on' as const }, { id: CLAUDE_ROW_ID, state: 'on' as const }]
    const row = (choice: ClaudeCodeView['choice']) => modelsList(input({ group, connections: [connection(A)], claude: claudeView({ modelList: listed, choice }) })).rows[1]
    expect(row({})?.choice).toEqual({ defaultModel: 'default', model: null, effort: null, modelListed: true, effortListed: true })
    expect(row({ model: 'opus', effort: 'low' })?.choice).toEqual({ defaultModel: 'default', model: 'opus', effort: 'low', modelListed: true, effortListed: true })
    expect(row({ model: 'opus', effort: 'high' })?.choice).toMatchObject({ effortListed: false })
    expect(row({ model: 'gone' })?.choice).toMatchObject({ model: 'gone', modelListed: false })
  })
})

describe('what the page may be told', () => {
  it('holds no key, token, address, prompt or answer, whatever else the services know of a connection', () => {
    const wide = { ...connection(A), baseUrl: 'http://192.168.1.20:11434', key: 'sk-secret-0123456789', access: 'access-token', prompt: 'my private prompt' } as ConnectionView
    const claude = { ...claudeView(), path: '/home/person/.local/bin/claude', email: 'person@example.test', token: 'claude-token' } as ClaudeCodeView
    const list = modelsList(input({ connections: [wide], claude, group: [{ id: rowIdOf(A), state: 'on' }, { id: CLAUDE_ROW_ID, state: 'on' }] }))
    expect(JSON.stringify(list)).not.toMatch(/192\.168|sk-secret|access-token|private prompt|\/home\/person|example\.test|claude-token/)
    expect(Object.keys(list.rows[0] ?? {}).sort()).toEqual(['billing', 'calls', 'choice', 'icon', 'id', 'inputTokens', 'kind', 'kindLabel', 'local', 'models', 'name', 'on', 'outputTokens', 'position', 'reason', 'state', 'words'])
  })

  it('offers each way of connecting what the service can make: keys for hosted services, an address for servers, and nothing for the plan', () => {
    const kinds = new Set(KIND_CHOICES.map((choice) => choice.kind))
    expect(kinds.has('chatgpt-plan' as never)).toBe(false)
    expect(KIND_CHOICES.length).toBe(CONNECTION_KINDS.length - 1)
    for (const choice of KIND_CHOICES) {
      expect(choice.flow === 'key').toBe(choice.address !== undefined)
      if (choice.flow === 'key') expect(choice.key).toBe('required')
    }
    expect(KIND_CHOICES.filter((choice) => choice.flow === 'local').map((choice) => choice.kind).sort()).toEqual(['ollama', 'openai-compatible'])
  })

  it('says when no more connections fit, and what the person turned on and where their keys go', () => {
    const many = Array.from({ length: MAX_CONNECTIONS }, (_, at) => connection(`model-${String(at).padStart(12, '0')}`))
    expect(modelsList(input({ connections: many, group: [] })).full).toBe(true)
    expect(modelsList(input()).full).toBe(false)
    const list = modelsList(input({ isPrivate: true, canSignIn: false, canClaude: false, fallbackToPerRequest: true, keysPersist: false }))
    expect(list).toMatchObject({ isPrivate: true, canSignIn: false, canClaude: false, fallbackToPerRequest: true, keysPersist: false })
  })

  it('counts today from the start of the day on this computer', () => {
    const start = new Date(startOfDay(NOW))
    expect([start.getHours(), start.getMinutes(), start.getSeconds()]).toEqual([0, 0, 0])
    expect(start.getDate()).toBe(new Date(NOW).getDate())
    expect(startOfDay(NOW)).toBeLessThanOrEqual(NOW)
  })
})
