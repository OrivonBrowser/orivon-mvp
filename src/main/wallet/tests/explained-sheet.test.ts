import { encodeFunctionData, parseAbi, toFunctionSelector } from 'viem'
import { describe, expect, it } from 'vitest'
import type { ProviderFunctions } from '../../../trust/operation-explain.js'
import { readFunctions } from '../../../trust/operation-functions.js'
import type { ScoreFunction } from '../../../trust/operation-functions.js'
import { MAX_CHIP } from '../../shell/confirm-sheet/confirm-spec.js'
import type { ConfirmFacts } from '../../shell/confirm-sheet/confirm-spec.js'
import type { MixProvider } from '../../../trust/score-mix.js'
import type { OperationScore } from '../../shell/confirm-sheet/confirm-spec.js'
import { applyWords, DISAGREE_CHIP, riskFor, sayWords, wordsFor } from '../explained-sheet.js'
import type { RiskInput } from '../explained-sheet.js'

const REGISTRAR = '0x27264C6AE4ec65fD14C0FB55C2Dc71eAa8956Cb4'
const OWNER = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
const RESOLVER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
const SIGNATURE = 'register(string,address,address,bytes32)'
const SECRET = `0x8c1f${'00'.repeat(28)}02de`

const bytes = (data: string): Uint8Array => Uint8Array.from(Buffer.from(data.replace(/^0x/, ''), 'hex'))
const REGISTER_DATA = bytes(encodeFunctionData({ abi: parseAbi([`function ${SIGNATURE}`]), args: ['qaregister', OWNER, RESOLVER, SECRET] } as never))

const REGISTER: ScoreFunction = {
  selector: toFunctionSelector(SIGNATURE),
  signature: SIGNATURE,
  params: ['label', 'owner', 'resolver', 'secret'],
  does: 'Buy {label}.v1.example.eth for good for {owner}, paying its fixed price',
  note: 'Takes the price from the allowance you gave.',
  movesValue: true,
  grantsPower: false
}
const provider = (by: string, ...functions: ScoreFunction[]): ProviderFunctions => ({ by, functions })
const input = (functions: readonly ProviderFunctions[], data: Uint8Array = REGISTER_DATA) => ({ functions, contract: REGISTRAR, data, signer: OWNER })

