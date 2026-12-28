import { describe, expect, it } from 'vitest'
import type { DdocVerdict } from '../ddoc.js'
import { displayedLevel, isContentAddressed, sourceCapBinds, sourceCapNote, sourceRatingLine, websiteLevel } from '../website-level.js'
import type { SourceCap } from '../website-level.js'

const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'
const HASH = 'sha256:' + 'a'.repeat(64)
const NOT_CHECKED: DdocVerdict = { status: 'not-checked' }

describe('websiteLevel', () => {
  it('is Level 2 for a .eth page whose every byte was checked, and names its CID', () => {
    expect(websiteLevel({ source: 'live', cid: CID, pointersVerified: true }, NOT_CHECKED, undefined, true)).toMatchObject({ level: 2, assessable: { kind: 'cid', value: CID } })
  })

  it('files no identity a source reported as a CID: a provider is asked about the CID of a reader that hashed every block only through its CID evidence, and about no other prefix it does not take', () => {
    expect(websiteLevel({ source: 'live', identity: `cid:${CID}`, pointersVerified: true }, NOT_CHECKED, undefined, true)).toMatchObject({ level: 2, assessable: undefined })
    expect(websiteLevel({ source: 'live', identity: `sha256:${'a'.repeat(64)}`, pointersVerified: true }, NOT_CHECKED, undefined, true).assessable).toBeUndefined()
  })

  it('is Level 2 for an installed .eth app, whose files were checked when it was installed', () => {
    expect(websiteLevel({ source: 'pinned', cid: CID, pointersVerified: true }, NOT_CHECKED, HASH, true)).toMatchObject({ level: 2, assessable: { kind: 'cid', value: CID } })
  })

  it('is Level 2 through a DNSLink too, since IPFS content meets DDOC by design, and says the DNS hop is unproven', () => {
    const live = websiteLevel({ source: 'live', cid: CID, pointersVerified: false }, NOT_CHECKED, undefined, true)
    expect(live.level).toBe(2)
    expect(live.because).toMatch(/DNSLink.*unproven/)
    expect(websiteLevel({ source: 'pinned', cid: CID, pointersVerified: false }, NOT_CHECKED, HASH, true).level).toBe(2)
  })

  it('stays Level 2 when a node that cannot prove its answers said where the name points, and names that node as unproven', () => {
    const live = websiteLevel({ source: 'live', cid: CID, pointersVerified: false, unprovenBy: 'dRPC' }, NOT_CHECKED, undefined, true)
    expect(live.level).toBe(2)
    expect(live.because).toMatch(/as dRPC said it.*cannot prove its answers.*unproven/)
    expect(live.because).not.toMatch(/DNS/)
    expect(websiteLevel({ source: 'live', tree: HASH, pointersVerified: false, unprovenBy: 'dRPC' }, NOT_CHECKED, undefined, false).because).toMatch(/hash tree.*as dRPC said it/)
  })

  it('stays Level 2 when an installed name resolver said it proved where the name points, names it as the one who said so, and does not say the name is on Ethereum', () => {
    const live = websiteLevel({ source: 'live', cid: CID, pointersVerified: true, provenBy: 'Fixture names' }, NOT_CHECKED, undefined, true)
    expect(live.level).toBe(2)
    expect(live.because).toBe('Every file shown was checked against the content this name points to, as Fixture names said it, and Fixture names says it proved the name.')
    expect(websiteLevel({ source: 'live', tree: HASH, pointersVerified: true, provenBy: 'Fixture names' }, NOT_CHECKED, undefined, false).because).toMatch(/hash tree.*as Fixture names said it.*says it proved the name/)
  })

  it('is Level 1, and says something may be tampering, when a file failed its check everywhere', () => {
    const failed = websiteLevel({ source: 'live', cid: CID, pointersVerified: true, failedResource: '/app.js' }, NOT_CHECKED, undefined, true)
    expect(failed.level).toBe(1)
    expect(failed.because).toMatch(/\/app\.js.*tampering/)
  })

  it('is Level 2 for an installed HTTPS site whose files match the hash tree it publishes, and names its bundle hash', () => {
    expect(websiteLevel(undefined, { status: 'verified' }, HASH, true)).toMatchObject({ level: 2, assessable: { kind: 'bundle-hash', value: HASH } })
  })

  it('is Level 1 when the tab showing that site was not served from its files kept offline', () => {
    const live = websiteLevel(undefined, { status: 'verified' }, HASH, false)
    expect(live.level).toBe(1)
    expect(live.because).toMatch(/not served from them/)
  })

  it('is Level 2 for a local origin in developer mode that serves a tree, and names developer mode as the reason', () => {
    const local = websiteLevel(undefined, { status: 'local-dev' }, undefined, false)
    expect(local).toMatchObject({ level: 2, assessable: undefined })
    expect(local.because).toMatch(/developer mode/)
  })

  it('is Level 1 for an HTTPS site whose tree fails, is not published, or was never checked', () => {
    for (const ddoc of [{ status: 'failed', differing: ['/a.js'], differingCount: 1 }, { status: 'not-published' }, NOT_CHECKED] as DdocVerdict[]) {
      expect(websiteLevel(undefined, ddoc, HASH, true).level).toBe(1)
    }
    expect(websiteLevel(undefined, NOT_CHECKED, undefined, true)).toEqual({ level: 1, because: expect.any(String), assessable: undefined })
  })
})

