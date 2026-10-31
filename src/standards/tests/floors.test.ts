import { describe, expect, it } from 'vitest'
import { effectiveRisk, RISK_FLOORS, requiresCallConfirmation, SECTIONS } from '../floors.js'

describe('RISK_FLOORS', () => {
  it('holds the floors of the grants table, one per section', () => {
    expect(Object.fromEntries(SECTIONS.map((section) => [section, RISK_FLOORS[section].floor]))).toEqual({
      read: 2,
      write: 3,
      addresses: 3,
      account: 8,
      'crypto-access': 1,
      payments: 1,
      'name-resolution': 2,
      'data-gathering': 2,
      score: 2,
      'integration-list': 10,
      'resource-sharing': 4
    })
  })

  it('cannot be changed at run time', () => {
    expect(Object.isFrozen(RISK_FLOORS)).toBe(true)
    for (const section of SECTIONS) expect(Object.isFrozen(RISK_FLOORS[section])).toBe(true)
  })
})

describe('effectiveRisk', () => {
  it('raises a risk below the floor', () => {
    expect(effectiveRisk(0, 'account')).toBe(8)
    expect(effectiveRisk(5, 'integration-list')).toBe(10)
    expect(effectiveRisk(1, 'read')).toBe(2)
  })

  it('keeps a risk above the floor and never lowers one', () => {
    expect(effectiveRisk(9, 'read')).toBe(9)
    expect(effectiveRisk(10, 'account')).toBe(10)
    for (const section of SECTIONS) {
      for (let risk = 0; risk <= 10; risk += 1) {
        expect(effectiveRisk(risk, section)).toBeGreaterThanOrEqual(risk)
        expect(effectiveRisk(risk, section)).toBeGreaterThanOrEqual(RISK_FLOORS[section].floor)
      }
    }
  })
})

describe('requiresCallConfirmation', () => {
  it('is on for the account and payments sections whatever the effect', () => {
    expect(requiresCallConfirmation('account', 'none')).toBe(true)
    expect(requiresCallConfirmation('payments', 'local')).toBe(true)
  })

  it('is on for any function that reaches an Account, in any section', () => {
    expect(requiresCallConfirmation('read', 'account')).toBe(true)
    expect(requiresCallConfirmation('write', 'account')).toBe(true)
  })

  it('is off for the rest', () => {
    expect(requiresCallConfirmation('read', 'network')).toBe(false)
    expect(requiresCallConfirmation('write', 'local')).toBe(false)
    expect(requiresCallConfirmation('integration-list', 'none')).toBe(false)
  })
})
