import { describe, expect, it, vi } from 'vitest'
import { createBroker } from '../../../broker/index.js'
import { baseDeps } from '../../../broker/tests/index.test-helpers.js'
import type { Loader, LoadResult } from '../../../loader/index.js'
import type { SubsystemContext } from '../../registry.js'
import { mixedVerdict } from '../../../trust/score-mix.js'
import type { SourceLevelFor } from '../../browsing/site-trust.js'
import { createSiteInfoController } from '../site-info-controller.js'
import type { SiteTrustSources } from '../site-info-controller.js'
import type { LoadedFrom, NameEvidence } from '../../verifier/name-evidence.js'

// A page loaded from a record an installed name resolver chose shows no more than the lowest of that resolver and the source that fetched its files are rated at, and its sheet names
// the resolver. The page here is a local origin in developer mode, which is observed at Level 2, so that a judged Level 3 above it can be capped.
const ORIGIN = 'http://127.0.0.1:8875'
const LOCAL_HASH = 'sha256:' + 'e'.repeat(64)
const RESOLVER = { row: 'https://names.example#names', name: 'Fixture names' }
const SOURCE = { row: 'ipfs-gateways', name: 'IPFS Public gateways' }

const loader = (): Loader => ({ load: async (): Promise<LoadResult> => ({ outcome: 'rejected', reason: 'unused' }), pinFor: async () => null, ddocFor: async () => undefined } as unknown as Loader)
const ctx = (): SubsystemContext => ({ broker: createBroker(baseDeps()), loader: loader() } as unknown as SubsystemContext)

const judged3 = (id: string | undefined) => mixedVerdict([id === undefined
  ? { status: 'not-assessable', address: 'http://127.0.0.1:7860/score' }
  : { status: 'judged', provider: { name: 'Test provider', address: 'http://127.0.0.1:7860/score' }, evaluation: { id, name: 'App', version: undefined, evaluated: '2026-10-03', trustlessity: { level: 3, privacy: false }, summary: undefined, operations: [], connections: [], evidence: [], names: [] } }], true)

const loadedFrom = (source: { row: string, name: string }): LoadedFrom => ({ row: source.row, name: source.name, text: `${source.name} · verified`, tone: 'ok', record: 'Site Owner Default record', failed: [], faulty: [] })
const evidence = (resolvedBy: { row: string, name: string } | undefined, source: { row: string, name: string } | null = SOURCE): NameEvidence => ({
  content: undefined,
  loadedFrom: source === null ? undefined : loadedFrom(source),
  ...(resolvedBy === undefined ? {} : { resolvedBy }),
  nameProven: false,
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

describe('the trust of a page loaded from a record an installed name resolver chose', () => {
  it('holds a page its source is rated Level 4 for at Level 2 while the resolver is not rated, and names the resolver', async () => {
    const trust = await trustOf(evidence(RESOLVER), rated({ [SOURCE.row]: 4 }))
    expect(trust?.answeredBy).toEqual(['Fixture names'])
    expect(trust?.answeredByRecord).toBe(true)
    expect(trust?.sourceCap).toEqual({ level: 2, source: 'Fixture names', rated: false })
    expect(trust).toMatchObject({ level: { level: 2 }, displayedLevel: 2, cappedBySource: true })
  })

  it('shows the Level 3 a provider judged when the resolver is rated Level 3 and its source Level 4', async () => {
    const trust = await trustOf(evidence(RESOLVER), rated({ [RESOLVER.row]: 3, [SOURCE.row]: 4 }))
    expect(trust).toMatchObject({ displayedLevel: 3, cappedBySource: false, sourceCap: { level: 3, source: 'Fixture names', rated: true, by: 'Attila' } })
  })

  it('caps at the lower when the resolver is rated Level 4 and the source Level 2, and names the source that binds and not the resolver', async () => {
    const trust = await trustOf(evidence(RESOLVER), rated({ [RESOLVER.row]: 4, [SOURCE.row]: 2 }))
    expect(trust).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, source: 'IPFS Public gateways' } })
    expect(trust?.answeredBy).toEqual(['Fixture names'])
  })

  it('names both, as several, when the resolver and the source are rated alike and below Level 4', async () => {
    const trust = await trustOf(evidence(RESOLVER), rated({ [RESOLVER.row]: 3, [SOURCE.row]: 3 }))
    expect(trust).toMatchObject({ displayedLevel: 3, sourceCap: { level: 3, source: 'Fixture names and IPFS Public gateways', rated: true, plural: true } })
  })

  it('shows the whole level once the resolver and the source are both rated Level 4', async () => {
    const trust = await trustOf(evidence(RESOLVER), rated({ [RESOLVER.row]: 4, [SOURCE.row]: 4 }))
    expect(trust).toMatchObject({ displayedLevel: 3, cappedBySource: false, sourceCap: { level: 4, rated: true } })
  })

  it('holds the page at Level 2, pending, while the first provider is still being asked about the resolver', async () => {
    const trust = await trustOf(evidence(RESOLVER), rated({ [RESOLVER.row]: 'pending', [SOURCE.row]: 4 }))
    expect(trust?.sourceCap).toEqual({ level: 2, source: 'Fixture names', rated: false, pending: true })
    expect(trust?.displayedLevel).toBe(2)
  })

  it('asks the providers once for a row that is both the resolver and the source', async () => {
    const levelFor = vi.fn(rated({ [RESOLVER.row]: 4 }))
    const trust = await trustOf(evidence(RESOLVER, { row: RESOLVER.row, name: RESOLVER.name }), levelFor)
    expect(levelFor).toHaveBeenCalledTimes(1)
    expect(levelFor.mock.calls[0]?.[0]).toBe(RESOLVER.row)
    expect(trust).toMatchObject({ displayedLevel: 3, sourceCap: { level: 4, source: 'Fixture names' } })
  })

  it('caps a page whose record a resolver chose even when no source is known to have loaded it', async () => {
    const trust = await trustOf(evidence(RESOLVER, null), rated({}))
    expect(trust).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, source: 'Fixture names', rated: false } })
  })

  it('holds a page to a resolver main no longer holds as to one nobody has rated', async () => {
    const forgotten = { row: 'r9', name: 'a name resolver this browser no longer holds' }
    const trust = await trustOf(evidence(forgotten), rated({ [SOURCE.row]: 4 }))
    expect(trust).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, rated: false } })
  })

  it('leaves a page no resolver row chose to the source that loaded it, and names nobody', async () => {
    const trust = await trustOf(evidence(undefined), rated({ [SOURCE.row]: 4 }))
    expect(trust?.answeredBy).toBeUndefined()
    expect(trust?.answeredByRecord).toBeUndefined()
    expect(trust).toMatchObject({ displayedLevel: 3, cappedBySource: false, sourceCap: { level: 4, source: 'IPFS Public gateways' } })
  })

  it('holds the builtin resolver row to its rating as it holds any installed one', async () => {
    const builtin = { row: 'builtin:ens', name: "Orivon's ENS resolver" }
    expect(await trustOf(evidence(builtin), rated({ [SOURCE.row]: 4 }))).toMatchObject({ displayedLevel: 2, cappedBySource: true, answeredBy: ["Orivon's ENS resolver"] })
    expect(await trustOf(evidence(builtin), rated({ [builtin.row]: 4, [SOURCE.row]: 4 }))).toMatchObject({ displayedLevel: 3, cappedBySource: false })
  })
})

