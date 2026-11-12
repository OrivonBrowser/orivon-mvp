import { describe, expect, it } from 'vitest'
import { pickWords } from '../operation-explain.js'
import type { ProviderFunctions } from '../operation-explain.js'
import type { ScoreFunction } from '../operation-functions.js'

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
