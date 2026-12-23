import { toFunctionSelector } from 'viem'
import { describe, expect, it } from 'vitest'
import { readFunctions } from '../../../../../trust/operation-functions.js'
import type { FunctionSkip, ScoreFunction } from '../../../../../trust/operation-functions.js'
import { parseSignature } from '../../../../../wallet/eth/abi-read.js'
import { checkFunction, explainCall } from '../explained-call.js'
import type { ExplainableFunction } from '../explained-call.js'

/**
 * The reader of a provider's `functions` (src/trust/) and the decoder here each apply the signature grammar and the entry rules,
 * and a function one reads and the other refuses is either a sentence that never shows or a call that is shown as unexplained.
 * These tests hold the two together over generated signatures; the caps they hold are in the document that defines the format.
 */
const SIGNATURE_SKIPS: ReadonlySet<string> = new Set<FunctionSkip>([
  'signature-too-long', 'signature-name', 'signature-form', 'unknown-type', 'array-length', 'too-nested', 'too-many-types'
])

/** What the provider reader says of a signature alone: `accepted`, or its reason. */
function readerSays (signature: string): string {
  const [skip] = readFunctions([{ selector: '0x00000000', signature, params: [], does: 'x', movesValue: false, grantsPower: false }]).skipped
  return skip === undefined || !SIGNATURE_SKIPS.has(skip) ? 'accepted' : skip
}

function decoderSays (signature: string): string {
  const parsed = parseSignature(signature)
  return parsed.ok ? 'accepted' : parsed.reason
}

function disagreements (corpus: Iterable<string>): string[] {
  const out: string[] = []
  for (const signature of corpus) {
    const reader = readerSays(signature)
    const decoder = decoderSays(signature)
    if (reader !== decoder) out.push(`${JSON.stringify(signature)}: reader ${reader}, decoder ${decoder}`)
  }
  return out
}

