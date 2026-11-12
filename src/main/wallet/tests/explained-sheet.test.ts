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
})

describe('the risk of a call whose provider entry holds nested calls or a shown name', () => {
  const MULTICALL = { selector: toFunctionSelector('multicall(bytes[])'), signature: 'multicall(bytes[])', params: ['data'], does: 'Run several calls in one', movesValue: false, grantsPower: false, calls: 'data' }
  const MULTICALL_DATA = bytes(encodeFunctionData({ abi: parseAbi(['function multicall(bytes[] data)']), args: [[`0x${Buffer.from(REGISTER_DATA).toString('hex')}`]] } as never))
  const NAMED = { selector: toFunctionSelector('setName(bytes,address)'), signature: 'setName(bytes,address)', params: ['name', 'owner'], does: 'Give {name} to {owner}', movesValue: false, grantsPower: false, show: { name: 'dns-name' } }
  const NAMED_DATA = bytes(encodeFunctionData({ abi: parseAbi(['function setName(bytes name, address owner)']), args: ['0x03626172007f', OWNER] } as never))

  const judged = (entry: unknown, data: Uint8Array) => {
    const read = readFunctions([entry])
    expect(read.skipped).toEqual([])
    const words = wordsFor({ ...input([provider('Attila', ...read.functions)]), data })
    return { words, risk: riskFor('high', { words, providers: [ATTILA], score: LEVEL_3, value: 0n }) }
  }

  it('is Medium and never Low for an explained multicall nothing flags at level 3, because its items are not decoded', () => {
    const { words, risk } = judged(MULTICALL, MULTICALL_DATA)
    expect(words.kind).toBe('explained')
    expect(risk).toEqual({ risk: 'medium', row: 'unknown-key' })
  })

  it('is High for a call whose sentence names a `bytes` parameter, which reads as unexplained', () => {
    const { words, risk } = judged(NAMED, NAMED_DATA)
    expect(words).toMatchObject({ kind: 'plain', why: 'no-fit', reason: 'placeholder-type' })
    expect(risk).toEqual({ risk: 'high', row: 'no-fit' })
  })
})
