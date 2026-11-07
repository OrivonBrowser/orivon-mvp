import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installListDrag } from '../drag-list.js'
import type { DropTarget, ListDragHost } from '../drag-list.js'

type Handler = (event: Record<string, unknown>) => void
type Listeners = Map<string, Handler[]>

function listeners () {
  const map: Listeners = new Map()
  return {
    map,
    add: (type: string, handler: Handler) => { map.set(type, [...(map.get(type) ?? []), handler]) },
    remove: (type: string, handler: Handler) => { map.set(type, (map.get(type) ?? []).filter((each) => each !== handler)) },
    fire: (type: string, event: Record<string, unknown> = {}) => { for (const handler of map.get(type) ?? []) handler(event) }
  }
}

function classList () {
  const set = new Set<string>()
  return { set, add: (name: string) => set.add(name), remove: (name: string) => set.delete(name) }
}

function fakeElement () {
  const classes = classList()
  const attributes = new Set<string>()
  return {
    classes,
    attributes,
    style: {} as Record<string, string>,
    removed: false,
    classList: classes,
    append: vi.fn(),
    remove () { this.removed = true },
    setAttribute: (name: string) => attributes.add(name),
    removeAttribute: (name: string) => attributes.delete(name)
  }
}

const GRIP = '.grip'

function fakeRow (id: string, top: number, folder = false) {
  const base = fakeElement()
  const grip = { closest: (selector: string) => selector === GRIP ? grip : null }
  const cell = { closest: (selector: string) => selector === GRIP ? null : null }
  const row = {
    ...base,
    id,
    folder,
    grip,
    cell,
    contains: (node: unknown) => node === row || node === grip || node === cell,
    getBoundingClientRect: () => ({ top, bottom: top + 20 })
  }
  return row
}

