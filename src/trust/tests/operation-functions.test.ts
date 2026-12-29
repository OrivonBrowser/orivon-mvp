import { describe, expect, it } from 'vitest'
import { FUNCTION_SKIPS, MAX_FUNCTIONS, MAX_NAME_CALLS, NAME_CALL_SKIPS, readFunctions, readNameCalls } from '../operation-functions.js'
import type { FunctionSkip } from '../operation-functions.js'

const REGISTER = {
  selector: '0x787c7cf2',
  signature: 'register(string,address,address,bytes32)',
  params: ['label', 'owner', 'resolver', 'secret'],
  does: 'Buy {label}.v1.orivonid.eth for good for {owner}, paying its fixed DAI price',
  note: 'Takes 800 DAI for 3 letters, 200 for 4, 10 for more, from the allowance you gave.',
  movesValue: true,
  grantsPower: false
}
const COMMIT = { selector: '0xf14fcbc8', signature: 'commit(bytes32)', params: ['commitment'], does: 'Reserve a name for a minute', movesValue: false, grantsPower: false }

/** What the decoder takes in (its structural input type); a parsed function must stay assignable to it. */
interface DecoderInput {
  readonly selector: string
  readonly signature: string
  readonly params: readonly string[]
  readonly does: string
  readonly note?: string
  readonly movesValue: boolean
  readonly grantsPower: boolean
}

const only = (value: unknown): FunctionSkip[] => [...readFunctions([value]).skipped]
const skippedFor = (patch: Record<string, unknown>, base: Record<string, unknown> = REGISTER): FunctionSkip[] => only({ ...base, ...patch })
const without = (key: string, base: Record<string, unknown> = REGISTER): Record<string, unknown> => Object.fromEntries(Object.entries(base).filter(([name]) => name !== key))
/** `COMMIT` with another signature, and one parameter name for each of `types`. */
const sig = (signature: string, params: string[]): Record<string, unknown> => ({ ...COMMIT, signature, params })

describe('readFunctions: a well-formed list', () => {
  it('reads a function as it is listed, with its note only when it has one', () => {
    const read = readFunctions([REGISTER, COMMIT])
    expect(read.skipped).toEqual([])
    expect(read.functions).toEqual([REGISTER, COMMIT])
    expect(read.functions[1]).not.toHaveProperty('note')
    expect(read.functions[0]).not.toHaveProperty('unknownKey')
  })

  it('stays assignable to the decoder input, so a reader can hand a parsed function to it', () => {
    const input: readonly DecoderInput[] = readFunctions([REGISTER, COMMIT]).functions
    expect(input).toHaveLength(2)
  })

  it('reads an absent field and an empty list as no functions and no skip', () => {
    expect(readFunctions(undefined)).toEqual({ functions: [], skipped: [] })
    expect(readFunctions([])).toEqual({ functions: [], skipped: [] })
  })

  it('writes the sentence and note in Unicode form C, counting code points', () => {
    const read = readFunctions([{ ...COMMIT, does: 'Reserve cafe\u0301', note: 'cafe\u0301' }])
    expect(read.functions[0]).toMatchObject({ does: 'Reserve caf\u00e9', note: 'caf\u00e9' })
  })

  it('keeps a function that has no parameters, and one whose tuple is a single parameter', () => {
    expect(readFunctions([sig('pause()', [])]).skipped).toEqual([])
    expect(readFunctions([sig('f((uint8,(address,bool)[]),bytes)', ['pair', 'data'])]).skipped).toEqual([])
  })
})

