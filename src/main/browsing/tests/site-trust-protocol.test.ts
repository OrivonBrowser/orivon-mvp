import { afterEach, describe, expect, it } from 'vitest'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { scoreIdOf } from '../../../trust/score-provider.js'
import type { ProviderVerdict } from '../../../trust/score-provider.js'
import type { SourceCap } from '../../../trust/website-level.js'
import { protocolNameEvidence } from '../../verifier/protocol-evidence.js'
import { buildSiteTrust, homeAt, providerIdFor, sourceCapFrom, web3Score, withProviderVerdict } from '../site-trust.js'
import { shownAt } from '../shown-name.js'
import type { SiteProvenance } from '../../../protocols/verifier-host/protocol.js'

// A page an integration serves for the scheme it claims is Level 2 by what Orivon observes of it, judged by its address, and shows no more than the
// integration is rated at: the same four cases whether the integration is shipped or installed, since only the row they are filed under differs.
const ORIGIN = 'https://hello.fixproto.orivon'
const ADDRESS = 'fixproto://hello'
const NOW = 1_790_000_000_000
const provenance: SiteProvenance = {
  host: 'hello.fixproto.orivon', resolver: 'p0123456789ab', source: { id: 'p0123456789ab', name: 'Fixture protocol' }, root: { identity: 'fixproto:block-7' }, pointers: [],
  ddoc: { status: 'unchecked', refusals: [] }, mountedAt: NOW - 60_000, servedFrom: { source: 'p0123456789ab', checks: 'unchecked' }
}
const evidence = protocolNameEvidence(provenance, { scheme: 'fixproto', name: 'hello', integration: 'Fixture protocol' }, NOW, false)
const observed = () => buildSiteTrust(ORIGIN, null, false, undefined, undefined, NOW, evidence)

const judged = (level: number): ProviderVerdict => ({ status: 'judged', provider: { name: 'Attila', address: 'x' }, evaluation: { id: `address:${ADDRESS}`, name: 'Hello', version: undefined, evaluated: '2026-11-12', trustlessity: { level, privacy: level === 4 }, summary: undefined, operations: [], connections: [], evidence: [], names: [] } })
const noScore: ProviderVerdict = { status: 'no-score', provider: { name: 'Attila', address: 'x' } }

afterEach(() => { BUILTIN_ADDRESSES.claimSchemes([]) })

describe('the page of an integration that serves a claimed scheme, observed', () => {
  it('is Level 2, known by its address, and no hash covers it', () => {
    const trust = observed()
    expect(trust.level).toMatchObject({ level: 2, assessable: { kind: 'address', value: ADDRESS } })
    expect(providerIdFor(trust)).toBe(scoreIdOf({ kind: 'address', value: ADDRESS }))
    expect(trust.displayedLevel).toBe(2)
    expect(trust.server).toBeUndefined()
  })

  it('says who served it and what the mount reads, as evidence and not as a level', () => {
    expect(evidence.loadedFrom).toMatchObject({ row: 'p0123456789ab', name: 'Fixture protocol', tone: 'warn', protocol: { scheme: 'fixproto', address: ADDRESS } })
    expect(evidence.rows.map((row) => `${row.term}: ${row.value}`)).toEqual(expect.arrayContaining(['Served by: Fixture protocol', `Address: ${ADDRESS}`, 'Mount reads: fixproto:block-7']))
    expect(evidence.content).toEqual({ source: 'live', address: ADDRESS, integration: 'Fixture protocol', identity: 'fixproto:block-7' })
  })

  it('names the last check when the verifier could not be asked again', () => {
    const kept = protocolNameEvidence(provenance, { scheme: 'fixproto', name: 'hello', integration: 'Fixture protocol' }, NOW, true)
    expect(kept.rows.some((row) => row.term === 'Now')).toBe(true)
  })
})

describe('the level of that page through the integration', () => {
  const claim = (): void => { BUILTIN_ADDRESSES.claimSchemes([{ scheme: 'fixproto', followsNames: false, by: { row: 'p0123456789ab', name: 'Fixture protocol' } }]) }
  const through = (verdict: ProviderVerdict, cap: SourceCap) => {
    claim()
    const trust = observed()
    const at = shownAt(ORIGIN, providerIdFor(trust), false)
    return withProviderVerdict(trust, verdict, { rule: 'names', at }, undefined, cap)
  }
  const cap = (level: 1 | 2 | 3 | 4, rated: boolean): SourceCap => sourceCapFrom('Fixture protocol', rated ? { level, by: 'Attila' } : 'not rated')

  it.each([
    // [what a provider judged the address, how the integration is rated, what is shown]
    ['nothing', noScore, false, 4, 2],
    ['Level 4, with the integration unjudged', judged(4), false, 4, 2],
    ['Level 4, with the integration judged Level 3', judged(4), true, 3, 3],
    ['Level 4, with the integration judged Web3', judged(4), true, 4, 4],
    ['Level 3, with the integration judged Web3', judged(3), true, 4, 3],
    ['nothing, with the integration judged Web3', noScore, true, 4, 2]
  ] as const)('judged %s shows Level %s', (_what, verdict, rated, ratedLevel, expected) => {
    expect(through(verdict, cap(ratedLevel, rated)).displayedLevel).toBe(expected)
  })

  it('says the cap lowered the page only when the integration was not judged Web3', () => {
    expect(through(judged(4), cap(2, false))).toMatchObject({ displayedLevel: 2, cappedBySource: true, judgedShown: false })
    expect(through(judged(4), cap(4, true))).toMatchObject({ displayedLevel: 4, cappedBySource: false, judgedShown: true })
  })

  it('counts a judgement of the address at that address and at no other', () => {
    claim()
    const trust = observed()
    expect(withProviderVerdict(trust, judged(4), { rule: 'names', at: shownAt(ORIGIN, 'address:fixproto://other', false) }, undefined, cap(4, true))).toMatchObject({ displayedLevel: 2, judgedElsewhere: true })
  })

  it('counts it with no manifest to bind to, as for any website, when the evaluation lists no names', () => {
    const trust = observed()
    expect(withProviderVerdict(trust, judged(4), { rule: 'home', home: homeAt(ORIGIN, { kind: 'website' }) }, undefined, cap(4, true)).displayedLevel).toBe(4)
  })

  it('has the shield wait while the first provider is still asked about the integration', () => {
    const waiting = sourceCapFrom('Fixture protocol', 'pending')
    const score = web3Score(through(judged(4), waiting))
    expect(score).toMatchObject({ level: 2, pending: true, unscored: true })
    expect(score?.cappedBy).toBeUndefined()
  })
})
