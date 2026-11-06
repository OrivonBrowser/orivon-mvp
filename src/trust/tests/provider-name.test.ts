import { describe, expect, it } from 'vitest'
import { MAX_PROVIDER_NAME, providerNameShown } from '../provider-name.js'

const QUALIFIED = (name: string): string => `${name} (as it names itself)`

describe('providerNameShown', () => {
  it('leaves a name that is nobody else\'s as the provider gave it', () => {
    expect(providerNameShown('Attila', [])).toBe('Attila')
    expect(providerNameShown('Kann', ['Attila'])).toBe('Kann')
    expect(providerNameShown('Web3 Scores', ['Attila', 'Kann'])).toBe('Web3 Scores')
    expect(providerNameShown('Attila', ['Attila Mirror'])).toBe('Attila')
  })

  it.each(['Orivon', 'ORIVON', 'orivon', 'Or ivon', 'O-rivon', '0rivon', 'Оrivon', 'Orіvon', 'Orivon Security', 'The Orivon team', 'Ｏｒｉｖｏｎ'])('says a provider called %j names itself', (name) => {
    expect(providerNameShown(name, [])).toBe(QUALIFIED(name))
  })

  it.each(['Attila', 'attila', 'ATTILA', 'Att ila', 'Att-ila', 'Аttila', 'Atti1a', 'AttiIa'])('says a second provider called %j names itself while Attila is on', (name) => {
    expect(providerNameShown(name, ['Attila'])).toBe(QUALIFIED(name))
  })

  it('writes a name padded with blanks without them before the qualifier', () => {
    expect(providerNameShown(' Attila ', ['Attila'])).toBe(QUALIFIED('Attila'))
  })

  it('compares with every other provider that is on, not only the first', () => {
    expect(providerNameShown('Kann', ['Attila', 'Kann'])).toBe(QUALIFIED('Kann'))
  })

  it('keeps a qualified name within the longest a provider may give itself', () => {
    const long = `Orivon${'x'.repeat(MAX_PROVIDER_NAME - 6)}`
    expect(Array.from(long)).toHaveLength(MAX_PROVIDER_NAME)
    const shown = providerNameShown(long, [])
    expect(Array.from(shown).length).toBeLessThanOrEqual(MAX_PROVIDER_NAME)
    expect(shown.endsWith(' (as it names itself)')).toBe(true)
    expect(shown.startsWith('Orivonxxx')).toBe(true)
  })

  it('does not take two names that draw nothing for the same name', () => {
    expect(providerNameShown('★', ['☆'])).toBe('★')
  })
})

describe('providerNameShown, a name that holds a pair of characters that draw as one', () => {
  it('still finds the browser\'s name when a pair spans the word boundary or a neighbouring letter', () => {
    for (const name of ['Official Orivon', 'Real Orivon', 'Global Orivon', 'Orivon Security Team']) expect(providerNameShown(name, [])).toBe(QUALIFIED(name))
  })
})
