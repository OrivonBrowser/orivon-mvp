import { describe, expect, it } from 'vitest'
import { CLAUDE_ROW_ID } from '../claude-code/claude-code-service.js'
import type { ClaudeCodeView } from '../claude-code/claude-code-service.js'
import { listFrom, fallbackList } from '../claude-code/model-list.js'
import { CLAUDE_CODE_ID } from '../claude-code/limits.js'
import type { CallUsage } from '../model-providers/call-ledger.js'
import { rowIdOf } from '../model-providers/rows.js'
import { FAILURE_WORDS } from '../model-providers/failure-kinds.js'
import { modelsList, startOfDay } from '../models-view.js'
import type { ModelsInput } from '../models-view.js'

const NOW = new Date(2026, 10, 6, 15, 30).getTime()
const A = 'model-0123456789ab'
const B = 'model-ba9876543210'

const claudeView = (over: Partial<ClaudeCodeView> = {}): ClaudeCodeView => ({
  connected: true, state: 'connected', reason: '', rowId: CLAUDE_ROW_ID, sessions: 0,
  lastCheck: { ok: true, code: 'ok', words: '', pathKind: 'home-install', version: '2.1.296', plan: 'max', at: NOW }, modelList: fallbackList('not-asked'), choice: {}, ...over
})

const group = [{ id: rowIdOf(A), state: 'on' as const }, { id: CLAUDE_ROW_ID, state: 'on' as const }]
const input = (over: Partial<ModelsInput> = {}): ModelsInput => ({ group, claude: claudeView(), usage: undefined, isPrivate: false, ...over })

describe('the person\'s own Claude Code as a row', () => {
  it('is a row only while it is connected, with its version and the plan its login names, the mark of its service and its place in the order', () => {
    const connected = modelsList(input())
    expect(connected.claudeConnected).toBe(true)
    expect(connected.rows.map((row) => row.id)).toEqual([CLAUDE_CODE_ID])
    expect(connected.rows[0]).toMatchObject({ kind: 'claude-code', icon: 'claude', billing: 'subscription', local: true, position: 2, on: true, program: { version: '2.1.296', plan: 'max', modelsFrom: 'not-asked', modelsFallback: '' } })
    const apart = modelsList(input({ claude: claudeView({ connected: false }) }))
    expect(apart.claudeConnected).toBe(false)
    expect(apart.rows).toEqual([])
  })

  it('counts the other rows that answer, takes their places in the numbering, and lists them nowhere', () => {
    const list = modelsList(input({ group: [{ id: 'builtin:node', state: 'on' }, { id: CLAUDE_ROW_ID, state: 'off' }, { id: rowIdOf(B), state: 'on' }] }))
    expect(list.others).toBe(2)
    expect(list.rows.map((row) => [row.position, row.on])).toEqual([[2, false]])
  })

  it('is listed after the rows that are there while its row is not in the registry yet', () => {
    expect(modelsList(input({ group: [{ id: rowIdOf(A), state: 'on' }] })).rows[0]).toMatchObject({ position: 2, on: true })
  })

  it('lists the models the program listed, with what it says of each and the efforts each takes, or its fallback list before it was asked', () => {
    const listed = listFrom({ ok: true, models: [{ id: 'default', name: 'Default (recommended)', description: 'Best for everyday', resolvedModel: 'claude-opus-5-5', effortLevels: ['low', 'high'] }, { id: 'claude-opus-4-8', name: 'Opus 4.8', description: '', resolvedModel: '', effortLevels: [] }] }, undefined)
    const detected = modelsList(input({ claude: claudeView({ modelList: listed }) }))
    expect(detected.rows[0]?.models).toEqual([{ id: 'default', name: 'Default (recommended)', description: 'Best for everyday', effortLevels: ['low', 'high'] }, { id: 'claude-opus-4-8', name: 'Opus 4.8', description: '', effortLevels: [] }])
    expect(JSON.stringify(detected.rows[0]), 'the model the id stands for today is the program\'s to say').not.toMatch(/claude-opus-5-5/)
    expect(detected.rows[0]?.program).toEqual({ version: '2.1.296', plan: 'max', modelsFrom: 'detected', modelsFallback: '' })
    expect(modelsList(input()).rows[0]?.models.map((model) => model.id)).toEqual(['sonnet', 'opus', 'haiku'])
  })

  it('counts the calls and tokens of today from the record, and zero when nothing was asked of it', () => {
    expect(modelsList(input({ usage: { calls: 2, inputTokens: 5, outputTokens: 6 } })).rows[0]).toMatchObject({ calls: 2, inputTokens: 5, outputTokens: 6 })
    expect(modelsList(input()).rows[0]).toMatchObject({ calls: 0, inputTokens: 0, outputTokens: 0 })
  })
})

