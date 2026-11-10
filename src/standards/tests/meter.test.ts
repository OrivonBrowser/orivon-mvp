import { describe, expect, it } from 'vitest'
import type { FunctionSpec, MeterSpec, StandardModule } from '../module-format.js'
import { callBound, inputWeight, readPath, usageReported } from '../meter.js'
import { meteredInputModuleJson, meteredModuleJson } from './module-fixture.js'
import { createOfficialRegistry } from '../official/index.js'

const module = meteredModuleJson() as StandardModule
const meter = module.groups['spend']?.meter as MeterSpec
const respond = module.functions['respond'] as FunctionSpec
const withInput = meteredInputModuleJson() as StandardModule
const inputMeter = withInput.groups['spend']?.meter as MeterSpec
const asking = withInput.functions['respond'] as FunctionSpec
const PICTURE = 5000

describe('usageReported: what the provider says a call used', () => {
  it('adds the fields the meter names', () => {
    expect(usageReported(meter, { stopReason: 'end', usage: { inputTokens: 120, outputTokens: 30 } })).toBe(150)
  })

  it('is nothing when the result leaves the usage out, so the call counts in full', () => {
    expect(usageReported(meter, { stopReason: 'end' })).toBeUndefined()
  })

  it('is nothing for a value that is not whole and non-negative, and for a result that is no object', () => {
    for (const usage of [{ inputTokens: -1, outputTokens: 3 }, { inputTokens: 1.5, outputTokens: 3 }, { inputTokens: '5', outputTokens: 3 }, { inputTokens: null, outputTokens: 3 }, { inputTokens: Number.NaN, outputTokens: 1 }, 'lots', null, [1, 2]]) {
      expect(usageReported(meter, { stopReason: 'end', usage }), JSON.stringify(usage)).toBeUndefined()
    }
    expect(usageReported(meter, undefined)).toBeUndefined()
    expect(usageReported(meter, 'done')).toBeUndefined()
  })

  it('counts the fields that are there when only some of them are, and none that sits on the prototype', () => {
    expect(usageReported(meter, { usage: { outputTokens: 7 } })).toBe(7)
    expect(usageReported(meter, { usage: Object.create({ inputTokens: 9, outputTokens: 9 }) })).toBeUndefined()
  })

  it('never goes past what a number can hold exactly', () => {
    expect(usageReported(meter, { usage: { inputTokens: Number.MAX_SAFE_INTEGER, outputTokens: Number.MAX_SAFE_INTEGER } })).toBe(Number.MAX_SAFE_INTEGER)
  })
})

describe('callBound: the most a call may use, from its request', () => {
  it('is the field the meter names', () => {
    expect(callBound(meter, respond, [{ prompt: 'hi', maxOutputTokens: 500 }])).toBe(500)
  })

  it('is what the meter states when the request leaves the field out, or the argument', () => {
    expect(callBound(meter, respond, [{ prompt: 'hi' }])).toBe(4000)
    expect(callBound(meter, respond, [])).toBe(4000)
  })

  it('is what the meter states when the value is no whole number of at least zero', () => {
    expect(callBound(meter, respond, [{ prompt: 'hi', maxOutputTokens: -3 }])).toBe(4000)
    expect(callBound(meter, respond, [{ prompt: 'hi', maxOutputTokens: 'many' }])).toBe(4000)
  })
})

describe('readPath', () => {
  it('follows own fields of objects and nothing else', () => {
    expect(readPath({ a: { b: 4 } }, 'a.b')).toBe(4)
    expect(readPath({ a: { b: 4 } }, 'a.c')).toBeUndefined()
    expect(readPath({ a: [1] }, 'a.0')).toBeUndefined()
    expect(readPath({}, 'toString')).toBeUndefined()
    expect(readPath({ a: 1 }, 'a.b')).toBeUndefined()
  })
})

