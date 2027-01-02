import { describe, expect, it } from 'vitest'
import { cellAt, keyAt, makeGrid, nearestCell, nearestFree, placeAll, stepAside } from '../grid.js'

const plain = makeGrid(1000, 500, 98, 92, [])
const at = (key: string, x: number, y: number): { key: string, x: number, y: number } => ({ key, x, y })

describe('makeGrid', () => {
  it('fills the room with an even number of columns, each at least as wide as asked', () => {
    expect(plain).toMatchObject({ half: 5, rows: 5, cellWidth: 100, cellHeight: 100 })
    expect(plain.has({ x: -5, y: 0 }) && plain.has({ x: 4, y: 4 })).toBe(true)
    expect(plain.has({ x: 5, y: 0 }) || plain.has({ x: -6, y: 0 }) || plain.has({ x: 0, y: 5 }) || plain.has({ x: 0, y: -1 })).toBe(false)
  })

  it('has at least two columns and a row in the smallest window', () => {
    expect(makeGrid(60, 20, 98, 92, [])).toMatchObject({ half: 1, rows: 1 })
  })

  it('leaves out the cells something of the page stands on, and not those it only brushes', () => {
    const grid = makeGrid(1000, 500, 98, 92, [{ left: 300, top: -1, right: 705, bottom: 150 }])
    expect([-3, -2, 1, 2].map((x) => grid.has({ x, y: 0 }))).toEqual([true, false, false, true])
    expect(grid.has({ x: 0, y: 1 })).toBe(false)
    expect(grid.has({ x: 0, y: 2 })).toBe(true)
  })
})

describe('placeAll', () => {
  it('puts each thing where it was left', () => {
    expect([...placeAll([at('a', -5, 0), at('b', 4, 4)], plain)]).toEqual([['a', { x: -5, y: 0 }], ['b', { x: 4, y: 4 }]])
  })

  it('moves what this window has no room for to the nearest free place, and never two to one', () => {
    const small = makeGrid(400, 200, 98, 92, [])
    const places = placeAll([at('a', -5, 0), at('b', -5, 1), at('c', -2, 0)], small)
    expect(places.get('c')).toEqual({ x: -2, y: 0 })
    expect(places.get('a')).toEqual({ x: -2, y: 1 })
    expect(places.get('b')).toEqual({ x: -1, y: 1 })
    expect(new Set([...places.values()].map((cell) => JSON.stringify(cell))).size).toBe(3)
  })

  it('keeps clear of the search box, and leaves out what has no room at all', () => {
    const grid = makeGrid(200, 200, 98, 92, [{ left: 0, top: 0, right: 200, bottom: 100 }])
    const places = placeAll([at('a', 0, 0), at('b', 0, 0), at('c', 0, 0)], grid)
    expect([...places.values()].every((cell) => cell.y === 1)).toBe(true)
    expect(places.size).toBe(2)
  })
})

describe('finding a cell', () => {
  it('names the one under a point, and the one at the edge for a point outside', () => {
    expect(cellAt(plain, 501, 199)).toEqual({ x: 0, y: 1 })
    expect(cellAt(plain, -40, 9000)).toEqual({ x: -5, y: 4 })
  })

  it('looks for the nearest as the eye sees it', () => {
    const wide = makeGrid(1000, 200, 400, 20, [])
    expect(nearestFree(wide, { x: 0, y: 0 }, new Map([['a', { x: 0, y: 0 }]]))).toEqual({ x: 0, y: 1 })
    expect(nearestCell(makeGrid(400, 200, 98, 92, [{ left: 0, top: 0, right: 400, bottom: 90 }]), { x: 1, y: 0 })).toEqual({ x: 1, y: 1 })
  })

  it('answers null when Home is full', () => {
    const tiny = makeGrid(200, 100, 98, 92, [])
    expect(nearestFree(tiny, { x: 0, y: 0 }, new Map([['a', { x: 0, y: 0 }], ['b', { x: -1, y: 0 }]]))).toBeNull()
  })
})

describe('stepAside', () => {
  const places = new Map([['a', { x: 0, y: 0 }], ['b', { x: 1, y: 0 }]])

  it('moves the one on the cell to the nearest free place and no other', () => {
    const moved = stepAside(places, plain, { x: 0, y: 0 })
    expect(moved?.get('b')).toEqual({ x: 1, y: 0 })
    expect(moved?.get('a')).toEqual({ x: -1, y: 0 })
    expect(keyAt(places, { x: 0, y: 0 })).toBe('a')
  })

  it('changes nothing for a free cell, and answers null with nowhere to step', () => {
    expect(stepAside(places, plain, { x: 3, y: 3 })).toBe(places)
    expect(stepAside(new Map([['a', { x: 0, y: 0 }], ['b', { x: -1, y: 0 }]]), makeGrid(200, 100, 98, 92, []), { x: 0, y: 0 })).toBeNull()
  })
})
