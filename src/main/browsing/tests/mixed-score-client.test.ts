import { describe, expect, it } from 'vitest'
import { createMixedScoreClient } from '../mixed-score-client.js'
import { bucketOf } from '../score-provider-client.js'
import type { FetchedJson } from '../score-provider-client.js'
import { SCORE_STANDARD } from '../../../trust/score-provider.js'
import { ATTILA_ADDRESS, ATTILA_ID } from '../../integrations/builtins/scores.js'
import type { ScoreSource } from '../../../trust/score-mix.js'
import type { IntegrationIdentity } from '../../../trust/integration-subject.js'

const ID = 'sha256:26054c511f3394b66c6a022a48d82e559d637ac4b111657482ec6b7a7447fbcf'
const ok = (body: unknown): FetchedJson => ({ kind: 'ok', body })
/** Where the files of the address `ipfs://attila.orivonstack.eth/score` are asked for. */
const OWN_BASE = 'https://attila.orivonstack.eth/score'
const FIRST: ScoreSource = { id: ATTILA_ID, name: 'Attila', address: ATTILA_ADDRESS }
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
    const files = { ...provider(OWN_BASE, 'Attila', 4), ...provider(SECOND.address, 'Kann', 2) }
    const { client } = clientOf(files, { sources: [FIRST, SECOND], mix: true })
    const mixed = await client.verdictFor(ID)
    expect(mixed.mix.shown).toEqual({ level: 4, by: 'Attila' })
    expect(mixed.mix.disagreeing).toEqual([{ by: 'Kann', level: 2 }])
    expect(mixed.mix.unlock).toBe(true)
    expect(mixed.verdict).toMatchObject({ status: 'judged', provider: { name: 'Attila', address: ATTILA_ADDRESS } })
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
    const files = { ...provider(OWN_BASE, 'Attila', undefined), ...provider(SECOND.address, 'Kann', 3) }
    const state = { sources: [FIRST, SECOND], mix: false }
    const { client, asked } = clientOf(files, state)
    expect((await client.verdictFor(ID)).mix.shown).toBeNull()
    expect(asked.some((url) => url.startsWith(SECOND.address))).toBe(false)
    state.mix = true
    expect((await client.verdictFor(ID)).mix.shown).toEqual({ level: 3, by: 'Kann' })
  })

  it('keeps one cache per provider: the same page asked again costs no fetch, and a provider added later costs only its own', async () => {
    const files = { ...provider(OWN_BASE, 'Attila', 3), ...provider(SECOND.address, 'Kann', 3) }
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
    const files = provider(OWN_BASE, 'Attila', 3)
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
    const { client } = clientOf(provider(OWN_BASE, 'Attila', 3), state)
    expect(await client.providerName()).toBe('Attila')
    state.sources = [SECOND]
    expect(await client.providerName()).toBe(SECOND.address)
  })

  it('forgets what every provider settled, so a page is judged again after the browser forgets the earned levels', async () => {
    const files = { ...provider(OWN_BASE, 'Attila', 3) }
    const state = { sources: [FIRST], mix: true }
    const { client, clock } = clientOf(files, state)
    expect((await client.verdictFor(ID)).verdict.status).toBe('judged')
    files[`${OWN_BASE}/provider.json`] = { kind: 'failed', reason: 'down' }
    client.forget()
    clock.t += 11 * 60_000
    expect((await client.verdictFor(ID)).verdict.status).toBe('unreachable')
  })
})