describe('the trust of a page whose name an integration answered with an address, when the verifier also holds evidence for its origin', () => {
  const FIRST = { row: 'https://first.example#first', name: 'First names' }

  it('is held to the integrations that answered the address, and the evidence names none of its own', async () => {
    const rig = { ...sources(evidence(RESOLVER), rated({ [FIRST.row]: 2, [RESOLVER.row]: 4, [SOURCE.row]: 4 })), addressAnswerersFor: () => [FIRST] }
    const trust = await createSiteInfoController(ctx(), rig).siteTrustFor(ORIGIN, 7)
    expect(trust?.answeredBy).toEqual(['First names'])
    expect(trust?.answeredByRecord).toBeUndefined()
    expect(trust).toMatchObject({ displayedLevel: 2, sourceCap: { level: 2, source: 'First names' } })
  })
})

// A page a third-party row loads for a record whose identity no hash of the host covers (Arweave, a torrent, EthFS) rests on that integration's word that it checked the bytes, so
// the level shown is the level its rating allows: Level 2 while it is not rated, and never above the rating it has.
describe('the trust of a page an installed row loaded for a record type the host cannot hash', () => {
  it.each(['arw', 'magnet', 'ethfs'])('holds a page a %s row loaded to Level 2 while the integration is not rated, whatever the provider judged', async (type) => {
    const row = { row: `https://third.example#reader@${type}`, name: `Third ${type} reader` }
    const trust = await trustOf(evidence(undefined, row), rated({}))
    expect(trust).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, source: row.name, rated: false } })
  })

  it.each(['arw', 'magnet', 'ethfs'])('shows no more than the rating of the integration behind a %s row, and the judged level once it is rated Level 4', async (type) => {
    const row = { row: `https://third.example#reader@${type}`, name: `Third ${type} reader` }
    expect(await trustOf(evidence(undefined, row), rated({ [row.row]: 2 }))).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, rated: true } })
    expect(await trustOf(evidence(undefined, row), rated({ [row.row]: 4 }))).toMatchObject({ displayedLevel: 3, cappedBySource: false, sourceCap: { level: 4, rated: true } })
  })
})
