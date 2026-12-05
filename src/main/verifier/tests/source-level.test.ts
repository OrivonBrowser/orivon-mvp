import { describe, expect, it, vi } from 'vitest'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { BUILTIN_ROW_IDS, loadEntryId } from '../../../protocols/resolution/load-order.js'
import { add } from '../../../integrations/registry-edit.js'
import { integrationIdOf } from '../../../trust/integration-subject.js'
import type { IntegrationIdentity } from '../../../trust/integration-subject.js'
import { ORIGIN, grantFor, installed, nodeDeclaration, resolverDeclaration, seeded } from '../../integrations/tests/support.js'
import { entryIdOfRow, sourceLevelOf } from '../source-level.js'

const BUNDLE = `sha256:${'ab'.repeat(32)}`
const NODE = nodeDeclaration('gateway', ['IPFS_0_1'])
const ROW = `${ORIGIN}#gateway`
const PINNED: IntegrationIdentity = { kind: 'pinned', bundleHash: BUNDLE, declarationId: 'gateway' }

/** The registry of integrations as a row of the load order reads it: an installed node whose install pinned `BUNDLE`, and the grants the person gave. */
function registry (grants: readonly IntegrationGrant[] = [grantFor(NODE, ORIGIN, { bundleHash: BUNDLE })], entries: readonly IntegrationEntry[] = seeded(installed(NODE, 'IPFS_0_1'))) {
  return { integrations: { entries: () => entries, grants: { get: (principal: string) => grants.find((grant) => grant.principal === principal) } } }
}

/** What the providers have settled about each identity (by its integration id), and what the ask itself was told. */
function scoresOf (settled: Readonly<Record<string, { level: number, by: string }>>, firstAsking = false) {
  const integrationFor = vi.fn(async () => ({}) as never)
  const integrationKnown = vi.fn((identity: IntegrationIdentity) => settled[integrationIdOf(identity) ?? ''] as never)
  const integrationPending = vi.fn(() => firstAsking)
  return { integrationFor, integrationKnown, integrationPending }
}

const PINNED_ID = integrationIdOf(PINNED) ?? ''
/** A row Orivon ships: the load order's own rows (`BUILTIN_ROW_IDS`), the only ones `sourceLevelOf` files under a registry id of its own. The rows a package brings, the IPFS ones among them, are read in the registry as an installed integration's. */
const SHIPPED: typeof BUILTIN_ROW_IDS[number] = 'https'
const SHIPPED_IDENTITY = { kind: 'builtin', rowId: loadEntryId(SHIPPED) } as const

describe('entryIdOfRow', () => {
  it.each([
    ['https://pinning.example#gateway', 'https://pinning.example#gateway'],
    ['https://pinning.example#gateway@ipfs', 'https://pinning.example#gateway'],
    ['https://pinning.example#gateway@bzz', 'https://pinning.example#gateway'],
    ['https://swarm.orivon.eth#swarm@bzz', 'https://swarm.orivon.eth#swarm'],
    ['https://pinning.example#gateway@arw', 'https://pinning.example#gateway'],
    ['https://pinning.example#gateway@magnet', 'https://pinning.example#gateway'],
    ['https://pinning.example#gateway@ethfs', 'https://pinning.example#gateway'],
    ['ipfs-node', 'ipfs-node']
  ])('reads the integration behind %s', (row, entry) => {
    expect(entryIdOfRow(row)).toBe(entry)
  })
})

