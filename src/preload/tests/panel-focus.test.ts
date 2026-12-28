import { describe, expect, it } from 'vitest'
import { nextIndex } from '../panel-focus.js'

describe('the next control of an Account\'s panel', () => {
  it('goes on to the next and wraps round at the end', () => {
    expect(nextIndex(4, 0, false)).toBe(1)
    expect(nextIndex(4, 3, false)).toBe(0)
  })

  it('goes back to the one before and wraps round at the start', () => {
    expect(nextIndex(4, 2, true)).toBe(1)
    expect(nextIndex(4, 0, true)).toBe(3)
  })

  it('starts at the first, or at the last going back, when nothing in the panel has the keyboard', () => {
    expect(nextIndex(3, -1, false)).toBe(0)
    expect(nextIndex(3, -1, true)).toBe(2)
  })

  it('stays on the only control, and moves nowhere when there is none', () => {
    expect(nextIndex(1, 0, false)).toBe(0)
    expect(nextIndex(1, 0, true)).toBe(0)
    expect(nextIndex(0, -1, false)).toBe(-1)
  })
})