describe('readFunctions: the list', () => {
  it.each([
    ['an object', {}],
    ['a string', 'register'],
    ['null', null],
    ['a number', 3]
  ])('ignores %s that is not a list, and says so', (_what, value) => {
    expect(readFunctions(value)).toEqual({ functions: [], skipped: ['list-form'] })
  })

  it('takes 64 functions and ignores a list of 65, whole', () => {
    const many = (count: number): unknown[] => Array.from({ length: count }, (_, index) => ({ ...COMMIT, selector: `0x${index.toString(16).padStart(8, '0')}` }))
    expect(MAX_FUNCTIONS).toBe(64)
    expect(readFunctions(many(64)).functions).toHaveLength(64)
    expect(readFunctions(many(65))).toEqual({ functions: [], skipped: ['list-too-long'] })
  })

  it('skips a function that breaks a rule and keeps the others, in order, naming each reason', () => {
    const read = readFunctions([COMMIT, { ...REGISTER, selector: '0xZZ' }, 'nonsense', REGISTER])
    expect(read.functions.map((fn) => fn.selector)).toEqual(['0xf14fcbc8', '0x787c7cf2'])
    expect(read.skipped).toEqual(['selector-form', 'not-an-object'])
  })

  it('uses fixed words for every skip', () => {
    expect(FUNCTION_SKIPS).toContain('selector-form')
    expect(FUNCTION_SKIPS).toEqual(expect.arrayContaining(['calls-form', 'calls-unknown', 'calls-type', 'show-form']))
    expect(new Set(FUNCTION_SKIPS).size).toBe(FUNCTION_SKIPS.length)
    expect(FUNCTION_SKIPS.every((word) => /^[a-z]+(-[a-z]+)*$/.test(word))).toBe(true)
  })
})

