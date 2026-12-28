import { describe, expect, it } from 'vitest'
import { USE_LIMITS } from '../../contracts/index.js'
import { checkArgs, checkResult, streamChecker } from '../call-shape.js'
import type { FunctionSpec } from '../module-format.js'
import { QUANTITY, type TypeSpec } from '../type-spec.js'

const fn = (args: Array<[string, TypeSpec]>, result: TypeSpec): FunctionSpec => ({
  group: 'g',
  args: args.map(([name, type]) => ({ name, type })),
  result,
  deadlineMs: 1000,
  effect: 'none'
})

const UTXO: TypeSpec = {
  kind: 'object',
  fields: { txid: { kind: 'string', maxLength: 8 }, index: { kind: 'integer', min: 0, max: 10 }, note: { kind: 'string', maxLength: 4 } },
  optional: ['note']
}

describe('checkArgs: shape', () => {
  const spec = fn([['script', { kind: 'bytes', maxBytes: 4 }], ['n', { kind: 'integer', min: 1, max: 3 }]], { kind: 'boolean' })

  it('accepts arguments of the declared types and counts their bytes', () => {
    const result = checkArgs(spec, [new Uint8Array(4), 2])
    expect(result).toEqual({ ok: true, bytes: 12 })
  })

  it('refuses the wrong number of arguments, or a value that is not a list', () => {
    expect(checkArgs(spec, [new Uint8Array(1)]).ok).toBe(false)
    expect(checkArgs(spec, [new Uint8Array(1), 1, 1]).ok).toBe(false)
    expect(checkArgs(spec, undefined as unknown as unknown[]).ok).toBe(false)
  })

  it.each([
    ['bytes given as an array', [[1, 2], 1]],
    ['bytes over the bound', [new Uint8Array(5), 1]],
    ['an integer below the range', [new Uint8Array(1), 0]],
    ['an integer above the range', [new Uint8Array(1), 4]],
    ['a fraction as an integer', [new Uint8Array(1), 1.5]],
    ['a string as an integer', [new Uint8Array(1), '1']],
    ['NaN as an integer', [new Uint8Array(1), Number.NaN]]
  ])('refuses %s', (_label, args) => {
    expect(checkArgs(spec, args as unknown[]).ok).toBe(false)
  })

  it('checks each scalar kind', () => {
    const scalars = fn([['b', { kind: 'boolean' }], ['x', { kind: 'number' }], ['s', { kind: 'string', maxLength: 3 }], ['e', { kind: 'enum', values: ['a', 'b'] }]], { kind: 'boolean' })
    expect(checkArgs(scalars, [true, 1.5, 'abc', 'a']).ok).toBe(true)
    expect(checkArgs(scalars, [1, 1.5, 'abc', 'a']).ok).toBe(false)
    expect(checkArgs(scalars, [true, Infinity, 'abc', 'a']).ok).toBe(false)
    expect(checkArgs(scalars, [true, 1, 'abcd', 'a']).ok).toBe(false)
    expect(checkArgs(scalars, [true, 1, 'abc', 'c']).ok).toBe(false)
    expect(checkArgs(scalars, [true, 1, 'abc', 'toString']).ok).toBe(false)
  })

  it('accepts null only where the type is nullable', () => {
    const nullable = fn([['v', { kind: 'nullable', of: { kind: 'string', maxLength: 2 } }]], { kind: 'boolean' })
    expect(checkArgs(nullable, [null]).ok).toBe(true)
    expect(checkArgs(nullable, ['ab']).ok).toBe(true)
    expect(checkArgs(nullable, [undefined]).ok).toBe(false)
    expect(checkArgs(fn([['v', { kind: 'string', maxLength: 2 }]], { kind: 'boolean' }), [null]).ok).toBe(false)
  })
})

