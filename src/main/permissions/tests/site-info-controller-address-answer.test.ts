import { describe, expect, it } from 'vitest'
import { createBroker } from '../../../broker/index.js'
import { baseDeps } from '../../../broker/tests/index.test-helpers.js'
import type { Loader, LoadResult } from '../../../loader/index.js'
import type { SubsystemContext } from '../../registry.js'
import { mixedVerdict } from '../../../trust/score-mix.js'
import { UNHELD_ANSWER_SOURCE, web3Score } from '../../browsing/site-trust.js'
import type { SourceLevelFor } from '../../browsing/site-trust.js'
import type { NameEvidence } from '../../verifier/name-evidence.js'
import { createSiteInfoController } from '../site-info-controller.js'
import type { SiteTrustSources } from '../site-info-controller.js'

// A page whose name an integration answered with the address of its server is held to what the integrations that could have answered are rated at, and its sheet names them.
// The page here is a local origin in developer mode, which is observed at Level 2, so that a judged Level 3 above it can be capped.
const ORIGIN = 'http://127.0.0.1:8875'
const LOCAL_HASH = 'sha256:' + 'e'.repeat(64)
const FIRST = { row: 'https://first.example#first', name: 'First names' }
const SECOND = { row: 'https://second.example#second', name: 'Second names' }
const READER = { row: 'p0123456789ab', name: 'web3:// on Ethereum' }

const loader = (): Loader => ({ load: async (): Promise<LoadResult> => ({ outcome: 'rejected', reason: 'unused' }), pinFor: async () => null, ddocFor: async () => undefined } as unknown as Loader)
const ctx = (): SubsystemContext => ({ broker: createBroker(baseDeps()), loader: loader() } as unknown as SubsystemContext)

const judged3 = (id: string | undefined) => mixedVerdict([id === undefined
  ? { status: 'not-assessable', address: 'http://127.0.0.1:7860/score' }
  : { status: 'judged', provider: { name: 'Test provider', address: 'http://127.0.0.1:7860/score' }, evaluation: { id, name: 'App', version: undefined, evaluated: '2026-10-03', trustlessity: { level: 3, privacy: false }, summary: undefined, operations: [], connections: [], evidence: [], names: [] } }], true)

function sources (answering: readonly { row: string, name: string }[], levelFor?: SourceLevelFor): SiteTrustSources & { readonly asked: Array<{ origin: string, tab: number | undefined }> } {
  const asked: Array<{ origin: string, tab: number | undefined }> = []
  return {
    asked,
    isOriginServedFromCacheSync: () => false,
    pinCoverageFor: () => undefined,
    nameEvidenceFor: async () => undefined,
    levelOverrideFor: () => undefined,
    deliveryOverrideFor: () => undefined,
    localDdocHashFor: async () => LOCAL_HASH,
    providerVerdictFor: async (id) => judged3(id),
    addressAnswerersFor: (origin, tab) => { asked.push({ origin, tab }); return answering },
    ...(levelFor === undefined ? {} : { sourceLevelFor: levelFor })
  }
}

const rated = (levels: Readonly<Record<string, 1 | 2 | 3 | 4 | 'not rated' | 'pending'>>): SourceLevelFor => async (row) => {
  const level = levels[row] ?? 'not rated'
  return typeof level === 'number' ? { level, by: 'Attila' } : level
}

