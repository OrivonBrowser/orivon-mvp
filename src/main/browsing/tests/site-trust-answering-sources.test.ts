import { describe, expect, it, vi } from 'vitest'
import type { ProviderVerdict } from '../../../trust/score-provider.js'
import type { SourceCap } from '../../../trust/website-level.js'
import { answeredByNote, resolvedByNote, sourceCapNote } from '../../../trust/website-level.js'
import { shieldLabel } from '../../../renderer/web3-shield.js'
import type { NameEvidence } from '../../verifier/name-evidence.js'
import { buildSiteTrust, sourceCapOf, sourceCapOfAll, web3Score, withProviderVerdict } from '../site-trust.js'
import type { Home } from '../site-trust.js'

// A page whose name an integration answered with the address of its server is held to what the integrations that could have given the answer are rated at: the
// lowest of them, Level 2 for one nobody has rated, and pending while the first Web3 Score provider is still being asked about one.
const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'
const BOUND: Home = { binding: 'bound', domain: 'app.eth' }
const FIRST = { row: 'https://first.example#first', builtIn: false, name: 'First names' }
const SECOND = { row: 'https://second.example#second', builtIn: false, name: 'Second names' }

const judged = (level: number): ProviderVerdict => ({ status: 'judged', provider: { name: 'P', address: 'x' }, evaluation: { id: `cid:${CID}`, name: 'App', version: undefined, evaluated: '2026-10-05', trustlessity: { level, privacy: level === 4 }, summary: undefined, operations: [], connections: [], evidence: [], names: [] } })
const liveTrust = () => {
  const name: NameEvidence = { line: 'n', rows: [], loadedFrom: undefined, content: { source: 'live', cid: CID, pointersVerified: true }, nameProven: true }
  return buildSiteTrust('https://app.eth', null, false, undefined, undefined, 2_000, name)
}
const shown = (judgedLevel: number, sourceCap?: SourceCap) => withProviderVerdict(liveTrust(), judged(judgedLevel), { rule: 'home', home: BOUND }, undefined, sourceCap)
const ratings = (byRow: Readonly<Record<string, 1 | 2 | 3 | 4 | 'not rated' | 'pending'>>) => async (row: string) => {
  const rating = byRow[row] ?? 'not rated'
  return typeof rating === 'number' ? { level: rating, by: 'Orivon' } : rating
}

describe('a source that is still being asked about', () => {
  it('holds the page at Level 2, marked pending, and never says the source is not rated', async () => {
    const cap = await sourceCapOf(FIRST, async () => 'pending', 10)
    expect(cap).toEqual({ level: 2, source: 'First names', rated: false, pending: true })
    expect(shown(4, cap)).toMatchObject({ displayedLevel: 2, cappedBySource: true })
    expect(sourceCapNote(cap!)).not.toContain('not rated')
    expect(sourceCapNote(cap!)).toContain('First names')
  })

  it('asks the shield to ask again, with no word of a cap, until the first provider answered', async () => {
    const score = web3Score(shown(4, await sourceCapOf(FIRST, async () => 'pending', 10)))
    expect(score).toMatchObject({ level: 2, pending: true, unscored: true, cappedBy: undefined })
    expect(shieldLabel(score)).toContain('still checking with the Web3 Score provider')
    expect(shieldLabel(score)).not.toContain('capped')
  })

  it('asks again for nothing when the page is not above Level 2 anyway', async () => {
    expect(web3Score(shown(2, await sourceCapOf(FIRST, async () => 'pending', 10)))).toMatchObject({ level: 2, pending: false, cappedBy: undefined })
  })

  it('is no longer pending once the first provider answered, with a level or with nothing', async () => {
    expect(web3Score(shown(4, await sourceCapOf(FIRST, async () => ({ level: 4, by: 'Orivon' }), 10)))).toMatchObject({ level: 4, pending: false })
    expect(web3Score(shown(4, await sourceCapOf(FIRST, async () => 'not rated', 10)))).toMatchObject({ level: 2, pending: false, cappedBy: 'First names' })
  })
})