describe('checkArgs: optional trailing arguments', () => {
  const spec: FunctionSpec = {
    ...fn([['cid', { kind: 'string', maxLength: 8 }]], { kind: 'boolean' }),
    args: [
      { name: 'cid', type: { kind: 'string', maxLength: 8 } },
      { name: 'path', type: { kind: 'string', maxLength: 8 }, optional: true },
      { name: 'depth', type: { kind: 'integer', min: 0, max: 3 }, optional: true }
    ]
  }

  it('accepts the call with and without its optional arguments', () => {
    expect(checkArgs(spec, ['a']).ok).toBe(true)
    expect(checkArgs(spec, ['a', 'b']).ok).toBe(true)
    expect(checkArgs(spec, ['a', 'b', 2]).ok).toBe(true)
  })

  it('treats an undefined optional argument as absent and counts nothing for it', () => {
    expect(checkArgs(spec, ['a', undefined, undefined])).toEqual(checkArgs(spec, ['a']))
    expect(checkArgs(spec, ['a', undefined, 2]).ok).toBe(true)
  })

  it('still refuses too few, too many and an optional argument of the wrong type', () => {
    expect(checkArgs(spec, [])).toMatchObject({ ok: false, reason: 'takes 1 to 3 arguments' })
    expect(checkArgs(spec, ['a', 'b', 1, 1]).ok).toBe(false)
    expect(checkArgs(spec, ['a', 5]).ok).toBe(false)
    expect(checkArgs(spec, [undefined]).ok).toBe(false)
  })
})

describe('checkResult: arrays and objects', () => {
  const spec = fn([], { kind: 'array', maxItems: 2, items: UTXO })

  it('accepts a list of objects, optional fields present or absent', () => {
    expect(checkResult(spec, [{ txid: 'aa', index: 1 }, { txid: 'bb', index: 2, note: 'x' }]).ok).toBe(true)
    expect(checkResult(spec, []).ok).toBe(true)
  })

  it('refuses too many items, a missing field, an extra field and a wrong field type', () => {
    expect(checkResult(spec, [{ txid: 'a', index: 1 }, { txid: 'b', index: 1 }, { txid: 'c', index: 1 }]).ok).toBe(false)
    expect(checkResult(spec, [{ txid: 'a' }]).ok).toBe(false)
    expect(checkResult(spec, [{ txid: 'a', index: 1, extra: 1 }]).ok).toBe(false)
    expect(checkResult(spec, [{ txid: 'a', index: '1' }]).ok).toBe(false)
  })

  it('names the path of the first problem', () => {
    const result = checkResult(spec, [{ txid: 'a', index: 99 }])
    expect(result).toEqual({ ok: false, reason: expect.stringContaining('result[0].index') })
  })

  it('refuses an array given for an object, an object for an array, and a list with a hole', () => {
    expect(checkResult(fn([], UTXO), [])).toMatchObject({ ok: false })
    expect(checkResult(spec, { 0: { txid: 'a', index: 1 }, length: 1 })).toMatchObject({ ok: false })
    expect(checkResult(spec, [, { txid: 'a', index: 1 }])).toMatchObject({ ok: false })
  })

  it('refuses an object that is not plain data', () => {
    const withGetter = {}
    Object.defineProperty(withGetter, 'txid', { get: () => 'aa', enumerable: true })
    Object.defineProperty(withGetter, 'index', { value: 1, enumerable: true })
    expect(checkResult(fn([], UTXO), withGetter).ok).toBe(false)
    class Evil { txid = 'aa'; index = 1 }
    expect(checkResult(fn([], UTXO), new Evil()).ok).toBe(false)
    const withSymbol = { txid: 'aa', index: 1, [Symbol('x')]: 1 }
    expect(checkResult(fn([], UTXO), withSymbol).ok).toBe(false)
    const hidden = { txid: 'aa', index: 1 }
    Object.defineProperty(hidden, 'note', { value: 'x', enumerable: false })
    expect(checkResult(fn([], UTXO), hidden).ok).toBe(false)
    const undeclared = { txid: 'aa', index: 1 }
    Object.defineProperty(undeclared, 'secret', { value: 'x', enumerable: false })
    expect(checkResult(fn([], UTXO), undeclared).ok).toBe(false)
  })

  it('refuses a list that is not a plain Array', () => {
    const list: TypeSpec = { kind: 'array', maxItems: 4, items: { kind: 'integer', min: 0, max: 9 } }
    const extra: unknown[] = [1, 2]
    Object.assign(extra, { foo: 1 })
    expect(checkResult(fn([], list), extra).ok).toBe(false)
    const hiddenExtra: unknown[] = [1]
    Object.defineProperty(hiddenExtra, 'foo', { value: 1, enumerable: false })
    expect(checkResult(fn([], list), hiddenExtra).ok).toBe(false)
    class Sub extends Array {}
    expect(checkResult(fn([], list), Sub.from([1, 2])).ok).toBe(false)
    const rebased = [1, 2]
    Object.setPrototypeOf(rebased, null)
    expect(checkResult(fn([], list), rebased).ok).toBe(false)
    expect(checkResult(fn([], list), [1, 2]).ok).toBe(true)
  })

  it('accepts an object with a null prototype', () => {
    const bare = Object.assign(Object.create(null), { txid: 'aa', index: 1 })
    expect(checkResult(fn([], UTXO), bare).ok).toBe(true)
  })

  it('does not read a field through the prototype chain', () => {
    const inherits = Object.create({ txid: 'aa', index: 1 })
    expect(checkResult(fn([], UTXO), inherits).ok).toBe(false)
  })

  it('refuses a key that is not a field, __proto__ and constructor included', () => {
    for (const key of ['__proto__', 'constructor', 'toString']) {
      const value = JSON.parse(`{"txid":"aa","index":1,"${key}":1}`) as unknown
      expect(checkResult(fn([], UTXO), value).ok).toBe(false)
    }
  })
})

