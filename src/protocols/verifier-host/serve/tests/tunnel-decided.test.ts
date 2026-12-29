import { describe, expect, it } from 'vitest'
import { NameRouter } from '../../../name-router.js'
import { decisionOfOutcome, noteOutcome } from '../tunnel-decided.js'

describe('what an outcome becomes as a decision', () => {
  it('is content for content and for a stop, which the verifier serves as a page, and the address and the engine as themselves', () => {
    expect(decisionOfOutcome({ kind: 'content' })).toBe('content')
    expect(decisionOfOutcome({ kind: 'stop', reason: 'not-found' })).toBe('content')
    expect(decisionOfOutcome({ kind: 'address', addresses: ['93.184.216.34'] })).toBe('address')
    expect(decisionOfOutcome({ kind: 'engine' })).toBe('engine')
  })
})

describe('the decision a front\'s question leaves', () => {
  it('is kept for the route the front asked on and for no other', () => {
    const table = new NameRouter()
    table.setPaths({ integration: ['ox'], engine: [], other: 'engine' })
    noteOutcome('site.ox', 'nym', { kind: 'address', addresses: ['93.184.216.34'] }, table)
    expect(table.decisionOf('site.ox', 'nym')).toBe('address')
    expect(table.decisionOf('site.ox', undefined)).toBeUndefined()
    expect(table.decisionOf('site.ox', 'socks5')).toBeUndefined()
  })
})
