import { describe, expect, it } from 'vitest'
import { domainBinding, homeElsewhereNote, judgedLevelCounts } from '../domain-binding.js'

describe('domainBinding', () => {
  it('is bound when the manifest names the host the app is at', () => {
    expect(domainBinding('thelounge.orivonstack.eth', { kind: 'app', domain: 'thelounge.orivonstack.eth' })).toBe('bound')
  })

  it('is other-home when the manifest names a different host, a content-address host included', () => {
    expect(domainBinding('evil.eth', { kind: 'app', domain: 'app.eth' })).toBe('other-home')
    expect(domainBinding('bafyexample.ipfs.orivon', { kind: 'app', domain: 'app.eth' })).toBe('other-home')
  })

  it('stays other-home at a host the manifest lists only in otherDomains (ADR-0118)', () => {
    // A manifest's `otherDomains` is for a Web3 Score provider to check and judge. It never reaches the binding: a host is
    // `bound` only when it is the `domain`, even if the facts handed over carry the list.
    const facts = { kind: 'app' as const, domain: 'share.orivonstack.eth', otherDomains: ['share.orivon.eth'] }
    expect(domainBinding('share.orivon.eth', facts)).toBe('other-home')
    expect(judgedLevelCounts(domainBinding('share.orivon.eth', facts))).toBe(false)
    expect(domainBinding('share.orivonstack.eth', facts)).toBe('bound')
  })

  it('is no-home for a manifest that names none', () => {
    expect(domainBinding('app.eth', { kind: 'app', domain: undefined })).toBe('no-home')
  })

  it('is no-home for a manifest that could not be read, so nothing is borrowed', () => {
    expect(domainBinding('app.eth', { kind: 'unread' })).toBe('no-home')
  })

  it('is not-applicable for content with no manifest, a website', () => {
    expect(domainBinding('site.eth', { kind: 'website' })).toBe('not-applicable')
  })
})

describe('judgedLevelCounts', () => {
  it('counts a judged level only where it is bound or no app is claimed', () => {
    expect(judgedLevelCounts('bound')).toBe(true)
    expect(judgedLevelCounts('not-applicable')).toBe(true)
    expect(judgedLevelCounts('other-home')).toBe(false)
    expect(judgedLevelCounts('no-home')).toBe(false)
  })
})

describe('homeElsewhereNote', () => {
  it('names the other home when there is one', () => {
    expect(homeElsewhereNote('Attila', 'other-home', 'app.eth')).toMatch(/Attila judged these files, but its manifest names app\.eth as its home, not this address/)
  })

  it('says the manifest names none, or could not be read, otherwise', () => {
    expect(homeElsewhereNote('Attila', 'no-home', undefined)).toMatch(/names no home, or could not be read/)
  })
})