describe('sourceLevelOf for a row an installed integration brought', () => {
  it('rates it on the integration subject, under the identity its install pinned, waiting as long as it was told', async () => {
    const scores = scoresOf({ [PINNED_ID]: { level: 4, by: 'Attila' } })
    expect(await sourceLevelOf(registry(), scores)(`${ROW}@ipfs`, 1500)).toEqual({ level: 4, by: 'Attila' })
    expect(scores.integrationFor).toHaveBeenCalledWith(PINNED, 1500)
    expect(scores.integrationKnown).toHaveBeenCalledWith(PINNED)
  })

  it('reads a Level 4 as a Level 4: no installed row stops at Level 3', async () => {
    expect(await sourceLevelOf(registry(), scoresOf({ [PINNED_ID]: { level: 4, by: 'Attila' } }))(ROW, 10)).toEqual({ level: 4, by: 'Attila' })
    expect(await sourceLevelOf(registry(), scoresOf({ [PINNED_ID]: { level: 3, by: 'Attila' } }))(ROW, 10)).toEqual({ level: 3, by: 'Attila' })
  })

  it('is not rated when the providers judged the content on the connection subject only, which is never asked', async () => {
    const connectionFor = vi.fn(async () => ({}))
    const connectionKnown = vi.fn(() => ({ level: 3, by: 'Attila' }))
    const scores = { ...scoresOf({}), connectionFor, connectionKnown }
    expect(await sourceLevelOf(registry(), scores)(ROW, 10)).toBe('not rated')
    expect(connectionFor).not.toHaveBeenCalled()
    expect(connectionKnown).not.toHaveBeenCalled()
  })

  it('reaches the same rating by the same path as a row Orivon ships', async () => {
    const shipped = { level: 4, by: 'Attila' }
    for (const [row, identity] of [[SHIPPED, SHIPPED_IDENTITY], [ROW, PINNED]] as const) {
      const scores = scoresOf({ [integrationIdOf(identity) ?? '']: shipped })
      expect(await sourceLevelOf(registry(), scores)(row, 25)).toEqual(shipped)
      expect(scores.integrationFor).toHaveBeenCalledOnce()
      expect(scores.integrationFor).toHaveBeenCalledWith(identity, 25)
      expect(scores.integrationKnown).toHaveBeenCalledWith(identity)
    }
  })

  it('answers pending while the first provider has yet to answer, and not rated once it answered with nothing', async () => {
    expect(await sourceLevelOf(registry(), scoresOf({}, true))(ROW, 10)).toBe('pending')
    expect(await sourceLevelOf(registry(), scoresOf({}, false))(ROW, 10)).toBe('not rated')
  })

  it('answers the level the providers settled, though a later lookup of the row is under way', async () => {
    expect(await sourceLevelOf(registry(), scoresOf({ [PINNED_ID]: { level: 4, by: 'Attila' } }, true))(ROW, 10)).toEqual({ level: 4, by: 'Attila' })
  })

  it('files a row whose install pinned nothing, and one that is not installed, under nothing: they are not rated and nobody is asked', async () => {
    const scores = scoresOf({ [PINNED_ID]: { level: 4, by: 'Attila' } })
    expect(await sourceLevelOf(registry([]), scores)(ROW, 10)).toBe('not rated')
    expect(await sourceLevelOf(registry(), scores)('https://nowhere.example#gateway', 10)).toBe('not rated')
    expect(scores.integrationFor).not.toHaveBeenCalled()
  })

  it('answers not rated while the registry or the scores are not up', async () => {
    expect(await sourceLevelOf({ integrations: undefined }, scoresOf({ [PINNED_ID]: { level: 4, by: 'Attila' } }))(ROW, 0)).toBe('not rated')
    expect(await sourceLevelOf(registry(), undefined)(ROW, 0)).toBe('not rated')
  })
})

describe('sourceLevelOf for a row Orivon ships', () => {
  const asked = (known: { level: number, by: string } | undefined, firstAsking = false) => {
    const integrationFor = vi.fn(async () => ({}) as never)
    const integrationKnown = vi.fn(() => known as never)
    const integrationPending = vi.fn(() => firstAsking)
    const levelFor = sourceLevelOf({ integrations: undefined }, { integrationFor, integrationKnown, integrationPending })
    return { levelFor, integrationFor, integrationKnown, integrationPending }
  }

  it('asks for the verdict on the integration filed under the row, as the registry names it, waiting as long as it was told', async () => {
    const { levelFor, integrationFor, integrationKnown } = asked({ level: 3, by: 'Attila' })
    expect(await levelFor(SHIPPED, 1500)).toEqual({ level: 3, by: 'Attila' })
    expect(integrationFor).toHaveBeenCalledWith(SHIPPED_IDENTITY, 1500)
    expect(integrationKnown).toHaveBeenCalledWith(SHIPPED_IDENTITY)
  })

  it.each(BUILTIN_ROW_IDS)('files the %s row under the id of its registry row', async (row) => {
    const { levelFor, integrationFor } = asked({ level: 4, by: 'Attila' })
    await levelFor(row, 10)
    expect(integrationFor).toHaveBeenCalledWith({ kind: 'builtin', rowId: `builtin:load-${row}` }, 10)
  })

  it('answers not rated for a row no provider judged', async () => {
    expect(await asked(undefined).levelFor(SHIPPED, 10)).toBe('not rated')
  })

  it('answers pending while the first provider in the order has yet to answer for the row', async () => {
    const { levelFor, integrationPending } = asked(undefined, true)
    expect(await levelFor(SHIPPED, 10)).toBe('pending')
    expect(integrationPending).toHaveBeenCalledWith(SHIPPED_IDENTITY)
  })

  it('answers the level the providers settled, though a later lookup of the row is under way', async () => {
    expect(await asked({ level: 4, by: 'Attila' }, true).levelFor(SHIPPED, 10)).toEqual({ level: 4, by: 'Attila' })
  })

  it('answers not rated for a level that is not one of the four', async () => {
    expect(await asked({ level: 5, by: 'Attila' }).levelFor(SHIPPED, 10)).toBe('not rated')
  })

  it('answers not rated while the scores are not up', async () => {
    expect(await sourceLevelOf({ integrations: undefined }, undefined)(SHIPPED, 0)).toBe('not rated')
  })
})

