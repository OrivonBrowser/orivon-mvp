// LLM_0_1: every bound of its schema is held in both directions (the request a caller sends, the items and final value a provider
// answers), and the vectors it carries are shaped as a provider can pass them with no network and no model.
import { describe, expect, it } from 'vitest'
import { USE_LIMITS } from '../../contracts/index.js'
import { checkArgs, checkResult, streamChecker } from '../call-shape.js'
import { effectiveRisk } from '../floors.js'
import { isStreamResult, streamingFunctions } from '../module-format.js'
import type { StandardModule } from '../module-format.js'
import { createOfficialRegistry, OFFICIAL_MODULES } from '../official/index.js'
import { validateModule } from '../validate-module.js'

const module = OFFICIAL_MODULES.find((candidate) => candidate.code === 'LLM_0_1') as StandardModule
const respond = module.functions.respond!
const models = module.functions.models!

type Json = Record<string, any>

const text = (value: string): Json => ({ type: 'text', text: value })
const user = (value = 'Hello'): Json => ({ role: 'user', parts: [text(value)] })
const request = (extra: Json = {}): Json => ({ input: [user()], ...extra })
const tool = (extra: Json = {}): Json => ({ name: 'get_time', description: 'Tells the time.', parameters: '{"type":"object"}', ...extra })

const accepts = (value: Json): boolean => checkArgs(respond, [value]).ok
const item = (value: Json): boolean => streamChecker(respond)!.item(value).ok
const final = (value: Json): boolean => streamChecker(respond)!.final(value).ok
const usage = { inputTokens: 12, outputTokens: 5 }
const entry = (extra: Json = {}): Json => ({ id: 'm1', name: 'Model one', contextTokens: 200_000, outputTokens: 8192, tools: true, images: false, ...extra })

/** Each pair is a value at its bound, which passes, and one past it, which does not. */
function bounded (cases: ReadonlyArray<readonly [string, Json, Json]>, passes: (value: Json) => boolean): void {
  for (const [name, atLimit, pastLimit] of cases) {
    expect(passes(atLimit), `${name} at its limit`).toBe(true)
    expect(passes(pastLimit), `${name} one past its limit`).toBe(false)
  }
}

describe('LLM_0_1 as a module', () => {
  it('validates, and is one network-node code with one group, respond, at risk 5', () => {
    const result = validateModule(module)
    expect(result.ok ? [] : result.errors).toEqual([])
    expect(module.kind).toBe('network-node')
    expect(Object.keys(module.groups)).toEqual(['respond'])
    expect(module.groups.respond).toMatchObject({ words: 'Use your AI model', risk: 5 })
    expect(effectiveRisk(module.groups.respond!.risk, module.groups.respond!.section)).toBe(5)
    expect(module.groups.respond!.learns).toMatch(/messages/)
    expect(module.groups.respond!.learns).toMatch(/images/)
  })

  it('has models answer a list and respond stream, in the one group', () => {
    expect(Object.keys(module.functions).sort()).toEqual(['models', 'respond'])
    expect(streamingFunctions(module)).toEqual(['respond'])
    expect(isStreamResult(models.result)).toBe(false)
    expect(models.group).toBe('respond')
    expect(createOfficialRegistry().functionsFor('LLM_0_1')).toEqual(['models', 'respond'])
  })

  it('is neither browser-only nor answered by the core, so an integration may provide it', () => {
    const registry = createOfficialRegistry()
    expect(registry.isBrowserOnly('LLM_0_1')).toBe(false)
    expect(registry.isCoreAnswered('LLM_0_1')).toBe(false)
  })

  it('waits at most the longest a stream is let wait for an item, and says nothing of a vendor', () => {
    expect(respond.deadlineMs).toBeLessThanOrEqual(USE_LIMITS.streamIdleMs)
    expect(JSON.stringify(module)).not.toMatch(/openai|anthropic|claude|gpt|gemini|ollama|chatgpt/i)
  })
})

