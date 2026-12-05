import { describe, expect, it } from 'vitest'
import { createBroker } from '../../../broker/index.js'
import { baseDeps } from '../../../broker/tests/index.test-helpers.js'
import type { Loader, LoadResult } from '../../../loader/index.js'
import type { SubsystemContext } from '../../registry.js'
import { DECISION_TTL_MS, MAX_DECISIONS, NameRouter } from '../../../protocols/name-router.js'
import type { DecisionRoute } from '../../../protocols/name-router.js'
import type { NameOutcome } from '../../../protocols/name-outcome.js'
import { mixedVerdict } from '../../../trust/score-mix.js'
import type { SourceLevelFor } from '../../browsing/site-trust.js'
import { createRowAsker } from '../../../protocols/verifier-host/integration-resolver.js'
import { outcomeOf, walkChain } from '../../../protocols/verifier-host/name-chain.js'
import type { NodeCall } from '../../../protocols/verifier-host/node-asker.js'
import type { NameResolverEntry } from '../../../protocols/verifier-host/protocol.js'
import { isNameOutcome } from '../../verifier/name-outcome-check.js'
import { sourceLevelOf } from '../../verifier/source-level.js'
import { addressAnswerersOf, addressProvedByOf } from '../address-answerers.js'
import type { AddressAnswererDeps } from '../address-answerers.js'
import { createSiteInfoController } from '../site-info-controller.js'
import type { SiteTrustSources } from '../site-info-controller.js'

// A page whose name a `NAMES_0_3` resolver answered with the address of its server, proving that answer through its own reads of an Ethereum node, is shown at no more than the lowest of
// what the resolver's row and that node's row are rated at, as a page whose records were read through the node is. The answer goes the whole way here: the host's chain reads the reply and
// main's word of the nodes the resolver read through, the outcome crosses the host message and its check, the router holds it for the host, and the trust reads it back. The page is a local
// origin in developer mode, observed at Level 2, so that a judged Level 3 can be capped.
const HOST = 'site.eth'
const ORIGIN = `http://${HOST}:8875`
const LOCAL_HASH = 'sha256:' + 'e'.repeat(64)
const RESOLVER = { row: 'https://names.example#names', name: 'Fixture names', handle: 'r1' }
const ADDED = { handle: 'nadded0000001', row: 'https://node.example#node', name: 'Added node' }
const OTHER = { handle: 'nother0000001', row: 'https://other.example#node', name: 'Other node' }
const NODES = new Map([ADDED, OTHER].map((node) => [node.handle, { row: node.row, name: node.name }]))
const ENTRY: NameResolverEntry = { namespace: '.eth', handle: RESOLVER.handle, name: RESOLVER.name, reaches: false, code: 'NAMES_0_3' }
const REPLY = { ownerDefault: null, records: [{ type: 'ipv4', value: '93.184.216.34' }] }

const loader = (): Loader => ({ load: async (): Promise<LoadResult> => ({ outcome: 'rejected', reason: 'unused' }), pinFor: async () => null, ddocFor: async () => undefined } as unknown as Loader)
const ctx = (): SubsystemContext => ({ broker: createBroker(baseDeps()), loader: loader() } as unknown as SubsystemContext)

const judged3 = (id: string | undefined) => mixedVerdict([id === undefined
  ? { status: 'not-assessable', address: 'http://127.0.0.1:7860/score' }
  : { status: 'judged', provider: { name: 'Test provider', address: 'http://127.0.0.1:7860/score' }, evaluation: { id, name: 'App', version: undefined, evaluated: '2026-10-03', trustlessity: { level: 3, privacy: false }, summary: undefined, operations: [], connections: [], evidence: [], names: [] } }], true)

const rated = (levels: Readonly<Record<string, 1 | 2 | 3 | 4 | 'not rated'>>): SourceLevelFor => async (row) => {
  const level = levels[row] ?? 'not rated'
  return typeof level === 'number' ? { level, by: 'Attila' } : level
}

/** What the verifier host ends the walk of `HOST` with when the resolver's reads went through `readThrough` (main's word of it), as main reads it off the host message. */
async function outcomeReadThrough (readThrough: readonly string[] | undefined): Promise<NameOutcome> {
  const ask = async (call: NodeCall): Promise<unknown> => { if (readThrough !== undefined) call.proof?.({ proven: false, provedBy: readThrough }); return REPLY }
  const row = createRowAsker({ asker: { ask }, tunnel: undefined, allowLoopback: false, budgetMs: () => 45_000, log: () => {} })(ENTRY)
  const end = await walkChain([{ kind: 'integration', state: 'on', name: RESOLVER.name, ask: row, handle: RESOLVER.handle }], HOST, { signal: new AbortController().signal })
  const sent: unknown = JSON.parse(JSON.stringify(outcomeOf(end)))
  expect(isNameOutcome(sent)).toBe(true)
  return sent as NameOutcome
}

