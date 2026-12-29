import { describe, expect, it } from 'vitest'
import { confirmedBy, pickWords } from '../pick-words.js'
import type { ProviderFunctions, Confirming } from '../pick-words.js'
import type { ScoreFunction } from '../../../../../trust/operation-functions.js'

const TRANSFER = '0xa9059cbb'
const MINT = '0x40c10f19'

const fn = (selector: string, signature: string, extra: Partial<ScoreFunction> = {}): ScoreFunction => ({
  selector, signature, params: ['to', 'amount'], does: 'Send {amount} to {to}', movesValue: false, grantsPower: false, ...extra
})
const provider = (by: string, ...functions: ScoreFunction[]): ProviderFunctions => ({ by, functions })

describe('pickWords', () => {
  it('is none when no provider lists the selector, or none lists anything', () => {
    expect(pickWords([], TRANSFER)).toEqual({ kind: 'none' })
    expect(pickWords([provider('Attila')], TRANSFER)).toEqual({ kind: 'none' })
    expect(pickWords([provider('Attila', fn(MINT, 'mint(address,uint256)'))], TRANSFER)).toEqual({ kind: 'none' })
  })

  it('gives the words of the first provider in the order that explains the selector, named', () => {
    const first = fn(TRANSFER, 'transfer(address,uint256)', { does: 'First wording' })
    const second = fn(TRANSFER, 'transfer(address,uint256)', { does: 'Second wording' })
    expect(pickWords([provider('Attila', first), provider('Kann', second)], TRANSFER)).toEqual({ kind: 'words', by: 'Attila', fn: first, explainers: 2 })
  })

  it('passes over a provider that lists other functions only', () => {
    const later = fn(TRANSFER, 'transfer(address,uint256)')
    const picked = pickWords([provider('Attila', fn(MINT, 'mint(address,uint256)')), provider('Kann', later)], TRANSFER)
    expect(picked).toEqual({ kind: 'words', by: 'Kann', fn: later, explainers: 1 })
  })

  it('does not take different wording for disagreement', () => {
    const picked = pickWords([
      provider('Attila', fn(TRANSFER, 'transfer(address,uint256)', { does: 'Send tokens', params: ['to', 'amount'] })),
      provider('Kann', fn(TRANSFER, 'transfer(address,uint256)', { does: 'Pay someone', params: ['recipient', 'value'], note: 'Different note' }))
    ], TRANSFER)
    expect(picked).toMatchObject({ kind: 'words', by: 'Attila' })
  })

  it('gives no words when providers name different signatures for the selector, whoever is first', () => {
    const attila = fn(TRANSFER, 'transfer(address,uint256)')
    const kann = fn(TRANSFER, 'transfer(address,uint128)')
    expect(pickWords([provider('Attila', attila), provider('Kann', kann)], TRANSFER)).toEqual({ kind: 'disagree' })
    expect(pickWords([provider('Kann', kann), provider('Attila', attila)], TRANSFER)).toEqual({ kind: 'disagree' })
  })

  it('finds a disagreement among three providers although the first two agree', () => {
    const same = fn(TRANSFER, 'transfer(address,uint256)')
    const picked = pickWords([provider('A', same), provider('B', same), provider('C', fn(TRANSFER, 'transfer(address,bool)'))], TRANSFER)
    expect(picked).toEqual({ kind: 'disagree' })
  })

  it('counts the providers that explain the selector, and not the ones that list other functions', () => {
    const same = fn(TRANSFER, 'transfer(address,uint256)')
    const picked = pickWords([provider('A', same), provider('B', fn(MINT, 'mint(address,uint256)')), provider('C', same), provider('D')], TRANSFER)
    expect(picked).toMatchObject({ kind: 'words', by: 'A', explainers: 2 })
  })

  it('takes the flags as the union over every provider that explains it', () => {
    const picked = pickWords([
      provider('Attila', fn(TRANSFER, 'transfer(address,uint256)', { movesValue: true })),
      provider('Kann', fn(TRANSFER, 'transfer(address,uint256)', { grantsPower: true })),
      provider('Third', fn(TRANSFER, 'transfer(address,uint256)'))
    ], TRANSFER)
    expect(picked).toMatchObject({ kind: 'words', by: 'Attila', fn: { movesValue: true, grantsPower: true } })
  })

  it('leaves the flags of a provider that does not explain the selector out of the union', () => {
    const picked = pickWords([
      provider('Attila', fn(TRANSFER, 'transfer(address,uint256)')),
      provider('Kann', fn(MINT, 'mint(address,uint256)', { movesValue: true, grantsPower: true }))
    ], TRANSFER)
    expect(picked).toMatchObject({ kind: 'words', fn: { movesValue: false, grantsPower: false } })
  })

  it('keeps the mark of a key this client does not know, from whichever provider holds it', () => {
    const picked = pickWords([
      provider('Attila', fn(TRANSFER, 'transfer(address,uint256)')),
      provider('Kann', fn(TRANSFER, 'transfer(address,uint256)', { unknownKey: true }))
    ], TRANSFER)
    expect(picked).toMatchObject({ kind: 'words', by: 'Attila', fn: { unknownKey: true } })
  })

  it('does not mark a function that no provider marked', () => {
    const picked = pickWords([provider('Attila', fn(TRANSFER, 'transfer(address,uint256)'))], TRANSFER)
    expect(picked.kind === 'words' && 'unknownKey' in picked.fn).toBe(false)
  })
})

describe('the name calls each provider confirms', () => {
  const CALL = `sha256:${'0a'.repeat(32)}`
  const OTHER = `sha256:${'f0'.repeat(32)}`
  const confirming = (by: string, ...confirms: string[]): Confirming => ({ by, says: 'judged', confirms })
  const judged = (by: string): Confirming => ({ by, says: 'judged' })
  const noScore = (by: string): Confirming => ({ by, says: 'not-judged' })
  const unreachable = (by: string): Confirming => ({ by, says: 'no-answer' })
  const pending = (by: string): Confirming => ({ by, says: 'asking' })
  const confirmation = (hash: string, ...providers: Confirming[]) => confirmedBy(hash, providers)

  it('is confirmed when the one provider the person uses lists the hash, and by whom', () => {
    expect(confirmation(CALL, confirming('Attila', OTHER, CALL))).toEqual({ kind: 'confirmed', by: ['Attila'] })
  })

  it('is confirmed only when every provider lists it, and names them in the person\'s order', () => {
    expect(confirmation(CALL, confirming('Attila', CALL), confirming('Kann', CALL, OTHER))).toEqual({ kind: 'confirmed', by: ['Attila', 'Kann'] })
    expect(confirmation(CALL, confirming('Attila', CALL), confirming('Kann', OTHER))).toEqual({ kind: 'dormant', why: 'unconfirmed' })
    expect(confirmation(CALL, confirming('Attila', CALL), judged('Kann'))).toEqual({ kind: 'dormant', why: 'unconfirmed' })
  })

  it('is unconfirmed when no provider is on, and when a provider that judged lists the hash of nothing', () => {
    expect(confirmedBy(CALL, [])).toEqual({ kind: 'dormant', why: 'unconfirmed' })
    expect(confirmation(CALL, judged('Attila'))).toEqual({ kind: 'dormant', why: 'unconfirmed' })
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
    expect(confirmedBy(CALL, [{ by: 'Attila', says: 'no-answer', confirms: [CALL] }])).toEqual({ kind: 'dormant', why: 'some-silent' })
    expect(confirmedBy(CALL.toUpperCase(), [confirming('Attila', CALL)])).toEqual({ kind: 'dormant', why: 'unconfirmed' })
  })
})
