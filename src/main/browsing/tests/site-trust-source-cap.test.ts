import { describe, expect, it, vi } from 'vitest'
import { UNREPLIED_ROW } from '../../../protocols/verifier-host/protocol.js'
import type { ProviderVerdict } from '../../../trust/score-provider.js'
import type { SourceCap } from '../../../trust/website-level.js'
import { sourceCapNote } from '../../../trust/website-level.js'
import { buildSiteTrust, sourceCapOf, web3Score, withProviderVerdict } from '../site-trust.js'
import type { Home } from '../site-trust.js'
import type { NameEvidence } from '../../verifier/name-evidence.js'
import { shieldLabel } from '../../../renderer/web3-shield.js'

// A page shows no more trust than its source has: the lower of its own level and the level its source is rated at, or Level 2 when nobody has rated
// it. A source Orivon ships and one an installed integration brought are held to the same rule: only the row they are filed under differs.
const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'
const BOUND: Home = { binding: 'bound', domain: 'app.eth' }

const judged = (level: number): ProviderVerdict => ({ status: 'judged', provider: { name: 'P', address: 'x' }, evaluation: { id: `cid:${CID}`, name: 'App', version: undefined, evaluated: '2026-10-05', trustlessity: { level, privacy: level === 4 }, summary: undefined, operations: [], connections: [], evidence: [], names: [] } })
const liveTrust = () => {
  const name: NameEvidence = { line: 'n', rows: [], loadedFrom: undefined, content: { source: 'live', cid: CID, pointersVerified: true }, nameProven: true }
  return buildSiteTrust('https://app.eth', null, false, undefined, undefined, 2_000, name)
}
const cap = (level: 1 | 2 | 3 | 4, rated = true): SourceCap => ({ level, source: 'IPFS Example mirror', rated, ...(rated ? { by: 'Orivon' } : {}) })
const shown = (judgedLevel: number, sourceCap?: SourceCap) => withProviderVerdict(liveTrust(), judged(judgedLevel), { rule: 'home', home: BOUND }, undefined, sourceCap)

describe('the level a page shows through a source', () => {
  it.each([
    // [what the provider judged the page, what its source is rated, what is shown]
    [4, undefined, 4],
    [4, 4, 4],
    [4, 3, 3],
    [4, 2, 2],
    [3, 2, 2],
    [3, 4, 3],
    [2, 1, 1],
    [2, 2, 2]
  ] as const)('judged Level %s through a source rated %s shows Level %s', (judgedLevel, rated, expected) => {
    const trust = shown(judgedLevel, rated === undefined ? undefined : cap(rated))
    expect(trust.displayedLevel).toBe(expected)
  })

  it('says a cap lowered the level only when it did', () => {
    expect(shown(4, cap(2))).toMatchObject({ displayedLevel: 2, cappedBySource: true })
    expect(shown(4, cap(4))).toMatchObject({ displayedLevel: 4, cappedBySource: false })
    expect(shown(4)).toMatchObject({ displayedLevel: 4, cappedBySource: false, sourceCap: undefined })
    expect(shown(2, cap(2))).toMatchObject({ displayedLevel: 2, cappedBySource: false })
  })

  it('passes the cap to the shield, which names the source behind it', () => {
    const score = web3Score(shown(4, cap(2)))
    expect(score).toMatchObject({ level: 2, cappedBy: 'IPFS Example mirror' })
    expect(shieldLabel(score)).toContain('capped by its source')
    expect(shieldLabel(web3Score(shown(4)))).not.toContain('capped')
  })

  it('leaves a developer override above every cap', () => {
    const trust = withProviderVerdict({ ...liveTrust(), levelOverride: 4 }, judged(4), { rule: 'home', home: BOUND }, undefined, cap(1))
    expect(trust.displayedLevel).toBe(4)
  })

  it('words the cap with the source and its rating', () => {
    expect(sourceCapNote(cap(2))).toBe('Capped at Level 2: loaded through IPFS Example mirror, which is rated Level 2.')
    expect(sourceCapNote(cap(2, false))).toBe('Capped at Level 2: loaded through IPFS Example mirror, which is not rated by any Web3 Score provider.')
  })
})

const SOURCES = [
  ['an installed source', { row: 'https://mirror.example#mirror', name: 'IPFS Example mirror' }],
  ['a source Orivon ships', { row: 'ipfs-gateways', name: 'IPFS Public gateways' }]
] as const

