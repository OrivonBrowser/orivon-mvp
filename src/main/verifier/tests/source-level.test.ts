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

  it.each(['owner', 'ipfs-node', 'swarm-node', 'ethfs', 'ipfs-gateways', 'https', 'http'])('files the %s row under the id of its registry row', async (row) => {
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
