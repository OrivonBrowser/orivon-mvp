import { validateToolArguments } from '@earendil-works/pi-ai'
import { describe, expect, it } from 'vitest'
import { checkArgs } from '../../../../../standards/call-shape.js'
import type { FunctionSpec } from '../../../../../standards/module-format.js'
import { OFFICIAL_MODULES } from '../../../../../standards/official/index.js'
import { QUANTITY, type TypeSpec } from '../../../../../standards/type-spec.js'
import { MAX_TOOL_PARAMETER_CHARS } from '../../request.js'
import { argsFrom, parametersOf, schemaOf } from '../schema.js'

const functionOf = (type: TypeSpec, optional = false): FunctionSpec =>
  ({ group: 'g', args: [{ name: 'value', type, ...(optional ? { optional: true as const } : {}) }], result: { kind: 'boolean' }, deadlineMs: 1000, effect: 'none' })

/** Whether the schema lets `wire` through, the way the loop asks it, and whether the arguments made from it pass `checkArgs`. */
function verdicts (type: TypeSpec, wire: unknown): { readonly schema: boolean, readonly shape: boolean } {
  const fn = functionOf(type)
  const parameters = parametersOf(fn)
  if (parameters === null) throw new Error('no schema')
  let schema = true
  let given: unknown = { value: wire }
  try {
    // The loop coerces what the model sent to the schema's types before the tool sees it, so it is the coerced arguments that are checked.
    given = validateToolArguments({ name: 't', description: '', parameters } as never, { type: 'toolCall', id: 'c', name: 't', arguments: { value: wire } as never })
  } catch {
    schema = false
  }
  const made = argsFrom(fn, given)
  return { schema, shape: made.ok && checkArgs(fn, made.args).ok }
}

describe('the schema built from each kind of shape', () => {
  const cases: ReadonlyArray<readonly [string, TypeSpec, readonly unknown[], readonly unknown[]]> = [
    ['boolean', { kind: 'boolean' }, [true, false], ['yes', {}]],
    ['number', { kind: 'number' }, [0, -1.5, 1e9], ['x', {}]],
    ['integer with bounds', { kind: 'integer', min: 2, max: 9 }, [2, 5, 9], [1, 10, 'x']],
    ['string with a length', { kind: 'string', maxLength: 5 }, ['', 'abcde'], ['abcdef', {}]],
    ['quantity', { kind: 'string', maxLength: 66, format: 'quantity' }, ['0x0', '0x1', '0xaBc', '0x' + 'f'.repeat(64)], ['0x', '0x00', '0x01', '0X1', '1', '0xg', '0x' + 'f'.repeat(65), ' 0x1']],
    ['enum', { kind: 'enum', values: ['usd', 'eur'] }, ['usd', 'eur'], ['gbp', 'USD', '', 3]],
    ['nullable', { kind: 'nullable', of: { kind: 'integer', min: 0, max: 3 } }, [null, 0, 3], [4, 'x']],
    ['array with a bound', { kind: 'array', items: { kind: 'integer', min: 0, max: 9 }, maxItems: 2 }, [[], [1, 2]], [[1, 2, 3], [10], 'x', {}]],
    ['object with an optional field', { kind: 'object', fields: { to: { kind: 'string', maxLength: 4 }, tip: { kind: 'integer', min: 0, max: 5 } }, optional: ['tip'] }, [{ to: 'abcd' }, { to: 'a', tip: 5 }], [{}, { tip: 1 }, { to: 'abcde' }, { to: 'a', extra: 1 }, { to: 'a', tip: 6 }]]
  ]

  for (const [name, type, good, bad] of cases) {
    it(`accepts and refuses what checkArgs does, for ${name}`, () => {
      for (const wire of good) expect(verdicts(type, wire), JSON.stringify(wire)).toEqual({ schema: true, shape: true })
      for (const wire of bad) expect(verdicts(type, wire), JSON.stringify(wire)).toEqual({ schema: false, shape: false })
    })
  }

  it('lets the loop turn a near miss into the type before the tool sees it, and checks what comes out', () => {
    expect(verdicts({ kind: 'integer', min: 0, max: 9 }, '5')).toEqual({ schema: true, shape: true })
    expect(verdicts({ kind: 'integer', min: 0, max: 9 }, '50')).toEqual({ schema: false, shape: false })
  })

  it('keeps the bounds and the choices in the text the model reads', () => {
    expect(schemaOf({ kind: 'integer', min: 2, max: 9 })).toMatchObject({ type: 'integer', minimum: 2, maximum: 9 })
    expect(schemaOf({ kind: 'string', maxLength: 7 })).toMatchObject({ type: 'string', maxLength: 7 })
    expect(schemaOf({ kind: 'enum', values: ['a', 'b'] })).toMatchObject({ enum: ['a', 'b'] })
    expect(schemaOf({ kind: 'array', items: { kind: 'boolean' }, maxItems: 3 })).toMatchObject({ type: 'array', maxItems: 3, items: { type: 'boolean' } })
  })

  it('writes a quantity as the pattern checkArgs tests, from the same expression', () => {
    const schema = schemaOf({ kind: 'string', maxLength: 66, format: 'quantity' })
    expect(schema?.['pattern']).toBe(QUANTITY.source)
    expect(new RegExp(String(schema?.['pattern'])).test('0x1f')).toBe(true)
  })

  it('writes bytes as base64 text with the length that bound allows', () => {
    const schema = schemaOf({ kind: 'bytes', maxBytes: 10 })
    expect(schema).toMatchObject({ type: 'string', contentEncoding: 'base64', maxLength: 16 })
  })

  it('holds a bytes argument to its bound once it is read back', () => {
    const type: TypeSpec = { kind: 'bytes', maxBytes: 4 }
    expect(verdicts(type, 'AQID')).toEqual({ schema: true, shape: true })
    expect(verdicts(type, 'AQIDBAU=')).toEqual({ schema: true, shape: false })
    expect(verdicts(type, 'AQI')).toEqual({ schema: true, shape: false })
    expect(verdicts(type, 'a*b!')).toEqual({ schema: true, shape: false })
    const made = argsFrom(functionOf(type), { value: 'AQID' })
    expect(made.ok && made.args[0]).toEqual(new Uint8Array([1, 2, 3]))
  })

  it('reads bytes inside a list or a record back the same way', () => {
    const type: TypeSpec = { kind: 'object', fields: { parts: { kind: 'array', items: { kind: 'bytes', maxBytes: 3 }, maxItems: 2 } } }
    const made = argsFrom(functionOf(type), { value: { parts: ['AQID', 'BA=='] } })
    expect(made.ok && made.args[0]).toEqual({ parts: [new Uint8Array([1, 2, 3]), new Uint8Array([4])] })
  })
})

