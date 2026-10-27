import { describe, expect, it } from 'vitest'
import type { ProviderVerdict } from '../../../trust/score-provider.js'
import type { ShownAt } from '../../../trust/name-binding.js'
import { buildSiteTrust, withProviderVerdict } from '../../browsing/site-trust.js'
import type { NameEvidence } from '../../verifier/name-evidence.js'
import { siteFactsOf } from '../site-facts.js'

const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'

const verdict: ProviderVerdict = {
  status: 'judged',
  provider: { name: 'P', address: 'x' },
  evaluation: { id: `cid:${CID}`, name: 'Site', version: undefined, evaluated: '2026-10-05', trustlessity: { level: 4, privacy: true }, summary: undefined, operations: [], connections: [], evidence: [], names: ['listed.eth'] }
}

function trustAt (origin: string, at: ShownAt): ReturnType<typeof withProviderVerdict> {
  const name: NameEvidence = { line: 'n', rows: [], loadedFrom: undefined, content: { source: 'live', cid: CID, pointersVerified: true }, nameProven: true }
  return withProviderVerdict(buildSiteTrust(origin, null, false, undefined, undefined, 2_000, name), verdict, { rule: 'names', at })
}

describe('what site telemetry learns from a site trust', () => {
  it('reports a judged level at a name the evaluation lists', () => {
    expect(siteFactsOf(trustAt('https://listed.eth', { kind: 'name', name: 'listed.eth' }))).toEqual({ level: 4, judged: true })
  })

  it('reports no judgement at an unlisted name, although the provider judged the same files', () => {
    const trust = trustAt('https://other.eth', { kind: 'name', name: 'other.eth' })
    expect(trust.judged.status).toBe('judged')
    expect(siteFactsOf(trust)).toEqual({ level: 2, judged: false })
  })

  it('reports nothing when there is no trust', () => {
    expect(siteFactsOf(null)).toBeNull()
    expect(siteFactsOf(undefined)).toBeNull()
  })
})
