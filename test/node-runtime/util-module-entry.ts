// Bundled against the shim by ./e2e-node-events-util-url.test.ts into the fixture app's page script: the parts of `util` a
// program counts on besides `format` and `inspect`. `parseArgs` with options and positionals and its errors, `styleText`,
// `MIMEType` and `MIMEParams`, `parseEnv`, `stripVTControlCharacters`, `getSystemErrorName`, `getSystemErrorMessage` and
// `getSystemErrorMap`, `diff`, `isDeepStrictEqual` and `debuglog`. Run under Node 24 itself this file gives the same answers
// to every case, so the expected values in the spec are Node's own.

import * as util from 'util'

/** What a step answered, or why it threw: `String(error)` carries the error's name and message. */
type Outcome<T> = T | { error: string }

/** What a refused call threw, as far as a program tells one failure from another. */
interface Failure {
  readonly name: string
  readonly code: string | undefined
  readonly message: string
}

/** The members of `util` the cases call that its type declarations leave out. */
interface UtilFunctions {
  getSystemErrorMessage: (err: number) => string
  diff: (actual: string | readonly string[], expected: string | readonly string[]) => Array<[number, string]>
}

const { getSystemErrorMessage, diff } = util as unknown as UtilFunctions

export interface UtilResults {
  /** `parseArgs` of options (a boolean with a short name, a string with a default, a repeated string), positionals after and past `--`, and the tokens. */
  readonly parseArgs?: Outcome<{
    values: Record<string, unknown>
    positionals: string[]
    tokens: Array<Record<string, unknown>>
    valuesPrototype: string
    lenient: { values: Record<string, unknown>, positionals: string[] }
    shortGroup: Record<string, unknown>
    inlineValue: Record<string, unknown>
  }>
  /** What `parseArgs` refuses: an unknown option, a positional it does not allow, an option without its value, a bad configuration. */
  readonly parseArgsErrors?: Outcome<{ unknownOption: Failure, unknownShort: Failure, positional: Failure, missingValue: Failure, booleanWithValue: Failure, badType: Failure, badArgs: Failure }>
  /** `styleText` for one format, two, `none`, a stream that is no terminal and a format Node does not know. */
  readonly styleText?: Outcome<{ plain: string, forced: string, two: string, none: string, background: string, unknown: Failure, notText: Failure }>
  /** `MIMEType` and `MIMEParams`: the parts of a parsed type, a changed one, the parameters, and what is refused. */
  readonly mime?: Outcome<{
    parsed: { type: string, subtype: string, essence: string, text: string, json: string, paramsText: string }
    parameters: { charset: string, quoted: string, has: boolean, missing: string, entries: string[][], keys: string[], values: string[] }
    changed: { text: string, type: string }
    paramsEdited: string
    isParams: boolean
    lowercased: string
    invalidSyntax: Failure
    invalidSubtype: Failure
    invalidParam: Failure
  }>
  /** `parseEnv` of a file's text: quotes, comments, `export`, an empty value and a value across lines. */
  readonly parseEnv?: Outcome<{ parsed: Record<string, string>, empty: Record<string, string>, notText: Failure }>
  /** `stripVTControlCharacters` of colour codes, cursor codes and a hyperlink. */
  readonly strip?: Outcome<{ colours: string, mixed: string, hyperlink: string, plain: string, notText: Failure }>
  /** `getSystemErrorName`, `getSystemErrorMessage` and `getSystemErrorMap` for the codes a program meets. */
  readonly systemErrors?: Outcome<{
    names: Record<string, string>
    messages: Record<string, string>
    map: { isMap: boolean, size: number, noent: unknown, again: unknown, hasUnknown: boolean }
    unknown: unknown
    positive: Failure
    notNumber: Failure
  }>
  /** `diff` of two strings and of two lists of lines. */
  readonly diff?: Outcome<{ strings: Array<[number, string]>, same: Array<[number, string]>, lists: Array<[number, string]>, empty: Array<[number, string]>, notText: Failure }>
  /** `isDeepStrictEqual` for the cases that tell a deep comparison from `==`. */
  readonly deepEqual?: Outcome<Record<string, boolean>>
  /** `debuglog` for a section nobody turned on, and that `debug` is the same function. */
  readonly debuglog?: Outcome<{ isFunction: boolean, enabled: boolean, returns: string, callbackCalls: number, callbackGotFunction: boolean, debugIsDebuglog: boolean, upperCased: boolean }>
  readonly error?: string
}

