import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { edgeDirection, installListDrag, scrollerOf, visibleIn } from '../drag-list.js'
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

/** A box that may scroll: its overflow, its content and own heights, its parent, and a `scrollTop` that stops at both ends as a real one does. */
function scrollBox (init: { overflowY?: string, scrollHeight?: number, clientHeight?: number, parent?: object | null, rect?: () => object }) {
  let top = 0
  const furthest = (): number => Math.max(0, (init.scrollHeight ?? 0) - (init.clientHeight ?? 0))
  return {
    overflowY: init.overflowY ?? 'visible',
    scrollHeight: init.scrollHeight ?? 0,
    clientHeight: init.clientHeight ?? 0,
    parentElement: init.parent ?? null,
    getBoundingClientRect: init.rect ?? (() => ({ left: 0, right: 200, top: 0, bottom: 0 })),
    get scrollTop () { return top },
    set scrollTop (value: number) { top = Math.min(furthest(), Math.max(0, value)) }
  }
}

const GRIP = '.grip'

function fakeRow (id: string, top: number | (() => number), folder = false) {
  const topOf = typeof top === 'function' ? top : () => top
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
    getBoundingClientRect: () => ({ top: topOf(), bottom: topOf() + 20 })
  }
  return row
}

describe('dragging the rows of a list', () => {
  let win: ReturnType<typeof listeners>
  let doc: ReturnType<typeof listeners>
  let body: ReturnType<typeof classList>
  let rows: ReturnType<typeof fakeRow>[]
  let view: { addEventListener: ReturnType<typeof listeners>['add'], removeEventListener: ReturnType<typeof listeners>['remove'], innerWidth: number, innerHeight: number }
  let pane: ReturnType<typeof listeners> & ReturnType<typeof fakeElement> & ReturnType<typeof scrollBox>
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
    view = { addEventListener: win.add, removeEventListener: win.remove, innerWidth: 400, innerHeight: 300 }
    vi.stubGlobal('window', view)
    vi.stubGlobal('getComputedStyle', (box: { overflowY: string }) => ({ overflowY: box.overflowY }))
    vi.stubGlobal('document', {
      body: { classList: body, append: vi.fn() },
      addEventListener: doc.add,
      removeEventListener: doc.remove,
      createElement: () => { const el = fakeElement(); created.push(el); return el }
    })
    rows = [fakeRow('a', 0), fakeRow('b', 20, true), fakeRow('c', 40)]
    const paneListeners = listeners()
    // The pane is its own scroller here, as the bookmarks page's list is: 600 of rows in a box 300 high.
    pane = Object.assign(
      scrollBox({ overflowY: 'auto', scrollHeight: 600, clientHeight: 300, rect: () => ({ left: 0, right: 200, top: 0, bottom: 300 }) }),
      fakeElement(), paneListeners, { addEventListener: paneListeners.add, removeEventListener: paneListeners.remove })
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

  describe('at the edge of what the person sees', () => {
    // A list that does not scroll, 20 rows of 20 in a column that does: 400 of rows in a box 100 high, as the Loading ladder is in Settings.
    let column: ReturnType<typeof scrollBox>
    let tall: ReturnType<typeof listeners> & ReturnType<typeof fakeElement> & ReturnType<typeof scrollBox>
    let steps: ReturnType<typeof fakeRow>[]

    beforeEach(() => {
      view.innerHeight = 100
      column = scrollBox({ overflowY: 'auto', scrollHeight: 400, clientHeight: 100, rect: () => ({ left: 0, right: 200, top: 0, bottom: 100 }) })
      const listening = listeners()
      tall = Object.assign(
        scrollBox({ overflowY: 'visible', scrollHeight: 400, clientHeight: 400, parent: column, rect: () => ({ left: 0, right: 200, top: -column.scrollTop, bottom: 400 - column.scrollTop }) }),
        fakeElement(), listening, { addEventListener: listening.add, removeEventListener: listening.remove })
      steps = Array.from({ length: 20 }, (_, at) => fakeRow(`r${String(at)}`, () => at * 20 - column.scrollTop))
      host = { ...host, pane: tall as unknown as HTMLElement, rows: () => steps as unknown as HTMLElement[] }
    })
    const hold = (): void => {
      tall.fire('pointerdown', { button: 0, clientX: 10, clientY: 25, target: steps[1]!.grip })
      move(10, 25)
      move(10, 40)
    }

    it('scrolls the column that scrolls, not the list, while the pointer rests at the bottom edge, and drops where the rows have come to', () => {
      installListDrag(host)
      hold()
      move(10, 95)
      expect(column.scrollTop).toBe(0)
      vi.advanceTimersByTime(16 * 5)
      expect(column.scrollTop).toBe(70)
      expect(tall.scrollTop).toBe(0)
      win.fire('pointerup')
      // Row 8 starts at 160 and the pointer is 165 down the list: the gap before it, not the gap before row 4 where the pointer was when it stopped.
      expect(drops).toEqual([[['r1'], { kind: 'between', index: 8 }]])
    })

    it('scrolls back up at the top edge, stops when the pointer leaves the band, and stops at either end of the list', () => {
      installListDrag(host)
      hold()
      move(10, 95)
      vi.advanceTimersByTime(16 * 100)
      expect(column.scrollTop).toBe(300)
      expect(vi.getTimerCount()).toBe(0)
      move(10, 4)
      vi.advanceTimersByTime(16 * 3)
      expect(column.scrollTop).toBe(258)
      move(10, 50)
      expect(vi.getTimerCount()).toBe(0)
      vi.advanceTimersByTime(16 * 10)
      expect(column.scrollTop).toBe(258)
      move(10, 4)
      vi.advanceTimersByTime(16 * 100)
      expect(column.scrollTop).toBe(0)
      expect(vi.getTimerCount()).toBe(0)
    })

    it('keeps scrolling a pointer that has gone past the edge, and drops nowhere there', () => {
      installListDrag(host)
      hold()
      move(10, 130)
      vi.advanceTimersByTime(16 * 2)
      expect(column.scrollTop).toBe(28)
      win.fire('pointerup')
      expect(drops).toEqual([])
    })

    it('does not scroll a pointer that is beside the column, or in the middle of it', () => {
      installListDrag(host)
      hold()
      move(260, 95)
      move(10, 50)
      vi.advanceTimersByTime(16 * 10)
      expect(column.scrollTop).toBe(0)
      expect(vi.getTimerCount()).toBe(0)
    })

    it.each([
      ['a drop', () => { win.fire('pointerup') }],
      ['Escape', () => { doc.fire('keydown', { key: 'Escape', preventDefault: vi.fn(), stopPropagation: vi.fn() }) }],
      ['a lost focus', () => { win.fire('blur') }],
      ['a cancelled pointer', () => { win.fire('pointercancel') }]
    ])('stops scrolling on %s', (_name, end) => {
      installListDrag(host)
      hold()
      move(10, 95)
      vi.advanceTimersByTime(16 * 2)
      expect(column.scrollTop).toBe(28)
      end()
      // A drop leaves the one timer that lets the click after it through again.
      vi.advanceTimersByTime(0)
      expect(vi.getTimerCount()).toBe(0)
      vi.advanceTimersByTime(16 * 10)
      expect(column.scrollTop).toBe(28)
    })

    it('stops scrolling when the list is taken away', () => {
      const uninstall = installListDrag(host)
      hold()
      move(10, 95)
      vi.advanceTimersByTime(16 * 2)
      uninstall()
      expect(vi.getTimerCount()).toBe(0)
      vi.advanceTimersByTime(16 * 10)
      expect(column.scrollTop).toBe(28)
    })

    it('scrolls a list that is its own scroller by the part of it the window shows', () => {
      const listening = listeners()
      const own = Object.assign(
        scrollBox({ overflowY: 'auto', scrollHeight: 400, clientHeight: 300, rect: () => ({ left: 0, right: 200, top: 0, bottom: 300 }) }),
        fakeElement(), listening, { addEventListener: listening.add, removeEventListener: listening.remove })
      host = { ...host, pane: own as unknown as HTMLElement }
      installListDrag(host)
      own.fire('pointerdown', { button: 0, clientX: 10, clientY: 25, target: steps[1]!.grip })
      move(10, 25)
      move(10, 40)
      // The box runs on to 300 but the window ends at 100: the bottom band is at 100.
      move(10, 90)
      vi.advanceTimersByTime(16)
      expect(own.scrollTop).toBe(14)
      expect(column.scrollTop).toBe(0)
    })
  })
})

