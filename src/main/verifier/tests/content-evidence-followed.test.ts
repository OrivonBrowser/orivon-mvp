import { describe, expect, it } from 'vitest'
import type { PinRecord } from '../../../broker/policy/pin.js'
import type { SiteProvenance } from '../../../protocols/verifier-host/protocol.js'
import { arweaveContent, swarmContent } from '../../../protocols/resolution/tests/content-pointers.test-helpers.js'
import type { DdocVerdict } from '../../../trust/ddoc.js'
import type { ProviderVerdict } from '../../../trust/score-provider.js'
import { websiteLevel } from '../../../trust/website-level.js'
import { shownAt } from '../../browsing/shown-name.js'
import { buildSiteTrust, providerIdFor, web3Score, withProviderVerdict } from '../../browsing/site-trust.js'
import { checkedAddressContent, contentOf } from '../content-evidence.js'
import { liveNameEvidence, pinnedNameEvidence } from '../name-evidence.js'
import { checkedByReader } from './reader-checked.test-helpers.js'

// An address whose reader followed the content to a version of its own (a feed) names a pointer, which stays the same while the content moves. The Web3 score and the Website level of such a page are the content's,
// update by update: the page is filed under the version the reader found, never under the address's own id, so a verdict on one update is no verdict on the next. A pin of such an address, which keeps no version, is filed
// under the hash of the bundle it kept. An address that is the content's own hash is filed under it as ever.
const FEED = 'bah5acgza3ujh6kocl5rkvfvb2xsdbnf5izjsempqppvos36heebtnky2iqnq'
const U1 = 'bah5acgzak4cqwouzzalomy7vbw7stlnngd4gq4tuzag7giqm5ht67mffvv2q'
const U2 = 'bah5acgzaofoy4dcgce7zdoew3ix5jkfcw5za4ii7pm766r2d4ohuvwpw2z5a'
const NOW = 1_790_000_000_000
const HASH = `sha256:${'a'.repeat(64)}`
const ORIGIN = 'https://feed.eth'
const NOT_CHECKED: DdocVerdict = { status: 'not-checked' }
const PROVIDER = { name: 'Test provider', address: 'http://127.0.0.1:7860/score' }

/** A name that leads to a feed, read by a reader that hashes every block: the identity is the feed's, the version the update the reader found. */
const feed = (overrides: Partial<SiteProvenance> = {}): SiteProvenance => ({
  host: 'feed.eth',
  resolver: 'ens',
  root: { identity: `cid:${FEED}` },
  pointers: [{ step: 'contenthash', name: 'feed.eth', pointer: swarmContent(FEED), provenance: { via: 'chain', block: 26_047_527, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } }],
  ddoc: { status: 'met', refusals: [] },
  mountedAt: NOW - 60_000,
  servedFrom: checkedByReader('bzz'),
  ...overrides
})

/** What a provider that judged exactly the ids in `levels` says of a page, listing the page's name. */
const verdictOf = (levels: Readonly<Record<string, 3 | 4>>) => (id: string | undefined): ProviderVerdict => {
  const level = id === undefined ? undefined : levels[id]
  return level === undefined
    ? { status: 'no-score', provider: PROVIDER }
    : { status: 'judged', provider: PROVIDER, evaluation: { id: id ?? '', name: 'Feed', version: undefined, evaluated: '2026-12-15', trustlessity: { level, privacy: false }, summary: undefined, operations: [], connections: [], evidence: [], names: ['feed.eth'] } }
}

/** What the shield shows for `provenance` live at the name `feed.eth`, given the ids a provider judged. */
function shown (provenance: SiteProvenance, levels: Readonly<Record<string, 3 | 4>>) {
  const trust = buildSiteTrust(ORIGIN, null, false, undefined, undefined, NOW, liveNameEvidence(provenance, NOW))
  const id = providerIdFor(trust)
  return { id, trust: withProviderVerdict(trust, verdictOf(levels)(id), { rule: 'names', at: shownAt(ORIGIN, id, false) }) }
}

