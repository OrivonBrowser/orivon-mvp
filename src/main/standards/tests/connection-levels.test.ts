import { describe, expect, it } from 'vitest'
import { integrationIdOf } from '../../../trust/integration-subject.js'
import type { IntegrationIdentity } from '../../../trust/integration-subject.js'
import { createConnectionLevels } from '../connection-levels.js'
import type { ConnectionRating, ConnectionSource } from '../connection-levels.js'

/** The integration the installed providers below are, as the score providers file it. */
const PINNED: IntegrationIdentity = { kind: 'pinned', bundleHash: 'sha256:' + 'ab'.repeat(32), declarationId: 'node' }
const PINNED_ID = integrationIdOf(PINNED) ?? ''
const idOf = (identity: IntegrationIdentity): string => integrationIdOf(identity) ?? ''

describe('the connection levels', () => {
  it('rates a provider only when someone rated it, and says "not rated" otherwise', () => {
    const levels = createConnectionLevels()
    expect(levels.levelOf('helios')).toBe('not rated')
    levels.rate('helios', { level: 2, by: 'Orivon' })
    expect(levels.levelOf('helios')).toEqual({ level: 2, by: 'Orivon' })
    expect(levels.levelOf('someone-else')).toBe('not rated')
  })

  it('replaces a rating and forgets one', () => {
    const levels = createConnectionLevels()
    levels.rate('node', { level: 3, by: 'Orivon' })
    levels.rate('node', { level: 1, by: 'Attila' })
    expect(levels.levelOf('node')).toEqual({ level: 1, by: 'Attila' })
    levels.forget('node')
    expect(levels.levelOf('node')).toBe('not rated')
  })

  it('refuses a level outside 1 to 4 and a rater with no name, keeping what was there', () => {
    const levels = createConnectionLevels()
    levels.rate('node', { level: 3, by: 'Orivon' })
    for (const bad of [0, 5, 2.5, Number.NaN, '3']) {
      expect(() => { levels.rate('node', { level: bad as never, by: 'x' }) }).toThrow('level')
    }
    expect(() => { levels.rate('node', { level: 2, by: '' }) }).toThrow('rater')
    expect(levels.levelOf('node')).toEqual({ level: 3, by: 'Orivon' })
  })

  it('hands out a copy of a rating', () => {
    const levels = createConnectionLevels()
    const given = { level: 2 as const, by: 'Orivon' }
    levels.rate('node', given)
    const read = levels.levelOf('node') as { level: number, by: string }
    read.level = 4
    ;(given as { level: number }).level = 4
    expect(levels.levelOf('node')).toEqual({ level: 2, by: 'Orivon' })
  })

  it('does not answer for a name that only the object prototype has', () => {
    expect(createConnectionLevels().levelOf('constructor')).toBe('not rated')
    expect(createConnectionLevels().levelOf('__proto__')).toBe('not rated')
  })
})