describe('where a drag scrolls', () => {
  const box = { left: 0, right: 200, top: -50, bottom: 600 }

  it('clips a box to the window', () => {
    expect(visibleIn(box, 150, 300)).toEqual({ left: 0, right: 150, top: 0, bottom: 300 })
    expect(visibleIn({ left: 10, right: 20, top: 30, bottom: 40 }, 150, 300)).toEqual({ left: 10, right: 20, top: 30, bottom: 40 })
  })

  it('scrolls up in the top band, down in the bottom band, and not between them', () => {
    const seen = { left: 0, right: 200, top: 0, bottom: 300 }
    expect(edgeDirection(10, 4, seen)).toBe(-1)
    expect(edgeDirection(10, 31, seen)).toBe(-1)
    expect(edgeDirection(10, 32, seen)).toBe(0)
    expect(edgeDirection(10, 150, seen)).toBe(0)
    expect(edgeDirection(10, 268, seen)).toBe(0)
    expect(edgeDirection(10, 269, seen)).toBe(1)
    expect(edgeDirection(10, 295, seen)).toBe(1)
  })

  it('counts a pointer past an edge as in its band, and one beside the box as in none', () => {
    const seen = { left: 0, right: 200, top: 0, bottom: 300 }
    expect(edgeDirection(10, -20, seen)).toBe(-1)
    expect(edgeDirection(10, 340, seen)).toBe(1)
    expect(edgeDirection(-1, 4, seen)).toBe(0)
    expect(edgeDirection(201, 295, seen)).toBe(0)
  })

  it('takes the nearer edge when the box is too short for two bands', () => {
    const short = { left: 0, right: 200, top: 0, bottom: 40 }
    expect(edgeDirection(10, 10, short)).toBe(-1)
    expect(edgeDirection(10, 30, short)).toBe(1)
  })

  describe('names the box that scrolls', () => {
    const plain = (parent: object | null = null, overflowY = 'visible', scrollHeight = 100, clientHeight = 100): HTMLElement => scrollBox({ overflowY, scrollHeight, clientHeight, parent }) as unknown as HTMLElement
    const page = {}
    beforeEach(() => {
      vi.stubGlobal('getComputedStyle', (each: { overflowY: string }) => ({ overflowY: each.overflowY }))
      vi.stubGlobal('document', { body: {}, documentElement: {}, scrollingElement: page })
    })
    afterEach(() => { vi.unstubAllGlobals() })

    it('the list itself when it overflows and scrolls', () => {
      const list = plain(plain(null, 'auto', 500, 100), 'auto', 300, 100)
      expect(scrollerOf(list)).toBe(list)
    })

    it('the nearest box above that does, past one that is hidden, clipped, fits or does not scroll', () => {
      const frame = plain(null, 'scroll', 900, 800)
      const column = plain(frame, 'auto', 400, 100)
      const hidden = plain(column, 'hidden', 400, 100)
      const clipped = plain(hidden, 'clip', 400, 100)
      const fits = plain(clipped, 'auto', 100, 100)
      expect(scrollerOf(plain(fits))).toBe(column)
    })

    it('the page when no box does', () => {
      expect(scrollerOf(plain(plain(null, 'hidden', 500, 100)))).toBe(page)
    })
  })
})
