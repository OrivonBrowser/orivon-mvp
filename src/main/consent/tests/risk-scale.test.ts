import { describe, expect, it } from 'vitest'
import { needsDoublePress, riskLevelOf, shownRisk, SOFTENED_RISK } from '../risk-scale.js'
import type { RiskLevel, SofteningFacts } from '../risk-scale.js'

const LEVELS: readonly RiskLevel[] = ['low', 'medium', 'high', 'severe']
const ALL_HOLD: SofteningFacts = { enabled: true, firstPriorityLevel4: true, anyWarning: false }

describe('riskLevelOf', () => {
  it('reads 0-3 as low, 4-6 as medium, 7-9 as high and 10 as severe', () => {
    const expected: Record<number, RiskLevel> = { 0: 'low', 1: 'low', 2: 'low', 3: 'low', 4: 'medium', 5: 'medium', 6: 'medium', 7: 'high', 8: 'high', 9: 'high', 10: 'severe' }
    for (const [risk, level] of Object.entries(expected)) expect(riskLevelOf(Number(risk)), risk).toBe(level)
  })

  it('reads a risk off the scale by its nearest end, so a bad number never lowers a level', () => {
    expect(riskLevelOf(-1)).toBe('low')
    expect(riskLevelOf(11)).toBe('severe')
    expect(riskLevelOf(Number.POSITIVE_INFINITY)).toBe('severe')
    expect(riskLevelOf(Number.NaN)).toBe('severe')
  })

  it('has a softened risk that reads as medium', () => {
    expect(riskLevelOf(SOFTENED_RISK)).toBe('medium')
  })
})

describe('shownRisk', () => {
  const reasons: ReadonlyArray<readonly [string, SofteningFacts]> = [
    ['the setting is off', { ...ALL_HOLD, enabled: false }],
    ['the first provider does not rate the site Level 4', { ...ALL_HOLD, firstPriorityLevel4: false }],
    ['a provider warns about the site', { ...ALL_HOLD, anyWarning: true }]
  ]

  it('shows high as medium only when the setting is on, the first provider rates the site Level 4 and no provider warns', () => {
    expect(shownRisk('high', ALL_HOLD)).toBe('medium')
    for (const [reason, facts] of reasons) expect(shownRisk('high', facts), reason).toBe('high')
  })

  it('is a truth table: of the eight combinations of the three facts, one softens', () => {
    const softened: string[] = []
    for (const enabled of [false, true]) {
      for (const firstPriorityLevel4 of [false, true]) {
        for (const anyWarning of [false, true]) {
          if (shownRisk('high', { enabled, firstPriorityLevel4, anyWarning }) === 'medium') softened.push(`${String(enabled)}/${String(firstPriorityLevel4)}/${String(anyWarning)}`)
        }
      }
    }
    expect(softened).toEqual(['true/true/false'])
  })

  it('never softens severe', () => {
    expect(shownRisk('severe', ALL_HOLD)).toBe('severe')
  })

  it('leaves low and medium as they are', () => {
    expect(shownRisk('low', ALL_HOLD)).toBe('low')
    expect(shownRisk('medium', ALL_HOLD)).toBe('medium')
  })

  it('never shows a level above the one it was given', () => {
    for (const level of LEVELS) {
      for (const [, facts] of [['', ALL_HOLD] as const, ...reasons]) {
        expect(LEVELS.indexOf(shownRisk(level, facts))).toBeLessThanOrEqual(LEVELS.indexOf(level))
      }
    }
  })
})

describe('needsDoublePress', () => {
  it('asks for it when any level shown is high or severe', () => {
    expect(needsDoublePress(['low', 'medium', 'high'])).toBe(true)
    expect(needsDoublePress(['severe'])).toBe(true)
    expect(needsDoublePress(['low', 'severe', 'low'])).toBe(true)
  })

  it('does not when nothing shown is above medium', () => {
    expect(needsDoublePress([])).toBe(false)
    expect(needsDoublePress(['low', 'medium', 'medium'])).toBe(false)
  })

  it('does not for a high level shown softened', () => {
    expect(needsDoublePress([shownRisk('high', ALL_HOLD)])).toBe(false)
    expect(needsDoublePress([shownRisk('severe', ALL_HOLD)])).toBe(true)
  })
})