describe('sourceLevelOf for a row of the registry that Orivon ships and the load order does not name', () => {
  const asked = (known: { level: number, by: string } | undefined, firstAsking = false) => {
    const integrationFor = vi.fn(async () => ({}) as never)
    const integrationKnown = vi.fn(() => known as never)
    const integrationPending = vi.fn(() => firstAsking)
    const levelFor = sourceLevelOf(registry(), { integrationFor, integrationKnown, integrationPending })
    return { levelFor, integrationFor, integrationKnown }
  }

  it.each([
    ['the host\'s own ENS resolver', 'builtin:ens', 'builtin:ens'],
    ['a standard', 'builtin:std-ETH_0_1', 'builtin:std-ETH_0_1']
  ])('files %s under the id of its own row, as a row of the load order is', async (_what, row, filed) => {
    const { levelFor, integrationFor, integrationKnown } = asked({ level: 4, by: 'Attila' })
    expect(await levelFor(row, 1500)).toEqual({ level: 4, by: 'Attila' })
    expect(integrationFor).toHaveBeenCalledWith({ kind: 'builtin', rowId: filed }, 1500)
    expect(integrationKnown).toHaveBeenCalledWith({ kind: 'builtin', rowId: filed })
  })

  it('answers not rated for a row no provider judged, and pending while the first provider is still being asked, as for any row', async () => {
    expect(await asked(undefined).levelFor('builtin:ens', 10)).toBe('not rated')
    expect(await asked(undefined, true).levelFor('builtin:ens', 10)).toBe('pending')
  })

  it('reads a row an installed integration brought in the registry, not as a row Orivon ships', async () => {
    const { levelFor, integrationFor } = asked({ level: 4, by: 'Attila' })
    await levelFor(ROW, 10)
    expect(integrationFor).toHaveBeenCalledWith(PINNED, 10)
  })
})

