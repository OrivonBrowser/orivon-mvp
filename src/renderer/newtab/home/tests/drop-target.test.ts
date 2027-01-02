import { describe, expect, it } from 'vitest'
import { appItem, type Item, type Placed } from '../arrangement.js'
import { DOCK_JOIN_MS, dockTarget, homeTarget, ICON_MIDDLE, STEP_ASIDE_MS, type DockShape, type DropTarget } from '../drop-target.js'
import { makeGrid } from '../grid.js'

const grid = makeGrid(1000, 500, 98, 92, [])
const placed = (item: Item, x: number, y: number): Placed => ({ ...item, x, y })
const [a, b] = [placed(appItem('a'), 0, 1), placed(appItem('b'), 2, 1)]
const held = appItem('c')
const folder: Item = { key: 'f', name: 'F', apps: ['x', 'y'] }
const long = (): number => 10_000
const now = (): number => 0
/** The middle of the icon in a cell. */
const icon = (x: number, y: number): [number, number] => [(x + 5.5) * 100, y * 100 + ICON_MIDDLE]

describe('homeTarget', () => {
  it('lands on an empty place, wherever in it the pointer is', () => {
    expect(homeTarget(grid, [a, b], held, 401, 399, now)).toMatchObject({ kind: 'cell', to: { x: -1, y: 3 }, aside: false })
  })

  it('joins an app under the middle of its icon at once', () => {
    const [x, y] = icon(0, 1)
    expect(homeTarget(grid, [a, b], held, x + 10, y - 10, now)).toMatchObject({ kind: 'join', shelf: 'home', key: a.key })
  })

  it('goes beside an app it only passes over, and has it step aside once held there', () => {
    const [x, y] = icon(0, 1)
    expect(homeTarget(grid, [a, b], held, x + 45, y, now)).toMatchObject({ kind: 'cell', aside: false })
    const stayed = homeTarget(grid, [a, b], held, x + 45, y, () => STEP_ASIDE_MS)
    expect(stayed).toMatchObject({ kind: 'cell', to: { x: 0, y: 1 }, aside: true })
    expect(stayed?.kind === 'cell' && stayed.places.get(a.key)).not.toEqual({ x: 0, y: 1 })
  })

  it('never puts a folder into an app: that one steps aside', () => {
    const [x, y] = icon(0, 1)
    expect(homeTarget(grid, [a, b], folder, x, y, long)).toMatchObject({ kind: 'cell', to: { x: 0, y: 1 }, aside: true })
  })

  it('does not count the held thing, nor the same app already on Home', () => {
    const [x, y] = icon(0, 1)
    expect(homeTarget(grid, [a, b], a, x, y, now)).toMatchObject({ kind: 'cell', to: { x: 0, y: 1 }, aside: false })
    expect(homeTarget(grid, [a, b], appItem('a'), x, y, now)).toMatchObject({ kind: 'cell', to: { x: 0, y: 1 }, aside: false })
  })

  it('goes to the nearest place from over the search box', () => {
    const boxed = makeGrid(1000, 500, 98, 92, [{ left: 200, top: 0, right: 800, bottom: 100 }])
    expect(homeTarget(boxed, [], held, 550, 20, now)).toMatchObject({ kind: 'cell', to: { x: 0, y: 1 } })
  })
})

describe('dockTarget', () => {
  const shape: DockShape = { middle: 500, step: 74, rest: 100, lead: 9, room: 4 }
  const dock = [appItem('p'), appItem('q')]
  const [p, q] = dock as [Item, Item]
  // Two things are 248 wide from 376 and their icons at 422 and 496. With a gap they are 322 wide from 339, and the three places are at 385, 459 and 533.
  const open = (index: number): DropTarget => ({ kind: 'dock', index, open: true })

  it('opens a gap before, between or after the ones there', () => {
    expect([370, 390, 459, 530, 640].map((x) => dockTarget(shape, dock, held, x, null, now))).toEqual([open(0), open(0), open(1), open(2), open(2)])
  })

  it('opens none while it may yet join the one it is over, and joins it after a moment', () => {
    expect(dockTarget(shape, dock, held, 424, null, now)).toEqual({ kind: 'dock', index: 1, open: false })
    expect(dockTarget(shape, dock, held, 424, { kind: 'dock', index: 1, open: false }, () => DOCK_JOIN_MS)).toEqual({ kind: 'join', shelf: 'dock', key: p.key, gap: null })
  })

  it('leaves the one it comes to where it is until the pointer is past its middle', () => {
    // The gap is at the left and q stands in the third place.
    expect([490, 505, 520, 545].map((x) => dockTarget(shape, dock, held, x, open(0), now))).toEqual([open(1), open(0), open(0), open(0)])
    expect(dockTarget(shape, dock, held, 556, open(0), now)).toEqual(open(2))
    expect(dockTarget(shape, dock, held, 362, open(2), now)).toEqual(open(0))
  })

  it('joins one beside an open gap with the gap still there, so that nothing moves under the pointer', () => {
    expect(dockTarget(shape, dock, held, 533, open(1), () => DOCK_JOIN_MS)).toEqual({ kind: 'join', shelf: 'dock', key: q.key, gap: 1 })
    expect(dockTarget(shape, dock, held, 535, { kind: 'join', shelf: 'dock', key: q.key, gap: 1 }, () => DOCK_JOIN_MS)).toEqual({ kind: 'join', shelf: 'dock', key: q.key, gap: 1 })
  })

  it('never joins a folder to an app: it passes', () => {
    expect(dockTarget(shape, dock, folder, 536, open(1), long)).toEqual(open(2))
  })

  it('has no room for one more when full, but still for one of its own and for a folder there', () => {
    const full = ['1', '2', '3', '4'].map(appItem)
    expect(dockTarget(shape, full, held, 300, null, now)).toEqual({ kind: 'dock-full' })
    expect(dockTarget(shape, full, full[3] as Item, 250, null, now)).toEqual(open(0))
    // Four things: 396 wide from 302, the first icon at 348.
    expect(dockTarget(shape, full, held, 348, null, long)).toMatchObject({ kind: 'join', key: full[0]?.key })
  })
})
