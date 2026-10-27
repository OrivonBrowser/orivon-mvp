import { describe, expect, it } from 'vitest'
import { badgeText } from '../rows.js'

describe('badgeText', () => {
  it('says the level and the provider that judged it', () => {
    expect(badgeText({ level: 4, by: 'Attila' })).toBe('L4 · Attila')
    expect(badgeText({ level: 1, by: 'Attila' })).toBe('L1 · Attila')
  })

  it('says only the level when no provider judged it, as a developer override', () => {
    expect(badgeText({ level: 2 })).toBe('L2')
  })

  it('says Not rated once a provider answered with nothing', () => {
    expect(badgeText({ level: null })).toBe('Not rated')
  })
})
