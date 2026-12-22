import { describe, expect, it } from 'vitest'
import { displayOrder, filledIndex, isPageQuestion, isQuestionView, isRoom, primaryIndex } from '../view.js'

const view = {
  id: 'abc', kind: 'consent', title: undefined, message: 'Allow?', detail: undefined, warning: false, origin: undefined,
  buttons: ['Allow', 'Cancel'], cancelId: 1, guarded: [0], doublePress: [], doublePressWhenRisky: [], doubleNote: '', doublePressMs: 1500, focus: 'dialog', input: undefined, checkboxLabel: undefined, facts: [], guardMs: 500
}

describe('isQuestionView', () => {
  it('accepts what main sends', () => {
    expect(isQuestionView(view)).toBe(true)
    expect(isQuestionView({ ...view, doublePress: [0] })).toBe(true)
    expect(isQuestionView({ ...view, warning: true })).toBe(true)
    expect(isQuestionView({ ...view, warning: 'highest', doublePress: [0] })).toBe(true)
    expect(isQuestionView({ ...view, choices: [{ id: 'fs', icon: 'fs', message: 'Store files' }, { id: 'id', icon: 'id', message: 'm', detail: 'reach', warning: true, on: false }], choicesNote: 'together' })).toBe(true)
    expect(isQuestionView({ ...view, doublePress: [1], doublePressWhenRisky: [1], doubleNote: 'Press Allow twice: a high-risk row is on.' })).toBe(true)
    expect(isQuestionView({ ...view, risk: 'severe', facts: ['What it learns: addresses'], badge: { level: 4, by: 'Attila' } })).toBe(true)
    expect(isQuestionView({ ...view, badge: { level: null } })).toBe(true)
    expect(isQuestionView({ ...view, link: 'Open a preview' })).toBe(true)
    expect(isQuestionView({ ...view, icon: 'data:image/png;base64,AAAA' })).toBe(true)
    expect(isQuestionView({ ...view, room: 665 })).toBe(true)
    expect(isQuestionView({ ...view, choices: [{ id: 'a', icon: 'fs', message: 'm', risk: 'high', tag: 'CODE_0_1', fixed: true }] })).toBe(true)
    expect(isQuestionView({ ...view, options: [{ id: 'own', message: 'The site\'s own', selected: true }, { id: 'xmr', message: 'Monero', detail: 'by xmr.eth', tag: 'L4' }] })).toBe(true)
    expect(isQuestionView({ ...view, options: [{ id: 'a', message: 'Rated', score: 4, selected: true }, { id: 'b', message: 'Not rated', score: null }] })).toBe(true)
    expect(isQuestionView({ ...view, kind: 'page-prompt', input: { initial: 'x', max: 100_000 }, checkboxLabel: 'Stop', title: 't', detail: 'd', origin: 'https://a.example', focus: 0 })).toBe(true)
  })

  it.each([
    ['nothing', undefined], ['a string', 'ask'], ['no id', { ...view, id: undefined }], ['a kind it does not know', { ...view, kind: 'grant' }],
    ['no buttons', { ...view, buttons: [] }], ['a button that is not text', { ...view, buttons: ['a', 1] }], ['no guard length', { ...view, guardMs: undefined }],
    ['a guarded list of text', { ...view, guarded: ['0'] }], ['a focus it does not know', { ...view, focus: 'button' }], ['an input without its initial text', { ...view, input: {} }],
    ['a warning that is neither a boolean nor the highest level', { ...view, warning: 'yes' }],
    ['rows that are not a list', { ...view, choices: 'fs' }], ['a row with no id', { ...view, choices: [{ icon: 'fs', message: 'm' }] }], ['a row whose switch is not a boolean', { ...view, choices: [{ id: 'a', icon: 'fs', message: 'm', on: 'yes' }] }],
    ['a row whose detail is not text', { ...view, choices: [{ id: 'a', icon: 'fs', message: 'm', detail: 3 }] }],
    ['a note that is not text', { ...view, choices: [], choicesNote: 3 }],
    ['a risk it does not know', { ...view, risk: 'green' }], ['a row risk it does not know', { ...view, choices: [{ id: 'a', icon: 'fs', message: 'm', risk: 'safe' }] }],
    ['a badge level of 5', { ...view, badge: { level: 5 } }], ['a badge with a provider that is not text', { ...view, badge: { level: 4, by: 3 } }],
    ['a link that is not text', { ...view, link: 3 }], ['facts that are not a list of text', { ...view, facts: [1] }], ['no facts list', { ...view, facts: undefined }],
    ['an icon that is not text', { ...view, icon: 3 }],
    ['a room that is not a number', { ...view, room: '665' }], ['a room of no height', { ...view, room: 0 }], ['a room that is not finite', { ...view, room: Infinity }],
    ['an empty option list', { ...view, options: [] }], ['an option with no words', { ...view, options: [{ id: 'a' }] }], ['an option rated at level 5', { ...view, options: [{ id: 'a', message: 'm', score: 5 }] }], ['an option whose pick is not a boolean', { ...view, options: [{ id: 'a', message: 'm', selected: 'yes' }] }],
    ['a double-press list of text', { ...view, doublePress: ['0'] }], ['a risky-only list of text', { ...view, doublePressWhenRisky: ['0'] }], ['no double-press note', { ...view, doubleNote: undefined }], ['no double-press window', { ...view, doublePressMs: undefined }]
  ])('refuses %s', (_name, value) => {
    expect(isQuestionView(value)).toBe(false)
  })
})

describe('displayOrder and primaryIndex', () => {
  it('puts the way out first and keeps the rest in order', () => {
    expect(displayOrder(['Allow', 'Cancel'], 1)).toEqual([1, 0])
    expect(displayOrder(['A', 'B', 'C'], 2)).toEqual([2, 0, 1])
    expect(displayOrder(['OK'], 0)).toEqual([0])
  })

  it('gives the strongest style to the first button that is not the way out', () => {
    expect(primaryIndex(['Allow', 'Cancel'], 1)).toBe(0)
    expect(primaryIndex(['Cancel', 'Add'], 0)).toBe(1)
    expect(primaryIndex(['OK'], 0)).toBe(-1)
  })

  it('does not lose a button when the way out is out of range', () => {
    expect(displayOrder(['A', 'B'], 9)).toEqual([0, 1])
  })
})

describe('isPageQuestion', () => {
  it('is true for what a page raised and false for what the browser asks', () => {
    expect(isPageQuestion('page-alert')).toBe(true)
    expect(isPageQuestion('consent')).toBe(false)
    expect(isPageQuestion('notice')).toBe(false)
  })
})

describe('filledIndex', () => {
  const view = { buttons: ['Allow', "Don't allow"], cancelId: 1 }

  it('is the accepting button, and at the highest level the way out', () => {
    expect(filledIndex({ ...view, warning: false })).toBe(0)
    expect(filledIndex({ ...view, warning: true })).toBe(0)
    expect(filledIndex({ ...view, warning: 'highest' })).toBe(1)
  })
})
