import { describe, expect, it } from 'vitest'
import { createBroker } from '../../../broker/index.js'
import { baseDeps } from '../../../broker/tests/index.test-helpers.js'
import type { Loader, LoadResult } from '../../../loader/index.js'
import { defineProtocol } from '../../../protocols/protocol.js'
import { ProtocolRegistry } from '../../../protocols/registry.js'
import type { InstalledRow, InstalledRows, LoadRow } from '../../../protocols/resolution/load-order.js'
import type { DataGatherer } from '../../../protocols/resolution/providers.js'
import type { NameRecord } from '../../../protocols/resolution/records.js'
import type { SiteProvenance } from '../../../protocols/verifier-host/protocol.js'
import { mixedVerdict } from '../../../trust/score-mix.js'
import type { SourceLevelFor } from '../../browsing/site-trust.js'
import type { SubsystemContext } from '../../registry.js'
import { liveNameEvidence } from '../../verifier/name-evidence.js'
import type { NameEvidence } from '../../verifier/name-evidence.js'
import { createSiteInfoController } from '../site-info-controller.js'
import type { SiteTrustSources } from '../site-info-controller.js'
import { ipfsContent } from '../../../protocols/resolution/tests/content-pointers.test-helpers.js'

// A third-party protocol that declares an IPFS record type its identity is believed for the identity its rows report, as the word of that protocol: the page its answer loads shows no more trust than
// the protocol is rated at, however its name was answered. The answer is made by the walk itself, so the reader is named where the walk names it.
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const NOW = 1_790_000_000_000
const ORIGIN = 'http://127.0.0.1:8875'
const READER = 'https://reader.example#reader@ipfs'
const READER_ROW: InstalledRow = { type: 'ipfs', name: 'Mynet reader', checksIdentity: true }
const INSTALLED: InstalledRows = { [READER]: READER_ROW }
const FIRST = { row: 'https://first.example#first', name: 'First names' }

const reader: DataGatherer = {
  id: 'reader',
  supports: () => true,
  mount: async () => ({ gatherer: 'reader', root: { identity: `cid:${CID}` }, pointers: [], open: async () => { throw new Error('not used') }, ddoc: () => ({ status: 'met', refusals: [] }) })
}
const record: NameRecord = { type: 'ipfs', key: 'content.ipfs', pointer: ipfsContent(CID), provenance: { via: 'address' } }
const order: LoadRow[] = [{ id: 'owner', mode: 'on' }, { id: READER, mode: 'on' }, { id: 'ipfs-node', mode: 'off' }, { id: 'ipfs-gateways', mode: 'off' }, { id: 'https', mode: 'off' }, { id: 'http', mode: 'off' }]

/** What the page's trust reads of a load the reader answered for the record: the walk's own answer, as the verifier reports it. `row` is how the table describes the reader, `changed` what happens to the provenance after the walk. */
async function evidenceOfLoad (row: InstalledRow = READER_ROW, changed: (provenance: SiteProvenance) => SiteProvenance = (provenance) => provenance) {
  const registry = new ProtocolRegistry([defineProtocol({ id: 'test', schemes: [], topLevelDomains: ['eth'] }, { sources: [{ row: READER, gatherer: reader, installed: row }] })])
  const { site } = await registry.walk('a.eth', [record], { order, signal: new AbortController().signal, deadlineAt: Date.now() + 10_000 })
  const provenance: SiteProvenance = { host: 'a.eth', resolver: 'address', ...(site.root === undefined ? {} : { root: site.root }), pointers: [{ step: 'contenthash', name: 'a.eth', pointer: record.pointer, provenance: { via: 'address' } }], ddoc: { status: 'met', refusals: [] }, mountedAt: NOW - 1000, ...(site.servedFrom === undefined ? {} : { servedFrom: site.servedFrom }) }
  return liveNameEvidence(changed(provenance), NOW, {}, false, { [READER]: row })
}

const loader = (): Loader => ({ load: async (): Promise<LoadResult> => ({ outcome: 'rejected', reason: 'unused' }), pinFor: async () => null, ddocFor: async () => undefined } as unknown as Loader)
const ctx = (): SubsystemContext => ({ broker: createBroker(baseDeps()), loader: loader() } as unknown as SubsystemContext)
const rated = (levels: Readonly<Record<string, 1 | 2 | 3 | 4>>): SourceLevelFor => async (row) => {
  const level = levels[row]
  return level === undefined ? 'not rated' : { level, by: 'Attila' }
}

async function trustOf (levelFor: SourceLevelFor, answerers: readonly { row: string, name: string }[] = [], evidence?: Promise<NameEvidence>, asked?: (string | undefined)[], judgedAt = 4) {
  const name = await (evidence ?? evidenceOfLoad())
  const sources: SiteTrustSources = {
    isOriginServedFromCacheSync: () => false,
    pinCoverageFor: () => undefined,
    nameEvidenceFor: async () => name,
    levelOverrideFor: () => undefined,
    deliveryOverrideFor: () => undefined,
    localDdocHashFor: async () => undefined,
    providerVerdictFor: async (id) => {
      asked?.push(id)
      return mixedVerdict([id === undefined ? { status: 'not-assessable', address: 'http://127.0.0.1:7860/score' } : { status: 'judged', provider: { name: 'P', address: 'x' }, evaluation: { id, name: 'App', version: undefined, evaluated: '2026-10-05', trustlessity: { level: judgedAt, privacy: judgedAt === 4 }, summary: undefined, operations: [], connections: [], evidence: [], names: [] } }], true)
    },
    sourceLevelFor: levelFor,
    ...(answerers.length === 0 ? {} : { addressAnswerersFor: () => answerers })
  }
  return await createSiteInfoController(ctx(), sources).siteTrustFor(ORIGIN, 7)
}

