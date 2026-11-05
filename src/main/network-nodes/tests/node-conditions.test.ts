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

  it('counts the operators of a node differing on a vault as strikes of their own, which an answer to a quote does not clear and an agreed read does', () => {
    const conditions = createNodeConditions(() => 1000)
    const node = conditions.reporter('builtin:thornode')
    node.differed()
    node.answered()
    node.differed()
    node.answered()
    expect(conditions.failingOf('builtin:thornode')).toBeUndefined()
    node.differed()
    expect(conditions.failingOf('builtin:thornode')).toMatchObject({ strikes: 3, reason: 'the operators differed on the vault 3 times' })
    node.answered()
    expect(conditions.failingOf('builtin:thornode')).toBeDefined()
    node.agreed()
    expect(conditions.failingOf('builtin:thornode')).toBeUndefined()
  })

  it('keeps the strikes of a node that did not answer apart from those of operators that differ', () => {
    const conditions = createNodeConditions(() => 1000)
    const node = conditions.reporter('builtin:thornode')
    node.failed()
    node.failed()
    node.differed()
    expect(conditions.failingOf('builtin:thornode')).toBeUndefined()
    node.failed()
    expect(conditions.failingOf('builtin:thornode')).toMatchObject({ reason: 'did not answer 3 times' })
  })
})