describe('the words for a call no reader of Orivon\'s own claimed', () => {
  it('explains it as the provider says, with the values read from the data', () => {
    const words = wordsFor(input([provider('Attila', REGISTER)]))
    expect(words.kind).toBe('explained')
    if (words.kind !== 'explained') return
    expect(words.headline).toBe('Contract call to 0x2726...6Cb4')
    expect(words.explained).toEqual({
      by: 'Attila',
      signature: 'register(label, owner, resolver, secret)',
      sentence: [{ text: 'Buy ' }, { value: 'qaregister' }, { text: '.v1.example.eth for good for ' }, { value: '0xf39F...2266 (you)' }, { text: ', paying its fixed price' }],
      params: [{ name: 'label', value: 'qaregister' }, { name: 'owner', value: '0xf39F...2266 (you)' }, { name: 'resolver', value: '0x7099...79C8' }, { name: 'secret', value: '0x8c1f...02de' }],
      more: 0,
      note: 'Takes the price from the allowance you gave.',
      movesValue: true,
      grantsPower: false
    })
  })

  it('names the first provider that explains the selector', () => {
    const words = wordsFor(input([provider('Attila', { ...REGISTER, does: 'First words' }), provider('Kann', { ...REGISTER, does: 'Second words' })]))
    expect(words.kind === 'explained' && words.explained.by).toBe('Attila')
    expect(words.kind === 'explained' && words.explained.sentence).toEqual([{ text: 'First words' }])
  })

  it('has no words when no provider explains the function, and draws nothing of its own', () => {
    expect(wordsFor(input([]))).toEqual({ kind: 'plain', why: 'none' })
    expect(wordsFor(input([provider('Attila', { ...REGISTER, selector: '0x11111111', signature: 'other(uint256)', params: ['x'], does: 'Does it' })]))).toEqual({ kind: 'plain', why: 'none' })
  })

  it('has no words and a caution when providers name different signatures for the selector', () => {
    const other: ScoreFunction = { ...REGISTER, signature: 'register(string,address,address,bytes31)' }
    expect(wordsFor(input([provider('Attila', REGISTER), provider('Kann', other)]))).toEqual({ kind: 'plain', why: 'disagree', chip: DISAGREE_CHIP })
    expect(DISAGREE_CHIP).toBe('Your Web3 Score providers disagree on what this function is')
  })

  it('has no words and a caution when the data does not fit the function the provider names', () => {
    const words = wordsFor(input([provider('Attila', REGISTER)], REGISTER_DATA.subarray(0, REGISTER_DATA.length - 8)))
    expect(words).toEqual({ kind: 'plain', why: 'no-fit', reason: 'short-data', chip: 'The data does not fit the function Attila names' })
  })

  it('has no words and the same caution when the provider\'s selector is not the hash of its signature', () => {
    const lying: ScoreFunction = { ...REGISTER, signature: 'register(string,address,address,bytes31)' }
    const data = bytes(`${REGISTER.selector}${'00'.repeat(32)}`)
    const words = wordsFor(input([provider('Attila', lying)], data))
    expect(words).toMatchObject({ kind: 'plain', why: 'no-fit', reason: 'selector-not-hash', chip: 'The data does not fit the function Attila names' })
  })

  it('has no words when the data holds a different selector than the one the provider explains', () => {
    const words = wordsFor(input([provider('Attila', REGISTER)], bytes(`0x12345678${'00'.repeat(32)}`)))
    expect(words).toEqual({ kind: 'plain', why: 'none' })
  })

  it('keeps a long provider name inside a chip', () => {
    const words = wordsFor(input([provider('A very long provider name that goes on and on and on', REGISTER)], REGISTER_DATA.subarray(0, 40)))
    expect(words).toMatchObject({ kind: 'plain', why: 'no-fit' })
    const chip = words.kind === 'plain' && words.why === 'no-fit' ? words.chip : ''
    expect([...chip].length).toBeLessThanOrEqual(MAX_CHIP)
    expect(chip).toMatch(/^The data does not fit the function .+ names$/)
  })

  it('marks the account that signs in the values it shows', () => {
    const words = wordsFor({ ...input([provider('Attila', REGISTER)]), signer: RESOLVER })
    expect(words.kind === 'explained' && words.explained.params.map((param) => param.value)).toEqual(['qaregister', '0xf39F...2266', '0x7099...79C8 (you)', '0x8c1f...02de'])
  })

  it('uses the flags of every provider that explains the function', () => {
    const words = wordsFor(input([provider('Attila', REGISTER), provider('Kann', { ...REGISTER, movesValue: false, grantsPower: true })]))
    expect(words.kind === 'explained' && [words.explained.movesValue, words.explained.grantsPower]).toEqual([true, true])
  })
})

const ROW = { risk: 'low', row: 'agreed' } as const

describe('the line the sheet leaves in the log', () => {
  it('says which provider explained, and which row of the rule set the risk', () => {
    expect(sayWords(wordsFor(input([provider('Attila', REGISTER)])), ROW)).toBe('[sheet-words] explained by Attila; risk low by agreed')
    expect(sayWords(wordsFor(input([provider('Attila', REGISTER)])), { risk: 'medium', row: 'flag' })).toBe('[sheet-words] explained by Attila; risk medium by flag')
  })

  it('says why none did, in fixed words, and the risk', () => {
    const high = { risk: 'high', row: 'nobody-explains' } as const
    expect(sayWords({ kind: 'plain', why: 'none' }, high)).toBe('[sheet-words] not explained: none; risk high by nobody-explains')
    expect(sayWords({ kind: 'plain', why: 'disagree', chip: DISAGREE_CHIP }, { risk: 'high', row: 'disagree' })).toBe('[sheet-words] not explained: disagree; risk high by disagree')
    expect(sayWords({ kind: 'plain', why: 'no-fit', reason: 'dirty-address', chip: 'x' }, { risk: 'high', row: 'no-fit' })).toBe('[sheet-words] not explained: no-fit (dirty-address); risk high by no-fit')
  })

  it('says when a level or the words were found by the contract\'s code', () => {
    expect(sayWords(wordsFor(input([provider('Attila', REGISTER)])), ROW, 'by-code')).toBe('[sheet-words] explained by Attila; risk low by agreed; by code')
    expect(sayWords({ kind: 'plain', why: 'none' }, { risk: 'high', row: 'not-judged' }, 'by-code')).toBe('[sheet-words] not explained: none; risk high by not-judged; by code')
  })

  it.each(['not-proven', 'no-code', 'slot-not-address', 'timeout'] as const)('says why no code identifier was read, in the fixed word %s', (why) => {
    expect(sayWords({ kind: 'plain', why: 'none' }, { risk: 'high', row: 'not-judged' }, why)).toBe(`[sheet-words] not explained: none; risk high by not-judged; no code id: ${why}`)
  })

  it('says nothing of the code when the address answered', () => {
    expect(sayWords(wordsFor(input([provider('Attila', REGISTER)])), ROW, undefined)).toBe('[sheet-words] explained by Attila; risk low by agreed')
  })

  it('holds no address, selector or value of the request', () => {
    const lines = [
      sayWords(wordsFor(input([provider('Attila', REGISTER)])), ROW),
      sayWords(wordsFor(input([provider('Attila', REGISTER)], REGISTER_DATA.subarray(0, 40))), { risk: 'high', row: 'no-fit' }),
      sayWords(wordsFor(input([provider('Attila', REGISTER), provider('Kann', { ...REGISTER, signature: 'register(string,address,address,bytes31)' })])), { risk: 'high', row: 'disagree' }),
      sayWords(wordsFor(input([])), { risk: 'high', row: 'nobody-explains' })
    ]
    for (const line of lines) {
      for (const secret of [REGISTRAR, REGISTRAR.toLowerCase(), OWNER, 'qaregister', REGISTER.selector, SECRET, SIGNATURE]) expect(line.toLowerCase()).not.toContain(secret.toLowerCase())
    }
  })
})

