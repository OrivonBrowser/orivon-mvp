import { describe, expect, it } from 'vitest'
import cases from './mark-reader-cases.json'
import { DARK_SURFACE, LIGHT_SURFACE, plainText, plateContrast } from '../mark-values.js'
import { reservedWordsIn } from '../reserved-words.js'

// The cases are shared with the Web3 Score provider's checker, which copies this file: both must answer alike, so a marks
// file that passes there is a file this reader uses whole. A change to an answer here is a change to that copy.
describe('the cases the provider checker also answers', () => {
  it('measures ink on the surfaces the cases name', () => {
    expect(LIGHT_SURFACE).toBe(cases.surfaces.light)
    expect(DARK_SURFACE).toBe(cases.surfaces.dark)
  })

  it('finds the reserved words each label holds', () => {
    expect(cases.labels.length).toBeGreaterThan(40)
    for (const [label, words] of cases.labels as [string, string[]][]) expect(reservedWordsIn(label), JSON.stringify(label)).toEqual(words)
  })

  it('measures the contrast of each ink on its plate', () => {
    expect(cases.contrast.length).toBeGreaterThan(0)
    for (const { tone, ink, theme, ratio } of cases.contrast) {
      expect(plateContrast(tone, ink, theme === 'light' ? LIGHT_SURFACE : DARK_SURFACE), `${tone} ${ink} ${theme}`).toBeCloseTo(ratio, 1)
    }
  })

  it('accepts or refuses each text as plain text', () => {
    expect(cases.plainText.length).toBeGreaterThan(10)
    for (const { why, text, accepted } of cases.plainText) expect(plainText(text, 1, 40) ?? null, why).toBe(accepted)
  })
})
