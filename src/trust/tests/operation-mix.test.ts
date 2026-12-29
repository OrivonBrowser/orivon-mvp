import { describe, expect, it } from 'vitest'
import { confirmedBy, mixOperation, NOT_RATED } from '../operation-mix.js'
import type { ScoreFunction } from '../operation-functions.js'
import type { Evaluation, ProviderVerdict } from '../score-provider.js'

const evaluation = (level: number, privacy = false): Evaluation => ({
  id: 'caip10:eip155:1:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
  name: 'USDC',
  version: undefined,
  evaluated: '2026-10-03',
  trustlessity: { level, privacy },
  summary: undefined,
  operations: [],
  connections: [],
  evidence: [],
  names: []
})

const judged = (by: string, level: number, privacy = false, extra: Partial<Evaluation> = {}): ProviderVerdict => ({ status: 'judged', provider: { name: by, address: `https://${by}.example/score` }, evaluation: { ...evaluation(level, privacy), ...extra } })
const explaining = (selector: string): ScoreFunction => ({ selector, signature: 'transfer(address,uint256)', params: ['to', 'amount'], does: 'Send {amount} to {to}', movesValue: true, grantsPower: false })
const noScore = (by: string): ProviderVerdict => ({ status: 'no-score', provider: { name: by, address: `https://${by}.example/score` } })
const unreachable = (by: string): ProviderVerdict => ({ status: 'unreachable', address: `https://${by}.example/score`, reason: 'down' })
const pending = (by: string): ProviderVerdict => ({ status: 'pending', address: `https://${by}.example/score` })

describe('mixOperation', () => {
  it('is not rated when no provider was asked', () => {
    expect(mixOperation([], [])).toEqual(NOT_RATED)
    expect(mixOperation([{ status: 'off' }], [])).toEqual(NOT_RATED)
  })

  it('shows the level of a provider that judged, named', () => {
    const mix = mixOperation([judged('Attila', 3)], ['Attila'])
    expect(mix.shown).toEqual({ level: 3, privacy: false, by: 'Attila' })
    expect(mix.disagreeing).toEqual([])
    expect(mix.providers).toEqual([{ name: 'Attila', first: true, says: { level: 3 } }])
  })

  it('shows the first provider when the ones that judged agree', () => {
    const mix = mixOperation([judged('Attila', 4), judged('Kann', 4)], ['Attila', 'Kann'])
    expect(mix.shown).toMatchObject({ level: 4, by: 'Attila' })
    expect(mix.disagreeing).toEqual([])
  })

  it('shows the lowest level when the providers that judged disagree, and lists the others', () => {
    const mix = mixOperation([judged('Attila', 4), judged('Kann', 2), judged('Third', 5)], ['Attila', 'Kann', 'Third'])
    expect(mix.shown).toMatchObject({ level: 2, by: 'Kann' })
    expect(mix.disagreeing).toEqual([{ by: 'Attila', level: 4 }, { by: 'Third', level: 5 }])
  })

  it('shows a lower level from a later provider over the first provider\'s higher one', () => {
    expect(mixOperation([judged('Attila', 5), judged('Kann', 1)], []).shown).toMatchObject({ level: 1, by: 'Kann' })
  })

  it('names the earlier provider when two give the lowest level', () => {
    const mix = mixOperation([judged('Attila', 4), judged('Kann', 2), judged('Third', 2)], [])
    expect(mix.shown).toMatchObject({ level: 2, by: 'Kann' })
    expect(mix.disagreeing).toEqual([{ by: 'Attila', level: 4 }])
  })

  it('passes over a provider that did not answer, and lists what each said', () => {
    const mix = mixOperation([unreachable('Attila'), noScore('Kann'), pending('Third'), judged('Fourth', 3)], ['Attila-name', 'Kann-name', 'Third-name', 'Fourth-name'])
    expect(mix.shown).toEqual({ level: 3, privacy: false, by: 'Fourth' })
    expect(mix.providers).toEqual([
      { name: 'Attila-name', first: true, says: 'no-answer' },
      { name: 'Kann', first: false, says: 'not-judged' },
      { name: 'Third-name', first: false, says: 'asking' },
      { name: 'Fourth', first: false, says: { level: 3 } }
    ])
  })

  it('is not rated when none answered, and still lists every provider asked', () => {
    const mix = mixOperation([noScore('Attila'), unreachable('Kann'), pending('Third')], ['Attila', 'Kann', 'Third'])
    expect(mix.shown).toBeNull()
    expect(mix.disagreeing).toEqual([])
    expect(mix.providers.map((row) => row.says)).toEqual(['not-judged', 'no-answer', 'asking'])
  })

  it('claims privacy only when every provider at the shown level does', () => {
    expect(mixOperation([judged('Attila', 4, true)], []).shown?.privacy).toBe(true)
    expect(mixOperation([judged('Attila', 4, true), judged('Kann', 4, false)], []).shown?.privacy).toBe(false)
    expect(mixOperation([judged('Attila', 5, true), judged('Kann', 4, false)], []).shown).toMatchObject({ level: 4, privacy: false })
    expect(mixOperation([judged('Attila', 4, false), judged('Kann', 5, true)], []).shown?.privacy).toBe(false)
  })

  it('carries the functions each provider that judged the contract explains, in the order of the providers', () => {
    const mix = mixOperation([judged('Attila', 3, false, { functions: [explaining('0xa9059cbb')] }), judged('Kann', 2), judged('Third', 4, false, { functions: [explaining('0x40c10f19')] })], [])
    expect(mix.functions).toEqual([{ by: 'Attila', functions: [explaining('0xa9059cbb')] }, { by: 'Third', functions: [explaining('0x40c10f19')] }])
  })

  it('carries no functions of a provider that did not judge the contract, or that lists none', () => {
    expect(mixOperation([noScore('Attila'), unreachable('Kann'), pending('Third'), judged('Fourth', 3)], []).functions).toEqual([])
    expect(NOT_RATED.functions).toEqual([])
  })

  it('names the contract as the first provider in the order that judged it calls it', () => {
    const mix = mixOperation([noScore('Attila'), judged('Kann', 4, false, { name: 'Registrar' }), judged('Third', 1, false, { name: 'Other name' })], [])
    expect(mix.named).toEqual({ name: 'Registrar', by: 'Kann' })
    expect(mixOperation([noScore('Attila')], []).named).toBeNull()
    expect(NOT_RATED.named).toBeNull()
  })
})

