import { describe, expect, it } from 'vitest'
import { PANEL_MIN_SIDE, validPanelRect } from '../panel-rect.js'

const WINDOW = { width: 1200, height: 800 }

describe('where a panel may sit', () => {
  it('keeps a rectangle of whole pixels that lies inside the window', () => {
    expect(validPanelRect({ x: 100, y: 80, width: 600, height: 400 }, WINDOW)).toEqual({ x: 100, y: 80, width: 600, height: 400 })
    expect(validPanelRect({ x: 0, y: 0, width: 1200, height: 800 }, WINDOW)).toEqual({ x: 0, y: 0, width: 1200, height: 800 })
  })

  it('refuses one that crosses an edge of the window, by a pixel in any direction', () => {
    expect(validPanelRect({ x: -1, y: 0, width: 300, height: 300 }, WINDOW)).toBeNull()
    expect(validPanelRect({ x: 0, y: -1, width: 300, height: 300 }, WINDOW)).toBeNull()
    expect(validPanelRect({ x: 901, y: 0, width: 300, height: 300 }, WINDOW)).toBeNull()
    expect(validPanelRect({ x: 0, y: 501, width: 300, height: 300 }, WINDOW)).toBeNull()
  })

  it('refuses a sliver, and a side smaller than a page can be read in', () => {
    expect(validPanelRect({ x: 0, y: 0, width: PANEL_MIN_SIDE - 1, height: 300 }, WINDOW)).toBeNull()
    expect(validPanelRect({ x: 0, y: 0, width: 300, height: PANEL_MIN_SIDE - 1 }, WINDOW)).toBeNull()
    expect(validPanelRect({ x: 0, y: 0, width: PANEL_MIN_SIDE, height: PANEL_MIN_SIDE }, WINDOW)).not.toBeNull()
  })

  it.each([
    ['a fraction', { x: 0.5, y: 0, width: 300, height: 300 }],
    ['not a number', { x: Number.NaN, y: 0, width: 300, height: 300 }],
    ['infinite', { x: 0, y: 0, width: Number.POSITIVE_INFINITY, height: 300 }],
    ['a string', { x: '0', y: 0, width: 300, height: 300 }],
    ['missing a side', { x: 0, y: 0, width: 300 }],
    ['null', null],
    ['text', 'a rectangle'],
    ['nothing', undefined]
  ])('refuses a rectangle that is %s', (_name, rect) => {
    expect(validPanelRect(rect, WINDOW)).toBeNull()
  })

  it('refuses everything in a window with no room', () => {
    expect(validPanelRect({ x: 0, y: 0, width: 100, height: 100 }, { width: 0, height: 0 })).toBeNull()
  })

  it('hands back a copy of the four numbers, never the object it was given', () => {
    const given = { x: 10, y: 10, width: 200, height: 200, extra: 'ignored' }
    const kept = validPanelRect(given, WINDOW)
    expect(kept).toEqual({ x: 10, y: 10, width: 200, height: 200 })
    expect(kept).not.toBe(given)
  })
})