describe('websiteLevel, for a hash tree and a web server', () => {
  it('is Level 2 for a page checked against the tree its name\'s DDOC record names, and names the bundle hash', () => {
    const level = websiteLevel({ source: 'live', tree: HASH, pointersVerified: true }, NOT_CHECKED, undefined, false)
    expect(level).toMatchObject({ level: 2, assessable: { kind: 'bundle-hash', value: HASH } })
    expect(level.because).toBe("Every file shown was checked against the hash tree its name's DDOC record names on Ethereum.")
  })

  it('says a tree named by a DNS record rests on DNS, and is still Level 2', () => {
    const level = websiteLevel({ source: 'live', tree: HASH, pointersVerified: false }, NOT_CHECKED, undefined, false)
    expect(level.level).toBe(2)
    expect(level.because).toMatch(/DDOC record names\. That record is ordinary DNS/)
  })

  it('is Level 1 when a file failed its check against the tree', () => {
    expect(websiteLevel({ source: 'live', tree: HASH, pointersVerified: true, failedResource: '/app.js' }, NOT_CHECKED, undefined, false)).toMatchObject({ level: 1, assessable: { kind: 'bundle-hash', value: HASH } })
  })

  it('is Level 1 for a server over HTTPS, which can send anything, and has nothing for a provider to assess', () => {
    const level = websiteLevel({ source: 'live', server: 'bisq.org', protected: true }, NOT_CHECKED, HASH, false)
    expect(level).toEqual({ level: 1, because: "This name points to a server (bisq.org), which can send anything and change it at any time; nothing ties its files to the name's owner.", assessable: undefined })
  })

  it('adds that plain HTTP lets anyone on the path change it', () => {
    const level = websiteLevel({ source: 'live', server: 'bisq.org', protected: false }, NOT_CHECKED, undefined, false)
    expect(level.level).toBe(1)
    expect(level.because).toMatch(/nothing ties its files to the name's owner\. It is loaded over plain HTTP, so anyone on the network path could also change it\.$/)
  })

  it('counts a CID or a tree as content-addressed, a server and nothing as not', () => {
    expect(isContentAddressed({ source: 'live', cid: CID, pointersVerified: true })).toBe(true)
    expect(isContentAddressed({ source: 'live', tree: HASH, pointersVerified: true })).toBe(true)
    expect(isContentAddressed({ source: 'live', server: 'bisq.org', protected: true })).toBe(false)
    expect(isContentAddressed(undefined)).toBe(false)
  })
})

describe('websiteLevel, for a page an integration served for an address of a scheme it claims', () => {
  const served = { source: 'live', address: 'fixproto://hello', integration: 'Fixture protocol' } as const

  it('is Level 2, whatever the integration is rated, and names the address for a provider to assess', () => {
    const level = websiteLevel(served, NOT_CHECKED, undefined, false)
    expect(level).toMatchObject({ level: 2, assessable: { kind: 'address', value: 'fixproto://hello' } })
    expect(level.because).toBe('Fixture protocol served this page for fixproto://hello. Orivon checked the shape and bounds of every answer and set the page\'s security headers; the bytes are the integration\'s word, so the Web3 Score of the integration is what vouches for them.')
  })

  it('is no content hash, whether or not the integration told what a load read', () => {
    expect(isContentAddressed(served)).toBe(false)
    expect(isContentAddressed({ ...served, identity: 'eip155:1:0xabc@1' })).toBe(false)
  })

  it('is told apart from a server and a CID by the key it is written with', () => {
    expect(websiteLevel({ ...served, identity: 'eip155:1:0xabc@1' }, NOT_CHECKED, HASH, true)).toMatchObject({ level: 2, assessable: { kind: 'address', value: 'fixproto://hello' } })
  })

  it('is Level 1 once a file of it failed its check, and still names the address for a provider', () => {
    const failed = websiteLevel({ ...served, failedResource: '/app.js' }, NOT_CHECKED, undefined, false)
    expect(failed).toMatchObject({ level: 1, assessable: { kind: 'address', value: 'fixproto://hello' } })
    expect(failed.because).toContain('(/app.js)')
  })
})

describe('sourceCapBinds', () => {
  const cap = (level: 1 | 2 | 3 | 4, rated: boolean): SourceCap => ({ level, source: 'Fixture protocol', rated })

  it('binds a source nobody rated and one rated below Level 4, and lets a source rated Level 4 cap nothing', () => {
    expect(sourceCapBinds(cap(2, false))).toBe(true)
    expect(sourceCapBinds({ ...cap(2, false), pending: true })).toBe(true)
    expect(sourceCapBinds(cap(1, true))).toBe(true)
    expect(sourceCapBinds(cap(3, true))).toBe(true)
    expect(sourceCapBinds(cap(4, true))).toBe(false)
  })
})

describe('sourceRatingLine', () => {
  const cap = (extra: Partial<SourceCap>): SourceCap => ({ level: 2, source: 'Fixture protocol', rated: false, ...extra })

  it('says what the providers think of the source, and what that lets a page it serves show', () => {
    expect(sourceRatingLine(cap({}))).toBe('Fixture protocol is not rated by any Web3 Score provider, so a page it serves shows at most Level 2.')
    expect(sourceRatingLine(cap({ pending: true }))).toBe('Still asking the Web3 Score provider how well Fixture protocol is rated.')
    expect(sourceRatingLine(cap({ level: 3, rated: true, by: 'Attila' }))).toBe('Fixture protocol is rated Level 3 by Attila, so a page it serves shows at most Level 3.')
    expect(sourceRatingLine(cap({ level: 4, rated: true, by: 'Attila' }))).toBe('Fixture protocol is rated Level 4 by Attila, so it lowers no page it serves.')
  })
})

describe('a cap below Level 2 that no rating stands behind', () => {
  const unchecked: SourceCap = { level: 1, source: 'a name resolver this browser cannot check', rated: false }

  it('says the name resolver could not be checked, and never that a provider has not rated it', () => {
    expect(sourceCapNote(unchecked)).toBe("Capped at Level 1: the name resolver that chose this page's record could not be checked.")
    expect(sourceRatingLine(unchecked)).toBe("The name resolver that chose this page's record could not be checked, so a page shows at most Level 1.")
    expect(sourceCapNote(unchecked)).not.toContain('rated')
    expect(sourceRatingLine(unchecked)).not.toContain('rated')
  })

  it('keeps the words of an unrated source at Level 2, which is the level an unrated source lends', () => {
    expect(sourceCapNote({ ...unchecked, level: 2, source: 'Fixture protocol' })).toBe('Capped at Level 2: loaded through Fixture protocol, which is not rated by any Web3 Score provider.')
  })
})

describe('a cap that names several integrations rated alike', () => {
  const several = (extra: Partial<SourceCap>): SourceCap => ({ level: 2, source: 'First names and IPFS Public gateways', rated: false, plural: true, ...extra })

  it('says they are, in the note on the page and in the line of the Served by block', () => {
    expect(sourceCapNote(several({}))).toBe('Capped at Level 2: loaded through First names and IPFS Public gateways, which are not rated by any Web3 Score provider.')
    expect(sourceCapNote(several({ level: 3, rated: true }))).toBe('Capped at Level 3: loaded through First names and IPFS Public gateways, which are rated Level 3.')
    expect(sourceCapNote(several({ pending: true }))).toBe('Level 2 for now: still asking the Web3 Score provider how well First names and IPFS Public gateways, which loaded this page, are rated.')
    expect(sourceRatingLine(several({}))).toBe('First names and IPFS Public gateways are not rated by any Web3 Score provider, so a page they serve shows at most Level 2.')
    expect(sourceRatingLine(several({ level: 4, rated: true, by: 'Attila' }))).toBe('First names and IPFS Public gateways are rated Level 4 by Attila, so they lower no page they serve.')
  })

  it('reads as before for one integration', () => {
    expect(sourceCapNote({ level: 3, source: 'First names', rated: true })).toBe('Capped at Level 3: loaded through First names, which is rated Level 3.')
  })
})

describe('displayedLevel', () => {
  it('is the observed level when there is no override', () => {
    expect(displayedLevel(1, undefined)).toBe(1)
    expect(displayedLevel(2, undefined)).toBe(2)
  })

  it('is the override when one is given, whatever the observed level is', () => {
    expect(displayedLevel(1, 4)).toBe(4)
    expect(displayedLevel(2, 3)).toBe(3)
    // An override may also just restate the observed level.
    expect(displayedLevel(1, 1)).toBe(1)
  })

  it('is a provider\'s judged Level 3 or 4 over an observed Level 2, and never otherwise', () => {
    expect(displayedLevel(2, undefined, 3)).toBe(3)
    expect(displayedLevel(2, undefined, 4)).toBe(4)
    expect(displayedLevel(2, undefined, 1)).toBe(2)
    expect(displayedLevel(2, undefined, 2)).toBe(2)
    expect(displayedLevel(2, undefined, 5)).toBe(2)
    expect(displayedLevel(1, undefined, 4)).toBe(1)
    expect(displayedLevel(2, 1, 4)).toBe(1)
  })
})
