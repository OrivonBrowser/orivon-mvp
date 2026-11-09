import { describe, expect, it } from 'vitest'
import { readLook } from '../provider-look.js'

const style = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 'audited', label: 'Audited', tone: '#2563eb', ink: { light: '#1e3a8a', dark: '#bfdbfe' }, icon: undefined, note: undefined, ...overrides
})
const look = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({ by: 'A provider', level: 4, graded: undefined, added: style(), ...overrides })

describe('readLook: a look that crossed a process boundary', () => {
  it('reads a look whole', () => {
    expect(readLook(look({ graded: style({ id: 'web3', label: 'Web3', icon: 'M 12 2 L 22 22 Z', note: 'Its own.' }) }))).toEqual({
      by: 'A provider',
      level: 4,
      graded: { id: 'web3', label: 'Web3', tone: '#2563eb', ink: { light: '#1e3a8a', dark: '#bfdbfe' }, icon: 'M 12 2 L 22 22 Z', note: 'Its own.' },
      added: { id: 'audited', label: 'Audited', tone: '#2563eb', ink: { light: '#1e3a8a', dark: '#bfdbfe' }, icon: undefined, note: undefined }
    })
  })

  it('reads an icon the way main wrote it, up to the most characters, and drops a look whose icon is past them', () => {
    const written = (values: number): string => `M 0 0${' L 1 1'.repeat(values)}`
    expect(written(169)).toHaveLength(1019)
    expect(readLook(look({ added: style({ icon: written(169) }) }))?.added?.icon).toBe(written(169))
    expect(readLook(look({ added: style({ icon: written(170) }) }))).toBeUndefined()
  })

  it.each([
    ['nothing', undefined],
    ['a string', 'x'],
    ['an array', []],
    ['a look with neither mark', look({ added: undefined })],
    ['a level that is not 1 to 4', look({ level: 5 })],
    ['a provider with no name', look({ by: '' })],
    ['a provider name that is not plain text', look({ by: 'A‮provider' })],
    ['a provider name past 80 characters', look({ by: 'a'.repeat(81) })],
    ['a colour that is not #rrggbb', look({ added: style({ tone: 'red' }) })],
    ['a colour with a script in it', look({ added: style({ tone: '#2563eb;background:url(x)' }) })],
    ['ink that does not read on its plate', look({ added: style({ ink: { light: '#ffffff', dark: '#000000' }, tone: '#ffffff' }) })],
    ['an icon outside the path grammar', look({ added: style({ icon: 'M 0 0 <script>' }) })],
    ['a label past 12 characters', look({ added: style({ label: 'x'.repeat(13) }) })],
    ['an id that is not a word', look({ added: style({ id: 'Not A Word' }) })],
    ['a graded mark that is broken beside a good added one', look({ graded: style({ tone: 'nope' }) })]
  ])('drops a look with %s', (_what, value) => {
    expect(readLook(value)).toBeUndefined()
  })
})