describe('the connection levels of installed providers', () => {
  const ATTILA: ConnectionRating = { level: 1, by: 'Attila' }

  /** A score source whose providers rate `rated` (by the id each integration is filed under) once asked, and know the integration of each installed provider in `pinned`. */
  function sourced (pinned: Record<string, IntegrationIdentity>, rated: Record<string, ConnectionRating>) {
    const settled = new Map<string, ConnectionRating>()
    const asked: Array<{ id: string, waitMs: number | undefined }> = []
    const source: ConnectionSource = {
      identityOf: (providerId) => Object.hasOwn(pinned, providerId) ? pinned[providerId] : undefined,
      ask: async (identity, waitMs) => {
        const id = idOf(identity)
        asked.push({ id, waitMs })
        const answer = rated[id]
        if (answer !== undefined) settled.set(id, answer)
      },
      known: (identity) => settled.get(idOf(identity))
    }
    const levels = createConnectionLevels()
    levels.attach(source)
    return { levels, asked, settled }
  }

  it('says "not rated" until the score providers are asked, then names the one that rated the integration', async () => {
    const { levels, asked } = sourced({ node: PINNED }, { [PINNED_ID]: ATTILA })
    expect(levels.levelOf('node')).toBe('not rated')
    expect(await levels.refresh('node')).toEqual(ATTILA)
    expect(levels.levelOf('node')).toEqual(ATTILA)
    expect(asked).toEqual([{ id: PINNED_ID, waitMs: undefined }])
  })

  it('passes the wait it was given to the score providers', async () => {
    const { levels, asked } = sourced({ node: PINNED }, {})
    await levels.refresh('node', 1500)
    expect(asked).toEqual([{ id: PINNED_ID, waitMs: 1500 }])
  })

  it('says "not rated" when the score providers have no rating, never a guess', async () => {
    const { levels } = sourced({ node: PINNED }, {})
    expect(await levels.refresh('node')).toBe('not rated')
    expect(levels.levelOf('node')).toBe('not rated')
  })

  it('keeps the level Orivon curated for what it ships, which has no installed row a provider could rate, and does not ask about it', async () => {
    const { levels, asked } = sourced({ 'builtin-swarm': PINNED }, { [PINNED_ID]: ATTILA })
    levels.rate('builtin-swarm', { level: 3, by: 'Orivon' })
    expect(await levels.refresh('builtin-swarm')).toEqual({ level: 3, by: 'Orivon' })
    expect(levels.levelOf('builtin-swarm')).toEqual({ level: 3, by: 'Orivon' })
    expect(asked).toEqual([])
  })

  it('asks about nothing for a provider whose row is not installed, and for one it knows nothing of', async () => {
    const { levels, asked } = sourced({}, { [PINNED_ID]: ATTILA })
    expect(await levels.refresh('node')).toBe('not rated')
    expect(await levels.refresh('constructor')).toBe('not rated')
    expect(await levels.refresh('__proto__')).toBe('not rated')
    expect(asked).toEqual([])
  })

  it('gives a provider only the rating of its own integration', async () => {
    const other: IntegrationIdentity = { kind: 'pinned', bundleHash: 'sha256:' + 'cd'.repeat(32), declarationId: 'rival' }
    const { levels } = sourced({ node: PINNED, rival: other }, { [PINNED_ID]: ATTILA })
    await levels.refresh('rival')
    expect(levels.levelOf('rival')).toBe('not rated')
    expect(levels.levelOf('node')).toBe('not rated')
  })

  it('says "not rated" with no source of ratings, and when the source fails', async () => {
    expect(await createConnectionLevels().refresh('node')).toBe('not rated')
    const levels = createConnectionLevels()
    levels.attach({ identityOf: () => PINNED, ask: async () => { throw new Error('the provider is down') }, known: () => undefined })
    expect(await levels.refresh('node')).toBe('not rated')
  })

  it('rates an integration that is not installed yet: asks the score providers about it, then answers what they settled', async () => {
    const { levels, asked } = sourced({}, { [PINNED_ID]: ATTILA })
    expect(await levels.refreshIdentity(PINNED, 3000)).toEqual(ATTILA)
    expect(asked).toEqual([{ id: PINNED_ID, waitMs: 3000 }])
  })

  it('asks about it for a site on that site\'s route, and answers what was settled there and nowhere else', async () => {
    const settled = new Set<string | undefined>()
    const levels = createConnectionLevels()
    levels.attach({ identityOf: () => undefined, ask: async (_identity, _waitMs, origin) => { settled.add(origin) }, known: (_identity, origin) => settled.has(origin) ? ATTILA : undefined })
    expect(await levels.refreshIdentity(PINNED, 3000, 'https://shop.example')).toEqual(ATTILA)
    expect([...settled]).toEqual(['https://shop.example'])
  })

  it('says "not rated" for an integration nobody rated, with no source, and when the source fails', async () => {
    expect(await sourced({}, {}).levels.refreshIdentity(PINNED)).toBe('not rated')
    expect(await createConnectionLevels().refreshIdentity(PINNED)).toBe('not rated')
    const levels = createConnectionLevels()
    levels.attach({ identityOf: () => undefined, ask: async () => { throw new Error('the provider is down') }, known: () => undefined })
    expect(await levels.refreshIdentity(PINNED)).toBe('not rated')
  })

  it('does not let a curated rating of a provider stand in for the rating of an integration', async () => {
    const { levels } = sourced({ node: PINNED }, {})
    levels.rate('node', { level: 2, by: 'Orivon' })
    expect(await levels.refreshIdentity(PINNED)).toBe('not rated')
  })

  it('forgets a curated rating and leaves what the score providers hold to them, who withdraw it themselves', async () => {
    const { levels, settled } = sourced({ node: PINNED }, { [PINNED_ID]: ATTILA })
    levels.rate('node', { level: 2, by: 'Orivon' })
    levels.forget('node')
    expect(levels.levelOf('node')).toBe('not rated')
    await levels.refresh('node')
    expect(levels.levelOf('node')).toEqual(ATTILA)
    settled.delete(PINNED_ID)
    expect(levels.levelOf('node')).toBe('not rated')
  })
})

