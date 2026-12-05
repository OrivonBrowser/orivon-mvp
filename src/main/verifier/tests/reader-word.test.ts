import { describe, expect, it } from 'vitest'
import type { SourceLevelFor, SourceRating } from '../../browsing/site-trust.js'
import { readerWordCounts } from '../reader-word.js'

const ROW = 'https://reader.example#ipfs@ipfs'
const ratedAs = (rating: SourceRating): SourceLevelFor => async () => rating

describe('whether a reader\'s word counts as the check of the bytes it served', () => {
  it('counts for a reader nobody has rated, one still being asked about, and a check of the ratings that fails', async () => {
    expect(await readerWordCounts(ROW, ratedAs('not rated'))).toBe(true)
    expect(await readerWordCounts(ROW, ratedAs('pending'))).toBe(true)
    expect(await readerWordCounts(ROW, async () => { throw new Error('the provider is down') })).toBe(true)
    expect(await readerWordCounts(ROW, undefined)).toBe(true)
  })

  it('counts for a reader rated Level 2 or above, and not for one rated Level 1', async () => {
    for (const level of [2, 3, 4] as const) expect(await readerWordCounts(ROW, ratedAs({ level, by: 'a provider' })), `Level ${String(level)}`).toBe(true)
    expect(await readerWordCounts(ROW, ratedAs({ level: 1, by: 'a provider' }))).toBe(false)
  })

  it('asks for the row it is given, within the wait it is given, and is decided by the rating alone', async () => {
    const seen: Array<[string, number]> = []
    const levelFor: SourceLevelFor = async (row, waitMs) => { seen.push([row, waitMs]); return { level: 1, by: 'a provider' } }
    expect(await readerWordCounts('builtin:any-row', levelFor, 250)).toBe(false)
    expect(await readerWordCounts('https://other.example#d@bzz', levelFor)).toBe(false)
    expect(seen).toEqual([['builtin:any-row', 250], ['https://other.example#d@bzz', 3000]])
  })

  it('reads the rating at each call, so a reader that moves to Level 1 stops counting', async () => {
    let rating: SourceRating = { level: 4, by: 'a provider' }
    const levelFor: SourceLevelFor = async () => rating
    expect(await readerWordCounts(ROW, levelFor)).toBe(true)
    rating = { level: 1, by: 'a provider' }
    expect(await readerWordCounts(ROW, levelFor)).toBe(false)
  })
})
