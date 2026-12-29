import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMixedScoreClient } from '../mixed-score-client.js'
import { bucketOf, createScoreProviderClient } from '../score-provider-client.js'
import type { FetchedJson } from '../score-provider-client.js'
import type { CopyRead } from '../../../trust/operation-mix.js'
import { caip10For } from '../../../trust/operation-subject.js'
import { SCORE_STANDARD } from '../../../trust/score-provider.js'
import type { ScoreSource } from '../../../trust/score-mix.js'

const COPY = '0x4C0A1b6f5d6a8E9bB2f2A57C7E5F0c9b3D5E1a77'
const ADDRESS_ID = caip10For({ chainId: 1, address: COPY })!
const CODE_ID = 'evmcode:eip155:1:0xff57f28f656c69868fdeb4be6c6384dcab4ca2063756ff519b823536d862b82b:0xfaa23592aca10a6d8875b18ea86954e8eb6d8d72'
const FIRST: ScoreSource = { id: 'https://first.example#first', name: 'Attila', address: 'https://first.example/score' }
const SECOND: ScoreSource = { id: 'https://second.example#your-provider', name: 'Your provider', address: 'https://second.example/score' }
const ok = (body: unknown): FetchedJson => ({ kind: 'ok', body })
const COMMIT = { selector: '0xf14fcbc8', signature: 'commit(bytes32)', params: ['commitment'], does: 'Reserve a name for a minute', movesValue: false, grantsPower: false }

interface Rated { readonly id: string, readonly level: number, readonly functions?: readonly unknown[] }

/** A provider's files: its description and, for each rated id, the operation bucket that id is filed in. */
function filesOf (source: ScoreSource, ...rated: Rated[]): Record<string, FetchedJson> {
  const files: Record<string, FetchedJson> = { [`${source.address}/provider.json`]: ok({ standard: SCORE_STANDARD, name: source.name, bucketHexChars: 2 }) }
  for (const each of rated) {
    const bucket = bucketOf(each.id, 2)
    files[`${source.address}/operation/${bucket}.json`] = ok({
      standard: SCORE_STANDARD, subject: 'operation', bucket, entries: [{ id: each.id, name: 'A copy', evaluated: '2026-10-03', trustlessity: { level: each.level, privacy: false }, ...(each.functions === undefined ? {} : { functions: each.functions }) }]
    })
  }
  return files
}

function mixed (files: Record<string, FetchedJson>, sources: ScoreSource[], mix = true) {
  const asked: string[] = []
  const client = createMixedScoreClient({
    sources: () => sources,
    mixOn: () => mix,
    isDevEthName: () => false,
    fetchJson: async (url) => { asked.push(url); return files[url] ?? { kind: 'missing' } }
  })
  return { client, asked }
}

const read = (id: string): CopyRead => ({ kind: 'read', id })
const copyOf = (answer: CopyRead | Promise<CopyRead>) => vi.fn(async () => await answer)
const bucketsAsked = (asked: readonly string[]): string[] => asked.filter((url) => url.includes('/operation/')).map((url) => url.slice(url.lastIndexOf('/') + 1, -'.json'.length))

describe('a provider client asked about a copy\'s code identifier', () => {
  it('files it in the bucket of its SHA-256, like every identifier', async () => {
    const asked: string[] = []
    const files = filesOf(FIRST, { id: CODE_ID, level: 3 })
    const client = createScoreProviderClient({ providerAddress: () => FIRST.address, isDevEthName: () => false, fetchJson: async (url) => { asked.push(url); return files[url] ?? { kind: 'missing' } } })
    expect(await client.operationVerdictFor(CODE_ID)).toMatchObject({ status: 'judged', evaluation: { id: CODE_ID, trustlessity: { level: 3 } } })
    expect(bucketOf(CODE_ID, 2)).toBe('c7')
    expect(asked).toEqual([`${FIRST.address}/provider.json`, `${FIRST.address}/operation/c7.json`])
  })

  it('never looks up an identifier that is not exactly the form evmcodeFor writes', async () => {
    const asked: string[] = []
    const client = createScoreProviderClient({ providerAddress: () => FIRST.address, isDevEthName: () => false, fetchJson: async (url) => { asked.push(url); return { kind: 'missing' } } })
    for (const bad of [CODE_ID.toUpperCase(), CODE_ID.slice(0, -2), `${CODE_ID}:0x00`, CODE_ID.replace('evmcode:', ''), CODE_ID.replace('eip155:1:', 'eip155:0:')]) {
      expect(await client.operationVerdictFor(bad)).toEqual({ status: 'not-assessable', address: FIRST.address })
    }
    expect(asked).toEqual([])
  })
})

