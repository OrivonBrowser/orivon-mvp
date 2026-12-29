import { describe, expect, it } from 'vitest'
import { clockLead, clockLeadValues, nodeClockLead, tellClockLead } from '../node-clock.js'

const DAY = 24 * 60 * 60_000

describe('the clock lead packages tell the browser', () => {
  it('judges records by any lead and moves a node\'s clock only by a broad one, until the source takes it back', () => {
    expect([clockLead(), nodeClockLead()]).toEqual([0, 0])
    tellClockLead('a', { ms: 2 * DAY, broad: true })
    expect([clockLead(), nodeClockLead()]).toEqual([2 * DAY, 2 * DAY])
    // The same source now measures one that few agree on: the node gives it up.
    tellClockLead('a', { ms: DAY, broad: false })
    expect([clockLead(), nodeClockLead()]).toEqual([DAY, 0])
    tellClockLead('a', undefined)
    expect([clockLead(), nodeClockLead()]).toEqual([0, 0])
  })

  it('takes a broad lead before any other, and a source with a right clock moves no other\'s', () => {
    tellClockLead('a', { ms: -3 * DAY, broad: true })
    tellClockLead('b', { ms: 5_000, broad: false })
    tellClockLead('c', { ms: 0, broad: false })
    expect(clockLeadValues()).toEqual({ clockLeadMs: String(-3 * DAY), nodeClockLeadMs: String(-3 * DAY) })
    tellClockLead('a', undefined)
    expect([clockLead(), nodeClockLead()]).toEqual([5_000, 0])
    tellClockLead('b', undefined)
    tellClockLead('c', undefined)
  })
})
