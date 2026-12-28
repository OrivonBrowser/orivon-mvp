import { describe, expect, it } from 'vitest'
import { createBroker } from '../../../broker/index.js'
import { baseDeps } from '../../../broker/tests/index.test-helpers.js'
import type { ContentAddress } from '../../../broker/policy/pin.js'
import type { Loader, LoadResult } from '../../../loader/index.js'
import type { SubsystemContext } from '../../registry.js'
import { mixedVerdict } from '../../../trust/score-mix.js'
import type { SourceLevelFor } from '../../browsing/site-trust.js'
import { createSiteInfoController } from '../site-info-controller.js'
import type { SiteTrustSources } from '../site-info-controller.js'
import { pinnedNameEvidence } from '../../verifier/name-evidence.js'
import type { HeldRowOf } from '../../verifier/name-evidence.js'

// A page kept offline from the answer of a name resolver is shown at no more than that resolver's row is rated at, as the live mount of the name is: the pin records the registry id of the row,
// and the rating is read now. A row the browser no longer holds, or a pin that records none, is a resolver nobody can check, which holds the page at Level 1. The page here is a local origin in
// developer mode, observed at Level 2, so that a judged Level 3 can be capped.
const ORIGIN = 'http://127.0.0.1:8875'
const LOCAL_HASH = 'sha256:' + 'e'.repeat(64)
const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'
const ENS = { row: 'https://ens.example#ens', name: 'ENS' }
const INSTALLED = { row: 'https://installed.example#names', name: 'Names (installed resolver)' }
const HELD = new Map([[ENS.row, { ...ENS, carried: true }], [INSTALLED.row, { ...INSTALLED, carried: false }]])
const heldRowOf: HeldRowOf = (row) => HELD.get(row)

const loader = (): Loader => ({ load: async (): Promise<LoadResult> => ({ outcome: 'rejected', reason: 'unused' }), pinFor: async () => null, ddocFor: async () => undefined } as unknown as Loader)
const ctx = (): SubsystemContext => ({ broker: createBroker(baseDeps()), loader: loader() } as unknown as SubsystemContext)

const judged3 = (id: string | undefined) => mixedVerdict([id === undefined
  ? { status: 'not-assessable', address: 'http://127.0.0.1:7860/score' }
  : { status: 'judged', provider: { name: 'Test provider', address: 'http://127.0.0.1:7860/score' }, evaluation: { id, name: 'App', version: undefined, evaluated: '2026-10-03', trustlessity: { level: 3, privacy: false }, summary: undefined, operations: [], connections: [], evidence: [], names: [] } }], true)

const rated = (levels: Readonly<Record<string, 1 | 2 | 3 | 4 | 'not rated'>>): SourceLevelFor => async (row) => {
  const level = levels[row] ?? 'not rated'
  return typeof level === 'number' ? { level, by: 'Attila' } : level
}

const pinned = (resolver: NonNullable<ContentAddress['resolver']> | undefined): ContentAddress => ({ identity: `cid:${CID}`, type: 'ipfs', via: 'content', block: 9, pointersVerified: true, ...(resolver === undefined ? {} : { resolver }) })

async function trustOf (content: ContentAddress, levels: Readonly<Record<string, 1 | 2 | 3 | 4 | 'not rated'>>, held: HeldRowOf = heldRowOf) {
  const sources: SiteTrustSources = {
    isOriginServedFromCacheSync: () => true,
    pinCoverageFor: () => undefined,
    nameEvidenceFor: async () => pinnedNameEvidence(content, false, () => undefined, held),
    levelOverrideFor: () => undefined,
    deliveryOverrideFor: () => undefined,
    localDdocHashFor: async () => LOCAL_HASH,
    providerVerdictFor: async (id) => judged3(id),
    sourceLevelFor: rated(levels)
  }
  return await createSiteInfoController(ctx(), sources).siteTrustFor(ORIGIN, 7)
}

describe('the trust of a page kept offline from the answer of a name resolver', () => {
  it('is held at the level the row the pin records is rated at now, for a resolver the build carries and for an installed one', async () => {
    expect(await trustOf(pinned({ row: ENS.row, provider: 'ENS', proven: true }), { [ENS.row]: 4 })).toMatchObject({ displayedLevel: 3, cappedBySource: false, sourceCap: { level: 4, source: 'ENS', rated: true } })
    expect(await trustOf(pinned({ row: ENS.row, provider: 'ENS', proven: true }), { [ENS.row]: 2 })).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, source: 'ENS', rated: true } })
    expect(await trustOf(pinned({ row: INSTALLED.row, provider: INSTALLED.name, proven: true }), { [INSTALLED.row]: 2, [ENS.row]: 4 })).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, source: INSTALLED.name } })
  })

  it('follows the rating as it moves, since it is read at each question and never recorded in the pin', async () => {
    const pin = pinned({ row: INSTALLED.row, provider: INSTALLED.name, proven: true })
    expect(await trustOf(pin, { [INSTALLED.row]: 4 })).toMatchObject({ displayedLevel: 3 })
    expect(await trustOf(pin, { [INSTALLED.row]: 2 })).toMatchObject({ displayedLevel: 2, cappedBySource: true })
  })

  it('is held as a source nobody rated when the row is held and no provider has rated it, as the live mount of the name is, and a resolver the build carries is given nothing more than an installed one', async () => {
    expect(await trustOf(pinned({ row: INSTALLED.row, provider: INSTALLED.name, proven: true }), {})).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, source: INSTALLED.name, rated: false } })
    expect(await trustOf(pinned({ row: ENS.row, provider: 'ENS', proven: true }), {})).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, source: 'ENS', rated: false } })
  })

  it('is held at Level 1, below any rating, when the browser no longer holds the row the pin records, whatever that row was rated', async () => {
    expect(await trustOf(pinned({ row: 'https://removed.example#names', provider: 'Names', proven: true }), { 'https://removed.example#names': 4, [ENS.row]: 4 })).toMatchObject({ displayedLevel: 1, cappedBySource: true, sourceCap: { level: 1, rated: false } })
    expect(await trustOf(pinned({ row: ENS.row, provider: 'ENS', proven: true }), { [ENS.row]: 4 }, () => undefined)).toMatchObject({ displayedLevel: 1, sourceCap: { level: 1, rated: false } })
  })

  it('is held at Level 1 when the pin records a resolver and no row, which nothing can rate', async () => {
    expect(await trustOf(pinned({ provider: 'ENS', proven: true }), { [ENS.row]: 4 })).toMatchObject({ displayedLevel: 1, cappedBySource: true, sourceCap: { level: 1, rated: false } })
  })

  it('reads a pin that records no resolver as before, the light client having said its name: no row of a resolver holds the page, whatever the rows are rated at', async () => {
    expect(await trustOf(pinned(undefined), { [ENS.row]: 1, [INSTALLED.row]: 1 })).toMatchObject({ displayedLevel: 3, cappedBySource: false })
    expect(await trustOf(pinned(undefined), {}, () => undefined)).toMatchObject({ displayedLevel: 3, cappedBySource: false })
  })
})
