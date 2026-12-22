import { describe, expect, it } from 'vitest'
import { CLAUDE_ROW_ID } from '../claude-code/claude-code-service.js'
import type { ClaudeCodeStatus } from '../claude-code/claude-code-service.js'
import { rowIdOf } from '../model-providers/rows.js'
import { modelReadings } from '../model-readings.js'

const A = 'model-0123456789ab'

const claude: ClaudeCodeStatus = { kind: 'claude-code', billing: 'subscription', local: true, models: 3, state: 'connected', reason: '', calls: 0, outcomes: {}, siteCalls: {}, inputTokens: 0, outputTokens: 0, choice: { model: 'none', effort: 'default' }, program: { pathKind: 'home-install', version: '2.1.296', login: 'ok', plan: 'max', sessions: 0, bridgeRefused: {}, sessionsRefused: {}, modelsFrom: 'detected', modelsFallback: '', defaultModel: 'default', efforts: {}, effortsDropped: 0, answersKeptAlive: 0, apiRetries: 0, apiRetriesBy: {} } } as ClaudeCodeStatus

describe('what a report says of the person\'s Claude Code as a model connection', () => {
  it('adds the place it has in the order and whether its row is on, so a call that went elsewhere can be explained', () => {
    const readings = modelReadings({ claude, group: [{ id: 'builtin:node', state: 'on' }, { id: CLAUDE_ROW_ID, state: 'off' }] })
    expect(readings.map((reading) => [reading.kind, reading.position, reading.on])).toEqual([['claude-code', 2, false]])
  })

  it('states none when it is not connected', () => {
    expect(modelReadings({ claude: undefined, group: [{ id: CLAUDE_ROW_ID, state: 'on' }] })).toEqual([])
  })

  it('leaves the place out while the registry has no row for it yet', () => {
    const [only] = modelReadings({ claude, group: [{ id: rowIdOf(A), state: 'on' }] })
    expect(only).not.toHaveProperty('position')
    expect(only).not.toHaveProperty('on')
  })

  it('carries no id of any connection or row, and states the choice in fixed words', () => {
    const chosen: ClaudeCodeStatus = { ...claude, choice: { model: 'not-listed', effort: 'default' } }
    const readings = modelReadings({ claude: chosen, group: [{ id: CLAUDE_ROW_ID, state: 'on' }] })
    expect(readings[0]?.choice).toEqual({ model: 'not-listed', effort: 'default' })
    expect(JSON.stringify(readings)).not.toMatch(/model-|builtin:/)
  })
})