const says = (name: string, answer: MixProvider['says'], first = false): MixProvider => ({ name, first, says: answer })
const ATTILA = says('Attila', { level: 3 }, true)
const LEVEL_3: OperationScore = { level: 3, provider: 'Attila' }
const risk = (functions: readonly ProviderFunctions[], over: Partial<RiskInput> = {}, base: 'high' | 'severe' = 'high') =>
  riskFor(base, { words: wordsFor(input(functions)), providers: [ATTILA], score: LEVEL_3, value: 0n, ...over })
const unflagged: ScoreFunction = { ...REGISTER, movesValue: false }

describe('the risk of a call a provider confirms a declaration of', () => {
  const CALL = `sha256:${'0a'.repeat(32)}`
  const confirmed: MixProvider = { ...ATTILA, nameCalls: [CALL] }
  const sameRisk = (functions: readonly ProviderFunctions[], over: Partial<RiskInput> = {}): void => {
    expect(risk(functions, { providers: [confirmed], ...over })).toEqual(risk(functions, over))
  }

  it('is what it is without the confirmation, whatever the words, the level or the coin', () => {
    sameRisk([provider('Attila', unflagged)])
    sameRisk([provider('Attila', REGISTER)])
    sameRisk([])
    sameRisk([provider('Attila', unflagged)], { score: { level: 1, provider: 'Attila' } })
    sameRisk([provider('Attila', unflagged)], { score: 'not rated' })
    sameRisk([provider('Attila', unflagged)], { value: 1n })
  })

  it('keeps a call High when only the confirmation is there, and a severe call severe', () => {
    expect(risk([], { providers: [confirmed] })).toEqual({ risk: 'high', row: 'nobody-explains' })
    expect(risk([provider('Attila', unflagged)], { providers: [confirmed] }, 'severe')).toEqual({ risk: 'severe', row: 'floor' })
  })
})

