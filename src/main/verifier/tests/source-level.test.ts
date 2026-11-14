import { describe, expect, it, vi } from 'vitest'
import { entryIdOfRow, sourceLevelOf } from '../source-level.js'

describe('entryIdOfRow', () => {
  it.each([
    ['https://pinning.example#gateway', 'https://pinning.example#gateway'],
    ['https://pinning.example#gateway@ipfs', 'https://pinning.example#gateway'],
    ['https://pinning.example#gateway@bzz', 'https://pinning.example#gateway'],
    ['ipfs-node', 'ipfs-node']
  ])('reads the integration behind %s', (row, entry) => {
    expect(entryIdOfRow(row)).toBe(entry)
  })
})

describe('sourceLevelOf', () => {
  const rating = { level: 3 } as never

  it('asks the Web3 Score providers about the integration behind the row, waiting as long as it was told', async () => {
    const refresh = vi.fn(async () => rating)
    expect(await sourceLevelOf({ standards: { connectionLevels: { refresh } as never } }, undefined)('https://pinning.example#gateway@ipfs', 1500)).toBe(rating)
    expect(refresh).toHaveBeenCalledWith('https://pinning.example#gateway', 1500)
  })

  it('answers not rated while the standards are not up', async () => {
    expect(await sourceLevelOf({ standards: undefined }, undefined)('https://pinning.example#gateway', 0)).toBe('not rated')
  })
})

describe('sourceLevelOf for a row Orivon ships', () => {
  const asked = (known: { level: number, by: string } | undefined, firstAsking = false) => {
    const integrationFor = vi.fn(async () => ({}) as never)
    const integrationKnown = vi.fn(() => known as never)
    const integrationPending = vi.fn(() => firstAsking)
    const refresh = vi.fn(async () => 'not rated' as const)
    const levelFor = sourceLevelOf({ standards: { connectionLevels: { refresh } as never } }, { integrationFor, integrationKnown, integrationPending })
    return { levelFor, integrationFor, integrationKnown, integrationPending, refresh }
  }

  it('asks for the verdict on the integration filed under the row, as the registry names it, waiting as long as it was told', async () => {
    const { levelFor, integrationFor, integrationKnown, refresh } = asked({ level: 3, by: 'Attila' })
    expect(await levelFor('ipfs-gateways', 1500)).toEqual({ level: 3, by: 'Attila' })
    expect(integrationFor).toHaveBeenCalledWith({ kind: 'builtin', rowId: 'builtin:load-ipfs-gateways' }, 1500)
    expect(integrationKnown).toHaveBeenCalledWith({ kind: 'builtin', rowId: 'builtin:load-ipfs-gateways' })
    expect(refresh).not.toHaveBeenCalled()
  })

  it.each(['owner', 'ipfs-node', 'swarm-node', 'ethfs', 'ipfs-gateways', 'web3', 'https', 'http'])('files the %s row under the id of its registry row', async (row) => {
    const { levelFor, integrationFor } = asked({ level: 4, by: 'Attila' })
    await levelFor(row, 10)
    expect(integrationFor).toHaveBeenCalledWith({ kind: 'builtin', rowId: `builtin:load-${row}` }, 10)
  })

  it('answers not rated for a row no provider judged', async () => {
    expect(await asked(undefined).levelFor('ipfs-node', 10)).toBe('not rated')
  })

  it('answers pending while the first provider in the order has yet to answer for the row', async () => {
    const { levelFor, integrationPending } = asked(undefined, true)
    expect(await levelFor('ipfs-node', 10)).toBe('pending')
    expect(integrationPending).toHaveBeenCalledWith({ kind: 'builtin', rowId: 'builtin:load-ipfs-node' })
  })

  it('answers the level the providers settled, though a later lookup of the row is under way', async () => {
    expect(await asked({ level: 4, by: 'Attila' }, true).levelFor('ipfs-node', 10)).toEqual({ level: 4, by: 'Attila' })
  })

  it('answers not rated for a level that is not one of the four', async () => {
    expect(await asked({ level: 5, by: 'Attila' }).levelFor('ipfs-node', 10)).toBe('not rated')
  })

  it('answers not rated while the scores are not up', async () => {
    expect(await sourceLevelOf({ standards: undefined }, undefined)('ipfs-node', 0)).toBe('not rated')
  })
})

