import { describe, expect, it } from 'vitest'
import { providerNameShown } from '../provider-name.js'
import { differenceNote, mixWords, shortName } from '../mix-words.js'
import { warningFacts, warningLine, warningNote } from '../warning-words.js'
import { NO_MIX } from '../score-mix.js'
import type { Mix } from '../score-mix.js'

const mixOf = (shown: [string, number] | null, agreeing: string[], disagreeing: Array<[string, number]>): Mix =>
  ({ ...NO_MIX, shown: shown === null ? null : { by: shown[0], level: shown[1] }, agreeing, disagreeing: disagreeing.map(([by, level]) => ({ by, level })) })

describe('mixWords: what the header says beside the level', () => {
  it('says nothing for a single provider, and when no provider judged the page', () => {
    expect(mixWords(mixOf(['Attila', 4], [], []))).toBeUndefined()
    expect(mixWords(mixOf(null, [], []))).toBeUndefined()
    expect(mixWords(NO_MIX)).toBeUndefined()
  })

  it('names the provider shown and counts those that agree, for two and three providers', () => {
    expect(mixWords(mixOf(['Attila', 4], ['Kann'], []))).toEqual({ differs: false, text: 'Attila (+1 agrees)' })
    expect(mixWords(mixOf(['Attila', 4], ['Kann', 'Mira'], []))).toEqual({ differs: false, text: 'Attila (+2 agree)' })
  })

  it('counts the providers that judged another level out of all that judged, and names the level', () => {
    expect(mixWords(mixOf(['Attila', 4], [], [['Kann', 2]]))).toEqual({ differs: true, text: '1 of 2 says L2' })
    expect(mixWords(mixOf(['Attila', 4], ['Mira'], [['Kann', 2]]))).toEqual({ differs: true, text: '1 of 3 says L2' })
    expect(mixWords(mixOf(['Attila', 4], [], [['Kann', 2], ['Mira', 2]]))).toEqual({ differs: true, text: '2 of 3 say L2' })
  })

  it('lists the levels when the providers that differ judged different ones, lowest first', () => {
    expect(mixWords(mixOf(['Attila', 4], [], [['Kann', 3], ['Mira', 1]]))).toEqual({ differs: true, text: '2 of 3 say L1 or L3' })
    expect(mixWords(mixOf(['Attila', 4], [], [['Kann', 3], ['Mira', 1], ['Zed', 2]]))).toEqual({ differs: true, text: '3 of 4 say L1, L2 or L3' })
  })

  it('keeps the difference when others agree: the amber words win over the agreeing ones', () => {
    expect(mixWords(mixOf(['Attila', 4], ['Mira', 'Zed'], [['Kann', 2]]))?.differs).toBe(true)
  })

  it('cuts a long provider name to fit the popup\'s header', () => {
    expect(mixWords(mixOf(['A provider with a very long name', 4], ['Kann'], []))?.text).toBe('A provider with… (+1 agrees)')
  })
})

describe('differenceNote: what the tooltip adds after the provider that judged', () => {
  it('names each provider that judged another level, with its level', () => {
    expect(differenceNote([{ by: 'Kann', level: 2 }])).toBe('Kann says L2')
    expect(differenceNote([{ by: 'Kann', level: 2 }, { by: 'Mira', level: 1 }])).toBe('Kann says L2, Mira says L1')
  })

  it('adds nothing when no provider judged another level', () => {
    expect(differenceNote([])).toBeUndefined()
    expect(differenceNote(NO_MIX.disagreeing)).toBeUndefined()
  })

  it('cuts a very long provider name', () => {
    expect(differenceNote([{ by: 'N'.repeat(60), level: 2 }])).toBe(`${'N'.repeat(39)}… says L2`)
  })
})

describe('shortName', () => {
  it('keeps a name that fits and cuts one that does not, to the limit with the cut mark counted', () => {
    expect(shortName('Attila')).toBe('Attila')
    expect(shortName('Sixteen chars ok')).toBe('Sixteen chars ok')
    expect(shortName('Seventeen chars ok')).toBe('Seventeen chars…')
    expect(shortName('Seventeen chars ok').length).toBe(16)
    expect(shortName('A name that is long', 8)).toBe('A name …')
  })

  it('keeps the qualifier of a provider that names itself like the browser, whole where there is room and short where there is not', () => {
    const qualified = providerNameShown('Orivon Security Team', [])
    expect(shortName(qualified)).toMatch(/\(self-named\)$/)
    expect(shortName(qualified, 40)).toMatch(/\(as it names itself\)$/)
    expect(shortName(providerNameShown('Attila', ['Attila']))).toMatch(/\(self-named\)$/)
  })

  it('does not cut a character in two', () => {
    expect(shortName('\u{1F600}'.repeat(20))).toBe(`${'\u{1F600}'.repeat(15)}…`)
  })
})

describe('shortName, a name made to push its words out of the cut', () => {
  const padded = `Attila${' '.repeat(60)}Evil Labs`

  it('counts a run of white space as one space, so padding never reaches the cut', () => {
    expect(shortName(padded)).toBe('Attila Evil Labs')
    expect(shortName(padded, 40)).toBe('Attila Evil Labs')
    expect(mixWords(mixOf([padded, 4], ['Kann'], []))?.text).toBe('Attila Evil Labs (+1 agrees)')
    expect(differenceNote([{ by: padded, level: 2 }])).toBe('Attila Evil Labs says L2')
    expect(shortName(`${' '.repeat(30)}Mira${'\u00a0'.repeat(30)}`)).toBe('Mira')
  })

  it('keeps the qualifier whole after padding that the name before it was written with', () => {
    const name = `Orivon${' '.repeat(50)}Labs${' '.repeat(50)}team (as it names itself)`
    expect(shortName(name, 40)).toBe('Orivon Labs team (as it names itself)')
    expect(shortName(name)).toBe('Orivon … (self-named)')
  })

  it('never ends a cut inside the spelling of a hidden character', () => {
    const qualified = providerNameShown(`Orivon${'\u2800'.repeat(3)}`, [])
    expect(qualified).toBe('Orivon\\u{2800}\\u{2800}\\u{2800} (as it names itself)')
    expect(shortName(qualified, 40)).toBe('Orivon\\u{2800}… (as it names itself)')
    expect(shortName(qualified)).toBe('Orivon… (self-named)')
    expect(shortName(`${'a'.repeat(17)}\\u{2800}`, 20)).toBe(`${'a'.repeat(17)}…`)
  })

  it('does not cut the spelled presentation selector of an emoji, in the line of a warning or the tooltip', () => {
    const qualified = providerNameShown('Orivon Scores \u2764\ufe0f', [])
    expect(qualified).toBe('Orivon Scores \u2764\\u{fe0f} (as it names itself)')
    const line = warningFacts([{ by: qualified, kind: 'drainer' }])[0] ?? ''
    expect(line).toBe('Warning from Orivon Scores \u2764\u2026 (as it names itself): wallet drainer')
    expect(warningLine([{ by: qualified, kind: 'drainer' }])).toBe('Warning from Orivon \u2026 (self-named): wallet drainer')
    expect(warningNote([{ by: qualified, kind: 'drainer' }])).toBe('Warning: wallet drainer (Orivon Scores \u2764\u2026 (as it names itself))')
  })
})
