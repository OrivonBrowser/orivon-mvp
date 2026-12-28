import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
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
import { web3Score } from '../../browsing/site-trust.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

const SITE = 'https://pick.eth'
/** The IPFS package's node and gateways rows and the Swarm package's row, by the ids the registry gives them, in the person's order after the row that is built in. */
const NODE = 'https://ipfs.orivon.eth#ipfs@ipfs.node'
const GATEWAYS = 'https://ipfs.orivon.eth#ipfs@ipfs.gateways'
const SWARM_ROW = 'https://swarm.orivon.eth#swarm@bzz'
/** What the registry says of the three rows, by which the page knows the record each loads. */
const PACKAGE_ROWS = { [NODE]: { type: 'ipfs' as const, name: "Orivon's IPFS node" }, [SWARM_ROW]: { type: 'bzz' as const, name: "Orivon's Swarm node" }, [GATEWAYS]: { type: 'ipfs' as const, name: 'Public gateways' } }
const ORDER = [...DEFAULT_LOAD_ORDER.slice(0, 1), { id: NODE, mode: 'on' as const }, { id: SWARM_ROW, mode: 'on' as const }, { id: GATEWAYS, mode: 'ask' as const }, ...DEFAULT_LOAD_ORDER.slice(1)]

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
    loadChoices: { get: (origin) => store.get(origin), setFrom: (origin, row) => store.setFrom(origin, row), setCrossCheck: (origin, on) => store.setCrossCheck(origin, on), order: () => ORDER, installedRows: () => PACKAGE_ROWS }
  }
}

const TWO_RECORDS: NameEvidence = {
  content: { source: 'live', cid: 'bafy', pointersVerified: true },
  loadedFrom: undefined,
  candidates: [{ row: NODE, record: 'ipfs' }, { row: SWARM_ROW, record: 'bzz' }],
  nameProven: true,
  line: 'n',
  rows: []
}

describe('the site-info controller and a choice the store refused', () => {
  const blockedStore = (): LoadChoicesStore => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-site-info-'))
    const file = join(dir, 'load-choices.json')
    writeFileSync(file, '{"version":7}')
    return new LoadChoicesStore(file, undefined, () => {})
  }

  it('tells the person why a switch went back, and tells nothing when the choice is merely not one the store takes', () => {
    const store = blockedStore()
    const notices: Array<{ title: string, message: string }> = []
    const told = { ...ctx, showNotice: (notice: { title: string, message: string }) => { notices.push(notice) } } as unknown as SubsystemContext
    const controller = createSiteInfoController(told, { ...sources(store, TWO_RECORDS), loadChoices: { ...sources(store, TWO_RECORDS).loadChoices!, refusalOf: (origin) => store.refusalOf(origin) } })
    expect(controller.setCrossCheck(SITE, true)).toBe(false)
    expect(controller.setLoadFrom(SITE, SWARM_ROW)).toBe(false)
    expect(notices.map((each) => each.title)).toEqual(['Choice not kept', 'Choice not kept'])
    expect(notices[0]?.message).toContain('cannot be changed safely')
    expect(controller.setLoadFrom('https://example.com', 'https')).toBe(false)
    expect(notices).toHaveLength(2)
    const open = createSiteInfoController(told, sources(new LoadChoicesStore(null), TWO_RECORDS))
    expect(open.setLoadFrom(SITE, 'my-own-server')).toBe(false)
    expect(notices).toHaveLength(2)
  })
})

