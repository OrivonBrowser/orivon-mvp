import { describe, expect, it } from 'vitest'
import { createMixedScoreClient } from '../mixed-score-client.js'
import { bucketOf, createScoreProviderClient } from '../score-provider-client.js'
import type { FetchedJson } from '../score-provider-client.js'
import { confirmedBy } from '../../../trust/operation-mix.js'
import { caip10For } from '../../../trust/operation-subject.js'
import { SCORE_STANDARD } from '../../../trust/score-provider.js'
import type { ScoreSource } from '../../../trust/score-mix.js'

const BASE = 'http://127.0.0.1:7860/score'
const DESCRIPTOR = { standard: SCORE_STANDARD, name: 'Test provider', bucketHexChars: 2 }
const USDC = caip10For({ chainId: 1, address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' })!
const ok = (body: unknown): FetchedJson => ({ kind: 'ok', body })

/** A provider's operation bucket holding one evaluation of `id`. */
const operationBucket = (id: string, level: number, privacy = false): FetchedJson => ok({
  standard: SCORE_STANDARD, subject: 'operation', bucket: bucketOf(id, 2), entries: [{ id, name: 'USDC', evaluated: '2026-10-03', trustlessity: { level, privacy } }]
})
const filesOf = (address: string, name: string, rated?: { id: string, level: number, privacy?: boolean }): Record<string, FetchedJson> => ({
  [`${address}/provider.json`]: ok({ ...DESCRIPTOR, name }),
  ...(rated === undefined ? {} : { [`${address}/operation/${bucketOf(rated.id, 2)}.json`]: operationBucket(rated.id, rated.level, rated.privacy) })
})

function clientOf (files: Record<string, FetchedJson>, clock = { t: 0 }, log?: (line: string) => void) {
  const asked: Array<{ url: string, origin: string | undefined }> = []
  const client = createScoreProviderClient({
    providerAddress: () => BASE,
    isDevEthName: () => false,
    fetchJson: async (url, origin) => { asked.push({ url, origin }); return files[url] ?? { kind: 'missing' } },
    now: () => clock.t,
    ...(log !== undefined && { log })
  })
  return { client, asked, clock }
}

describe('the operation lookup of a score provider client', () => {
  it('reads the operation bucket of the CAIP-10 account, after the description, and no other subject', async () => {
    const { client, asked } = clientOf(filesOf(BASE, 'Test provider', { id: USDC, level: 3, privacy: false }))
    expect(await client.operationVerdictFor(USDC)).toMatchObject({ status: 'judged', provider: { name: 'Test provider', address: BASE }, evaluation: { id: USDC, trustlessity: { level: 3, privacy: false } } })
    expect(asked.map((entry) => entry.url)).toEqual([`${BASE}/provider.json`, `${BASE}/operation/${bucketOf(USDC, 2)}.json`])
  })

  it('asks only for the bucket, never the chain or the address', async () => {
    const { client, asked } = clientOf(filesOf(BASE, 'Test provider', { id: USDC, level: 3 }))
    await client.operationVerdictFor(USDC)
    expect(asked.some(({ url }) => url.includes('a0b8') || url.includes('eip155'))).toBe(false)
  })

  it('reads a Level 5 with privacy, which the operation scale allows', async () => {
    const { client } = clientOf(filesOf(BASE, 'Test provider', { id: USDC, level: 5, privacy: true }))
    expect(await client.operationVerdictFor(USDC)).toMatchObject({ status: 'judged', evaluation: { trustlessity: { level: 5, privacy: true } } })
  })

  it('has no score for a bucket the provider lacks or an entry that is not this account, and no score for a level off the operation scale', async () => {
    expect(await clientOf(filesOf(BASE, 'Test provider')).client.operationVerdictFor(USDC)).toEqual({ status: 'no-score', provider: { name: 'Test provider', address: BASE } })
    const other = caip10For({ chainId: 1, address: `0x${'1'.repeat(40)}` })!
    const sharedBucket = ok({ standard: SCORE_STANDARD, subject: 'operation', bucket: bucketOf(USDC, 2), entries: [{ id: other, name: 'Other', evaluated: '2026-10-03', trustlessity: { level: 3 } }] })
    const wrongEntry = { ...filesOf(BASE, 'Test provider'), [`${BASE}/operation/${bucketOf(USDC, 2)}.json`]: sharedBucket }
    expect(await clientOf(wrongEntry).client.operationVerdictFor(USDC)).toMatchObject({ status: 'no-score' })
    expect(await clientOf(filesOf(BASE, 'Test provider', { id: USDC, level: 6 })).client.operationVerdictFor(USDC)).toMatchObject({ status: 'no-score' })
  })

  it('is unreachable when the bucket is a website bucket or the fetch failed', async () => {
    const site = ok({ standard: SCORE_STANDARD, subject: 'website', bucket: bucketOf(USDC, 2), entries: [] })
    const files = { ...filesOf(BASE, 'Test provider'), [`${BASE}/operation/${bucketOf(USDC, 2)}.json`]: site }
    expect(await clientOf(files).client.operationVerdictFor(USDC)).toMatchObject({ status: 'unreachable', reason: expect.stringMatching(/different bucket/) })
    const failing = { ...filesOf(BASE, 'Test provider'), [`${BASE}/operation/${bucketOf(USDC, 2)}.json`]: { kind: 'failed', reason: 'down' } satisfies FetchedJson }
    expect(await clientOf(failing).client.operationVerdictFor(USDC)).toMatchObject({ status: 'unreachable', reason: 'down' })
  })

  it('never looks up a value that is not a CAIP-10 account, and asks nobody when no provider is set', async () => {
    const { client, asked } = clientOf(filesOf(BASE, 'Test provider', { id: USDC, level: 3 }))
    for (const bad of [undefined, 'sha256:' + 'ab'.repeat(32), USDC.replace(/[a-f]/g, (c) => c.toUpperCase()), 'caip10:eip155:1', USDC.slice('caip10:'.length)]) {
      expect(await client.operationVerdictFor(bad)).toEqual({ status: 'not-assessable', address: BASE })
    }
    expect(asked).toEqual([])
    const off = createScoreProviderClient({ providerAddress: () => ' ', isDevEthName: () => false, fetchJson: async () => ({ kind: 'missing' }) })
    expect(await off.operationVerdictFor(USDC)).toEqual({ status: 'off' })
  })

  it('keeps one cache per app asked for, so one app\'s lookup is never answered from another route\'s', async () => {
    const { client, asked } = clientOf(filesOf(BASE, 'Test provider', { id: USDC, level: 3 }))
    await client.operationVerdictFor(USDC, undefined, 'https://a.example')
    await client.operationVerdictFor(USDC, undefined, 'https://a.example')
    await client.operationVerdictFor(USDC, undefined, 'https://b.example')
    const buckets = asked.filter(({ url }) => url.includes('/operation/'))
    expect(buckets.map(({ origin }) => origin)).toEqual(['https://a.example', 'https://b.example'])
  })

  it('does not read a rating from memory when the provider cannot be asked again', async () => {
    const files = filesOf(BASE, 'Test provider', { id: USDC, level: 4 })
    const { client, clock } = clientOf(files)
    expect(await client.operationVerdictFor(USDC)).toMatchObject({ status: 'judged' })
    clock.t += 11 * 60_000
    files[`${BASE}/operation/${bucketOf(USDC, 2)}.json`] = { kind: 'failed', reason: 'down' }
    expect(await client.operationVerdictFor(USDC)).toMatchObject({ status: 'unreachable' })
  })

  it('answers pending past the wait and keeps the lookup for the next ask', async () => {
    let release: () => void = () => undefined
    const held = new Promise<void>((resolve) => { release = resolve })
    const files = filesOf(BASE, 'Test provider', { id: USDC, level: 3 })
    const client = createScoreProviderClient({
      providerAddress: () => BASE,
      isDevEthName: () => false,
      fetchJson: async (url) => { if (url.includes('/operation/')) await held; return files[url] ?? { kind: 'missing' } }
    })
    expect(await client.operationVerdictFor(USDC, 20)).toEqual({ status: 'pending', address: BASE })
    release()
    expect(await client.operationVerdictFor(USDC, 1000)).toMatchObject({ status: 'judged' })
  })
})

describe('the functions an operation rating lists', () => {
  const COMMIT = { selector: '0xf14fcbc8', signature: 'commit(bytes32)', params: ['commitment'], does: 'Reserve a name for a minute', movesValue: false, grantsPower: false }
  const withFunctions = (functions: unknown): Record<string, FetchedJson> => ({
    [`${BASE}/provider.json`]: ok({ ...DESCRIPTOR, name: 'Test provider' }),
    [`${BASE}/operation/${bucketOf(USDC, 2)}.json`]: ok({
      standard: SCORE_STANDARD, subject: 'operation', bucket: bucketOf(USDC, 2), entries: [{ id: USDC, name: 'USDC', evaluated: '2026-10-03', trustlessity: { level: 3, privacy: false }, functions }]
    })
  })

  it('hands the functions it could read to the verdict, and logs nothing when it read them all', async () => {
    const lines: string[] = []
    const { client } = clientOf(withFunctions([COMMIT]), { t: 0 }, (line) => { lines.push(line) })
    expect(await client.operationVerdictFor(USDC)).toMatchObject({ status: 'judged', evaluation: { functions: [COMMIT] } })
    expect(lines).toEqual([])
  })

  it('logs the provider and a fixed reason for each kind of function it skipped, and never what the provider sent', async () => {
    const lines: string[] = []
    const files = withFunctions([COMMIT, { ...COMMIT, selector: '0xAB', does: 'SECRET-WORDS' }, 'SECRET-WORDS', { ...COMMIT, selector: '0x00000001', signature: 'bad(uint)', params: ['SECRET-NAME'] }, { ...COMMIT, selector: '0xCD' }])
    const { client } = clientOf(files, { t: 0 }, (line) => { lines.push(line) })
    expect(await client.operationVerdictFor(USDC)).toMatchObject({ status: 'judged', evaluation: { trustlessity: { level: 3 }, functions: [COMMIT] } })
    expect(lines).toEqual([
      '[score-functions] Test provider: skipped 2 (selector-form)',
      '[score-functions] Test provider: skipped 1 (not-an-object)',
      '[score-functions] Test provider: skipped 1 (unknown-type)'
    ])
    for (const line of lines) expect(line).not.toMatch(/SECRET|127\.0\.0\.1|http|0x|caip10|eip155/)
  })

  it('logs a list it ignored whole, and keeps the level', async () => {
    const lines: string[] = []
    const { client } = clientOf(withFunctions({ not: 'a list' }), { t: 0 }, (line) => { lines.push(line) })
    expect(await client.operationVerdictFor(USDC)).toMatchObject({ status: 'judged', evaluation: { trustlessity: { level: 3 } } })
    expect(lines).toEqual(['[score-functions] Test provider: skipped 1 (list-form)'])
  })

  it('says each reason once while the file it comes from is kept, and again after', async () => {
    const lines: string[] = []
    const { client, clock } = clientOf(withFunctions('x'), { t: 0 }, (line) => { lines.push(line) })
    await client.operationVerdictFor(USDC)
    await client.operationVerdictFor(USDC)
    expect(lines).toHaveLength(1)
    clock.t += 11 * 60_000
    await client.operationVerdictFor(USDC)
    expect(lines).toHaveLength(2)
  })

  it('does not log for a provider that lists none, whatever it is asked', async () => {
    const lines: string[] = []
    const { client } = clientOf(filesOf(BASE, 'Test provider', { id: USDC, level: 3 }), { t: 0 }, (line) => { lines.push(line) })
    await client.operationVerdictFor(USDC)
    expect(lines).toEqual([])
  })
})

describe('the name calls an operation rating lists', () => {
  const CALL = `sha256:${'0a'.repeat(32)}`
  const withNameCalls = (nameCalls: unknown): Record<string, FetchedJson> => ({
    [`${BASE}/provider.json`]: ok({ ...DESCRIPTOR, name: 'Test provider' }),
    [`${BASE}/operation/${bucketOf(USDC, 2)}.json`]: ok({
      standard: SCORE_STANDARD, subject: 'operation', bucket: bucketOf(USDC, 2), entries: [{ id: USDC, name: 'USDC', evaluated: '2026-10-03', trustlessity: { level: 3, privacy: false }, nameCalls }]
    })
  })

  it('hands the hashes it read to the verdict, and logs nothing when it read them all', async () => {
    const lines: string[] = []
    const { client } = clientOf(withNameCalls([CALL]), { t: 0 }, (line) => { lines.push(line) })
    expect(await client.operationVerdictFor(USDC)).toMatchObject({ status: 'judged', evaluation: { trustlessity: { level: 3 }, nameCalls: [CALL] } })
    expect(lines).toEqual([])
  })

  it('logs the provider and a fixed reason for each kind of entry it skipped, and never what the provider sent', async () => {
    const lines: string[] = []
    const { client } = clientOf(withNameCalls([CALL, 'SECRET-WORDS', { secret: 'SECRET-WORDS' }, `sha256:${'AB'.repeat(32)}`]), { t: 0 }, (line) => { lines.push(line) })
    expect(await client.operationVerdictFor(USDC)).toMatchObject({ status: 'judged', evaluation: { trustlessity: { level: 3 }, nameCalls: [CALL] } })
    expect(lines).toEqual(['[score-name-calls] Test provider: skipped 3 (entry-form)'])
    for (const line of lines) expect(line).not.toMatch(/SECRET|127\.0\.0\.1|http|sha256|caip10|eip155/i)
  })

  it('logs a list it ignored whole, keeps the level, and says the same reason of a list and of a list of functions apart', async () => {
    const lines: string[] = []
    const files = withNameCalls({ not: 'a list' })
    const entry = (files[`${BASE}/operation/${bucketOf(USDC, 2)}.json`] as { body: { entries: Array<Record<string, unknown>> } }).body.entries[0]!
    entry['functions'] = 'also not a list'
    const { client } = clientOf(files, { t: 0 }, (line) => { lines.push(line) })
    expect(await client.operationVerdictFor(USDC)).toMatchObject({ status: 'judged', evaluation: { trustlessity: { level: 3 } } })
    expect(lines).toEqual(['[score-functions] Test provider: skipped 1 (list-form)', '[score-name-calls] Test provider: skipped 1 (list-form)'])
  })

  it('says each reason once while the file it comes from is kept, and again after', async () => {
    const lines: string[] = []
    const { client, clock } = clientOf(withNameCalls('x'), { t: 0 }, (line) => { lines.push(line) })
    await client.operationVerdictFor(USDC)
    await client.operationVerdictFor(USDC)
    expect(lines).toHaveLength(1)
    clock.t += 11 * 60_000
    await client.operationVerdictFor(USDC)
    expect(lines).toHaveLength(2)
  })

  it('reads an evaluation that lists none as it always did: no hashes, no line', async () => {
    const lines: string[] = []
    const { client } = clientOf(filesOf(BASE, 'Test provider', { id: USDC, level: 3 }), { t: 0 }, (line) => { lines.push(line) })
    const verdict = await client.operationVerdictFor(USDC)
    expect(verdict).toMatchObject({ status: 'judged' })
    expect(verdict.status === 'judged' && verdict.evaluation).not.toHaveProperty('nameCalls')
    expect(lines).toEqual([])
  })
})

describe('the operation lookup across several providers', () => {
  const FIRST: ScoreSource = { id: 'https://first.example#first', name: 'Attila', address: 'https://first.example/score' }
  const SECOND: ScoreSource = { id: 'https://second.example#your-provider', name: 'Your provider', address: 'https://second.example/score' }

  function mixed (files: Record<string, FetchedJson>, state: { sources: ScoreSource[], mix: boolean }) {
    const asked: string[] = []
    const client = createMixedScoreClient({
      sources: () => state.sources,
      mixOn: () => state.mix,
      isDevEthName: () => false,
      fetchJson: async (url) => { asked.push(url); return files[url] ?? { kind: 'missing' } }
    })
    return { client, asked }
  }

  it('shows the lowest level the providers that answered gave, and lists every answer', async () => {
    const files = { ...filesOf(FIRST.address, 'Attila', { id: USDC, level: 4 }), ...filesOf(SECOND.address, 'Kann', { id: USDC, level: 2 }) }
    const { client } = mixed(files, { sources: [FIRST, SECOND], mix: true })
    const mix = await client.operationFor(USDC)
    expect(mix.shown).toEqual({ level: 2, privacy: false, by: 'Kann' })
    expect(mix.disagreeing).toEqual([{ by: 'Attila', level: 4 }])
    expect(mix.providers).toEqual([{ name: 'Attila', first: true, says: { level: 4 } }, { name: 'Kann', first: false, says: { level: 2 } }])
  })

  it('carries what each provider confirms on its row, and only a hash every provider lists is confirmed', async () => {
    const CALL = `sha256:${'0a'.repeat(32)}`
    const OTHER = `sha256:${'f0'.repeat(32)}`
    const listing = (address: string, name: string, nameCalls: string[]): Record<string, FetchedJson> => ({
      [`${address}/provider.json`]: ok({ ...DESCRIPTOR, name }),
      [`${address}/operation/${bucketOf(USDC, 2)}.json`]: ok({ standard: SCORE_STANDARD, subject: 'operation', bucket: bucketOf(USDC, 2), entries: [{ id: USDC, name: 'USDC', evaluated: '2026-10-03', trustlessity: { level: 3 }, nameCalls }] })
    })
    const files = { ...listing(FIRST.address, 'Attila', [CALL, OTHER]), ...listing(SECOND.address, 'Kann', [CALL]) }
    const mix = await mixed(files, { sources: [FIRST, SECOND], mix: true }).client.operationFor(USDC)
    expect(mix.providers).toEqual([{ name: 'Attila', first: true, says: { level: 3 }, nameCalls: [CALL, OTHER] }, { name: 'Kann', first: false, says: { level: 3 }, nameCalls: [CALL] }])
    expect(confirmedBy(CALL, mix.providers)).toEqual({ kind: 'confirmed', by: ['Attila', 'Kann'] })
    expect(confirmedBy(OTHER, mix.providers)).toEqual({ kind: 'dormant', why: 'unconfirmed' })
    const first = await mixed(files, { sources: [FIRST, SECOND], mix: false }).client.operationFor(USDC)
    expect(confirmedBy(OTHER, first.providers)).toEqual({ kind: 'confirmed', by: ['Attila'] })
  })

  it('is not rated when no provider has the contract, and when none is on', async () => {
    const { client } = mixed({ ...filesOf(FIRST.address, 'Attila') }, { sources: [FIRST], mix: true })
    expect((await client.operationFor(USDC)).shown).toBeNull()
    expect((await mixed({}, { sources: [], mix: true }).client.operationFor(USDC)).providers).toEqual([])
  })

  it('asks the first provider alone when mixing is off', async () => {
    const files = { ...filesOf(FIRST.address, 'Attila'), ...filesOf(SECOND.address, 'Kann', { id: USDC, level: 2 }) }
    const { client, asked } = mixed(files, { sources: [FIRST, SECOND], mix: false })
    expect((await client.operationFor(USDC)).shown).toBeNull()
    expect(asked.some((url) => url.startsWith(SECOND.address))).toBe(false)
  })
})