describe('a page whose address follows content to versions of its own, filed under the content read now', () => {
  it('is known by the version the reader found, so each update is asked about under its own hash and never under the feed', () => {
    for (const update of [U1, U2]) {
      const content = liveNameEvidence(feed({ version: update }), NOW).content
      expect(content).toEqual({ source: 'live', cid: update, pointersVerified: true })
      expect(websiteLevel(content, NOT_CHECKED, undefined, false).assessable).toEqual({ kind: 'cid', value: update })
      expect(shown(feed({ version: update }), {}).id).toBe(`cid:${update}`)
    }
    expect(shown(feed({ version: U1 }), {}).id).not.toBe(`cid:${FEED}`)
  })

  it('reads Level 4 for the update a provider judged, then not judged for the next update, and the judged level for a verdict on that one', () => {
    const judgedOne = { [`cid:${U1}`]: 4 as const }
    const first = shown(feed({ version: U1 }), judgedOne)
    expect(first.trust).toMatchObject({ displayedLevel: 4, judgedShown: true })
    expect(web3Score(first.trust)).toMatchObject({ level: 4, judgedBy: 'Test provider', unscored: false })

    const second = shown(feed({ version: U2 }), judgedOne)
    expect(second.trust).toMatchObject({ displayedLevel: 2, judgedShown: false, judgedElsewhere: false })
    expect(second.trust.judged.status).toBe('no-score')
    expect(web3Score(second.trust)).toMatchObject({ level: 2, judgedBy: undefined, unscored: true })

    const judgedBoth = shown(feed({ version: U2 }), { ...judgedOne, [`cid:${U2}`]: 3 })
    expect(judgedBoth.trust).toMatchObject({ displayedLevel: 3, judgedShown: true })
    // The first update still reads what was said of it.
    expect(shown(feed({ version: U1 }), { ...judgedOne, [`cid:${U2}`]: 3 }).trust.displayedLevel).toBe(4)
  })

  it('reads a verdict on the feed\'s own id as no verdict on any update', () => {
    for (const update of [U1, U2]) expect(shown(feed({ version: update }), { [`cid:${FEED}`]: 4 }).trust).toMatchObject({ displayedLevel: 2, judgedShown: false })
  })

  it('leaves an address that is the content\'s own hash as it was: filed under it, with no version or the one that is its own content', () => {
    for (const version of [undefined, FEED, `cid:${FEED}`]) {
      const read = feed(version === undefined ? {} : { version })
      expect(liveNameEvidence(read, NOW).content, String(version)).toEqual({ source: 'live', cid: FEED, pointersVerified: true })
      expect(shown(read, { [`cid:${FEED}`]: 4 }).trust.displayedLevel, String(version)).toBe(4)
      expect(shown(read, { [`cid:${U1}`]: 4 }).trust.displayedLevel, String(version)).toBe(2)
    }
  })

  it('files nothing for a version that is no content id, and not the feed instead', () => {
    const content = liveNameEvidence(feed({ version: 'update-2' }), NOW).content
    expect(content).toEqual({ source: 'live', cid: FEED, pointersVerified: true, followed: true })
    expect(websiteLevel(content, NOT_CHECKED, undefined, false)).toMatchObject({ level: 2, assessable: undefined })
    const trust = shown(feed({ version: 'update-2' }), { [`cid:${FEED}`]: 4 })
    expect(trust.id).toBeUndefined()
    expect(trust.trust.displayedLevel).toBe(2)
  })

  it('files nothing for a followed identity that is not a content id, and the identity as a source reported it when it is not followed', () => {
    const id = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ'
    const { servedFrom: _checked, ...bare } = feed()
    const report = (overrides: Partial<SiteProvenance>): SiteProvenance => ({ ...bare, root: { identity: `arw:${id}` }, pointers: [{ step: 'contenthash', name: 'x', pointer: arweaveContent(id), provenance: { via: 'address' } }], ...overrides })
    const fixed = contentOf(report({}), true)
    const followed = contentOf(report({ version: 'update-2' }), true)
    expect(fixed).toEqual({ source: 'live', identity: `arw:${id}`, pointersVerified: true })
    expect(followed).toEqual({ source: 'live', identity: `arw:${id}`, pointersVerified: true, followed: true })
    expect(websiteLevel(fixed, NOT_CHECKED, undefined, false).assessable).toEqual({ kind: 'arw', value: id })
    expect(websiteLevel(followed, NOT_CHECKED, undefined, false).assessable).toBeUndefined()
  })

  it('takes the reader\'s version only while the reader\'s word is the check: a mount nothing marked verified is filed under nothing a provider takes', () => {
    const unchecked = feed({ version: U1, servedFrom: { source: 'row', record: 'bzz', checks: 'unchecked' } })
    expect(contentOf(unchecked, true)).toEqual({ source: 'live', identity: `cid:${FEED}`, pointersVerified: true, followed: true })
    expect(websiteLevel(contentOf(unchecked, true), NOT_CHECKED, undefined, false).assessable).toBeUndefined()
  })

  it('files a typed address a reader checked under the version it found, as a name is', () => {
    const typed = feed({ version: U2, pointers: [{ step: 'contenthash', name: FEED, pointer: swarmContent(FEED), provenance: { via: 'address' } }] })
    expect(checkedAddressContent(typed)).toEqual({ content: { source: 'live', cid: U2, pointersVerified: true }, pointersVerified: true })
    expect(checkedAddressContent(feed({ pointers: typed.pointers }))?.content).toEqual({ source: 'live', cid: FEED, pointersVerified: true })
  })
})

describe('an installed app kept at an address that follows content to versions of its own', () => {
  const pin = (followed: boolean) => ({ identity: `cid:${FEED}` as const, type: 'bzz', via: 'content' as const, pointersVerified: true, ...(followed ? { followed: true as const } : {}) })
  const record = (bundleHash: string): Pick<PinRecord, 'bundleHash'> => ({ bundleHash })
  const idOfPinned = (followed: boolean, address: boolean): string | undefined => {
    const evidence = pinnedNameEvidence(pin(followed), address)
    const trust = buildSiteTrust('https://feed.eth', { ...record(HASH), schema: 2, origin: 'https://feed.eth', assets: [], version: '1.0.0', pinnedAt: NOW } as PinRecord, true, undefined, undefined, NOW, evidence)
    return providerIdFor(trust)
  }

  it('is filed under the hash of the bundle it kept, never under the address\'s id, for a name and for a typed address', () => {
    expect(pinnedNameEvidence(pin(true), false).content).toMatchObject({ source: 'pinned', cid: FEED, followed: true })
    for (const address of [false, true]) {
      expect(idOfPinned(true, address)).toBe(HASH)
    }
  })

  it('is filed under its content id when the address is the content\'s own hash, as before', () => {
    expect(pinnedNameEvidence(pin(false), false).content).not.toHaveProperty('followed')
    for (const address of [false, true]) expect(idOfPinned(false, address)).toBe(`cid:${FEED}`)
  })

  it('is filed under nothing when no bundle hash is known for it', () => {
    expect(websiteLevel({ source: 'pinned', cid: FEED, pointersVerified: true, followed: true }, NOT_CHECKED, undefined, true).assessable).toBeUndefined()
  })
})
