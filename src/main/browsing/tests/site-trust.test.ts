import { describe, expect, it } from 'vitest'
import { buildSiteTrust, providerIdFor, servedUnprotected, web3Score, withProviderVerdict } from '../site-trust.js'
import type { Placement } from '../site-trust.js'
import type { ProviderVerdict } from '../../../trust/score-provider.js'
import { NO_MIX } from '../../../trust/score-mix.js'
import type { PinRecord } from '../../../broker/policy/pin.js'
import type { NameEvidence } from '../../verifier/name-evidence.js'

// The site-info popover's Web3 Score page. Pure -- no `electron`, no
// `loader`/`electron-serve` import -- the caller (site-info-ipc.js)
// supplies exactly what it already read (Loader.pinFor, Loader.ddocFor, the
// loader's isOriginServedFromCacheSync, pinCoverageFor), the same split
// deliveryLadder itself already follows (src/trust/README.md: never
// reach into another stream's internals).

const ORIGIN = 'https://app.example'
const HOME: Placement = { rule: 'home', home: { binding: 'bound', domain: 'app.example' } }
const LOCAL_HASH = 'sha256:' + 'c'.repeat(64)

function pin (overrides: Partial<PinRecord> = {}): PinRecord {
  return { schema: 1, origin: ORIGIN, bundleHash: 'a'.repeat(64), assets: [], version: '1.0.0', pinnedAt: 1_000, ...overrides }
}

describe('buildSiteTrust -- connection', () => {
  it('cached wins over the scheme -- an app served from its pinned cache, even over https, reads as cached', () => {
    const trust = buildSiteTrust(ORIGIN, pin(), true, undefined, undefined, 2_000)
    expect(trust.connection).toBe('cached')
  })

  it('secure for an https origin not served from cache', () => {
    const trust = buildSiteTrust(ORIGIN, null, false, undefined, undefined, 2_000)
    expect(trust.connection).toBe('secure')
  })

  it('insecure for a plain http origin not served from cache', () => {
    const trust = buildSiteTrust('http://app.example', null, false, undefined, undefined, 2_000)
    expect(trust.connection).toBe('insecure')
  })
})

describe('buildSiteTrust -- connection of a page the verifier fetched over plain HTTP', () => {
  const TREE = 'sha256:' + 'e'.repeat(64)
  const base: Omit<NameEvidence, 'content'> = { loadedFrom: undefined, nameProven: true, line: 'n', rows: [] }
  const trustOf = (name: NameEvidence, servedFromCache = false): ReturnType<typeof buildSiteTrust> => buildSiteTrust('https://shop.eth', null, servedFromCache, undefined, undefined, 2_000, name)

  it('is not secure under an https name: the bytes crossed the network in clear text', () => {
    expect(trustOf({ ...base, plainHttp: true, content: { source: 'live', server: 'shop-server', protected: false } }).connection).toBe('insecure')
  })

  it('is not secure either when the files were checked against a DDOC tree: a check does not hide them from the path', () => {
    expect(trustOf({ ...base, plainHttp: true, content: { source: 'live', tree: TREE, pointersVerified: true } }).connection).toBe('insecure')
  })

  it('stays secure for a page that did not come over plain HTTP', () => {
    expect(trustOf({ ...base, plainHttp: false, content: { source: 'live', server: 'shop-server', protected: true } }).connection).toBe('secure')
    expect(trustOf({ ...base, content: { source: 'live', cid: 'bafy', pointersVerified: true } }).connection).toBe('secure')
  })

  it('reads as cached for an installed app, whatever its evidence says', () => {
    expect(trustOf({ ...base, plainHttp: true, content: { source: 'live', tree: TREE, pointersVerified: true } }, true).connection).toBe('cached')
  })
})

