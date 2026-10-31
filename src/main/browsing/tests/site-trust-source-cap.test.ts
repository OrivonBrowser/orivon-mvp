import { describe, expect, it } from 'vitest'
import type { ProviderVerdict } from '../../../trust/score-provider.js'
import type { SourceCap } from '../../../trust/website-level.js'
import { sourceCapNote } from '../../../trust/website-level.js'
import { buildSiteTrust, sourceCapOf, web3Score, withProviderVerdict } from '../site-trust.js'
import type { Home } from '../site-trust.js'
import type { NameEvidence } from '../../verifier/name-evidence.js'
import { shieldLabel } from '../../../renderer/web3-shield.js'

// A page shows no more trust than its source has: the lower of its own level and the level its source is rated at. A source Orivon ships
// lends whatever the page has; one an installed integration brought lends its own rating, or Level 2 when nobody has rated it.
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

describe('sourceCapOf, what a source lends', () => {
  const installed = { row: 'https://mirror.example#mirror', builtIn: false, name: 'IPFS Example mirror' }
  const rated = async (level: 1 | 2 | 3 | 4) => async () => ({ level, by: 'Orivon' })

  it('lends the whole level of a source Orivon ships, and of a page no source loaded', async () => {
    expect(await sourceCapOf({ ...installed, builtIn: true }, await rated(1), 10)).toBeUndefined()
    expect(await sourceCapOf(undefined, await rated(1), 10)).toBeUndefined()
  })

  it('lends the rating of an installed source', async () => {
    expect(await sourceCapOf(installed, await rated(3), 10)).toEqual({ level: 3, source: 'IPFS Example mirror', rated: true, by: 'Orivon' })
  })

  it('lends no more than Level 2 when nobody rated it, or the providers cannot be asked', async () => {
    const unrated = { level: 2, source: 'IPFS Example mirror', rated: false }
    expect(await sourceCapOf(installed, async () => 'not rated', 10)).toEqual(unrated)
    expect(await sourceCapOf(installed, async () => { throw new Error('down') }, 10)).toEqual(unrated)
    expect(await sourceCapOf(installed, undefined, 10)).toEqual(unrated)
  })
})