describe('the name a provider gives itself, mixed', () => {
  const SELF = ' (as it names itself)'

  it('shows a provider that names itself like another that is on with who said it, and leaves the other its name', async () => {
    const files = { ...provider(OWN_BASE, 'Attila', 4), ...provider(SECOND.address, 'Attila', 2) }
    const mixed = await clientOf(files, { sources: [FIRST, SECOND], mix: true }).client.verdictFor(ID)
    expect(mixed.mix.shown).toEqual({ level: 4, by: 'Attila' })
    expect(mixed.mix.disagreeing).toEqual([{ by: `Attila${SELF}`, level: 2 }])
    expect(mixed.mix.providers.map((row) => row.name)).toEqual(['Attila', `Attila${SELF}`])
    expect(mixed.verdict).toMatchObject({ status: 'judged', provider: { name: 'Attila', address: ATTILA_ADDRESS } })
  })

  it('names the shown provider that way too when it is the one that judged', async () => {
    const files = { ...provider(OWN_BASE, 'Attila', undefined), ...provider(SECOND.address, 'Attila', 2) }
    const mixed = await clientOf(files, { sources: [FIRST, SECOND], mix: true }).client.verdictFor(ID)
    expect(mixed.mix.shown).toEqual({ level: 2, by: `Attila${SELF}` })
    expect(mixed.verdict).toMatchObject({ status: 'judged', provider: { name: `Attila${SELF}`, address: SECOND.address } })
  })

  it('never lets a provider be called Orivon, alone or not, and names the first provider the same way', async () => {
    const { client } = clientOf(provider(SECOND.address, 'Orivon', 2), { sources: [SECOND], mix: true })
    expect((await client.verdictFor(ID)).mix.shown).toEqual({ level: 2, by: `Orivon${SELF}` })
    expect(await client.providerName()).toBe(`Orivon${SELF}`)
  })

  it('compares with the providers that are on now, so a name kept from a lookup follows the registry', async () => {
    const files = { ...provider(OWN_BASE, 'Attila', undefined), ...provider(SECOND.address, 'Attila', 2) }
    const state = { sources: [SECOND], mix: true }
    const { client, asked } = clientOf(files, state)
    expect((await client.verdictFor(ID)).mix.shown).toEqual({ level: 2, by: 'Attila' })
    state.sources = [FIRST, SECOND]
    const asks = asked.filter((url) => url.startsWith(SECOND.address)).length
    expect((await client.verdictFor(ID)).mix.shown).toEqual({ level: 2, by: `Attila${SELF}` })
    expect(asked.filter((url) => url.startsWith(SECOND.address))).toHaveLength(asks)
    state.sources = [SECOND]
    expect((await client.verdictFor(ID)).mix.shown).toEqual({ level: 2, by: 'Attila' })
  })

  it('does not compare with a provider that is off, or with the address a provider is named by when its description cannot be read', async () => {
    const state = { sources: [SECOND], mix: true }
    const { client } = clientOf({ ...provider(SECOND.address, 'Attila', 2) }, state)
    expect((await client.verdictFor(ID)).mix.shown).toEqual({ level: 2, by: 'Attila' })
    state.sources = [{ ...SECOND, address: 'https://orivon.example/score' }]
    expect(await client.providerName()).toBe('https://orivon.example/score')
  })
})