describe('the lookup order for a contract that may be a copy', () => {
  it('lets an entry under the address win, and never asks that provider for the code', async () => {
    const { client, asked } = mixed({ ...filesOf(FIRST, { id: ADDRESS_ID, level: 4 }, { id: CODE_ID, level: 1 }) }, [FIRST])
    const mix = await client.operationFor(ADDRESS_ID, undefined, undefined, copyOf(read(CODE_ID)))
    expect(mix.shown).toEqual({ level: 4, privacy: false, by: 'Attila' })
    expect(mix.code).toBeUndefined()
    expect(bucketsAsked(asked)).toEqual([bucketOf(ADDRESS_ID, 2)])
  })

  it('asks a provider with no entry for the address for the code, and counts what it finds as any judged entry', async () => {
    const { client } = mixed(filesOf(FIRST, { id: CODE_ID, level: 3, functions: [COMMIT] }), [FIRST])
    const mix = await client.operationFor(ADDRESS_ID, undefined, undefined, copyOf(read(CODE_ID)))
    expect(mix.shown).toEqual({ level: 3, privacy: false, by: 'Attila' })
    expect(mix.providers).toEqual([{ name: 'Attila', first: true, says: { level: 3 } }])
    expect(mix.functions).toEqual([{ by: 'Attila', functions: [COMMIT] }])
    expect(mix.named).toEqual({ name: 'A copy', by: 'Attila' })
    expect(mix.code).toBe('by-code')
  })

  it('asks each provider on its own: one found by address, the other by code, the lowest level shown', async () => {
    const files = { ...filesOf(FIRST, { id: ADDRESS_ID, level: 4 }), ...filesOf(SECOND, { id: CODE_ID, level: 2 }) }
    const { client, asked } = mixed(files, [FIRST, SECOND])
    const mix = await client.operationFor(ADDRESS_ID, undefined, undefined, copyOf(read(CODE_ID)))
    expect(mix.shown).toEqual({ level: 2, privacy: false, by: 'Your provider' })
    expect(mix.disagreeing).toEqual([{ by: 'Attila', level: 4 }])
    expect(mix.code).toBe('by-code')
    expect(asked.filter((url) => url.startsWith(FIRST.address) && url.includes('/operation/'))).toEqual([`${FIRST.address}/operation/${bucketOf(ADDRESS_ID, 2)}.json`])
  })

  it('leaves a provider with neither entry as it is, not judged, and says nothing of the code', async () => {
    const { client } = mixed(filesOf(FIRST), [FIRST])
    const mix = await client.operationFor(ADDRESS_ID, undefined, undefined, copyOf(read(CODE_ID)))
    expect(mix.shown).toBeNull()
    expect(mix.providers).toEqual([{ name: 'Attila', first: true, says: 'not-judged' }])
    expect(mix.code).toBeUndefined()
  })

  it.each(['not-proven', 'no-code', 'slot-not-address', 'timeout'] as const)('asks for no code when none was read (%s), and says why', async (why) => {
    const { client, asked } = mixed(filesOf(FIRST, { id: CODE_ID, level: 3 }), [FIRST])
    const mix = await client.operationFor(ADDRESS_ID, undefined, undefined, copyOf({ kind: 'none', why }))
    expect(mix.shown).toBeNull()
    expect(mix.providers).toEqual([{ name: 'Attila', first: true, says: 'not-judged' }])
    expect(mix.code).toBe(why)
    expect(bucketsAsked(asked)).toEqual([bucketOf(ADDRESS_ID, 2)])
  })

  it('says why only when a provider wanted the code: an address that answered every provider needs none', async () => {
    const { client } = mixed(filesOf(FIRST, { id: ADDRESS_ID, level: 3 }), [FIRST])
    const mix = await client.operationFor(ADDRESS_ID, undefined, undefined, copyOf({ kind: 'none', why: 'not-proven' }))
    expect(mix.code).toBeUndefined()
  })

  it('reads a code lookup that could not be answered as no answer, which is not the same as no entry', async () => {
    const files = { ...filesOf(FIRST), [`${FIRST.address}/operation/${bucketOf(CODE_ID, 2)}.json`]: { kind: 'failed', reason: 'down' } satisfies FetchedJson }
    const { client } = mixed(files, [FIRST])
    const mix = await client.operationFor(ADDRESS_ID, undefined, undefined, copyOf(read(CODE_ID)))
    expect(mix.providers).toEqual([{ name: 'Attila', first: true, says: 'no-answer' }])
    expect(mix.code).toBeUndefined()
  })

  it('starts the read beside the lookups by address, before any file is fetched, once for the call', async () => {
    const order: string[] = []
    const files = { ...filesOf(FIRST), ...filesOf(SECOND) }
    const client = createMixedScoreClient({
      sources: () => [FIRST, SECOND],
      mixOn: () => true,
      isDevEthName: () => false,
      fetchJson: async (url) => { order.push(url); return files[url] ?? { kind: 'missing' } }
    })
    const thunk = vi.fn(async (): Promise<CopyRead> => { order.push('read'); return read(CODE_ID) })
    await client.operationFor(ADDRESS_ID, undefined, undefined, thunk)
    expect(thunk).toHaveBeenCalledTimes(1)
    expect(order[0]).toBe('read')
  })

  it('does not read when no provider is on, and reads for the first provider alone when mixing is off', async () => {
    const none = copyOf(read(CODE_ID))
    await mixed({}, []).client.operationFor(ADDRESS_ID, undefined, undefined, none)
    expect(none).not.toHaveBeenCalled()
    const files = { ...filesOf(FIRST), ...filesOf(SECOND, { id: CODE_ID, level: 2 }) }
    const solo = mixed(files, [FIRST, SECOND], false)
    const one = copyOf(read(CODE_ID))
    expect((await solo.client.operationFor(ADDRESS_ID, undefined, undefined, one)).shown).toBeNull()
    expect(one).toHaveBeenCalledTimes(1)
    expect(solo.asked.some((url) => url.startsWith(SECOND.address))).toBe(false)
  })

  it('does not wait on the read for an address that every provider answered', async () => {
    const { client } = mixed(filesOf(FIRST, { id: ADDRESS_ID, level: 3 }), [FIRST])
    const never = vi.fn(async () => await new Promise<CopyRead>(() => undefined))
    expect((await client.operationFor(ADDRESS_ID, undefined, undefined, never)).shown).toMatchObject({ level: 3 })
  })

  it('keeps asking as it did with no read to make', async () => {
    const { client, asked } = mixed(filesOf(FIRST, { id: ADDRESS_ID, level: 3 }), [FIRST])
    expect((await client.operationFor(ADDRESS_ID)).shown).toMatchObject({ level: 3 })
    expect(bucketsAsked(asked)).toEqual([bucketOf(ADDRESS_ID, 2)])
  })

  it('asks the origin\'s route for the code bucket as for the address bucket', async () => {
    const seen: Array<string | undefined> = []
    const files = filesOf(FIRST, { id: CODE_ID, level: 3 })
    const client = createMixedScoreClient({ sources: () => [FIRST], mixOn: () => true, isDevEthName: () => false, fetchJson: async (url, origin) => { if (url.includes('/operation/')) seen.push(origin); return files[url] ?? { kind: 'missing' } } })
    await client.operationFor(ADDRESS_ID, undefined, 'https://shop.example', copyOf(read(CODE_ID)))
    expect(seen).toEqual(['https://shop.example', 'https://shop.example'])
  })
})