describe('byte limits', () => {
  it('counts strings in UTF-8 bytes, not characters', () => {
    const spec = fn([['s', { kind: 'string', maxLength: 10 }]], { kind: 'boolean' })
    expect(checkArgs(spec, ['€€'])).toEqual({ ok: true, bytes: 7 })
  })

  it('accepts a payload of exactly the limit and refuses one byte more', () => {
    const wide = fn(
      [['a', { kind: 'bytes', maxBytes: USE_LIMITS.callPayloadBytes }], ['b', { kind: 'bytes', maxBytes: 8 }]],
      { kind: 'boolean' }
    )
    expect(checkArgs(wide, [new Uint8Array(USE_LIMITS.callPayloadBytes), new Uint8Array(0)]).ok).toBe(true)
    const over = checkArgs(wide, [new Uint8Array(USE_LIMITS.callPayloadBytes), new Uint8Array(1)])
    expect(over).toMatchObject({ ok: false, reason: expect.stringContaining('bytes') })
  })

  it('adds up several arguments against the one limit', () => {
    const half = USE_LIMITS.callPayloadBytes / 2
    const two = fn([['a', { kind: 'bytes', maxBytes: half + 1 }], ['b', { kind: 'bytes', maxBytes: half + 1 }]], { kind: 'boolean' })
    expect(checkArgs(two, [new Uint8Array(half), new Uint8Array(half)]).ok).toBe(true)
    expect(checkArgs(two, [new Uint8Array(half + 1), new Uint8Array(half)]).ok).toBe(false)
  })

  it('counts the buffer behind a view, since a structured clone carries all of it, and each buffer once', () => {
    const one = fn([['x', { kind: 'bytes', maxBytes: 8 }]], { kind: 'boolean' })
    expect(checkArgs(one, [new Uint8Array(new ArrayBuffer(USE_LIMITS.callPayloadBytes + 1), 0, 1)]).ok).toBe(false)
    expect(checkArgs(one, [new Uint8Array(new ArrayBuffer(100), 4, 2)])).toEqual({ ok: true, bytes: 100 })
    const two = fn([['a', { kind: 'bytes', maxBytes: 8 }], ['b', { kind: 'bytes', maxBytes: 8 }]], { kind: 'boolean' })
    const shared = new ArrayBuffer(USE_LIMITS.callPayloadBytes)
    expect(checkArgs(two, [new Uint8Array(shared, 0, 4), new Uint8Array(shared, 4, 4)])).toEqual({ ok: true, bytes: USE_LIMITS.callPayloadBytes })
    expect(checkArgs(two, [new Uint8Array(shared, 0, 4), new Uint8Array(new ArrayBuffer(1), 0, 1)]).ok).toBe(false)
    expect(checkResult(fn([], { kind: 'bytes', maxBytes: 8 }), new Uint8Array(new ArrayBuffer(USE_LIMITS.resultBytes + 1), 0, 1)).ok).toBe(false)
  })

  it('still holds the view itself to the bound the module declared', () => {
    const one = fn([['x', { kind: 'bytes', maxBytes: 4 }]], { kind: 'boolean' })
    expect(checkArgs(one, [new Uint8Array(new ArrayBuffer(100), 0, 5)]).ok).toBe(false)
    expect(checkArgs(one, [new Uint8Array(new ArrayBuffer(100), 0, 4)]).ok).toBe(true)
  })

  it('holds a result to its own, larger limit', () => {
    const big = fn([], { kind: 'bytes', maxBytes: USE_LIMITS.resultBytes })
    expect(checkResult(big, new Uint8Array(USE_LIMITS.resultBytes)).ok).toBe(true)
    expect(checkResult(fn([], { kind: 'array', maxItems: 65_536, items: { kind: 'bytes', maxBytes: USE_LIMITS.resultBytes } }),
      [new Uint8Array(USE_LIMITS.resultBytes), new Uint8Array(1)]).ok).toBe(false)
    const args = fn([['x', { kind: 'bytes', maxBytes: USE_LIMITS.resultBytes }]], { kind: 'boolean' })
    expect(checkArgs(args, [new Uint8Array(USE_LIMITS.callPayloadBytes + 1)]).ok).toBe(false)
  })

  it('counts what carries no content: empty strings, field names and list items', () => {
    expect(checkResult(fn([], { kind: 'string', maxLength: 4 }), '')).toEqual({ ok: true, bytes: 1 })
    const empties: TypeSpec = { kind: 'array', maxItems: 5_000_000, items: { kind: 'string', maxLength: 0 } }
    const over = checkResult(fn([], empties), new Array<string>(USE_LIMITS.resultBytes / 2 + 1).fill(''))
    expect(over.ok).toBe(false)
    const tiny: TypeSpec = { kind: 'object', fields: { aVeryLongFieldName: { kind: 'boolean' } } }
    expect(checkResult(fn([], tiny), { aVeryLongFieldName: true })).toEqual({ ok: true, bytes: 8 + 18 + 1 })
  }, 30_000) // walks a list of millions of items, which outruns the default 5 s on a loaded machine

  it('stops counting once the limit is passed', () => {
    const many = fn([], { kind: 'array', maxItems: 65_536, items: { kind: 'bytes', maxBytes: 1_000_000 } })
    const items = Array.from({ length: 10 }, () => new Uint8Array(1_000_000))
    expect(checkResult(many, items).ok).toBe(false)
  })
})