describe('the trust of a page whose name an integration answered with an address', () => {
  it('names the integration, and holds a page its provider judged higher at Level 2 while the integration is not rated', async () => {
    const trust = await createSiteInfoController(ctx(), sources([FIRST], rated({}))).siteTrustFor(ORIGIN, 7)
    expect(trust?.answeredBy).toEqual(['First names'])
    expect(trust?.sourceCap).toEqual({ level: 2, source: 'First names', rated: false })
    expect(trust).toMatchObject({ level: { level: 2 }, displayedLevel: 2, cappedBySource: true })
  })

  it('asks which integrations answered for the origin of the page and the tab that shows it', async () => {
    const rig = sources([FIRST], rated({}))
    await createSiteInfoController(ctx(), rig).siteTrustFor(`${ORIGIN}/page`, 7)
    expect(rig.asked).toEqual([{ origin: ORIGIN, tab: 7 }])
  })

  it('shows the whole level the provider judged once the integration is rated Level 4, and caps at the integration\'s rating below it', async () => {
    const high = await createSiteInfoController(ctx(), sources([FIRST], rated({ [FIRST.row]: 4 }))).siteTrustFor(ORIGIN)
    expect(high).toMatchObject({ displayedLevel: 3, cappedBySource: false, sourceCap: { level: 4, rated: true, by: 'Attila' } })
    const low = await createSiteInfoController(ctx(), sources([FIRST], rated({ [FIRST.row]: 2 }))).siteTrustFor(ORIGIN)
    expect(low).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, rated: true } })
  })

  it('holds the page at Level 2, pending, never as a settled cap, while the first provider is still being asked about the integration', async () => {
    const trust = await createSiteInfoController(ctx(), sources([FIRST], rated({ [FIRST.row]: 'pending' }))).siteTrustFor(ORIGIN)
    expect(trust?.sourceCap).toEqual({ level: 2, source: 'First names', rated: false, pending: true })
    expect(web3Score(trust ?? null)).toMatchObject({ level: 2, pending: true, unscored: true, cappedBy: undefined })
  })

  it('holds the page to the lowest of several integrations that could have answered, and names each', async () => {
    const trust = await createSiteInfoController(ctx(), sources([FIRST, SECOND], rated({ [FIRST.row]: 4, [SECOND.row]: 2 }))).siteTrustFor(ORIGIN)
    expect(trust?.answeredBy).toEqual(['First names', 'Second names'])
    expect(trust).toMatchObject({ displayedLevel: 2, sourceCap: { level: 2, source: 'First names and Second names' } })
  })

  it('names nothing and caps nothing for a page no integration answered with an address', async () => {
    const trust = await createSiteInfoController(ctx(), sources([], rated({}))).siteTrustFor(ORIGIN)
    expect(trust?.answeredBy).toBeUndefined()
    expect(trust).toMatchObject({ sourceCap: undefined, displayedLevel: 3, cappedBySource: false })
  })

  it('treats a source of trust that cannot say which integration answered as none having answered', async () => {
    const { addressAnswerersFor: _left, ...without } = sources([FIRST], rated({}))
    const trust = await createSiteInfoController(ctx(), without).siteTrustFor(ORIGIN)
    expect(trust).toMatchObject({ sourceCap: undefined, displayedLevel: 3 })
  })
})

// An answer the router no longer holds, or never named a row for, must not let a page through uncapped: the page cannot be held to a rating it has no integration for.
describe('the trust of a page that rests on an answer nothing names', () => {
  const unproven = (word: 'address' | 'undecided', answering: readonly { row: string, name: string }[] = []): SiteTrustSources => ({ ...sources(answering, rated({})), unprovenAnswerFor: () => word })
  const UNHELD = { level: 2, source: UNHELD_ANSWER_SOURCE, rated: false }
  /** What the verifier knows of an origin it mounted: the page it served, which no answer of an integration is behind. */
  const mounted: NameEvidence = { content: { source: 'live', server: 'example.test', protected: true }, loadedFrom: undefined, nameProven: false, line: 'served', rows: [] }

  it('holds the page at Level 2 as a source nobody has rated when the answer was an address and no integration can be named for it', async () => {
    const trust = await createSiteInfoController(ctx(), unproven('address')).siteTrustFor(ORIGIN, 7)
    expect(trust?.sourceCap).toEqual(UNHELD)
    expect(trust).toMatchObject({ displayedLevel: 2, cappedBySource: true })
    expect(trust?.answeredBy).toBeUndefined()
  })

  it('holds a page no decision stands for at Level 2 while the verifier knows nothing of what the origin serves', async () => {
    const trust = await createSiteInfoController(ctx(), unproven('undecided')).siteTrustFor(ORIGIN, 7)
    expect(trust?.sourceCap).toEqual(UNHELD)
    expect(trust).toMatchObject({ displayedLevel: 2, cappedBySource: true })
  })

  it('does not hold a page no decision stands for once the verifier has mounted what the origin serves: the source that loaded it is what caps it', async () => {
    const rig = { ...unproven('undecided'), nameEvidenceFor: async () => mounted }
    expect((await createSiteInfoController(ctx(), rig).siteTrustFor(ORIGIN, 7))?.sourceCap).toBeUndefined()
  })

  it('holds an address answer nothing names whatever the verifier mounted for the origin before', async () => {
    const rig = { ...unproven('address'), nameEvidenceFor: async () => mounted }
    expect((await createSiteInfoController(ctx(), rig).siteTrustFor(ORIGIN, 7))?.sourceCap).toEqual(UNHELD)
  })

  it('leaves the cap to the integrations named when some are, and asks nothing of the unproven answer then', async () => {
    const rig = { ...unproven('address', [FIRST]), unprovenAnswerFor: () => { throw new Error('asked') } }
    const trust = await createSiteInfoController(ctx(), rig).siteTrustFor(ORIGIN, 7)
    expect(trust?.sourceCap).toEqual({ level: 2, source: 'First names', rated: false })
  })

  it('asks for the origin of the page and the tab that shows it', async () => {
    const asked: Array<{ origin: string, tab: number | undefined }> = []
    const rig: SiteTrustSources = { ...unproven('address'), unprovenAnswerFor: (origin, tab) => { asked.push({ origin, tab }); return 'address' } }
    await createSiteInfoController(ctx(), rig).siteTrustFor(`${ORIGIN}/page`, 7)
    expect(asked).toEqual([{ origin: ORIGIN, tab: 7 }])
  })

  it('caps nothing when the source of trust cannot say whether the answer is held', async () => {
    const trust = await createSiteInfoController(ctx(), sources([], rated({}))).siteTrustFor(ORIGIN, 7)
    expect(trust).toMatchObject({ sourceCap: undefined, displayedLevel: 3 })
  })
})

