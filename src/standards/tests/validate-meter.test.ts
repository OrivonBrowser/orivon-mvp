import { describe, expect, it } from 'vitest'
import { validateModule } from '../validate-module.js'
import { redefinedGroups } from '../module-diff.js'
import type { StandardModule } from '../module-format.js'
import { meteredInputModuleJson, meteredModuleJson, moduleJson } from './module-fixture.js'

type Json = Record<string, any>

function errorsOf (mutate: (module: Json) => void): string {
  const module = meteredModuleJson()
  mutate(module)
  const result = validateModule(module)
  expect(result.ok, 'the module is refused').toBe(false)
  return result.ok ? '' : result.errors.join('\n')
}

describe('a metered group: what the validator accepts', () => {
  it('accepts a group that meters tokens, with a function that spends nothing', () => {
    expect(validateModule(meteredModuleJson()).ok).toBe(true)
  })

  it('accepts a path through an optional object, and a bound that is the argument itself', () => {
    const module = meteredModuleJson()
    module.groups.spend.meter.bound = 'limit'
    module.functions.respond.args = [{ name: 'limit', type: { kind: 'integer', min: 1, max: 5000 } }]
    module.functions.answer.args = [{ name: 'limit', type: { kind: 'integer', min: 1, max: 5000 } }]
    expect(validateModule(module).ok).toBe(true)
  })

  it('accepts a meter that counts the input of a call, held by an argument every counted function takes', () => {
    expect(validateModule(meteredInputModuleJson()).ok).toBe(true)
  })

  it('accepts a module with no meter as it did before', () => {
    expect(validateModule(moduleJson()).ok).toBe(true)
  })
})

