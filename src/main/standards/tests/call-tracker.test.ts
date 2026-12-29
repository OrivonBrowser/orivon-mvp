import { describe, expect, it, vi } from 'vitest'
import { USE_LIMITS } from '../../../contracts/index.js'
import { createCallTracker } from '../call-tracker.js'

const info = { caller: 'https://bisq.eth', code: 'BTC_NET_0_1', waitWords: 'Asking your Bitcoin node' }

describe('the call tracker', () => {
  it('lists a call from its start to its end, with who asked and for whom', () => {
    let time = 1000
    const tracker = createCallTracker({ now: () => time })
    const ticket = tracker.start({ ...info, onBehalfOf: 'the load of bisq.eth' })
    time = 1500
    expect(tracker.list()).toEqual([{ id: ticket.id, ...info, onBehalfOf: 'the load of bisq.eth', startedAt: 1000 }])
    ticket.end()
    expect(tracker.list()).toEqual([])
  })

  it('leaves onBehalfOf out of an entry that has none', () => {
    const tracker = createCallTracker({ now: () => 1 })
    tracker.start(info)
    expect('onBehalfOf' in (tracker.list()[0] ?? {})).toBe(false)
  })

  it('ends an entry once, whoever ends it and however often', () => {
    const tracker = createCallTracker({ now: () => 1 })
    const first = tracker.start(info)
    const second = tracker.start(info)
    first.end()
    first.end()
    expect(tracker.list().map((entry) => entry.id)).toEqual([second.id])
    expect(first.id).not.toBe(second.id)
  })

  it('tells a listener on every start and every real end, and stops after it unsubscribes', () => {
    const tracker = createCallTracker({ now: () => 1 })
    const heard = vi.fn()
    const stop = tracker.onChange(heard)
    const ticket = tracker.start(info)
    ticket.end()
    ticket.end()
    expect(heard).toHaveBeenCalledTimes(2)
    stop()
    tracker.start(info)
    expect(heard).toHaveBeenCalledTimes(2)
  })

  it('keeps telling the other listeners when one throws', () => {
    const tracker = createCallTracker({ now: () => 1 })
    const heard = vi.fn()
    tracker.onChange(() => { throw new Error('a listener broke') })
    tracker.onChange(heard)
    tracker.start(info)
    expect(heard).toHaveBeenCalledTimes(1)
  })

  it('holds a wait the verifier host reports like any other, until the host ends it', () => {
    const tracker = createCallTracker({ now: () => 5 })
    const external = tracker.recordExternal({ caller: 'internal:verifier', code: 'ETH_NET_0_1_READONLY', waitWords: 'Asking your Ethereum node', onBehalfOf: 'the load of bisq.eth' })
    expect(tracker.list()).toHaveLength(1)
    expect(tracker.list()[0]).toMatchObject({ caller: 'internal:verifier', code: 'ETH_NET_0_1_READONLY' })
    external.end()
    expect(tracker.list()).toEqual([])
  })

  it('drops an external wait its host never ended once no call could still be waiting', () => {
    let time = 0
    const tracker = createCallTracker({ now: () => time })
    tracker.recordExternal({ caller: 'internal:verifier', code: 'ETH_NET_0_1_READONLY', waitWords: 'Asking your Ethereum node' })
    const heard = vi.fn()
    tracker.onChange(heard)
    time = USE_LIMITS.maxCallMs + 1
    expect(tracker.list()).toEqual([])
    expect(heard).toHaveBeenCalledTimes(1)
  })

  it('tells the listeners when an external wait expires, with no one asking for the list', () => {
    vi.useFakeTimers()
    try {
      const tracker = createCallTracker({ now: Date.now })
      const heard = vi.fn()
      tracker.onChange(heard)
      tracker.recordExternal({ caller: 'internal:verifier', code: 'ETH_NET_0_1_READONLY', waitWords: 'Asking your Ethereum node' })
      expect(heard).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(USE_LIMITS.maxCallMs + 1)
      expect(heard).toHaveBeenCalledTimes(2)
      expect(tracker.list()).toEqual([])
      expect(heard).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not tell the listeners again at expiry when the host ended the wait', () => {
    vi.useFakeTimers()
    try {
      const tracker = createCallTracker({ now: Date.now })
      const heard = vi.fn()
      const ticket = tracker.recordExternal({ caller: 'internal:verifier', code: 'ETH_NET_0_1_READONLY', waitWords: 'Asking your Ethereum node' })
      tracker.onChange(heard)
      ticket.end()
      vi.advanceTimersByTime(USE_LIMITS.maxCallMs + 1)
      expect(heard).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not drop a routed call by age: its own deadline ends it', () => {
    let time = 0
    const tracker = createCallTracker({ now: () => time })
    tracker.start(info)
    time = USE_LIMITS.maxCallMs * 10
    expect(tracker.list()).toHaveLength(1)
  })

  it('hands out a copy of the list', () => {
    const tracker = createCallTracker({ now: () => 1 })
    tracker.start(info)
    const listed = tracker.list() as unknown[]
    listed.length = 0
    expect(tracker.list()).toHaveLength(1)
  })
})