describe('readFunctions: one function', () => {
  it.each([
    ['null', null],
    ['a number', 7],
    ['a string', 'register'],
    ['a list', [REGISTER]]
  ])('skips %s in place of a function', (_what, value) => {
    expect(only(value)).toEqual(['not-an-object'])
  })

  it.each([
    ['absent', undefined],
    ['capitals', '0x787C7CF2'],
    ['no 0x', '787c7cf2'],
    ['seven digits', '0x787c7cf'],
    ['nine digits', '0x787c7cf20'],
    ['not hex', '0x787c7cfg'],
    ['a number', 0x787c7cf2],
    ['padded', ' 0x787c7cf2'],
    ['a trailing newline', '0x787c7cf2\n']
  ])('skips a selector that is %s', (_what, selector) => {
    expect(only({ ...without('selector'), ...(selector === undefined ? {} : { selector }) })).toEqual(['selector-form'])
  })

  describe('the signature', () => {
    it.each([
      ['an absent signature', undefined, 'signature-form'],
      ['a number', 5, 'signature-form'],
      ['an empty one', '', 'signature-name'],
      ['a name that starts with a digit', '1ab(uint8)', 'signature-name'],
      ['a name with a space', 'reg ister(uint8)', 'signature-name'],
      ['a space before the parenthesis', 'register (uint8)', 'signature-name'],
      ['a name of 65 characters', `${'a'.repeat(65)}(uint8)`, 'signature-name'],
      ['no parenthesis', 'register', 'signature-form'],
      ['an unclosed parenthesis', 'register(uint8', 'signature-form'],
      ['a second closing parenthesis', 'register(uint8))', 'signature-form'],
      ['text after the closing parenthesis', 'register(uint8)x', 'signature-form'],
      ['a trailing comma', 'register(uint8,)', 'signature-form'],
      ['a leading comma', 'register(,uint8)', 'signature-form'],
      ['an empty tuple', 'register(())', 'signature-form'],
      ['a space after a comma', 'register(uint8, uint8)', 'signature-form'],
      ['a parameter name', 'register(uint8 amount)', 'signature-form'],
      ['a data location', 'register(string memory)', 'signature-form'],
      ['an unclosed array', 'register(uint8[)', 'signature-form'],
      ['an array with a space', 'register(uint8[ 2])', 'signature-form'],
      ['the alias uint', 'register(uint)', 'unknown-type'],
      ['the alias int', 'register(int)', 'unknown-type'],
      ['the alias byte', 'register(byte)', 'unknown-type'],
      ['uint7', 'register(uint7)', 'unknown-type'],
      ['uint264', 'register(uint264)', 'unknown-type'],
      ['uint0', 'register(uint0)', 'unknown-type'],
      ['uint08', 'register(uint08)', 'unknown-type'],
      ['bytes0', 'register(bytes0)', 'unknown-type'],
      ['bytes33', 'register(bytes33)', 'unknown-type'],
      ['a capital in a type', 'register(Address)', 'unknown-type'],
      ['a type of another language', 'register(u8)', 'unknown-type'],
      ['a fixed-point type', 'register(fixed128x18)', 'unknown-type'],
      ['a function type', 'register(function)', 'unknown-type'],
      ['an array of length 0', 'register(uint8[0])', 'array-length'],
      ['an array of length 65', 'register(uint8[65])', 'array-length'],
      ['an array length with a leading zero', 'register(uint8[01])', 'array-length'],
      ['an array length in hex', 'register(uint8[0x2])', 'signature-form'],
      ['five levels of arrays', 'register(uint8[][][][][])', 'too-nested'],
      ['five levels of tuples', 'register((((((uint8))))))', 'too-nested'],
      ['a tuple of arrays in arrays past four levels', 'register((uint8[2][][])[])', 'too-nested'],
      ['seventeen types', `register(${'uint8,'.repeat(16)}uint8)`, 'too-many-types']
    ])('skips %s', (_what, signature, reason) => {
      expect(skippedFor({ ...(signature === undefined ? { signature: undefined } : { signature }), params: [] })).toEqual([reason])
    })

    it('takes 256 characters and no more, whatever else is wrong with a longer one', () => {
      const TYPES = Array.from({ length: 16 }, () => 'uint8[2][2][2]').join(',')
      const names = Array.from({ length: 16 }, (_, index) => `p${String(index)}`)
      const ofLength = (length: number): string => `${'a'.repeat(length - TYPES.length - 2)}(${TYPES})`
      expect(ofLength(256)).toHaveLength(256)
      expect(readFunctions([sig(ofLength(256), names)]).skipped).toEqual([])
      expect(readFunctions([sig(ofLength(257), names)]).skipped).toEqual(['signature-too-long'])
      expect(readFunctions([sig(`${'1'.repeat(300)}(uint8)`, ['x'])]).skipped).toEqual(['signature-too-long'])
    })

    it('takes the types the format lists, at the limits', () => {
      const types = ['address', 'bool', 'string', 'bytes', 'uint8', 'uint256', 'int8', 'int256', 'bytes1', 'bytes32', 'uint256[]', 'uint8[64]', 'uint8[1]', '(uint8,bool)', '(uint8,bool)[2][]', 'uint8[][][][]', '((((uint8))))', '(uint8[2][])[]']
      for (const type of types) expect(readFunctions([sig(`f(${type})`, ['x'])]).skipped).toEqual([])
    })

    it('takes a name of 64 characters with $ and _, and 16 types', () => {
      expect(readFunctions([sig(`$_${'a'.repeat(62)}(uint8)`, ['x'])]).skipped).toEqual([])
      expect(readFunctions([sig(`f(${Array.from({ length: 16 }, () => 'uint8').join(',')})`, Array.from({ length: 16 }, (_, index) => `p${String(index)}`))]).skipped).toEqual([])
    })
  })

  describe('the parameter names', () => {
    it.each([
      ['an absent list', undefined, 'params-count'],
      ['not a list', 'commitment', 'params-count'],
      ['no name for the type', [], 'params-count'],
      ['two names for one type', ['a', 'b'], 'params-count'],
      ['a name that is not text', [3], 'param-name'],
      ['an empty name', [''], 'param-name'],
      ['a name that starts with a digit', ['1x'], 'param-name'],
      ['a name with a dash', ['a-b'], 'param-name'],
      ['a name with a dollar sign', ['a$'], 'param-name'],
      ['a name of 33 characters', ['a'.repeat(33)], 'param-name']
    ])('skips %s', (_what, params, reason) => {
      expect(only({ ...without('params', COMMIT), ...(params === undefined ? {} : { params }) })).toEqual([reason])
    })

    it('skips the same name twice, and takes a name of 32 characters and an underscore', () => {
      expect(skippedFor({ params: ['a', 'a', 'b', 'c'] })).toEqual(['param-duplicate'])
      expect(readFunctions([sig('f(uint8,uint8)', ['_', 'a'.repeat(32)])]).skipped).toEqual([])
    })

    it('counts a tuple, with its components, as one parameter', () => {
      expect(readFunctions([sig('f((uint8,bool))', ['pair', 'extra'])]).skipped).toEqual(['params-count'])
    })
  })

  describe('the sentence', () => {
    it.each([
      ['absent', undefined, 'does-length'],
      ['not text', 7, 'does-length'],
      ['empty', '', 'does-length'],
      ['101 characters', 'a'.repeat(101), 'does-length'],
      ['101 code points', '\u{1F600}'.repeat(101), 'does-length'],
      ['a line break', 'one\ntwo', 'does-text'],
      ['a carriage return', 'one\rtwo', 'does-text'],
      ['a line separator', 'one\u2028two', 'does-text'],
      ['a bidirectional control', 'one\u202etwo', 'does-text'],
      ['a zero-width character', 'one\u200btwo', 'does-text'],
      ['a tab', 'one\ttwo', 'does-text'],
      ['a line break in a sentence that is too long', `\n${'a'.repeat(120)}`, 'does-text']
    ])('skips a sentence that is %s', (_what, does, reason) => {
      expect(only({ ...without('does', COMMIT), ...(does === undefined ? {} : { does }) })).toEqual([reason])
    })

    it('takes 100 characters and 100 code points', () => {
      expect(readFunctions([{ ...COMMIT, does: 'a'.repeat(100) }]).skipped).toEqual([])
      expect(readFunctions([{ ...COMMIT, does: '\u{1F600}'.repeat(100) }]).skipped).toEqual([])
    })

    it.each([
      ['an unclosed placeholder', 'Buy {label', 'placeholder-form'],
      ['a closing brace alone', 'Buy label}', 'placeholder-form'],
      ['an opening brace alone', 'Buy { label', 'placeholder-form'],
      ['a doubled brace', 'Buy {{label}}', 'placeholder-form'],
      ['an empty placeholder', 'Buy {}', 'placeholder-form'],
      ['a placeholder with a space', 'Buy { label }', 'placeholder-form'],
      ['a placeholder that is not a name', 'Buy {1}', 'placeholder-form'],
      ['a placeholder with a format', 'Buy {label:s}', 'placeholder-form'],
      ['a name no parameter has', 'Buy {nope}', 'placeholder-unknown'],
      ['a name in another case', 'Buy {Label}', 'placeholder-unknown'],
      ['a parameter of type bytes', 'Use {data}', 'placeholder-type'],
      ['a parameter that is an array', 'Use {list}', 'placeholder-type'],
      ['a parameter that is a tuple', 'Use {pair}', 'placeholder-type'],
      ['five placeholders', '{a} {a} {a} {a} {a}', 'placeholder-count']
    ])('skips a sentence with %s', (_what, does, reason) => {
      const base = { ...COMMIT, signature: 'f(string,address,bytes,uint8[],(uint8,bool))', params: ['label', 'a', 'data', 'list', 'pair'], does }
      expect(only(base)).toEqual([reason])
    })

    it('takes a placeholder for each type a sentence may name, four at most', () => {
      const params = ['one', 'two', 'three', 'four', 'five', 'six']
      const base = { ...COMMIT, signature: 'f(address,bool,uint256,int8,bytes4,string)', params }
      expect(readFunctions([{ ...base, does: '{one} {two} {three} {four}' }]).skipped).toEqual([])
      expect(readFunctions([{ ...base, does: '{five} {six}' }]).skipped).toEqual([])
      expect(readFunctions([{ ...base, does: '{one} {two} {three} {four} {five}' }]).skipped).toEqual(['placeholder-count'])
    })
  })

  describe('the note', () => {
    it.each([
      ['empty', '', 'note-length'],
      ['301 characters', 'a'.repeat(301), 'note-length'],
      ['not text', 5, 'note-length'],
      ['null', null, 'note-length'],
      ['a line break', 'one\ntwo', 'note-text'],
      ['a bidirectional control', 'one\u202etwo', 'note-text']
    ])('skips a note that is %s', (_what, note, reason) => {
      expect(skippedFor({ note }, COMMIT)).toEqual([reason])
    })

    it('takes 300 characters', () => {
      expect(readFunctions([{ ...COMMIT, note: 'a'.repeat(300) }]).skipped).toEqual([])
    })
  })

  describe('the flags', () => {
    it.each([['movesValue'], ['grantsPower']])('skips a function whose %s is absent or not a boolean', (key) => {
      expect(only(without(key, COMMIT))).toEqual(['flag-form'])
      for (const value of ['yes', 1, 0, null, [], 'true']) expect(skippedFor({ [key]: value }, COMMIT)).toEqual(['flag-form'])
    })
  })
})