describe('the risk of a call once its words are known', () => {
  it('is Low when the one provider explains the function, nothing is flagged and its level is 3', () => {
    expect(risk([provider('Attila', unflagged)])).toEqual({ risk: 'low', row: 'agreed' })
  })

  it('is Medium when a provider says the call moves value, or the transaction sends coin', () => {
    expect(risk([provider('Attila', REGISTER)])).toEqual({ risk: 'medium', row: 'flag' })
    expect(risk([provider('Attila', unflagged)], { value: 1n })).toEqual({ risk: 'medium', row: 'flag' })
  })

  it('is Medium when a provider says the call grants power', () => {
    expect(risk([provider('Attila', { ...unflagged, grantsPower: true })])).toEqual({ risk: 'medium', row: 'flag' })
  })

  it('is Medium at level 2, and when an entry holds a key this client does not know', () => {
    expect(risk([provider('Attila', unflagged)], { score: { level: 2, provider: 'Attila' } })).toEqual({ risk: 'medium', row: 'level-2' })
    expect(risk([provider('Attila', { ...unflagged, unknownKey: true })])).toEqual({ risk: 'medium', row: 'unknown-key' })
  })

  it('is High at level 1 and when the contract has no level', () => {
    expect(risk([provider('Attila', unflagged)], { score: { level: 1, provider: 'Attila' } })).toEqual({ risk: 'high', row: 'level-low' })
    expect(risk([provider('Attila', unflagged)], { score: 'not rated' })).toEqual({ risk: 'high', row: 'level-low' })
  })

  it('needs every provider that was asked to have judged the contract and to explain the function', () => {
    const both = [provider('Attila', unflagged), provider('Kann', unflagged)]
    const kann = says('Kann', { level: 4 })
    expect(risk(both, { providers: [ATTILA, kann] })).toEqual({ risk: 'low', row: 'agreed' })
    expect(risk(both, { providers: [ATTILA, says('Kann', 'asking')] })).toEqual({ risk: 'high', row: 'pending' })
    expect(risk(both, { providers: [ATTILA, says('Kann', 'no-answer')] })).toEqual({ risk: 'high', row: 'unreachable' })
    expect(risk(both, { providers: [ATTILA, says('Kann', 'not-judged')] })).toEqual({ risk: 'high', row: 'not-judged' })
    expect(risk([provider('Attila', unflagged)], { providers: [ATTILA, kann] })).toEqual({ risk: 'high', row: 'some-silent' })
    expect(risk(both, { providers: [] })).toEqual({ risk: 'high', row: 'no-provider' })
  })

  it('is High when the providers name different signatures, when the data does not fit and when nobody explains', () => {
    const other: ScoreFunction = { ...unflagged, signature: 'register(string,address,address,bytes31)' }
    expect(risk([provider('Attila', unflagged), provider('Kann', other)], { providers: [ATTILA, says('Kann', { level: 3 })] })).toEqual({ risk: 'high', row: 'disagree' })
    expect(riskFor('high', { words: wordsFor(input([provider('Attila', unflagged)], REGISTER_DATA.subarray(0, 40))), providers: [ATTILA], score: LEVEL_3, value: 0n })).toEqual({ risk: 'high', row: 'no-fit' })
    expect(risk([])).toEqual({ risk: 'high', row: 'nobody-explains' })
  })

  it('leaves a risk above High as Orivon\'s own reading set it', () => {
    expect(risk([provider('Attila', unflagged)], {}, 'severe')).toEqual({ risk: 'severe', row: 'floor' })
  })
})

const FACTS: ConfirmFacts = {
  headline: 'Contract call (unknown function 0x787c7cf2)',
  rows: [{ label: 'Network', value: 'Ethereum (1)' }, { label: 'To', value: REGISTRAR }, { label: 'Fee', value: 'up to 0.0004 ETH' }, { label: 'Nonce', value: '9' }, { label: 'Data', value: '164 bytes' }],
  chips: [{ kind: 'caution', text: 'The network fee is very high' }]
}