describe('the name calls each provider confirms', () => {
  const CALL = `sha256:${'0a'.repeat(32)}`
  const OTHER = `sha256:${'f0'.repeat(32)}`
  const confirming = (by: string, ...nameCalls: string[]): ProviderVerdict => judged(by, 3, false, { nameCalls })
  const confirmation = (hash: string, ...verdicts: ProviderVerdict[]) => confirmedBy(hash, mixOperation(verdicts, []).providers)

  it('carries the hashes a provider that judged the contract lists on its row, and nothing on a row that lists none', () => {
    const mix = mixOperation([confirming('Attila', CALL, OTHER), judged('Kann', 3), noScore('Third')], [])
    expect(mix.providers).toEqual([
      { name: 'Attila', first: true, says: { level: 3 }, nameCalls: [CALL, OTHER] },
      { name: 'Kann', first: false, says: { level: 3 } },
      { name: 'Third', first: false, says: 'not-judged' }
    ])
  })

  it('leaves the level, the functions and who is named exactly as they are without the list', () => {
    const functions = [explaining('0xa9059cbb')]
    const plain = mixOperation([judged('Attila', 2, false, { functions }), judged('Kann', 4)], [])
    const listed = mixOperation([judged('Attila', 2, false, { functions, nameCalls: [CALL] }), judged('Kann', 4, false, { nameCalls: [OTHER] })], [])
    expect({ ...listed, providers: [] }).toEqual({ ...plain, providers: [] })
    expect(listed.providers.map((row) => row.says)).toEqual(plain.providers.map((row) => row.says))
  })

  it('is confirmed when the one provider the person uses lists the hash, and by whom', () => {
    expect(confirmation(CALL, confirming('Attila', OTHER, CALL))).toEqual({ kind: 'confirmed', by: ['Attila'] })
  })

  it('is confirmed only when every provider lists it, and names them in the person\'s order', () => {
    expect(confirmation(CALL, confirming('Attila', CALL), confirming('Kann', CALL, OTHER))).toEqual({ kind: 'confirmed', by: ['Attila', 'Kann'] })
    expect(confirmation(CALL, confirming('Attila', CALL), confirming('Kann', OTHER))).toEqual({ kind: 'dormant', why: 'unconfirmed' })
    expect(confirmation(CALL, confirming('Attila', CALL), judged('Kann', 3))).toEqual({ kind: 'dormant', why: 'unconfirmed' })
  })

  it('is unconfirmed when no provider is on, and when a provider that judged lists the hash of nothing', () => {
    expect(confirmedBy(CALL, [])).toEqual({ kind: 'dormant', why: 'unconfirmed' })
    expect(confirmation(CALL, judged('Attila', 5))).toEqual({ kind: 'dormant', why: 'unconfirmed' })
    expect(confirmation(CALL, confirming('Attila', OTHER))).toEqual({ kind: 'dormant', why: 'unconfirmed' })
  })

  it('is some-silent when a provider has no score for the contract or did not answer, however many others confirm', () => {
    expect(confirmation(CALL, confirming('Attila', CALL), noScore('Kann'))).toEqual({ kind: 'dormant', why: 'some-silent' })
    expect(confirmation(CALL, confirming('Attila', CALL), unreachable('Kann'))).toEqual({ kind: 'dormant', why: 'some-silent' })
    expect(confirmation(CALL, noScore('Attila'))).toEqual({ kind: 'dormant', why: 'some-silent' })
  })

  it('is pending while a provider is still being asked, and unconfirmed rather than pending once one that judged has refused', () => {
    expect(confirmation(CALL, confirming('Attila', CALL), pending('Kann'))).toEqual({ kind: 'dormant', why: 'pending' })
    expect(confirmation(CALL, pending('Attila'), unreachable('Kann'))).toEqual({ kind: 'dormant', why: 'pending' })
    expect(confirmation(CALL, confirming('Attila', OTHER), pending('Kann'))).toEqual({ kind: 'dormant', why: 'unconfirmed' })
  })

  it('never reads a list a provider that did not judge could carry, and a hash that is not in the form is never listed', () => {
    const row = (nameCalls: readonly string[]) => [{ name: 'Attila', first: true, says: 'no-answer' as const, nameCalls }]
    expect(confirmedBy(CALL, row([CALL]))).toEqual({ kind: 'dormant', why: 'some-silent' })
    expect(confirmedBy(CALL.toUpperCase(), [{ name: 'Attila', first: true, says: { level: 3 }, nameCalls: [CALL] }])).toEqual({ kind: 'dormant', why: 'unconfirmed' })
  })
})
