import { describe, expect, it } from 'vitest'
import { placeInArea, reportedRect } from '../package-gui-place.js'

const AREA = { x: 0, y: 80, width: 1000, height: 600 }

describe('the place a package page reports for its body', () => {
  it('is four finite numbers, rounded to whole pixels', () => {
    expect(reportedRect({ x: 0, y: 64.4, width: 999.6, height: 500 })).toEqual({ x: 0, y: 64, width: 1000, height: 500 })
  })

  it('is refused when it is anything else', () => {
    const bad: unknown[] = [undefined, null, 4, 'x', [], {}, { x: 0, y: 0, width: 10 }, { x: 0, y: 0, width: 10, height: 10, extra: 1 }, { x: -1, y: 0, width: 10, height: 10 },
      { x: 0, y: 0, width: Number.NaN, height: 10 }, { x: 0, y: 0, width: Infinity, height: 10 }, { x: 0, y: 0, width: '10', height: 10 }, { x: 0, y: 0, width: 10, height: 30_000 }]
    for (const each of bad) expect(reportedRect(each), JSON.stringify(each)).toBeUndefined()
  })
})

describe('where a package page is drawn in the window', () => {
  it('is the place it reported, moved to the corner of the tab\'s area', () => {
    expect(placeInArea({ x: 0, y: 64, width: 1000, height: 536 }, AREA, 1)).toEqual({ x: 0, y: 144, width: 1000, height: 536 })
  })

  it('follows the page\'s zoom', () => {
    expect(placeInArea({ x: 10, y: 20, width: 400, height: 300 }, AREA, 1.5)).toEqual({ x: 15, y: 110, width: 600, height: 450 })
  })

  it('is cut to the area, so it is never drawn over the browser\'s own controls', () => {
    expect(placeInArea({ x: -50, y: -100, width: 2000, height: 5000 }, AREA, 1)).toEqual(AREA)
    expect(placeInArea({ x: 950, y: 500, width: 400, height: 400 }, AREA, 1)).toBeNull()
  })

  it('is none when what is left is too small to be a page, or the zoom is not a size', () => {
    expect(placeInArea({ x: 0, y: 580, width: 1000, height: 100 }, AREA, 1)).toBeNull()
    expect(placeInArea({ x: 0, y: 0, width: 500, height: 500 }, AREA, 0)).toBeNull()
    expect(placeInArea({ x: 0, y: 0, width: 500, height: 500 }, AREA, Number.NaN)).toBeNull()
  })
})