describe('the quantity format of a string', () => {
  const quantity: TypeSpec = { kind: 'string', maxLength: 66, format: 'quantity' }
  const asArgument = fn([['amount', quantity]], { kind: 'boolean' })
  const asResult = fn([], quantity)
  const digits = (count: number): string => `0x${'f'.repeat(count)}`

  it.each([
    ['zero', '0x0'],
    ['one', '0x1'],
    ['a value with no leading zero', '0xde0b6b3a7640000'],
    ['upper case digits', '0xDE0B6B3A7640000'],
    ['mixed case digits', '0xdE0b6B3a7640000'],
    ['a digit above nine first', '0xa'],
    ['64 digits, the largest 256-bit value', digits(64)],
    ['64 digits led by 1', `0x1${'0'.repeat(63)}`]
  ])('accepts %s', (_label, value) => {
    expect(checkResult(asResult, value).ok, value).toBe(true)
    expect(checkArgs(asArgument, [value]).ok, value).toBe(true)
  })

  it.each([
    ['the prefix alone', '0x'],
    ['a double zero', '0x00'],
    ['a leading zero before one', '0x01'],
    ['a leading zero before a longer value', '0x0de0b6b3a7640000'],
    ['65 digits', digits(65)],
    ['a decimal string', '1000000000000000000'],
    ['a decimal string of one digit', '5'],
    ['a decimal string that starts like a prefix', '0'],
    ['an empty string', ''],
    ['an upper case prefix', '0X1'],
    ['a prefix and a space', '0x 1'],
    ['a trailing space', '0x1 '],
    ['a trailing line feed', '0x1\n'],
    ['a leading space', ' 0x1'],
    ['a digit past f', '0xg'],
    ['a minus sign', '-0x1'],
    ['a plus sign', '+0x1'],
    ['a fraction', '0x1.5'],
    ['an exponent', '1e18'],
    ['a full-width digit', '0x\uff11']
  ])('refuses %s', (_label, value) => {
    expect(checkResult(asResult, value).ok, JSON.stringify(value)).toBe(false)
    expect(checkArgs(asArgument, [value]).ok, JSON.stringify(value)).toBe(false)
  })

  it.each([
    ['a number', 1000],
    ['a number for zero', 0],
    ['a bigint', 10n],
    ['null', null],
    ['an array', ['0x1']],
    ['bytes', new Uint8Array([1])],
    ['a boolean', true]
  ])('refuses %s', (_label, value) => {
    expect(checkResult(asResult, value).ok).toBe(false)
    expect(checkArgs(asArgument, [value]).ok).toBe(false)
  })

  it('still holds the string to its own length', () => {
    const short = fn([], { kind: 'string', maxLength: 6, format: 'quantity' })
    expect(checkResult(short, '0xffff').ok).toBe(true)
    expect(checkResult(short, '0xfffff').ok).toBe(false)
  })

  it('names the path and the form, never the value', () => {
    const result = checkResult(fn([], { kind: 'object', fields: { balance: quantity }, optional: [] }), { balance: '123456789' })
    expect(result).toEqual({ ok: false, reason: 'result.balance: not a hexadecimal quantity' })
    expect(JSON.stringify(checkArgs(asArgument, ['123456789']))).not.toContain('123456789')
  })

  it('checks a quantity inside nullable, arrays and objects as it does a bare one', () => {
    const fees = fn([], { kind: 'object', fields: { base: { kind: 'array', items: quantity, maxItems: 3 }, tip: { kind: 'nullable', of: quantity } }, optional: [] })
    expect(checkResult(fees, { base: ['0x1', '0x0'], tip: null }).ok).toBe(true)
    expect(checkResult(fees, { base: ['0x1', '1'], tip: null }).ok).toBe(false)
    expect(checkResult(fees, { base: [], tip: '0x00' }).ok).toBe(false)
  })

  it('leaves a string with no format as free as before', () => {
    expect(checkResult(fn([], { kind: 'string', maxLength: 8 }), '1000').ok).toBe(true)
  })

  it('is the one pattern the checker and the exported constant share', () => {
    expect(QUANTITY.test('0x0')).toBe(true)
    expect(QUANTITY.test('0x00')).toBe(false)
  })

  it('is a stream item and a final value too', () => {
    const streaming: FunctionSpec = { ...fn([], { kind: 'boolean' }), result: { kind: 'stream', item: quantity, final: quantity } }
    const checker = streamChecker(streaming)
    expect(checker?.item('0x1').ok).toBe(true)
    expect(checker?.item('1').ok).toBe(false)
    expect(checker?.final('0x00').ok).toBe(false)
  })
})