describe('dragging the rows of a list', () => {
  let win: ReturnType<typeof listeners>
  let doc: ReturnType<typeof listeners>
  let body: ReturnType<typeof classList>
  let rows: ReturnType<typeof fakeRow>[]
  let pane: ReturnType<typeof listeners> & ReturnType<typeof fakeElement> & { scrollTop: number, getBoundingClientRect: () => object }
  let host: ListDragHost
  let drops: Array<[readonly string[], DropTarget]>
  let ended: number
  let outside: ((x: number, y: number) => DropTarget | null | undefined) | undefined

  const press = (row: ReturnType<typeof fakeRow>, part: 'grip' | 'cell' = 'grip'): void => {
    pane.fire('pointerdown', { button: 0, clientX: 10, clientY: row.getBoundingClientRect().top + 5, target: row[part] })
  }
  const move = (x: number, y: number, buttons = 1): void => { win.fire('pointermove', { buttons, clientX: x, clientY: y }) }
  const dragFrom = (row: ReturnType<typeof fakeRow>): void => { press(row); move(10, row.getBoundingClientRect().top + 5); move(10, row.getBoundingClientRect().top + 15) }

  beforeEach(() => {
    vi.useFakeTimers()
    win = listeners()
    doc = listeners()
    body = classList()
    const created: ReturnType<typeof fakeElement>[] = []
    vi.stubGlobal('window', { addEventListener: win.add, removeEventListener: win.remove })
    vi.stubGlobal('document', {
      body: { classList: body, append: vi.fn() },
      addEventListener: doc.add,
      removeEventListener: doc.remove,
      createElement: () => { const el = fakeElement(); created.push(el); return el }
    })
    rows = [fakeRow('a', 0), fakeRow('b', 20, true), fakeRow('c', 40)]
    const paneListeners = listeners()
    pane = Object.assign(fakeElement(), paneListeners, {
      scrollTop: 0,
      addEventListener: paneListeners.add,
      removeEventListener: paneListeners.remove,
      getBoundingClientRect: () => ({ left: 0, right: 200, top: 0, bottom: 300 })
    })
    drops = []
    ended = 0
    outside = undefined
    host = {
      pane: pane as unknown as HTMLElement,
      rows: () => rows as unknown as HTMLElement[],
      idOf: (row) => (row as unknown as { id: string }).id,
      handle: GRIP,
      enabled: () => true,
      grab: (id) => [id],
      folder: (row) => (row as unknown as { folder: boolean }).folder,
      over: (x, y) => outside?.(x, y),
      drop: (ids, target) => { drops.push([ids, target]) },
      onEnd: () => { ended += 1 }
    }
  })
  afterEach(() => {
    vi.runAllTimers()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('starts only from the handle, and only past the threshold', () => {
    installListDrag(host)
    press(rows[0]!, 'cell')
    move(10, 30)
    expect(body.set.has('dragging')).toBe(false)
    press(rows[0]!)
    move(12, 6)
    expect(body.set.has('dragging')).toBe(false)
    move(10, 14)
    expect(body.set.has('dragging')).toBe(true)
    expect(rows[0]!.classes.set.has('drag-lifted')).toBe(true)
  })

  it('runs onEnd once on Escape, on blur and on a drop, and not after a press that never moved', () => {
    installListDrag(host)
    dragFrom(rows[0]!)
    doc.fire('keydown', { key: 'Escape', preventDefault: vi.fn(), stopPropagation: vi.fn() })
    win.fire('pointerup')
    expect(ended).toBe(1)
    expect(body.set.has('dragging')).toBe(false)
    expect(drops).toEqual([])

    dragFrom(rows[0]!)
    win.fire('blur')
    win.fire('pointerup')
    expect(ended).toBe(2)

    dragFrom(rows[0]!)
    move(10, 55)
    win.fire('pointerup')
    expect(ended).toBe(3)
    expect(drops).toHaveLength(1)

    press(rows[0]!)
    move(11, 6)
    win.fire('pointerup')
    expect(ended).toBe(3)
  })

  it('tells the host a press on the handle began and, once, that it ended, whether it became a drag, was released unmoved, or was lost', () => {
    const calls: string[] = []
    installListDrag({ ...host, onGrab: () => { calls.push('grab') }, onStart: () => { calls.push('start') }, onEnd: () => { calls.push('end') }, onLetGo: () => { calls.push('letgo') } })
    press(rows[0]!, 'cell')
    win.fire('pointerup')
    expect(calls).toEqual([])

    press(rows[0]!)
    expect(calls).toEqual(['grab'])
    move(11, 6)
    win.fire('pointerup')
    expect(calls).toEqual(['grab', 'letgo'])

    calls.length = 0
    dragFrom(rows[0]!)
    win.fire('pointerup')
    expect(calls).toEqual(['grab', 'start', 'end', 'letgo'])

    calls.length = 0
    press(rows[0]!)
    win.fire('blur')
    win.fire('pointerup')
    press(rows[0]!)
    win.fire('pointercancel')
    press(rows[0]!)
    move(10, 6, 0)
    expect(calls).toEqual(['grab', 'letgo', 'grab', 'letgo', 'grab', 'letgo'])
  })

  it('tells the host a press ended when the list is taken away while it is held', () => {
    const calls: string[] = []
    const uninstall = installListDrag({ ...host, onGrab: () => { calls.push('grab') }, onLetGo: () => { calls.push('letgo') } })
    press(rows[0]!)
    uninstall()
    expect(calls).toEqual(['grab', 'letgo'])
  })

  it('does not drop inside a folder that canEnter refuses', () => {
    installListDrag({ ...host, canEnter: () => false })
    dragFrom(rows[0]!)
    move(10, 30)
    win.fire('pointerup')
    expect(drops).toEqual([])
    expect(ended).toBe(1)
  })

  it('drops inside a folder by its middle, and between rows by its edge', () => {
    installListDrag(host)
    dragFrom(rows[0]!)
    move(10, 30)
    expect(rows[1]!.classes.set.has('drop-into')).toBe(true)
    win.fire('pointerup')
    expect(drops).toEqual([[['a'], { kind: 'into', id: 'b' }]])
    dragFrom(rows[0]!)
    move(10, 42)
    win.fire('pointerup')
    expect(drops[1]).toEqual([['a'], { kind: 'between', index: 2 }])
  })

  it('lets over() claim the pointer: null blocks the rows, undefined allows them', () => {
    installListDrag(host)
    outside = () => null
    dragFrom(rows[0]!)
    move(10, 42)
    win.fire('pointerup')
    expect(drops).toEqual([])

    outside = () => undefined
    dragFrom(rows[0]!)
    move(10, 42)
    win.fire('pointerup')
    expect(drops).toHaveLength(1)

    const mark = fakeElement()
    outside = () => ({ kind: 'into', id: 'tree-folder', mark: mark as unknown as HTMLElement })
    dragFrom(rows[0]!)
    move(10, 42)
    expect(mark.classes.set.has('drop-into')).toBe(true)
    win.fire('pointerup')
    expect(drops[1]).toEqual([['a'], { kind: 'into', id: 'tree-folder', mark }])
    expect(mark.classes.set.has('drop-into')).toBe(false)
  })

  it('ends a drag whose button was released out of sight, without a drop', () => {
    installListDrag(host)
    dragFrom(rows[0]!)
    move(10, 30, 0)
    expect(body.set.has('dragging')).toBe(false)
    expect(ended).toBe(1)
    move(10, 45, 0)
    win.fire('pointerup')
    expect(drops).toEqual([])
    expect(ended).toBe(1)
  })

  it('leaves another engine\'s drag alone when this one has none', () => {
    installListDrag(host)
    body.add('dragging')
    win.fire('blur')
    win.fire('pointerup')
    expect(body.set.has('dragging')).toBe(true)
    expect(ended).toBe(0)
  })

  it('does nothing after it is disposed, and ends a drag it was holding', () => {
    const dispose = installListDrag(host)
    dragFrom(rows[0]!)
    dispose()
    expect(body.set.has('dragging')).toBe(false)
    expect(ended).toBe(1)
    press(rows[0]!)
    move(10, 30)
    win.fire('pointerup')
    expect(body.set.has('dragging')).toBe(false)
    expect(drops).toEqual([])
    expect(ended).toBe(1)
  })
})