function generator (seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

const of = (inner: string): string => `f(${inner})`

function boundaries (): string[] {
  const out: string[] = []
  for (const length of [0, 1, 2, 63, 64, 65, 66]) out.push(`${'a'.repeat(length)}()`)
  for (const name of ['$', '_', '_1', '$a_9', '1a', 'a-b', 'a b', 'é', 'a.b']) out.push(`${name}(uint8)`)
  for (let length = 4; length <= 10; length++) out.push(`${'a'.repeat(length)}((${'uint8,'.repeat(40)}uint8))`)
  for (const count of Array.from({ length: 20 }, (_, index) => index)) out.push(of(Array.from({ length: count }, () => 'bool').join(',')))
  for (const length of ['0', '00', '01', '1', '2', '9', '10', '63', '64', '65', '99', '100', '128', '999', '1000', '1024', '1025', '9999', '99999', '', '-1', '+1', ' 1', '1 ', 'x', '0x10', '1e1', '6a', '１']) {
    out.push(of(`uint8[${length}]`), of(`(uint8,bool)[${length}]`), of(`uint8[${length}][]`), of(`uint8[][${length}]`))
  }
  for (let bits = 0; bits <= 300; bits++) out.push(of(`uint${bits}`), of(`int${bits}`))
  for (let size = 0; size <= 40; size++) out.push(of(`bytes${size}`))
  out.push(of('uint08'), of('int008'), of('bytes08'), of('uint1000'), of('bytes032'))
  for (const token of ['uint', 'int', 'byte', 'function', 'tuple', 'fixed128x18', 'ufixed', 'address payable', 'Address', 'ADDRESS', 'string memory', 'bytes calldata', 'bool ', ' bool', 'uint256 x', 'address indexed', 'uint8 ']) out.push(of(token))
  for (const text of ['', '()', ',', ',,', 'bool,', ',bool', 'bool,,bool', '(', ')', '((', '))', '()()', '(bool)', '((bool))', '(bool', 'bool)', '[]', '[1]', 'bool[', 'bool]', 'bool[]]', 'bool[[]]', 'bool[1][', '(bool)[', '(bool,)', '(,bool)', '()[]', '((),)']) out.push(of(text))
  out.push('', 'f', 'f(', 'f)', 'f()x', ' f()', 'f ()', 'f() ', '()', '(bool)', 'f()()', 'f(bool))', 'f((bool)')
  return out
}

/** Every way to wrap `uint8` in up to six tuples and arrays: the depth at which each parser refuses, in every mix. */
function nestings (): string[] {
  const out: string[] = []
  const step = (type: string, left: number): void => {
    out.push(of(type))
    if (left === 0) return
    step(`(${type})`, left - 1)
    step(`${type}[]`, left - 1)
    step(`${type}[2]`, left - 1)
    step(`(${type},bool)`, left - 1)
  }
  step('uint8', 6)
  return out
}

const ALPHABET = '(),[]0123456789 abcdefilnstuy$_-'
const SEEDS = [
  'register(string,address,address,bytes32)', 'f()', 'f(uint256[],address[3])', 'f((address,uint256)[])', 'f(((uint8,bool),bytes)[2])',
  'f(uint8[2][][4])', 'f((uint8[2][])[])', 'f(bytes,string,bool)', 'multicall(bytes[])', 'f(uint8[64],int256[1])', 'f(((((uint8)))))'
]

function mutations (): string[] {
  const next = generator(11)
  const pick = (limit: number): number => Math.floor(next() * limit)
  const out: string[] = []
  for (let round = 0; round < 6000; round++) {
    let text = SEEDS[pick(SEEDS.length)] as string
    for (let edit = pick(3) + 1; edit > 0; edit--) {
      const at = pick(text.length + 1)
      const char = ALPHABET.charAt(pick(ALPHABET.length))
      const how = pick(3)
      text = how === 0 ? text.slice(0, at) + char + text.slice(at) : how === 1 ? text.slice(0, at) + text.slice(at + 1) : text.slice(0, at) + char + text.slice(at + 1)
    }
    out.push(text)
  }
  return out
}

describe('the signature grammar of the provider reader and of the decoder', () => {
  it('agree on every signature at each cap, on both sides of it', () => {
    const corpus = boundaries()
    expect(corpus.length).toBeGreaterThan(800)
    expect(disagreements(corpus)).toEqual([])
  })

  it('agree on every way to nest arrays and tuples to six levels', () => {
    const corpus = nestings()
    expect(new Set(corpus.map(readerSays))).toEqual(new Set(['accepted', 'too-nested']))
    expect(disagreements(corpus)).toEqual([])
  })

  it('agree on signatures damaged at random', () => {
    const corpus = mutations()
    const says = corpus.map(readerSays)
    expect(says.filter((word) => word === 'accepted').length).toBeGreaterThan(200)
    expect(says.filter((word) => word !== 'accepted').length).toBeGreaterThan(2000)
    expect(disagreements(corpus)).toEqual([])
  })

  it('both stop at the caps the format sets, on a signature that is only over that cap', () => {
    const exact = (nameLength: number): string => `${'a'.repeat(nameLength)}((${'uint8,'.repeat(40)}uint8))`
    const cases: ReadonlyArray<readonly [string, string, string]> = [
      ['256 characters', exact(7), 'accepted'], ['257 characters', exact(8), 'signature-too-long'],
      ['16 top-level types', of(Array.from({ length: 16 }, () => 'bool').join(',')), 'accepted'], ['17 top-level types', of(Array.from({ length: 17 }, () => 'bool').join(',')), 'too-many-types'],
      ['4 levels', of('(uint8[2][])[]'), 'accepted'], ['5 levels', of('(uint8[2][][])[]'), 'too-nested'],
      ['an array of 64', of('uint8[64]'), 'accepted'], ['an array of 65', of('uint8[65]'), 'array-length'],
      ['a name of 64 characters', `${'a'.repeat(64)}()`, 'accepted'], ['a name of 65 characters', `${'a'.repeat(65)}()`, 'signature-name']
    ]
    for (const [what, signature, expected] of cases) {
      expect([what, readerSays(signature)], what).toEqual([what, expected])
      expect([what, decoderSays(signature)], what).toEqual([what, expected])
    }
  })
})

describe('the entry rules of the provider reader and of the decoder', () => {
  const base = (signature: string, params: readonly string[], does: string): Record<string, unknown> => ({
    selector: toFunctionSelector(signature), signature, params, does, movesValue: false, grantsPower: false
  })
  const send = base('send(address,uint256)', ['to', 'amount'], 'Send {amount} to {to}')
  const wide = base('wide(bytes,uint256[],uint8[2],(uint8,bool),address,bool,string)', ['data', 'list', 'pair', 'tuple', 'who', 'flag', 'text'], 'x')
  const nested = base('nested(bytes,bytes[],bytes32[],bytes[2],address,bytes)', ['name', 'items', 'words', 'pair', 'who', 'other'], 'x')

  const patches: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
    ['nothing wrong', send],
    ['a selector in capitals', { ...send, selector: '0X00000000' }], ['a short selector', { ...send, selector: '0x1234' }],
    ['one name too few', { ...send, params: ['to'] }], ['one name too many', { ...send, params: ['to', 'amount', 'x'] }],
    ['a name that starts with a digit', { ...send, params: ['1to', 'amount'] }], ['a name with a dollar sign', { ...send, params: ['$to', 'amount'] }],
    ['a name of 33 characters', { ...send, params: ['a'.repeat(33), 'amount'], does: 'x' }], ['a name of 32 characters', { ...send, params: ['a'.repeat(32), 'amount'], does: 'x' }],
    ['a repeated name', { ...send, params: ['to', 'to'], does: 'x' }],
    ['an empty sentence', { ...send, does: '' }], ['a sentence of 100', { ...send, does: 'x'.repeat(100) }], ['a sentence of 101', { ...send, does: 'x'.repeat(101) }],
    ['a sentence of 100 emoji', { ...send, does: '\u{1f600}'.repeat(100) }], ['a sentence of 101 emoji', { ...send, does: '\u{1f600}'.repeat(101) }],
    ['a newline', { ...send, does: 'a\nb' }], ['a tab', { ...send, does: 'a\tb' }], ['a line separator', { ...send, does: 'a b' }], ['a paragraph separator', { ...send, does: 'a b' }],
    ['a null', { ...send, does: 'a\u0000b' }],
    ['an open brace', { ...send, does: 'Send {' }], ['a close brace', { ...send, does: 'Send }' }], ['empty braces', { ...send, does: '{}' }],
    ['doubled braces', { ...send, does: '{{to}}' }], ['a space in a name', { ...send, does: '{t o}' }], ['a digit first', { ...send, does: '{1a}' }],
    ['an unknown param', { ...send, does: '{nobody}' }], ['a capital where the param has none', { ...send, does: '{To}' }],
    ['four placeholders', { ...send, does: '{to}{to}{to}{to}' }], ['five placeholders', { ...send, does: '{to}{to}{to}{to}{to}' }],
    ['a bytes placeholder', { ...wide, does: '{data}' }], ['an array placeholder', { ...wide, does: '{list}' }], ['a fixed array placeholder', { ...wide, does: '{pair}' }],
    ['a tuple placeholder', { ...wide, does: '{tuple}' }], ['an address placeholder', { ...wide, does: '{who}{flag}{text}' }],
    ['a note of 1', { ...send, note: 'x' }], ['a note of 300', { ...send, note: 'x'.repeat(300) }], ['a note of 301', { ...send, note: 'x'.repeat(301) }],
    ['an empty note', { ...send, note: '' }], ['a note with a line break', { ...send, note: 'a\nb' }], ['a note of 300 emoji', { ...send, note: '\u{1f600}'.repeat(300) }],
    ['a note of 301 emoji', { ...send, note: '\u{1f600}'.repeat(301) }],
    ['a name shown for bytes', { ...nested, show: { name: 'dns-name' } }], ['no name shown', { ...nested, show: {} }],
    ['a sentence that names a shown bytes', { ...nested, does: 'Name {name} for {who}', show: { name: 'dns-name' } }],
    ['a sentence that names a bytes shown by no hint', { ...nested, does: 'Name {other}', show: { name: 'dns-name' } }],
    ['a sentence that names a bytes with no hint at all', { ...nested, does: 'Name {name}' }],
    ['a name shown for an address', { ...nested, show: { who: 'dns-name' } }], ['a name shown for a list of bytes', { ...nested, show: { items: 'dns-name' } }],
    ['a name shown for no param', { ...nested, show: { nobody: 'dns-name' } }], ['a name shown in another form', { ...nested, show: { name: 'ip-address' } }],
    ['calls on a list of bytes', { ...nested, calls: 'items' }], ['calls on no param', { ...nested, calls: 'nobody' }],
    ['calls on a list of words', { ...nested, calls: 'words' }], ['calls on a fixed list of bytes', { ...nested, calls: 'pair' }],
    ['calls on a bytes', { ...nested, calls: 'name' }], ['calls on an address', { ...nested, calls: 'who' }],
    ['calls and a bad hint', { ...nested, calls: 'items', show: { who: 'dns-name' } }], ['calls and a sentence that names it', { ...nested, calls: 'items', does: '{items}' }]
  ]

  it.each(patches)('give the same answer to %s', (_what, entry) => {
    const [skip] = readFunctions([entry]).skipped
    const checked = checkFunction(entry as unknown as ExplainableFunction)
    expect(checked.ok ? 'accepted' : checked.reason).toBe(skip ?? 'accepted')
  })
})

