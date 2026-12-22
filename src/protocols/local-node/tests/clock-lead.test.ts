import { describe, expect, it } from 'vitest'
import { CLOCK_LEAD_VALUE, MAX_CLOCK_LEAD_MS, NODE_CLOCK_LEAD_VALUE, createPageClock } from '../clock-lead.js'

const answering = (values: unknown, status = 200) => async () => ({ status, json: async () => ({ values }) })

describe('the clock a page reads from its host', () => {
  it('judges records by the lead and moves a node\'s clock by the node\'s own', async () => {
    const clock = createPageClock(answering({ [CLOCK_LEAD_VALUE]: '-3600000', [NODE_CLOCK_LEAD_VALUE]: '0' }), () => 10_000_000)
    expect(clock.now()).toBe(10_000_000)
    await clock.refresh()
    expect([clock.now(), clock.nodeNow(), clock.nodeLead()]).toEqual([6_400_000, 10_000_000, 0])
  })

  it('keeps what it read when a later read fails, and takes no text that is not a number', async () => {
    let answer = answering({ [CLOCK_LEAD_VALUE]: '5000', [NODE_CLOCK_LEAD_VALUE]: '5000' })
    const clock = createPageClock(async () => await answer(), () => 0)
    await clock.refresh()
    answer = answering({}, 503)
    await clock.refresh()
    expect(clock.now()).toBe(5_000)
    answer = answering({ [CLOCK_LEAD_VALUE]: 'soon', [NODE_CLOCK_LEAD_VALUE]: '999999999999' })
    await clock.refresh()
    expect([clock.now(), clock.nodeLead()]).toEqual([0, MAX_CLOCK_LEAD_MS])
  })
})
