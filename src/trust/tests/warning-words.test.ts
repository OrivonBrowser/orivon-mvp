import { describe, expect, it } from 'vitest'
import type { MixWarning } from '../score-mix.js'
import { providerNameShown } from '../provider-name.js'
import { isWarningLine, securityLine, warningLine, warningNote, warningWord } from '../warning-words.js'

const warning = (by: string, kind: MixWarning['kind'] = 'phishing'): MixWarning => ({ by, kind })

describe('warningLine', () => {
  it('says nothing when no provider warns', () => {
    expect(warningLine([])).toBeUndefined()
  })

  it('names the provider and the kind', () => {
    expect(warningLine([warning('Attila')])).toBe('Warning from Attila: phishing')
    expect(warningLine([warning('Kann', 'drainer')])).toBe('Warning from Kann: wallet drainer')
  })

  it('counts the warnings after the first, whoever gave them', () => {
    expect(warningLine([warning('Attila'), warning('Kann', 'malware')])).toBe('Warning from Attila: phishing (+1 more)')
    expect(warningLine([warning('Attila'), warning('Attila', 'drainer'), warning('Kann')])).toBe('Warning from Attila: phishing (+2 more)')
  })

  it('cuts a long provider name to the room the surface has', () => {
    const long = 'A provider with a very long name indeed'
    expect(warningLine([warning(long)])).toBe(`Warning from ${[...long].slice(0, 15).join('')}…: phishing`)
    expect(warningLine([warning(long)], 60)).toBe(`Warning from ${long}: phishing`)
  })

  it('keeps the qualifier of a name that passes for the browser\'s when it cuts the name', () => {
    expect(warningLine([warning(providerNameShown('Orivon Security Team', []))])).toMatch(/\(self-named\): phishing$/)
  })

  it('words every kind', () => {
    expect((['phishing', 'drainer', 'malware', 'web2', 'other'] as const).map(warningWord)).toEqual(['phishing', 'wallet drainer', 'malware', 'Web2 site', 'other'])
  })
})

describe('isWarningLine', () => {
  it('tells a warning line from any other fact', () => {
    expect(isWarningLine(warningLine([warning('Attila')]) as string)).toBe(true)
    expect(isWarningLine('Web3 Score: L4 by Attila')).toBe(false)
    expect(isWarningLine('A warning from Attila: phishing')).toBe(false)
  })
})

describe('warningNote', () => {
  it('says nothing when no provider warns', () => {
    expect(warningNote([])).toBeUndefined()
  })

  it('names each warning with the provider that gave it', () => {
    expect(warningNote([warning('Attila')])).toBe('Warning: phishing (Attila)')
    expect(warningNote([warning('Attila'), warning('Kann', 'drainer')])).toBe('Warning: phishing (Attila), wallet drainer (Kann)')
  })

  it('names the first three and counts the rest', () => {
    const many = ['a', 'b', 'c', 'd', 'e'].map((by) => warning(by))
    expect(warningNote(many)).toBe('Warning: phishing (a), phishing (b), phishing (c), +2 more')
  })
})

describe('securityLine', () => {
  it('says "lowest" only when more than one provider gave a level', () => {
    expect(securityLine({ by: 'Kann', level: 2, answered: 3 })).toBe('Security: Level 2 (lowest, from Kann)')
    expect(securityLine({ by: 'Kann', level: 2, answered: 1 })).toBe('Security: Level 2 (from Kann)')
  })
})