describe('a provider that shows the level of the one answering beside it', () => {
  const ATTILA: ConnectionRating = { level: 1, by: 'Attila' }

  it('shows the level of whichever provider `of` names at the time it is read, and "not rated" while it names none', () => {
    const levels = createConnectionLevels()
    levels.rate('helios', { level: 2, by: 'Orivon' })
    levels.rate('mine', { level: 4, by: 'Attila' })
    let answering: string | undefined = 'helios'
    levels.follow('prices', () => answering)
    expect(levels.levelOf('prices')).toEqual({ level: 2, by: 'Orivon' })
    answering = 'mine'
    expect(levels.levelOf('prices')).toEqual({ level: 4, by: 'Attila' })
    answering = undefined
    expect(levels.levelOf('prices')).toBe('not rated')
    answering = 'unknown'
    expect(levels.levelOf('prices')).toBe('not rated')
  })

  it('asks the score providers about the provider it follows, and shows what they settle', async () => {
    const settled = new Map<string, ConnectionRating>()
    const asked: string[] = []
    const levels = createConnectionLevels()
    levels.attach({
      identityOf: (providerId) => providerId === 'mine' ? PINNED : undefined,
      ask: async (identity) => { asked.push(idOf(identity)); settled.set(idOf(identity), ATTILA) },
      known: (identity) => settled.get(idOf(identity))
    })
    levels.follow('prices', () => 'mine')
    expect(levels.levelOf('prices')).toBe('not rated')
    expect(await levels.refresh('prices', 1500)).toEqual(ATTILA)
    expect(asked).toEqual([PINNED_ID])
    expect(levels.levelOf('prices')).toEqual(ATTILA)
  })

  it('keeps a level of its own over the one it follows, and stops after a few hops so two that follow each other rate nothing', () => {
    const levels = createConnectionLevels()
    levels.rate('helios', { level: 2, by: 'Orivon' })
    levels.rate('prices', { level: 1, by: 'Orivon' })
    levels.follow('prices', () => 'helios')
    expect(levels.levelOf('prices')).toEqual({ level: 1, by: 'Orivon' })
    levels.follow('a', () => 'b')
    levels.follow('b', () => 'a')
    expect(levels.levelOf('a')).toBe('not rated')
  })

  it('stops following when it is forgotten', () => {
    const levels = createConnectionLevels()
    levels.rate('helios', { level: 2, by: 'Orivon' })
    levels.follow('prices', () => 'helios')
    levels.forget('prices')
    expect(levels.levelOf('prices')).toBe('not rated')
  })
})

describe('whether the rating of an installed provider is still being asked for', () => {
  const ATTILA: ConnectionRating = { level: 1, by: 'Attila' }

  /** A source whose first provider has `answered` or not yet, and rated `PINNED` at `rating` once it did. */
  function asking (state: { answered: boolean, rating?: ConnectionRating }) {
    const levels = createConnectionLevels()
    levels.attach({
      identityOf: (providerId) => providerId === 'node' || providerId === 'mine' ? PINNED : undefined,
      ask: async () => {},
      known: () => state.rating,
      pending: () => !state.answered
    })
    return levels
  }

  it('is pending while the first provider has yet to answer and nothing is settled, and not once it did, with a rating or with none', () => {
    const state: { answered: boolean, rating?: ConnectionRating } = { answered: false }
    const levels = asking(state)
    expect(levels.pending('node')).toBe(true)
    state.answered = true
    expect(levels.pending('node')).toBe(false)
    state.answered = false
    state.rating = ATTILA
    expect(levels.pending('node')).toBe(false)
  })

  it('is never pending for a provider Orivon curated, one whose row is not installed, one it knows nothing of, or with no source', () => {
    const levels = asking({ answered: false })
    levels.rate('helios', { level: 2, by: 'Orivon' })
    expect(levels.pending('helios')).toBe(false)
    expect(levels.pending('unknown')).toBe(false)
    expect(levels.pending('constructor')).toBe(false)
    expect(createConnectionLevels().pending('node')).toBe(false)
  })

  it('is never pending for a source that cannot tell', () => {
    const levels = createConnectionLevels()
    levels.attach({ identityOf: () => PINNED, ask: async () => {}, known: () => undefined })
    expect(levels.pending('node')).toBe(false)
  })

  it('follows the provider it follows: pending while that one is, and not while it has a level of its own or follows nothing', () => {
    const state: { answered: boolean, rating?: ConnectionRating } = { answered: false }
    const levels = asking(state)
    let answering: string | undefined = 'mine'
    levels.follow('prices', () => answering)
    expect(levels.pending('prices')).toBe(true)
    answering = undefined
    expect(levels.pending('prices')).toBe(false)
    answering = 'mine'
    levels.rate('prices', { level: 3, by: 'Orivon' })
    expect(levels.pending('prices')).toBe(false)
  })
})

