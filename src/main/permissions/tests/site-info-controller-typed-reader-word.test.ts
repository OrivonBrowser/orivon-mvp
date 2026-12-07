import { describe, expect, it } from 'vitest'
import { createBroker } from '../../../broker/index.js'
import { baseDeps } from '../../../broker/tests/index.test-helpers.js'
import type { Loader, LoadResult } from '../../../loader/index.js'
import type { LoadRow } from '../../../protocols/resolution/load-order.js'
import { NO_PROGRESS } from '../../../protocols/resolution/progress.js'
import type { MountedSite } from '../../../protocols/resolution/providers.js'
import type { SchemeClaim } from '../../../protocols/scheme-claims.js'
import { clampServedFrom } from '../../../protocols/verifier-host/provenance-limits.js'
import type { SiteProvenance } from '../../../protocols/verifier-host/protocol.js'
import { throughRows } from '../../../protocols/verifier-host/scheme-walk.js'
import { schemeRecord } from '../../../protocols/verifier-host/serve/scheme-mount.js'
import { mixedVerdict } from '../../../trust/score-mix.js'
import type { SourceLevelFor } from '../../browsing/site-trust.js'
import type { SubsystemContext } from '../../registry.js'
import { protocolNameEvidence } from '../../verifier/protocol-evidence.js'
import { createSiteInfoController } from '../site-info-controller.js'
import type { SiteTrustSources } from '../site-info-controller.js'

// A typed address is shown as checked by the word of the row that read it, and no more trust than that reader is rated at: the answer is made by the walk of the typed address itself and
// reaches the page's trust as the host reports it, so the reader is named where the walk names it. A reader that reported no identity leaves the page not checked.
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const NOW = 1_790_000_000_000
const ORIGIN = 'http://127.0.0.1:8875'
const READER = 'https://reader.example#reader@ipfs'
const CLAIM_ROW = 'pclaim000001'
const CLAIM: SchemeClaim = { scheme: 'ipfs', followsNames: false, identity: 'ipfs', by: { row: CLAIM_ROW, name: 'Mynet reader' } }
const ROW_SOURCE = { row: READER, record: 'ipfs', scheme: 'ipfs', handle: 'prow000000001', claims: [CLAIM_ROW], name: 'Mynet reader', checksIdentity: true as const }

/** What the reader says it read: its identity, or nothing. */
const siteOf = (identity: string | undefined): MountedSite => ({ gatherer: 'prow000000001', root: identity === undefined ? undefined : { identity }, pointers: [], open: async () => { throw new Error('not used') }, ddoc: () => ({ status: 'unchecked', refusals: [] }) })

/** The page's evidence as the host reports it for a typed address read through the reader, which says `identity`. */
async function evidenceOfTypedLoad (identity: string | undefined) {
  const order: LoadRow[] = [{ id: READER, mode: 'on' }]
  const mounter = throughRows({ config: { protocolRows: [ROW_SOURCE] }, claimOf: () => CLAIM, answerer: { mount: async () => siteOf(identity) } }, { mount: async () => { throw new Error('unused') } }, undefined)
  const site = await (mounter.through as NonNullable<typeof mounter.through>)('ipfs', CID, undefined, undefined, undefined, undefined, { order, deadlineAt: Date.now() + 10_000, consent: () => false })
  const record = schemeRecord(site, { scheme: 'ipfs', name: CID, claim: CLAIM }, NOW - 1000, NO_PROGRESS)
  const provenance: SiteProvenance = {
    host: `${CID}.ipfs.orivon`, resolver: CLAIM_ROW, source: { id: CLAIM_ROW, name: 'Mynet reader' }, ...(record.site.root === undefined ? {} : { root: record.site.root }), pointers: [],
    ddoc: { status: 'unchecked', refusals: [] }, mountedAt: NOW - 1000, servedFrom: clampServedFrom(record.site.servedFrom as NonNullable<typeof record.site.servedFrom>)
  }
  return protocolNameEvidence(provenance, { scheme: 'ipfs', name: CID, integration: 'Mynet reader' }, NOW, false)
}

const loader = (): Loader => ({ load: async (): Promise<LoadResult> => ({ outcome: 'rejected', reason: 'unused' }), pinFor: async () => null, ddocFor: async () => undefined } as unknown as Loader)
const ctx = (): SubsystemContext => ({ broker: createBroker(baseDeps()), loader: loader() } as unknown as SubsystemContext)
const rated = (levels: Readonly<Record<string, 1 | 2 | 3 | 4>>): SourceLevelFor => async (row) => {
  const level = levels[row]
  return level === undefined ? 'not rated' : { level, by: 'Attila' }
}

async function trustOf (levelFor: SourceLevelFor, identity: string | undefined = `cid:${CID}`) {
  const name = await evidenceOfTypedLoad(identity)
  const sources: SiteTrustSources = {
    isOriginServedFromCacheSync: () => false,
    pinCoverageFor: () => undefined,
    nameEvidenceFor: async () => name,
    levelOverrideFor: () => undefined,
    deliveryOverrideFor: () => undefined,
    localDdocHashFor: async () => undefined,
    providerVerdictFor: async () => mixedVerdict([{ status: 'not-assessable', address: 'http://127.0.0.1:7860/score' }], true),
    sourceLevelFor: levelFor
  }
  return await createSiteInfoController(ctx(), sources).siteTrustFor(ORIGIN, 7)
}

describe('the trust of a typed address read by a row that checks its content', () => {
  it('shows the page as checked, and names the reader as the word it rests on', async () => {
    expect((await evidenceOfTypedLoad(`cid:${CID}`)).loadedFrom).toMatchObject({ tone: 'ok', text: 'Mynet reader · verified', checkedBy: { row: READER, name: 'IPFS Mynet reader' } })
  })

  it('shows no more than the reader is rated at, though the integration that claims the scheme is rated higher', async () => {
    expect(await trustOf(rated({ [READER]: 1, [CLAIM_ROW]: 4 }))).toMatchObject({ displayedLevel: 1, cappedBySource: true, sourceCap: { level: 1, rated: true } })
  })

  it('shows Level 2 for a reader nobody has rated, as for any source nobody has rated', async () => {
    expect(await trustOf(rated({}))).toMatchObject({ displayedLevel: 2, sourceCap: { level: 2, rated: false } })
  })

  it('keeps the level a reader rated Level 4 allows', async () => {
    expect(await trustOf(rated({ [READER]: 4, [CLAIM_ROW]: 4 }))).toMatchObject({ cappedBySource: false, sourceCap: { level: 4 } })
  })

  it('holds the page to the reader when the claiming integration is unrated and the reader is rated higher', async () => {
    expect(await trustOf(rated({ [READER]: 4 }))).toMatchObject({ displayedLevel: 2, sourceCap: { level: 2, rated: false } })
  })
})

describe('a typed address whose reader did not report the identity it read', () => {
  it('is not shown as checked, and no reader limits it beyond the integration that serves the scheme', async () => {
    expect((await evidenceOfTypedLoad(undefined)).loadedFrom).toMatchObject({ tone: 'warn', text: 'Mynet reader · not checked' })
    expect((await evidenceOfTypedLoad(undefined)).loadedFrom?.checkedBy).toBeUndefined()
  })
})
