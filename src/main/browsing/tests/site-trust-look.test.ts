import { describe, expect, it } from 'vitest'
import { parseMarks } from '../../../trust/provider-marks.js'
import type { MarksLookup } from '../../../trust/provider-marks.js'
import type { ProviderVerdict } from '../../../trust/score-provider.js'
import type { SourceCap } from '../../../trust/website-level.js'
import { shieldLabel } from '../../../renderer/web3-shield.js'
import type { NameEvidence } from '../../verifier/name-evidence.js'
import { buildSiteTrust, web3Score, withProviderVerdict } from '../site-trust.js'
import type { Home } from '../site-trust.js'

// How a provider draws a verdict is settled in main, once, from the provider's marks.json and the evaluation's `mark`: the
// provider's restyle of the graded mark it gave, and the mark it named, beside it. None of it changes what a page shows.
const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'
const BOUND: Home = { binding: 'bound', domain: 'app.eth' }
const UNBOUND: Home = { binding: 'other-home', domain: 'app.eth' }

const read = parseMarks({
  standard: 'orivon-web3-score/1',
  subject: 'marks',
  updated: '2026-11-05',
  marks: [
    { id: 'web3', label: 'Web3', tone: '#16a34a', ink: { light: '#14532d', dark: '#bbf7d0' }, restyles: 'web3', icon: { path: 'M 12 2 L 22 22 L 2 22 Z' } },
    { id: 'audited', label: 'Audited', tone: '#2563eb', ink: { light: '#1e3a8a', dark: '#bfdbfe' } }
  ]
})
if (read.kind !== 'ok') throw new Error(read.reason)
const held: MarksLookup = { marks: read.marks, pending: false }

const judged = (level: number, mark?: string): ProviderVerdict => ({
  status: 'judged',
  provider: { name: 'Seen Provider', address: 'https://p.example/score' },
  evaluation: { id: `cid:${CID}`, name: 'App', version: undefined, evaluated: '2026-10-05', trustlessity: { level, privacy: level === 4 }, summary: undefined, operations: [], connections: [], evidence: [], names: [], ...(mark !== undefined && { mark }) }
})
const liveTrust = () => {
  const name: NameEvidence = { line: 'n', rows: [], loadedFrom: undefined, content: { source: 'live', cid: CID, pointersVerified: true }, nameProven: true }
  return buildSiteTrust('https://app.eth', null, false, undefined, undefined, 2_000, name)
}
const cap = (level: 1 | 2 | 3 | 4): SourceCap => ({ level, source: 'A mirror', rated: true, by: 'Orivon' })
const shown = (verdict: ProviderVerdict, marks: MarksLookup = held, home: Home = BOUND, sourceCap?: SourceCap) =>
  withProviderVerdict(liveTrust(), verdict, { rule: 'home', home }, undefined, sourceCap, marks)

describe('the look of a verdict, resolved in main', () => {
  it('restyles the graded mark of the provider\'s own grade and adds the mark its evaluation names', () => {
    const trust = shown(judged(4, 'audited'))
    expect(trust.look).toMatchObject({ by: 'Seen Provider', graded: { id: 'web3', label: 'Web3', icon: 'M 12 2 L 22 22 L 2 22 Z' }, added: { id: 'audited', label: 'Audited' } })
    expect(trust.markPending).toBe(false)
  })

  it('adds nothing when the evaluation names no mark, and holds no look when the provider has no restyle for the grade', () => {
    expect(shown(judged(4)).look).toMatchObject({ graded: { id: 'web3' }, added: undefined })
    expect(shown(judged(2)).look).toBeUndefined()
    expect(shown(judged(2, 'audited')).look).toMatchObject({ graded: undefined, added: { id: 'audited' } })
  })

  it('draws a mark of no provider when the verdict does not count at this address', () => {
    expect(shown(judged(4, 'audited'), held, UNBOUND).look).toBeUndefined()
    expect(withProviderVerdict({ ...liveTrust(), levelOverride: 4 }, judged(4, 'audited'), { rule: 'home', home: BOUND }, undefined, undefined, held).look).toBeUndefined()
  })

  it('draws a page the source lowered with Orivon\'s mark, and still adds the named mark', () => {
    const trust = shown(judged(4, 'audited'), held, BOUND, cap(2))
    expect(trust.displayedLevel).toBe(2)
    expect(trust.look).toMatchObject({ graded: undefined, added: { id: 'audited' } })
  })

  it('draws nothing of the provider\'s from a provider that holds no marks, and a verdict that is not a judgement', () => {
    expect(shown(judged(4, 'audited'), { marks: undefined, pending: false }).look).toBeUndefined()
    const noScore: ProviderVerdict = { status: 'no-score', provider: { name: 'Seen Provider', address: 'https://p.example/score' } }
    expect(withProviderVerdict(liveTrust(), noScore, { rule: 'home', home: BOUND }, undefined, undefined, held).look).toBeUndefined()
  })

  it('says a mark is pending only for a verdict drawn while the file is being asked for', () => {
    const waiting: MarksLookup = { marks: undefined, pending: true }
    expect(shown(judged(4), waiting)).toMatchObject({ look: undefined, markPending: true })
    expect(shown(judged(4), waiting, UNBOUND).markPending).toBe(false)
    expect(shown(judged(4), held).markPending).toBe(false)
  })

  it('changes nothing of what the page shows: the level, the shield and the caps are the same with and without a look', () => {
    const plain = shown(judged(4, 'audited'), { marks: undefined, pending: false })
    const styled = shown(judged(4, 'audited'))
    expect(styled.displayedLevel).toBe(plain.displayedLevel)
    expect(styled.cappedBySource).toBe(plain.cappedBySource)
    expect(styled.judgedShown).toBe(plain.judgedShown)
    expect(styled.connection).toBe(plain.connection)
  })

  it('carries the look to the shield, which names the provider that drew it', () => {
    const score = web3Score(shown(judged(4, 'audited')))
    expect(score?.look?.by).toBe('Seen Provider')
    expect(score?.markPending).toBe(false)
    expect(shieldLabel(score)).toContain('Seen Provider')
    expect(shieldLabel(score)).toContain('Audited')
  })
})
