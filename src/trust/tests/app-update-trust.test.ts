import { describe, expect, it } from 'vitest'
import { reasonText, updateTrust } from '../app-update-trust.js'
import type { UpdateTrustFacts } from '../app-update-trust.js'
import type { ProviderVerdict } from '../score-provider.js'

const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'

function judged (level: number, names: readonly string[] = []): ProviderVerdict {
  return { status: 'judged', provider: { name: 'P', address: 'x' }, evaluation: { id: `cid:${CID}`, name: 'App', version: undefined, evaluated: '2026-10-05', trustlessity: { level, privacy: level === 4 }, summary: undefined, operations: [], connections: [], evidence: [], names } }
}

function unusableNames (level: number): ProviderVerdict {
  const verdict = judged(level)
  return verdict.status === 'judged' ? { ...verdict, evaluation: { ...verdict.evaluation, namesUnusable: true } } : verdict
}

/** A facts object for which all five conditions hold; each test breaks one. */
function holding (overrides: Partial<UpdateTrustFacts> = {}): UpdateTrustFacts {
  return { verdict: judged(3), pinnedVerdict: judged(3), versionOrder: 1, shownAt: { kind: 'name', name: 'app.eth' }, newDomain: 'app.eth', originHost: 'app.eth', pointersVerified: true, ...overrides }
}

describe('updateTrust', () => {
  const malware = { by: 'Other', kind: 'malware' } as never

  it('is not verified when any provider warns about the offered content, whatever level it has', () => {
    expect(updateTrust(holding({ verdict: judged(4), warnings: [malware] }))).toEqual({ verified: false, reasons: ['warned'] })
  })

  it('words a warning as the provider\'s', () => {
    expect(reasonText('warned', { newDomain: undefined, shownName: 'app.eth', warnings: [malware] })).toBe('Warning from Other: malware')
  })

  it('is verified only when all five conditions hold, and carries the judged level', () => {
    expect(updateTrust(holding())).toEqual({ verified: true, level: 3 })
  })

  it('verifies a Level 2 evaluation: Attila judges the first ports Level 2', () => {
    expect(updateTrust(holding({ verdict: judged(2), pinnedVerdict: judged(2) }))).toEqual({ verified: true, level: 2 })
  })

  it('does not need the pinned build to have an evaluation', () => {
    expect(updateTrust(holding({ pinnedVerdict: { status: 'no-score', provider: { name: 'P', address: 'x' } } }))).toEqual({ verified: true, level: 3 })
  })

  it.each([
    ['no provider chosen', { verdict: { status: 'off' } }, 'no-provider'],
    ['no score for the new CID', { verdict: { status: 'no-score', provider: { name: 'P', address: 'x' } } }, 'no-score'],
    ['a provider that did not answer', { verdict: { status: 'unreachable', address: 'x', reason: 'down' } }, 'provider-unreachable'],
    ['a lookup that is still pending', { verdict: { status: 'pending', address: 'x' } }, 'provider-unreachable'],
    ['an evaluation lower than the pinned one', { verdict: judged(2), pinnedVerdict: judged(3) }, 'lower-level'],
    ['a version no newer than the floor', { versionOrder: 0 }, 'not-newer'],
    ['a version that does not order against the floor', { versionOrder: null }, 'not-newer'],
    ['a version below the floor', { versionOrder: -1 }, 'not-newer'],
    ['a manifest naming another domain', { newDomain: 'other.eth' }, 'other-home'],
    ['a manifest naming no domain', { newDomain: undefined }, 'other-home'],
    ['a name whose pointers were not verified', { pointersVerified: false }, 'unproven-name']
  ] as const)('is not verified for %s, and says only that', (_label, overrides, reason) => {
    expect(updateTrust(holding(overrides as Partial<UpdateTrustFacts>))).toEqual({ verified: false, reasons: [reason] })
  })

  it('is not verified at an ipns:// address when the evaluation lists no names, whatever the manifest names, and says why', () => {
    const key = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8.ipns.orivon'
    expect(updateTrust(holding({ originHost: key, newDomain: 'app.eth' }))).toEqual({ verified: false, reasons: ['scheme-address'] })
    expect(updateTrust(holding({ originHost: key, newDomain: undefined }))).toEqual({ verified: false, reasons: ['scheme-address'] })
    expect(reasonText('scheme-address', { newDomain: 'app.eth', shownName: 'x' })).toMatch(/ipns:\/\/ address/)
    expect(reasonText('scheme-address', { newDomain: 'app.eth', shownName: 'x' })).not.toMatch(/never/)
  })

  it('says the same of a DNSLink name, which is served under .orivon too, without calling it a key', () => {
    const dnslink = 'example-com.ipns.orivon'
    expect(updateTrust(holding({ originHost: dnslink, newDomain: 'example.com', pointersVerified: false }))).toEqual({ verified: false, reasons: ['scheme-address', 'unproven-name'] })
    expect(reasonText('scheme-address', { newDomain: 'example.com', shownName: 'x' })).not.toMatch(/key/)
  })

  it('lists every reason that fails, in a fixed order', () => {
    expect(updateTrust(holding({ verdict: { status: 'off' }, versionOrder: 0, pointersVerified: false }))).toEqual({ verified: false, reasons: ['no-provider', 'not-newer', 'unproven-name'] })
  })
})

