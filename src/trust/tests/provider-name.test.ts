import { describe, expect, it } from 'vitest'
import { MAX_PROVIDER_NAME, MAX_QUALIFIED_NAME, QUALIFIER, providerLine, providerNameShown, splitQualifier } from '../provider-name.js'
import { drawnAs, reservedWordsIn } from '../reserved-words.js'

const QUALIFIED = (name: string): string => `${name} (as it names itself)`

describe('providerNameShown', () => {
  it('leaves a name that is nobody else\'s as the provider gave it', () => {
    expect(providerNameShown('Attila', [])).toBe('Attila')
    expect(providerNameShown('Kann', ['Attila'])).toBe('Kann')
    expect(providerNameShown('Web3 Scores', ['Attila', 'Kann'])).toBe('Web3 Scores')
    expect(providerNameShown('Attila', ['Attila Mirror'])).toBe('Attila')
  })

  it.each(['Orivon', 'ORIVON', 'orivon', 'Or ivon', 'O-rivon', '0rivon', 'Оrivon', 'Orіvon', 'Orivon Security', 'The Orivon team', 'Or1von', 'Or|von', 'Orlvon', 'ORlVON', 'Ｏｒｉｖｏｎ'])('says a provider called %j names itself', (name) => {
    expect(providerNameShown(name, [])).toBe(QUALIFIED(name))
  })

  it.each(['Attila', 'attila', 'ATTILA', 'Att ila', 'Att-ila', 'Аttila', 'Atti1a', 'AttiIa', 'Att1la', 'Attlla', 'ATTlLA'])('says a second provider called %j names itself while Attila is on', (name) => {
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
    ['seven variation selectors, each beside a Braille blank', `Orivon${'\u2800\ufe0f'.repeat(7)}`],
    ['forty supplement selectors, each beside a Braille blank', `Orivon${'\u2800\u{e0100}'.repeat(40)}`],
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

describe('providerNameShown, a name that carries a symbol or a number sign after another provider\'s', () => {
  it.each(['Attila\u2122', 'ATTILA\u2122', 'Attila\u2120', 'Attila\u00b9', 'Attila\u00b2', 'Attila\u00ae', 'Attila \u2122', 'Attila\u2605', 'Attila\u2713'])('says a second provider called %j names itself while Attila is on', (name) => {
    expect(providerNameShown(name, ['Attila'])).toBe(QUALIFIED(name))
  })

  it('reads the other provider\'s name the same way, so a symbol on either side makes no second name', () => {
    expect(providerNameShown('Attila', ['Attila\u2122'])).toBe(QUALIFIED('Attila'))
    expect(providerNameShown('Attila\u00b2', ['Attila\u2122'])).toBe(QUALIFIED('Attila\u00b2'))
  })

  it('still reads "Web\u00b3" as web3 in the words a label may not spell, since only the claim reading drops the symbol', () => {
    expect(drawnAs('Web\u00b3')).toContain('web3')
    expect(reservedWordsIn('Web\u00b3')).toContain('web3')
  })
})

describe('providerNameShown, a name that holds another provider\'s name', () => {
  it.each(['Attila Official', 'Official Attila', 'The Attila Team', 'Attila-Mirror', 'AttilaScores', 'Att ila Official'])('says %j names itself while Attila is on', (name) => {
    expect(providerNameShown(name, ['Attila'])).toBe(QUALIFIED(name))
  })

  it('judges a name that holds the other\'s letters inside a longer word as a claim too, because the name draws them in a row', () => {
    expect(providerNameShown('Attil\u00e1s Ratings', ['Attila'])).toBe(QUALIFIED('Attil\u00e1s Ratings'))
  })

  it('does not hold a provider\'s name of fewer than four letters against every name that has them in a row', () => {
    expect(providerNameShown('Attila', ['Att'])).toBe('Attila')
    expect(providerNameShown('Kite Scores', ['Kit'])).toBe('Kite Scores')
    expect(providerNameShown('Kite', ['Attila'])).toBe('Kite')
    expect(providerNameShown('Kite', ['Kit'])).toBe('Kite')
  })

  it('still takes a short name that draws as the other\'s whole name for the same name', () => {
    expect(providerNameShown('Kit', ['KIT'])).toBe(QUALIFIED('Kit'))
    expect(providerNameShown('Att', ['att'])).toBe(QUALIFIED('Att'))
  })

  it('does not hold a name against itself when the provider is the only one on', () => {
    expect(providerNameShown('Attila Official', [])).toBe('Attila Official')
  })
})

describe('providerNameShown, a run of combining marks', () => {
  it('keeps three variation selectors of a run, which draw nothing alone, and spells them', () => {
    expect(providerNameShown(`Orivon${'\ufe0f'.repeat(40)}`, [])).toBe(QUALIFIED(`Orivon${'\\u{fe0f}'.repeat(3)}`))
    expect(providerNameShown(`Orivon${'\u{e0100}'.repeat(40)}`, [])).toBe(QUALIFIED(`Orivon${'\\u{e0100}'.repeat(3)}`))
  })


  it('keeps three of them, as the confirmation sheet does, so a run of thirty-two draws nothing wide', () => {
    const shown = providerNameShown(`Orivona${'\u0316'.repeat(32)}`, [])
    expect(shown).toBe(QUALIFIED(`Orivona${'\u0316'.repeat(3)}`))
  })

  it('leaves a run of three, which a real name can hold, as it is', () => {
    expect(providerNameShown(`Orivona${'\u0316'.repeat(3)}`, [])).toBe(QUALIFIED(`Orivona${'\u0316'.repeat(3)}`))
  })
})

describe('providerLine', () => {
  it('writes a name on one line, within the room, with a hidden character spelled and a run of combining marks cut to three', () => {
    expect(providerLine(`Kann${'\u0316'.repeat(40)}`, 60)).toBe(`Kann${'\u0316'.repeat(3)}`)
    expect(providerLine('Kann\u2800', 60)).toBe('Kann\\u{2800}')
    expect(providerLine('A  \n B', 60)).toBe('A B')
  })

  it('cuts on the drawn form with the cut mark and never inside a spelling', () => {
    const cut = providerLine(`Attila${'\ufe00'.repeat(34)}Evil`, 8)
    expect(cut).not.toMatch(/\\(?:u(?:\{[0-9a-f]*)?)?\.\.\.$/)
    expect(cut.endsWith('...')).toBe(true)
  })

  it('may take no room limit, for the whole name on one line', () => {
    expect(providerLine('x'.repeat(200), Number.POSITIVE_INFINITY)).toBe('x'.repeat(200))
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
