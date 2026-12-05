import { describe, expect, it } from 'vitest'
import { createBroker } from '../../../broker/index.js'
import { baseDeps } from '../../../broker/tests/index.test-helpers.js'
import type { Loader, LoadResult } from '../../../loader/index.js'
import type { SubsystemContext } from '../../registry.js'
import { mixedVerdict } from '../../../trust/score-mix.js'
import type { SourceLevelFor } from '../../browsing/site-trust.js'
import { createSiteInfoController } from '../site-info-controller.js'
import type { SiteTrustSources } from '../site-info-controller.js'
import type { NameEvidence } from '../../verifier/name-evidence.js'

// A `.eth` page whose record an Ethereum node proved is shown at no more than that node is rated: the person may put a node of any rating above the light client, and it says "proven"
// as the light client does, so the node's own rating is what holds the page. The page here is a local origin in developer mode, observed at Level 2, so that a judged Level 3 can be capped.
const ORIGIN = 'http://127.0.0.1:8875'
const LOCAL_HASH = 'sha256:' + 'e'.repeat(64)
const NODE = { row: 'https://node.example#node', name: 'Added node' }
const HELIOS = { row: 'https://helios.example#helios', name: 'Ethereum light client' }

const loader = (): Loader => ({ load: async (): Promise<LoadResult> => ({ outcome: 'rejected', reason: 'unused' }), pinFor: async () => null, ddocFor: async () => undefined } as unknown as Loader)
const ctx = (): SubsystemContext => ({ broker: createBroker(baseDeps()), loader: loader() } as unknown as SubsystemContext)

const judged3 = (id: string | undefined) => mixedVerdict([id === undefined
  ? { status: 'not-assessable', address: 'http://127.0.0.1:7860/score' }
  : { status: 'judged', provider: { name: 'Test provider', address: 'http://127.0.0.1:7860/score' }, evaluation: { id, name: 'App', version: undefined, evaluated: '2026-10-03', trustlessity: { level: 3, privacy: false }, summary: undefined, operations: [], connections: [], evidence: [], names: [] } }], true)

const evidence = (provedBy: ReadonlyArray<{ row: string, name: string }> | undefined): NameEvidence => ({
  content: undefined,
  loadedFrom: undefined,
  ...(provedBy === undefined ? {} : { provedBy }),
  nameProven: true,
  line: 'served',
  rows: []
})

function sources (name: NameEvidence | undefined, levelFor: SourceLevelFor): SiteTrustSources {
  return {
    isOriginServedFromCacheSync: () => false,
    pinCoverageFor: () => undefined,
    nameEvidenceFor: async () => name,
    levelOverrideFor: () => undefined,
    deliveryOverrideFor: () => undefined,
    localDdocHashFor: async () => LOCAL_HASH,
    providerVerdictFor: async (id) => judged3(id),
    sourceLevelFor: levelFor
  }
}

const rated = (levels: Readonly<Record<string, 1 | 2 | 3 | 4 | 'not rated' | 'pending'>>): SourceLevelFor => async (row) => {
  const level = levels[row] ?? 'not rated'
  return typeof level === 'number' ? { level, by: 'Attila' } : level
}
const trustOf = async (name: NameEvidence | undefined, levelFor: SourceLevelFor) => await createSiteInfoController(ctx(), sources(name, levelFor)).siteTrustFor(ORIGIN, 7)

describe('the trust of a page whose name an Ethereum node proved', () => {
  it('holds the page at Level 2 when the node the person put above the light client is rated Level 2', async () => {
    const trust = await trustOf(evidence([NODE]), rated({ [NODE.row]: 2, [HELIOS.row]: 4 }))
    expect(trust).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, source: 'Added node', rated: true } })
  })

  it('holds the page at Level 2 when the node nobody has rated proved it, and says the node is not rated', async () => {
    const trust = await trustOf(evidence([NODE]), rated({}))
    expect(trust).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, source: 'Added node', rated: false } })
  })

  it('shows the whole level when the node that proved it is rated as high', async () => {
    const trust = await trustOf(evidence([NODE]), rated({ [NODE.row]: 4 }))
    expect(trust).toMatchObject({ displayedLevel: 3, cappedBySource: false, sourceCap: { level: 4, source: 'Added node' } })
  })

  it('keeps the lowest level when more than one node answered the name\'s reads', async () => {
    const trust = await trustOf(evidence([HELIOS, NODE]), rated({ [HELIOS.row]: 4, [NODE.row]: 2 }))
    expect(trust).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, source: 'Added node' } })
  })

  it('holds the page to a node main no longer holds as to one nobody has rated', async () => {
    const forgotten = { row: 'node:n123456789abc', name: 'an Ethereum node this browser no longer holds' }
    const trust = await trustOf(evidence([forgotten]), rated({}))
    expect(trust).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, rated: false } })
  })

  it('leaves a page no node answered to its other sources', async () => {
    const trust = await trustOf(evidence(undefined), rated({ [NODE.row]: 2 }))
    expect(trust?.sourceCap).toBeUndefined()
    expect(trust).toMatchObject({ displayedLevel: 3, cappedBySource: false })
  })
})