describe('the lookup order inside the confirmation\'s wait', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('passes over a provider whose read has not come in time, as still being asked, and says the read was late', async () => {
    const { client } = mixed(filesOf(FIRST, { id: CODE_ID, level: 3 }), [FIRST])
    const pending = client.operationFor(ADDRESS_ID, 1500, undefined, copyOf(new Promise<CopyRead>(() => undefined)))
    await vi.advanceTimersByTimeAsync(1500)
    const mix = await pending
    expect(mix.providers).toEqual([{ name: 'Attila', first: true, says: 'asking' }])
    expect(mix.shown).toBeNull()
    expect(mix.code).toBe('timeout')
  })

  it('shares one wait between the lookup by address and the lookup by code', async () => {
    let release: () => void = () => undefined
    const held = new Promise<void>((resolve) => { release = resolve })
    const files = filesOf(FIRST, { id: CODE_ID, level: 3 })
    const client = createMixedScoreClient({
      sources: () => [FIRST],
      mixOn: () => true,
      isDevEthName: () => false,
      fetchJson: async (url) => { if (url.endsWith(`/${bucketOf(CODE_ID, 2)}.json`)) await held; return files[url] ?? { kind: 'missing' } }
    })
    const copy = copyOf(new Promise<CopyRead>((resolve) => { setTimeout(() => { resolve(read(CODE_ID)) }, 900) }))
    const asking = client.operationFor(ADDRESS_ID, 1500, undefined, copy)
    await vi.advanceTimersByTimeAsync(1499)
    let done = false
    void asking.then(() => { done = true })
    await vi.advanceTimersByTimeAsync(0)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect((await asking).providers).toEqual([{ name: 'Attila', first: true, says: 'asking' }])
    release()
    await vi.advanceTimersByTimeAsync(0)
    const next = await client.operationFor(ADDRESS_ID, 1500, undefined, copyOf(read(CODE_ID)))
    expect(next.shown).toEqual({ level: 3, privacy: false, by: 'Attila' })
    expect(next.code).toBe('by-code')
  })
})