describe('sourceCapOfAll, what the integrations that could have answered lend together', () => {
  it('lends nothing when no integration is named', async () => {
    expect(await sourceCapOfAll([], ratings({}), 10)).toBeUndefined()
  })

  it('is the one integration\'s cap when one is named', async () => {
    expect(await sourceCapOfAll([FIRST], ratings({ [FIRST.row]: 3 }), 10)).toEqual({ level: 3, source: 'First names', rated: true, by: 'Orivon' })
  })

  it('is the lowest rating of several, naming each, and a rating of the highest never lifts it', async () => {
    const cap = await sourceCapOfAll([FIRST, SECOND], ratings({ [FIRST.row]: 4, [SECOND.row]: 3 }), 10)
    expect(cap).toEqual({ level: 3, source: 'First names and Second names', rated: true, by: 'Orivon' })
    expect(shown(4, cap)).toMatchObject({ displayedLevel: 3, cappedBySource: true })
  })

  it('is Level 2 and not rated when any one of them is not, whatever the others are rated at', async () => {
    const cap = await sourceCapOfAll([FIRST, SECOND], ratings({ [FIRST.row]: 4 }), 10)
    expect(cap).toEqual({ level: 2, source: 'First names and Second names', rated: false })
  })

  it('is pending while any one of them is still being asked about, and then holds the page at Level 2 at most', async () => {
    const cap = await sourceCapOfAll([FIRST, SECOND], ratings({ [FIRST.row]: 4, [SECOND.row]: 'pending' }), 10)
    expect(cap).toEqual({ level: 2, source: 'First names and Second names', rated: false, pending: true })
    expect(shown(4, cap)).toMatchObject({ displayedLevel: 2 })
  })

  it('is as low as the lowest rating when one of them is rated below Level 2', async () => {
    expect(await sourceCapOfAll([FIRST, SECOND], ratings({ [FIRST.row]: 1, [SECOND.row]: 'pending' }), 10)).toMatchObject({ level: 1, pending: true })
  })

  it('treats a provider that cannot be asked as not rated', async () => {
    const down = async (): Promise<never> => { throw new Error('down') }
    expect(await sourceCapOfAll([FIRST], down, 10)).toEqual({ level: 2, source: 'First names', rated: false })
    expect(await sourceCapOfAll([FIRST], undefined, 10)).toEqual({ level: 2, source: 'First names', rated: false })
  })
})

describe('sourceCapOfAll, for a row given twice', () => {
  it('asks the providers about it once, and names it once', async () => {
    const levelFor = vi.fn(async () => ({ level: 3 as const, by: 'Attila' }))
    const cap = await sourceCapOfAll([FIRST, SECOND, { row: FIRST.row, name: FIRST.name }], levelFor, 10)
    expect(levelFor).toHaveBeenCalledTimes(2)
    expect(cap).toEqual({ level: 3, source: 'First names and Second names', rated: true, by: 'Attila' })
  })
})

describe('sourceCapOfAll, when it names only the integrations that hold the page lowest', () => {
  it('names the one rated lowest and no other, so a resolver rated above the source that binds is not blamed', async () => {
    const cap = await sourceCapOfAll([FIRST, SECOND], ratings({ [FIRST.row]: 4, [SECOND.row]: 3 }), 10, 'lowest')
    expect(cap).toEqual({ level: 3, source: 'Second names', rated: true, by: 'Orivon' })
  })

  it('names an integration nobody rated alone, though the other is rated Level 4, and says it is not rated', async () => {
    const cap = await sourceCapOfAll([FIRST, SECOND], ratings({ [FIRST.row]: 4 }), 10, 'lowest')
    expect(cap).toEqual({ level: 2, source: 'Second names', rated: false })
  })

  it('names both, and says there are several, when they are rated alike', async () => {
    const cap = await sourceCapOfAll([FIRST, SECOND], ratings({ [FIRST.row]: 3, [SECOND.row]: 3 }), 10, 'lowest')
    expect(cap).toEqual({ level: 3, source: 'First names and Second names', rated: true, by: 'Orivon', plural: true })
  })

  it('is pending only when an integration it names is, and names that one', async () => {
    expect(await sourceCapOfAll([FIRST, SECOND], ratings({ [FIRST.row]: 4, [SECOND.row]: 'pending' }), 10, 'lowest')).toEqual({ level: 2, source: 'Second names', rated: false, pending: true })
    expect(await sourceCapOfAll([FIRST, SECOND], ratings({ [FIRST.row]: 1, [SECOND.row]: 'pending' }), 10, 'lowest')).toEqual({ level: 1, source: 'First names', rated: true, by: 'Orivon' })
  })

  it('still names each when it is not asked to name the lowest', async () => {
    const cap = await sourceCapOfAll([FIRST, SECOND], ratings({ [FIRST.row]: 4, [SECOND.row]: 3 }), 10)
    expect(cap).toMatchObject({ level: 3, source: 'First names and Second names' })
    expect(cap).not.toHaveProperty('plural')
  })
})

describe('resolvedByNote, the sentence that names the resolver that chose a record', () => {
  it('names the resolver, says it chose the record the files were loaded from, and claims no address and no certificate', () => {
    const note = resolvedByNote('First names')
    expect(note).toContain('resolved by First names')
    expect(note).toContain('chose the record')
    expect(note).not.toContain('address')
    expect(note).not.toContain('certificate')
  })
})

describe('answeredByNote, the sentence that names who sent a name to a server', () => {
  it('names the integration, and says the internet\'s DNS did not answer and the site\'s own certificate was checked', () => {
    const note = answeredByNote(['First names'], true)
    expect(note).toContain('by First names,')
    expect(note).toContain('not by the internet\'s DNS')
    expect(note).toContain('certificate')
  })

  it('says it was one of several when the answer does not say which', () => {
    expect(answeredByNote(['First names', 'Second names'], true)).toContain('by one of First names, Second names,')
  })

  it('does not say a certificate was checked for a page that came over plain http', () => {
    const note = answeredByNote(['First names'], false)
    expect(note).not.toContain('certificate')
    expect(note).toContain('plain http')
  })
})
