import { describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import type { IntegrationIdentity } from '../../../trust/integration-subject.js'
import type { SourceLevelFor, SourceRating } from '../../browsing/site-trust.js'
import { ORIGIN, grantFor, installed, seeded } from '../../integrations/tests/support.js'
import type { SiteProvenance } from '../../../protocols/verifier-host/protocol.js'
import { answerReaderWord, checkerWordCounts, readerCountsOf, readerWordCounts, useReaderWordRule } from '../reader-word.js'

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

  it('answers a question asked for Site info from the rating the providers last settled, without waiting for them, and waits only when none was settled', async () => {
    const seen: number[] = []
    const settledAt = (rating: SourceRating): SourceLevelFor => async (_row, waitMs) => { seen.push(waitMs); return waitMs === 0 ? rating : { level: 4, by: 'a provider that answered late' } }
    expect(await readerWordCounts(ROW, settledAt({ level: 1, by: 'a provider' }), 3000, true)).toBe(false)
    expect(seen).toEqual([0])
    seen.length = 0
    expect(await readerWordCounts(ROW, settledAt({ level: 3, by: 'a provider' }), 3000, true)).toBe(true)
    expect(seen).toEqual([0])
    seen.length = 0
    expect(await readerWordCounts(ROW, settledAt('pending'), 3000, true)).toBe(true)
    expect(seen).toEqual([0, 3000])
    seen.length = 0
    expect(await readerWordCounts(ROW, settledAt({ level: 1, by: 'a provider' }), 3000)).toBe(true)
    expect(seen).toEqual([3000])
  })

  it('reads the rating at each call, so a reader that moves to Level 1 stops counting', async () => {
    let rating: SourceRating = { level: 4, by: 'a provider' }
    const levelFor: SourceLevelFor = async () => rating
    expect(await readerWordCounts(ROW, levelFor)).toBe(true)
    rating = { level: 1, by: 'a provider' }
    expect(await readerWordCounts(ROW, levelFor)).toBe(false)
  })
})

describe('the answer main gives the host when it asks whether a reader\'s word counts', () => {
  it('says what the rule says, for the id and the row asked', async () => {
    const counts = vi.fn(async (row: string) => row === ROW)
    expect(await answerReaderWord(counts, 4, ROW)).toEqual({ type: 'reader-word-answer', id: 4, row: ROW, counts: true })
    expect(await answerReaderWord(counts, 5, 'another-row')).toEqual({ type: 'reader-word-answer', id: 5, row: 'another-row', counts: false })
    expect(counts.mock.calls).toEqual([[ROW], ['another-row']])
  })

  it('says it does not count when no rule was given or the rule failed', async () => {
    expect(await answerReaderWord(undefined, 1, ROW)).toEqual({ type: 'reader-word-answer', id: 1, row: ROW, counts: false })
    expect(await answerReaderWord(async () => { throw new Error('the registry is gone') }, 2, ROW)).toEqual({ type: 'reader-word-answer', id: 2, row: ROW, counts: false })
  })
})

describe('a third-party reader of Swarm content, the only fence being its rating', () => {
  // The protocol brings a load row of the `bzz` type and declares `bzz` its identity: the host hashes no byte of what it serves, so what the providers say of it is what limits it.
  const SWARMER: Integration = { type: 'protocol', id: 'swarmer', name: 'SWARMER', schemes: ['swarmer'], identity: 'bzz' } as Integration
  const BUNDLE = `sha256:${'cd'.repeat(32)}`
  const BZZ_ROW = `${ORIGIN}#swarmer@bzz`
  const rows = seeded(installed(SWARMER, 'swarmer'))
  const world = (settled: { level: number, by: string } | undefined) => ({
    ctx: { integrations: { entries: () => rows, revocationOf: () => undefined, onChange: () => () => {}, grants: { get: (principal: string): IntegrationGrant | undefined => principal.includes('swarmer') ? grantFor(SWARMER, ORIGIN, { bundleHash: BUNDLE }) : undefined, onChange: () => () => {} } } },
    scores: { integrationFor: vi.fn(async () => ({}) as never), integrationKnown: vi.fn((_identity: IntegrationIdentity) => settled as never), integrationPending: vi.fn(() => false) }
  })

  it('does not count when it is rated Level 1', async () => {
    const { ctx, scores } = world({ level: 1, by: 'Attila' })
    expect(await readerCountsOf(ctx, scores)(BZZ_ROW)).toBe(false)
  })

  it('counts when it is rated Level 2 or above, and when nobody has rated it', async () => {
    for (const level of [2, 3, 4]) expect(await readerCountsOf(world({ level, by: 'Attila' }).ctx, world({ level, by: 'Attila' }).scores)(BZZ_ROW), `Level ${String(level)}`).toBe(true)
    const { ctx, scores } = world(undefined)
    expect(await readerCountsOf(ctx, scores)(BZZ_ROW)).toBe(true)
  })
})

describe('whether the word of the reader behind a page counts, asked of the page\'s own load', () => {
  const served = (checkedBy: { id: string, name: string } | undefined): SiteProvenance => ({
    host: 'x.ipfs.orivon', resolver: 'pclaim000001', pointers: [], ddoc: { status: 'unchecked', refusals: [] }, mountedAt: 1,
    servedFrom: { source: 'pclaim000001', checks: checkedBy === undefined ? 'unchecked' : 'verified', ...(checkedBy === undefined ? {} : { checkedBy }) }
  })

  it('asks the rule for the reader that checked the bytes, and counts a page no reader\'s word was relied on for', async () => {
    useReaderWordRule(async (row) => row !== ROW)
    expect(await checkerWordCounts(served({ id: ROW, name: 'Reader' }))).toBe(false)
    expect(await checkerWordCounts(served({ id: 'another-row', name: 'Other' }))).toBe(true)
    expect(await checkerWordCounts(served(undefined))).toBe(true)
  })
})