describe('the provider the browser ships, mixed', () => {
  const SELF = ' (as it names itself)'
  /** The name the official provider publishes in its description. */
  const OFFICIAL = 'Orivon Attila V0.0.1'
  const OWN: ScoreSource = { id: ATTILA_ID, name: 'Attila', address: ATTILA_ADDRESS }
  const INSTALLED: ScoreSource = { id: 'https://third.example#provider', name: 'Third', address: 'https://third.example/score' }
  const PINNED = 'sha256:' + 'cd'.repeat(32)

  it('shows it by the name it publishes though that name holds Orivon, on the verdict, in the mix and as the first provider', async () => {
    const { client } = clientOf(provider(OWN_BASE, OFFICIAL, 3), { sources: [OWN], mix: true })
    const mixed = await client.verdictFor(ID)
    expect(mixed.mix.shown).toEqual({ level: 3, by: OFFICIAL })
    expect(mixed.mix.providers.map((row) => row.name)).toEqual([OFFICIAL])
    expect(mixed.verdict).toMatchObject({ status: 'judged', provider: { name: OFFICIAL, address: OWN.address } })
    expect(await client.providerName()).toBe(OFFICIAL)
  })

  it('shows it by that name on what is known of a connection too', async () => {
    const bucket = bucketOf(PINNED, 2)
    const files = {
      ...provider(OWN_BASE, OFFICIAL, undefined),
      [`${OWN_BASE}/connection/${bucket}.json`]: ok({ standard: SCORE_STANDARD, subject: 'connection', bucket, entries: [{ id: PINNED, name: 'Node', evaluated: '2026-10-03', trustlessity: { level: 2 } }] })
    }
    const { client } = clientOf(files, { sources: [OWN], mix: true })
    await client.connectionFor(PINNED)
    expect(client.connectionKnown(PINNED)).toEqual({ level: 2, by: OFFICIAL })
  })

  it('is not shown as an impostor because an installed provider\'s row is called Attila, whatever that provider calls itself', async () => {
    const rival: ScoreSource = { ...INSTALLED, name: 'Attila' }
    const files = { ...provider(OWN_BASE, 'Attila', 4), ...provider(rival.address, 'Kann', 2) }
    const { client } = clientOf(files, { sources: [OWN, rival], mix: true })
    const mixed = await client.verdictFor(ID)
    expect(mixed.mix.shown).toEqual({ level: 4, by: 'Attila' })
    expect(mixed.mix.disagreeing).toEqual([{ by: 'Kann', level: 2 }])
    expect(await client.providerName()).toBe('Attila')
  })

  it('still shows an installed provider that publishes the same name with who said it, beside it', async () => {
    const files = { ...provider(OWN_BASE, OFFICIAL, 4), ...provider(INSTALLED.address, OFFICIAL, 2) }
    const mixed = await clientOf(files, { sources: [OWN, INSTALLED], mix: true }).client.verdictFor(ID)
    expect(mixed.mix.shown).toEqual({ level: 4, by: OFFICIAL })
    expect(mixed.mix.disagreeing).toEqual([{ by: `${OFFICIAL}${SELF}`, level: 2 }])
  })

  it('still shows an installed provider that calls itself Attila with who said it', async () => {
    const files = { ...provider(OWN_BASE, OFFICIAL, 4), ...provider(INSTALLED.address, 'Attila', 2) }
    const mixed = await clientOf(files, { sources: [OWN, INSTALLED], mix: true }).client.verdictFor(ID)
    expect(mixed.mix.disagreeing).toEqual([{ by: `Attila${SELF}`, level: 2 }])
  })

  it('does not qualify an installed provider\'s name because another installed row is named the same', async () => {
    const real: ScoreSource = { id: 'https://real.example#kleros', name: 'Kleros', address: 'https://real.example/score' }
    const newcomer: ScoreSource = { id: 'https://new.example#kann', name: 'Kleros', address: 'https://new.example/score' }
    const files = { ...provider(real.address, 'Kleros', 3), ...provider(newcomer.address, 'Kann', 2) }
    const mixed = await clientOf(files, { sources: [real, newcomer], mix: true }).client.verdictFor(ID)
    expect(mixed.mix.shown).toEqual({ level: 3, by: 'Kleros' })
    expect(mixed.mix.disagreeing).toEqual([{ by: 'Kann', level: 2 }])
  })

  it('knows it by its row\'s id and its address together, so neither alone is leave to a name that holds Orivon', async () => {
    const otherAddress: ScoreSource = { id: ATTILA_ID, name: 'Attila', address: 'https://copy.example/score' }
    const otherId: ScoreSource = { id: 'https://third.example#attila', name: 'Attila', address: ATTILA_ADDRESS }
    for (const source of [otherAddress, otherId]) {
      const { client } = clientOf(provider(source.address === ATTILA_ADDRESS ? OWN_BASE : source.address, OFFICIAL, 3), { sources: [source], mix: true })
      expect((await client.verdictFor(ID)).mix.shown, JSON.stringify(source)).toEqual({ level: 3, by: `${OFFICIAL}${SELF}` })
      expect(await client.providerName(), JSON.stringify(source)).toBe(`${OFFICIAL}${SELF}`)
    }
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
    const { client } = clientOf({ ...rater(OWN_BASE, 'Attila', 1), ...rater(SECOND.address, 'Kann', 3) }, { sources: [FIRST, SECOND], mix: true })
    const mixed = await client.connectionFor(PINNED)
    expect(mixed.mix.shown).toEqual({ level: 1, by: 'Attila' })
    expect(mixed.mix.disagreeing).toEqual([{ by: 'Kann', level: 3 }])
  })

  it('shows the second provider when the first has no rating for it, and nothing when none has', async () => {
    const state = { sources: [FIRST, SECOND], mix: true }
    const { client } = clientOf({ ...rater(OWN_BASE, 'Attila', undefined), ...rater(SECOND.address, 'Kann', 2) }, state)
    expect((await client.connectionFor(PINNED)).mix.shown).toEqual({ level: 2, by: 'Kann' })
    const none = clientOf({ ...rater(OWN_BASE, 'Attila', undefined) }, { sources: [FIRST], mix: true })
    expect((await none.client.connectionFor(PINNED)).mix.shown).toBeNull()
  })

  it('asks the first provider alone when mixing is off', async () => {
    const { client, asked } = clientOf({ ...rater(OWN_BASE, 'Attila', undefined), ...rater(SECOND.address, 'Kann', 2) }, { sources: [FIRST, SECOND], mix: false })
    expect((await client.connectionFor(PINNED)).mix.shown).toBeNull()
    expect(asked.some((url) => url.startsWith(SECOND.address))).toBe(false)
  })

  it('knows, without asking, what the providers last settled: nothing before it is asked, then the first rater', async () => {
    const state = { sources: [FIRST, SECOND], mix: true }
    const { client, asked } = clientOf({ ...rater(OWN_BASE, 'Attila', undefined), ...rater(SECOND.address, 'Kann', 2) }, state)
    expect(client.connectionKnown(PINNED)).toBeUndefined()
    await client.connectionFor(PINNED)
    const asks = asked.length
    expect(client.connectionKnown(PINNED)).toEqual({ level: 2, by: 'Kann' })
    expect(asked).toHaveLength(asks)
  })

  it('names what it knows by the name a provider is shown by', async () => {
    const { client } = clientOf({ ...rater(OWN_BASE, 'Attila', undefined), ...rater(SECOND.address, 'Attila', 2) }, { sources: [FIRST, SECOND], mix: true })
    await client.connectionFor(PINNED)
    expect(client.connectionKnown(PINNED)).toEqual({ level: 2, by: 'Attila (as it names itself)' })
  })

  it('stops knowing what a provider that is turned off or removed said, what mixing off leaves out, and what is forgotten', async () => {
    const state = { sources: [FIRST, SECOND], mix: true }
    const { client } = clientOf({ ...rater(OWN_BASE, 'Attila', undefined), ...rater(SECOND.address, 'Kann', 2) }, state)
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

describe('one integration, mixed', () => {
  const HEX = 'ef'.repeat(32)
  const SWAP: IntegrationIdentity = { kind: 'pinned', bundleHash: `sha256:${HEX}`, declarationId: 'swap-quotes' }
  const SWAP_ID = `integration:${HEX}#swap-quotes`
  const SIBLING: IntegrationIdentity = { kind: 'pinned', bundleHash: `sha256:${HEX}`, declarationId: 'catalogue' }

  /** A provider that names itself `name` and judges `SWAP` as `evaluation` says, or has no verdict on it. */
  function judge (address: string, name: string, evaluation: Record<string, unknown> | undefined): Record<string, FetchedJson> {
    const files: Record<string, FetchedJson> = { [`${address}/provider.json`]: ok({ standard: SCORE_STANDARD, name, bucketHexChars: 2 }) }
    if (evaluation !== undefined) {
      const bucket = bucketOf(SWAP_ID, 2)
      files[`${address}/integration/${bucket}.json`] = ok({ standard: SCORE_STANDARD, subject: 'integration', bucket, entries: [{ id: SWAP_ID, name: 'Quotes', evaluated: '2026-11-05', ...evaluation }] })
    }
    return files
  }

  it('shows the first provider in the order that judged it, named, with its mark', async () => {
    const files = { ...judge(OWN_BASE, 'Attila', { trustlessity: { level: 3 }, mark: 'audited' }), ...judge(SECOND.address, 'Kann', { trustlessity: { level: 1 }, mark: 'kann-seal' }) }
    const mixed = await clientOf(files, { sources: [FIRST, SECOND], mix: true }).client.integrationFor(SWAP)
    expect(mixed.mix.shown).toEqual({ level: 3, by: 'Attila' })
    expect(mixed.mix.disagreeing).toEqual([{ by: 'Kann', level: 1 }])
    expect(mixed.verdict).toMatchObject({ status: 'judged', evaluation: { mark: 'audited' } })
  })

  it('shows the second provider when the first has no verdict on it, and nothing when none has', async () => {
    const { client } = clientOf({ ...judge(OWN_BASE, 'Attila', undefined), ...judge(SECOND.address, 'Kann', { trustlessity: { level: 2 } }) }, { sources: [FIRST, SECOND], mix: true })
    expect((await client.integrationFor(SWAP)).mix.shown).toEqual({ level: 2, by: 'Kann' })
    const none = clientOf(judge(OWN_BASE, 'Attila', undefined), { sources: [FIRST], mix: true })
    expect((await none.client.integrationFor(SWAP)).mix.shown).toBeNull()
  })

  it('asks the first provider alone when mixing is off, so a second one learns nothing', async () => {
    const { client, asked } = clientOf({ ...judge(OWN_BASE, 'Attila', undefined), ...judge(SECOND.address, 'Kann', { trustlessity: { level: 2 } }) }, { sources: [FIRST, SECOND], mix: false })
    expect((await client.integrationFor(SWAP)).mix.shown).toBeNull()
    expect(asked.some((url) => url.startsWith(SECOND.address))).toBe(false)
  })

  it('asks no one about an integration with no identity', async () => {
    const { client, asked } = clientOf(judge(OWN_BASE, 'Attila', { trustlessity: { level: 3 } }), { sources: [FIRST], mix: true })
    expect((await client.integrationFor(undefined)).verdict).toEqual({ status: 'not-assessable', address: ATTILA_ADDRESS })
    expect(asked).toEqual([])
  })

  it('knows, without asking, what the providers last settled: nothing before it is asked, then the first provider that judged it', async () => {
    const state = { sources: [FIRST, SECOND], mix: true }
    const { client, asked } = clientOf({ ...judge(OWN_BASE, 'Attila', undefined), ...judge(SECOND.address, 'Kann', { trustlessity: { level: 2 }, mark: 'kann-seal' }) }, state)
    expect(client.integrationKnown(SWAP)).toBeUndefined()
    await client.integrationFor(SWAP)
    const asks = asked.length
    expect(client.integrationKnown(SWAP)).toEqual({ level: 2, by: 'Kann', address: SECOND.address, mark: 'kann-seal', warnings: [], security: null })
    expect(asked).toHaveLength(asks)
    expect(client.integrationKnown(SIBLING)).toBeUndefined()
  })

  it('names what it knows by the name a provider is shown by', async () => {
    const { client } = clientOf({ ...judge(OWN_BASE, 'Attila', undefined), ...judge(SECOND.address, 'Attila', { trustlessity: { level: 2 }, warnings: [{ kind: 'drainer' }] }) }, { sources: [FIRST, SECOND], mix: true })
    await client.integrationFor(SWAP)
    expect(client.integrationKnown(SWAP)).toMatchObject({ level: 2, by: 'Attila (as it names itself)', warnings: [{ by: 'Attila (as it names itself)', kind: 'drainer' }] })
  })

  it('unions the warnings of every provider and takes the lowest Security level, though the first provider\'s level is the one shown', async () => {
    const files = {
      ...judge(OWN_BASE, 'Attila', { trustlessity: { level: 4 }, security: { level: 3 } }),
      ...judge(SECOND.address, 'Kann', { trustlessity: { level: 2 }, warnings: [{ kind: 'drainer' }], security: { level: 1, note: 'signs blind' } })
    }
    const { client } = clientOf(files, { sources: [FIRST, SECOND], mix: true })
    await client.integrationFor(SWAP)
    expect(client.integrationKnown(SWAP)).toEqual({
      level: 4,
      by: 'Attila',
      address: ATTILA_ADDRESS,
      warnings: [{ by: 'Kann', kind: 'drainer' }],
      security: { by: 'Kann', level: 1, note: 'signs blind', answered: 2 }
    })
  })

  describe('while the first provider in the order is still being asked', () => {
    const flush = async (): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) }

    /** The two providers as `files` say; the first one's answers wait between `hold()` and `release()`. */
    function slowFirst (files: Record<string, FetchedJson>, state: { sources: ScoreSource[], mix: boolean } = { sources: [FIRST, SECOND], mix: true }) {
      let gate: Promise<void> | undefined
      let open = (): void => {}
      const clock = { t: 0 }
      const client = createMixedScoreClient({
        sources: () => state.sources,
        mixOn: () => state.mix,
        isDevEthName: () => false,
        fetchJson: async (url) => { if (gate !== undefined && url.startsWith(OWN_BASE)) await gate; return files[url] ?? { kind: 'missing' } },
        now: () => clock.t
      })
      return { client, clock, state, hold: () => { gate = new Promise<void>((resolve) => { open = resolve }) }, release: () => { open(); gate = undefined } }
    }

    it('knows nothing of the integration, though the second provider settled a level, and then shows the first one\'s word with its warning', async () => {
      const files = { ...judge(OWN_BASE, 'Attila', { trustlessity: { level: 3 }, warnings: [{ kind: 'malware' }] }), ...judge(SECOND.address, 'Kann', { trustlessity: { level: 4 }, mark: 'kann-seal' }) }
      const { client, hold, release } = slowFirst(files)
      hold()
      const asking = client.integrationFor(SWAP)
      await flush()
      expect(client.integrationKnown(SWAP)).toBeUndefined()
      release()
      await asking
      expect(client.integrationKnown(SWAP)).toMatchObject({ level: 3, by: 'Attila', warnings: [{ by: 'Attila', kind: 'malware' }] })
      expect(client.integrationKnown(SWAP)).not.toHaveProperty('mark')
    })

    it('says the first provider is being asked from its lookup until it answered, whatever it came to, and no one when none is on', async () => {
      const files = { ...judge(OWN_BASE, 'Attila', undefined), ...judge(SECOND.address, 'Kann', { trustlessity: { level: 4 } }) }
      const { client, hold, release } = slowFirst(files)
      hold()
      const asking = client.integrationFor(SWAP)
      await flush()
      expect(client.integrationPending(SWAP)).toBe(true)
      release()
      await asking
      expect(client.integrationPending(SWAP)).toBe(false)
      expect(slowFirst(files, { sources: [], mix: true }).client.integrationPending(SWAP)).toBe(false)
    })

    it('gives the second provider\'s warning at once, though no level is known yet, and the first one\'s too once it answers', async () => {
      const files = { ...judge(OWN_BASE, 'Attila', { trustlessity: { level: 3 }, warnings: [{ kind: 'drainer' }] }), ...judge(SECOND.address, 'Kann', { trustlessity: { level: 4 }, warnings: [{ kind: 'malware' }] }) }
      const { client, hold, release } = slowFirst(files)
      expect(client.integrationWarnings(SWAP)).toEqual([])
      hold()
      const asking = client.integrationFor(SWAP)
      await flush()
      expect(client.integrationKnown(SWAP)).toBeUndefined()
      expect(client.integrationWarnings(SWAP)).toEqual([{ by: 'Kann', kind: 'malware' }])
      release()
      await asking
      expect(client.integrationWarnings(SWAP)).toEqual([{ by: 'Attila', kind: 'drainer' }, { by: 'Kann', kind: 'malware' }])
      client.forget()
      expect(client.integrationWarnings(SWAP)).toEqual([])
    })

    it('gives the warnings of the first provider alone when mixing is off', async () => {
      const files = { ...judge(OWN_BASE, 'Attila', { trustlessity: { level: 3 } }), ...judge(SECOND.address, 'Kann', { trustlessity: { level: 4 }, warnings: [{ kind: 'malware' }] }) }
      const { client } = slowFirst(files, { sources: [FIRST, SECOND], mix: false })
      await client.integrationFor(SWAP)
      expect(client.integrationWarnings(SWAP)).toEqual([])
    })

    it('shows the second provider, named, once the first could not be reached, or has no score for it', async () => {
      const second = judge(SECOND.address, 'Kann', { trustlessity: { level: 4 } })
      const down = slowFirst({ ...second, [`${OWN_BASE}/provider.json`]: { kind: 'failed', reason: 'down' } })
      down.hold()
      const askingDown = down.client.integrationFor(SWAP)
      await flush()
      expect(down.client.integrationKnown(SWAP)).toBeUndefined()
      down.release()
      await askingDown
      expect(down.client.integrationKnown(SWAP)).toMatchObject({ level: 4, by: 'Kann' })

      const none = slowFirst({ ...judge(OWN_BASE, 'Attila', undefined), ...second })
      none.hold()
      const askingNone = none.client.integrationFor(SWAP)
      await flush()
      expect(none.client.integrationKnown(SWAP)).toBeUndefined()
      none.release()
      await askingNone
      expect(none.client.integrationKnown(SWAP)).toMatchObject({ level: 4, by: 'Kann' })
    })

    it('keeps showing what the first provider settled while it is asked again', async () => {
      const files = { ...judge(OWN_BASE, 'Attila', { trustlessity: { level: 3 } }), ...judge(SECOND.address, 'Kann', { trustlessity: { level: 4 } }) }
      const { client, clock, hold } = slowFirst(files)
      await client.integrationFor(SWAP)
      clock.t = 11 * 60_000
      hold()
      void client.integrationFor(SWAP)
      await flush()
      expect(client.integrationKnown(SWAP)).toMatchObject({ level: 3, by: 'Attila' })
    })

    it('keeps showing the second provider, named, while a first one that could not be reached is asked again', async () => {
      const files: Record<string, FetchedJson> = { ...judge(SECOND.address, 'Kann', { trustlessity: { level: 4 } }), [`${OWN_BASE}/provider.json`]: { kind: 'failed', reason: 'down' } }
      const { client, clock, hold } = slowFirst(files)
      await client.integrationFor(SWAP)
      expect(client.integrationKnown(SWAP)).toMatchObject({ level: 4, by: 'Kann' })
      clock.t = 61_000
      hold()
      void client.integrationFor(SWAP)
      await flush()
      expect(client.integrationKnown(SWAP)).toMatchObject({ level: 4, by: 'Kann' })
    })

    it('shows the first provider\'s word once it settled, and the next one\'s when the first is turned off', async () => {
      const files = { ...judge(OWN_BASE, 'Attila', { trustlessity: { level: 3 } }), ...judge(SECOND.address, 'Kann', { trustlessity: { level: 4 } }) }
      const { client, state } = slowFirst(files)
      await client.integrationFor(SWAP)
      expect(client.integrationKnown(SWAP)).toMatchObject({ level: 3, by: 'Attila' })
      state.sources = [SECOND]
      expect(client.integrationKnown(SWAP)).toMatchObject({ level: 4, by: 'Kann' })
    })

    it('knows nothing when a provider not yet asked is put above one that settled the integration', async () => {
      const files = { ...judge(OWN_BASE, 'Attila', { trustlessity: { level: 3 } }), ...judge(SECOND.address, 'Kann', { trustlessity: { level: 4 } }) }
      const { client, state } = slowFirst(files, { sources: [SECOND], mix: true })
      await client.integrationFor(SWAP)
      expect(client.integrationKnown(SWAP)).toMatchObject({ level: 4, by: 'Kann' })
      state.sources = [FIRST, SECOND]
      expect(client.integrationKnown(SWAP)).toBeUndefined()
    })

    it('asks the first provider alone when mixing is off, and waits for it', async () => {
      const files = { ...judge(OWN_BASE, 'Attila', { trustlessity: { level: 3 } }), ...judge(SECOND.address, 'Kann', { trustlessity: { level: 4 } }) }
      const { client, hold, release } = slowFirst(files, { sources: [FIRST, SECOND], mix: false })
      hold()
      const asking = client.integrationFor(SWAP)
      await flush()
      expect(client.integrationKnown(SWAP)).toBeUndefined()
      release()
      await asking
      expect(client.integrationKnown(SWAP)).toMatchObject({ level: 3, by: 'Attila' })
    })
  })

  it('keeps what a provider settled while it cannot be asked, and stops knowing what a provider turned off, mixing off or forgetting leaves out', async () => {
    const files = judge(OWN_BASE, 'Attila', { trustlessity: { level: 3 } })
    const state = { sources: [FIRST], mix: true }
    const { client, clock } = clientOf(files, state)
    await client.integrationFor(SWAP)
    files[`${OWN_BASE}/provider.json`] = { kind: 'failed', reason: 'down' }
    clock.t = 11 * 60_000
    expect((await client.integrationFor(SWAP)).verdict).toMatchObject({ status: 'judged' })
    expect(client.integrationKnown(SWAP)).toMatchObject({ level: 3, by: 'Attila' })
    state.sources = []
    expect(client.integrationKnown(SWAP)).toBeUndefined()
    state.sources = [FIRST]
    expect(client.integrationKnown(SWAP)).toBeUndefined()
    files[`${OWN_BASE}/provider.json`] = ok({ standard: SCORE_STANDARD, name: 'Attila', bucketHexChars: 2 })
    await client.integrationFor(SWAP)
    expect(client.integrationKnown(SWAP)).toMatchObject({ level: 3 })
    client.forget()
    expect(client.integrationKnown(SWAP)).toBeUndefined()
  })
})