describe('sourceLevelOf for a row of the registry that Orivon ships and the load order does not name', () => {
  const asked = (known: { level: number, by: string } | undefined, firstAsking = false) => {
    const integrationFor = vi.fn(async () => ({}) as never)
    const integrationKnown = vi.fn(() => known as never)
    const integrationPending = vi.fn(() => firstAsking)
    const refresh = vi.fn(async () => 'not rated' as const)
    const levelFor = sourceLevelOf({ standards: { connectionLevels: { refresh, pending: () => false } as never } }, { integrationFor, integrationKnown, integrationPending })
    return { levelFor, integrationFor, integrationKnown, refresh }
  }

  it.each([
    ['the host\'s own ENS resolver', 'builtin:ens', 'builtin:ens'],
    ['a standard', 'builtin:std-ETH_0_1', 'builtin:std-ETH_0_1']
  ])('files %s under the id of its own row, as a row of the load order is, and asks the standards nothing', async (_what, row, filed) => {
    const { levelFor, integrationFor, integrationKnown, refresh } = asked({ level: 4, by: 'Attila' })
    expect(await levelFor(row, 1500)).toEqual({ level: 4, by: 'Attila' })
    expect(integrationFor).toHaveBeenCalledWith({ kind: 'builtin', rowId: filed }, 1500)
    expect(integrationKnown).toHaveBeenCalledWith({ kind: 'builtin', rowId: filed })
    expect(refresh).not.toHaveBeenCalled()
  })

  it('answers not rated for a row no provider judged, and pending while the first provider is still being asked, as for any row', async () => {
    expect(await asked(undefined).levelFor('builtin:ens', 10)).toBe('not rated')
    expect(await asked(undefined, true).levelFor('builtin:ens', 10)).toBe('pending')
  })

  it('leaves a row an installed integration brought to the standards', async () => {
    const { levelFor, integrationFor, refresh } = asked({ level: 4, by: 'Attila' })
    await levelFor('https://names.example#names', 10)
    expect(integrationFor).not.toHaveBeenCalled()
    expect(refresh).toHaveBeenCalledWith('https://names.example#names', 10)
  })
})

describe('sourceLevelOf for the row of a claimed scheme', () => {
  const HANDLE = 'p0123456789ab'
  const BUNDLE = `sha256:${'a'.repeat(64)}`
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
    const refresh = vi.fn(async () => 'not rated' as const)
    const protocolRowOf = vi.fn((handle: string) => handle === HANDLE ? { identity } : undefined)
    const levelFor = sourceLevelOf({ standards: { connectionLevels: { refresh, pending: () => false } as never } }, { integrationFor, integrationKnown, integrationPending }, protocolRowOf)
    return { levelFor, integrationFor, integrationKnown, refresh }
  }

  describe.each(Object.entries(FILED))('an integration that is %s', (_how, identity) => {
    it('is asked as an integration under the identity its row is filed under, and asks the standards nothing', async () => {
      const { levelFor, integrationFor, integrationKnown, refresh } = rig(identity, undefined)
      await levelFor(HANDLE, 1500)
      expect(integrationFor).toHaveBeenCalledWith(identity, 1500)
      expect(integrationKnown).toHaveBeenCalledWith(identity)
      expect(refresh).not.toHaveBeenCalled()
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
    const levelFor = sourceLevelOf({ standards: undefined }, scores, protocolRowOf)
    expect(await levelFor(HANDLE, 10)).toBe('pending')
    settled = { level: 4, by: 'Attila' }
    asking = false
    expect(await levelFor(HANDLE, 10)).toEqual({ level: 4, by: 'Attila' })
  })

  it('answers not rated for a row nothing names to a provider, and does not hand its handle to the standards', async () => {
    const { levelFor, integrationFor, refresh } = rig(undefined, { level: 4, by: 'Attila' })
    expect(await levelFor(HANDLE, 10)).toBe('not rated')
    expect(integrationFor).not.toHaveBeenCalled()
    expect(refresh).not.toHaveBeenCalled()
  })

  it('leaves every other row to the standards', async () => {
    const { levelFor, refresh } = rig(FILED.installed, undefined)
    await levelFor('https://pinning.example#gateway@ipfs', 10)
    expect(refresh).toHaveBeenCalledWith('https://pinning.example#gateway', 10)
  })
})

describe('sourceLevelOf while the Web3 Score providers are still asked', () => {
  const row = 'https://pinning.example#gateway'
  const levels = (settled: unknown, pending: boolean) => ({ refresh: vi.fn(async () => settled), pending: vi.fn(() => pending) })

  it('answers pending for an integration nobody rated yet and the first provider has yet to answer about', async () => {
    const connectionLevels = levels('not rated', true)
    expect(await sourceLevelOf({ standards: { connectionLevels: connectionLevels as never } }, undefined)(row, 1500)).toBe('pending')
    expect(connectionLevels.pending).toHaveBeenCalledWith(row)
  })

  it('answers not rated once the first provider answered with nothing', async () => {
    expect(await sourceLevelOf({ standards: { connectionLevels: levels('not rated', false) as never } }, undefined)(row, 1500)).toBe('not rated')
  })

  it('answers the rating when there is one, whatever the first provider has yet to say', async () => {
    const rating = { level: 3, by: 'Attila' }
    expect(await sourceLevelOf({ standards: { connectionLevels: levels(rating, true) as never } }, undefined)(row, 1500)).toBe(rating)
  })

  it('asks about the integration behind the row, without the record type its declaration listed it under', async () => {
    const connectionLevels = levels('not rated', true)
    await sourceLevelOf({ standards: { connectionLevels: connectionLevels as never } }, undefined)(`${row}@ipfs`, 1500)
    expect(connectionLevels.pending).toHaveBeenCalledWith(row)
  })
})
