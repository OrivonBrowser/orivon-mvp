import { describe, expect, it } from 'vitest'
import { countedUsage } from '../uncounted.js'

describe('the count of an answer', () => {
  it('is the service\'s own when it sent one, and otherwise the weight of the request and the bytes received', () => {
    const own = { inputTokens: 3, outputTokens: 0 }
    expect(countedUsage(own, { input: [] }, 100)).toBe(own)
    const counted = countedUsage({ inputTokens: 0, outputTokens: 0 }, { input: ['some words'] }, 100)
    expect(counted.inputTokens).toBeGreaterThan(10)
    expect(counted.outputTokens).toBe(100)
  })
})
