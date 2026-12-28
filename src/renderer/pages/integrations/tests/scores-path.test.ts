import { describe, expect, it } from 'vitest'
import { NO_VERDICT_WORDS, scoresPath } from '../path-model.js'
import type { PathChip } from '../path-model.js'
import type { IntegrationRow } from '../types.js'

function provider (id: string, order: number, extra: Partial<IntegrationRow> = {}): IntegrationRow {
  return { id, key: 'web3-score', type: 'web3-score', name: id.toUpperCase(), builtIn: true, state: 'on', order, isDefault: false, health: { status: 'working' }, privateWindows: true, ...extra }
}

/** What each chip reads, as one line: the look, then its words and tag. */
const read = (chips: readonly PathChip[]): string[] => chips.map((chip) => [chip.look, [chip.pre, chip.text, chip.post].filter((part) => part !== undefined).join(' '), chip.tag].filter((part) => part !== undefined).join(': '))

describe('the path of the Scores page', () => {
  it('runs from a site that is opened through the provider that is on to the mark it gives, and names no verdict', () => {
    const path = scoresPath([provider('a', 0)], false)
    expect(read(path.chips)).toEqual(['cause: You open a site', 'first: A', 'answer: shows the mark it gives'])
    expect(path.words).toBe('You open a site, A judges it and the address shows the mark it gives.')
    expect(path.chips.map((chip) => chip.mark.kind === 'glyph' ? chip.mark.glyph : 'row')).toEqual(['request', 'row', 'shield'])
    expect(path.chips.map((chip) => chip.lit)).toEqual([true, true, false])
  })

  it('asks the first provider that is on alone while mixing is off, skipping one that is off', () => {
    const rows = [provider('a', 0, { state: 'off' }), provider('b', 1), provider('c', 2)]
    const path = scoresPath(rows, false)
    expect(read(path.chips)).toEqual(['cause: You open a site', 'first: B', 'answer: shows the mark it gives'])
    expect(path.words).toBe('You open a site, B judges it and the address shows the mark it gives.')
  })

  it('asks every provider that is on, in the person\'s order, while mixing is on', () => {
    const rows = [provider('a', 0), provider('b', 1, { state: 'off' }), provider('c', 2), provider('d', 3)]
    const path = scoresPath(rows, true)
    expect(read(path.chips)).toEqual(['cause: You open a site', 'first: A', 'step: C', 'step: D', 'answer: shows the mark it gives'])
    expect(path.words).toBe('You open a site, A, C and D are asked, and the first that answers sets the mark the address shows.')
    expect(path.chips.map((chip) => chip.lit)).toEqual([true, true, true, true, false])
  })

  it('names two providers without a comma, and reads one as one when the others are off, mixing or not', () => {
    expect(scoresPath([provider('a', 0), provider('b', 1)], true).words).toBe('You open a site, A and B are asked, and the first that answers sets the mark the address shows.')
    expect(scoresPath([provider('a', 0), provider('b', 1, { state: 'off' })], true).words).toBe('You open a site, A judges it and the address shows the mark it gives.')
  })

  it('says only Orivon\'s own checks judge the site when no provider is on, and when there is none', () => {
    const off = scoresPath([provider('a', 0, { state: 'off' })], true)
    expect(read(off.chips)).toEqual(['cause: You open a site', `miss: ${NO_VERDICT_WORDS}`])
    expect(off.words).toBe("You open a site, only Orivon's own checks, up to Level 2.")
    expect(off.chips.map((chip) => chip.lit)).toEqual([true, false])
    expect(read(scoresPath([], false).chips)).toEqual(['cause: You open a site', `miss: ${NO_VERDICT_WORDS}`])
  })

  it('treats a provider Orivon turned off as not asked, and one that asks first as asked', () => {
    expect(read(scoresPath([provider('a', 0, { turnedOff: 'revoked' }), provider('b', 1)], false).chips)).toEqual(['cause: You open a site', 'first: B', 'answer: shows the mark it gives'])
    expect(read(scoresPath([provider('a', 0, { state: 'ask' })], false).chips)).toEqual(['cause: You open a site', 'first: A: asks first', 'answer: shows the mark it gives'])
  })

  it('knows no site, level or count: nothing in it comes from a sample', () => {
    const path = scoresPath([provider('a', 0)], false)
    expect(path.chips.flatMap((chip) => [chip.pre, chip.text, chip.post]).join(' ')).not.toMatch(/\.eth|Level|Web[23]/)
  })
})