async function attempt<T> (step: () => T | Promise<T>): Promise<Outcome<T>> {
  try { return await step() } catch (error) { return { error: String(error) } }
}

function failure (error: unknown): Failure {
  const thrown = error as { name: string, code?: string, message: string }
  return { name: thrown.name, code: thrown.code, message: thrown.message }
}

/** What `call` throws: the case fails when it throws nothing. */
function thrownBy (call: () => unknown): Failure {
  try { call() } catch (error) { return failure(error) }
  throw new Error('the call did not throw')
}

/** The own enumerable properties of `value` in a plain object, as the answer of `parseArgs` is a null-prototype one. */
const plain = (value: object): Record<string, unknown> => ({ ...value })

function parseArgs (): NonNullable<UtilResults['parseArgs']> {
  const options = {
    verbose: { type: 'boolean', short: 'v' },
    name: { type: 'string', short: 'n', default: 'nobody' },
    tag: { type: 'string', multiple: true },
    level: { type: 'string', short: 'l' }
  } as const
  const parsed = util.parseArgs({ args: ['-v', '--name=Ann', '--tag', 'a', '--tag', 'b', 'file.txt', '--', '--raw'], options, allowPositionals: true, tokens: true })
  const lenient = util.parseArgs({ args: ['--unknown', 'value', '-x'], strict: false })
  const group = util.parseArgs({ args: ['-vl', 'high'], options })
  const inline = util.parseArgs({ args: ['--level=a=b', '-lc'], options })
  return {
    values: plain(parsed.values),
    positionals: parsed.positionals,
    tokens: (parsed.tokens ?? []).map((token) => {
      const item = token as unknown as Record<string, unknown>
      return item.kind === 'option'
        ? { kind: item.kind, name: item.name, value: item.value ?? null, rawName: item.rawName, index: item.index }
        : { kind: item.kind, index: item.index, ...(item.value === undefined ? {} : { value: item.value }) }
    }),
    valuesPrototype: String(Object.getPrototypeOf(parsed.values)),
    lenient: { values: plain(lenient.values), positionals: lenient.positionals },
    shortGroup: plain(group.values),
    inlineValue: plain(inline.values)
  }
}

function parseArgsErrors (): NonNullable<UtilResults['parseArgsErrors']> {
  const options = { name: { type: 'string', short: 'n' }, flag: { type: 'boolean' } } as const
  return {
    unknownOption: thrownBy(() => util.parseArgs({ args: ['--nope'], options })),
    unknownShort: thrownBy(() => util.parseArgs({ args: ['-q'], options })),
    positional: thrownBy(() => util.parseArgs({ args: ['file.txt'], options })),
    missingValue: thrownBy(() => util.parseArgs({ args: ['--name'], options })),
    booleanWithValue: thrownBy(() => util.parseArgs({ args: ['--flag=yes'], options })),
    badType: thrownBy(() => util.parseArgs({ args: [], options: { x: { type: 'number' as 'string' } } })),
    badArgs: thrownBy(() => util.parseArgs({ args: 'x' as unknown as string[] }))
  }
}

function styleText (): NonNullable<UtilResults['styleText']> {
  return {
    // The page's `process.stdout` is no terminal, so the text comes back as it was given, as Node's does when the output is a file.
    plain: util.styleText('red', 'text'),
    forced: util.styleText('red', 'text', { validateStream: false }),
    two: util.styleText(['bold', 'underline'], 'text', { validateStream: false }),
    none: util.styleText('none', 'text', { validateStream: false }),
    background: util.styleText('bgBlue', 'text', { validateStream: false }),
    unknown: thrownBy(() => util.styleText('nope' as 'red', 'text')),
    notText: thrownBy(() => util.styleText('red', 5 as unknown as string))
  }
}