describe('the facts of a call once its words are known', () => {
  it('takes the title from the call\'s address and drops the row that counted its bytes, which the values now state', () => {
    const words = wordsFor(input([provider('Attila', REGISTER)]))
    const facts = applyWords(FACTS, words)
    expect(facts.headline).toBe('Contract call to 0x2726...6Cb4')
    expect(facts.rows.map((row) => row.label)).toEqual(['Network', 'To', 'Fee', 'Nonce'])
    expect(facts.chips).toEqual(FACTS.chips)
  })

  it('leaves the title and the rows of a call the browser already read as they are, when asked to', () => {
    const words = wordsFor(input([provider('Attila', REGISTER)]))
    expect(words.kind).toBe('explained')
    expect(applyWords(FACTS, words, true)).toBe(FACTS)
    expect(applyWords(FACTS, { kind: 'plain', why: 'disagree', chip: DISAGREE_CHIP }, true).chips).toEqual([...FACTS.chips, { kind: 'caution', text: DISAGREE_CHIP }])
  })

  it('leaves the facts as they are when no provider explains the call', () => {
    expect(applyWords(FACTS, { kind: 'plain', why: 'none' })).toBe(FACTS)
  })

  it('adds the caution to the facts it leaves as they are', () => {
    const facts = applyWords(FACTS, { kind: 'plain', why: 'disagree', chip: DISAGREE_CHIP })
    expect(facts.headline).toBe(FACTS.headline)
    expect(facts.rows).toEqual(FACTS.rows)
    expect(facts.chips).toEqual([...FACTS.chips, { kind: 'caution', text: DISAGREE_CHIP }])
  })

  it('keeps four chips at most, and never gives one of the request\'s own up for the caution', () => {
    const full: ConfirmFacts = { ...FACTS, chips: Array.from({ length: 4 }, (_, at) => ({ kind: 'danger' as const, text: `w${at.toString()}` })) }
    const facts = applyWords(full, { kind: 'plain', why: 'no-fit', reason: 'short-data', chip: 'The data does not fit the function Attila names' })
    expect(facts.chips).toEqual(full.chips)
  })

  it('gives the caution a slot ahead of the chips of an installed Crypto, however many it answered', () => {
    const theirs = Array.from({ length: 4 }, (_, at) => ({ kind: 'danger' as const, text: `theirs ${at.toString()}`, quoted: true as const }))
    const facts = applyWords({ ...FACTS, chips: [{ kind: 'caution', text: 'mine' }, ...theirs] }, { kind: 'plain', why: 'disagree', chip: DISAGREE_CHIP })
    expect(facts.chips).toEqual([{ kind: 'caution', text: 'mine' }, { kind: 'caution', text: DISAGREE_CHIP }, theirs[0], theirs[1]])
  })

  it('writes the title of a call it explains as the browser\'s own, so a Crypto\'s title it replaced is never drawn as the Crypto\'s quote', () => {
    const words = wordsFor(input([provider('Attila', REGISTER)]))
    expect(applyWords(FACTS, words).shellHeadline).toBe(true)
    expect(applyWords(FACTS, words, true)).not.toHaveProperty('shellHeadline')
    expect(applyWords(FACTS, { kind: 'plain', why: 'none' })).not.toHaveProperty('shellHeadline')
  })
})

const wire = (name: string): string => `0x${[...name.split('.').flatMap((label) => [Buffer.from(label).length.toString(16).padStart(2, '0'), Buffer.from(label).toString('hex')]), '00'].join('')}`
const hex = (data: Uint8Array): `0x${string}` => `0x${Buffer.from(data).toString('hex')}`

