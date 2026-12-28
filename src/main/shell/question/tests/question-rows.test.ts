import { describe, expect, it } from 'vitest'
import { doublePressNote, liveDoublePress, onIds, type DoublePressSpec, type QuestionChoice } from '../question-rows.js'

const row = (id: string, over: Partial<QuestionChoice> = {}): QuestionChoice => ({ id, icon: 'fs', message: id, ...over })
const spec = (over: Partial<DoublePressSpec> = {}): DoublePressSpec => ({ buttons: ['Only this time', 'Allow on this site', 'Not now'], ...over })

describe('liveDoublePress', () => {
  const rows = [row('read', { risk: 'low', on: true }), row('send', { risk: 'high' })]

  it('is the static double-press buttons while no risky row is on', () => {
    expect(liveDoublePress(spec({ doublePress: [2], doublePressWhenRisky: [0, 1], choices: rows }), undefined)).toEqual([2])
    expect(liveDoublePress(spec({ choices: rows }), undefined)).toEqual([])
  })

  it('adds the risky-only buttons while a high or severe row is switched on, and drops them when it is off', () => {
    const asked = spec({ doublePressWhenRisky: [0, 1], choices: rows })
    expect(liveDoublePress(asked, new Set(['read', 'send']))).toEqual([0, 1])
    expect(liveDoublePress(asked, new Set(['read']))).toEqual([])
    expect(liveDoublePress(spec({ doublePressWhenRisky: [1], choices: [row('wipe', { risk: 'severe' })] }), new Set(['wipe']))).toEqual([1])
  })

  it('reads the rows marked on until the person has moved a switch, and then only the ones left on', () => {
    const asked = spec({ doublePressWhenRisky: [1], choices: [row('send', { risk: 'high', on: true })] })
    expect(liveDoublePress(asked, undefined)).toEqual([1])
    expect(liveDoublePress(asked, new Set())).toEqual([])
  })

  it('counts a fixed row as always on, and a medium row as never making a press double', () => {
    expect(liveDoublePress(spec({ doublePressWhenRisky: [1], choices: [row('own', { risk: 'severe', fixed: true })] }), new Set())).toEqual([1])
    expect(liveDoublePress(spec({ doublePressWhenRisky: [1], choices: [row('mid', { risk: 'medium', on: true })] }), undefined)).toEqual([])
  })

  it('keeps each button once, in order', () => {
    expect(liveDoublePress(spec({ doublePress: [1], doublePressWhenRisky: [1, 0], choices: [row('send', { risk: 'high', on: true })] }), undefined)).toEqual([0, 1])
  })
})

describe('doublePressNote', () => {
  const asked = spec({ doublePress: [2], doublePressNote: 'Press Not now twice: it grants everything.', doublePressWhenRisky: [0, 1] })

  it('names the buttons a risky row turned by their own labels', () => {
    expect(doublePressNote(spec({ doublePressWhenRisky: [1] }), [1])).toBe('Press Allow on this site twice: a high-risk row is on.')
    expect(doublePressNote(spec({ doublePressWhenRisky: [0, 1] }), [0, 1])).toBe('Press Only this time or Allow on this site twice: a high-risk row is on.')
  })

  it('says the caller\'s own line for its fixed buttons, before the one about rows, and nothing when none applies', () => {
    expect(doublePressNote(asked, [0, 1, 2])).toBe('Press Not now twice: it grants everything. Press Only this time or Allow on this site twice: a high-risk row is on.')
    expect(doublePressNote(asked, [2])).toBe('Press Not now twice: it grants everything.')
    expect(doublePressNote(spec({ doublePressWhenRisky: [1] }), [])).toBe('')
    expect(doublePressNote(spec({ doublePressNote: 'stray' }), [])).toBe('')
  })
})

describe('onIds', () => {
  it('keeps the offered ids that are named, once and in the order offered, and every fixed row', () => {
    const rows = [row('a'), row('b', { fixed: true }), row('c')]
    expect(onIds(rows, ['c', 'a', 'x', 'c'])).toEqual(['a', 'b', 'c'])
    expect(onIds(rows, undefined)).toEqual(['b'])
  })
})