// The Web3 row reads a contract through the integration that serves web3:// addresses, which limits the page beside whatever limits the row and the name's resolver.
describe('the trust of a page the Web3 row read through an integration', () => {
  const evidence: NameEvidence = {
    content: undefined,
    loadedFrom: { row: 'web3', name: 'Web3 Sites on Ethereum', text: 'Web3 Sites on Ethereum · not checked', tone: 'warn', record: 'its contentcontract record', failed: [], faulty: [], via: READER },
    nameProven: false,
    line: '',
    rows: []
  }
  const through = (answering: readonly { row: string, name: string }[], levels: Parameters<typeof rated>[0]) => ({ ...sources(answering, rated(levels)), nameEvidenceFor: async () => evidence })

  it('is held at Level 2 while the integration is not rated, whatever the row is rated at, and names both', async () => {
    const trust = await createSiteInfoController(ctx(), through([], { web3: 4 })).siteTrustFor(ORIGIN)
    expect(trust).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, source: 'Web3 Sites on Ethereum and web3:// on Ethereum', rated: false } })
  })

  it('is held by the integration\'s rating when the name\'s resolver is rated higher, and by the resolver\'s when the integration is, with the row rated Level 4', async () => {
    const reader = await createSiteInfoController(ctx(), through([FIRST], { [FIRST.row]: 4, [READER.row]: 2, web3: 4 })).siteTrustFor(ORIGIN)
    expect(reader).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, source: 'First names and Web3 Sites on Ethereum and web3:// on Ethereum' } })
    const resolver = await createSiteInfoController(ctx(), through([FIRST], { [FIRST.row]: 2, [READER.row]: 4, web3: 4 })).siteTrustFor(ORIGIN)
    expect(resolver).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, source: 'First names and Web3 Sites on Ethereum and web3:// on Ethereum' } })
  })

  it('is held at Level 2 by the load row while it is not rated, beside an integration\'s address answer and the integration that read the contract, both rated Level 4', async () => {
    const trust = await createSiteInfoController(ctx(), through([FIRST], { [FIRST.row]: 4, [READER.row]: 4 })).siteTrustFor(ORIGIN)
    expect(trust).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, rated: false, source: 'First names and Web3 Sites on Ethereum and web3:// on Ethereum' } })
  })

  it('shows the whole level the provider judged once the load row, the integration and the resolver are all rated Level 4', async () => {
    const trust = await createSiteInfoController(ctx(), through([FIRST], { [FIRST.row]: 4, [READER.row]: 4, web3: 4 })).siteTrustFor(ORIGIN)
    expect(trust).toMatchObject({ displayedLevel: 3, cappedBySource: false, sourceCap: { level: 4, rated: true } })
  })

  it('leaves a row that read no integration out of the cap when an integration answered with an address, which is what the page rests on', async () => {
    const plain: NameEvidence = { ...evidence, loadedFrom: { row: 'https', name: 'HTTPS Web servers', text: 'HTTPS', tone: 'warn', record: 'its https record', failed: [], faulty: [] } }
    const trust = await createSiteInfoController(ctx(), { ...sources([FIRST], rated({ [FIRST.row]: 4 })), nameEvidenceFor: async () => plain }).siteTrustFor(ORIGIN)
    expect(trust).toMatchObject({ displayedLevel: 3, cappedBySource: false, sourceCap: { level: 4, rated: true } })
  })
})