describe('callBound: a call that no report ends also counts its input', () => {
  const bytes = (request: unknown): number => inputWeight(request, PICTURE)

  it('adds the request to the bound when the meter counts an input, so a cancel after the first item counts what the provider was sent', () => {
    const request = { prompt: 'x'.repeat(900 * 1024), maxOutputTokens: 1 }
    expect(callBound(inputMeter, asking, [request])).toBe(1 + bytes(request))
    expect(callBound(inputMeter, asking, [request])).toBeGreaterThanOrEqual(900 * 1024 + 1)
  })

  it('counts a token for each byte of the text, not for each character', () => {
    const wide = { prompt: '\u00e9'.repeat(1000) }
    const narrow = { prompt: 'e'.repeat(1000) }
    expect(bytes(wide) - bytes(narrow)).toBe(1000)
    expect(bytes({ prompt: '\u{1F600}' }) - bytes({ prompt: '' })).toBe(4)
  })

  it('counts each picture at the ceiling, however long its bytes are', () => {
    const none = { prompt: 'hi' }
    const small = { prompt: 'hi', pictures: [new Uint8Array(10)] }
    const large = { prompt: 'hi', pictures: [new Uint8Array(1_000_000)] }
    const four = { prompt: 'hi', pictures: [new Uint8Array(10), new Uint8Array(10), new Uint8Array(10), new Uint8Array(10)] }
    expect(bytes(small)).toBe(bytes(large))
    expect(bytes(small) - bytes(none)).toBeGreaterThanOrEqual(PICTURE)
    expect(bytes(small) - bytes(none)).toBeLessThan(PICTURE + 40)
    expect(bytes(four) - bytes(none)).toBeGreaterThanOrEqual(4 * PICTURE)
    expect(callBound(inputMeter, asking, [four])).toBe(inputMeter.boundDefault + bytes(four))
  })

  it('counts a Buffer as a picture too, and not as the numbers a JSON writer would make of it', () => {
    expect(bytes({ pictures: [Buffer.alloc(1000)] })).toBe(bytes({ pictures: [new Uint8Array(3)] }))
  })

  it('weighs the names and separators, which stand for the framing a provider writes around each message', () => {
    expect(bytes([])).toBe(2)
    expect(bytes({ a: [{ role: 'user' }, { role: 'user' }] })).toBeGreaterThan(2 * 'user'.length)
    expect(bytes('x')).toBe(3)
    expect(bytes(undefined)).toBe(0)
    expect(bytes(null)).toBe(4)
  })

  it('counts nothing for an argument the call left out', () => {
    expect(callBound(inputMeter, asking, [])).toBe(inputMeter.boundDefault)
  })

  it('keeps the bound alone for a meter that counts no input', () => {
    expect(callBound(meter, respond, [{ prompt: 'x'.repeat(900), maxOutputTokens: 7 }])).toBe(7)
  })

  it('is no more than a count can hold, and counts a value too deep to have been checked at the most', () => {
    let deep: unknown = 'x'
    for (let level = 0; level < 100; level += 1) deep = [deep]
    expect(inputWeight(deep, PICTURE)).toBe(Number.MAX_SAFE_INTEGER)
    expect(callBound(inputMeter, asking, [deep])).toBe(Number.MAX_SAFE_INTEGER)
  })
})

describe('the meter of LLM_0_1', () => {
  const registry = createOfficialRegistry()
  const llm = registry.lookup('LLM_0_1')
  const respondSpec = llm?.functions['respond'] as FunctionSpec
  const llmMeter = registry.meterOf('LLM_0_1', 'respond') as MeterSpec
  const request = (over: object = {}): unknown => ({ input: [{ role: 'user', parts: [{ type: 'text', text: 'hello' }] }], ...over })

  it('counts a request that names an output limit of 1 and holds 900 KiB of text at no less than the text', () => {
    const text = 'x'.repeat(900 * 1024)
    expect(callBound(llmMeter, respondSpec, [request({ maxOutputTokens: 1, input: [{ role: 'user', parts: [{ type: 'text', text }] }] })])).toBeGreaterThanOrEqual(text.length + 1)
  })

  it('counts each image at the ceiling, whatever its length, and instructions and tool definitions as the text they are', () => {
    const image = (length: number): unknown => ({ type: 'image', mediaType: 'image/png', data: new Uint8Array(length) })
    const one = callBound(llmMeter, respondSpec, [request({ input: [{ role: 'user', parts: [image(100)] }] })])
    const three = callBound(llmMeter, respondSpec, [request({ input: [{ role: 'user', parts: [image(100), image(5000), image(900_000)] }] })])
    expect(three - one).toBeGreaterThanOrEqual(2 * (llmMeter.input?.perBlob ?? Infinity))
    expect(three - one).toBeLessThan(2 * (llmMeter.input?.perBlob ?? 0) + 200)
    const plain = callBound(llmMeter, respondSpec, [request()])
    const told = callBound(llmMeter, respondSpec, [request({ instructions: 'y'.repeat(60_000), tools: [{ name: 'a', description: 'z'.repeat(2000), parameters: '{}' }] })])
    expect(told - plain).toBeGreaterThanOrEqual(62_000)
  })

  it('counts a request that names no output limit at the 8192 the module states, besides its input', () => {
    expect(llmMeter.boundDefault).toBe(8192)
    const empty = callBound(llmMeter, respondSpec, [request()])
    expect(empty).toBeGreaterThan(8192)
    expect(empty).toBeLessThan(8192 + 200)
  })
})
