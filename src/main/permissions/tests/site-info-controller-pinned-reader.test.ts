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
import type { InstalledRows } from '../../../protocols/resolution/load-order.js'

// A page kept offline for a name that led to a key is shown at no more than the reader whose word the key's CID was is rated at, as the live mount of the name is: the pin records the registry id of the
// reader's row, and the rating is read now. A reader the browser no longer holds, or no longer holds as one that hashes every block, said nothing the page may rest on, which holds the page at Level 1.
// The page here is a local origin in developer mode, observed at Level 2, so that a judged Level 3 can be capped.
const ORIGIN = 'http://127.0.0.1:8875'
const LOCAL_HASH = 'sha256:' + 'e'.repeat(64)
const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'
const READER = { row: 'https://reader.example#reader', name: 'Mynet reader' }
const READERS: InstalledRows = { [READER.row]: { type: 'ipfs', name: READER.name, checksIdentity: true } }

const loader = (): Loader => ({ load: async (): Promise<LoadResult> => ({ outcome: 'rejected', reason: 'unused' }), pinFor: async () => null, ddocFor: async () => undefined } as unknown as Loader)
const ctx = (): SubsystemContext => ({ broker: createBroker(baseDeps()), loader: loader() } as unknown as SubsystemContext)

const judged3 = (id: string | undefined) => mixedVerdict([id === undefined
  ? { status: 'not-assessable', address: 'http://127.0.0.1:7860/score' }
  : { status: 'judged', provider: { name: 'Test provider', address: 'http://127.0.0.1:7860/score' }, evaluation: { id, name: 'App', version: undefined, evaluated: '2026-10-03', trustlessity: { level: 3, privacy: false }, summary: undefined, operations: [], connections: [], evidence: [], names: [] } }], true)

const rated = (levels: Readonly<Record<string, 1 | 2 | 3 | 4 | 'not rated'>>): SourceLevelFor => async (row) => {
  const level = levels[row] ?? 'not rated'
  return typeof level === 'number' ? { level, by: 'Attila' } : level
}

const pinned = (reader: ContentAddress['reader']): ContentAddress => ({ identity: `cid:${CID}`, type: 'ipfs', via: 'key', block: 9, pointersVerified: false, ...(reader === undefined ? {} : { reader }) })

async function trustOf (content: ContentAddress, levels: Readonly<Record<string, 1 | 2 | 3 | 4 | 'not rated'>>, installed: InstalledRows = READERS) {
  const sources: SiteTrustSources = {
    isOriginServedFromCacheSync: () => true,
    pinCoverageFor: () => undefined,
    nameEvidenceFor: async () => pinnedNameEvidence(content, false, () => undefined, () => undefined, installed),
    levelOverrideFor: () => undefined,
    deliveryOverrideFor: () => undefined,
    localDdocHashFor: async () => LOCAL_HASH,
    providerVerdictFor: async (id) => judged3(id),
    sourceLevelFor: rated(levels)
  }
  return await createSiteInfoController(ctx(), sources).siteTrustFor(ORIGIN, 7)
}

describe('the trust of a page kept offline for a name that led to a key, whose CID an installed reader said', () => {
  const pin = pinned({ row: READER.row })

  it('is held at the level the reader the pin records is rated at now, and follows the rating as it moves', async () => {
    expect(await trustOf(pin, { [READER.row]: 4 })).toMatchObject({ displayedLevel: 3, cappedBySource: false })
    expect(await trustOf(pin, { [READER.row]: 2 })).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, source: 'IPFS Mynet reader', rated: true } })
  })

  it('is held at Level 1 when the reader is rated Level 1 after the pin was made', async () => {
    expect(await trustOf(pin, { [READER.row]: 1 })).toMatchObject({ displayedLevel: 1, cappedBySource: true, sourceCap: { level: 1, source: 'IPFS Mynet reader', rated: true } })
  })

  it('is held at Level 2, as a source nobody rated, while no provider has rated the reader, which is how its word counts', async () => {
    expect(await trustOf(pin, {})).toMatchObject({ displayedLevel: 2, cappedBySource: true, sourceCap: { level: 2, source: 'IPFS Mynet reader', rated: false } })
  })

  it('is held at Level 1, below any rating, when the reader was uninstalled after the pin was made, or no longer says it hashes every block', async () => {
    expect(await trustOf(pin, { [READER.row]: 4 }, {})).toMatchObject({ displayedLevel: 1, cappedBySource: true, sourceCap: { level: 1, rated: false } })
    expect(await trustOf(pin, { [READER.row]: 4 }, { [READER.row]: { type: 'ipfs', name: READER.name } })).toMatchObject({ displayedLevel: 1, sourceCap: { level: 1, rated: false } })
  })

  it('reads a pin that records no reader as before, held by nothing of a reader', async () => {
    expect(await trustOf(pinned(undefined), { [READER.row]: 1 }, {})).toMatchObject({ displayedLevel: 3, cappedBySource: false })
  })
})