describe('buildSiteTrust -- delivery evidence, never overclaiming what was not observed', () => {
  it('never pinned: Level 1, no pin evidence', () => {
    const trust = buildSiteTrust(ORIGIN, null, false, undefined, undefined, 2_000)

    expect(trust.delivery.level).toBe(1)
    expect(trust.pin).toBeUndefined()
  })

  it('pinned and served from cache: still Level 1 -- a TOFU pin is trusted once, not proven trustless', () => {
    const trust = buildSiteTrust(ORIGIN, pin({ pinnedAt: 1_000 }), true, undefined, undefined, 2_000)

    expect(trust.delivery.level).toBe(1)
    expect(trust.delivery.evidence.pinAgeMs).toBe(1_000)
  })

  // The load-bearing case: this popover never re-fetches to compare
  // hashes, so there is no live "does this match the pin" observation to
  // report -- `currentFetchMatchesPin` must be null (unmeasured), never a
  // claimed match, which would overclaim exactly what ADR-0006 forbids.
  it('never claims the current fetch matches the pin -- there is no live fetch to compare', () => {
    const trust = buildSiteTrust(ORIGIN, pin(), true, undefined, undefined, 2_000)
    expect(trust.delivery.evidence.currentFetchMatchesPin).toBeNull()
  })

  it('exposes the pinned bundle hash, version and pin date for display', () => {
    const trust = buildSiteTrust(ORIGIN, pin({ bundleHash: 'b'.repeat(64), version: '2.0.0', pinnedAt: 500 }), true, undefined, undefined, 2_000)
    expect(trust.pin).toEqual({ bundleHash: 'b'.repeat(64), version: '2.0.0', pinnedAt: 500 })
  })

  it('carries pin coverage through unchanged when supplied', () => {
    const coverage = { pinnedRequests: 4, thirdPartyRequests: 1, deniedRequests: 0, pinnedBytes: 900, thirdPartyBytes: 100, bytesIncomplete: false }
    const trust = buildSiteTrust(ORIGIN, pin(), true, coverage, undefined, 2_000)
    expect(trust.delivery.evidence.pinCoverage).toEqual(coverage)
  })

  it('an ordinary origin never reaches Level 2, regardless of pin state', () => {
    const trust = buildSiteTrust(ORIGIN, pin(), true, undefined, undefined, 2_000)
    expect(trust.delivery.level).toBe(1)
  })
})

describe('buildSiteTrust -- DDOC', () => {
  const tree = { bundleHash: 'sha256:' + 'c'.repeat(64), assets: [{ path: '/.well-known/orivon.json', leaf: 'sha256:' + 'd'.repeat(64) }] }

  it('not checked for a site with no pin -- nothing was installed to compare', () => {
    expect(buildSiteTrust(ORIGIN, null, false, undefined, { bundleHash: tree.bundleHash, leaves: tree.assets }, 2_000).ddoc).toEqual({ status: 'not-checked' })
  })

  it('verified when the published tree is the pinned one', () => {
    const trust = buildSiteTrust(ORIGIN, pin(tree), true, undefined, { bundleHash: tree.bundleHash, leaves: tree.assets }, 2_000)
    expect(trust.ddoc).toEqual({ status: 'verified' })
  })

  it('not published when the site published nothing', () => {
    expect(buildSiteTrust(ORIGIN, pin(tree), true, undefined, undefined, 2_000).ddoc).toEqual({ status: 'not-published' })
  })

  it('local-dev, Website Level 2, for an unpinned local origin serving a tree in developer mode; Delivery stays Level 1', () => {
    const trust = buildSiteTrust('http://127.0.0.1:8875', null, false, undefined, undefined, 2_000, undefined, undefined, undefined, LOCAL_HASH)
    expect(trust.ddoc).toEqual({ status: 'local-dev' })
    expect(trust.level.level).toBe(2)
    expect(trust.displayedLevel).toBe(2)
    expect(trust.delivery.level).toBe(1)
  })
})

