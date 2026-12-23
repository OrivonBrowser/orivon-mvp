// The `functions` and the `nameCalls` an operation evaluation lists, read by shape as docs/architecture/web3-score-provider.md
// sections Functions and Name calls define them. Pure, and with no hashing: whether a selector is the hash of its signature is
// checked where a call is decoded (src/packages/coin-lib/eth/). See README.md's Design notes for why a function is skipped and never the evaluation.
import { plainText } from './mark-values.js'

export const MAX_FUNCTIONS = 64

/** Why a function, or the whole list, was not read: fixed words, so a log line can say them without quoting anything the provider sent. */
export const FUNCTION_SKIPS = [
  'list-form', 'list-too-long', 'not-an-object', 'selector-form', 'selector-repeated',
  'signature-too-long', 'signature-name', 'signature-form', 'unknown-type', 'array-length', 'too-nested', 'too-many-types',
  'params-count', 'param-name', 'param-duplicate',
  'does-length', 'does-text', 'placeholder-form', 'placeholder-unknown', 'placeholder-type', 'placeholder-count',
  'note-length', 'note-text', 'flag-form', 'calls-form', 'calls-unknown', 'calls-type', 'show-form'
] as const

export type FunctionSkip = typeof FUNCTION_SKIPS[number]

/** One function a provider explains. Structurally what `src/packages/wallet/eth/told/explained-call.ts` takes in, plus the mark a key this client does not know leaves. */
export interface ScoreFunction {
  readonly selector: string
  readonly signature: string
  readonly params: readonly string[]
  readonly does: string
  readonly note?: string
  readonly movesValue: boolean
  readonly grantsPower: boolean
  /** The one `bytes[]` parameter whose items are calls to this same contract (a `multicall`). */
  readonly calls?: string
  /** Parameters of type `bytes` and how to show them: as a DNS wire-format name, in ENS's encoding. */
  readonly show?: Readonly<Record<string, 'dns-name'>>
  /** The entry held a key this client does not know, which could be a danger flag added later: it explains, but never earns the lowest risk. */
  readonly unknownKey?: true
}

export interface FunctionsRead {
  readonly functions: readonly ScoreFunction[]
  /** One word for each function skipped, in list order, or the one word for a list ignored whole. */
  readonly skipped: readonly FunctionSkip[]
}

const MAX_SIGNATURE_CHARS = 256
const MAX_TOP_LEVEL_TYPES = 16
/** Arrays and tuples inside one another: `uint8[][][][]` and `((((uint8))))` are four. */
const MAX_NESTING = 4
const MAX_FIXED_LENGTH = 64
const MAX_DOES = 100
const MAX_NOTE = 300
const MAX_PLACEHOLDERS = 4
const KNOWN_KEYS: ReadonlySet<string> = new Set(['selector', 'signature', 'params', 'does', 'note', 'movesValue', 'grantsPower', 'calls', 'show'])
const DNS_NAME = 'dns-name'
const CALLS_TYPE = 'bytes[]'
const SHOWN_TYPE = 'bytes'

const SELECTOR = /^0x[0-9a-f]{8}$/
const SIGNATURE_NAME = /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/
const PARAM_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/
const TOKEN = /[A-Za-z0-9_$]*/y
const INTEGER = /^u?int([1-9][0-9]{0,2})$/
const FIXED_BYTES = /^bytes([1-9][0-9]?)$/
const ARRAY_SUFFIX = /\[([0-9]*)\]/y
const FIXED_LENGTH = /^[1-9][0-9]?$/
const PLACEHOLDER = /(\{[^{}]*\})/
const BRACE = /[{}]/

class Refused extends Error {
  constructor (readonly skip: FunctionSkip) { super(skip) }
}

/** What a signature's type tells the rest of an entry: how deep it nests, whether a placeholder may name a parameter of it, and the type as written. */
interface TypeShape {
  readonly nested: number
  readonly nameable: boolean
  readonly text: string
}

/** Whether `token` is an elementary type this client knows, and whether a sentence may name one. `bytes` is dynamic, so a sentence may not. */
function elementary (token: string): boolean {
  if (token === 'address' || token === 'bool' || token === 'string') return true
  if (token === 'bytes') return false
  const bits = Number(INTEGER.exec(token)?.[1])
  if (bits >= 8 && bits <= 256 && bits % 8 === 0) return true
  const size = Number(FIXED_BYTES.exec(token)?.[1])
  if (size >= 1 && size <= 32) return true
  throw new Refused('unknown-type')
}

