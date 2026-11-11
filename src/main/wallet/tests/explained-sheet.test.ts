import { encodeFunctionData, parseAbi, toFunctionSelector } from 'viem'
import { describe, expect, it } from 'vitest'
import type { ProviderFunctions } from '../../../trust/operation-explain.js'
import type { ScoreFunction } from '../../../trust/operation-functions.js'
import { MAX_CHIP } from '../../shell/confirm-sheet/confirm-spec.js'
import type { ConfirmFacts } from '../../shell/confirm-sheet/confirm-spec.js'
import { applyWords, DISAGREE_CHIP, sayWords, wordsFor } from '../explained-sheet.js'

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

describe('the line the sheet leaves in the log', () => {
  it('says which provider explained', () => {
    expect(sayWords(wordsFor(input([provider('Attila', REGISTER)])))).toBe('[sheet-words] explained by Attila')
  })

  it('says why none did, in fixed words', () => {
    expect(sayWords({ kind: 'plain', why: 'none' })).toBe('[sheet-words] not explained: none')
    expect(sayWords({ kind: 'plain', why: 'disagree', chip: DISAGREE_CHIP })).toBe('[sheet-words] not explained: disagree')
    expect(sayWords({ kind: 'plain', why: 'no-fit', reason: 'dirty-address', chip: 'x' })).toBe('[sheet-words] not explained: no-fit (dirty-address)')
  })

  it('holds no address, selector or value of the request', () => {
    const lines = [
      sayWords(wordsFor(input([provider('Attila', REGISTER)]))),
      sayWords(wordsFor(input([provider('Attila', REGISTER)], REGISTER_DATA.subarray(0, 40)))),
      sayWords(wordsFor(input([provider('Attila', REGISTER), provider('Kann', { ...REGISTER, signature: 'register(string,address,address,bytes31)' })]))),
      sayWords(wordsFor(input([])))
    ]
    for (const line of lines) {
      for (const secret of [REGISTRAR, REGISTRAR.toLowerCase(), OWNER, 'qaregister', REGISTER.selector, SECRET, SIGNATURE]) expect(line.toLowerCase()).not.toContain(secret.toLowerCase())
    }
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
