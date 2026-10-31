import { describe, expect, it } from 'vitest'
import { createMixedScoreClient } from '../mixed-score-client.js'
import { bucketOf } from '../score-provider-client.js'
import type { FetchedJson } from '../score-provider-client.js'
import { SCORE_STANDARD } from '../../../trust/score-provider.js'
import type { ScoreSource } from '../../../trust/score-mix.js'

const ID = 'sha256:26054c511f3394b66c6a022a48d82e559d637ac4b111657482ec6b7a7447fbcf'
const ok = (body: unknown): FetchedJson => ({ kind: 'ok', body })
const FIRST: ScoreSource = { id: 'builtin:attila', name: 'Attila', address: 'https://first.example/score' }
const SECOND: ScoreSource = { id: 'https://second.example#your-provider', name: 'Your provider', address: 'https://second.example/score' }

/** A provider's files: it names itself `name` and rates `ID` at `level`, or has no score for it. */
function provider (address: string, name: string, level: number | undefined): Record<string, FetchedJson> {
  const files: Record<string, FetchedJson> = { [`${address}/provider.json`]: ok({ standard: SCORE_STANDARD, name, bucketHexChars: 2 }) }
  if (level !== undefined) {
    files[`${address}/website/${bucketOf(ID, 2)}.json`] = ok({ standard: SCORE_STANDARD, subject: 'website', bucket: bucketOf(ID, 2), entries: [{ id: ID, name: 'App', evaluated: '2026-10-03', trustlessity: { level } }] })
  }
  return files
}

function clientOf (files: Record<string, FetchedJson>, state: { sources: ScoreSource[], mix: boolean }, clock = { t: 0 }) {
  const asked: string[] = []
  const client = createMixedScoreClient({
    sources: () => state.sources,
    mixOn: () => state.mix,
    isDevEthName: () => false,
    fetchJson: async (url) => { asked.push(url); return files[url] ?? { kind: 'missing' } },
    now: () => clock.t
  })
  return { client, asked, clock }
}

describe('createMixedScoreClient', () => {
  it('asks nobody and says no provider is on when there is none', async () => {
    const { client, asked } = clientOf({}, { sources: [], mix: true })
    expect((await client.verdictFor(ID)).verdict).toEqual({ status: 'off' })
    expect(await client.providerName()).toBeUndefined()
    expect(asked).toEqual([])
  })

  it('shows the level of the first provider and names it, though a later one rates the page lower', async () => {
    const files = { ...provider(FIRST.address, 'Attila', 4), ...provider(SECOND.address, 'Kann', 2) }
    const { client } = clientOf(files, { sources: [FIRST, SECOND], mix: true })
    const mixed = await client.verdictFor(ID)
    expect(mixed.mix.shown).toEqual({ level: 4, by: 'Attila' })
    expect(mixed.mix.disagreeing).toEqual([{ by: 'Kann', level: 2 }])
    expect(mixed.mix.unlock).toBe(true)
    expect(mixed.verdict).toMatchObject({ status: 'judged', provider: { name: 'Attila', address: FIRST.address } })
  })

  it('shows the second provider, named, when the first cannot be reached, and does not unlock on its word', async () => {
    const { client } = clientOf({ ...provider(SECOND.address, 'Kann', 4) }, { sources: [FIRST, SECOND], mix: true })
    const mixed = await client.verdictFor(ID)
    expect(mixed.mix.shown).toEqual({ level: 4, by: 'Kann' })
    expect(mixed.mix.unlock).toBe(false)
    expect(mixed.first.status).toBe('unreachable')
  })

  it('lists every provider that was asked, naming one that could not be read by the name the registry gives it', async () => {
    const { client } = clientOf({ ...provider(SECOND.address, 'Kann', 4) }, { sources: [FIRST, SECOND], mix: true })
    expect((await client.verdictFor(ID)).mix.providers).toEqual([
      { name: FIRST.name, first: true, says: 'no-answer' },
      { name: 'Kann', first: false, says: { level: 4 } }
    ])
  })

  it('asks the first provider alone when mixing is off, and every provider again when it is turned on', async () => {
    const files = { ...provider(FIRST.address, 'Attila', undefined), ...provider(SECOND.address, 'Kann', 3) }
    const state = { sources: [FIRST, SECOND], mix: false }
    const { client, asked } = clientOf(files, state)
    expect((await client.verdictFor(ID)).mix.shown).toBeNull()
    expect(asked.some((url) => url.startsWith(SECOND.address))).toBe(false)
    state.mix = true
    expect((await client.verdictFor(ID)).mix.shown).toEqual({ level: 3, by: 'Kann' })
  })

  it('keeps one cache per provider: the same page asked again costs no fetch, and a provider added later costs only its own', async () => {
    const files = { ...provider(FIRST.address, 'Attila', 3), ...provider(SECOND.address, 'Kann', 3) }
    const state = { sources: [FIRST], mix: true }
    const { client, asked } = clientOf(files, state)
    await client.verdictFor(ID)
    expect(asked).toHaveLength(2)
    await client.verdictFor(ID)
    expect(asked).toHaveLength(2)
    state.sources = [FIRST, SECOND]
    await client.verdictFor(ID)
    expect(asked).toHaveLength(4)
  })

  it('drops what a provider that is turned off or removed kept, so it is asked afresh when it returns', async () => {
    const files = provider(FIRST.address, 'Attila', 3)
    const state = { sources: [FIRST], mix: true }
    const { client, asked } = clientOf(files, state)
    await client.verdictFor(ID)
    state.sources = []
    await client.verdictFor(ID)
    state.sources = [FIRST]
    await client.verdictFor(ID)
    expect(asked).toHaveLength(4)
  })

  it('names the first provider, by its own name when its description can be read and by its address when it cannot', async () => {
    const state = { sources: [FIRST, SECOND], mix: true }
    const { client } = clientOf(provider(FIRST.address, 'Attila', 3), state)
    expect(await client.providerName()).toBe('Attila')
    state.sources = [SECOND]
    expect(await client.providerName()).toBe(SECOND.address)
  })

  it('forgets what every provider settled, so a page is judged again after the browser forgets the earned levels', async () => {
    const files = { ...provider(FIRST.address, 'Attila', 3) }
    const state = { sources: [FIRST], mix: true }
    const { client, clock } = clientOf(files, state)
    expect((await client.verdictFor(ID)).verdict.status).toBe('judged')
    files[`${FIRST.address}/provider.json`] = { kind: 'failed', reason: 'down' }
    client.forget()
    clock.t += 11 * 60_000
    expect((await client.verdictFor(ID)).verdict.status).toBe('unreachable')
  })
})

