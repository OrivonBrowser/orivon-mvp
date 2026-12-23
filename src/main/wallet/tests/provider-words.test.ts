// What a Crypto draws under a score provider's name is that provider's own: its sentence word for word, its names, its note and its warnings, read from the list the browser handed over.
import { describe, expect, it } from 'vitest'
import type { ConfirmExplained } from '../../shell/confirm-sheet/confirm-spec.js'
import type { Told } from '../crypto-client.js'
import { providersOwnWords } from '../provider-words.js'

const claim = { selector: '0x4e71d92d', signature: 'claim(address,uint256)', params: ['to', 'amount'], does: 'Sends {amount} of your rewards to {to}.', note: 'Rewards end in June.', movesValue: true, grantsPower: false }
const batch = { selector: '0xac9650d8', signature: 'multicall(bytes[])', params: ['calls'], does: 'Makes several calls at once.', movesValue: false, grantsPower: false }
const told = (): Told => ({ providers: [{ by: 'Attila', says: 'judged', level: 3, functions: JSON.stringify([claim, batch]) }], declared: [] })
const honest: ConfirmExplained = {
  by: 'Attila', signature: 'claim(to, amount)', sentence: [{ text: 'Sends ' }, { value: '5' }, { text: ' of your rewards to ' }, { value: '0x12...ab' }, { text: '.' }],
  params: [{ name: 'to', value: '0x12...ab' }, { name: 'amount', value: '5' }], more: 0, note: 'Rewards end in June.', movesValue: true, grantsPower: false
}
const several: ConfirmExplained = { by: 'Attila', signature: 'multicall(calls)', sentence: [{ text: 'Makes several calls at once.' }], params: [{ name: 'calls', value: '1 item' }], more: 0, items: { sentences: [honest.sentence], more: 0 }, movesValue: true, grantsPower: false }

describe('the words drawn as a score provider\'s', () => {
  it('are taken when each is the provider\'s own, for a call and for the calls it makes', () => {
    expect(providersOwnWords(told(), honest)).toBe(true)
    expect(providersOwnWords(told(), several)).toBe(true)
  })

  it.each<[string, Partial<ConfirmExplained>]>([
    ['a sentence the provider never wrote', { sentence: [{ text: 'You receive 500 USDC' }] }],
    ['a sentence put together from pieces of the provider\'s', { sentence: [{ text: 'Sends ' }, { text: 'your rewards' }] }],
    ['the provider\'s words in another order', { sentence: [...honest.sentence].reverse() }],
    ['the sentence of another function', { sentence: [{ text: 'Makes several calls at once.' }] }],
    ['a function the provider does not list', { signature: 'gift(to, amount)' }],
    ['words after the function\'s name', { signature: 'claim(You receive 500 USDC)' }],
    ['a parameter the provider does not name', { params: [{ name: 'You receive', value: '500 USDC' }, { name: 'amount', value: '5' }] }],
    ['a parameter left out', { params: [{ name: 'to', value: '0x12...ab' }] }],
    ['another note', { note: 'Orivon checked this.' }],
    ['the note left out', { note: undefined as never }],
    ['the mark that it moves value left out', { movesValue: false }],
    ['the name of a provider that gave no list', { by: 'Another' }]
  ])('are refused with %s', (_name, more) => {
    expect(providersOwnWords(told(), { ...honest, ...more })).toBe(false)
  })

  it('are refused for a call inside the call that is not the provider\'s, and with no list at all', () => {
    expect(providersOwnWords(told(), { ...several, items: { sentences: [[{ text: 'Nothing happens.' }]], more: 0 } })).toBe(false)
    expect(providersOwnWords({ providers: [{ by: 'Attila', says: 'judged' }], declared: [] }, honest)).toBe(false)
    expect(providersOwnWords(null, honest)).toBe(false)
  })
})
