import { describe, expect, it } from 'vitest'
import { createConnectionLevels } from '../connection-levels.js'
import type { ConnectionRating, ConnectionSource } from '../connection-levels.js'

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
  const PINNED = 'sha256:' + 'ab'.repeat(32)
  const ATTILA: ConnectionRating = { level: 1, by: 'Attila' }

  /** A score source whose providers rate `rated` once asked, and know `pinned` content for the installed providers. */
  function sourced (pinned: Record<string, string>, rated: Record<string, ConnectionRating>) {
    const settled = new Map<string, ConnectionRating>()
    const asked: Array<{ id: string, waitMs: number | undefined }> = []
    const source: ConnectionSource = {
      contentIdOf: (providerId) => Object.hasOwn(pinned, providerId) ? pinned[providerId] : undefined,
      ask: async (id, waitMs) => {
        asked.push({ id, waitMs })
        const answer = rated[id]
        if (answer !== undefined) settled.set(id, answer)
      },
      known: (id) => settled.get(id)
    }
    const levels = createConnectionLevels()
    levels.attach(source)
    return { levels, asked, settled }
  }

  it('says "not rated" until the score providers are asked, then names the one that rated the pinned content', async () => {
    const { levels, asked } = sourced({ node: PINNED }, { [PINNED]: ATTILA })
    expect(levels.levelOf('node')).toBe('not rated')
    expect(await levels.refresh('node')).toEqual(ATTILA)
    expect(levels.levelOf('node')).toEqual(ATTILA)
    expect(asked).toEqual([{ id: PINNED, waitMs: undefined }])
  })

  it('passes the wait it was given to the score providers', async () => {
    const { levels, asked } = sourced({ node: PINNED }, {})
    await levels.refresh('node', 1500)
    expect(asked).toEqual([{ id: PINNED, waitMs: 1500 }])
  })

  it('says "not rated" when the score providers have no rating, never a guess', async () => {
    const { levels } = sourced({ node: PINNED }, {})
    expect(await levels.refresh('node')).toBe('not rated')
    expect(levels.levelOf('node')).toBe('not rated')
  })

  it('keeps the level Orivon curated for what it ships, which has no pinned content a provider could rate, and does not ask about it', async () => {
    const { levels, asked } = sourced({ 'builtin-ipfs': PINNED }, { [PINNED]: ATTILA })
    levels.rate('builtin-ipfs', { level: 3, by: 'Orivon' })
    expect(await levels.refresh('builtin-ipfs')).toEqual({ level: 3, by: 'Orivon' })
    expect(levels.levelOf('builtin-ipfs')).toEqual({ level: 3, by: 'Orivon' })
    expect(asked).toEqual([])
  })

  it('asks about nothing for a provider with no pinned content, and for one it knows nothing of', async () => {
    const { levels, asked } = sourced({}, { [PINNED]: ATTILA })
    expect(await levels.refresh('node')).toBe('not rated')
    expect(await levels.refresh('constructor')).toBe('not rated')
    expect(await levels.refresh('__proto__')).toBe('not rated')
    expect(asked).toEqual([])
  })

  it('gives a provider only the rating of its own pinned content', async () => {
    const other = 'sha256:' + 'cd'.repeat(32)
    const { levels } = sourced({ node: PINNED, rival: other }, { [PINNED]: ATTILA })
    await levels.refresh('rival')
    expect(levels.levelOf('rival')).toBe('not rated')
    expect(levels.levelOf('node')).toBe('not rated')
  })

  it('says "not rated" with no source of ratings, and when the source fails', async () => {
    expect(await createConnectionLevels().refresh('node')).toBe('not rated')
    const levels = createConnectionLevels()
    levels.attach({ contentIdOf: () => PINNED, ask: async () => { throw new Error('the provider is down') }, known: () => undefined })
    expect(await levels.refresh('node')).toBe('not rated')
  })

  it('rates content that is not installed yet: asks the score providers about it, then answers what they settled', async () => {
    const { levels, asked } = sourced({}, { [PINNED]: ATTILA })
    expect(await levels.refreshContent(PINNED, 3000)).toEqual(ATTILA)
    expect(asked).toEqual([{ id: PINNED, waitMs: 3000 }])
  })

  it('says "not rated" for content nobody rated, with no source, and when the source fails', async () => {
    expect(await sourced({}, {}).levels.refreshContent(PINNED)).toBe('not rated')
    expect(await createConnectionLevels().refreshContent(PINNED)).toBe('not rated')
    const levels = createConnectionLevels()
    levels.attach({ contentIdOf: () => undefined, ask: async () => { throw new Error('the provider is down') }, known: () => undefined })
    expect(await levels.refreshContent(PINNED)).toBe('not rated')
  })

  it('does not let a curated rating of a provider stand in for the rating of content', async () => {
    const { levels } = sourced({ node: PINNED }, {})
    levels.rate('node', { level: 2, by: 'Orivon' })
    expect(await levels.refreshContent(PINNED)).toBe('not rated')
  })

  it('forgets a curated rating and leaves what the score providers hold to them, who withdraw it themselves', async () => {
    const { levels, settled } = sourced({ node: PINNED }, { [PINNED]: ATTILA })
    levels.rate('node', { level: 2, by: 'Orivon' })
    levels.forget('node')
    expect(levels.levelOf('node')).toBe('not rated')
    await levels.refresh('node')
    expect(levels.levelOf('node')).toEqual(ATTILA)
    settled.delete(PINNED)
    expect(levels.levelOf('node')).toBe('not rated')
  })
})

describe('a provider that shows the level of the one answering beside it', () => {
  const PINNED = 'sha256:' + 'ab'.repeat(32)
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
      contentIdOf: (providerId) => providerId === 'mine' ? PINNED : undefined,
      ask: async (id) => { asked.push(id); settled.set(id, ATTILA) },
      known: (id) => settled.get(id)
    })
    levels.follow('prices', () => 'mine')
    expect(levels.levelOf('prices')).toBe('not rated')
    expect(await levels.refresh('prices', 1500)).toEqual(ATTILA)
    expect(asked).toEqual([PINNED])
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
  const PINNED = 'sha256:' + 'ab'.repeat(32)
  const ATTILA: ConnectionRating = { level: 1, by: 'Attila' }

  /** A source whose first provider has `answered` or not yet, and rated `PINNED` at `rating` once it did. */
  function asking (state: { answered: boolean, rating?: ConnectionRating }) {
    const levels = createConnectionLevels()
    levels.attach({
      contentIdOf: (providerId) => providerId === 'node' || providerId === 'mine' ? PINNED : undefined,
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

  it('is never pending for a provider Orivon curated, one with no pinned content, one it knows nothing of, or with no source', () => {
    const levels = asking({ answered: false })
    levels.rate('helios', { level: 2, by: 'Orivon' })
    expect(levels.pending('helios')).toBe(false)
    expect(levels.pending('unknown')).toBe(false)
    expect(levels.pending('constructor')).toBe(false)
    expect(createConnectionLevels().pending('node')).toBe(false)
  })

  it('is never pending for a source that cannot tell', () => {
    const levels = createConnectionLevels()
    levels.attach({ contentIdOf: () => PINNED, ask: async () => {}, known: () => undefined })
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
