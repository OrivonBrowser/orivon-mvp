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
import { MAX_REPLIED_NAMES, createRepliedReaders, creditsUnaskedRow, heldToReplied } from '../../verifier/reader-claims.js'
import { UNNAMED_NODES } from '../address-answerers.js'
import { READER_ROW, checkedByReader } from '../../verifier/tests/reader-checked.test-helpers.js'
import { ipfsContent } from '../../../protocols/resolution/tests/content-pointers.test-helpers.js'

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
const OTHER = { handle: 'nother0000001', row: 'https://other.example#node', name: 'Other node' }
const NODES = new Map([ADDED, HELIOS, OTHER].map((node) => [node.handle, { row: node.row, name: node.name }]))

const loader = (): Loader => ({ load: async (): Promise<LoadResult> => ({ outcome: 'rejected', reason: 'unused' }), pinFor: async () => null, ddocFor: async () => undefined } as unknown as Loader)
const ctx = (): SubsystemContext => ({ broker: createBroker(baseDeps()), loader: loader() } as unknown as SubsystemContext)

const judged3 = (id: string | undefined) => mixedVerdict([id === undefined
  ? { status: 'not-assessable', address: 'http://127.0.0.1:7860/score' }
  : { status: 'judged', provider: { name: 'Test provider', address: 'http://127.0.0.1:7860/score' }, evaluation: { id, name: 'App', version: undefined, evaluated: '2026-10-03', trustlessity: { level: 3, privacy: false }, summary: undefined, operations: [], connections: [], evidence: [], names: [] } }], true)

/** The mount of `site.eth` the ENS resolver answered, the way the verifier host reports it: the nodes its reads went through are on the record. */
const mount = (provedBy: readonly string[] | undefined): SiteProvenance => ({
  host: 'site.eth', resolver: 'name-resolver', nameRow: 'r1', root: { identity: `cid:${CID}` },
  pointers: [{ step: 'contenthash', name: 'site.eth', pointer: ipfsContent(CID), provenance: { via: 'integration', provider: 'ENS', proven: true, block: 9, ...(provedBy === undefined ? {} : { provedBy }) } }],
  ddoc: { status: 'met', refusals: [] }, mountedAt: NOW - 60_000, servedFrom: checkedByReader('ipfs')
})

/** The reader whose word the page's bytes rest on is rated at the top, so what these cases hold the page to is the resolver and the nodes. */
const rated = (levels: Readonly<Record<string, 1 | 2 | 3 | 4 | 'not rated'>>): SourceLevelFor => async (row) => {
  const level = levels[row] ?? (row === READER_ROW ? 4 : 'not rated')
  return typeof level === 'number' ? { level, by: 'Attila' } : level
}

/** The row of the person's order main replied to for `site.eth`, which the mount of an honest host names; `null` in `trustOf` is a host that leaves it out. */
const ANSWERED_ROW = 'r1'

async function trustOf (provedBy: readonly string[] | undefined, levels: Readonly<Record<string, 1 | 2 | 3 | 4 | 'not rated'>>, reads?: boolean, replied?: readonly string[], nameRow: string | null = ANSWERED_ROW) {
  // The verifier host's word of the row and the nodes is held to what main replied with, as the supervisor holds it, before the evidence is made.
  const { nameRow: _row, ...unnamed } = mount(provedBy)
  const said = replied === undefined ? mount(provedBy) : heldToReplied({ kind: 'mount', host: 'site.eth', partition: 'p' } as never, nameRow === null ? unnamed : { ...unnamed, nameRow }, { of: (_name, row) => row === undefined || row === ANSWERED_ROW ? new Set(replied) : undefined, bounded: () => false }, () => {})
  const name = liveNameEvidence(said, NOW, {}, false, {}, () => ENS, (handle) => NODES.get(handle))
  const sources: SiteTrustSources = {
    isOriginServedFromCacheSync: () => false,
    pinCoverageFor: () => undefined,
    nameEvidenceFor: async () => name,
    levelOverrideFor: () => undefined,
    deliveryOverrideFor: () => undefined,
    localDdocHashFor: async () => LOCAL_HASH,
    providerVerdictFor: async (id) => judged3(id),
    sourceLevelFor: rated(levels),
    ...(reads === undefined ? {} : { readsThroughNode: (row: string) => reads && row === ENS.row })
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

// A resolver that answers from its own cache names no provider its reads went through, though it declares a code of a node and read through one when it fetched the record.
// Its row is then no cap on what its nodes proved, so the page is held as one no node proved, whatever the resolver itself is rated at.
describe('the trust of a page whose record a resolver that reads through nodes gave without naming one', () => {
  it('is held as unrated, though the resolver is rated 4, when the record names no provider or an empty list', async () => {
    for (const provedBy of [undefined, []] as const) {
      expect(await trustOf(provedBy, { [ENS.row]: 4 }, true)).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, source: UNNAMED_NODES, rated: false } })
    }
  })

  it('is held to the node the record names, not as unrated, when it names one', async () => {
    expect(await trustOf([HELIOS.handle], { [ENS.row]: 4, [HELIOS.row]: 3 }, true)).toMatchObject({ displayedLevel: 3, cappedBySource: false, sourceCap: { level: 3, source: 'Ethereum light client' } })
  })

  it('is left to the resolver\'s own row when the resolver declares no code of a node', async () => {
    expect(await trustOf(undefined, { [ENS.row]: 3 }, false)).toMatchObject({ displayedLevel: 3, cappedBySource: false, sourceCap: { level: 3, source: 'ENS' } })
  })
})