describe('LLM_0_1 models: the list a provider answers', () => {
  const answers = (value: unknown): boolean => checkResult(models, value).ok

  it('holds at most 64 models, each with its id, name, window, output limit and what it can do', () => {
    expect(answers([])).toBe(true)
    expect(answers(Array.from({ length: 64 }, () => entry()))).toBe(true)
    expect(answers(Array.from({ length: 65 }, () => entry()))).toBe(false)
    expect(answers([entry({ tools: undefined })])).toBe(false)
    expect(answers([{ ...entry(), extra: 1 }])).toBe(false)
  })

  it('bounds each field of an entry', () => {
    bounded([
      ['id', [entry({ id: 'x'.repeat(128) })], [entry({ id: 'x'.repeat(129) })]],
      ['name', [entry({ name: 'x'.repeat(128) })], [entry({ name: 'x'.repeat(129) })]],
      ['contextTokens', [entry({ contextTokens: 100_000_000 })], [entry({ contextTokens: 100_000_001 })]],
      ['outputTokens', [entry({ outputTokens: 10_000_000 })], [entry({ outputTokens: 10_000_001 })]]
    ] as unknown as ReadonlyArray<readonly [string, Json, Json]>, answers)
    expect(answers([entry({ contextTokens: 0 })])).toBe(false)
    expect(answers([entry({ outputTokens: 0 })])).toBe(false)
    expect(answers([entry({ tools: 'yes' })])).toBe(false)
  })

  it('takes no argument', () => {
    expect(checkArgs(models, []).ok).toBe(true)
    expect(checkArgs(models, [{}]).ok).toBe(false)
  })
})

describe('LLM_0_1 respond: the request, held one past each bound', () => {
  it('takes one request, which names the conversation and nothing else it must carry', () => {
    expect(checkArgs(respond, []).ok).toBe(false)
    expect(checkArgs(respond, [request(), request()]).ok).toBe(false)
    expect(accepts(request())).toBe(true)
    expect(accepts({})).toBe(false)
    expect(accepts(request({ extra: 1 }))).toBe(false)
    expect(accepts(request({ model: 'm1', instructions: 'Be brief.', conversationId: 'c-1', maxOutputTokens: 100, tools: [tool()] }))).toBe(true)
  })

  it('bounds the model, the instructions, the conversation id and the output', () => {
    bounded([
      ['model', request({ model: 'x'.repeat(128) }), request({ model: 'x'.repeat(129) })],
      ['instructions', request({ instructions: 'x'.repeat(65_536) }), request({ instructions: 'x'.repeat(65_537) })],
      ['conversationId', request({ conversationId: 'x'.repeat(128) }), request({ conversationId: 'x'.repeat(129) })],
      ['maxOutputTokens', request({ maxOutputTokens: 1_000_000 }), request({ maxOutputTokens: 1_000_001 })]
    ], accepts)
    expect(accepts(request({ maxOutputTokens: 0 }))).toBe(false)
    expect(accepts(request({ maxOutputTokens: 1.5 }))).toBe(false)
  })

  it('bounds the messages, the parts of one and the tools', () => {
    const message = (): Json => ({ role: 'user', parts: [text('x')] })
    const parts = (count: number): Json => ({ input: [{ role: 'user', parts: Array.from({ length: count }, () => text('x')) }] })
    bounded([
      ['messages', { input: Array.from({ length: 1024 }, message) }, { input: Array.from({ length: 1025 }, message) }],
      ['parts of a message', parts(64), parts(65)],
      ['tools', request({ tools: Array.from({ length: 128 }, () => tool({ description: 'd' })) }), request({ tools: Array.from({ length: 129 }, () => tool({ description: 'd' })) })]
    ], accepts)
  })

  it('bounds the name, the description and the parameters of a tool', () => {
    const tools = (extra: Json): Json => request({ tools: [tool(extra)] })
    bounded([
      ['tool name', tools({ name: 'x'.repeat(64) }), tools({ name: 'x'.repeat(65) })],
      ['tool description', tools({ description: 'x'.repeat(2048) }), tools({ description: 'x'.repeat(2049) })],
      ['tool parameters', tools({ parameters: 'x'.repeat(16_384) }), tools({ parameters: 'x'.repeat(16_385) })]
    ], accepts)
    expect(accepts(request({ tools: [{ name: 'a', description: 'b' }] }))).toBe(false)
  })

  it('says what a part is: text, an image of a few types as bytes, or a tool call made earlier', () => {
    const part = (extra: Json): Json => request({ input: [{ role: 'user', parts: [extra] }] })
    expect(accepts(part({ type: 'image', mediaType: 'image/png', data: new Uint8Array(10) }))).toBe(true)
    expect(accepts(part({ type: 'image', mediaType: 'image/svg+xml', data: new Uint8Array(10) }))).toBe(false)
    expect(accepts(part({ type: 'image', mediaType: 'image/png', data: 'AAAA' }))).toBe(false)
    expect(accepts(part({ type: 'audio' }))).toBe(false)
    expect(accepts(request({ input: [{ role: 'assistant', parts: [{ type: 'toolCall', id: 'c1', name: 'get_time', arguments: '{}' }] }, { role: 'tool', toolCallId: 'c1', parts: [text('noon')] }] }))).toBe(true)
    expect(accepts(request({ input: [{ role: 'system', parts: [text('x')] }] }))).toBe(false)
    bounded([
      ['text part', part({ type: 'text', text: 'x'.repeat(1_040_000) }), part({ type: 'text', text: 'x'.repeat(1_048_577) })],
      ['image', part({ type: 'image', mediaType: 'image/jpeg', data: new Uint8Array(1_000_000) }), part({ type: 'image', mediaType: 'image/jpeg', data: new Uint8Array(1_048_577) })],
      ['call arguments', part({ type: 'toolCall', id: 'c', name: 'n', arguments: 'x'.repeat(65_000) }), part({ type: 'toolCall', id: 'c', name: 'n', arguments: 'x'.repeat(65_001) })],
      ['call id', part({ type: 'toolCall', id: 'x'.repeat(64), name: 'n', arguments: '{}' }), part({ type: 'toolCall', id: 'x'.repeat(65), name: 'n', arguments: '{}' })],
      ['tool call id', { input: [{ role: 'tool', toolCallId: 'x'.repeat(64), parts: [text('x')] }] }, { input: [{ role: 'tool', toolCallId: 'x'.repeat(65), parts: [text('x')] }] }]
    ], accepts)
  })
})