describe('the trust of a page an installed protocol answered for the identity of IPFS content, by its own word', () => {
  it('names the reader as the integration the bytes are the word of', async () => {
    expect((await evidenceOfLoad()).loadedFrom).toMatchObject({ row: READER, checkedBy: { row: READER, name: 'IPFS Mynet reader' } })
  })

  it('shows no more than the reader is rated at, and nothing above Level 2 while nobody has rated it', async () => {
    expect(await trustOf(rated({ [READER]: 1 }))).toMatchObject({ displayedLevel: 1, cappedBySource: true, sourceCap: { level: 1, rated: true } })
    expect(await trustOf(rated({}))).toMatchObject({ displayedLevel: 2, sourceCap: { level: 2, source: 'IPFS Mynet reader', rated: false } })
  })

  it('keeps the level a reader rated Level 4 allows, as a source Orivon ships keeps it', async () => {
    expect(await trustOf(rated({ [READER]: 4 }))).toMatchObject({ displayedLevel: 2, cappedBySource: false, sourceCap: { level: 4, source: 'IPFS Mynet reader', rated: true } })
  })

  it('holds the page to the reader as well when an integration answered the name with an address, which alone would lift the cap', async () => {
    expect(await trustOf(rated({ [FIRST.row]: 4, [READER]: 1 }), [FIRST])).toMatchObject({ displayedLevel: 1, cappedBySource: true, sourceCap: { level: 1, source: 'IPFS Mynet reader' } })
    expect(await trustOf(rated({ [FIRST.row]: 4 }), [FIRST])).toMatchObject({ sourceCap: { level: 2, source: 'IPFS Mynet reader', rated: false } })
  })

  it('shows the whole level once the integration that answered and the reader are both rated Level 4', async () => {
    expect(await trustOf(rated({ [FIRST.row]: 4, [READER]: 4 }), [FIRST])).toMatchObject({ cappedBySource: false, sourceCap: { level: 4 } })
  })
})

describe('the CID a reader reported, which a provider is asked about only as far as the reader is believed', () => {
  const asking = async (levelFor: SourceLevelFor, evidence?: Promise<NameEvidence>) => {
    const asked: (string | undefined)[] = []
    const trust = await trustOf(levelFor, [], evidence, asked)
    return { asked, trust }
  }

  it('is the id a provider is asked, and the page it is judged for is held to what the reader is rated at', async () => {
    for (const [rating, held] of [[{ [READER]: 4 }, 4], [{ [READER]: 3 }, 3], [{ [READER]: 2 }, 2], [{ [READER]: 1 }, 1], [{}, 2]] as const) {
      const { asked, trust } = await asking(rated(rating))
      expect(asked, JSON.stringify(rating)).toEqual([`cid:${CID}`])
      expect(trust?.sourceCap, JSON.stringify(rating)).toMatchObject({ level: held, source: 'IPFS Mynet reader' })
      expect(trust?.displayedLevel ?? 0, JSON.stringify(rating)).toBeLessThanOrEqual(held)
    }
  })

  it('is no id at all for an answer nothing marked verified: a reader that does not say it hashes every block is only a source\'s claim', async () => {
    const { asked, trust } = await asking(rated({ [READER]: 4 }), evidenceOfLoad({ type: 'ipfs', name: 'Mynet reader' }))
    expect(asked).toEqual([undefined])
    expect(trust?.displayedLevel).toBe(2)
  })

  it('is the id a provider is asked whatever the reader is rated at: a rating of Level 1 caps the level shown and takes nothing back', async () => {
    const { asked, trust } = await asking(rated({ [READER]: 1 }))
    expect(asked).toEqual([`cid:${CID}`])
    expect(trust?.displayedLevel).toBe(1)
  })

  it('is no id at all when no reader is named on the answer, whatever the walk said', async () => {
    const unnamed = (provenance: SiteProvenance): SiteProvenance => { const { checkedBy: _named, ...rest } = provenance.servedFrom ?? {}; return { ...provenance, servedFrom: rest } }
    const { asked } = await asking(rated({ [READER]: 4 }), evidenceOfLoad(READER_ROW, unnamed))
    expect(asked).toEqual([undefined])
  })

  it('is no id at all when the identity reported is not the content the record names', async () => {
    const other = 'bafybeiczsscdsbs7ffqz55asqdf3smv6klcw3gofszvwlyarci47bgf354'
    const { asked } = await asking(rated({ [READER]: 4 }), evidenceOfLoad(READER_ROW, (provenance) => ({ ...provenance, root: { identity: `cid:${other}` } })))
    expect(asked).toEqual([undefined])
  })
})
