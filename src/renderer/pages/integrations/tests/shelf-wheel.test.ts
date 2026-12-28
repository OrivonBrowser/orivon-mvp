import { describe, expect, it } from 'vitest'
import { LINE_PX, shelfWheelPixels } from '../shelf-wheel.js'
import type { WheelFacts } from '../shelf-wheel.js'

const room = { overflows: true, width: 900 }
const turn = (extra: Partial<WheelFacts>): WheelFacts => ({ deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, ...extra })

describe('a turn of the wheel over the shelf', () => {
  it('moves a shelf that overflows sideways by what the turn says, in pixels, down being to the right', () => {
    expect(shelfWheelPixels(turn({ deltaY: 100 }), room)).toBe(100)
    expect(shelfWheelPixels(turn({ deltaY: -120 }), room)).toBe(-120)
  })

  it('reads a wheel that reports lines and pages as pixels', () => {
    expect(shelfWheelPixels(turn({ deltaY: 3, deltaMode: 1 }), room)).toBe(3 * LINE_PX)
    expect(shelfWheelPixels(turn({ deltaY: -1, deltaMode: 1 }), room)).toBe(-LINE_PX)
    expect(shelfWheelPixels(turn({ deltaY: 1, deltaMode: 2 }), room)).toBe(900)
  })

  it('leaves the page to scroll when the shelf holds all its cards', () => {
    expect(shelfWheelPixels(turn({ deltaY: 100 }), { overflows: false, width: 900 })).toBeNull()
  })

  it('leaves a sideways swipe to the browser, which scrolls the shelf itself', () => {
    expect(shelfWheelPixels(turn({ deltaX: 80 }), room)).toBeNull()
    expect(shelfWheelPixels(turn({ deltaX: -80, deltaY: 6 }), room)).toBeNull()
    expect(shelfWheelPixels(turn({ deltaX: 30, deltaY: 30 }), room)).toBeNull()
  })

  it('takes a turn that is mostly vertical even when it drifts a little sideways', () => {
    expect(shelfWheelPixels(turn({ deltaX: 4, deltaY: 90 }), room)).toBe(90)
  })

  it('leaves a turn with the control key (a zoom), an empty turn and a mode it does not know', () => {
    expect(shelfWheelPixels(turn({ deltaY: 100, ctrlKey: true }), room)).toBeNull()
    expect(shelfWheelPixels(turn({}), room)).toBeNull()
    expect(shelfWheelPixels(turn({ deltaY: 100, deltaMode: 7 }), room)).toBeNull()
  })
})
