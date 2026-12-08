// How long a read of the reader waits for one block: all the time its call has left, between nothing and the longest a call may take, and that much for a call with no deadline.
import { describe, expect, it } from 'vitest'
import { USE_LIMITS } from '../../../../contracts/index.js'
import { callPatienceMs } from '../patience.js'

describe('callPatienceMs', () => {
  it('is what is left of the call\'s time', () => {
    expect(callPatienceMs({ deadlineAt: 1_000_000 + 45_000 }, 1_000_000)).toBe(45_000)
    expect(callPatienceMs({ deadlineAt: 1_000_000 + 30_000 }, 1_000_000)).toBe(30_000)
  })

  it('is nothing once the time is spent', () => {
    expect(callPatienceMs({ deadlineAt: 999_000 }, 1_000_000)).toBe(0)
  })

  it('is never more than the longest a call may take, whatever the deadline says or when it has none', () => {
    expect(callPatienceMs({ deadlineAt: 1_000_000 + 10 * USE_LIMITS.maxCallMs }, 1_000_000)).toBe(USE_LIMITS.maxCallMs)
    expect(callPatienceMs({ deadlineAt: Number.POSITIVE_INFINITY }, 1_000_000)).toBe(USE_LIMITS.maxCallMs)
  })
})
