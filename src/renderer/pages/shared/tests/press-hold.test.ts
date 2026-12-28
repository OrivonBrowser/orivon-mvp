import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { holdWhilePressed } from '../press-hold.js'
import { RedrawGate } from '../redraw-gate.js'

const LEFT = 1
const RIGHT = 2
const MIDDLE = 4

function pressed () {
  const page = new EventTarget()
  const gate = new RedrawGate()
  const stop = holdWhilePressed(gate, page as Window)
  const fire = (type: string, buttons = 0): void => { page.dispatchEvent(Object.assign(new Event(type), { buttons })) }
  return { gate, stop, fire, draw: vi.fn() }
}

describe('holdWhilePressed', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it.each([['left', LEFT], ['middle', MIDDLE]])('holds a redraw from the press of the %s button until the click after the release was handled', (_name, button) => {
    const { gate, fire, draw } = pressed()
    fire('pointerdown', button)
    gate.request(draw)
    fire('pointermove', button)
    vi.runAllTimers()
    expect(draw).not.toHaveBeenCalled()
    fire('pointerup')
    expect(draw, 'the click comes in the task of the release').not.toHaveBeenCalled()
    vi.runAllTimers()
    expect(draw).toHaveBeenCalledOnce()
  })

  it('draws at once what the click itself asks for, in place of what waited', () => {
    const { gate, fire, draw } = pressed()
    const waited = vi.fn()
    fire('pointerdown', LEFT)
    gate.request(waited)
    fire('pointerup')
    gate.request(draw)
    expect(draw).toHaveBeenCalledOnce()
    vi.runAllTimers()
    expect(draw).toHaveBeenCalledOnce()
    expect(waited).not.toHaveBeenCalled()
  })

  it('holds nothing for the right button, whose menu can take the release', () => {
    const { gate, fire, draw } = pressed()
    fire('pointerdown', RIGHT)
    gate.request(draw)
    expect(draw).toHaveBeenCalledOnce()
  })

  it.each(['pointercancel', 'blur', 'pointermove'])('lets go on a %s with no button down, when the release went elsewhere', (type) => {
    const { gate, fire, draw } = pressed()
    fire('pointerdown', LEFT)
    gate.request(draw)
    fire(type)
    vi.runAllTimers()
    expect(draw).toHaveBeenCalledOnce()
  })

  it('holds again for a press made before the last one let go', () => {
    const { gate, fire, draw } = pressed()
    fire('pointerdown', LEFT)
    fire('pointerup')
    fire('pointerdown', LEFT)
    gate.request(draw)
    vi.runAllTimers()
    expect(draw).not.toHaveBeenCalled()
    fire('pointerup')
    vi.runAllTimers()
    expect(draw).toHaveBeenCalledOnce()
  })

  it('lets go of a press when it is stopped, and hears no more of them', () => {
    const { gate, stop, fire } = pressed()
    fire('pointerdown', LEFT)
    stop()
    vi.runAllTimers()
    expect(gate.held).toBe(false)
    fire('pointerdown', LEFT)
    expect(gate.held).toBe(false)
  })
})