describe('the parameters of a function', () => {
  const fn: FunctionSpec = {
    group: 'g',
    args: [{ name: 'name', type: { kind: 'string', maxLength: 10 } }, { name: 'block', type: { kind: 'string', maxLength: 10 }, optional: true }],
    result: { kind: 'boolean' },
    deadlineMs: 1000,
    effect: 'none'
  }

  it('is an object that names each argument, requires the ones the function requires and allows no other', () => {
    expect(parametersOf(fn)).toMatchObject({ type: 'object', required: ['name'], additionalProperties: false, properties: { name: { type: 'string' }, block: { type: 'string' } } })
  })

  it('makes the arguments in the order the function declares, leaving a trailing optional one out', () => {
    expect(argsFrom(fn, { name: 'a' })).toEqual({ ok: true, args: ['a'] })
    expect(argsFrom(fn, { block: 'latest', name: 'a' })).toEqual({ ok: true, args: ['a', 'latest'] })
  })

  it('refuses an argument the function does not have, in words that name it', () => {
    const made = argsFrom(fn, { name: 'a', extra: 1 })
    expect(made.ok).toBe(false)
    expect(!made.ok && made.reason).toBe('extra: not an argument of this function')
  })

  it('refuses arguments that are not an object', () => {
    for (const given of [null, [], 'x', 3]) expect(argsFrom(fn, given).ok).toBe(false)
  })

  it('has no schema when it would be longer than the request carries', () => {
    const wide: TypeSpec = { kind: 'object', fields: Object.fromEntries(Array.from({ length: 32 }, (_, index) => [`field${String(index)}`, { kind: 'enum' as const, values: Array.from({ length: 40 }, (__, at) => `value-number-${String(at)}`) }])) }
    expect(JSON.stringify(schemaOf(wide)).length).toBeGreaterThan(MAX_TOOL_PARAMETER_CHARS)
    expect(parametersOf(functionOf(wide))).toBeNull()
  })

  it('exists for every function of every official code, with these named exceptions', () => {
    const left: string[] = []
    for (const module of OFFICIAL_MODULES) {
      for (const [name, spec] of Object.entries(module.functions)) {
        if (parametersOf(spec) === null) left.push(`${module.code}.${name}`)
      }
    }
    expect(left).toEqual([])
  })
})
