import { describe, expect, it } from 'vitest'
import type { ExtensionRow } from '../state.js'
import { chipsOf } from '../views/chips.js'

const rowWith = (chips: unknown): ExtensionRow => ({ id: 'a', name: 'A', version: '1', description: '', enabled: true, builtIn: false, iconDataUrl: undefined, parts: chips === undefined ? {} : { chips } })

describe('chipsOf', () => {
  it('reads the three chips main sent, in the order they are drawn', () => {
    const sent = { score: { label: 'Not judged', tone: 'plain' }, source: { label: 'Built in', tone: 'plain' }, access: { label: 'All sites', tone: 'red' } }
    expect(chipsOf(rowWith(sent)).map((chip) => chip.label)).toEqual(['Built in', 'All sites', 'Not judged'])
    expect(chipsOf(rowWith(sent))[1]).toEqual({ label: 'All sites', tone: 'red' })
  })

  it('leaves out a chip that is not a label with a known tone, and draws none for a row without any', () => {
    const sent = { source: { label: 'Built in', tone: 'purple' }, access: { label: 3, tone: 'red' }, score: 'L3' }
    expect(chipsOf(rowWith(sent))).toEqual([])
    expect(chipsOf(rowWith(undefined))).toEqual([])
    expect(chipsOf(rowWith(null))).toEqual([])
    expect(chipsOf(rowWith({ source: { label: 'From a file', tone: 'toString' } }))).toEqual([])
  })
})
