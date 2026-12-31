import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DRAG_PX, dragsFile, hasFile } from '../file-drag.js'

type Listener = (event: object) => void

/** An event target that keeps the order the browser gives: capture listeners first, and one that is aborted hears nothing. */
class Target {
  private listeners: Array<{ type: string, run: Listener, capture: boolean, signal?: AbortSignal }> = []
  draggable = true

  addEventListener (type: string, run: Listener, options: boolean | { signal?: AbortSignal } = false): void {
    this.listeners.push({ type, run, capture: options === true, ...(typeof options === 'object' && options.signal !== undefined ? { signal: options.signal } : {}) })
  }

  fire (type: string, event: object = {}): { preventDefault: ReturnType<typeof vi.fn> } {
    let stopped = false
    const sent = { preventDefault: vi.fn(), stopImmediatePropagation: () => { stopped = true }, ...event }
    const heard = this.listeners.filter((each) => each.type === type)
    for (const each of [...heard.filter((one) => one.capture), ...heard.filter((one) => !one.capture)]) if (!stopped && each.signal?.aborted !== true) each.run(sent)
    return sent
  }

  get live (): number { return this.listeners.filter((each) => each.signal?.aborted === false).length }
}

let page: Target
let frames: Array<() => void> = []
/** Runs what waits for the next frame. */
const frame = (): void => { for (const run of frames.splice(0)) run() }
beforeEach(() => {
  page = new Target()
  frames = []
  vi.stubGlobal('document', page)
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => { frames.push(run) })
})
afterEach(() => { vi.unstubAllGlobals() })

const BUTTON = {}
const AT = { clientX: 100, clientY: 50 }

function row () {
  const el = new Target()
  const start = vi.fn()
  const clicked = vi.fn()
  dragsFile(el as unknown as HTMLElement, { start, except: { contains: (node: unknown) => node === BUTTON } })
  el.addEventListener('click', clicked)
  const press = (target: object = el): void => { el.fire('pointerdown', { target, ...AT }) }
  const move = (by: number, buttons = 1): void => { page.fire('pointermove', { clientX: AT.clientX + by, clientY: AT.clientY, buttons }) }
  /** Presses and moves far enough that the file is dragged. */
  const drag = (): void => { press(); el.fire('dragstart'); move(DRAG_PX); frame() }
  return { el, start, clicked, press, move, drag }
}

describe('hasFile', () => {
  it('is true only for a finished download whose file is still there', () => {
    expect(hasFile({ state: 'completed' })).toBe(true)
    expect(hasFile({ state: 'completed', missing: true })).toBe(false)
    for (const state of ['progressing', 'paused', 'held', 'cancelled', 'interrupted'] as const) expect(hasFile({ state })).toBe(false)
  })
})

describe('dragsFile', () => {
  it('takes the page\'s own drag away at once and asks for the file\'s once, when the pointer has gone far enough', () => {
    const { el, start, press, move } = row()
    press()
    expect(el.fire('dragstart').preventDefault).toHaveBeenCalledTimes(1)
    move(DRAG_PX - 1)
    frame()
    expect(start).not.toHaveBeenCalled()
    move(DRAG_PX)
    move(DRAG_PX * 3)
    expect(start).not.toHaveBeenCalled()
    frame()
    move(DRAG_PX * 4)
    frame()
    expect(start).toHaveBeenCalledTimes(1)
    expect(page.live).toBe(0)
  })

  it.each([
    ['the button is let go', () => { page.fire('pointerup') }],
    ['the pointer is cancelled', () => { page.fire('pointercancel') }],
    ['the pointer comes back with no button down', () => { page.fire('pointermove', { ...AT, buttons: 0 }) }]
  ])('drags nothing, and leaves the click a click, when %s before that', (_when, end) => {
    const { el, start, clicked, press, move } = row()
    press()
    el.fire('dragstart')
    move(DRAG_PX - 2)
    end()
    move(DRAG_PX * 3)
    frame()
    el.fire('click', { detail: 1 })
    expect(start).not.toHaveBeenCalled()
    expect(clicked).toHaveBeenCalledTimes(1)
    expect(page.live).toBe(0)
  })

  it('drags nothing when the button is let go right behind the move that went far enough', () => {
    const { el, start, clicked, press, move } = row()
    press()
    el.fire('dragstart')
    move(DRAG_PX * 2)
    page.fire('pointerup')
    frame()
    el.fire('click', { detail: 1 })
    expect(start).not.toHaveBeenCalled()
    expect(clicked).toHaveBeenCalledTimes(1)
  })

  it('drags nothing from a press on one of the row\'s buttons, and does from the next press beside them', () => {
    const { el, start, clicked, press, move, drag } = row()
    press(BUTTON)
    expect(el.fire('dragstart').preventDefault).toHaveBeenCalledTimes(1)
    move(DRAG_PX * 3)
    frame()
    el.fire('click', { detail: 1 })
    expect(start).not.toHaveBeenCalled()
    expect(clicked).toHaveBeenCalledTimes(1)
    drag()
    expect(start).toHaveBeenCalledTimes(1)
  })

  it('drops the click that ends a drag the system never took over, and no later one', () => {
    const { el, clicked, press, drag } = row()
    drag()
    expect(el.fire('click', { detail: 1 }).preventDefault).toHaveBeenCalledTimes(1)
    expect(clicked).not.toHaveBeenCalled()
    el.fire('click', { detail: 1 })
    expect(clicked).toHaveBeenCalledTimes(1)
    drag()
    press()
    el.fire('click', { detail: 1 })
    expect(clicked).toHaveBeenCalledTimes(2)
  })

  it('leaves a key on one of the row\'s buttons alone after a drag the system did take over, which sends no click', () => {
    const { el, clicked, drag } = row()
    drag()
    el.fire('click', { detail: 0 })
    expect(clicked).toHaveBeenCalledTimes(1)
  })

  it('leaves a row with no file alone', () => {
    const { el, start, press, move } = row()
    el.draggable = false
    press()
    expect(el.fire('dragstart').preventDefault).not.toHaveBeenCalled()
    move(DRAG_PX * 3)
    frame()
    expect(start).not.toHaveBeenCalled()
  })
})
