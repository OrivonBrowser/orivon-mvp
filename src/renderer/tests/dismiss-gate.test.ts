import { describe, expect, it } from 'vitest'
import { pressDismiss } from '../wallet-popover/dismiss-gate.js'

describe('Dismiss of a payment in the wallet popover', () => {
  it('is made by one press when it drops nothing that guards against paying twice', () => {
    expect(pressDismiss({})).toBe('dismiss')
  })

  it('is asked by the first press when it carries a risk, and made by the press that follows once main shows the item armed', () => {
    const risk = 'If it still arrives, you will have paid twice.'
    expect(pressDismiss({ dismissRisk: risk })).toBe('arm')
    expect(pressDismiss({ dismissRisk: risk, dismissArmed: true })).toBe('dismiss')
  })
})