describe('the connection of an installed integration, mixed', () => {
  const PINNED = 'sha256:' + 'cd'.repeat(32)

  /** A provider that names itself `name` and rates the connection of `PINNED` at `level`, or has no rating for it. */
  function rater (address: string, name: string, level: number | undefined): Record<string, FetchedJson> {
    const files: Record<string, FetchedJson> = { [`${address}/provider.json`]: ok({ standard: SCORE_STANDARD, name, bucketHexChars: 2 }) }
    if (level !== undefined) {
      const bucket = bucketOf(PINNED, 2)
      files[`${address}/connection/${bucket}.json`] = ok({ standard: SCORE_STANDARD, subject: 'connection', bucket, entries: [{ id: PINNED, name: 'Node', evaluated: '2026-10-03', trustlessity: { level } }] })
    }
    return files
  }

  it('shows the level of the first provider in the order that rated it, and names it', async () => {
    const { client } = clientOf({ ...rater(FIRST.address, 'Attila', 1), ...rater(SECOND.address, 'Kann', 3) }, { sources: [FIRST, SECOND], mix: true })
    const mixed = await client.connectionFor(PINNED)
    expect(mixed.mix.shown).toEqual({ level: 1, by: 'Attila' })
    expect(mixed.mix.disagreeing).toEqual([{ by: 'Kann', level: 3 }])
  })

  it('shows the second provider when the first has no rating for it, and nothing when none has', async () => {
    const state = { sources: [FIRST, SECOND], mix: true }
    const { client } = clientOf({ ...rater(FIRST.address, 'Attila', undefined), ...rater(SECOND.address, 'Kann', 2) }, state)
    expect((await client.connectionFor(PINNED)).mix.shown).toEqual({ level: 2, by: 'Kann' })
    const none = clientOf({ ...rater(FIRST.address, 'Attila', undefined) }, { sources: [FIRST], mix: true })
    expect((await none.client.connectionFor(PINNED)).mix.shown).toBeNull()
  })

  it('asks the first provider alone when mixing is off', async () => {
    const { client, asked } = clientOf({ ...rater(FIRST.address, 'Attila', undefined), ...rater(SECOND.address, 'Kann', 2) }, { sources: [FIRST, SECOND], mix: false })
    expect((await client.connectionFor(PINNED)).mix.shown).toBeNull()
    expect(asked.some((url) => url.startsWith(SECOND.address))).toBe(false)
  })

  it('knows, without asking, what the providers last settled: nothing before it is asked, then the first rater', async () => {
    const state = { sources: [FIRST, SECOND], mix: true }
    const { client, asked } = clientOf({ ...rater(FIRST.address, 'Attila', undefined), ...rater(SECOND.address, 'Kann', 2) }, state)
    expect(client.connectionKnown(PINNED)).toBeUndefined()
    await client.connectionFor(PINNED)
    const asks = asked.length
    expect(client.connectionKnown(PINNED)).toEqual({ level: 2, by: 'Kann' })
    expect(asked).toHaveLength(asks)
  })

  it('stops knowing what a provider that is turned off or removed said, what mixing off leaves out, and what is forgotten', async () => {
    const state = { sources: [FIRST, SECOND], mix: true }
    const { client } = clientOf({ ...rater(FIRST.address, 'Attila', undefined), ...rater(SECOND.address, 'Kann', 2) }, state)
    await client.connectionFor(PINNED)
    state.mix = false
    expect(client.connectionKnown(PINNED)).toBeUndefined()
    state.mix = true
    state.sources = [FIRST]
    expect(client.connectionKnown(PINNED)).toBeUndefined()
    state.sources = [FIRST, SECOND]
    expect(client.connectionKnown(PINNED)).toBeUndefined()
    await client.connectionFor(PINNED)
    expect(client.connectionKnown(PINNED)).toEqual({ level: 2, by: 'Kann' })
    client.forget()
    expect(client.connectionKnown(PINNED)).toBeUndefined()
  })
})
