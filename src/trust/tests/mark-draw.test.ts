import { describe, expect, it } from 'vitest'
import { MARK_LIMITS } from '../../contracts/index.js'
import { MAX_ITEMS, MAX_SLOT, MAX_VERSION, MAX_WORDS, readDraw, readWatchMessage } from '../mark-draw.js'

const DRAW = { slot: 3, v: 5, mark: 'web25', warned: false, look: undefined, words: 'Web2.5: judged Level 3 by P. Press for details', result: { graded: 'web25', level: 3, provider: 'P' } }

describe('readDraw', () => {
  it('reads what main writes, after a trip through JSON', () => {
    expect(readDraw(JSON.parse(JSON.stringify(DRAW)))).toEqual({ ...DRAW, look: undefined })
    expect(readDraw({ ...DRAW, result: undefined })?.result).toBeUndefined()
  })

  it('reads warned: true in a result, and a result without it stays without it', () => {
    expect(readDraw(JSON.parse(JSON.stringify({ ...DRAW, warned: true, result: { ...DRAW.result, warned: true } })))?.result).toEqual({ graded: 'web25', level: 3, provider: 'P', warned: true })
    expect(readDraw({ ...DRAW, result: { graded: 'unscored', warned: true } })?.result).toEqual({ graded: 'unscored', warned: true })
    expect(Object.keys(readDraw(DRAW)?.result ?? {})).not.toContain('warned')
    expect(readDraw({ ...DRAW, result: { graded: 'web25', warned: undefined } })?.result).toEqual({ graded: 'web25' })
  })

  it('reads the added marks of a result, and no more than a verdict adds', () => {
    const marks = [{ id: 'audited', label: 'Audited' }]
    expect(readDraw({ ...DRAW, result: { graded: 'web3', level: 4, provider: 'P', providerMarks: marks } })?.result?.providerMarks).toEqual(marks)
    expect(readDraw({ ...DRAW, result: { graded: 'web3', providerMarks: Array.from({ length: 5 }, () => marks[0]) } })).toBeUndefined()
    expect(readDraw({ ...DRAW, result: { graded: 'web3', providerMarks: [{ id: 'Bad Id', label: 'x' }] } })).toBeUndefined()
  })

  it.each([
    ['a slot past the bound', { slot: MAX_SLOT + 1 }], ['a draw with no version', { v: undefined }], ['a version below zero', { v: -1 }], ['a version past the bound', { v: MAX_VERSION + 1 }], ['a negative slot', { slot: -1 }], ['a fractional slot', { slot: 1.5 }], ['a grade it does not draw', { mark: 'web4' }],
    ['a warning that is not a boolean', { warned: 'yes' }], ['words with a control character', { words: 'a\u0000b' }], ['empty words', { words: '' }],
    ['words past the bound', { words: 'w'.repeat(MAX_WORDS + 1) }], ['a result with an unknown grade', { result: { graded: 'web4' } }], ['a result with a level of 9', { result: { graded: 'web2', level: 9 } }],
    ['a result with a provider that is not text', { result: { graded: 'web2', provider: 4 } }], ['a result whose warned is false', { result: { graded: 'web2', warned: false } }],
    ['a result whose warned is not a boolean', { result: { graded: 'web2', warned: 'yes' } }]
  ])('refuses %s', (_name, over) => {
    expect(readDraw({ ...DRAW, ...over })).toBeUndefined()
  })

  it('refuses a value that is not an object', () => {
    for (const value of [null, undefined, 'x', 4, []]) expect(readDraw(value)).toBeUndefined()
  })

  it('drops a look it cannot read and still draws the mark', () => {
    expect(readDraw({ ...DRAW, look: { by: 'P', graded: { id: 'web3', label: 'x', tone: 'red', ink: {} } } })?.look).toBeUndefined()
  })
})

describe('readWatchMessage', () => {
  it('reads the three messages the watcher sends', () => {
    expect(readWatchMessage({ type: 'hello', extra: 1 })).toEqual({ type: 'hello' })
    expect(readWatchMessage({ type: 'press', doc: 'abc', slot: 4 })).toEqual({ type: 'press', doc: 'abc', slot: 4 })
    expect(readWatchMessage({ type: 'subjects', doc: 'abc', items: [{ slot: 1, v: 9, of: 'ipfs://a', size: 's', mark: 'web3' }] })).toEqual({ type: 'subjects', doc: 'abc', items: [{ slot: 1, v: 9, of: 'ipfs://a', size: 's' }] })
  })

  it('keeps a subject one past the bound, which is how main tells it was longer', () => {
    const of = 'x'.repeat(MARK_LIMITS.subjectChars + 1)
    expect(readWatchMessage({ type: 'subjects', doc: 'd', items: [{ slot: 0, v: 1, of, size: 'm' }] })).toMatchObject({ items: [{ of }] })
    expect(readWatchMessage({ type: 'subjects', doc: 'd', items: [{ slot: 0, v: 1, of: `${of}x`, size: 'm' }] })).toBeUndefined()
  })

  it.each([
    ['a missing document', { type: 'press', slot: 1 }], ['a document that is empty', { type: 'press', doc: '', slot: 1 }], ['a document that is too long', { type: 'press', doc: 'd'.repeat(65), slot: 1 }],
    ['a slot that is not an integer', { type: 'press', doc: 'd', slot: '1' }], ['too many items', { type: 'subjects', doc: 'd', items: Array.from({ length: MAX_ITEMS + 1 }, (_, slot) => ({ slot, v: 1, of: 'a', size: 'm' })) }],
    ['an item with a size it does not draw', { type: 'subjects', doc: 'd', items: [{ slot: 0, v: 1, of: 'a', size: 'l' }] }], ['an item whose subject is not text', { type: 'subjects', doc: 'd', items: [{ slot: 0, v: 1, of: 4, size: 'm' }] }],
    ['an item with no version', { type: 'subjects', doc: 'd', items: [{ slot: 0, of: 'a', size: 'm' }] }], ['an item with a version that is not an integer', { type: 'subjects', doc: 'd', items: [{ slot: 0, v: 0.5, of: 'a', size: 'm' }] }],
    ['items that are not a list', { type: 'subjects', doc: 'd', items: 'x' }], ['a type it does not know', { type: 'fire', doc: 'd' }]
  ])('refuses %s', (_name, message) => {
    expect(readWatchMessage(message)).toBeUndefined()
  })
})