function mime (): NonNullable<UtilResults['mime']> {
  const type = new util.MIMEType('text/html;charset=UTF-8;q="a b"')
  const parameters = type.params
  const changing = new util.MIMEType('text/plain')
  changing.type = 'application'
  changing.subtype = 'json'
  changing.params.set('charset', 'utf-8')
  const edited = new util.MIMEParams()
  edited.set('a', '1')
  edited.set('b', 'two words')
  edited.delete('a')
  return {
    parsed: { type: type.type, subtype: type.subtype, essence: type.essence, text: String(type), json: (type as unknown as { toJSON: () => string }).toJSON(), paramsText: String(parameters) },
    parameters: {
      charset: String(parameters.get('charset')),
      quoted: String(parameters.get('q')),
      has: parameters.has('q'),
      missing: String(parameters.get('missing')),
      entries: Array.from(parameters.entries()),
      keys: Array.from(parameters.keys()),
      values: Array.from(parameters.values())
    },
    changed: { text: String(changing), type: changing.type },
    paramsEdited: String(edited),
    isParams: parameters instanceof util.MIMEParams,
    lowercased: String(new util.MIMEType('TEXT/HTML;Charset=X')),
    invalidSyntax: thrownBy(() => new util.MIMEType('nope')),
    invalidSubtype: thrownBy(() => { changing.subtype = 'a b' }),
    invalidParam: thrownBy(() => { changing.params.set('bad name', 'x') })
  }
}

function parseEnv (): NonNullable<UtilResults['parseEnv']> {
  const text = [
    'PLAIN=value',
    'SPACED = around ',
    'DOUBLE="two words"',
    "SINGLE='one # not a comment'",
    'export EXPORTED=4',
    'WITH_COMMENT=kept # dropped',
    '# a whole line comment',
    'ESCAPED="line one\\nline two"',
    'EMPTY=',
    'MULTI="first',
    'second"',
    'BACKTICK=`quoted`'
  ].join('\n')
  return {
    parsed: plain(util.parseEnv(text)) as Record<string, string>,
    empty: plain(util.parseEnv('')) as Record<string, string>,
    notText: thrownBy(() => util.parseEnv(5 as unknown as string))
  }
}

function strip (): NonNullable<UtilResults['strip']> {
  return {
    colours: util.stripVTControlCharacters('\u001b[31mred\u001b[39m'),
    mixed: util.stripVTControlCharacters('\u001b[1;4mbold\u001b[0m and \u001b[2K\u001b[1Gplain\u001b[?25h'),
    hyperlink: util.stripVTControlCharacters('\u001b]8;;https://example.com\u0007link\u001b]8;;\u0007'),
    plain: util.stripVTControlCharacters('nothing to strip'),
    notText: thrownBy(() => util.stripVTControlCharacters(5 as unknown as string))
  }
}

function systemErrors (): NonNullable<UtilResults['systemErrors']> {
  const codes = [-1, -2, -13, -17, -98, -111]
  const map = util.getSystemErrorMap()
  return {
    names: Object.fromEntries(codes.map((code) => [String(code), util.getSystemErrorName(code)])),
    messages: Object.fromEntries(codes.map((code) => [String(code), getSystemErrorMessage(code)])),
    map: { isMap: map instanceof Map, size: map.size, noent: map.get(-2) ?? null, again: map.get(-11) ?? null, hasUnknown: map.has(-9999) },
    unknown: util.getSystemErrorName(-9999),
    positive: thrownBy(() => util.getSystemErrorName(2)),
    notNumber: thrownBy(() => util.getSystemErrorName('ENOENT' as unknown as number))
  }
}

function differences (): NonNullable<UtilResults['diff']> {
  return {
    strings: diff('abcd', 'abxd'),
    same: diff('same', 'same'),
    lists: diff(['one', 'two', 'three'], ['one', 'three', 'four']),
    empty: diff('', ''),
    notText: thrownBy(() => diff(5 as unknown as string, 'x'))
  }
}

