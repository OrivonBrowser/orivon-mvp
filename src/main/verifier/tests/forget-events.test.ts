import { afterEach, describe, expect, it, vi } from 'vitest'
import { ForgetEvents } from '../forget-events.js'

afterEach(() => { vi.restoreAllMocks() })

describe('what is told after a forget', () => {
  it('tells each listener of a change, and a clear to the ones that asked for it only', () => {
    const events = new ForgetEvents()
    const changed = vi.fn()
    const cleared = vi.fn()
    events.onChanged(changed)
    events.onCleared(cleared)
    events.changed()
    expect(changed).toHaveBeenCalledTimes(1)
    expect(cleared).not.toHaveBeenCalled()
    events.cleared()
    expect(cleared).toHaveBeenCalledTimes(1)
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('tells the salt a clear replaced to the ones that asked for it, between the clear beginning and its end', () => {
    const events = new ForgetEvents()
    const told: string[] = []
    events.onClearing(() => { told.push('clearing') })
    events.onSaltReplaced(() => { told.push('salt replaced') })
    events.onCleared(() => { told.push('cleared') })
    events.clearing()
    events.saltReplaced()
    events.cleared()
    expect(told).toEqual(['clearing', 'salt replaced', 'cleared'])
  })

  it('tells a clear that has begun to the ones that asked for it, before it is over', () => {
    const events = new ForgetEvents()
    const clearing = vi.fn()
    const cleared = vi.fn()
    events.onClearing(clearing)
    events.onCleared(cleared)
    events.clearing()
    expect(clearing).toHaveBeenCalledTimes(1)
    expect(cleared).not.toHaveBeenCalled()
  })

  it('stops telling a listener that unsubscribed', () => {
    const events = new ForgetEvents()
    const listener = vi.fn()
    const off = events.onChanged(listener)
    off()
    events.changed()
    expect(listener).not.toHaveBeenCalled()
  })

  it('does not let a listener that throws keep the others from hearing, or reach the forget that told it', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const events = new ForgetEvents()
    const after = vi.fn()
    events.onCleared(() => { throw new Error('broken') })
    events.onCleared(after)
    expect(() => { events.cleared() }).not.toThrow()
    expect(after).toHaveBeenCalledTimes(1)
  })
})
