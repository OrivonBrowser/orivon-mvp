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