describe('a metered group: what the validator refuses', () => {
  it('a unit it does not know, and a meter with a field it does not know', () => {
    expect(errorsOf((module) => { module.groups.spend.meter.unit = 'dollars' })).toContain('groups.spend.meter.unit')
    expect(errorsOf((module) => { module.groups.spend.meter.price = 1 })).toContain('unknown field "price"')
  })

  it('a list of used fields that is empty, too long, or holds a name that is no path', () => {
    expect(errorsOf((module) => { module.groups.spend.meter.used = [] })).toContain('groups.spend.meter.used')
    expect(errorsOf((module) => { module.groups.spend.meter.used = ['a.b', 'a.c', 'a.d', 'a.e', 'a.f'] })).toContain('groups.spend.meter.used')
    expect(errorsOf((module) => { module.groups.spend.meter.used = ['usage..x'] })).toContain('groups.spend.meter.used[0]')
    expect(errorsOf((module) => { module.groups.spend.meter.used = ['usage.__proto__'] })).toContain('groups.spend.meter.used[0]')
    expect(errorsOf((module) => { module.groups.spend.meter.used = ['a.b.c.d.e.f.g'] })).toContain('groups.spend.meter.used[0]')
  })

  it('a bound that is no path, and a default that is not a whole number from 1', () => {
    expect(errorsOf((module) => { module.groups.spend.meter.bound = 'request.' })).toContain('groups.spend.meter.bound')
    for (const boundDefault of [0, -1, 1.5, '4000', 1_000_000_001]) {
      expect(errorsOf((module) => { module.groups.spend.meter.boundDefault = boundDefault }), String(boundDefault)).toContain('groups.spend.meter.boundDefault')
    }
  })

  it('an input that is no object, holds a field it does not know, or lacks one', () => {
    const errors = (input: unknown): string => {
      const module = meteredInputModuleJson()
      module.groups.spend.meter.input = input
      const result = validateModule(module)
      expect(result.ok, JSON.stringify(input)).toBe(false)
      return result.ok ? '' : result.errors.join('\n')
    }
    expect(errors('request')).toContain('groups.spend.meter.input')
    expect(errors(null)).toContain('groups.spend.meter.input')
    expect(errors({ arg: 'request', perBlob: 5000, perToken: 1 })).toContain('unknown field "perToken"')
    expect(errors({ arg: 'request' })).toContain('groups.spend.meter.input.perBlob')
    expect(errors({ perBlob: 5000 })).toContain('groups.spend.meter.input.arg')
  })

  it('an input argument that is no name, and a ceiling that is not a whole number from 1', () => {
    for (const arg of ['request.prompt', '', 5, '__proto__']) {
      const module = meteredInputModuleJson()
      module.groups.spend.meter.input.arg = arg
      expect(validateModule(module).ok, String(arg)).toBe(false)
    }
    for (const perBlob of [0, -1, 1.5, '5000', 1_000_000_001]) {
      const module = meteredInputModuleJson()
      module.groups.spend.meter.input.perBlob = perBlob
      const result = validateModule(module)
      expect(result.ok ? '' : result.errors.join('\n'), String(perBlob)).toContain('groups.spend.meter.input.perBlob')
    }
  })

  it('an input argument that a counted function does not take, but not one a function that spends nothing lacks', () => {
    expect(errorsOf((module) => { module.groups.spend.meter.input = { arg: 'prompt', perBlob: 5000 } })).toContain('functions.respond.args: the meter counts the input held by the argument "prompt"')
    const module = meteredInputModuleJson()
    module.functions.answer.args = []
    const refused = validateModule(module)
    expect(refused.ok ? '' : refused.errors.join('\n')).toContain('functions.answer.args: the meter counts the input held by the argument "request"')
    module.functions.answer.unmetered = true
    expect(validateModule(module).ok).toBe(true)
  })

  it('a used field the final value of a function does not have, or one that is not a whole number that cannot be below zero', () => {
    expect(errorsOf((module) => { module.groups.spend.meter.used = ['usage.cost'] })).toContain('functions.respond')
    expect(errorsOf((module) => { module.functions.respond.result.final.fields.usage.fields.inputTokens = { kind: 'string', maxLength: 5 } })).toContain('functions.respond')
    expect(errorsOf((module) => { module.functions.answer.result.fields.usage.fields.outputTokens = { kind: 'integer', min: -5, max: 100 } })).toContain('functions.answer')
    expect(errorsOf((module) => { module.functions.answer.result.fields.usage.fields.outputTokens = { kind: 'number' } })).toContain('functions.answer')
  })

  it('a bound that names no argument of a function, or a field that is not a whole number that cannot be below zero', () => {
    expect(errorsOf((module) => { module.groups.spend.meter.bound = 'options.maxOutputTokens' })).toContain('functions.respond')
    expect(errorsOf((module) => { module.groups.spend.meter.bound = 'request.prompt' })).toContain('functions.respond')
    expect(errorsOf((module) => { module.functions.answer.args[0].type.fields.maxOutputTokens.min = -1 })).toContain('functions.answer')
  })

  it('a function marked unmetered in a group that is not metered, and a metered group of which every function is', () => {
    expect(errorsOf((module) => { delete module.groups.spend.meter })).toContain('functions.models.unmetered')
    expect(errorsOf((module) => { module.functions.respond.unmetered = true; module.functions.answer.unmetered = true })).toContain('groups.spend.meter')
    expect(errorsOf((module) => { module.functions.models.unmetered = false })).toContain('functions.models.unmetered')
  })

  it('does not look for the fields in a function that spends nothing', () => {
    const module = meteredModuleJson()
    module.functions.models.result = { kind: 'string', maxLength: 5 }
    expect(validateModule(module).ok).toBe(true)
  })
})

describe('a module that changes its meter', () => {
  it('redefines the group, so a grant given under the old meter is not carried over', () => {
    const before = meteredModuleJson() as StandardModule
    const changed = meteredModuleJson()
    changed.groups.spend.meter.boundDefault = 8000
    expect(redefinedGroups(before, changed as StandardModule)).toEqual(['spend'])
    expect(redefinedGroups(before, meteredInputModuleJson() as StandardModule)).toEqual(['spend'])
    const dropped = meteredModuleJson()
    delete dropped.groups.spend.meter
    delete dropped.functions.models.unmetered
    expect(redefinedGroups(before, dropped as StandardModule)).toEqual(['spend'])
    expect(redefinedGroups(before, meteredModuleJson() as StandardModule)).toEqual([])
  })
})