describe('LLM_0_1 respond: where a whole conversation meets the bytes one call may carry', () => {
  const picture = (bytes: number): Json => ({ type: 'image', mediaType: 'image/jpeg', data: new Uint8Array(bytes) })
  /** How many pictures of `bytes` fit beside the largest instructions and 128 tools of about a kilobyte each. */
  function fits (bytes: number): number {
    const tools = Array.from({ length: 128 }, (_, index) => tool({ name: `tool_${index}`, description: 'x'.repeat(256), parameters: JSON.stringify({ type: 'object', description: 'x'.repeat(700) }) }))
    let count = 0
    while (accepts({ instructions: 'x'.repeat(65_536), tools, input: [{ role: 'user', parts: [text('Look.'), ...Array.from({ length: count + 1 }, () => picture(bytes))] }] })) count += 1
    return count
  }

  it('is the 1 MiB of arguments USE_LIMITS gives any call: six pictures of 128 KiB beside the largest instructions and a full tool list, five of 150 KiB', () => {
    expect(USE_LIMITS.callPayloadBytes).toBe(1_048_576)
    expect(fits(128 * 1024)).toBe(6)
    expect(fits(150 * 1024)).toBe(5)
  })

  it('leaves the text of a long conversation well inside it: about a quarter million tokens of English', () => {
    const turn = { role: 'user', parts: [text('x'.repeat(4000))] }
    expect(accepts({ input: Array.from({ length: 250 }, () => turn) })).toBe(true)
    expect(accepts({ input: Array.from({ length: 270 }, () => turn) })).toBe(false)
  })

  it('refuses one picture as large as the whole call, whatever else it holds', () => {
    expect(accepts({ input: [{ role: 'user', parts: [picture(1_048_576)] }] })).toBe(false)
    expect(accepts({ input: [{ role: 'user', parts: [picture(1_040_000)] }] })).toBe(true)
  })
})