type Levels = Readonly<Record<string, 1 | 2 | 3 | 4 | 'not rated'>>

/** A router whose one group holds the resolver, on the clock `clock.now` that a test moves. */
function routerOf (clock: { now: number } = { now: 0 }): NameRouter {
  const router = new NameRouter({ now: () => clock.now })
  router.setGroups([{ key: '.eth', rows: [{ kind: 'integration', id: RESOLVER.row, state: 'on' }] }])
  return router
}

/** Records on `router`, for the front on `route`, the address answer the host ends the walk of `HOST` with when the resolver's reads went through `readThrough`. */
async function answered (router: NameRouter, readThrough: readonly string[] | undefined, route: DecisionRoute = undefined): Promise<void> {
  const outcome = await outcomeReadThrough(readThrough)
  expect(outcome.kind).toBe('address')
  router.record(HOST, 'address', route, outcome.kind === 'address' ? outcome.provedBy : undefined)
}

/** The trust of the page the tab shows, carried by the front on `how.route`; `how.nodeCode` says whether the resolver's declaration uses a code of a node that proves what it answers. */
async function trustOn (router: NameRouter, levels: Levels, how: { readonly route?: DecisionRoute, readonly nodeCode?: boolean, readonly sourceLevelFor?: SourceLevelFor } = {}) {
  const sourceLevelFor = how.sourceLevelFor ?? rated(levels)
  const deps: AddressAnswererDeps = {
    answerOf: (host, route) => router.answerOf(host, route),
    onIntegrationPath: () => true,
    entries: () => [{ id: RESOLVER.row, name: RESOLVER.name }],
    askRouteOf: () => ({ route: how.route }),
    profileFor: () => undefined,
    isApp: () => false,
    choiceOfContents: () => undefined,
    shownAnswer: () => undefined,
    nodeRowOf: (handle) => NODES.get(handle),
    readsThroughNode: (row) => how.nodeCode === true && row === RESOLVER.row
  }
  const sources: SiteTrustSources = {
    isOriginServedFromCacheSync: () => false,
    pinCoverageFor: () => undefined,
    nameEvidenceFor: async () => undefined,
    levelOverrideFor: () => undefined,
    deliveryOverrideFor: () => undefined,
    localDdocHashFor: async () => LOCAL_HASH,
    providerVerdictFor: async (id) => judged3(id),
    addressAnswerersFor: addressAnswerersOf(deps),
    addressProvedByFor: addressProvedByOf(deps),
    sourceLevelFor
  }
  return await createSiteInfoController(ctx(), sources).siteTrustFor(ORIGIN, 7)
}

/** The trust of the page once the host was answered with an address as each of `answers` says, in order: the nodes that answer's reads went through, or none. */
async function trustAfter (answers: ReadonlyArray<readonly string[] | undefined>, levels: Levels, sourceLevelFor: SourceLevelFor = rated(levels)) {
  const router = routerOf()
  for (const readThrough of answers) await answered(router, readThrough)
  return await trustOn(router, levels, { sourceLevelFor })
}

async function trustOf (readThrough: readonly string[] | undefined, levels: Levels, sourceLevelFor?: SourceLevelFor) {
  return await trustAfter([readThrough], levels, sourceLevelFor)
}

