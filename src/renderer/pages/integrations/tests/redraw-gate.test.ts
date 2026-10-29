import { describe, expect, it, vi } from 'vitest'
import { RedrawGate } from '../redraw-gate.js'

describe('RedrawGate', () => {
  it('draws at once when nothing is held', () => {
    const draw = vi.fn()
    new RedrawGate().request(draw)
    expect(draw).toHaveBeenCalledOnce()
  })

  it('holds a redraw while a drag has the page, then draws once, with the newest', () => {
    const gate = new RedrawGate()
    const release = gate.hold()
    const first = vi.fn()
    const second = vi.fn()
    gate.request(first)
    gate.request(second)
    expect(gate.held).toBe(true)
    expect(first).not.toHaveBeenCalled()
    release()
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledOnce()
    expect(gate.held).toBe(false)
  })

  it('waits for the last of two holds', () => {
    const gate = new RedrawGate()
    const one = gate.hold()
    const two = gate.hold()
    const draw = vi.fn()
    gate.request(draw)
    one()
    expect(draw).not.toHaveBeenCalled()
    two()
    expect(draw).toHaveBeenCalledOnce()
  })

  it('counts a release made twice once, and draws nothing when nothing was asked', () => {
    const gate = new RedrawGate()
    const one = gate.hold()
    const two = gate.hold()
    one()
    one()
    expect(gate.held).toBe(true)
    two()
    expect(gate.held).toBe(false)
  })
})