describe('buildSiteTrust -- the Website level and a .eth name', () => {
  const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'
  const proven: NameEvidence = { loadedFrom: undefined, content: { source: 'live', cid: CID, pointersVerified: true }, nameProven: true, line: 'Name verified', rows: [{ term: 'Name', value: 'Proven' }] }

  it('an ordinary site is Level 1, and names its bundle hash only when pinned', () => {
    expect(buildSiteTrust(ORIGIN, null, false, undefined, undefined, 2_000).level).toMatchObject({ level: 1, assessable: undefined })
    expect(buildSiteTrust(ORIGIN, pin(), true, undefined, undefined, 2_000).level).toMatchObject({ level: 1, assessable: { kind: 'bundle-hash', value: 'a'.repeat(64) } })
    expect(buildSiteTrust(ORIGIN, null, false, undefined, undefined, 2_000).name).toBeUndefined()
  })

  it('an installed site whose files match the hash tree it publishes is Level 2: it supports DDOC, but is Delivery Level 1 -- a hash tree on the same host is not a proven .eth name', () => {
    const tree = { bundleHash: 'sha256:' + 'c'.repeat(64), assets: [{ path: '/.well-known/orivon.json', leaf: 'sha256:' + 'd'.repeat(64) }] }
    const trust = buildSiteTrust(ORIGIN, pin(tree), true, undefined, { bundleHash: tree.bundleHash, leaves: tree.assets }, 2_000)
    expect(trust.level).toMatchObject({ level: 2, assessable: { kind: 'bundle-hash', value: tree.bundleHash } })
    expect(trust.delivery.level).toBe(1)
  })

  it('a verified .eth page is Website Level 2 and Delivery Level 2, and carries its name rows', () => {
    const trust = buildSiteTrust('https://site.eth', null, false, undefined, undefined, 2_000, proven)
    expect(trust.level).toMatchObject({ level: 2, assessable: { kind: 'cid', value: CID } })
    expect(trust.delivery.level).toBe(2)
    expect(trust.name).toEqual({ line: 'Name verified', rows: [{ term: 'Name', value: 'Proven' }], loadedFrom: undefined })
  })

  const TREE = 'sha256:' + 'e'.repeat(64)
  const server = (protectedLink: boolean): NameEvidence => ({ ...proven, content: { source: 'live', server: 'bisq.org', protected: protectedLink }, loadedFrom: { row: 'https', builtIn: true, name: 'Web servers', text: 'Its server (bisq.org) · not checked', tone: 'warn', record: 'its content.https record', failed: [], faulty: [] } })

  it('a DDOC tree is content-addressed: Website Level 2 with the bundle hash, and a name that is proven reaches Delivery Level 2', () => {
    const tree: NameEvidence = { ...proven, content: { source: 'live', tree: TREE, pointersVerified: true } }
    const trust = buildSiteTrust('https://site.eth', null, false, undefined, undefined, 2_000, tree)
    expect(trust.level).toMatchObject({ level: 2, assessable: { kind: 'bundle-hash', value: TREE } })
    expect(trust.delivery.level).toBe(2)
    expect(providerIdFor(trust)).toBe(TREE)
  })

  it('a web server is not content-addressed: Website Level 1 and Delivery Level 1 even when the name is proven, with nothing for a provider to assess', () => {
    const trust = buildSiteTrust('https://site.eth', null, false, undefined, undefined, 2_000, server(true))
    expect(trust.level).toMatchObject({ level: 1, assessable: undefined })
    expect(trust.delivery.level).toBe(1)
    expect(providerIdFor(trust)).toBeUndefined()
    expect(trust.name?.loadedFrom?.tone).toBe('warn')
  })

  it('names the server only for a page that came from one, and marks it unprotected only over plain HTTP', () => {
    expect(web3Score(buildSiteTrust('https://site.eth', null, false, undefined, undefined, 2_000, server(true)))).toMatchObject({ level: 1, unprotected: false, server: 'bisq.org' })
    expect(web3Score(buildSiteTrust('https://site.eth', null, false, undefined, undefined, 2_000, server(false)))).toMatchObject({ level: 1, unprotected: true, server: 'bisq.org' })
    expect(web3Score(buildSiteTrust('https://site.eth', null, false, undefined, undefined, 2_000, proven))).toMatchObject({ unprotected: false, server: undefined })
  })

  it('shows no Unprotected mark under a developer override of the level', () => {
    expect(web3Score(buildSiteTrust('https://site.eth', null, false, undefined, undefined, 2_000, server(false), 3))).toMatchObject({ level: 3, unprotected: false })
  })

  it('reads a page as served unprotected only when a plain-HTTP server stands alone behind its files, whatever level is shown for it', () => {
    const trustOf = (evidence: NameEvidence | undefined, override?: 1 | 2 | 3 | 4) => buildSiteTrust('https://site.eth', null, false, undefined, undefined, 2_000, evidence, override)
    expect(servedUnprotected(trustOf(server(false)))).toBe(true)
    expect(servedUnprotected(trustOf(server(false), 3))).toBe(true)
    expect(servedUnprotected(trustOf(server(true)))).toBe(false)
    expect(servedUnprotected(trustOf(proven))).toBe(false)
    expect(servedUnprotected(trustOf({ ...proven, plainHttp: true, content: { source: 'live', tree: TREE, pointersVerified: true } }))).toBe(false)
    expect(servedUnprotected(trustOf(undefined))).toBe(false)
    expect(servedUnprotected(null)).toBe(false)
  })

  it('a .eth name through DNSLink meets DDOC but is not trustlessly named: Website Level 2, Delivery Level 1', () => {
    const viaDns: NameEvidence = { ...proven, content: { source: 'live', cid: CID, pointersVerified: false }, nameProven: false }
    const trust = buildSiteTrust('https://site.eth', null, false, undefined, undefined, 2_000, viaDns)
    expect(trust.level.level).toBe(2)
    expect(trust.delivery.level).toBe(1)
  })

  it('a .eth name the verifier could not answer for claims nothing beyond Level 1 on either axis', () => {
    const unknown: NameEvidence = { loadedFrom: undefined, content: undefined, nameProven: false, line: 'Name not verified.', rows: [] }
    const trust = buildSiteTrust('https://site.eth', null, false, undefined, undefined, 2_000, unknown)
    expect(trust.level.level).toBe(1)
    expect(trust.delivery.level).toBe(1)
  })
})

