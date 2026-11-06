import { describe, expect, it } from 'vitest'
import type { FunctionSpec, MeterSpec, StandardModule } from '../module-format.js'
import { callBound, readPath, usageReported } from '../meter.js'
import { meteredModuleJson } from './module-fixture.js'

const module = meteredModuleJson() as StandardModule
const meter = module.groups['spend']?.meter as MeterSpec
const respond = module.functions['respond'] as FunctionSpec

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
