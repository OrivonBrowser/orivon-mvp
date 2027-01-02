import { describe, expect, it } from 'vitest'
import { bodyHeight, boxOf, cellStep, COLUMN_WIDTH, DEFAULT_BODY_HEIGHT, hasRoom, inSight, movesOf, NO_WIDGETS, readPlacement, readWidgets, rowsOfWidgets, sameBox, spansBothColumns } from '../widgets-model.js'

const WEATHER = { id: 'https://weather.eth#widget:weather', name: 'Weather', origin: 'weather.eth', minWidth: 200, minHeight: 240 }

describe('the widgets main answered', () => {
  it('reads the list in its order, with the room each widget needs and null where it says nothing', () => {
    expect(readWidgets({ widgets: [WEATHER, { ...WEATHER, id: 'b', name: 'Clock', minWidth: null, minHeight: undefined }], editable: true })).toEqual({
      widgets: [WEATHER, { id: 'b', name: 'Clock', origin: 'weather.eth', minWidth: null, minHeight: null }],
      editable: true
    })
  })

  it('is not editable unless main says so', () => {
    expect(readWidgets({ widgets: [WEATHER] }).editable).toBe(false)
    expect(readWidgets({ widgets: [WEATHER], editable: 'yes' }).editable).toBe(false)
  })

  it('reads the words that say the order is held, and none unless main sends text of a length the page draws', () => {
    expect(readWidgets({ widgets: [WEATHER], editable: true, orderHeld: 'The order cannot be changed now.' }).orderHeld).toBe('The order cannot be changed now.')
    for (const held of [undefined, null, '', 7, true, 'x'.repeat(401)]) expect(readWidgets({ widgets: [WEATHER], editable: true, orderHeld: held }).orderHeld).toBeUndefined()
  })

  it('lets a widget move up and down unless it is at the end of the list, and none while the order is held', () => {
    const two = readWidgets({ widgets: [WEATHER, { ...WEATHER, id: 'b' }], editable: true })
    expect(movesOf(two, 0)).toEqual({ up: false, down: true })
    expect(movesOf(two, 1)).toEqual({ up: true, down: false })
    const held = readWidgets({ widgets: [WEATHER, { ...WEATHER, id: 'b' }], editable: true, orderHeld: 'Held.' })
    expect(movesOf(held, 0)).toEqual({ up: false, down: false, why: 'Held.' })
    expect(movesOf(held, 1)).toEqual({ up: false, down: false, why: 'Held.' })
  })

  it('leaves out a record that is not one, a repeat and a size that is no number above zero', () => {
    const list = readWidgets({ widgets: [null, 4, {}, { ...WEATHER, name: '' }, { ...WEATHER, origin: 7 }, WEATHER, WEATHER, { ...WEATHER, id: 'c', minWidth: -3, minHeight: Number.NaN }], editable: true })
    expect(list.widgets.map((widget) => widget.id)).toEqual([WEATHER.id, 'c'])
    expect(list.widgets[1]).toMatchObject({ minWidth: null, minHeight: null })
  })

  it('reads at most eight and text no longer than the page draws', () => {
    const many = Array.from({ length: 12 }, (_, index) => ({ ...WEATHER, id: `w${String(index)}` }))
    expect(readWidgets({ widgets: many, editable: true }).widgets).toHaveLength(8)
    expect(readWidgets({ widgets: [{ ...WEATHER, name: 'x'.repeat(321) }] }).widgets).toEqual([])
  })

  it('reads nothing from an answer of the wrong shape', () => {
    for (const answer of [null, undefined, 'x', 7, [], {}, { widgets: 'no' }, { widgets: {} }]) expect(readWidgets(answer)).toEqual(NO_WIDGETS)
  })

  it('reads the handle of a placement, and none when the widget could not be placed', () => {
    expect(readPlacement({ placement: 'p3' })).toBe('p3')
    for (const answer of [null, undefined, true, 'p3', {}, { placement: 3 }, { placement: '' }]) expect(readPlacement(answer)).toBeNull()
  })
})