describe('web3Score -- the toolbar shield IPC\'s reply, the smallest slice of SiteTrust it needs', () => {
  it('is null for no trust', () => {
    expect(web3Score(null)).toBeNull()
  })

  it('carries the displayed level and delivery, and whether each is overridden', () => {
    const trust = buildSiteTrust(ORIGIN, null, false, undefined, undefined, 2_000, undefined, 4, 3)
    expect(web3Score(trust)).toEqual({ level: 4, overridden: true, judgedBy: undefined, disagreeing: [], warnings: [], pending: false, asking: false, delivery: 3, deliveryOverridden: true, localDev: false, unscored: false, noProvider: true, unreachable: false, markPending: false, unprotected: false, server: undefined })
  })

  it('overridden is false on each axis when nothing was overridden', () => {
    const trust = buildSiteTrust(ORIGIN, null, false, undefined, undefined, 2_000)
    expect(web3Score(trust)).toEqual({ level: 1, overridden: false, judgedBy: undefined, disagreeing: [], warnings: [], pending: false, asking: false, delivery: 1, deliveryOverridden: false, localDev: false, unscored: false, noProvider: true, unreachable: false, markPending: false, unprotected: false, server: undefined })
  })

  it('localDev names a level that rests on a developer-mode local DDOC', () => {
    const trust = buildSiteTrust('http://127.0.0.1:8875', null, false, undefined, undefined, 2_000, undefined, undefined, undefined, LOCAL_HASH)
    expect(web3Score(trust)).toEqual({ level: 2, overridden: false, judgedBy: undefined, disagreeing: [], warnings: [], pending: false, asking: false, delivery: 1, deliveryOverridden: false, localDev: true, unscored: true, noProvider: true, unreachable: false, markPending: false, unprotected: false, server: undefined })
  })
})

