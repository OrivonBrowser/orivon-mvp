import { describe, expect, it } from 'vitest'
import { createNodeConditions } from '../node-conditions.js'

describe('how the nodes of the main process are doing', () => {
  it('fails a node after three failures, tells the listener, and clears it with one answer', () => {
    let now = 1000
    const conditions = createNodeConditions(() => now)
    const changes: number[] = []
    conditions.onChange(() => { changes.push(now) })
    const node = conditions.reporter('builtin:esplora')
    node.failed()
    node.failed()
    expect(conditions.failingOf('builtin:esplora')).toBeUndefined()
    now = 2000
    node.failed()
    expect(conditions.failingOf('builtin:esplora')).toMatchObject({ since: 2000, strikes: 3, reason: 'did not answer 3 times' })
    expect(conditions.failingOf('another')).toBeUndefined()
    node.answered()
    expect(conditions.failingOf('builtin:esplora')).toBeUndefined()
    expect(changes).toEqual([2000, 2000])
  })
})
