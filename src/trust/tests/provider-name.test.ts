import { describe, expect, it } from 'vitest'
import { MAX_PROVIDER_NAME, MAX_QUALIFIED_NAME, QUALIFIER, providerNameShown, splitQualifier } from '../provider-name.js'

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

  it.each([
    ['seven Braille blanks', `Orivon${'\u2800'.repeat(7)}`],
    ['seven variation selectors', `Orivon${'\ufe0f'.repeat(7)}`],
    ['forty supplement selectors', `Orivon${'\u{e0100}'.repeat(40)}`],
    ['a plain name of seventy characters', `Orivon${'x'.repeat(64)}`]
  ])('writes %s as drawn, within the cap of the smallest reader, with the qualifier whole and a cut mark', (_what, name) => {
    const shown = providerNameShown(name, [])
    expect(shown.endsWith(QUALIFIER)).toBe(true)
    expect(shown.length).toBeLessThanOrEqual(MAX_QUALIFIED_NAME)
    expect(shown.slice(0, -QUALIFIER.length).endsWith('...')).toBe(true)
    expect(shown).not.toMatch(/\\(?:u(?:\{[0-9a-f]*)?)?\.\.\./)
    expect(shown.startsWith('Orivon')).toBe(true)
  })

  it('counts a run of white space as one space, so a name padded to be cut short keeps the words that follow the padding', () => {
    expect(providerNameShown(`Orivon${' '.repeat(60)}Evil Labs`, [])).toBe(QUALIFIED('Orivon Evil Labs'))
    expect(providerNameShown(`Orivon${'\u00a0\t '.repeat(30)}Evil Labs`, [])).toBe(QUALIFIED('Orivon Evil Labs'))
    const long = providerNameShown(`Orivon${' '.repeat(5)}${'x'.repeat(60)}`, [])
    expect(long).toBe(`Orivon ${'x'.repeat(29)}...${QUALIFIER}`)
    expect(long.length).toBeLessThanOrEqual(MAX_QUALIFIED_NAME)
  })

  it('keeps a name that fits in the room as drawn, with a blank-drawing character spelled and no cut mark', () => {
    expect(providerNameShown('Orivon\u2800', [])).toBe(`Orivon\\u{2800}${QUALIFIER}`)
    const fits = `Orivon${'x'.repeat(MAX_QUALIFIED_NAME - QUALIFIER.length - 6)}`
    expect(providerNameShown(fits, [])).toBe(`${fits}${QUALIFIER}`)
    expect(providerNameShown(`${fits}x`, []).length).toBeLessThanOrEqual(MAX_QUALIFIED_NAME)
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

describe('splitQualifier', () => {
  it('cuts a line at the qualifier of a provider\'s name, the space that opens it staying with the name', () => {
    expect(splitQualifier('L4 \u00b7 Orivon Labs (as it names itself)')).toEqual({ before: 'L4 \u00b7 Orivon Labs ', qualifier: '(as it names itself)' })
  })

  it('keeps what follows the qualifier on the line with it, so a closing bracket never starts a line of its own', () => {
    expect(splitQualifier('Operation L4 (Orivon (as it names itself))')).toEqual({ before: 'Operation L4 (Orivon ', qualifier: '(as it names itself))' })
  })

  it('finds the qualifier providerNameShown writes, however the name before it is made', () => {
    const shown = providerNameShown(`Orivon${'\u2800'.repeat(3)} \u2015`, [])
    expect(splitQualifier(`L4 \u00b7 ${shown}`)?.qualifier).toBe('(as it names itself)')
  })

  it('says nothing of a line with no qualifier', () => {
    expect(splitQualifier('L4 \u00b7 Attila')).toBeUndefined()
    expect(splitQualifier('Not rated')).toBeUndefined()
  })
})
