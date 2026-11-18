import { describe, expect, it } from 'vitest'
import { CLAUDE_ROW_ID } from '../claude-code/claude-code-service.js'
import type { ClaudeCodeStatus } from '../claude-code/claude-code-service.js'
import { rowIdOf } from '../model-providers/connection.js'
import type { ModelStatus } from '../model-providers/model-service.js'
import { modelReadings } from '../model-readings.js'

const A = 'model-0123456789ab'
const B = 'model-ba9876543210'

const status = (over: Partial<ModelStatus> = {}): ModelStatus => ({ kind: 'anthropic', billing: 'per-request', local: false, models: 3, state: 'connected', reason: '', calls: 2, outcomes: { end: 2 }, siteCalls: {}, inputTokens: 9, outputTokens: 4, choice: { model: 'none', effort: 'default' }, ...over })

const claude: ClaudeCodeStatus = { kind: 'claude-code', billing: 'subscription', local: true, models: 3, state: 'connected', reason: '', calls: 0, outcomes: {}, siteCalls: {}, inputTokens: 0, outputTokens: 0, choice: { model: 'none', effort: 'default' }, program: { pathKind: 'home-install', version: '2.1.296', login: 'ok', plan: 'max', sessions: 0, bridgeRefused: {}, sessionsRefused: {}, modelsFrom: 'detected', modelsFallback: '', defaultModel: 'default', efforts: {}, effortsDropped: 0, answersKeptAlive: 0, apiRetries: 0, apiRetriesBy: {} } } as ClaudeCodeStatus

describe('what a report says of the model connections', () => {
  it('adds the place each connection has in the order and whether its row is on, so a call that went elsewhere can be explained', () => {
    const readings = modelReadings({
      statuses: [status(), status({ kind: 'ollama', local: true, billing: 'none' })],
      connections: [{ id: A }, { id: B }],
      claude: undefined,
      group: [{ id: 'builtin:node', state: 'on' }, { id: rowIdOf(B), state: 'off' }, { id: rowIdOf(A), state: 'on' }],
      keysPersist: true
    })
    expect(readings.map((reading) => [reading.kind, reading.position, reading.on])).toEqual([['anthropic', 3, true], ['ollama', 2, false]])
  })

  it('says whether a key is kept past this run, for a connection that holds one, and nothing for a server', () => {
    const base = { statuses: [status(), status({ kind: 'ollama', local: true, billing: 'none' })], connections: [{ id: A }, { id: B }], claude: undefined, group: [] }
    expect(modelReadings({ ...base, keysPersist: true }).map((reading) => reading.keys)).toEqual(['kept', undefined])
    expect(modelReadings({ ...base, keysPersist: false }).map((reading) => reading.keys)).toEqual(['this-run', undefined])
    expect(modelReadings({ ...base, keysPersist: undefined }).map((reading) => reading.keys)).toEqual([undefined, undefined])
  })

  it('adds the person\'s Claude Code with its place, and none when it is not connected', () => {
    const group = [{ id: CLAUDE_ROW_ID, state: 'on' as const }, { id: rowIdOf(A), state: 'on' as const }]
    const readings = modelReadings({ statuses: [status()], connections: [{ id: A }], claude, group, keysPersist: true })
    expect(readings.map((reading) => [reading.kind, reading.position])).toEqual([['anthropic', 2], ['claude-code', 1]])
    expect(modelReadings({ statuses: [status()], connections: [{ id: A }], claude: undefined, group, keysPersist: true })).toHaveLength(1)
  })

  it('leaves the place out of a connection the registry has no row for yet', () => {
    const [only] = modelReadings({ statuses: [status()], connections: [{ id: A }], claude: undefined, group: [], keysPersist: true })
    expect(only).not.toHaveProperty('position')
    expect(only).not.toHaveProperty('on')
  })

  it('carries no name, address, key or id', () => {
    const readings = modelReadings({ statuses: [status()], connections: [{ id: A }], claude: undefined, group: [{ id: rowIdOf(A), state: 'on' }], keysPersist: true })
    expect(JSON.stringify(readings)).not.toContain(A)
  })

  it('states what the person chose for each connection in fixed words, and never the id of a model', () => {
    const chosen = status({ choice: { model: 'listed', effort: 'high' }, efforts: { high: 2, none: 1 }, effortsDropped: 1 })
    const claudeChosen: ClaudeCodeStatus = { ...claude, choice: { model: 'not-listed', effort: 'default' } }
    const readings = modelReadings({ statuses: [chosen, status({ kind: 'ollama', local: true, billing: 'none' })], connections: [{ id: A }, { id: B }], claude: claudeChosen, group: [], keysPersist: true })
    expect(readings.map((reading) => reading.choice)).toEqual([{ model: 'listed', effort: 'high' }, { model: 'none', effort: 'default' }, { model: 'not-listed', effort: 'default' }])
    expect(readings[0]).toMatchObject({ efforts: { high: 2, none: 1 }, effortsDropped: 1 })
    expect(readings[1]).not.toHaveProperty('efforts')
  })
})
