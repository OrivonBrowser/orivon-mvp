import { describe, expect, it } from 'vitest'
import { createBroker } from '../../../broker/index.js'
import { baseDeps } from '../../../broker/tests/index.test-helpers.js'
import type { Loader, LoadResult } from '../../../loader/index.js'
import type { SubsystemContext } from '../../registry.js'
import { mixedVerdict } from '../../../trust/score-mix.js'
import type { SourceLevelFor } from '../../browsing/site-trust.js'
import type { SiteProvenance } from '../../../protocols/verifier-host/protocol.js'
import { createSiteInfoController } from '../site-info-controller.js'
import type { SiteTrustSources } from '../site-info-controller.js'
import { liveNameEvidence } from '../../verifier/name-evidence.js'

// A `.eth` page whose name a resolver package answered, proving it through its own reads of an Ethereum node, is shown at no more than the lowest of what the resolver's row and
// that node's row are rated at, so a node the person put above the light client lends the page its own level and never the resolver's. The page here is a local origin in developer
// mode, observed at Level 2, so that a judged Level 3 can be capped.
const ORIGIN = 'http://127.0.0.1:8875'
const LOCAL_HASH = 'sha256:' + 'e'.repeat(64)
const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'
const NOW = 1_790_000_000_000
const ENS = { row: 'https://ens.example#ens', name: 'ENS' }
const ADDED = { handle: 'nadded0000001', row: 'https://node.example#node', name: 'Added node' }
const HELIOS = { handle: 'nhelios000001', row: 'https://helios.example#helios', name: 'Ethereum light client' }
const NODES = new Map([ADDED, HELIOS].map((node) => [node.handle, { row: node.row, name: node.name }]))

const loader = (): Loader => ({ load: async (): Promise<LoadResult> => ({ outcome: 'rejected', reason: 'unused' }), pinFor: async () => null, ddocFor: async () => undefined } as unknown as Loader)
const ctx = (): SubsystemContext => ({ broker: createBroker(baseDeps()), loader: loader() } as unknown as SubsystemContext)

const judged3 = (id: string | undefined) => mixedVerdict([id === undefined
  ? { status: 'not-assessable', address: 'http://127.0.0.1:7860/score' }
  : { status: 'judged', provider: { name: 'Test provider', address: 'http://127.0.0.1:7860/score' }, evaluation: { id, name: 'App', version: undefined, evaluated: '2026-10-03', trustlessity: { level: 3, privacy: false }, summary: undefined, operations: [], connections: [], evidence: [], names: [] } }], true)

/** The mount of `site.eth` the ENS resolver answered, the way the verifier host reports it: the nodes its reads went through are on the record. */
const mount = (provedBy: readonly string[] | undefined): SiteProvenance => ({
  host: 'site.eth', resolver: 'name-resolver', nameRow: 'r1', root: { kind: 'ipfs', cid: CID },
  pointers: [{ step: 'contenthash', name: 'site.eth', pointer: { kind: 'ipfs', cid: CID }, provenance: { via: 'integration', provider: 'ENS', proven: true, block: 9, ...(provedBy === undefined ? {} : { provedBy }) } }],
  ddoc: { status: 'met', refusals: [] }, mountedAt: NOW - 60_000
})

const rated = (levels: Readonly<Record<string, 1 | 2 | 3 | 4 | 'not rated'>>): SourceLevelFor => async (row) => {
  const level = levels[row] ?? 'not rated'
  return typeof level === 'number' ? { level, by: 'Attila' } : level
}

async function trustOf (provedBy: readonly string[] | undefined, levels: Readonly<Record<string, 1 | 2 | 3 | 4 | 'not rated'>>) {
  const name = liveNameEvidence(mount(provedBy), NOW, {}, false, {}, () => ENS, (handle) => NODES.get(handle))
  const sources: SiteTrustSources = {
    isOriginServedFromCacheSync: () => false,
    pinCoverageFor: () => undefined,
    nameEvidenceFor: async () => name,
    levelOverrideFor: () => undefined,
    deliveryOverrideFor: () => undefined,
    localDdocHashFor: async () => LOCAL_HASH,
    providerVerdictFor: async (id) => judged3(id),
    sourceLevelFor: rated(levels)
  }
  return await createSiteInfoController(ctx(), sources).siteTrustFor(ORIGIN, 7)
}

describe('the trust of a page whose name a resolver proved through its own reads of an Ethereum node', () => {
  it('holds the page at Level 2 when the added node the reads went through is rated Level 2, though the resolver is rated 4', async () => {
    expect(await trustOf([ADDED.handle], { [ENS.row]: 4, [ADDED.row]: 2 })).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, source: 'Added node', rated: true } })
  })

  it('holds the page to the light client\'s row at its own level when the reads went through it', async () => {
    expect(await trustOf([HELIOS.handle], { [ENS.row]: 4, [HELIOS.row]: 3 })).toMatchObject({ displayedLevel: 3, cappedBySource: false, sourceCap: { level: 3, source: 'Ethereum light client' } })
    expect(await trustOf([HELIOS.handle], { [ENS.row]: 4, [HELIOS.row]: 2 })).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, source: 'Ethereum light client' } })
  })

  it('holds the page at the resolver\'s level when it is the lowest', async () => {
    expect(await trustOf([HELIOS.handle], { [ENS.row]: 2, [HELIOS.row]: 4 })).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, source: 'ENS' } })
  })

  it('holds the page to a node nobody rated, or one this browser no longer holds, as to one that is not rated', async () => {
    expect(await trustOf([ADDED.handle], { [ENS.row]: 4 })).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, source: 'Added node', rated: false } })
    expect(await trustOf(['nffffffffffff'], { [ENS.row]: 4 })).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, rated: false } })
  })

  it('keeps the lowest level when the reads went through more than one node', async () => {
    expect(await trustOf([HELIOS.handle, ADDED.handle], { [ENS.row]: 4, [HELIOS.row]: 4, [ADDED.row]: 2 })).toMatchObject({ displayedLevel: 2, sourceCap: { level: 2, source: 'Added node' } })
  })

  it('leaves the page to the resolver\'s own row when its record names no node', async () => {
    expect(await trustOf(undefined, { [ENS.row]: 3 })).toMatchObject({ displayedLevel: 3, cappedBySource: false, sourceCap: { level: 3, source: 'ENS' } })
  })
})
