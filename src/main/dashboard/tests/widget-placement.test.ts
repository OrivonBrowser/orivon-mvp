import { describe, expect, it } from 'vitest'
import { MAX_PLACEMENTS, PlacementBook, clampToArea, inWindow, meetsMinimum, readRect, samePage } from '../widget-placement.js'

const AREA = { x: 0, y: 80, width: 1000, height: 600 }

describe('readRect', () => {
  it('takes four finite numbers with a size above zero', () => {
    expect(readRect(10, 20, 300, 200)).toEqual({ x: 10, y: 20, width: 300, height: 200 })
    expect(readRect(-50, -20, 300, 200)).toEqual({ x: -50, y: -20, width: 300, height: 200 })
  })

  it.each([
    ['a missing number', [undefined, 0, 10, 10]],
    ['a string', ['1', 0, 10, 10]],
    ['not a number', [NaN, 0, 10, 10]],
    ['infinity', [0, Infinity, 10, 10]],
    ['no width', [0, 0, 0, 10]],
    ['a negative height', [0, 0, 10, -1]],
    ['a size past any screen', [0, 0, 1e6, 10]],
    ['a corner past any screen', [1e9, 0, 10, 10]]
  ])('refuses %s', (_name, values) => {
    expect(readRect(...(values as [unknown, unknown, unknown, unknown]))).toBeNull()
  })
})

describe('clampToArea', () => {
  it('leaves a box inside the area as it is, in whole pixels', () => {
    expect(clampToArea({ x: 100, y: 200, width: 300, height: 150 }, AREA)).toEqual({ x: 100, y: 200, width: 300, height: 150 })
    expect(clampToArea({ x: 100.4, y: 200.6, width: 300, height: 150 }, AREA)).toEqual({ x: 100, y: 201, width: 300, height: 150 })
  })

  it('cuts a box that reaches over the toolbar, past the sides or past the bottom to the part inside the area', () => {
    expect(clampToArea({ x: 100, y: 20, width: 300, height: 150 }, AREA)).toEqual({ x: 100, y: 80, width: 300, height: 90 })
    expect(clampToArea({ x: -40, y: 100, width: 100, height: 100 }, AREA)).toEqual({ x: 0, y: 100, width: 60, height: 100 })
    expect(clampToArea({ x: 950, y: 600, width: 100, height: 200 }, AREA)).toEqual({ x: 950, y: 600, width: 50, height: 80 })
  })

  it('answers null for a box scrolled wholly out of the area, or touching its edge', () => {
    expect(clampToArea({ x: 100, y: -300, width: 300, height: 150 }, AREA)).toBeNull()
    expect(clampToArea({ x: 1000, y: 100, width: 50, height: 50 }, AREA)).toBeNull()
    expect(clampToArea({ x: 100, y: 680, width: 50, height: 50 }, AREA)).toBeNull()
  })

  it('follows a scroll report: the same box moved up by the scroll leaves at the top and returns at the bottom', () => {
    const at = (scroll: number) => clampToArea(inWindow({ x: 20, y: 700 - scroll, width: 200, height: 100 }, AREA, 1), AREA)
    expect(at(0)).toBeNull()
    expect(at(150)).toEqual({ x: 20, y: 630, width: 200, height: 50 })
    expect(at(400)).toEqual({ x: 20, y: 380, width: 200, height: 100 })
    expect(at(1000)).toBeNull()
  })
})

describe('inWindow', () => {
  it('moves the box to the corner of the area and scales it by the zoom', () => {
    expect(inWindow({ x: 10, y: 20, width: 100, height: 50 }, AREA, 1)).toEqual({ x: 10, y: 100, width: 100, height: 50 })
    expect(inWindow({ x: 10, y: 20, width: 100, height: 50 }, AREA, 2)).toEqual({ x: 20, y: 120, width: 200, height: 100 })
  })
})

describe('meetsMinimum', () => {
  it('compares each side with what the widget needs, and asks nothing of a widget that says nothing', () => {
    const rect = { x: 0, y: 0, width: 200, height: 100 }
    expect(meetsMinimum(rect, {})).toBe(true)
    expect(meetsMinimum(rect, { minWidth: 200, minHeight: 100 })).toBe(true)
    expect(meetsMinimum(rect, { minWidth: 201 })).toBe(false)
    expect(meetsMinimum(rect, { minHeight: 101 })).toBe(false)
  })
})

describe('samePage', () => {
  const PAGE = 'https://weather.eth/widget.html'

  it('holds the origin and the path, whatever the query or the fragment', () => {
    expect(samePage(PAGE, PAGE)).toBe(true)
    expect(samePage(`${PAGE}?city=oslo#top`, PAGE)).toBe(true)
  })

  it.each(['https://weather.eth/other.html', 'https://evil.example/widget.html', 'http://weather.eth/widget.html', 'about:blank', 'not a url'])('refuses %s', (target) => {
    expect(samePage(target, PAGE)).toBe(false)
  })
})

describe('PlacementBook', () => {
  const RECT = { x: 0, y: 0, width: 10, height: 10 }

  it('hands out a handle for each placement and finds it for its owner only', () => {
    const book = new PlacementBook<string>()
    const mine = book.place('tab-1', 'a', RECT)
    const other = book.place('tab-2', 'a', RECT)
    expect(mine?.handle).not.toBe(other?.handle)
    expect(book.find('tab-1', mine?.handle ?? '')).toBe(mine)
    expect(book.find('tab-2', mine?.handle ?? '')).toBeUndefined()
    expect(book.move('tab-2', mine?.handle ?? '', RECT)).toBeUndefined()
    expect(book.remove('tab-2', mine?.handle ?? '')).toBeUndefined()
    expect(book.of('tab-1')).toEqual([mine])
  })

  it('holds eight for a page and refuses the ninth, while another page still has room', () => {
    const book = new PlacementBook<string>()
    for (let n = 0; n < MAX_PLACEMENTS; n++) expect(book.place('tab-1', `w${String(n)}`, RECT)).not.toBeNull()
    expect(book.place('tab-1', 'w9', RECT)).toBeNull()
    expect(book.place('tab-2', 'w9', RECT)).not.toBeNull()
    const first = book.of('tab-1')[0]
    book.remove('tab-1', first?.handle ?? '')
    expect(book.place('tab-1', 'w9', RECT)).not.toBeNull()
  })

  it('moves a placement to a new rectangle and lists the owners that hold one', () => {
    const book = new PlacementBook<string>()
    const placed = book.place('tab-1', 'a', RECT)
    expect(book.move('tab-1', placed?.handle ?? '', { x: 5, y: 6, width: 7, height: 8 })?.rect).toEqual({ x: 5, y: 6, width: 7, height: 8 })
    expect(book.of('tab-1')[0]?.rect).toEqual({ x: 5, y: 6, width: 7, height: 8 })
    book.place('tab-2', 'b', RECT)
    expect(book.owners()).toEqual(['tab-1', 'tab-2'])
  })
})
