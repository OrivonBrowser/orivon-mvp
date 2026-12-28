// The counts the send form's report reads: one key for each ending, every one at zero to begin with, and nothing else ever kept.
import { describe, expect, it } from 'vitest'
import { SEND_ENDINGS } from '../../diagnostics/send-lookup-hook.js'
import type { SendEnding } from '../../diagnostics/send-lookup-hook.js'
import { createSendStats } from '../send-stats.js'

describe('the send counts', () => {
  it('begin with one key for each ending, all at zero', () => {
    const reading = createSendStats().read()
    expect(Object.keys(reading)).toEqual([...SEND_ENDINGS])
    expect(Object.values(reading).every((count) => count === 0)).toBe(true)
  })

  it('count each ending on its own key', () => {
    const stats = createSendStats()
    stats.note('lookupAnswered')
    stats.note('lookupAnswered')
    stats.note('recheckChanged')
    expect(stats.read()).toMatchObject({ lookupAnswered: 2, recheckChanged: 1, typedTaken: 0 })
  })

  it('keep nothing for an ending that is not one of the keys', () => {
    const stats = createSendStats()
    stats.note('a name or an account' as SendEnding)
    expect(Object.keys(stats.read())).toEqual([...SEND_ENDINGS])
  })

  it('read as a copy, so a reader cannot change what is counted', () => {
    const stats = createSendStats()
    const reading = stats.read() as Record<string, number>
    reading['lookupAnswered'] = 99
    expect(stats.read().lookupAnswered).toBe(0)
  })
})
