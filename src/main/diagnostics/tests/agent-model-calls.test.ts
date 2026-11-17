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
})

describe('the model a group names', () => {
  it.each([
    ['openai', 'gpt-5'],
    ['openai', 'gpt-4o-mini-2024-07-18'],
    ['xai', 'grok-4'],
    ['anthropic', 'claude-sonnet-4'],
    ['gemini', 'gemini-2.5-pro'],
    ['openrouter', 'meta-llama/llama-3-8b-instruct'],
    ['chatgpt-plan', 'gpt-5-codex'],
    ['claude-code', 'sonnet']
  ])('keeps the id that a %s service lists, %s', (provider, id) => {
    expect(modelWord(provider, id)).toBe(id)
  })

  it.each([
    ['ollama', 'llama3:8b'],
    ['ollama', 'llama3.2:latest'],
    ['ollama', 'qwen2.5-coder:7b'],
    ['ollama', 'gemma3:27b'],
    ['ollama', 'deepseek-r1:7b'],
    ['ollama', 'mistral:7b-instruct-q4_K_M'],
    ['ollama', 'phi3'],
    ['openai-compatible', 'llama3.1:70b'],
    ['openai-compatible', 'mixtral'],
    ['other', 'qwen2.5:0.5b']
  ])('keeps the public family a %s server names, %s, with its version and size', (provider, id) => {
    expect(modelWord(provider, id)).toBe(id)
  })

  it.each([
    ['an own fine-tune under ollama', 'ollama', 'llama3-acme-support:latest'],
    ['an owner and a name under ollama', 'ollama', 'alice/llama3-diary-ft:latest'],
    ['a model of a registry on the network under ollama', 'ollama', 'registry.lan:5000/team/model:v1'],
    ['a model of a hub under ollama', 'ollama', 'hf.co/alice-private/notes-model:Q4_K_M'],
    ['a host and a port under openai-compatible', 'openai-compatible', '192.168.1.20:11434/llama3'],
    ['a fine-tune of a hosted service under openai-compatible', 'openai-compatible', 'ft:gpt-4o-mini-2024-07-18:acme-corp:support-bot:9ZxYwV1'],
    ['an email address under openai-compatible', 'openai-compatible', 'alice@example.com'],
    ['a deployment alias under openai-compatible', 'openai-compatible', 'prod-gpt4-eu'],
    ['a wallet address under ollama', 'ollama', '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'],
    ['a version with a tail that is not a size', 'ollama', 'llama3:acme'],
    ['a family followed by text', 'ollama', 'llama3 my diary'],
    ['an id of a connection the browser no longer holds', 'other', 'my-private-model']
  ])('writes other for %s', (_name, provider, id) => {
    expect(modelWord(provider, id)).toBe('other')
  })

  it.each(['unlisted', 'none', 'other'])('keeps the word %s for every kind, since the call record writes it where it has no id to write', (word) => {
    for (const provider of [...PROVIDER_WORDS, 'other']) expect(modelWord(provider, word)).toBe(word)
  })

  it.each([
    ['an email address', 'alice@example.com'],
    ['an address', 'https://models.example/v1/private'],
    ['a sentence', 'summarise my notes for me'],
    ['a long id', 'm'.repeat(65)],
    ['an empty id', ''],
    ['a number', 7],
    ['a path', '../../etc/passwd'],
    ['a query', 'gpt?key=abc']
  ])('does not say %s as a model even of a service that lists its own, and writes other', (_name, id) => {
    for (const provider of ['openai', 'anthropic', 'gemini', 'xai', 'openrouter', 'chatgpt-plan', 'claude-code']) expect(modelWord(provider, id)).toBe('other')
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

  it('states a private tag of a server on this computer as other, so two of them are one group, and keeps the public family beside it', () => {
    const stated = modelCallsStated([
      group({ provider: 'ollama', model: 'alice/llama3-diary-ft:latest', calls: 2 }),
      group({ provider: 'ollama', model: 'registry.lan:5000/team/model:v1', calls: 3 }),
      group({ provider: 'ollama', model: 'llama3:8b', calls: 1 })
    ])
    expect(stated.map((each) => [each.provider, each.model, each.calls])).toEqual([['ollama', 'other', 5], ['ollama', 'llama3:8b', 1]])
    expect(JSON.stringify(stated)).not.toMatch(/alice|registry|diary/)
  })

  it('states a refused call\'s asked id as the word the call record wrote for it, and a hosted model that failed by its own id, so a report still says which hosted model failed', () => {
    const stated = modelCallsStated([
      group({ provider: 'openai', model: 'unlisted', calls: 1, outcomes: { 'model-unavailable': 1 } }),
      group({ provider: 'openai', model: 'gpt-5', calls: 4, outcomes: { 'rate-limit': 4 } }),
      group({ provider: 'ollama', model: 'unlisted', calls: 2, outcomes: { 'model-unavailable': 2 } })
    ])
    expect(stated.map((each) => [each.provider, each.model, each.calls])).toEqual([['openai', 'gpt-5', 4], ['ollama', 'unlisted', 2], ['openai', 'unlisted', 1]])
  })

  it('reads the model of a group by its stated kind, so a word that is no kind of connection is other and its model is read as a server\'s', () => {
    const stated = modelCallsStated([group({ provider: 'my home server', model: 'llama3:8b' }), group({ provider: 'model-0123456789ab', model: 'gpt-5' })])
    expect(stated.map((each) => [each.provider, each.model])).toEqual([['other', 'llama3:8b'], ['other', 'other']])
  })

  it('writes other for a connection id or any word that is not a kind of connection', () => {
    expect(modelCallsStated([group({ provider: 'model-0123456789ab' }), group({ provider: 'my home server' })]).map((each) => each.provider)).toEqual(['other'])
  })

  it('states the turns of thinking given back by outcome the way it states the outcomes, and leaves the field out when none was given', () => {
    const [stated] = modelCallsStated([group({ outcomes: { end: 2, 'rate-limit': 1 }, thinkingTurns: { end: 5, 'rate-limit': 0, 'bank.example': 9, timeout: Number.NaN, auth: -3, 'usage-limit': 2 } })])
    expect(stated?.thinkingTurns).toEqual({ end: 5, 'usage-limit': 2 })
    expect(modelCallsStated([group({ thinkingTurns: { end: 0 } })])[0]).not.toHaveProperty('thinkingTurns')
    expect(modelCallsStated([group()])[0]).not.toHaveProperty('thinkingTurns')
  })

  it('adds the turns of the groups that fall to one kind and one model', () => {
    const stated = modelCallsStated([group({ thinkingTurns: { end: 3 } }), group({ thinkingTurns: { end: 1, auth: 4 } }), group()])
    expect(stated).toHaveLength(1)
    expect(stated[0]?.thinkingTurns).toEqual({ end: 4, auth: 4 })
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