describe('the site-info controller and where a site loads from', () => {
  it("stores the choice and the cross-check for a site the verifier serves, and the page's trust then carries them with the candidates", async () => {
    const store = new LoadChoicesStore(null)
    const controller = createSiteInfoController(ctx, sources(store, TWO_RECORDS))
    expect(controller.setLoadFrom(SITE, SWARM_ROW)).toBe(true)
    expect(controller.setCrossCheck(SITE, true)).toBe(true)
    expect(store.get(SITE)).toEqual({ from: SWARM_ROW, crossCheck: true })
    const trust = await controller.siteTrustFor(`${SITE}/`)
    expect(trust?.loading).toEqual({
      choice: SWARM_ROW,
      crossCheck: true,
      installed: PACKAGE_ROWS,
      candidates: [{ row: NODE, record: 'ipfs', checks: 'verified', off: false }, { row: SWARM_ROW, record: 'bzz', checks: 'verified', off: false }, { row: GATEWAYS, record: 'ipfs', checks: 'verified', off: false }]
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
    const counted = (evidence: NameEvidence | undefined): SiteTrustSources => ({ ...sources(new LoadChoicesStore(null), evidence), documentServedUnprotected: () => false, providerVerdictFor: async (id) => { asked.push(id); return mixedVerdict([{ status: 'off' }], true) } })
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
    const base = { ...sources(new LoadChoicesStore(null), undefined), documentServedUnprotected: () => false }
    const unanswered = createSiteInfoController(ctx, { ...base, nameEvidenceFor: async (_o, _p, _c, id) => { seen.push(id); return undefined } })
    expect(await unanswered.servedUnprotectedFor(`${SITE}/`, 7)).toBe(true)
    expect(seen).toEqual([7])
  })

  describe('the document the asking tab shows, and the mount the site holds by the time it asks', () => {
    const served = (unprotected: SiteTrustSources['documentServedUnprotected'], evidence: NameEvidence | undefined): SiteTrustSources => ({ ...sources(new LoadChoicesStore(null), evidence), ...(unprotected === undefined ? {} : { documentServedUnprotected: unprotected }) })
    const node: NameEvidence = TWO_RECORDS
    const plainServer: NameEvidence = { ...TWO_RECORDS, content: { source: 'live', server: 'bisq.org', protected: false }, plainHttp: true, candidates: [] }
    const unreadAsked = async (sourcesOf: SiteTrustSources, id: number | null = 7): Promise<boolean> => await createSiteInfoController(ctx, sourcesOf).servedUnprotectedFor(`${SITE}/`, id ?? undefined)

    it('counts a document an unprotected mount served as unprotected though the site\'s mount is now a CID', async () => {
      expect(await unreadAsked(served(() => true, node))).toBe(true)
      expect(await unreadAsked(served(() => true, undefined)), 'and when the mount says nothing of its files').toBe(true)
    })

    it('goes by the mount the site holds when nothing says the document was served unprotected, as it does for a tab with no record at all', async () => {
      expect(await unreadAsked(served(() => false, node))).toBe(false)
      expect(await unreadAsked(served(() => false, plainServer))).toBe(true)
      expect(await unreadAsked(served(undefined, node)), 'no record kept at all').toBe(false)
      expect(await unreadAsked(served(() => true, node), null), 'a read for no tab').toBe(false)
      expect(await unreadAsked(served(() => true, plainServer), null), 'a read for no tab, of a mount that says a plain server served it').toBe(true)
    })

    it('does not let a record decide a page the mount says is an app served from its pin', async () => {
      const pinned = { ...served(() => false, node), isOriginServedFromCacheSync: () => true }
      expect(await unreadAsked(pinned)).toBe(false)
    })

    it('asks the record about the tab that asked and the origin it asked about, and about no page the verifier does not serve', async () => {
      const asked: Array<[number, string]> = []
      const watching = served((id, origin) => { asked.push([id, origin]); return false }, node)
      expect(await unreadAsked(watching, 41)).toBe(false)
      expect(await createSiteInfoController(ctx, watching).servedUnprotectedFor('https://example.com/', 41)).toBe(false)
      expect(asked).toEqual([[41, SITE]])
    })

    it('shows the Unprotected mark for the tab whose document an unprotected mount served, though the site\'s mount is a CID now', async () => {
      const controller = createSiteInfoController(ctx, served((id) => id === 7, node))
      const mark = web3Score(await controller.siteTrustFor(`${SITE}/`, 7))
      expect(mark).toMatchObject({ level: 1, unprotected: true })
      expect(mark?.server, 'the mount no longer names the server').toEqual(expect.any(String))
      expect(web3Score(await controller.siteTrustFor(`${SITE}/`, 8)), 'a tab whose document was checked').toMatchObject({ unprotected: false })
      expect(web3Score(await controller.siteTrustFor(`${SITE}/`)), 'a read for no tab').toMatchObject({ unprotected: false })
    })

    it('names the server the mount names, and keeps where the site loads from as the mount has it', async () => {
      const controller = createSiteInfoController(ctx, served(() => true, { ...plainServer, candidates: [{ row: NODE, record: 'ipfs' }] }))
      const trust = await controller.siteTrustFor(`${SITE}/`, 7)
      expect(trust).toMatchObject({ server: { host: 'bisq.org', protected: false }, connection: 'insecure' })
      expect(trust?.loading?.candidates).toHaveLength(2)
      expect(trust?.name?.rows, 'a mount that already names the plain server needs nothing said twice').toEqual(plainServer.rows)
      const rewritten = await createSiteInfoController(ctx, served(() => true, node)).siteTrustFor(`${SITE}/`, 7)
      expect(rewritten).toMatchObject({ server: { protected: false }, connection: 'insecure' })
      expect(rewritten?.name?.rows.map((row) => row.term), 'what the page loaded under is said before the mount\'s own rows').toEqual(['This page was served', ...TWO_RECORDS.rows.map((row) => row.term)])
      expect(rewritten?.loading?.candidates.length, 'where the site loads from is the mount\'s').toBe(3)
    })

    it('shows a name with no evidence the same mark, and no loading', async () => {
      const trust = await createSiteInfoController(ctx, served(() => true, undefined)).siteTrustFor(`${SITE}/`, 7)
      expect(web3Score(trust)).toMatchObject({ level: 1, unprotected: true })
      expect(trust?.loading).toBeUndefined()
    })

    it('leaves the mark off a page the verifier does not serve', async () => {
      const trust = await createSiteInfoController(ctx, served(() => true, node)).siteTrustFor('https://example.com/', 7)
      expect(web3Score(trust)?.unprotected).toBe(false)
    })
  })

  describe('a document a server over HTTPS sent that nothing checked, for a site whose mount says its files were', () => {
    const fromServer = (ids: readonly number[], evidence: NameEvidence | undefined, unprotected: SiteTrustSources['documentServedUnprotected'] = () => false): SiteTrustSources =>
      ({ ...sources(new LoadChoicesStore(null), evidence), documentServedUnprotected: unprotected, documentServedUnchecked: (id) => ids.includes(id) })
    const trustOf = async (sourcesOf: SiteTrustSources, id: number | null = 7, url = `${SITE}/`) => await createSiteInfoController(ctx, sourcesOf).siteTrustFor(url, id ?? undefined)

    it('stays at the level of that server for the tab whose document it sent, and the site\'s other tabs keep the level of the checked files', async () => {
      const server = await trustOf(fromServer([7], TWO_RECORDS), 7)
      expect(web3Score(server)).toMatchObject({ level: 1, unprotected: false, server: expect.any(String) })
      expect(server?.server, 'a server over HTTPS is the Web2 mark, never the Unprotected one').toMatchObject({ protected: true })
      expect(server?.name?.rows[0]).toMatchObject({ term: 'This page was served' })
      expect(server?.loading?.candidates.length, 'where the site loads from is the mount\'s').toBe(3)

      const other = await trustOf(fromServer([7], TWO_RECORDS), 8)
      expect(web3Score(other)?.level, 'a tab whose document was checked').toBeGreaterThan(1)
      expect(other?.server).toBeUndefined()
      expect(other?.name?.rows).toEqual(TWO_RECORDS.rows)
    })

    it('reads nothing into a read for no tab, a page the verifier does not serve, or a record kept by nobody', async () => {
      expect((await trustOf(fromServer([7], TWO_RECORDS), null))?.server).toBeUndefined()
      expect((await trustOf(fromServer([7], TWO_RECORDS), 7, 'https://example.com/'))?.server).toBeUndefined()
      const none = { ...sources(new LoadChoicesStore(null), TWO_RECORDS) }
      expect((await trustOf(none, 7))?.server).toBeUndefined()
    })

    it('leaves a mount that does not say its files were checked as the mount has it', async () => {
      const unproven: NameEvidence = { ...TWO_RECORDS, content: { source: 'pinned', cid: 'bafy', pointersVerified: true, unprovenBy: 'a node' } }
      const named: NameEvidence = { ...TWO_RECORDS, content: { source: 'live', server: 'bisq.org', protected: true }, candidates: [] }
      const warned: NameEvidence = { ...TWO_RECORDS, loadedFrom: { source: GATEWAYS, tone: 'warn', words: 'w' } as never }
      for (const evidence of [unproven, named, warned]) {
        const trust = await trustOf(fromServer([7], evidence), 7)
        expect(trust?.name?.rows.map((row) => row.term), JSON.stringify(evidence.content)).not.toContain('This page was served')
      }
      expect((await trustOf(fromServer([7], named), 7))?.server?.host, 'the server the mount names stays named').toBe('bisq.org')
    })

    it('says the Unprotected mark when the same tab\'s document was a plain HTTP one, which is the weaker word', async () => {
      const trust = await trustOf(fromServer([7], TWO_RECORDS, () => true), 7)
      expect(web3Score(trust)).toMatchObject({ level: 1, unprotected: true })
    })

    it('shows a name with no evidence as it always did', async () => {
      expect((await trustOf(fromServer([7], undefined), 7))?.loading).toBeUndefined()
    })
  })

  it('shows no loading for a page that has no name evidence', async () => {
    const trust = await createSiteInfoController(ctx, sources(new LoadChoicesStore(null), undefined)).siteTrustFor('https://example.com/')
    expect(trust).not.toBeNull()
    expect(trust?.loading).toBeUndefined()
  })
})
