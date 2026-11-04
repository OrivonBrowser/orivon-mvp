import { describe, expect, it } from 'vitest'
import { createBroker } from '../../../broker/index.js'
import { baseDeps } from '../../../broker/tests/index.test-helpers.js'
import type { Loader } from '../../../loader/index.js'
import { DEFAULT_LOAD_ORDER } from '../../../protocols/resolution/load-order.js'
import type { SubsystemContext } from '../../registry.js'
import { LoadChoicesStore } from '../../verifier/load-choices.js'
import type { NameEvidence } from '../../verifier/name-evidence.js'
import { createSiteInfoController } from '../site-info-controller.js'
import type { SiteTrustSources } from '../site-info-controller.js'
import { mixedVerdict } from '../../../trust/score-mix.js'

const SITE = 'https://pick.eth'

const loader = { pinFor: async () => null, ddocFor: async () => undefined } as unknown as Loader
const ctx = { broker: createBroker(baseDeps()), loader } as unknown as SubsystemContext

function sources (store: LoadChoicesStore, evidence: NameEvidence | undefined): SiteTrustSources {
  return {
    isOriginServedFromCacheSync: () => false,
    pinCoverageFor: () => undefined,
    nameEvidenceFor: async () => evidence,
    levelOverrideFor: () => undefined,
    deliveryOverrideFor: () => undefined,
    localDdocHashFor: async () => undefined,
    providerVerdictFor: async () => mixedVerdict([{ status: 'off' }], true),
    loadChoices: { get: (origin) => store.get(origin), setFrom: (origin, row) => store.setFrom(origin, row), setCrossCheck: (origin, on) => store.setCrossCheck(origin, on), order: () => DEFAULT_LOAD_ORDER }
  }
}

const TWO_RECORDS: NameEvidence = {
  content: { source: 'live', cid: 'bafy', pointersVerified: true },
  loadedFrom: undefined,
  candidates: [{ row: 'ipfs-node', record: 'ipfs' }, { row: 'swarm-node', record: 'bzz' }],
  nameProven: true,
  line: 'n',
  rows: []
}

