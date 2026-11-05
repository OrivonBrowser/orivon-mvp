import { describe, expect, it } from 'vitest'
import { USE_LIMITS } from '../../contracts/index.js'
import { redefinedGroups } from '../module-diff.js'
import type { StandardModule } from '../module-format.js'
import { validateModule } from '../validate-module.js'
import { moduleJson, streamModuleJson } from './module-fixture.js'

type Json = Record<string, any>

function errorsOf (mutate: (module: Json) => void): string {
  const module = streamModuleJson()
  mutate(module)
  const result = validateModule(module)
  expect(result.ok).toBe(false)
  return result.ok ? '' : result.errors.join('\n')
}

describe('validateModule: a function that streams its result', () => {
  it('accepts a result of kind stream with an item type and a final type', () => {
    expect(validateModule(streamModuleJson()).ok).toBe(true)
  })

  it('checks the item type and the final type as it checks any other type, naming where they are', () => {
    expect(errorsOf((m) => { m.functions.watchBlocks.result.item = { kind: 'string' } })).toContain('functions.watchBlocks.result.item')
    expect(errorsOf((m) => { m.functions.watchBlocks.result.final = { kind: 'array', items: { kind: 'boolean' } } })).toContain('functions.watchBlocks.result.final')
  })

  it('refuses a stream that lacks its item or its final type, or says anything else', () => {
    expect(errorsOf((m) => { delete m.functions.watchBlocks.result.item })).toContain('result.item: required')
    expect(errorsOf((m) => { delete m.functions.watchBlocks.result.final })).toContain('result.final: required')
    expect(errorsOf((m) => { m.functions.watchBlocks.result.extra = 1 })).toContain('unknown field "extra"')
  })

  it('refuses a stream inside a type, since an item is one value and not another stream', () => {
    const stream = (): Json => ({ kind: 'stream', item: { kind: 'boolean' }, final: { kind: 'boolean' } })
    expect(errorsOf((m) => { m.functions.watchBlocks.result.item = stream() })).toContain('unknown type kind "stream"')
    expect(errorsOf((m) => { m.functions.getBlockHeight.result = { kind: 'array', maxItems: 2, items: stream() } })).toContain('unknown type kind "stream"')
    expect(errorsOf((m) => { m.functions.watchBlocks.args[0].type = stream() })).toContain('unknown type kind "stream"')
  })

  it('bounds the deadline of a stream by the longest the browser waits for an item, not by the longest call', () => {
    const module = streamModuleJson()
    module.functions.watchBlocks.deadlineMs = USE_LIMITS.streamIdleMs
    expect(validateModule(module).ok).toBe(true)
    expect(errorsOf((m) => { m.functions.watchBlocks.deadlineMs = USE_LIMITS.streamIdleMs + 1 })).toContain('functions.watchBlocks.deadlineMs')
    expect(errorsOf((m) => { m.functions.watchBlocks.deadlineMs = 0 })).toContain('functions.watchBlocks.deadlineMs')
  })

  it('keeps the longest call as the bound of a function that does not stream', () => {
    expect(errorsOf((m) => { m.functions.getBlockHeight.deadlineMs = USE_LIMITS.maxCallMs + 1 })).toContain('functions.getBlockHeight.deadlineMs')
  })
})

describe('validateModule: vectors of a stream', () => {
  const vector = (expect: Json): Json => ({ fn: 'watchBlocks', args: [5], expect })
  const accepted = (expectation: Json): boolean => {
    const module = streamModuleJson()
    module.behaviour.vectors.push(vector(expectation))
    return validateModule(module).ok
  }

  it('accepts the items and the final value a stream must produce, a shape or an error', () => {
    expect(accepted({ kind: 'stream', items: [6, 7], final: { sent: 2 } })).toBe(true)
    expect(accepted({ kind: 'stream', items: [], final: { sent: 0 } })).toBe(true)
    expect(accepted({ kind: 'shape' })).toBe(true)
    expect(accepted({ kind: 'error', code: 'timeout' })).toBe(true)
  })

  it('refuses a stream expectation without a list of items or without a final value, or with an unknown field', () => {
    expect(accepted({ kind: 'stream', final: { sent: 0 } })).toBe(false)
    expect(accepted({ kind: 'stream', items: [1] })).toBe(false)
    expect(accepted({ kind: 'stream', items: 1, final: { sent: 0 } })).toBe(false)
    expect(accepted({ kind: 'stream', items: [], final: { sent: 0 }, more: true })).toBe(false)
  })

  it('refuses more items than a vector may state', () => {
    expect(accepted({ kind: 'stream', items: Array.from({ length: 65 }, () => 1), final: { sent: 65 } })).toBe(false)
  })

  it('refuses a stream expectation on a function that does not stream, and equals on one that does', () => {
    const plain = streamModuleJson()
    plain.behaviour.vectors.push({ fn: 'getBlockHeight', args: [], expect: { kind: 'stream', items: [], final: 1 } })
    expect(validateModule(plain).ok).toBe(false)
    expect(accepted({ kind: 'equals', value: 1 })).toBe(false)
  })
})

describe('redefinedGroups with a stream', () => {
  const stream = (change: (module: Json) => void = () => {}): StandardModule => {
    const module = streamModuleJson()
    change(module)
    return module as StandardModule
  }

  it('calls the group of a function redefined that changes from one result to a stream, and back', () => {
    const plain = moduleJson() as StandardModule
    const streaming = stream((m) => { m.functions.getBlockHeight.result = m.functions.watchBlocks.result })
    expect(redefinedGroups(plain, streaming)).toEqual(['read'])
    expect(redefinedGroups(streaming, plain)).toEqual(['read'])
  })

  it('calls the group redefined when the item type or the final type narrows or widens', () => {
    const before = stream()
    expect(redefinedGroups(before, stream((m) => { m.functions.watchBlocks.result.item.max = 5 }))).toEqual(['read'])
    expect(redefinedGroups(before, stream((m) => { m.functions.watchBlocks.result.final.fields.sent.max = 10 }))).toEqual(['read'])
    expect(redefinedGroups(before, stream((m) => { m.functions.watchBlocks.deadlineMs = 5000 }))).toEqual(['read'])
  })

  it('leaves a definition that did not change alone', () => {
    expect(redefinedGroups(stream(), stream())).toEqual([])
  })
})