describe('readFunctions: one selector in two functions', () => {
  const copy = { ...COMMIT, signature: 'other(bytes32)', does: 'Another sentence' }

  it('skips both, and keeps the rest', () => {
    const read = readFunctions([COMMIT, REGISTER, copy])
    expect(read.functions.map((fn) => fn.signature)).toEqual([REGISTER.signature])
    expect(read.skipped).toEqual(['selector-repeated', 'selector-repeated'])
  })

  it('skips the one that follows a rule when its twin breaks one, so a twin this reader cannot read never leaves the other standing alone', () => {
    const broken = { ...COMMIT, signature: 'other(uint)' }
    expect(readFunctions([COMMIT, broken])).toEqual({ functions: [], skipped: ['selector-repeated', 'unknown-type'] })
  })

  it('skips three of a kind, and does not mistake two selectors for one', () => {
    expect(readFunctions([COMMIT, copy, { ...COMMIT, signature: 'third(bytes32)' }]).functions).toEqual([])
    expect(readFunctions([COMMIT, { ...COMMIT, selector: '0xf14fcbc9' }]).functions).toHaveLength(2)
  })
})

describe('readFunctions: nested calls, `calls`', () => {
  const MULTICALL = { selector: '0xac9650d8', signature: 'multicall(bytes[])', params: ['data'], does: 'Run several calls in one', movesValue: false, grantsPower: false, calls: 'data' }
  const callsFor = (calls: unknown, patch: Record<string, unknown> = {}): FunctionSkip[] => only({ ...MULTICALL, ...patch, calls })

  it('reads the name of the one `bytes[]` parameter, and does not mark the function: `calls` is a key this client knows', () => {
    const read = readFunctions([MULTICALL])
    expect(read.skipped).toEqual([])
    expect(read.functions).toEqual([MULTICALL])
    expect(read.functions[0]).not.toHaveProperty('unknownKey')
  })

  it('leaves `calls` out of a function that names none', () => {
    expect(readFunctions([without('calls', MULTICALL)]).functions[0]).not.toHaveProperty('calls')
  })

  it('finds the parameter among others, whichever place it is in', () => {
    const wide = { ...MULTICALL, signature: 'multicall(uint256,bytes[],address)', params: ['deadline', 'data', 'who'], calls: 'data' }
    expect(readFunctions([wide]).functions[0]).toMatchObject({ calls: 'data' })
    expect(readFunctions([{ ...wide, calls: 'deadline' }]).skipped).toEqual(['calls-type'])
  })

  it.each([
    ['a number', 5],
    ['a list of names', ['data']],
    ['an object', { data: true }],
    ['null', null],
    ['undefined', undefined],
    ['true', true],
    ['an empty name', ''],
    ['a name that starts with a digit', '1data'],
    ['a name with a space', 'da ta'],
    ['a name of 33 characters', 'a'.repeat(33)],
    ['a name with a dollar sign', '$data']
  ])('skips a `calls` that is %s, as a form', (_what, calls) => {
    expect(callsFor(calls)).toEqual(['calls-form'])
  })

  it.each([
    ['a name no parameter has', 'nope'],
    ['a name in another case', 'Data']
  ])('skips a `calls` that is %s', (_what, calls) => {
    expect(callsFor(calls)).toEqual(['calls-unknown'])
  })

  it.each([
    ['bytes', 'multicall(bytes)'],
    ['bytes[2]', 'multicall(bytes[2])'],
    ['bytes[][]', 'multicall(bytes[][])'],
    ['bytes32[]', 'multicall(bytes32[])'],
    ['string[]', 'multicall(string[])'],
    ['uint8[]', 'multicall(uint8[])'],
    ['(bytes)[]', 'multicall((bytes)[])'],
    ['(bytes[])', 'multicall((bytes[]))'],
    ['address', 'multicall(address)']
  ])('skips a `calls` that names a parameter of type %s', (_what, signature) => {
    expect(callsFor('data', { signature })).toEqual(['calls-type'])
  })

  it('skips the function and keeps the others, whatever else it holds', () => {
    const read = readFunctions([COMMIT, { ...MULTICALL, calls: 'nope', danger: true }, REGISTER])
    expect(read.functions.map((fn) => fn.selector)).toEqual([COMMIT.selector, REGISTER.selector])
    expect(read.skipped).toEqual(['calls-unknown'])
  })

  it('still marks a key it does not know beside `calls`', () => {
    expect(readFunctions([{ ...MULTICALL, danger: true }]).functions[0]).toMatchObject({ calls: 'data', unknownKey: true })
  })
})

