// What the report says of the bridge: counts and fixed words, and how many sessions were given its sign-in in advance and how many were not.

import { describe, expect, it } from 'vitest'
import { createBridgeCounts } from '../bridge-counts.js'

describe('the bridge\'s counts', () => {
  it('starts at nothing, and says whether the listener is up as it is asked', () => {
    let listening = false
    const counts = createBridgeCounts(() => listening)
    expect(counts.reading()).toMatchObject({ listening: false, ordinary: { carried: 0, direct: 0 }, signIns: 0, priming: { done: 0, failed: 0 } })
    listening = true
    expect(counts.reading().listening).toBe(true)
  })

  it('counts a priming that got the sign-in apart from one that did not', () => {
    const counts = createBridgeCounts(() => true)
    counts.primed(true)
    counts.primed(true)
    counts.primed(false)
    expect(counts.reading().priming).toEqual({ done: 2, failed: 1 })
  })

  it('keeps the reading to numbers and fixed words', () => {
    const counts = createBridgeCounts(() => true)
    counts.primed(false)
    counts.signIn()
    counts.ordinary()
    expect(JSON.stringify(counts.reading())).not.toMatch(/https?:|127\.0\.0\.1|priming\.bridge/)
  })
})