describe('a call that holds nested calls, and names it shows', () => {
  const entry = (signature: string, params: readonly string[], does: string, over: Record<string, unknown> = {}): ScoreFunction => {
    const read = readFunctions([{ selector: toFunctionSelector(signature), signature, params, does, movesValue: false, grantsPower: false, ...over }])
    expect(read.skipped, signature).toEqual([])
    return read.functions[0] as ScoreFunction
  }
  const MULTICALL = entry('multicall(bytes[])', ['data'], 'Run several calls in one', { calls: 'data' })
  const SET_ADDRESS = entry('setAddress(bytes,address)', ['name', 'to'], 'Point {name} at {to}', { show: { name: 'dns-name' } })
  const SET_TEXT = entry('setText(bytes,string,string)', ['name', 'key', 'value'], 'Set {key} of {name} to {value}', { show: { name: 'dns-name' } })
  const setAddress = (name: string, to = RESOLVER): Uint8Array => bytes(encodeFunctionData({ abi: parseAbi(['function setAddress(bytes name, address to)']), args: [wire(name), to] } as never))
  const setText = (name: string, key: string, value: string): Uint8Array => bytes(encodeFunctionData({ abi: parseAbi(['function setText(bytes name, string key, string value)']), args: [wire(name), key, value] } as never))
  const multicall = (...items: Uint8Array[]): Uint8Array => bytes(encodeFunctionData({ abi: parseAbi(['function multicall(bytes[] data)']), args: [items.map(hex)] } as never))
  const both = provider('Attila', MULTICALL, SET_ADDRESS, SET_TEXT)
  const ITEMS = multicall(setAddress('alice.v1.example.eth'), setText('alice.v1.example.eth', 'url', 'https://alice.example'))
  const wordsOf = (functions: readonly ProviderFunctions[], data: Uint8Array = ITEMS) => wordsFor({ ...input(functions), data })
  const judged = (functions: readonly ProviderFunctions[], data: Uint8Array = ITEMS, over: Partial<RiskInput> = {}) => {
    const words = wordsOf(functions, data)
    return { words, risk: riskFor('high', { words, providers: [ATTILA], score: LEVEL_3, value: 0n, ...over }) }
  }

  it('draws a call that shows a name with the name in its sentence and its row', () => {
    const words = wordsOf([provider('Attila', SET_ADDRESS)], setAddress('alice.v1.example.eth'))
    expect(words.kind === 'explained' && words.explained).toMatchObject({
      sentence: [{ text: 'Point ' }, { value: 'alice.v1.example.eth' }, { text: ' at ' }, { value: '0x7099...79C8' }],
      params: [{ name: 'name', value: 'alice.v1.example.eth' }, { name: 'to', value: '0x7099...79C8' }]
    })
  })

  it('draws the sentence of the call, then the sentence of each call it makes, in order', () => {
    const words = judged([both]).words
    expect(words.kind === 'explained' && words.explained).toMatchObject({
      by: 'Attila',
      signature: 'multicall(data)',
      sentence: [{ text: 'Run several calls in one' }],
      params: [{ name: 'data', value: '2 items' }],
      items: {
        sentences: [
          [{ text: 'Point ' }, { value: 'alice.v1.example.eth' }, { text: ' at ' }, { value: '0x7099...79C8' }],
          [{ text: 'Set ' }, { value: 'url' }, { text: ' of ' }, { value: 'alice.v1.example.eth' }, { text: ' to ' }, { value: 'https://alice.example' }]
        ],
        more: 0
      }
    })
  })

  it('draws the sentences of the first three calls and counts the rest', () => {
    const five = multicall(...Array.from({ length: 5 }, (_, at) => setAddress(`n${at.toString()}.example.eth`)))
    const words = judged([both], five).words
    expect(words.kind === 'explained' && words.explained.items?.sentences).toHaveLength(3)
    expect(words.kind === 'explained' && words.explained.items?.more).toBe(2)
    expect(words.kind === 'explained' && words.explained.params).toEqual([{ name: 'data', value: '5 items' }])
    expect(sayWords(words, ROW)).toBe('[sheet-words] explained by Attila; 5 items; risk low by agreed')
  })

  it('has no items for a call that makes none, and counts none in the log line', () => {
    const plain = wordsFor(input([provider('Attila', REGISTER)]))
    expect(plain.kind === 'explained' && plain.explained.items).toBeUndefined()
    expect(sayWords(plain, ROW)).toBe('[sheet-words] explained by Attila; risk low by agreed')
    expect(sayWords(judged([both], multicall(setAddress('a.eth'))).words, ROW)).toBe('[sheet-words] explained by Attila; 1 item; risk low by agreed')
    expect(sayWords(judged([both], multicall()).words, ROW)).toBe('[sheet-words] explained by Attila; 0 items; risk low by agreed')
  })

  it('is Low when every call it makes is explained and nothing is flagged, at level 3', () => {
    expect(judged([both]).risk).toEqual({ risk: 'low', row: 'agreed' })
  })

  it('is Medium when one call it makes is flagged, whichever the flag, and shows the flag on the block', () => {
    const grants = entry('setText(bytes,string,string)', ['name', 'key', 'value'], 'Set {key} of {name} to {value}', { show: { name: 'dns-name' }, grantsPower: true })
    const flagged = judged([provider('Attila', MULTICALL, SET_ADDRESS, grants)])
    expect(flagged.risk).toEqual({ risk: 'medium', row: 'flag' })
    expect(flagged.words.kind === 'explained' && [flagged.words.explained.movesValue, flagged.words.explained.grantsPower]).toEqual([false, true])
    const moves = entry('setAddress(bytes,address)', ['name', 'to'], 'Point {name} at {to}', { show: { name: 'dns-name' }, movesValue: true })
    expect(judged([provider('Attila', MULTICALL, moves, SET_TEXT)]).risk).toEqual({ risk: 'medium', row: 'flag' })
  })

  it('is Medium when the call it makes holds a key this client does not know, though the outer function holds none', () => {
    const odd = entry('setAddress(bytes,address)', ['name', 'to'], 'Point {name} at {to}', { show: { name: 'dns-name' }, danger: true })
    expect(odd.unknownKey).toBe(true)
    expect(judged([provider('Attila', MULTICALL, odd, SET_TEXT)]).risk).toEqual({ risk: 'medium', row: 'unknown-key' })
  })

  it('is High, with no words, when one call it makes is explained by no provider', () => {
    const lone = provider('Attila', MULTICALL, SET_ADDRESS)
    const { words, risk } = judged([lone])
    expect(words).toEqual({ kind: 'plain', why: 'no-fit', reason: 'item-unexplained', chip: 'The data does not fit the function Attila names' })
    expect(risk).toEqual({ risk: 'high', row: 'no-fit' })
  })

  it('has no words when providers name different signatures for a call it makes', () => {
    const other: ScoreFunction = { ...SET_ADDRESS, signature: 'setAddress(bytes,address,address)', params: ['name', 'to', 'x'] }
    const { words, risk } = judged([both, provider('Kann', MULTICALL, other, SET_TEXT)], ITEMS, { providers: [ATTILA, says('Kann', { level: 3 })] })
    expect(words).toEqual({ kind: 'plain', why: 'disagree', chip: DISAGREE_CHIP })
    expect(risk).toEqual({ risk: 'high', row: 'disagree' })
  })

  it('has no words when a call it makes does not decode, whether its data or its name is wrong', () => {
    const short = bytes(`${SET_ADDRESS.selector}${'00'.repeat(20)}`)
    expect(wordsOf([both], multicall(short))).toMatchObject({ kind: 'plain', why: 'no-fit', reason: 'short-data' })
    const badName = bytes(encodeFunctionData({ abi: parseAbi(['function setAddress(bytes name, address to)']), args: ['0x05616c696365', RESOLVER] } as never))
    expect(wordsOf([both], multicall(badName))).toMatchObject({ kind: 'plain', why: 'no-fit', reason: 'dns-name' })
    expect(judged([both], multicall(badName)).risk).toEqual({ risk: 'high', row: 'no-fit' })
  })

  it('has no words when a call it makes is shorter than a selector', () => {
    expect(wordsOf([both], multicall(Uint8Array.of(1, 2, 3)))).toMatchObject({ kind: 'plain', why: 'no-fit', reason: 'item-short' })
    expect(wordsOf([both], multicall(new Uint8Array(0)))).toMatchObject({ kind: 'plain', why: 'no-fit', reason: 'item-short' })
  })

  it('has no words when a call it makes holds calls itself, to any depth', () => {
    const inner = multicall(setAddress('a.eth'))
    expect(wordsOf([both], multicall(inner))).toMatchObject({ kind: 'plain', why: 'no-fit', reason: 'item-nested' })
    expect(wordsOf([both], multicall(setAddress('a.eth'), inner))).toMatchObject({ kind: 'plain', why: 'no-fit', reason: 'item-nested' })
  })

  it('counts the providers that explain it as the fewest that explain the function and every call it makes', () => {
    const outerOnly = provider('Kann', MULTICALL)
    expect(wordsOf([both, outerOnly])).toMatchObject({ kind: 'explained', explainers: 1 })
    expect(wordsOf([both, provider('Kann', MULTICALL, SET_ADDRESS, SET_TEXT)])).toMatchObject({ kind: 'explained', explainers: 2 })
    const kann = says('Kann', { level: 3 })
    expect(judged([both, outerOnly], ITEMS, { providers: [ATTILA, kann] }).risk).toEqual({ risk: 'high', row: 'some-silent' })
    expect(judged([both, provider('Kann', MULTICALL, SET_ADDRESS, SET_TEXT)], ITEMS, { providers: [ATTILA, kann] }).risk).toEqual({ risk: 'low', row: 'agreed' })
  })

  it('takes the words of a call it makes from the provider the block names, never from another', () => {
    const worded = (does: string): ScoreFunction => ({ ...SET_ADDRESS, does })
    const named = provider('Kann', MULTICALL, worded('Kann says {name}'))
    const first = provider('Attila', worded('Attila says {name}'), SET_TEXT)
    const picked = wordsOf([first, named], multicall(setAddress('a.eth')))
    expect(picked).toMatchObject({ kind: 'explained', explained: { by: 'Kann', items: { sentences: [[{ text: 'Kann says ' }, { value: 'a.eth' }]] } } })
    expect(wordsOf([provider('Attila', MULTICALL), provider('Kann', SET_ADDRESS)], multicall(setAddress('a.eth')))).toMatchObject({ kind: 'plain', why: 'no-fit', reason: 'item-unexplained' })
  })

  it('draws the name of an item as site text', () => {
    const words = judged([both], multicall(setAddress('a\u202eb.eth'))).words
    expect(words.kind === 'explained' && words.explained.items?.sentences[0]).toContainEqual({ value: 'a\\u{202e}b.eth' })
  })
})