describe('a provider that reads through another, never shown better connected than it', () => {
  const ATTILA: ConnectionRating = { level: 1, by: 'Attila' }
  const ORIVON: ConnectionRating = { level: 3, by: 'Orivon' }

  /** A source that settles the integration filed as the installed provider `node` at `rating`. */
  function installed (rating: ConnectionRating | undefined) {
    const settled = new Map<string, ConnectionRating>()
    const asked: string[] = []
    const levels = createConnectionLevels()
    levels.attach({
      identityOf: (providerId) => providerId === 'node' ? PINNED : undefined,
      ask: async (identity) => { asked.push(idOf(identity)); if (rating !== undefined) settled.set(idOf(identity), rating) },
      known: (identity) => settled.get(idOf(identity))
    })
    return { levels, asked }
  }

  it('shows the lower of its own level and the one of the provider that answers', async () => {
    const { levels } = installed(ORIVON)
    levels.rate('helios', ATTILA)
    levels.bound('node', () => 'helios')
    expect(levels.levelOf('node')).toBe('not rated')
    expect(await levels.refresh('node')).toEqual(ATTILA)
    levels.rate('helios', { level: 4, by: 'Orivon' })
    expect(levels.levelOf('node')).toEqual(ORIVON)
  })

  it('is not rated while either is not rated, or while nothing answers', async () => {
    const { levels } = installed(ORIVON)
    levels.bound('node', () => 'helios')
    await levels.refresh('node')
    expect(levels.levelOf('node')).toBe('not rated')
    levels.rate('helios', ORIVON)
    expect(levels.levelOf('node')).toEqual(ORIVON)
    levels.bound('node', () => undefined)
    expect(levels.levelOf('node')).toBe('not rated')
    const unrated = installed(undefined)
    unrated.levels.rate('helios', ORIVON)
    unrated.levels.bound('node', () => 'helios')
    expect(await unrated.levels.refresh('node')).toBe('not rated')
  })

  it('reads the cap each time, so the provider the person put first is the one that caps it', async () => {
    const { levels } = installed(ORIVON)
    levels.rate('helios', ATTILA)
    levels.rate('light', { level: 4, by: 'Orivon' })
    let answering = 'helios'
    levels.bound('node', () => answering)
    await levels.refresh('node')
    expect(levels.levelOf('node')).toEqual(ATTILA)
    answering = 'light'
    expect(levels.levelOf('node')).toEqual(ORIVON)
  })

  it('is replaced by a second call, and taken off by unbound and by forget', async () => {
    const { levels } = installed(ORIVON)
    levels.rate('helios', ATTILA)
    levels.rate('light', { level: 4, by: 'Orivon' })
    levels.bound('node', () => 'helios')
    levels.bound('node', () => 'light')
    await levels.refresh('node')
    expect(levels.levelOf('node')).toEqual(ORIVON)
    levels.bound('node', () => 'helios')
    expect(levels.levelOf('node')).toEqual(ATTILA)
    levels.unbound('node')
    expect(levels.levelOf('node')).toEqual(ORIVON)
    levels.bound('node', () => 'helios')
    levels.forget('node')
    expect(levels.levelOf('node')).toEqual(ORIVON)
    levels.unbound('never-capped')
  })

  it('asks the score providers about the one that answers as well as about itself, and is pending while either is', async () => {
    const asked: string[] = []
    const settled = new Map<string, ConnectionRating>()
    const state = { answered: false }
    const levels = createConnectionLevels()
    const OTHER: IntegrationIdentity = { kind: 'pinned', bundleHash: 'sha256:' + 'cd'.repeat(32), declarationId: 'other' }
    levels.attach({
      identityOf: (providerId) => providerId === 'node' ? PINNED : providerId === 'other' ? OTHER : undefined,
      ask: async (identity) => { asked.push(idOf(identity)); settled.set(idOf(identity), ORIVON) },
      known: (identity) => settled.get(idOf(identity)),
      pending: () => !state.answered
    })
    levels.bound('node', () => 'other')
    expect(levels.pending('node')).toBe(true)
    expect(await levels.refresh('node')).toEqual(ORIVON)
    expect(asked).toEqual([PINNED_ID, idOf(OTHER)])
    state.answered = true
    expect(levels.pending('node')).toBe(false)
  })

  it('is not rated for two that cap each other, as two that follow each other are', async () => {
    const { levels } = installed(ORIVON)
    levels.rate('node', ORIVON)
    levels.rate('helios', ORIVON)
    levels.bound('node', () => 'helios')
    levels.bound('helios', () => 'node')
    expect(levels.levelOf('node')).toBe('not rated')
  })
})