describe('sourceLevelOf for the row of a claimed scheme', () => {
  const HANDLE = 'p0123456789ab'
  const FILED = {
    'built in': { kind: 'builtin', rowId: 'builtin:webthree' },
    installed: { kind: 'pinned', bundleHash: BUNDLE, declarationId: 'webthree' },
    'carried by a file': { kind: 'file', hash: 'b'.repeat(64) }
  } as const
  type Settled = { level: number, by: string } | undefined

  /** Scores that know `settled` for whatever identity is asked, and what the ask itself was told. */
  const rig = (identity: (typeof FILED)[keyof typeof FILED] | undefined, settled: Settled, firstAsking = false) => {
    const integrationFor = vi.fn(async () => ({}) as never)
    const integrationKnown = vi.fn(() => settled as never)
    const integrationPending = vi.fn(() => firstAsking)
    const protocolRowOf = vi.fn((handle: string) => handle === HANDLE ? { identity } : undefined)
    const levelFor = sourceLevelOf(registry(), { integrationFor, integrationKnown, integrationPending }, protocolRowOf)
    return { levelFor, integrationFor, integrationKnown }
  }

  describe.each(Object.entries(FILED))('an integration that is %s', (_how, identity) => {
    it('is asked as an integration under the identity its row is filed under', async () => {
      const { levelFor, integrationFor, integrationKnown } = rig(identity, undefined)
      await levelFor(HANDLE, 1500)
      expect(integrationFor).toHaveBeenCalledWith(identity, 1500)
      expect(integrationKnown).toHaveBeenCalledWith(identity)
    })

    it.each([
      ['unjudged', undefined, false, 'not rated'],
      ['judged Level 3', { level: 3, by: 'Attila' }, false, { level: 3, by: 'Attila' }],
      ['judged Web3', { level: 4, by: 'Attila' }, false, { level: 4, by: 'Attila' }],
      ['judged Web3 though a later lookup is under way', { level: 4, by: 'Attila' }, true, { level: 4, by: 'Attila' }],
      ['not yet answered by the first provider', undefined, true, 'pending'],
      ['judged a level that is none of the four', { level: 5, by: 'Attila' }, false, 'not rated']
    ] as const)('answers the same for one that is %s', async (_state, settled, firstAsking, expected) => {
      expect(await rig(identity, settled, firstAsking).levelFor(HANDLE, 10)).toEqual(expected)
    })
  })

  it('answers pending first and the level once the provider has settled it', async () => {
    let settled: Settled
    let asking = true
    const protocolRowOf = (): { identity: typeof FILED.installed } => ({ identity: FILED.installed })
    const scores = { integrationFor: async () => ({}) as never, integrationKnown: () => settled as never, integrationPending: () => asking }
    const levelFor = sourceLevelOf({ integrations: undefined }, scores, protocolRowOf)
    expect(await levelFor(HANDLE, 10)).toBe('pending')
    settled = { level: 4, by: 'Attila' }
    asking = false
    expect(await levelFor(HANDLE, 10)).toEqual({ level: 4, by: 'Attila' })
  })

  it('answers not rated for a row nothing names to a provider, and does not read its handle in the registry', async () => {
    const { levelFor, integrationFor } = rig(undefined, { level: 4, by: 'Attila' })
    expect(await levelFor(HANDLE, 10)).toBe('not rated')
    expect(integrationFor).not.toHaveBeenCalled()
  })

  it('reads every other row in the registry', async () => {
    const { levelFor, integrationFor } = rig(FILED.installed, undefined)
    await levelFor(`${ROW}@ipfs`, 10)
    expect(integrationFor).toHaveBeenCalledWith(PINNED, 10)
  })
})

// The router names the node of a handle main does not hold `node:<handle>` (`nodeRowsOf`), and that row is rated as no row is only while no row of the registry or the load order can
// have that id: every id is `builtin:<name>`, `<origin>#<declaration id>` (an origin is a web origin or a local file's key, a declaration id has no colon) or `chrome-extension://<id>`.
describe('sourceLevelOf for the row of a node main no longer holds', () => {
  const GONE = 'node:n0123456789ab'

  it('rates it on no integration, though every row the registry and the load order hold is rated Level 4', async () => {
    const integrationFor = vi.fn(async () => ({}) as never)
    const scores = { integrationFor, integrationKnown: vi.fn(() => ({ level: 4, by: 'Attila' }) as never), integrationPending: vi.fn(() => false) }
    const levelFor = sourceLevelOf(registry(), scores)
    for (const row of [GONE, 'node:nunnamed', 'node:', 'node:https', 'node:owner']) expect(await levelFor(row, 10)).toBe('not rated')
    expect(integrationFor).not.toHaveBeenCalled()
    for (const row of [ROW, 'https', 'owner', 'builtin:ens']) expect(await levelFor(row, 10)).toEqual({ level: 4, by: 'Attila' })
  })

  it('names no row a registry can hold: a built-in id starts `builtin:`, an installed id is a web origin or a file key and a declaration id without a colon', () => {
    const rows = (input: Parameters<typeof add>[1]) => { const edit = add([], input); return edit.ok ? 'added' : edit.reason }
    const builtIn = (id: string): Parameters<typeof add>[1] => ({ builtIn: true, id, type: 'name-resolution', key: '.eth', name: 'A node', installedAt: 2 })
    expect(rows(builtIn('builtin:a-node'))).toBe('added')
    expect(rows(builtIn(GONE))).toBe('invalid-entry')
    expect(rows({ ...installed(resolverDeclaration('node:n0123456789ab', ['.eth']), '.eth') })).toBe('invalid-principal')
    expect(rows({ ...installed(resolverDeclaration('names', ['.eth']), '.eth', 'node://n0123456789ab') })).toBe('invalid-principal')
    expect(rows({ ...installed(resolverDeclaration('names', ['.eth']), '.eth') })).toBe('added')
  })
})
