import { describe, expect, it } from 'vitest'
import { factsFloor, MIN_ROWS_PX } from '../facts-floor.js'

describe('the least height of the facts strip in the band over an Account\'s panel', () => {
  it('leaves the rows three lines under a headline of three lines and four chips', () => {
    // The strip starts at 218; its headline and chips end at 458 and the rows begin 10 below, as the sheet draws a long headline with four chips.
    expect(factsFloor({ stripTop: 218, padBottom: 12, rows: { top: 468, content: 99 }, lastBottom: 468 })).toBe(468 - 218 + MIN_ROWS_PX + 12)
  })

  it('leaves rows shorter than the least all their own height', () => {
    expect(factsFloor({ stripTop: 0, padBottom: 12, rows: { top: 50, content: 18 }, lastBottom: 50 })).toBe(80)
  })

  it('holds the whole of a strip that has no rows, down to its last line and the padding under it', () => {
    expect(factsFloor({ stripTop: 100, padBottom: 12, rows: null, lastBottom: 260.4 })).toBe(173)
  })

  it('rounds up, so no part of a line is cut', () => {
    expect(factsFloor({ stripTop: 0, padBottom: 12, rows: { top: 40.2, content: 1000 }, lastBottom: 40.2 })).toBe(Math.ceil(40.2 + MIN_ROWS_PX + 12))
  })
})
