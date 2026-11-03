import { describe, expect, it } from 'vitest'
import { firstFacilitators, offersPreferLightning, parseFeeLimit, ruleOf, ruleWords, toggledFacilitators } from '../payment-rules.js'
import type { PaymentRules } from '../payment-rules.js'
import type { IntegrationRow } from '../types.js'

const none: PaymentRules = { ethereum: [], 'bitcoin-onchain': [], lightning: [] }

function row (id: string, extra: Partial<IntegrationRow> = {}): IntegrationRow {
  return { id, key: 'payment', type: 'payment', name: id, builtIn: true, state: 'on', order: 0, isDefault: false, health: { status: 'working' }, privateWindows: false, ...extra }
}

describe('the rules of a payment type', () => {
  it('finds the rule of a kind in the list of one type, and none in another', () => {
    const rules: PaymentRules = { ...none, ethereum: [{ kind: 'never-custodial' }, { kind: 'max-fee', limit: '4.50', unit: 'USD' }] }
    expect(ruleOf(rules, 'ethereum', 'max-fee')).toEqual({ kind: 'max-fee', limit: '4.50', unit: 'USD' })
    expect(ruleOf(rules, 'ethereum', 'prefer-lightning')).toBeUndefined()
    expect(ruleOf(rules, 'lightning', 'never-custodial')).toBeUndefined()
  })

  it('offers Prefer Lightning to the funds that are not already on Lightning', () => {
    expect([offersPreferLightning('ethereum'), offersPreferLightning('bitcoin-onchain'), offersPreferLightning('lightning')]).toEqual([true, true, false])
  })

  it('says what a screen reader hears for a rule', () => {
    expect(ruleWords('Never use custodial routes', 'bitcoin-onchain', true)).toBe('Never use custodial routes is on for Bitcoin on-chain')
  })
})

describe('a fee limit as it is typed', () => {
  it.each(['5', '5.5', '2.50', ' 12 ', '0.01', '999999999.99'])('reads %j', (text) => {
    expect(parseFeeLimit(text)).toBe(text.trim())
  })

  it.each(['', ' ', '0', '0.00', '-1', '1.234', '1e3', '$5', '5 USD', '1,5', '.5', '5.', '1000000000', 'five'])('does not read %j', (text) => {
    expect(parseFeeLimit(text)).toBeNull()
  })
})

describe('the facilitators a rule names', () => {
  it('starts from the facilitators that are on, or from all of them when none is', () => {
    expect(firstFacilitators([row('a'), row('b', { state: 'off' }), row('c', { turnedOff: 'revoked' })])).toEqual(['a'])
    expect(firstFacilitators([row('a', { state: 'off' }), row('b', { state: 'off' })])).toEqual(['a', 'b'])
  })

  it('adds a facilitator that is pressed and removes one that is pressed again, and never ends with none', () => {
    expect(toggledFacilitators(['a'], 'b')).toEqual(['a', 'b'])
    expect(toggledFacilitators(['a', 'b'], 'a')).toEqual(['b'])
    expect(toggledFacilitators(['a'], 'a')).toBeNull()
  })
})