describe('updateTrust with an evaluation that lists names', () => {
  const KEY = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'

  it('is verified when the evaluation lists the name the app is shown at, whatever the manifest names', () => {
    const verdict = judged(2, ['app.eth'])
    expect(updateTrust(holding({ verdict, pinnedVerdict: verdict, newDomain: 'other.eth' }))).toEqual({ verified: true, level: 2 })
    expect(updateTrust(holding({ verdict, pinnedVerdict: verdict, newDomain: undefined }))).toEqual({ verified: true, level: 2 })
  })

  it('is verified at an ipns:// name the evaluation lists, which the manifest check never could', () => {
    const verdict = judged(2, [`ipns://${KEY}`])
    expect(updateTrust(holding({ verdict, pinnedVerdict: verdict, shownAt: { kind: 'name', name: `ipns://${KEY}` }, originHost: `${KEY}.ipns.orivon`, newDomain: undefined }))).toEqual({ verified: true, level: 2 })
  })

  it('is not verified when the evaluation lists only other names, even if the manifest names this host', () => {
    expect(updateTrust(holding({ verdict: judged(3, ['other.eth']) }))).toEqual({ verified: false, reasons: ['not-listed'] })
  })

  it('is not verified at an address no evaluation can list', () => {
    expect(updateTrust(holding({ verdict: judged(3, ['app.eth']), shownAt: { kind: 'unnamed' } }))).toEqual({ verified: false, reasons: ['not-listed'] })
  })

  it('does not take the content\'s own address or developer mode as the name the offer is for', () => {
    expect(updateTrust(holding({ verdict: judged(3, ['app.eth']), shownAt: { kind: 'own-address' } }))).toEqual({ verified: false, reasons: ['not-listed'] })
    expect(updateTrust(holding({ verdict: judged(3, ['app.eth']), shownAt: { kind: 'developer-mode' } }))).toEqual({ verified: false, reasons: ['not-listed'] })
  })

  it('still wants the pointers proven', () => {
    expect(updateTrust(holding({ verdict: judged(3, ['app.eth']), pointersVerified: false }))).toEqual({ verified: false, reasons: ['unproven-name'] })
  })

  it('is not verified when the evaluation lists names this client cannot use, even if the manifest names this host', () => {
    const verdict = unusableNames(3)
    expect(updateTrust(holding({ verdict, pinnedVerdict: verdict }))).toEqual({ verified: false, reasons: ['not-listed'] })
  })
})

describe('reasonText', () => {
  const context = { newDomain: undefined, shownName: 'app.eth' }

  it('says each reason in a sentence a person can act on', () => {
    expect(reasonText('no-provider', context)).toMatch(/No Web3 Score provider is chosen/)
    expect(reasonText('other-home', { ...context, newDomain: 'other.eth' })).toMatch(/names other\.eth as its home/)
    expect(reasonText('other-home', context)).toMatch(/names no home/)
    expect(reasonText('not-newer', context)).toBe('Its version number is not higher than the one kept offline.')
  })

  it('names the shown name an evaluation does not list', () => {
    expect(reasonText('not-listed', context)).toBe('The Web3 Score provider\'s evaluation of this version does not list app.eth.')
  })

  it('words an unproven name by the node that said it, and keeps the DNS sentence for a DNSLink', () => {
    expect(reasonText('unproven-name', { ...context, unprovenBy: 'dRPC' })).toBe('The name reached this version as dRPC said, which is not proven.')
    expect(reasonText('unproven-name', context)).toMatch(/through a DNS record/)
  })
})
