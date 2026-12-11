import { describe, expect, it } from 'vitest'
import { createBroker } from '../../../broker/index.js'
import { baseDeps } from '../../../broker/tests/index.test-helpers.js'
import type { Loader, LoadResult } from '../../../loader/index.js'
import type { ServedFrom } from '../../../protocols/resolution/providers.js'
import type { PointerStep } from '../../../protocols/resolution/records.js'
import type { SiteProvenance } from '../../../protocols/verifier-host/protocol.js'
import { mixedVerdict } from '../../../trust/score-mix.js'
import type { SourceLevelFor } from '../../browsing/site-trust.js'
import type { SubsystemContext } from '../../registry.js'
import { liveNameEvidence } from '../../verifier/name-evidence.js'
import { createSiteInfoController } from '../site-info-controller.js'
import type { SiteTrustSources } from '../site-info-controller.js'
import { ethfsFile } from '../../../protocols/resolution/tests/content-pointers.test-helpers.js'

// A page whose name an installed resolver pointed at EthFS content, or at a contract read through the integration that serves `web3://`, shows no more than the lowest of that
// resolver, the load row that read the bytes and the integration that read them for the row. The evidence is the host's own (`liveNameEvidence`), so what the cap names is what a
// real mount would carry. The page here is a local origin in developer mode, observed at Level 2, so that a judged Level 3 above it can be capped.
const ORIGIN = 'http://127.0.0.1:8875'
const LOCAL_HASH = 'sha256:' + 'e'.repeat(64)
const NOW = 1_790_000_000_000
const RESOLVER = { row: 'https://names.example#names', name: 'Fixture names' }
const VIA = { id: 'https://web3.example#serve', name: 'Fixture web3 reader' }
const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'

const loader = (): Loader => ({ load: async (): Promise<LoadResult> => ({ outcome: 'rejected', reason: 'unused' }), pinFor: async () => null, ddocFor: async () => undefined } as unknown as Loader)
const ctx = (): SubsystemContext => ({ broker: createBroker(baseDeps()), loader: loader() } as unknown as SubsystemContext)

const judged3 = (id: string | undefined) => mixedVerdict([id === undefined
  ? { status: 'not-assessable', address: 'http://127.0.0.1:7860/score' }
  : { status: 'judged', provider: { name: 'Test provider', address: 'http://127.0.0.1:7860/score' }, evaluation: { id, name: 'App', version: undefined, evaluated: '2026-10-03', trustlessity: { level: 3, privacy: false }, summary: undefined, operations: [], connections: [], evidence: [], names: [] } }], true)

const step = (pointer: Extract<PointerStep, { step: 'contenthash' }>['pointer']): PointerStep => ({ step: 'contenthash', name: 'site.fixturens', pointer, provenance: { via: 'integration', provider: RESOLVER.name, proven: true, block: 100 } })

/** What a mount of a name an installed resolver (`r1`) pointed at `pointer` carries once the row `source` served it, as the host reports it. */
function provenance (pointer: Parameters<typeof step>[0], source: string, via?: ServedFrom['via']): SiteProvenance {
  return {
    host: 'site.fixturens',
    resolver: 'name-resolver',
    nameRow: 'r1',
    pointers: [step(pointer)],
    root: { identity: `cid:${CID}` },
    ddoc: { status: 'met', refusals: [] },
    mountedAt: NOW - 60_000,
    servedFrom: { source, checks: 'verified', ...(via === undefined ? {} : { via }) }
  }
}