describe('where a widget sits in the page', () => {
  it('is as tall as it asks and never less than the usual place', () => {
    expect(bodyHeight({ minHeight: null })).toBe(DEFAULT_BODY_HEIGHT)
    expect(bodyHeight({ minHeight: 80 })).toBe(DEFAULT_BODY_HEIGHT)
    expect(bodyHeight({ minHeight: 240.2 })).toBe(241)
  })

  it('takes both columns when it needs more than one holds', () => {
    expect(spansBothColumns({ minWidth: null })).toBe(false)
    expect(spansBothColumns({ minWidth: COLUMN_WIDTH })).toBe(false)
    expect(spansBothColumns({ minWidth: COLUMN_WIDTH + 1 })).toBe(true)
  })

  it('reads a place from a client rectangle, and says whether a view can fill it', () => {
    const box = boxOf({ left: 24, top: 300.5, width: 290, height: 180 })
    expect(box).toEqual({ x: 24, y: 300.5, width: 290, height: 180 })
    expect(hasRoom(box)).toBe(true)
    expect(hasRoom({ ...box, width: 0 })).toBe(false)
    expect(hasRoom({ ...box, height: 0.4 })).toBe(false)
  })

  it('tells a place that moved from one that only shivered', () => {
    const box = { x: 24, y: 300, width: 290, height: 180 }
    expect(sameBox(null, box)).toBe(false)
    expect(sameBox(box, { ...box, y: 300.4 })).toBe(true)
    expect(sameBox(box, { ...box, y: 300.5 })).toBe(false)
    expect(sameBox(box, { ...box, width: 289 })).toBe(false)
  })
})

describe('the rows of the Widgets screen', () => {
  const plain = { minWidth: null, minHeight: null }
  const many = (count: number): Array<typeof plain> => Array.from({ length: count }, () => plain)

  it('are one while the widgets fit side by side, and more only when they do not', () => {
    expect([1, 2, 5, 6, 8].map((count) => rowsOfWidgets(many(count), 1824, 754))).toEqual([1, 1, 1, 2, 2])
    expect(rowsOfWidgets([{ ...plain, minWidth: 600 }, plain], 720, 754)).toBe(2)
  })

  it('are never more than the window shows whole', () => {
    expect(rowsOfWidgets(many(8), 528, 480)).toBe(2)
    expect(rowsOfWidgets(many(8), 528, 300)).toBe(1)
    expect(rowsOfWidgets([{ ...plain, minHeight: 900 }, plain], 300, 500)).toBe(1)
  })
})

describe('a place on a screen beside the one in front', () => {
  it('is out of sight until any of it is in the window', () => {
    const box = { x: 24, y: 300, width: 290, height: 180 }
    expect([24, 999, -289].map((x) => inSight({ ...box, x }, 1000))).toEqual([true, true, true])
    expect([1000, -290, -1900].map((x) => inSight({ ...box, x }, 1000))).toEqual([false, false, false])
  })
})

describe('what a measured cell asks for', () => {
  const box = { x: 24, y: 300, width: 290, height: 180 }
  const fresh = { asked: false, placed: false, last: null, failed: null }

  it('asks for a widget once its cell has room, and not before', () => {
    expect(cellStep(fresh, box)).toBe('ask')
    expect(cellStep(fresh, { ...box, height: 0 })).toBe('wait')
  })

  it('leaves a request that main has not answered yet', () => {
    expect(cellStep({ ...fresh, asked: true, last: box }, { ...box, y: 340 })).toBe('wait')
  })

  it('asks again for a refused place only when the cell has another size', () => {
    const refused = { ...fresh, failed: box }
    expect(cellStep(refused, box)).toBe('wait')
    expect(cellStep(refused, { ...box, y: 340 })).toBe('wait')
    expect(cellStep(refused, { ...box, width: 240 })).toBe('ask')
    expect(cellStep(refused, { ...box, height: 200 })).toBe('ask')
  })

  it('tells main a placed widget moved, and not that it only shivered', () => {
    const placed = { asked: true, placed: true, last: box, failed: null }
    expect(cellStep(placed, box)).toBe('wait')
    expect(cellStep(placed, { ...box, y: 300.4 })).toBe('wait')
    expect(cellStep(placed, { ...box, y: 340 })).toBe('follow')
    expect(cellStep(placed, { ...box, width: 0 })).toBe('wait')
  })
})