describe('readFunctions: a display hint, `show`', () => {
  const SET_NAME = {
    selector: '0x1a2b3c4d', signature: 'setName(bytes,address,bytes32)', params: ['name', 'owner', 'node'], does: 'Give {name} to {owner}',
    movesValue: false, grantsPower: true, show: { name: 'dns-name' }
  }
  const showFor = (show: unknown, patch: Record<string, unknown> = {}): FunctionSkip[] => only({ ...SET_NAME, ...patch, show })

  it('reads a hint on a `bytes` parameter, lets a sentence name it, and does not mark the key as unknown', () => {
    const read = readFunctions([SET_NAME])
    expect(read.skipped).toEqual([])
    expect(read.functions).toEqual([SET_NAME])
    expect(read.functions[0]).not.toHaveProperty('unknownKey')
  })

  it('leaves `show` out of a function that holds none', () => {
    const read = readFunctions([{ ...without('show', SET_NAME), does: 'Give the name away' }])
    expect(read.skipped).toEqual([])
    expect(read.functions[0]).not.toHaveProperty('show')
  })

  it('takes a hint on each `bytes` parameter, and an empty hint', () => {
    const two = { ...SET_NAME, signature: 'setName(bytes,bytes)', params: ['name', 'parent'], does: '{name} under {parent}', show: { name: 'dns-name', parent: 'dns-name' } }
    expect(readFunctions([two]).functions[0]).toMatchObject({ show: { name: 'dns-name', parent: 'dns-name' } })
    expect(readFunctions([{ ...SET_NAME, does: 'x', show: {} }]).functions[0]).toMatchObject({ show: {} })
  })

  it.each([
    ['a string', 'dns-name'],
    ['a list', ['name']],
    ['null', null],
    ['a number', 1],
    ['true', true],
    ['undefined', undefined],
    ['a hint that is not a form this reader knows', { name: 'url' }],
    ['a hint in capitals', { name: 'DNS-NAME' }],
    ['a hint that is not text', { name: true }],
    ['a hint that is null', { name: null }],
    ['a hint that is an object', { name: { form: 'dns-name' } }],
    ['a hint that is a list', { name: ['dns-name'] }],
    ['a name no parameter has', { nope: 'dns-name' }],
    ['a name in another case', { Name: 'dns-name' }],
    ['a hint on a bytes32 parameter', { node: 'dns-name' }],
    ['a hint on an address parameter', { owner: 'dns-name' }],
    ['a hint beside one that is wrong', { name: 'dns-name', owner: 'dns-name' }],
    ['a hint beside a form it does not know', { name: 'dns-name', node: 'url' }]
  ])('skips a `show` that is %s, as a form', (_what, show) => {
    expect(showFor(show)).toEqual(['show-form'])
  })

  it.each([
    ['string', 'setName(string,address,bytes32)'],
    ['bytes[]', 'setName(bytes[],address,bytes32)'],
    ['bytes[2]', 'setName(bytes[2],address,bytes32)'],
    ['(bytes)', 'setName((bytes),address,bytes32)'],
    ['bytes4', 'setName(bytes4,address,bytes32)']
  ])('skips a hint on a parameter of type %s, as a form', (_what, signature) => {
    expect(showFor({ name: 'dns-name' }, { signature, does: 'x' })).toEqual(['show-form'])
  })

  it('does not let a hint stand in for the name of a parameter the object inherits', () => {
    const inherited: unknown = JSON.parse('{"__proto__":"dns-name"}')
    expect(showFor(inherited)).toEqual(['show-form'])
    expect(showFor({ constructor: 'dns-name' })).toEqual(['show-form'])
  })

  it('reads a hint on a parameter named like an object member', () => {
    const entry = { ...SET_NAME, params: ['__proto__', 'owner', 'node'], does: 'Give {__proto__} to {owner}', show: JSON.parse('{"__proto__":"dns-name"}') as unknown }
    const [read] = readFunctions([entry]).functions
    expect(read?.show).toBeDefined()
    expect(Object.keys(read?.show ?? {})).toEqual(['__proto__'])
    expect(Object.getPrototypeOf(read?.show)).toBe(Object.prototype)
  })

  it('shares nothing with the list it read', () => {
    const hints: Record<string, unknown> = { name: 'dns-name' }
    const read = readFunctions([{ ...SET_NAME, show: hints }])
    hints['owner'] = 'dns-name'
    expect(read.functions[0]?.show).toEqual({ name: 'dns-name' })
  })

  it('still marks a key it does not know beside `show`', () => {
    expect(readFunctions([{ ...SET_NAME, danger: true }]).functions[0]).toMatchObject({ show: { name: 'dns-name' }, unknownKey: true })
  })

  describe('a sentence that names a `bytes` parameter', () => {
    const base = { ...COMMIT, signature: 'f(bytes,bytes,bytes32,bytes[])', params: ['name', 'raw', 'node', 'list'] }
    const said = (does: string, show: unknown): FunctionSkip[] => only({ ...base, does, ...(show === undefined ? {} : { show }) })

    it('may name the one the hint covers', () => {
      expect(said('Use {name}', { name: 'dns-name' })).toEqual([])
      expect(said('Use {name} twice: {name}', { name: 'dns-name' })).toEqual([])
    })

    it('may not name a `bytes` parameter the hint leaves out, or any when there is no hint', () => {
      expect(said('Use {raw}', { name: 'dns-name' })).toEqual(['placeholder-type'])
      expect(said('Use {name}', undefined)).toEqual(['placeholder-type'])
      expect(said('Use {name}', {})).toEqual(['placeholder-type'])
    })

    it('lets a hint change nothing for a parameter of another type', () => {
      expect(said('Use {node}', { name: 'dns-name' })).toEqual([])
      expect(said('Use {list}', { name: 'dns-name' })).toEqual(['placeholder-type'])
    })

    it('counts the name toward the four a sentence may hold', () => {
      expect(said('{name} {name} {name} {name}', { name: 'dns-name' })).toEqual([])
      expect(said('{name} {name} {name} {name} {name}', { name: 'dns-name' })).toEqual(['placeholder-count'])
    })

    it('skips the function on a wrong hint before it looks at the sentence', () => {
      expect(said('Use {name}', { name: 'url' })).toEqual(['show-form'])
    })
  })

  it('may not let a sentence name the `bytes[]` parameter `calls` names', () => {
    const entry = { selector: '0xac9650d8', signature: 'multicall(bytes[])', params: ['data'], does: 'Run {data}', movesValue: false, grantsPower: false, calls: 'data' }
    expect(only(entry)).toEqual(['placeholder-type'])
  })
})