function readType (text: string, at: { i: number }): TypeShape {
  const start = at.i
  let nested = 0
  let nameable = false
  if (text[at.i] === '(') {
    at.i += 1
    nested = 1 + Math.max(...readList(text, at).map((type) => type.nested))
  } else {
    TOKEN.lastIndex = at.i
    const token = TOKEN.exec(text)?.[0] ?? ''
    if (token === '') throw new Refused('signature-form')
    at.i += token.length
    nameable = elementary(token)
  }
  while (text[at.i] === '[') {
    ARRAY_SUFFIX.lastIndex = at.i
    const suffix = ARRAY_SUFFIX.exec(text)
    if (suffix === null) throw new Refused('signature-form')
    at.i += suffix[0].length
    const digits = suffix[1] ?? ''
    if (digits !== '' && !(FIXED_LENGTH.test(digits) && Number(digits) <= MAX_FIXED_LENGTH)) throw new Refused('array-length')
    nested += 1
    nameable = false
  }
  return { nested, nameable, text: text.slice(start, at.i) }
}

/** The types up to a closing parenthesis, which it consumes. */
function readList (text: string, at: { i: number }): TypeShape[] {
  const types = [readType(text, at)]
  while (text[at.i] === ',') {
    at.i += 1
    types.push(readType(text, at))
  }
  if (text[at.i] !== ')') throw new Refused('signature-form')
  at.i += 1
  return types
}

/** The top-level types of a canonical signature, each as `TypeShape` says, or why it is not one. */
function readSignature (signature: string): readonly TypeShape[] {
  if (signature.length > MAX_SIGNATURE_CHARS) throw new Refused('signature-too-long')
  const open = signature.indexOf('(')
  if (!SIGNATURE_NAME.test(open < 0 ? signature : signature.slice(0, open))) throw new Refused('signature-name')
  if (open < 0) throw new Refused('signature-form')
  const at = { i: open + 1 }
  let types: TypeShape[] = []
  if (signature[at.i] === ')') at.i += 1
  else types = readList(signature, at)
  if (at.i !== signature.length) throw new Refused('signature-form')
  if (types.length > MAX_TOP_LEVEL_TYPES) throw new Refused('too-many-types')
  if (types.some((type) => type.nested > MAX_NESTING)) throw new Refused('too-nested')
  return types
}

/**
 * `value` as plain text of 1 to `max` characters (the rule every string of an evaluation has), or the reason it is not: `unsafe`
 * for a character no one should read (a line break among them), `length` for any other way it is the wrong size or not text.
 */
function readText (value: unknown, max: number, length: FunctionSkip, unsafe: FunctionSkip): string {
  const text = plainText(value, 1, max)
  if (text !== undefined) return text
  throw new Refused(typeof value === 'string' && plainText(value, 0, Number.POSITIVE_INFINITY) === undefined ? unsafe : length)
}

/**
 * The sentence is whole text and `{name}` placeholders, at most four, each naming a parameter whose value is a single scalar,
 * or a `bytes` parameter `show` makes a name.
 */
function checkSentence (does: string, params: readonly string[], types: readonly TypeShape[], show: Readonly<Record<string, 'dns-name'>> | undefined): void {
  let placeholders = 0
  for (const [index, part] of does.split(PLACEHOLDER).entries()) {
    if (index % 2 === 0) {
      if (BRACE.test(part)) throw new Refused('placeholder-form')
      continue
    }
    const name = part.slice(1, -1)
    if (!PARAM_NAME.test(name)) throw new Refused('placeholder-form')
    placeholders += 1
    const at = params.indexOf(name)
    if (at < 0) throw new Refused('placeholder-unknown')
    const shownAsName = types[at]?.text === SHOWN_TYPE && show !== undefined && Object.hasOwn(show, name)
    if (types[at]?.nameable !== true && !shownAsName) throw new Refused('placeholder-type')
  }
  if (placeholders > MAX_PLACEHOLDERS) throw new Refused('placeholder-count')
}

type Fields = Readonly<Record<string, unknown>>

const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The `calls` key: the name of the one `bytes[]` parameter whose items are calls to the same contract. */
function readCalls (entry: Fields, params: readonly string[], types: readonly TypeShape[]): string | undefined {
  if (!Object.hasOwn(entry, 'calls')) return undefined
  const name = entry['calls']
  if (typeof name !== 'string' || !PARAM_NAME.test(name)) throw new Refused('calls-form')
  const at = params.indexOf(name)
  if (at < 0) throw new Refused('calls-unknown')
  if (types[at]?.text !== CALLS_TYPE) throw new Refused('calls-type')
  return name
}

/** The `show` key: parameters of type `bytes`, each shown in the one form there is, as a name. A form not known, or a hint on another type, skips the function because a placeholder may depend on it. */
function readShow (entry: Fields, params: readonly string[], types: readonly TypeShape[]): Readonly<Record<string, 'dns-name'>> | undefined {
  if (!Object.hasOwn(entry, 'show')) return undefined
  const hints = entry['show']
  if (!isFields(hints)) throw new Refused('show-form')
  const shown: Array<[string, 'dns-name']> = []
  for (const [name, form] of Object.entries(hints)) {
    if (form !== DNS_NAME || types[params.indexOf(name)]?.text !== SHOWN_TYPE) throw new Refused('show-form')
    shown.push([name, DNS_NAME])
  }
  return Object.fromEntries(shown)
}

