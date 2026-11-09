import { describe, expect, it } from 'vitest'
import { MAX_MODEL_GROUPS, MODEL_CALL_OUTCOMES, PROVIDER_WORDS, modelCallsStated, modelWord } from '../agent-model-calls.js'
import type { AgentModelCall } from '../agent-model-calls.js'
import { FAILURE_KINDS } from '../../standards/model-providers/failure-kinds.js'

const group = (over: Partial<AgentModelCall> = {}): AgentModelCall => ({ provider: 'openai', model: 'gpt-5', calls: 3, outcomes: { end: 2, tool: 1 }, inputTokens: 900, outputTokens: 120, ...over })

describe('the words a group of model calls may use', () => {
  it('has every failure kind of the call record among its outcomes, and no word the browser did not name', () => {
    for (const kind of FAILURE_KINDS) expect(MODEL_CALL_OUTCOMES).toContain(kind)
    expect(MODEL_CALL_OUTCOMES).toEqual(['end', 'tool', 'length', 'refused', 'cancelled', ...FAILURE_KINDS, 'invalid'])
    expect(PROVIDER_WORDS).toContain('claude-code')
    expect(PROVIDER_WORDS).toContain('openai-compatible')
  })

  it.each(['gpt-5', 'claude-sonnet-4', 'llama3:8b', 'meta-llama/llama-3-8b-instruct', 'gemini-2.5-pro'])('keeps the model id %s', (id) => {
    expect(modelWord(id)).toBe(id)
  })

  it.each([
    ['an address', 'https://models.example/v1/private'],
    ['a sentence', 'summarise my notes for me'],
    ['a long id', 'm'.repeat(65)],
    ['an empty id', ''],
    ['a number', 7],
    ['a path', '../../etc/passwd'],
    ['a query', 'gpt?key=abc']
  ])('does not say %s as a model, and writes other', (_name, id) => {
    expect(modelWord(id)).toBe('other')
  })
})

describe('restating the groups', () => {
  it('copies the fields of a group and no others, so a reader that knows more cannot put it in a report', () => {
    const wider = { ...group(), caller: 'integration:https://agent.orivon.invalid#agent', destination: 'https://api.example.test', apiKey: 'sk-1', prompt: 'what is my balance?' }
    const [stated] = modelCallsStated([wider as AgentModelCall])
    expect(stated).toEqual(group())
    expect(Object.keys(stated ?? {})).toEqual(['provider', 'model', 'calls', 'outcomes', 'inputTokens', 'outputTokens'])
    expect(JSON.stringify(stated)).not.toMatch(/orivon\.invalid|api\.example|sk-1|balance/)
  })

  it('writes other for a connection id or any word that is not a kind of connection', () => {
    expect(modelCallsStated([group({ provider: 'model-0123456789ab' }), group({ provider: 'my home server' })]).map((each) => each.provider)).toEqual(['other'])
  })

  it('keeps the outcomes of the call record and drops any other key, a zero and a count that is not a number', () => {
    const [stated] = modelCallsStated([group({ outcomes: { end: 2, 'usage-limit': 1, 'rate-limit': 0, 'bank.example': 5, timeout: Number.NaN, auth: -3 } })])
    expect(stated?.outcomes).toEqual({ end: 2, 'usage-limit': 1 })
  })

  it('adds the groups that fall to one kind and one model, and sorts the most calls first', () => {
    const stated = modelCallsStated([group({ model: 'a', calls: 1, outcomes: { end: 1 } }), group({ model: 'b', calls: 5, outcomes: { end: 5 } }), group({ model: 'a', calls: 2, outcomes: { end: 1, auth: 1 }, inputTokens: 10, outputTokens: 1 })])
    expect(stated.map((each) => [each.model, each.calls])).toEqual([['b', 5], ['a', 3]])
    expect(stated[1]).toMatchObject({ outcomes: { end: 2, auth: 1 }, inputTokens: 910, outputTokens: 121 })
  })

  it('holds at most the bound of groups, the ones with the most calls', () => {
    const many = Array.from({ length: MAX_MODEL_GROUPS + 5 }, (_unused, index) => group({ model: `model-${String(index)}`, calls: index + 1 }))
    const stated = modelCallsStated(many)
    expect(stated).toHaveLength(MAX_MODEL_GROUPS)
    expect(stated[0]?.calls).toBe(MAX_MODEL_GROUPS + 5)
  })

  it('counts tokens as whole non-negative numbers', () => {
    expect(modelCallsStated([group({ inputTokens: -4, outputTokens: 2.6, calls: Number.POSITIVE_INFINITY })])[0]).toMatchObject({ inputTokens: 0, outputTokens: 3, calls: 0 })
  })
})
