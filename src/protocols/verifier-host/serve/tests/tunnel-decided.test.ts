import { describe, expect, it } from 'vitest'
import { DECISION_TTL_MS, MAX_DECISIONS, NameRouter } from '../../../name-router.js'
import { decidedForATunnelOnly, decisionOfOutcome, noteOutcome, OwnRoadSeen } from '../tunnel-decided.js'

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

describe('the host\'s own road, which a decision expiring does not make a tunnel profile\'s', () => {
  it('is a host whose request the own road carried within the time a decision stands, in any case, and no other', () => {
    let now = 1_000
    const seen = new OwnRoadSeen(() => now)
    seen.note('Site.OX')
    expect(seen.recently('site.ox')).toBe(true)
    expect(seen.recently('other.ox')).toBe(false)
    now += DECISION_TTL_MS - 1
    expect(seen.recently('site.ox')).toBe(true)
    now += 1
    expect(seen.recently('site.ox')).toBe(false)
  })

  it('stands again for another time when the road carries another request for the host', () => {
    let now = 0
    const seen = new OwnRoadSeen(() => now)
    seen.note('site.ox')
    now += DECISION_TTL_MS - 1
    seen.note('site.ox')
    now += DECISION_TTL_MS - 1
    expect(seen.recently('site.ox')).toBe(true)
  })

  it('gives way to the newest hosts past the number of decisions the router keeps', () => {
    const seen = new OwnRoadSeen(() => 0)
    for (let i = 0; i <= MAX_DECISIONS; i++) seen.note(`host-${String(i)}.ox`)
    expect(seen.recently('host-0.ox')).toBe(false)
    expect(seen.recently(`host-${String(MAX_DECISIONS)}.ox`)).toBe(true)
  })

  it('makes an unmarked request for a host a tunnel decided no tunnel profile\'s while the own road carried one for it lately, though no front of the own road holds a decision', () => {
    let now = 0
    const seen = new OwnRoadSeen(() => now)
    const table = new NameRouter({ now: () => now })
    table.setPaths({ integration: ['ox'], engine: [], other: 'engine' })
    seen.note('site.ox')
    now = DECISION_TTL_MS / 2
    noteOutcome('site.ox', 'nym', { kind: 'content' }, table)
    now = DECISION_TTL_MS - 1
    expect(decidedForATunnelOnly('site.ox', table, seen)).toBe(false)
    now = DECISION_TTL_MS + 1
    expect(decidedForATunnelOnly('site.ox', table, seen)).toBe(true)
  })
})
