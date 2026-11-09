import { describe, expect, it } from 'vitest'
import { isConfirmView, UNPROTECTED_LINE } from '../view.js'

const VIEW = {
  id: 'c1',
  asker: { kind: 'site', origin: 'https://shop.eth', scoreLevel: 1 },
  verb: 'pay 25.00 USD',
  code: 'PAY_0_1',
  facts: { headline: 'Pay 25.00 USD', rows: [{ label: 'Amount', value: '25.00 USD' }], chips: [] },
  operationScore: 'not rated',
  risk: 'high',
  riskWord: 'High risk',
  body: { kind: 'shell' },
  confirmLabel: 'Pay',
  doublePress: true,
  guardMs: 500,
  doublePressMs: 3000,
  minSecondPressMs: 300,
  phase: 'ask'
}

describe('isConfirmView and the Unprotected mark', () => {
  it('takes a view with the mark set to true, or with none, and nothing else', () => {
    expect(isConfirmView(VIEW)).toBe(true)
    expect(isConfirmView({ ...VIEW, unprotected: true })).toBe(true)
    for (const bad of [false, 'yes', 1, null]) expect(isConfirmView({ ...VIEW, unprotected: bad })).toBe(false)
  })

  it('takes the room main sends for the sheet as a number of pixels, or none, and nothing else', () => {
    expect(isConfirmView({ ...VIEW, room: 468 })).toBe(true)
    expect(isConfirmView({ ...VIEW, room: 280 })).toBe(true)
    for (const bad of ['468', -1, Number.NaN, Infinity, 100_000, null, {}]) expect(isConfirmView({ ...VIEW, room: bad })).toBe(false)
  })

  it('takes the words of an AI agent as text, empty or not, and nothing else', () => {
    expect(isConfirmView({ ...VIEW, agentWords: 'Keep the note' })).toBe(true)
    expect(isConfirmView({ ...VIEW, agentWords: '' })).toBe(true)
    for (const bad of [7, null, true, ['x']]) expect(isConfirmView({ ...VIEW, agentWords: bad })).toBe(false)
  })

  it('says what the mark means without naming a cause the sheet cannot know', () => {
    expect(UNPROTECTED_LINE).toContain('plain HTTP')
    expect(UNPROTECTED_LINE).toContain('nothing could check')
  })
})

describe('isConfirmView and the sentences about earlier payments', () => {
  const PAYMENT = { kind: 'payment', amount: '25.00 USD', routes: [], canWaive: false, waived: false, earlier: ['An earlier payment may still arrive.'] }

  it('takes a payment body whose earlier payments are a list of text, empty or not, and nothing else', () => {
    expect(isConfirmView({ ...VIEW, body: PAYMENT })).toBe(true)
    expect(isConfirmView({ ...VIEW, body: { ...PAYMENT, earlier: [] } })).toBe(true)
    for (const bad of [undefined, 'An earlier payment', [1], [null], {}]) expect(isConfirmView({ ...VIEW, body: { ...PAYMENT, earlier: bad } })).toBe(false)
  })
})
