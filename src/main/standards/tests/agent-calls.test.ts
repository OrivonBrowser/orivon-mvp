import { describe, expect, it } from 'vitest'
import { modelCallsStated } from '../../diagnostics/agent-model-calls.js'
import { agentModelCalls } from '../agent-calls.js'
import type { LedgerEntry } from '../model-providers/call-ledger.js'

const AGENT = 'integration:https://agent.orivon.invalid#agent'
const OTHER_AGENT = 'integration:https://helper.example#helper'
const entry = (over: Partial<LedgerEntry> = {}): LedgerEntry => ({ at: 1, caller: AGENT, provider: 'model-0123456789ab', model: 'gpt-5', destination: 'https://api.example.test', inputTokens: 100, outputTokens: 10, outcome: 'end', ...over })
const kinds: Record<string, string> = { 'model-0123456789ab': 'openai', 'model-c1a0de0c0de0': 'claude-code', 'model-ba5eba11ba5e': 'ollama', 'model-5e1f5e1f5e1f': 'openai-compatible' }
const kindOf = (id: string): string | undefined => kinds[id]

describe('the model calls of the AI agents, from the call record', () => {
  it('groups the calls of an agent by the kind of connection and the model, with how each ended and the tokens', () => {
    const calls = agentModelCalls([entry(), entry({ outcome: 'tool', inputTokens: 50, outputTokens: 5 }), entry({ outcome: 'timeout', inputTokens: 0, outputTokens: 0 }), entry({ provider: 'model-ba5eba11ba5e', model: 'llama3:8b' })], new Set([AGENT]), kindOf)
    expect(calls).toEqual([
      { provider: 'openai', model: 'gpt-5', calls: 3, outcomes: { end: 1, tool: 1, timeout: 1 }, inputTokens: 150, outputTokens: 15 },
      { provider: 'ollama', model: 'llama3:8b', calls: 1, outcomes: { end: 1 }, inputTokens: 100, outputTokens: 10 }
    ])
  })

  it('adds the turns of thinking the calls gave back by how each ended, and nothing for a group whose calls gave none', () => {
    const calls = agentModelCalls([entry({ thinkingGiven: 4 }), entry({ thinkingGiven: 2 }), entry({ outcome: 'timeout', thinkingGiven: 6 }), entry({ outcome: 'timeout' }), entry({ provider: 'model-ba5eba11ba5e', model: 'llama3:8b' })], new Set([AGENT]), kindOf)
    expect(calls[0]).toMatchObject({ provider: 'openai', calls: 4, outcomes: { end: 2, timeout: 2 }, thinkingTurns: { end: 6, timeout: 6 } })
    expect(calls[1]).not.toHaveProperty('thinkingTurns')
  })

  it('counts the calls of every agent it is given and none of a site, an extension or the browser', () => {
    const calls = agentModelCalls([entry(), entry({ caller: OTHER_AGENT }), entry({ caller: 'https://bisq.eth' }), entry({ caller: 'internal:browser' }), entry({ caller: 'unknown' })], new Set([AGENT, OTHER_AGENT]), kindOf)
    expect(calls.map((each) => each.calls)).toEqual([2])
    expect(agentModelCalls([entry({ caller: 'https://bisq.eth' })], new Set([AGENT]), kindOf)).toEqual([])
    expect(agentModelCalls([entry()], new Set(), kindOf)).toEqual([])
  })

  it('names the connection by its kind: the program on this computer by its own word, and one the browser no longer holds as other', () => {
    const calls = agentModelCalls([entry({ provider: 'model-c1a0de0c0de0', model: 'claude-sonnet-4' }), entry({ provider: 'model-ffffffffffff', model: 'x' })], new Set([AGENT]), kindOf)
    expect(calls.map((each) => each.provider)).toEqual(['claude-code', 'other'])
  })

  it('holds the counts and the words of a group and nothing the record knows beyond them: not who asked, not which connection, not where the call went', () => {
    const [group] = agentModelCalls([entry()], new Set([AGENT]), kindOf)
    expect(Object.keys(group ?? {})).toEqual(['provider', 'model', 'calls', 'outcomes', 'inputTokens', 'outputTokens'])
    expect(JSON.stringify(group)).not.toMatch(/orivon\.invalid|0123456789ab|api\.example/)
  })

  it('reaches a report with a vendor\'s id as it is, a private tag of a server as other, and the ask a connection refused as unlisted', () => {
    const calls = agentModelCalls([
      entry({ model: 'gpt-5' }),
      entry({ provider: 'model-c1a0de0c0de0', model: 'sonnet' }),
      entry({ provider: 'model-ba5eba11ba5e', model: 'llama3.2:3b' }),
      entry({ provider: 'model-ba5eba11ba5e', model: 'alice/llama3-diary-ft:latest' }),
      entry({ provider: 'model-5e1f5e1f5e1f', model: 'prod-gpt4-eu' }),
      entry({ provider: 'model-5e1f5e1f5e1f', model: 'unlisted', outcome: 'model-unavailable' })
    ], new Set([AGENT]), kindOf)
    expect(modelCallsStated(calls).map((each) => [each.provider, each.model]).sort()).toEqual([
      ['claude-code', 'sonnet'], ['ollama', 'llama3.2:3b'], ['ollama', 'other'], ['openai', 'gpt-5'], ['openai-compatible', 'other'], ['openai-compatible', 'unlisted']
    ])
  })
})
