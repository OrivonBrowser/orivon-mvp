import { describe, expect, it } from 'vitest'
import { NameRouter } from '../../../name-router.js'
import { decidedForATunnelOnly, decisionOfOutcome, noteOutcome } from '../tunnel-decided.js'

const router = (): NameRouter => {
  const table = new NameRouter()
  table.setPaths({ integration: ['ox'], engine: [], other: 'engine' })
  return table
}

describe('what an outcome becomes as a decision', () => {
  it('is content for content and for a stop, which the verifier serves as a page, and the address and the engine as themselves', () => {
    expect(decisionOfOutcome({ kind: 'content' })).toBe('content')
    expect(decisionOfOutcome({ kind: 'stop', reason: 'not-found' })).toBe('content')
    expect(decisionOfOutcome({ kind: 'address', addresses: ['93.184.216.34'] })).toBe('address')
    expect(decisionOfOutcome({ kind: 'engine' })).toBe('engine')
  })
})

describe('a host only a tunnel\'s front decided', () => {
  it('is one a front of a tunnel was asked about and no front of the host\'s own road was, for each tunnel', () => {
    for (const tunnel of ['nym', 'socks5', 'integration'] as const) {
      const table = router()
      expect(decidedForATunnelOnly('site.ox', table)).toBe(false)
      noteOutcome('site.ox', tunnel, { kind: 'content' }, table)
      expect(decidedForATunnelOnly('site.ox', table), tunnel).toBe(true)
    }
  })

  it('is not one the host\'s own road also decided, whichever was first', () => {
    const table = router()
    noteOutcome('site.ox', 'nym', { kind: 'content' }, table)
    noteOutcome('site.ox', undefined, { kind: 'content' }, table)
    expect(decidedForATunnelOnly('site.ox', table)).toBe(false)
    const first = router()
    noteOutcome('site.ox', undefined, { kind: 'content' }, first)
    noteOutcome('site.ox', 'socks5', { kind: 'content' }, first)
    expect(decidedForATunnelOnly('site.ox', first)).toBe(false)
  })

  it('is read in any spelling the router reads, and is another host\'s decision no more than it is another route\'s', () => {
    const table = router()
    noteOutcome('Site.OX.', 'nym', { kind: 'content' }, table)
    expect(decidedForATunnelOnly('site.ox', table)).toBe(true)
    expect(decidedForATunnelOnly('other.ox', table)).toBe(false)
  })

  it('is forgotten with the decision, once the path of its top-level domain changes', () => {
    const table = router()
    noteOutcome('site.ox', 'nym', { kind: 'content' }, table)
    table.setPaths({ integration: [], engine: ['ox'], other: 'engine' })
    expect(decidedForATunnelOnly('site.ox', table)).toBe(false)
  })
})