// The verifier host is a process main treats as one that may lie. Which nodes a resolver's reads went through is its word, held to the handles main replied with: a host that names
// the best-rated node when main replied with another does not lift the page to that node's level.
describe('the trust of a page whose resolver the host says read through a node', () => {
  const levels = { [ENS.row]: 4, [ADDED.row]: 4, [OTHER.row]: 2 } as const

  it('is held as unrated when the host names a node main gave no reply for, though that node is rated as well as the resolver', async () => {
    expect(await trustOf([ADDED.handle], levels, true, [OTHER.handle])).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, rated: false } })
  })

  it('keeps the level of the node the host names when main replied with it', async () => {
    expect(await trustOf([OTHER.handle], levels, true, [OTHER.handle])).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, source: 'Other node', rated: true } })
    expect(await trustOf([ADDED.handle], levels, true, [ADDED.handle])).toMatchObject({ displayedLevel: 3, cappedBySource: false })
  })

  it('is held as unrated when the host leaves out the row that chose the record, though it names the node main replied with and the resolver is rated well', async () => {
    expect(await trustOf([ADDED.handle], levels, true, [ADDED.handle], null)).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, rated: false } })
  })

  it('is held as unrated when the host names a row main gave no reply for on this name, and does not borrow that row\'s rating', async () => {
    expect(await trustOf([ADDED.handle], levels, true, [ADDED.handle], 'r2')).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, rated: false } })
  })
})

// The host chooses the names its calls are made on behalf of, so it can fill the replies main keeps and make main forget a name. A mount that then names a row for a name main holds nothing for may
// be a truthful host's page for a forgotten name, or a host that made the row up: main cannot tell, so the page is held at Level 1, below any row's rating.
describe('the trust of a page whose mount names a row for a name main holds nothing for, past the bound of names main keeps', () => {
  const mountRequest = { kind: 'mount', host: 'site.eth', partition: 'p' } as never

  /** The replies of a host that made main keep 1,025 names of its own choosing: the oldest, with every row of it, is gone. */
  const flooded = (): ReturnType<typeof createRepliedReaders> => {
    const readers = createRepliedReaders()
    for (let at = 0; at <= MAX_REPLIED_NAMES; at++) readers.note(`n${String(at)}.eth`, ANSWERED_ROW, [HELIOS.handle])
    return readers
  }

  async function shownAfterFlood (nameRow: string, levels: Readonly<Record<string, 1 | 2 | 3 | 4 | 'not rated'>>) {
    const readers = flooded()
    expect(readers.bounded()).toBe(true)
    const said = { ...mount([HELIOS.handle]), nameRow }
    expect(creditsUnaskedRow(mountRequest, said, readers)).toBe(false)
    const name = liveNameEvidence(heldToReplied(mountRequest, said, readers, () => {}), NOW, {}, false, {}, (handle) => handle === ANSWERED_ROW ? ENS : undefined, (handle) => NODES.get(handle))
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

  it('is at Level 1 at most when the row is one the host made up, though the row that answered is rated Level 1 and the made-up one is not rated', async () => {
    expect(await shownAfterFlood('rmadeup00000', { [ENS.row]: 1 })).toMatchObject({ displayedLevel: 1, cappedBySource: true, sourceCap: { level: 1 } })
  })

  it('is at Level 1 at most when the row is a real one rated Level 4, since the host may have named any row and main holds no reply to say which chose the record', async () => {
    expect(await shownAfterFlood(ANSWERED_ROW, { [ENS.row]: 4, [HELIOS.row]: 4 })).toMatchObject({ displayedLevel: 1, cappedBySource: true, sourceCap: { level: 1, rated: false } })
  })
})
