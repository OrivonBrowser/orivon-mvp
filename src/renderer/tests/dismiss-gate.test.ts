import { describe, expect, it } from 'vitest'
import { pressDismiss } from '../wallet-popover/dismiss-gate.js'

describe('Dismiss of a payment in the wallet popover', () => {
  it('is made by one press when it drops nothing that guards against paying twice', () => {
    const armed = new Set<string>()
    expect(pressDismiss(armed, { id: 'one' })).toBe('dismiss')
    expect(armed.size).toBe(0)
  })

  it('is asked by the first press and made by the second when it carries a risk', () => {
    const armed = new Set<string>()
    const item = { id: 'one', dismissRisk: 'If it still arrives, you will have paid twice.' }
    expect(pressDismiss(armed, item)).toBe('arm')
    expect(armed.has('one')).toBe(true)
    expect(pressDismiss(armed, item)).toBe('dismiss')
    expect(armed.has('one')).toBe(false)
    expect(pressDismiss(armed, item)).toBe('arm')
  })

  it('keeps the presses of two payments apart', () => {
    const armed = new Set<string>()
    expect(pressDismiss(armed, { id: 'one', dismissRisk: 'x' })).toBe('arm')
    expect(pressDismiss(armed, { id: 'two', dismissRisk: 'x' })).toBe('arm')
    expect(pressDismiss(armed, { id: 'one', dismissRisk: 'x' })).toBe('dismiss')
    expect(armed.has('two')).toBe(true)
  })
})