function deepEqual (): NonNullable<UtilResults['deepEqual']> {
  const circular: { self?: unknown, value: number } = { value: 1 }
  circular.self = circular
  const otherCircular: { self?: unknown, value: number } = { value: 1 }
  otherCircular.self = otherCircular
  class Point { x: number; constructor (x: number) { this.x = x } }
  class Other { x: number; constructor (x: number) { this.x = x } }
  const sym = Symbol('key')
  return {
    objects: util.isDeepStrictEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }),
    differentValue: util.isDeepStrictEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 3 }] }),
    looseNumber: util.isDeepStrictEqual(1, '1'),
    nanIsNan: util.isDeepStrictEqual(NaN, NaN),
    zeroIsNegativeZero: util.isDeepStrictEqual(0, -0),
    maps: util.isDeepStrictEqual(new Map<number, unknown>([[1, { a: 1 }], [2, 'b']]), new Map<number, unknown>([[2, 'b'], [1, { a: 1 }]])),
    sets: util.isDeepStrictEqual(new Set<unknown>([{ a: 1 }, 2]), new Set<unknown>([2, { a: 1 }])),
    setsDiffer: util.isDeepStrictEqual(new Set([1, 2]), new Set([1, 3])),
    dates: util.isDeepStrictEqual(new Date(5), new Date(5)),
    datesDiffer: util.isDeepStrictEqual(new Date(5), new Date(6)),
    regExps: util.isDeepStrictEqual(/a/g, /a/g),
    regExpFlags: util.isDeepStrictEqual(/a/g, /a/i),
    typedArrays: util.isDeepStrictEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2])),
    typedKinds: util.isDeepStrictEqual(new Uint8Array([1, 2]), new Int8Array([1, 2])),
    prototypes: util.isDeepStrictEqual(new Point(1), new Other(1)),
    plainAgainstClass: util.isDeepStrictEqual({ x: 1 }, new Point(1)),
    sparse: util.isDeepStrictEqual([1, , 3], [1, undefined, 3]), // eslint-disable-line no-sparse-arrays
    symbols: util.isDeepStrictEqual({ [sym]: 1 }, { [sym]: 1 }),
    symbolsDiffer: util.isDeepStrictEqual({ [sym]: 1 }, { [sym]: 2 }),
    boxed: util.isDeepStrictEqual(Object(1), Object(1)),
    boxedKinds: util.isDeepStrictEqual(Object(1), Object('1')),
    errors: util.isDeepStrictEqual(new Error('a'), new Error('a')),
    errorMessages: util.isDeepStrictEqual(new Error('a'), new Error('b')),
    circular: util.isDeepStrictEqual(circular, otherCircular),
    arrayLike: util.isDeepStrictEqual([1], { 0: 1, length: 1 })
  }
}

function debuglog (): NonNullable<UtilResults['debuglog']> {
  let callbackCalls = 0
  let callbackGotFunction = false
  const log = util.debuglog('orivon-test-section', (logger) => { callbackCalls++; callbackGotFunction = typeof logger === 'function' })
  const enabled = log.enabled
  const returns = String(log('nothing is written for %s', 'this'))
  log('a second call')
  return {
    isFunction: typeof log === 'function',
    enabled,
    returns,
    callbackCalls,
    callbackGotFunction,
    debugIsDebuglog: util.debug === util.debuglog,
    upperCased: util.debuglog('lower').enabled === util.debuglog('LOWER').enabled
  }
}

async function run (): Promise<UtilResults> {
  return {
    parseArgs: await attempt(parseArgs),
    parseArgsErrors: await attempt(parseArgsErrors),
    styleText: await attempt(styleText),
    mime: await attempt(mime),
    parseEnv: await attempt(parseEnv),
    strip: await attempt(strip),
    systemErrors: await attempt(systemErrors),
    diff: await attempt(differences),
    deepEqual: await attempt(deepEqual),
    debuglog: await attempt(debuglog)
  }
}

;(globalThis as unknown as { utilE2e: { run: () => Promise<UtilResults> } }).utilE2e = {
  run: async () => { try { return await run() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
}