describe('buildSiteTrust -- displayed level and delivery, observed unless overridden', () => {
  it('displayedLevel and displayedDelivery equal the observed values with no override', () => {
    const trust = buildSiteTrust(ORIGIN, null, false, undefined, undefined, 2_000)
    expect(trust.levelOverride).toBeUndefined()
    expect(trust.displayedLevel).toBe(1)
    expect(trust.displayedDelivery).toBe(1)
  })

  it('an override replaces the displayed value on each axis independently', () => {
    const trust = buildSiteTrust(ORIGIN, null, false, undefined, undefined, 2_000, undefined, 4, 3)
    expect(trust.levelOverride).toBe(4)
    expect(trust.displayedLevel).toBe(4)
    expect(trust.displayedDelivery).toBe(3)
    // The observed values are untouched -- an override is never folded into them.
    expect(trust.level.level).toBe(1)
    expect(trust.delivery.level).toBe(1)
  })
})

describe('a Web3 Score provider\'s verdict', () => {
  const tree = { bundleHash: 'sha256:' + 'c'.repeat(64), assets: [{ path: '/.well-known/orivon.json', leaf: 'sha256:' + 'd'.repeat(64) }] }
  const installed = (): ReturnType<typeof buildSiteTrust> => buildSiteTrust(ORIGIN, pin(tree), true, undefined, { bundleHash: tree.bundleHash, leaves: tree.assets }, 2_000)
  const judged = (level: number): ProviderVerdict => ({
    status: 'judged',
    provider: { name: 'Test provider', address: 'http://127.0.0.1:7860/score' },
    evaluation: { id: tree.bundleHash, name: 'App', version: undefined, evaluated: '2026-10-03', trustlessity: { level, privacy: false }, summary: undefined, operations: [], connections: [], evidence: [], names: [] }
  })

  it('asks about the bundle hash of an installed site whose DDOC holds, and about nothing at Level 1', () => {
    expect(providerIdFor(installed())).toBe(tree.bundleHash)
    expect(providerIdFor(buildSiteTrust(ORIGIN, pin(tree), true, undefined, undefined, 2_000))).toBeUndefined()
    expect(providerIdFor(buildSiteTrust(ORIGIN, null, false, undefined, undefined, 2_000))).toBeUndefined()
  })

  it('asks about a CID as CIDv1, even when the root arrived as a CIDv0 through IPNS or a DNSLink', () => {
    const name: NameEvidence = { line: 'n', rows: [], loadedFrom: undefined, content: { source: 'live', cid: 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG', pointersVerified: false }, nameProven: false }
    expect(providerIdFor(buildSiteTrust('https://site.eth', null, false, undefined, undefined, 2_000, name))).toBe('cid:bafybeie5nqv6kd3qnfjupgvz34woh3oksc3iau6abmyajn7qvtf6d2ho34')
  })

  it('asks about the declared hash of a local origin in developer mode', () => {
    expect(providerIdFor(buildSiteTrust('http://127.0.0.1:8875', null, false, undefined, undefined, 2_000, undefined, undefined, undefined, LOCAL_HASH))).toBe(LOCAL_HASH)
  })

  it('shows the judged level over DDOC, names the provider, and leaves the observed level alone', () => {
    const trust = withProviderVerdict(installed(), judged(3), HOME)
    expect(trust.displayedLevel).toBe(3)
    expect(trust.level.level).toBe(2)
    expect(web3Score(trust)).toMatchObject({ level: 3, overridden: false, judgedBy: 'Test provider' })
  })

  it('keeps the observed Level 2 when the provider judges 1 or 2: those levels are observed, and the judgement only says 3 and 4 are not met', () => {
    for (const level of [1, 2]) {
      const trust = withProviderVerdict(installed(), judged(level), HOME)
      expect(trust.displayedLevel).toBe(2)
      expect(trust.judgedShown).toBe(false)
      expect(web3Score(trust)?.judgedBy).toBeUndefined()
    }
    expect(withProviderVerdict(installed(), judged(3), HOME).judgedShown).toBe(true)
  })

  it('tells the shield to ask again while the provider is still being asked', () => {
    expect(web3Score(withProviderVerdict(installed(), { status: 'pending', address: 'x' }, HOME))?.pending).toBe(true)
    expect(web3Score(withProviderVerdict(installed(), judged(3), HOME))?.pending).toBe(false)
  })

  it('tells the shield to ask again while the first provider is still being asked, though a later one has judged', () => {
    const mix = { ...NO_MIX, shown: { level: 3, by: 'Later provider' }, pendingFirst: true }
    expect(web3Score(withProviderVerdict(installed(), judged(3), HOME, mix))?.pending).toBe(true)
    expect(web3Score(withProviderVerdict(installed(), judged(3), HOME, { ...mix, pendingFirst: false }))?.pending).toBe(false)
  })

  it('carries the mix it was judged from, and an empty one when no provider was asked', () => {
    const mix = { ...NO_MIX, shown: { level: 3, by: 'Test provider' }, agreeing: ['Another'], unlock: false }
    expect(withProviderVerdict(installed(), judged(3), HOME, mix).mix).toBe(mix)
    expect(withProviderVerdict(installed(), judged(3), HOME).mix).toBe(NO_MIX)
    expect(installed().mix).toBe(NO_MIX)
  })

  it('carries the providers that judged another level beside the level shown, and nobody when the level shown is not the first provider\'s', () => {
    const mix = { ...NO_MIX, shown: { level: 3, by: 'Test provider' }, disagreeing: [{ by: 'Kann', level: 2 }] }
    expect(web3Score(withProviderVerdict(installed(), judged(3), HOME, mix))?.disagreeing).toEqual([{ by: 'Kann', level: 2 }])
    expect(web3Score(withProviderVerdict(installed(), judged(2), HOME, { ...mix, shown: { level: 2, by: 'Test provider' } }))?.disagreeing).toEqual([{ by: 'Kann', level: 2 }])
    expect(web3Score(withProviderVerdict(installed(), judged(2), HOME, mix))?.disagreeing).toEqual([])
    expect(web3Score(withProviderVerdict(installed(), judged(3), HOME))?.disagreeing).toEqual([])
    expect(web3Score(installed())?.disagreeing).toEqual([])
  })

  it('carries every provider\'s warning, whatever level is shown and whether or not a developer override stands', () => {
    const mix = { ...NO_MIX, shown: { level: 3, by: 'Test provider' }, warnings: [{ by: 'Attila', kind: 'phishing' as const }, { by: 'Kann', kind: 'drainer' as const }] }
    expect(web3Score(withProviderVerdict(installed(), judged(3), HOME, mix))?.warnings).toEqual(mix.warnings)
    expect(web3Score(withProviderVerdict(installed(), judged(2), HOME, mix))?.warnings).toEqual(mix.warnings)
    expect(web3Score(withProviderVerdict({ ...installed(), levelOverride: 4 }, judged(3), HOME, mix))?.warnings).toEqual(mix.warnings)
    expect(web3Score(installed())?.warnings).toEqual([])
  })

  it('carries what every provider said, in the person\'s order, for the page that lists them', () => {
    const providers = [{ name: 'Test provider', first: true, says: { level: 3 } }, { name: 'Kann', first: false, says: 'no-answer' as const }]
    expect(withProviderVerdict(installed(), judged(3), HOME, { ...NO_MIX, providers }).mix.providers).toEqual(providers)
  })

  it('marks a Level 2 page as unscored until a provider has judged it, however the provider failed to', () => {
    const noScore: ProviderVerdict = { status: 'no-score', provider: { name: 'Test provider', address: 'x' } }
    for (const verdict of [{ status: 'off' }, { status: 'not-assessable', address: 'x' }, { status: 'pending', address: 'x' }, { status: 'unreachable', address: 'x', reason: 'down' }, noScore] as const) {
      expect(web3Score(withProviderVerdict(installed(), verdict, HOME))).toMatchObject({ level: 2, unscored: true })
    }
  })

  it('says no provider is chosen only when the verdict is off, not while one is asked or fails', () => {
    expect(web3Score(withProviderVerdict(installed(), { status: 'off' }, HOME))).toMatchObject({ unscored: true, noProvider: true, unreachable: false, unprotected: false, server: undefined })
    for (const verdict of [{ status: 'pending', address: 'x' }, { status: 'unreachable', address: 'x', reason: 'down' }, { status: 'not-assessable', address: 'x' }] as const) {
      expect(web3Score(withProviderVerdict(installed(), verdict, HOME))?.noProvider).toBe(false)
    }
  })

  it('says the provider could not be reached for an unreachable verdict alone, so the shield can say so and ask again', () => {
    expect(web3Score(withProviderVerdict(installed(), { status: 'unreachable', address: 'x', reason: 'down' }, HOME))).toMatchObject({ unscored: true, unreachable: true, pending: false })
    for (const verdict of [{ status: 'off' }, { status: 'pending', address: 'x' }, { status: 'not-assessable', address: 'x' }, { status: 'no-score', provider: { name: 'P', address: 'x' } }] as const) {
      expect(web3Score(withProviderVerdict(installed(), verdict, HOME))?.unreachable).toBe(false)
    }
  })

  it('does not mark a page unscored once a provider judged it, nor at Level 1, nor under an override', () => {
    expect(web3Score(withProviderVerdict(installed(), judged(2), HOME))?.unscored).toBe(false)
    expect(web3Score(withProviderVerdict(installed(), judged(3), HOME))?.unscored).toBe(false)
    expect(web3Score(withProviderVerdict(installed(), judged(4), { rule: 'home', home: { binding: 'other-home', domain: 'else.example' } }))?.unscored).toBe(false)
    expect(web3Score(withProviderVerdict(buildSiteTrust(ORIGIN, null, false, undefined, undefined, 2_000), { status: 'pending', address: 'x' }, HOME))?.unscored).toBe(false)
    expect(web3Score(withProviderVerdict(buildSiteTrust(ORIGIN, pin(tree), true, undefined, { bundleHash: tree.bundleHash, leaves: tree.assets }, 2_000, undefined, 2), { status: 'off' }, HOME))?.unscored).toBe(false)
  })

  it('marks a developer-mode local DDOC unscored too: nothing has judged it either', () => {
    const local = buildSiteTrust('http://127.0.0.1:8875', null, false, undefined, undefined, 2_000, undefined, undefined, undefined, LOCAL_HASH)
    expect(web3Score(withProviderVerdict(local, { status: 'no-score', provider: { name: 'P', address: 'x' } }, HOME))).toMatchObject({ localDev: true, unscored: true, noProvider: false, unreachable: false })
  })

  it('never lifts a page whose DDOC does not hold, whatever the verdict says', () => {
    const trust = withProviderVerdict(buildSiteTrust(ORIGIN, pin(tree), true, undefined, undefined, 2_000), judged(4), HOME)
    expect(trust.displayedLevel).toBe(1)
    expect(web3Score(trust)?.judgedBy).toBeUndefined()
  })

  it('gives way to a developer override, which is named instead', () => {
    const trust = withProviderVerdict(buildSiteTrust(ORIGIN, pin(tree), true, undefined, { bundleHash: tree.bundleHash, leaves: tree.assets }, 2_000, undefined, 1), judged(4), HOME)
    expect(trust.displayedLevel).toBe(1)
    expect(web3Score(trust)).toMatchObject({ overridden: true, judgedBy: undefined })
  })

  it('keeps the observed level for every verdict that is not a judgement', () => {
    for (const verdict of [{ status: 'off' }, { status: 'pending', address: 'x' }, { status: 'unreachable', address: 'x', reason: 'down' }, { status: 'no-score', provider: { name: 'P', address: 'x' } }] as const) {
      expect(withProviderVerdict(installed(), verdict, HOME).displayedLevel).toBe(2)
    }
  })
})
