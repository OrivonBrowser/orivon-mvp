import { describe, expect, it } from 'vitest'
import { MARK_LABELS, markOfLevel, web3Mark, type MarkId } from '../web3-mark.js'

const LEVELS = [1, 2, 3, 4] as const

describe('the mark vocabulary', () => {
  it('names five marks, each with a label of its own', () => {
    expect(Object.keys(MARK_LABELS)).toEqual(['web2', 'web25', 'web3', 'unscored', 'unprotected'])
    expect(Object.values(MARK_LABELS)).toEqual(['Web2', 'Web2.5', 'Web3', 'Web?', 'Unprotected'])
  })
})

describe('markOfLevel', () => {
  it('is web2 at Level 1, web25 at Levels 2 and 3, web3 at Level 4', () => {
    expect(LEVELS.map((level) => markOfLevel(level))).toEqual<MarkId[]>(['web2', 'web25', 'web25', 'web3'])
  })

  it('is unscored at Level 2 only, while no provider has scored the site', () => {
    expect(markOfLevel(2, true)).toBe('unscored')
    expect(LEVELS.filter((level) => level !== 2).map((level) => markOfLevel(level, true))).toEqual<MarkId[]>(['web2', 'web25', 'web3'])
  })

  it('is unprotected at Level 1 only, for a page that came over plain HTTP', () => {
    expect(markOfLevel(1, false, true)).toBe('unprotected')
    expect(LEVELS.filter((level) => level !== 1).map((level) => markOfLevel(level, false, true))).toEqual<MarkId[]>(['web25', 'web25', 'web3'])
  })

  it('reads a Level 1 page that is both unscored and unprotected as unprotected', () => {
    expect(markOfLevel(1, true, true)).toBe('unprotected')
  })
})

describe('web3Mark', () => {
  it('is the label of the mark markOfLevel picks', () => {
    expect(web3Mark(1)).toBe('Web2')
    expect(web3Mark(2, true)).toBe('Web?')
    expect(web3Mark(3)).toBe('Web2.5')
    expect(web3Mark(1, false, true)).toBe('Unprotected')
  })
})