describe('readFunctions: a key this reader does not know', () => {
  it('keeps the function and marks it, so a danger flag added later cannot be ignored into a lower risk', () => {
    const read = readFunctions([{ ...COMMIT, mightSpendAll: true }, REGISTER])
    expect(read.skipped).toEqual([])
    expect(read.functions[0]).toMatchObject({ selector: COMMIT.selector, unknownKey: true })
    expect(read.functions[0]).not.toHaveProperty('mightSpendAll')
    expect(read.functions[1]).not.toHaveProperty('unknownKey')
  })

  it('marks a key whatever its value, and a key named like an object member', () => {
    for (const extra of [{ x: null }, { x: undefined }, { x: false }, { x: [] }]) expect(readFunctions([{ ...COMMIT, ...extra }]).functions[0]).toHaveProperty('unknownKey', true)
    const parsed: unknown = JSON.parse(JSON.stringify(COMMIT).replace('{', '{"__proto__":1,'))
    expect(readFunctions([parsed]).functions[0]).toHaveProperty('unknownKey', true)
  })

  it('skips a function with an unknown key when it also breaks a rule', () => {
    expect(readFunctions([{ ...COMMIT, selector: 'nope', extra: 1 }])).toEqual({ functions: [], skipped: ['selector-form'] })
  })
})