function readFunction (entry: unknown): ScoreFunction {
  if (!isFields(entry)) throw new Refused('not-an-object')
  const selector = entry['selector']
  if (typeof selector !== 'string' || !SELECTOR.test(selector)) throw new Refused('selector-form')
  const signature = entry['signature']
  if (typeof signature !== 'string') throw new Refused('signature-form')
  const types = readSignature(signature)
  const params = entry['params']
  if (!Array.isArray(params) || params.length !== types.length) throw new Refused('params-count')
  if (!params.every((name): name is string => typeof name === 'string' && PARAM_NAME.test(name))) throw new Refused('param-name')
  if (new Set(params).size !== params.length) throw new Refused('param-duplicate')
  const does = readText(entry['does'], MAX_DOES, 'does-length', 'does-text')
  const show = readShow(entry, params, types)
  const calls = readCalls(entry, params, types)
  checkSentence(does, params, types, show)
  const note = Object.hasOwn(entry, 'note') ? readText(entry['note'], MAX_NOTE, 'note-length', 'note-text') : undefined
  const { movesValue, grantsPower } = entry
  if (typeof movesValue !== 'boolean' || typeof grantsPower !== 'boolean') throw new Refused('flag-form')
  return {
    selector, signature, params: [...params], does,
    ...(note !== undefined && { note }), movesValue, grantsPower,
    ...(calls !== undefined && { calls }), ...(show !== undefined && { show }),
    ...(Object.keys(entry).some((key) => !KNOWN_KEYS.has(key)) && { unknownKey: true as const })
  }
}

/** The selector of an entry that gave a well-formed one, whatever else is wrong with it. */
const selectorOf = (entry: unknown): string | undefined => isFields(entry) && typeof entry['selector'] === 'string' && SELECTOR.test(entry['selector']) ? entry['selector'] : undefined

/**
 * The functions of an `operation` evaluation's `functions` field. A field that is not a list, or lists more than MAX_FUNCTIONS,
 * is ignored whole; a function that breaks a rule is skipped, and so are all that list one selector, because a selector two
 * entries claim could be either's. Nothing here ever hides the evaluation or changes its level.
 */
export function readFunctions (value: unknown): FunctionsRead {
  if (value === undefined) return { functions: [], skipped: [] }
  if (!Array.isArray(value)) return { functions: [], skipped: ['list-form'] }
  if (value.length > MAX_FUNCTIONS) return { functions: [], skipped: ['list-too-long'] }
  const entries: readonly unknown[] = value
  const listed = new Map<string, number>()
  for (const entry of entries) {
    const selector = selectorOf(entry)
    if (selector !== undefined) listed.set(selector, (listed.get(selector) ?? 0) + 1)
  }
  const functions: ScoreFunction[] = []
  const skipped: FunctionSkip[] = []
  for (const entry of entries) {
    try {
      const read = readFunction(entry)
      if ((listed.get(read.selector) ?? 0) > 1) skipped.push('selector-repeated')
      else functions.push(read)
    } catch (error) {
      if (!(error instanceof Refused)) throw error
      skipped.push(error.skip)
    }
  }
  return { functions, skipped }
}

export const MAX_NAME_CALLS = 16

/** Why a name call, or the whole list, was not read: fixed words for the log, which never quotes what the provider sent. */
export const NAME_CALL_SKIPS = ['list-form', 'list-too-long', 'entry-form'] as const

export type NameCallSkip = typeof NAME_CALL_SKIPS[number]

export interface NameCallsRead {
  /** The hashes read, each once, in the order the provider lists them. */
  readonly hashes: readonly string[]
  /** One word for each entry skipped, in list order, or the one word for a list ignored whole. */
  readonly skipped: readonly NameCallSkip[]
}

const NAME_CALL = /^sha256:[0-9a-f]{64}$/

/**
 * The `nameCalls` of an `operation` evaluation: the hashes of the declarations the provider confirms. A field that is not a list, or
 * lists more than MAX_NAME_CALLS, is ignored whole; an entry that is not `sha256:` and 64 lower-case hexadecimal digits is skipped, so a
 * form added later costs an older client that confirmation and nothing else. Like `readFunctions` it never hides the evaluation or changes its level.
 */
export function readNameCalls (value: unknown): NameCallsRead {
  if (value === undefined) return { hashes: [], skipped: [] }
  if (!Array.isArray(value)) return { hashes: [], skipped: ['list-form'] }
  if (value.length > MAX_NAME_CALLS) return { hashes: [], skipped: ['list-too-long'] }
  const entries: readonly unknown[] = value
  const hashes: string[] = []
  const skipped: NameCallSkip[] = []
  for (const entry of entries) {
    if (typeof entry !== 'string' || !NAME_CALL.test(entry)) skipped.push('entry-form')
    else if (!hashes.includes(entry)) hashes.push(entry)
  }
  return { hashes, skipped }
}
