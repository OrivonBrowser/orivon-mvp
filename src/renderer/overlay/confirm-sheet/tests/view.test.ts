import { describe, expect, it } from 'vitest'
import { explainsCaption, GRANTS_POWER_TAG, isConfirmView, MOVES_VALUE_TAG, moreItemsText, moreParamsText, saysLabel, UNPROTECTED_LINE } from '../view.js'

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

describe('isConfirmView and the explanation of a call', () => {
  const EXPLAINED = {
    by: 'Attila',
    signature: 'register(label, owner)',
    sentence: [{ text: 'Buy ' }, { value: 'qaregister' }, { text: ' for good' }],
    params: [{ name: 'label', value: 'qaregister' }],
    more: 0,
    note: 'Takes a price.',
    movesValue: true,
    grantsPower: false
  }

  it('takes a view with an explanation of the shape main sends, or with none', () => {
    expect(isConfirmView({ ...VIEW, explained: EXPLAINED })).toBe(true)
    expect(isConfirmView({ ...VIEW, explained: { ...EXPLAINED, note: undefined } })).toBe(true)
    expect(isConfirmView(VIEW)).toBe(true)
  })

  it('takes nothing else for an explanation', () => {
    const { by: _by, ...noProvider } = EXPLAINED
    const bad: unknown[] = [
      null, 'x', [], noProvider,
      { ...EXPLAINED, signature: 3 }, { ...EXPLAINED, sentence: 'Buy' }, { ...EXPLAINED, sentence: [{ text: 1 }] }, { ...EXPLAINED, sentence: [{}] }, { ...EXPLAINED, sentence: [null] },
      { ...EXPLAINED, params: [{ name: 'a' }] }, { ...EXPLAINED, params: {} }, { ...EXPLAINED, more: -1 }, { ...EXPLAINED, more: 1.5 }, { ...EXPLAINED, more: '2' },
      { ...EXPLAINED, note: 4 }, { ...EXPLAINED, movesValue: 'yes' }, { ...EXPLAINED, grantsPower: undefined },
      { ...EXPLAINED, items: 'x' }, { ...EXPLAINED, items: { sentences: 'x', more: 0 } }, { ...EXPLAINED, items: { sentences: ['x'], more: 0 } }, { ...EXPLAINED, items: { sentences: [[{}]], more: 0 } },
      { ...EXPLAINED, items: { sentences: [[{ text: 1 }]], more: 0 } }, { ...EXPLAINED, items: { sentences: [], more: -1 } }, { ...EXPLAINED, items: { sentences: [], more: 1.5 } }, { ...EXPLAINED, items: { sentences: [] } }
    ]
    for (const explained of bad) expect(isConfirmView({ ...VIEW, explained }), JSON.stringify(explained)).toBe(false)
  })

  it('takes the sentences of the calls a call makes', () => {
    const items = { sentences: [[{ text: 'Point ' }, { value: 'alice.eth' }], [{ text: 'Set a text' }]], more: 2 }
    expect(isConfirmView({ ...VIEW, explained: { ...EXPLAINED, items } })).toBe(true)
    expect(isConfirmView({ ...VIEW, explained: { ...EXPLAINED, items: { sentences: [], more: 0 } } })).toBe(true)
  })

  it('words the block from the provider\'s name', () => {
    expect(explainsCaption('Attila')).toBe('Attila explains')
    expect(saysLabel('Attila')).toBe('What Attila says')
    expect(MOVES_VALUE_TAG).toBe('Moves value')
    expect(GRANTS_POWER_TAG).toBe('Grants power')
    expect(moreParamsText(4)).toBe('+4 more')
    expect(moreItemsText(2)).toBe('and 2 more')
  })
})