describe('how the connection is doing', () => {
  it('states the failure in the fixed words of its kind, never in what the program said', () => {
    const row = modelsList(input({ claude: claudeView({ state: 'needs-sign-in', reason: 'auth', since: NOW - 60_000 }) })).rows[0]
    expect(row).toMatchObject({ state: 'needs-sign-in', reason: 'auth', words: FAILURE_WORDS.auth, since: NOW - 60_000 })
  })

  it('states a usage limit it hit, as asked again and never as reset', () => {
    const row = modelsList(input({ claude: claudeView({ state: 'usage-limit', reason: 'usage-limit', since: NOW, retryAt: NOW + 600_000 }) })).rows[0]
    expect(row).toMatchObject({ state: 'usage-limit', retryAt: NOW + 600_000 })
    expect(Object.keys(row ?? {})).not.toContain('resetAt')
  })

  it('leaves the words empty for a connection that works, and for a reason it has no words for', () => {
    expect(modelsList(input()).rows[0]?.words).toBe('')
    expect(modelsList(input({ claude: claudeView({ state: 'failing', reason: 'something-new' }) })).rows[0]?.words).toBe('')
  })
})

describe('what the person chose', () => {
  it('is stated from the program\'s own list: the default the program names, the model chosen, and whether the program still lists it', () => {
    const listed = listFrom({ ok: true, models: [{ id: 'default', name: 'Default', description: 'Best', resolvedModel: 'x', effortLevels: ['low', 'high'] }, { id: 'opus', name: 'Opus', description: '', resolvedModel: 'y', effortLevels: ['low'] }] }, undefined)
    const row = (choice: ClaudeCodeView['choice']) => modelsList(input({ claude: claudeView({ modelList: listed, choice }) })).rows[0]
    expect(row({})?.choice).toEqual({ defaultModel: 'default', model: null, effort: null, modelListed: true, effortListed: true })
    expect(row({ model: 'opus', effort: 'low' })?.choice).toEqual({ defaultModel: 'default', model: 'opus', effort: 'low', modelListed: true, effortListed: true })
    expect(row({ model: 'opus', effort: 'high' })?.choice).toMatchObject({ effortListed: false })
    expect(row({ model: 'gone' })?.choice).toMatchObject({ model: 'gone', modelListed: false })
  })
})

describe('what the page may be told', () => {
  it('holds no key, token, address, prompt or answer, whatever else the service knows of the connection', () => {
    const claude = { ...claudeView(), path: '/home/person/.local/bin/claude', email: 'person@example.test', token: 'claude-token', prompt: 'my private prompt' } as ClaudeCodeView
    const list = modelsList(input({ claude, isPrivate: true }))
    expect(JSON.stringify(list)).not.toMatch(/private prompt|\/home\/person|example\.test|claude-token/)
    expect(list.isPrivate).toBe(true)
    expect(Object.keys(list.rows[0] ?? {}).sort()).toEqual(['billing', 'calls', 'choice', 'icon', 'id', 'inputTokens', 'kind', 'kindLabel', 'local', 'models', 'name', 'on', 'outputTokens', 'position', 'program', 'reason', 'state', 'words'])
  })

  it('counts today from the start of the day on this computer', () => {
    const start = new Date(startOfDay(NOW))
    expect([start.getHours(), start.getMinutes(), start.getSeconds()]).toEqual([0, 0, 0])
    expect(start.getDate()).toBe(new Date(NOW).getDate())
    expect(startOfDay(NOW)).toBeLessThanOrEqual(NOW)
  })
})