const rowOf = (handle: string): typeof RESOLVER | undefined => handle === 'r1' ? RESOLVER : undefined
const sourcesOf = (levelFor: SourceLevelFor, mount: SiteProvenance): SiteTrustSources => ({
  isOriginServedFromCacheSync: () => false,
  pinCoverageFor: () => undefined,
  nameEvidenceFor: async () => liveNameEvidence(mount, NOW, {}, false, {}, rowOf),
  levelOverrideFor: () => undefined,
  deliveryOverrideFor: () => undefined,
  localDdocHashFor: async () => LOCAL_HASH,
  providerVerdictFor: async (id) => judged3(id),
  sourceLevelFor: levelFor
})
const rated = (levels: Readonly<Record<string, 1 | 2 | 3 | 4>>): SourceLevelFor => async (row) => {
  const level = levels[row]
  return level === undefined ? 'not rated' : { level, by: 'Attila' }
}
const trustOf = async (mount: SiteProvenance, levels: Readonly<Record<string, 1 | 2 | 3 | 4>>) => await createSiteInfoController(ctx(), sourcesOf(rated(levels), mount)).siteTrustFor(ORIGIN, 7)

const ETHFS = ethfsFile(`0x${'ab'.repeat(20)}`)
const CONTRACT = { kind: 'web3', address: `0x${'cd'.repeat(20)}`, chain: '1' } as const

describe('the level of an EthFS page whose pointer an installed name resolver chose', () => {
  it('is the load row\'s when the resolver is rated higher: the row that read the bytes caps the page, and the resolver does not lift it', async () => {
    const trust = await trustOf(provenance(ETHFS, 'ethfs'), { [RESOLVER.row]: 4, ethfs: 2 })
    expect(trust).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2 } })
    expect(trust?.sourceCap?.source).not.toContain('Fixture names')
  })

  it('is the resolver\'s when the load row is rated higher', async () => {
    const trust = await trustOf(provenance(ETHFS, 'ethfs'), { [RESOLVER.row]: 2, ethfs: 4 })
    expect(trust).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, source: 'Fixture names' } })
  })

  it('is held at Level 2 as unrated while nothing rates the row that read the bytes, however the resolver is rated', async () => {
    const trust = await trustOf(provenance(ETHFS, 'ethfs'), { [RESOLVER.row]: 4 })
    expect(trust).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, rated: false } })
  })
})

describe('the level of a page read from a contract through the integration that serves web3:// whose record an installed name resolver chose', () => {
  it('is the integration that read the contract\'s when it is rated lowest of the three', async () => {
    const trust = await trustOf(provenance(CONTRACT, 'web3', VIA), { [RESOLVER.row]: 4, web3: 4, [VIA.id]: 1 })
    expect(trust).toMatchObject({ displayedLevel: 1, cappedBySource: true, sourceCap: { level: 1, source: 'Fixture web3 reader', rated: true } })
  })

  it('is the load row\'s when the row is rated lowest', async () => {
    const trust = await trustOf(provenance(CONTRACT, 'web3', VIA), { [RESOLVER.row]: 4, web3: 2, [VIA.id]: 4 })
    expect(trust).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2 } })
    expect(trust?.sourceCap?.source).not.toContain('Fixture names')
  })

  it('is the resolver\'s when the resolver is rated lowest', async () => {
    const trust = await trustOf(provenance(CONTRACT, 'web3', VIA), { [RESOLVER.row]: 2, web3: 4, [VIA.id]: 4 })
    expect(trust).toMatchObject({ displayedLevel: 2, sourceCap: { level: 2, source: 'Fixture names' } })
  })

  it('is held at Level 2 as unrated while nothing rates the integration that read the contract, however the resolver and the row are rated', async () => {
    const trust = await trustOf(provenance(CONTRACT, 'web3', VIA), { [RESOLVER.row]: 4, web3: 4 })
    expect(trust).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, rated: false } })
  })

  it('shows the whole level only once the resolver, the row and the integration are all rated Level 4', async () => {
    const trust = await trustOf(provenance(CONTRACT, 'web3', VIA), { [RESOLVER.row]: 4, web3: 4, [VIA.id]: 4 })
    expect(trust).toMatchObject({ displayedLevel: 3, cappedBySource: false, sourceCap: { level: 4, rated: true } })
  })
})