describe('the site-info controller and where a site loads from', () => {
  it("stores the choice and the cross-check for a site the verifier serves, and the page's trust then carries them with the candidates", async () => {
    const store = new LoadChoicesStore(null)
    const controller = createSiteInfoController(ctx, sources(store, TWO_RECORDS))
    expect(controller.setLoadFrom(SITE, 'swarm-node')).toBe(true)
    expect(controller.setCrossCheck(SITE, true)).toBe(true)
    expect(store.get(SITE)).toEqual({ from: 'swarm-node', crossCheck: true })
    const trust = await controller.siteTrustFor(`${SITE}/`)
    expect(trust?.loading).toEqual({
      choice: 'swarm-node',
      crossCheck: true,
      candidates: [{ row: 'ipfs-node', record: 'ipfs', checks: 'verified', off: false }, { row: 'swarm-node', record: 'bzz', checks: 'verified', off: false }, { row: 'ipfs-gateways', record: 'ipfs', checks: 'verified', off: false }]
    })
    expect(controller.setLoadFrom(SITE, null)).toBe(true)
    expect((await controller.siteTrustFor(SITE))?.loading?.choice).toBeNull()
  })

  it('waits for the site\'s service workers to go, then reloads every tab on it but the one in front', async () => {
    const store = new LoadChoicesStore(null)
    const reloads: string[] = []
    const tab = (name: string, destroyed = false): object => ({ isDestroyed: () => destroyed, reload: () => { reloads.push(name) } })
    const front = tab('front')
    const asked: string[] = []
    let dropped = (): void => {}
    const withTabs = { ...ctx, openTabs: { on: (origin: string) => { asked.push(origin); return [front, tab('second'), tab('gone', true), tab('third')] }, origins: () => [SITE] } } as unknown as SubsystemContext
    const waiting = { ...sources(store, TWO_RECORDS), loadChoices: { ...sources(store, TWO_RECORDS).loadChoices!, workersDropped: async () => { await new Promise<void>((resolve) => { dropped = resolve }) } } }
    const controller = createSiteInfoController(withTabs, waiting)
    const done = controller.afterLoadChoice(SITE, front)
    await Promise.resolve()
    expect(reloads, 'no tab reloads while a worker may still answer it').toEqual([])
    dropped()
    await done
    expect(asked).toEqual([SITE])
    expect(reloads).toEqual(['second', 'third'])
  })

  it('has no other tab to reload when none is open, and no workers to wait for when nothing drops them', async () => {
    const store = new LoadChoicesStore(null)
    await expect(createSiteInfoController(ctx, sources(store, TWO_RECORDS)).afterLoadChoice(SITE, undefined)).resolves.toBeUndefined()
  })

  it('refuses a row that is not one of the table, and a site no protocol serves', () => {
    const store = new LoadChoicesStore(null)
    const controller = createSiteInfoController(ctx, sources(store, TWO_RECORDS))
    expect(controller.setLoadFrom(SITE, 'my-own-server')).toBe(false)
    expect(controller.setLoadFrom('https://example.com', 'https')).toBe(false)
    expect(controller.setCrossCheck('https://example.com', true)).toBe(false)
    expect(controller.setCrossCheck('http://pick.eth', true), 'a plain-HTTP origin is not the verifier\'s').toBe(false)
    expect(store.get('https://example.com')).toEqual({ crossCheck: false })
  })

  it('can store nothing when no choices are given, and shows no loading', async () => {
    const { loadChoices: _none, ...without } = sources(new LoadChoicesStore(null), TWO_RECORDS)
    const controller = createSiteInfoController(ctx, without)
    expect(controller.setLoadFrom(SITE, 'https')).toBe(false)
    expect(controller.setCrossCheck(SITE, true)).toBe(false)
    expect((await controller.siteTrustFor(SITE))?.loading).toBeUndefined()
  })

  it('says whether a plain-HTTP server alone stood behind the page, without asking a Web3 Score provider', async () => {
    const server = (protectedLink: boolean): NameEvidence => ({ ...TWO_RECORDS, content: { source: 'live', server: 'bisq.org', protected: protectedLink }, candidates: [] })
    const asked: Array<string | undefined> = []
    const counted = (evidence: NameEvidence | undefined): SiteTrustSources => ({ ...sources(new LoadChoicesStore(null), evidence), documentLoadedUnder: () => ({ origin: SITE, under: 'checked' }), providerVerdictFor: async (id) => { asked.push(id); return mixedVerdict([{ status: 'off' }], true) } })
    expect(await createSiteInfoController(ctx, counted(server(false))).servedUnprotectedFor(`${SITE}/`, 7)).toBe(true)
    expect(await createSiteInfoController(ctx, counted(server(true))).servedUnprotectedFor(`${SITE}/`, 7)).toBe(false)
    expect(await createSiteInfoController(ctx, counted(TWO_RECORDS)).servedUnprotectedFor(`${SITE}/`, 7)).toBe(false)
    expect(await createSiteInfoController(ctx, counted(undefined)).servedUnprotectedFor('https://example.com/')).toBe(false)
    expect(await createSiteInfoController(ctx, counted(server(false))).servedUnprotectedFor('not an address')).toBe(false)
    expect(await createSiteInfoController({ ...ctx, loader: undefined } as unknown as SubsystemContext, counted(server(false))).servedUnprotectedFor(`${SITE}/`, 7), 'a trust that cannot be read').toBe(true)
    expect(await createSiteInfoController({ ...ctx, loader: undefined } as unknown as SubsystemContext, counted(undefined)).servedUnprotectedFor('https://example.com/'), 'not the verifier\'s').toBe(false)
    expect(asked).toEqual([])
  })

  it('counts a name the verifier serves with nothing known of its files as unprotected, and asks the evidence on behalf of the tab that asked', async () => {
    const seen: Array<number | undefined> = []
    const base = { ...sources(new LoadChoicesStore(null), undefined), documentLoadedUnder: () => ({ origin: SITE, under: 'checked' as const }) }
    const unanswered = createSiteInfoController(ctx, { ...base, nameEvidenceFor: async (_o, _p, _c, id) => { seen.push(id); return undefined } })
    expect(await unanswered.servedUnprotectedFor(`${SITE}/`, 7)).toBe(true)
    expect(seen).toEqual([7])
  })

  describe('the document the asking tab shows, and the mount the site holds by the time it asks', () => {
    const loadedUnder = (record: ReturnType<NonNullable<SiteTrustSources['documentLoadedUnder']>>, evidence: NameEvidence | undefined): SiteTrustSources => ({ ...sources(new LoadChoicesStore(null), evidence), documentLoadedUnder: () => record })
    const node: NameEvidence = TWO_RECORDS
    const plainServer: NameEvidence = { ...TWO_RECORDS, content: { source: 'live', server: 'bisq.org', protected: false }, candidates: [] }
    const unreadAsked = async (sourcesOf: SiteTrustSources, id: number | null = 7): Promise<boolean> => await createSiteInfoController(ctx, sourcesOf).servedUnprotectedFor(`${SITE}/`, id ?? undefined)

    it('counts a document an unprotected mount served as unprotected though the site\'s mount is now a CID', async () => {
      expect(await unreadAsked(loadedUnder({ origin: SITE, under: 'unchecked-http' }, node))).toBe(true)
    })

    it('lets a document a checked mount served through while the mount still says so, and refuses one the mount now says a plain server served', async () => {
      expect(await unreadAsked(loadedUnder({ origin: SITE, under: 'checked' }, node))).toBe(false)
      expect(await unreadAsked(loadedUnder({ origin: SITE, under: 'unchecked-https' }, node))).toBe(false)
      expect(await unreadAsked(loadedUnder({ origin: SITE, under: 'checked' }, plainServer))).toBe(true)
    })

    it('counts a page the verifier serves with no record of its document as unprotected, whatever the mount says', async () => {
      expect(await unreadAsked(loadedUnder(undefined, node))).toBe(true)
      expect(await unreadAsked(loadedUnder({ origin: 'https://other.eth', under: 'checked' }, node)), 'the document of another origin').toBe(true)
      expect(await unreadAsked(loadedUnder({ origin: SITE, under: 'checked' }, node), null), 'a read for no tab').toBe(true)
      const { documentLoadedUnder: _none, ...unrecorded } = loadedUnder({ origin: SITE, under: 'checked' }, node)
      expect(await unreadAsked(unrecorded), 'no record kept at all').toBe(true)
    })

    it('leaves an app served from its pin to the trust, which has no answer of the verifier to record for it', async () => {
      const pinned = (record: ReturnType<NonNullable<SiteTrustSources['documentLoadedUnder']>>): SiteTrustSources => ({ ...loadedUnder(record, node), isOriginServedFromCacheSync: () => true })
      expect(await unreadAsked(pinned(undefined))).toBe(false)
      expect(await unreadAsked({ ...pinned(undefined), isOriginPinnedSync: () => false }), 'served from the verifier before its pin landed').toBe(true)
      expect(await unreadAsked(pinned({ origin: SITE, under: 'unchecked-http' })), 'a document that did come over plain HTTP').toBe(true)
    })

    it('asks the record about the tab that asked, and about no page the verifier does not serve', async () => {
      const asked: number[] = []
      const watching: SiteTrustSources = { ...sources(new LoadChoicesStore(null), node), documentLoadedUnder: (id) => { asked.push(id); return { origin: SITE, under: 'checked' } } }
      expect(await unreadAsked(watching, 41)).toBe(false)
      expect(await createSiteInfoController(ctx, watching).servedUnprotectedFor('https://example.com/', 41)).toBe(false)
      expect(asked).toEqual([41])
    })
  })

  it('shows no loading for a page that has no name evidence', async () => {
    const trust = await createSiteInfoController(ctx, sources(new LoadChoicesStore(null), undefined)).siteTrustFor('https://example.com/')
    expect(trust).not.toBeNull()
    expect(trust?.loading).toBeUndefined()
  })
})