describe.each(SOURCES)('sourceCapOf, what %s lends', (_, source) => {
  const rated = async (level: 1 | 2 | 3 | 4) => async () => ({ level, by: 'Orivon' })

  it('lends nothing to a page no source loaded', async () => {
    expect(await sourceCapOf(undefined, await rated(1), 10)).toBeUndefined()
  })

  it('lends the level a provider rated it at', async () => {
    expect(await sourceCapOf(source, await rated(3), 10)).toEqual({ level: 3, source: source.name, rated: true, by: 'Orivon' })
  })

  it('lends the whole level of a page when it is rated Level 4', async () => {
    const cap = await sourceCapOf(source, await rated(4), 10)
    expect(cap).toEqual({ level: 4, source: source.name, rated: true, by: 'Orivon' })
    expect(shown(4, cap)).toMatchObject({ displayedLevel: 4, cappedBySource: false })
  })

  it('lends no more than Level 2 when nobody rated it, or the providers cannot be asked', async () => {
    const unrated = { level: 2, source: source.name, rated: false }
    expect(await sourceCapOf(source, async () => 'not rated', 10)).toEqual(unrated)
    expect(await sourceCapOf(source, async () => { throw new Error('down') }, 10)).toEqual(unrated)
    expect(await sourceCapOf(source, undefined, 10)).toEqual(unrated)
    expect(shown(4, unrated as SourceCap)).toMatchObject({ displayedLevel: 2, cappedBySource: true })
  })
})

describe.each(SOURCES)('sourceCapOf, while the providers are still asked about %s', (_, source) => {
  const asking = async () => 'pending' as const
  const unrated = { level: 2, source: source.name, rated: false }

  it('holds the page at Level 2, marked pending, and never says the source is not rated', async () => {
    const cap = await sourceCapOf(source, asking, 10)
    expect(cap).toEqual({ ...unrated, pending: true })
    expect(shown(4, cap)).toMatchObject({ displayedLevel: 2, cappedBySource: true })
    expect(sourceCapNote(cap!)).not.toContain('not rated')
    expect(sourceCapNote(cap!)).toContain(source.name)
  })

  it('asks the shield to ask again, with no word of a cap, until the first provider answered', async () => {
    const score = web3Score(shown(4, await sourceCapOf(source, asking, 10)))
    expect(score).toMatchObject({ level: 2, pending: true, unscored: true, cappedBy: undefined })
    expect(shieldLabel(score)).toContain('still checking with the Web3 Score provider')
    expect(shieldLabel(score)).not.toContain('capped')
  })

  it('shows the page\'s whole level, and no longer asks again, once the source is rated Level 4', async () => {
    const trust = shown(4, await sourceCapOf(source, async () => ({ level: 4, by: 'Orivon' }), 10))
    expect(trust).toMatchObject({ displayedLevel: 4, cappedBySource: false })
    expect(web3Score(trust)).toMatchObject({ level: 4, pending: false, cappedBy: undefined })
  })

  it('holds the page at Level 2, no longer pending, once the first provider answered with nothing', async () => {
    const cap = await sourceCapOf(source, async () => 'not rated', 10)
    expect(cap).toEqual(unrated)
    expect(web3Score(shown(4, cap))).toMatchObject({ level: 2, pending: false, cappedBy: source.name })
  })

  it('asks again for nothing when the page is not above Level 2 anyway', async () => {
    expect(web3Score(shown(2, await sourceCapOf(source, asking, 10)))).toMatchObject({ level: 2, pending: false, cappedBy: undefined })
  })
})

describe('sourceCapOf, the row nobody can check', () => {
  it('lends no more than Level 1 and asks no provider, since no rating of a row applies to a record main could not tie to one', async () => {
    const asked = vi.fn(async () => ({ level: 4 as const, by: 'Orivon' }))
    const cap = await sourceCapOf({ row: UNREPLIED_ROW, name: 'a name resolver this browser cannot check' }, asked, 10)
    expect(cap).toEqual({ level: 1, source: 'a name resolver this browser cannot check', rated: false })
    expect(asked).not.toHaveBeenCalled()
    expect(shown(4, cap)).toMatchObject({ displayedLevel: 1, cappedBySource: true })
  })
})