describe('a function as the provider reader gives it', () => {
  it('is what the decoder takes in, with the mark of an unknown key left to the caller', () => {
    const entry = { selector: toFunctionSelector('claim()'), signature: 'claim()', params: [], does: 'Claim what you are owed', movesValue: true, grantsPower: false, danger: true }
    const [read] = readFunctions([entry]).functions
    const scored: ScoreFunction | undefined = read
    const input: ExplainableFunction | undefined = scored
    expect(scored?.unknownKey).toBe(true)
    expect(input === undefined ? undefined : explainCall(input, Uint8Array.from(Buffer.from(entry.selector.slice(2), 'hex')))).toMatchObject({ ok: true, call: { name: 'claim', movesValue: true } })
  })

  it('stays assignable with `calls` and `show` beside, which the decoder reads', () => {
    const entry = { selector: toFunctionSelector('multicall(bytes[])'), signature: 'multicall(bytes[])', params: ['data'], does: 'Run several calls in one', movesValue: false, grantsPower: false, calls: 'data' }
    const named = { selector: toFunctionSelector('setName(bytes)'), signature: 'setName(bytes)', params: ['name'], does: 'Name the contract', movesValue: false, grantsPower: false, show: { name: 'dns-name' } }
    const read = readFunctions([entry, named]).functions
    const inputs: readonly ExplainableFunction[] = read
    expect(inputs.map((input) => checkFunction(input).ok)).toEqual([true, true])
    expect(read[0]).toMatchObject({ calls: 'data' })
    expect(read[1]).toMatchObject({ show: { name: 'dns-name' } })
  })
})
