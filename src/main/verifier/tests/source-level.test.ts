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
    expect(await sourceLevelOf({ standards: { connectionLevels: { refresh } as never } })('https://pinning.example#gateway@ipfs', 1500)).toBe(rating)
    expect(refresh).toHaveBeenCalledWith('https://pinning.example#gateway', 1500)
  })

  it('answers not rated while the standards are not up', async () => {
    expect(await sourceLevelOf({ standards: undefined })('https://pinning.example#gateway', 0)).toBe('not rated')
  })
})

describe('sourceLevelOf while the Web3 Score providers are still asked', () => {
  const row = 'https://pinning.example#gateway'
  const levels = (settled: unknown, pending: boolean) => ({ refresh: vi.fn(async () => settled), pending: vi.fn(() => pending) })

  it('answers pending for an integration nobody rated yet and the first provider has yet to answer about', async () => {
    const connectionLevels = levels('not rated', true)
    expect(await sourceLevelOf({ standards: { connectionLevels: connectionLevels as never } })(row, 1500)).toBe('pending')
    expect(connectionLevels.pending).toHaveBeenCalledWith(row)
  })

  it('answers not rated once the first provider answered with nothing', async () => {
    expect(await sourceLevelOf({ standards: { connectionLevels: levels('not rated', false) as never } })(row, 1500)).toBe('not rated')
  })

  it('answers the rating when there is one, whatever the first provider has yet to say', async () => {
    const rating = { level: 3, by: 'Attila' }
    expect(await sourceLevelOf({ standards: { connectionLevels: levels(rating, true) as never } })(row, 1500)).toBe(rating)
  })

  it('asks about the integration behind the row, without the record type its declaration listed it under', async () => {
    const connectionLevels = levels('not rated', true)
    await sourceLevelOf({ standards: { connectionLevels: connectionLevels as never } })(`${row}@ipfs`, 1500)
    expect(connectionLevels.pending).toHaveBeenCalledWith(row)
  })
})