describe('LLM_0_1 respond: the items and the final value a provider answers', () => {
  it('takes text, reasoning, a whole tool call and usage as items, and nothing else', () => {
    expect(item({ type: 'text', text: 'Hel' })).toBe(true)
    expect(item({ type: 'reasoning', text: 'Considering.' })).toBe(true)
    expect(item({ type: 'toolCall', id: 'c1', name: 'get_time', arguments: '{}' })).toBe(true)
    expect(item({ type: 'usage', usage })).toBe(true)
    expect(item({ type: 'image' })).toBe(false)
    expect(item({ text: 'no type' })).toBe(false)
    expect(item({ type: 'text', text: 'x', extra: 1 })).toBe(false)
    expect(item({ type: 'text', text: 7 })).toBe(false)
  })

  it('bounds the text of an item, and a tool call to what an item may carry', () => {
    bounded([
      ['text', { type: 'text', text: 'x'.repeat(16_384) }, { type: 'text', text: 'x'.repeat(16_385) }],
      ['reasoning', { type: 'reasoning', text: 'x'.repeat(16_384) }, { type: 'reasoning', text: 'x'.repeat(16_385) }],
      ['call arguments', { type: 'toolCall', id: 'c'.repeat(64), name: 'n'.repeat(64), arguments: 'x'.repeat(65_000) }, { type: 'toolCall', id: 'c', name: 'n', arguments: 'x'.repeat(65_001) }],
      ['call id', { type: 'toolCall', id: 'x'.repeat(64), name: 'n', arguments: '{}' }, { type: 'toolCall', id: 'x'.repeat(65), name: 'n', arguments: '{}' }],
      ['call name', { type: 'toolCall', id: 'c', name: 'x'.repeat(64), arguments: '{}' }, { type: 'toolCall', id: 'c', name: 'x'.repeat(65), arguments: '{}' }]
    ], item)
  })

  it('keeps every item the schema allows within the bytes one item of a stream may carry, so the schema refuses what the stream would cut', () => {
    // 16384 characters of the widest Basic Multilingual Plane text cost three bytes each.
    expect(item({ type: 'text', text: '中'.repeat(16_384) })).toBe(true)
    expect(streamChecker(respond)!.item({ type: 'toolCall', id: 'c'.repeat(64), name: 'n'.repeat(64), arguments: 'x'.repeat(65_000) })).toMatchObject({ ok: true })
    // The bound arguments of a call carry is characters, not bytes: 65000 three-byte characters do not fit an item, and end a stream 'limit'.
    expect(streamChecker(respond)!.item({ type: 'toolCall', id: 'c', name: 'n', arguments: '中'.repeat(65_000) })).toMatchObject({ ok: false, tooBig: true })
  })

  it('counts usage in whole tokens that cannot be negative', () => {
    expect(item({ type: 'usage', usage: { ...usage, cachedInputTokens: 3, reasoningTokens: 2 } })).toBe(true)
    expect(item({ type: 'usage', usage: { inputTokens: 1_000_000_000, outputTokens: 0 } })).toBe(true)
    expect(item({ type: 'usage', usage: { inputTokens: 1_000_000_001, outputTokens: 0 } })).toBe(false)
    expect(item({ type: 'usage', usage: { inputTokens: -1, outputTokens: 0 } })).toBe(false)
    expect(item({ type: 'usage', usage: { inputTokens: 1.5, outputTokens: 0 } })).toBe(false)
    expect(item({ type: 'usage', usage: { inputTokens: 1 } })).toBe(false)
  })

  it('ends with one of five stop reasons and the total usage', () => {
    for (const stopReason of ['end', 'tool', 'length', 'refused', 'cancelled']) expect(final({ stopReason, usage }), stopReason).toBe(true)
    expect(final({ stopReason: 'stop', usage })).toBe(false)
    expect(final({ stopReason: 'end' })).toBe(false)
    expect(final({ usage })).toBe(false)
    expect(final({ stopReason: 'end', usage, extra: 1 })).toBe(false)
  })
})

describe('LLM_0_1 behaviour vectors', () => {
  const vectors = module.behaviour.vectors
  const offline = vectors.filter((vector) => vector.live !== true)
  const live = vectors.filter((vector) => vector.live === true)

  it('hands every vector a request that has the declared shape, so each reaches the provider and not the core', () => {
    for (const vector of vectors) expect(checkArgs(module.functions[vector.fn]!, vector.args).ok, JSON.stringify(vector.args)).toBe(true)
  })

  it('asks of a provider with no network and no model only what it can answer without either: a refusal of a request that is wrong', () => {
    expect(offline.length).toBeGreaterThanOrEqual(6)
    for (const vector of offline) {
      expect(vector.expect.kind).toBe('error')
      expect(['invalid', 'unavailable']).toContain((vector.expect as { code: string }).code)
    }
  })

  it('asks a provider with a model behind it for a list of models, a plain answer, a tool-using one and a short one, each held to its shape', () => {
    expect(live.map((vector) => [vector.fn, vector.expect.kind])).toEqual([['models', 'shape'], ['respond', 'shape'], ['respond', 'shape'], ['respond', 'shape']])
    expect(live.some((vector) => (vector.args[0] as Json | undefined)?.tools !== undefined)).toBe(true)
    expect(live.some((vector) => (vector.args[0] as Json | undefined)?.maxOutputTokens === 1)).toBe(true)
  })

  it('names the rules a provider checks before it connects: an empty conversation, one that ends on the assistant, a part with no text, a tool message with no call, a bad tool name, parameters that are no JSON, and a model it does not serve', () => {
    const wrong = offline.map((vector) => JSON.stringify(vector.args[0]))
    expect(wrong).toHaveLength(7)
    expect(offline.filter((vector) => (vector.expect as { code: string }).code === 'unavailable')).toHaveLength(1)
  })
})