describe('the trust of a page whose name a NAMES_0_3 resolver answered with an address, proving it through its own reads of an Ethereum node', () => {
  it('holds the page at Level 2 when the node the resolver read through is rated Level 2, though the resolver is rated 4', async () => {
    expect(await trustOf([ADDED.handle], { [RESOLVER.row]: 4, [ADDED.row]: 2 })).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, source: 'Added node', rated: true } })
  })

  it('holds the page to a node nobody rated, or one this browser no longer holds, as to one that is not rated', async () => {
    expect(await trustOf([ADDED.handle], { [RESOLVER.row]: 4 })).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, source: 'Added node', rated: false } })
    expect(await trustOf(['nffffffffffff'], { [RESOLVER.row]: 4 })).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, rated: false } })
  })

  it('keeps the lowest level when the reads went through more than one node, and the resolver\'s own when it is the lowest', async () => {
    expect(await trustOf([OTHER.handle, ADDED.handle], { [RESOLVER.row]: 4, [OTHER.row]: 4, [ADDED.row]: 2 })).toMatchObject({ displayedLevel: 2, sourceCap: { level: 2, source: 'Added node' } })
    expect(await trustOf([ADDED.handle], { [RESOLVER.row]: 2, [ADDED.row]: 4 })).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, source: 'Fixture names' } })
  })

  it('leaves the page to the resolver\'s own row when its reads named no node', async () => {
    expect(await trustOf(undefined, { [RESOLVER.row]: 3 })).toMatchObject({ displayedLevel: 3, cappedBySource: false, sourceCap: { level: 3, source: 'Fixture names' } })
  })

  it('holds the page at Level 2 when the same name is answered again from the resolver\'s own cache, which reads through no node: the cap of the answer it repeats stands', async () => {
    const levels: Readonly<Record<string, 1 | 2 | 3 | 4 | 'not rated'>> = { [RESOLVER.row]: 4, [ADDED.row]: 2 }
    expect(await trustAfter([[ADDED.handle]], levels)).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, source: 'Added node' } })
    expect(await trustAfter([[ADDED.handle], undefined], levels)).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, source: 'Added node' } })
    expect(await trustAfter([[ADDED.handle], undefined, undefined], levels)).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, source: 'Added node' } })
  })

  it('holds the page to a handle that names a row of the load order as to a node nobody rated: the host\'s word never takes the rating of a built-in row', async () => {
    // The builtin `https` row is rated Level 4 by the providers, and so is the resolver; a host that names `https` as the node its reads went through must not borrow that rating.
    const scores = { integrationFor: async () => ({}) as never, integrationKnown: () => ({ level: 4, by: 'Attila' }) as never, integrationPending: () => false }
    const real: SourceLevelFor = async (row, waitMs) => row === RESOLVER.row ? { level: 4, by: 'Attila' } : await sourceLevelOf({ integrations: undefined }, scores)(row, waitMs)
    for (const handle of ['https', 'http', 'owner']) {
      expect(await trustOf([handle], {}, real)).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, rated: false } })
    }
  })
})

// A resolver that declares a code of a node reads through the person's nodes, and the nodes it names are what hold the page. An answer that names none, because the resolver answered from its own
// cache after the decision it repeats was gone, was kept on another route, or was evicted, is still the answer of a resolver that reads through nodes: no node is known to have proved it.
describe('the trust of a page whose name a resolver that declares a node code answered with an address that names no node', () => {
  const LEVELS: Levels = { [RESOLVER.row]: 4, [ADDED.row]: 4 }
  const NOBODY_PROVED = { displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, rated: false } }

  it('holds the page as low as one that no node proved, whatever the resolver is rated', async () => {
    const router = routerOf()
    await answered(router, undefined)
    expect(await trustOn(router, LEVELS, { nodeCode: true })).toMatchObject(NOBODY_PROVED)
  })

  it('leaves the page to the nodes the answer names, and to the resolver\'s own row when it declares no node code', async () => {
    const named = routerOf()
    await answered(named, [ADDED.handle])
    expect(await trustOn(named, LEVELS, { nodeCode: true })).toMatchObject({ displayedLevel: 3, cappedBySource: false })
    const unnamed = routerOf()
    await answered(unnamed, undefined)
    expect(await trustOn(unnamed, LEVELS, { nodeCode: false })).toMatchObject({ displayedLevel: 3, cappedBySource: false })
  })

  it('holds it so when the answer is repeated after the decision it repeats expired', async () => {
    const clock = { now: 0 }
    const router = routerOf(clock)
    await answered(router, [ADDED.handle])
    clock.now += DECISION_TTL_MS
    await answered(router, undefined)
    expect(await trustOn(router, LEVELS, { nodeCode: true })).toMatchObject(NOBODY_PROVED)
  })

  it('holds it so when the answer is repeated after the router evicted the decision it repeats', async () => {
    const router = routerOf()
    await answered(router, [ADDED.handle])
    for (let at = 0; at < MAX_DECISIONS; at++) router.record(`other${at}.eth`, 'address', undefined, [ADDED.handle])
    expect(router.answerOf(HOST, undefined)).toEqual({ decision: undefined, rows: [] })
    await answered(router, undefined)
    expect(await trustOn(router, LEVELS, { nodeCode: true })).toMatchObject(NOBODY_PROVED)
  })

  it('holds the page so on another route than the one the answer was proved on, and leaves the proved route to its node', async () => {
    const router = routerOf()
    await answered(router, [ADDED.handle], undefined)
    await answered(router, undefined, 'nym')
    expect(await trustOn(router, { ...LEVELS, [ADDED.row]: 2 }, { nodeCode: true })).toMatchObject({ displayedLevel: 2, sourceCap: { level: 2, source: 'Added node', rated: true } })
    expect(await trustOn(router, LEVELS, { nodeCode: true, route: 'nym' })).toMatchObject(NOBODY_PROVED)
  })
})