describe('the result is a copy', () => {
  it('shares nothing with the list it read, so a later change to the file does not reach a kept function', () => {
    const list: Record<string, unknown>[] = [{ ...REGISTER, params: [...REGISTER.params] }]
    const read = readFunctions(list)
    ;(list[0]?.['params'] as string[]).push('changed')
    expect(read.functions[0]?.params).toEqual(REGISTER.params)
  })
})

describe('readNameCalls', () => {
  const CALL = `sha256:${'0a'.repeat(32)}`
  const OTHER = `sha256:${'f0'.repeat(32)}`

  it('reads the hashes it is given, each once, in the order they are listed', () => {
    expect(readNameCalls([OTHER, CALL, OTHER])).toEqual({ hashes: [OTHER, CALL], skipped: [] })
  })

  it('reads an absent field and an empty list as no hashes and no skip', () => {
    expect(readNameCalls(undefined)).toEqual({ hashes: [], skipped: [] })
    expect(readNameCalls([])).toEqual({ hashes: [], skipped: [] })
  })

  it.each([null, 'sha256', CALL, 7, true, { 0: CALL, length: 1 }, { hashes: [CALL] }])('ignores a field that is not a list: %j', (value) => {
    expect(readNameCalls(value)).toEqual({ hashes: [], skipped: ['list-form'] })
  })

  it('reads 16 and ignores a list of 17 whole, even when every entry is well-formed', () => {
    const many = (count: number): string[] => Array.from({ length: count }, (_, index) => `sha256:${index.toString(16).padStart(2, '0').repeat(32)}`)
    expect(MAX_NAME_CALLS).toBe(16)
    expect(readNameCalls(many(16)).hashes).toHaveLength(16)
    expect(readNameCalls(many(17))).toEqual({ hashes: [], skipped: ['list-too-long'] })
  })

  it.each([
    ['upper-case digits', `sha256:${'0A'.repeat(32)}`],
    ['upper-case prefix', CALL.replace('sha256', 'SHA256')],
    ['63 digits', CALL.slice(0, -1)],
    ['65 digits', `${CALL}0`],
    ['no prefix', CALL.slice('sha256:'.length)],
    ['another prefix', CALL.replace('sha256', 'sha3')],
    ['a 0x prefix', `0x${'0a'.repeat(32)}`],
    ['a trailing line break', `${CALL}\n`],
    ['a leading space', ` ${CALL}`],
    ['a non-hex digit', `sha256:${'0g'.repeat(32)}`],
    ['a number', 7],
    ['null', null],
    ['an object', { hash: CALL }],
    ['a nested list', [CALL]]
  ])('skips an entry that is %s, and keeps the entries around it', (_what, entry) => {
    expect(readNameCalls([CALL, entry, OTHER])).toEqual({ hashes: [CALL, OTHER], skipped: ['entry-form'] })
  })

  it('says one word for each entry it skipped, and keeps the order it listed them in', () => {
    expect(readNameCalls(['x', CALL, 'y', 3])).toEqual({ hashes: [CALL], skipped: ['entry-form', 'entry-form', 'entry-form'] })
  })

  it('has no word outside the list the log takes', () => {
    expect([...NAME_CALL_SKIPS]).toEqual(['list-form', 'list-too-long', 'entry-form'])
  })

  it('shares nothing with the list it read', () => {
    const list = [CALL]
    const read = readNameCalls(list)
    list.push(OTHER)
    expect(read.hashes).toEqual([CALL])
  })
})
