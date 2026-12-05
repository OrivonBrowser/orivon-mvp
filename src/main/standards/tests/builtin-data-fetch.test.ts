// DATA_GATHERING_0_1's fetch group answered by the browser: what a page asks reaches the host as a request for the caller's own space, and
// what comes back is the file, its type and the identity the page supplied, with nothing that names the source.

import { describe, expect, it, vi } from 'vitest'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import type { CodeFailure, HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { createDataFetchProvider } from '../builtin-providers/data-fetch.js'
import type { BuiltinEnvironment, BuiltinVerifier } from '../builtin-providers/environment.js'
import type { ProviderContext } from '../standard-router.js'
import type { SourceRating } from '../../browsing/site-trust.js'
import { readerWordCounts } from '../../verifier/reader-word.js'

const SITE = 'https://app.example'
const APP = 'https://routed.example'
const NOW = 1_000_000
const ctx: ProviderContext = { depth: 1, deadlineAt: NOW + 20_000, signal: new AbortController().signal }
const env: BuiltinEnvironment = { now: () => NOW, partiesOf: (context) => context === ctx ? { caller: SITE } : undefined, routedApp: (origin) => origin === APP }
const TXID = 'A'.repeat(43)
const registry = createStandardRegistry(OFFICIAL_MODULES)

/** A reader whose word always counts: what the tests that are not about a reader's rating are run with. */
const counted = async (): Promise<boolean> => true

type Reply = HostReplies['record-fetch']
const served = (over: Partial<Extract<Reply, { ok: true }>> = {}): Reply => ({ ok: true, bytes: new Uint8Array([1, 2, 3]), identity: `arw:${TXID}`, ...over })
const failed = (failure: CodeFailure): Reply => ({ ok: false, failure, reason: 'the host\'s own words' })

function verifierOf (reply: Reply): { verifier: BuiltinVerifier, fetched: ReturnType<typeof vi.fn> } {
  const fetched = vi.fn(async () => reply)
  return { verifier: { verifierRecordFetch: fetched } as unknown as BuiltinVerifier, fetched }
}

async function codeOf (promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

describe('DATA_GATHERING_0_1 fetch over the browser\'s own sources', () => {
  it('asks the host for the file in the caller\'s own space, as the site that asked, and answers the bytes, the type and the identity', async () => {
    const { verifier, fetched } = verifierOf(served({ contentType: 'text/plain' }))
    const answer = await createDataFetchProvider(verifier, env, counted).call('DATA_GATHERING_0_1', 'fetch', ['arw', TXID, '/doc.txt', 500], ctx)
    expect(fetched).toHaveBeenCalledWith(SITE, 'arw', TXID, '/doc.txt', 500, 20_000, SITE, ctx.signal, undefined)
    expect(answer).toEqual({ bytes: new Uint8Array([1, 2, 3]), contentType: 'text/plain', identity: `arw:${TXID}` })
    expect(registry.checkResult('DATA_GATHERING_0_1', 'fetch', answer).ok).toBe(true)
  })

  it('tells the person\'s Uses page which source served, and the page nothing of it', async () => {
    const { verifier } = verifierOf(served({ servedBy: 'Arweave example' }))
    const noted: unknown[][] = []
    const answer = await createDataFetchProvider(verifier, { ...env, noteServed: (...note) => { noted.push(note) } }, counted).call('DATA_GATHERING_0_1', 'fetch', ['arw', TXID], ctx)
    expect(noted).toEqual([[SITE, 'DATA_GATHERING_0_1', 'fetch', 'Arweave example']])
    expect(Object.keys(answer as object).sort()).toEqual(['bytes', 'identity'])
  })

  it('reads up to the most the module allows when the page names no limit, and never past it', async () => {
    const { verifier, fetched } = verifierOf(served())
    const provider = createDataFetchProvider(verifier, env, counted)
    await provider.call('DATA_GATHERING_0_1', 'fetch', ['arw', TXID], ctx)
    await provider.call('DATA_GATHERING_0_1', 'fetch', ['arw', TXID, undefined, 10 * 1024 * 1024], ctx)
    expect(fetched.mock.calls.map((call) => [call[3], call[4]])).toEqual([[undefined, 4 * 1024 * 1024], [undefined, 4 * 1024 * 1024]])
  })

  it('leaves the content type out when the source gave none, and names no source in the answer', async () => {
    const { verifier } = verifierOf(served())
    const answer = await createDataFetchProvider(verifier, env, counted).call('DATA_GATHERING_0_1', 'fetch', ['arw', TXID], ctx)
    expect(Object.keys(answer as object).sort()).toEqual(['bytes', 'identity'])
  })

  it('says invalid to a request the host refused, limit to a file over the limit, and unavailable to everything else, in words that give the host\'s reason to no one', async () => {
    const answerOf = async (reply: Reply): Promise<string> => await codeOf(createDataFetchProvider(verifierOf(reply).verifier, env, counted).call('DATA_GATHERING_0_1', 'fetch', ['arw', TXID], ctx))
    expect(await answerOf(failed('refused'))).toBe('invalid')
    expect(await answerOf(failed('limit'))).toBe('limit')
    for (const failure of ['unavailable', 'unverifiable', 'not-found'] as const) expect(await answerOf(failed(failure))).toBe('unavailable')
    const error = await createDataFetchProvider(verifierOf(failed('unverifiable')).verifier, env, counted).call('DATA_GATHERING_0_1', 'fetch', ['arw', TXID], ctx).catch((thrown: Error) => thrown)
    expect(String(error)).not.toContain('the host\'s own words')
  })

  it('answers unavailable for a function it does not have and for a call that serves no one', async () => {
    const { verifier, fetched } = verifierOf(served())
    const provider = createDataFetchProvider(verifier, env, counted)
    expect(await codeOf(provider.call('DATA_GATHERING_0_1', 'mount', ['arw', TXID, 'key'], ctx))).toBe('unavailable')
    expect(await codeOf(provider.call('DATA_GATHERING_0_1', 'fetch', ['arw', TXID], { ...ctx }))).toBe('unavailable')
    expect(fetched).not.toHaveBeenCalled()
  })

  it('answers unavailable for an installed app on a tunnel, which the host would read on the direct route', async () => {
    const { verifier, fetched } = verifierOf(served())
    const routed: ProviderContext = { ...ctx }
    const routedEnv: BuiltinEnvironment = { ...env, partiesOf: (context) => context === routed ? { caller: APP } : undefined }
    expect(await codeOf(createDataFetchProvider(verifier, routedEnv, counted).call('DATA_GATHERING_0_1', 'fetch', ['arw', TXID], routed))).toBe('unavailable')
    expect(fetched).not.toHaveBeenCalled()
  })
})

describe('DATA_GATHERING_0_1 fetch and the rating of the reader whose word checked the bytes', () => {
  const READER = 'https://reader.example#ipfs@ipfs'
  const readOf = async (counts: (row: string) => Promise<boolean>, reply: Reply = served({ checkedBy: READER })): Promise<unknown> => await createDataFetchProvider(verifierOf(reply).verifier, env, counts).call('DATA_GATHERING_0_1', 'fetch', ['arw', TXID], ctx)
  /** The reader's rating, as the providers last gave it; changed between reads by a test. */
  const providers = (rating: SourceRating): { rating: SourceRating, counts: (row: string) => Promise<boolean>, asked: string[] } => {
    const state = { rating, asked: [] as string[] }
    return Object.defineProperties({ asked: state.asked, counts: async (row: string) => { state.asked.push(row); return await readerWordCounts(row, async () => state.rating) } }, {
      rating: { get: () => state.rating, set: (value: SourceRating) => { state.rating = value } }
    }) as ReturnType<typeof providers>
  }

  it('answers the content when nobody rated the reader, and tells the page nothing of the reader', async () => {
    const rated = providers('not rated')
    const answer = await readOf(rated.counts)
    expect(Object.keys(answer as object).sort()).toEqual(['bytes', 'identity'])
    expect(rated.asked).toEqual([READER])
  })

  it('answers unavailable, as for content no row checked, when a provider rates the reader Level 1', async () => {
    const rated = providers({ level: 1, by: 'a provider' })
    expect(await codeOf(readOf(rated.counts))).toBe('unavailable')
  })

  it('answers the content for a reader rated Level 2 or above', async () => {
    for (const level of [2, 3, 4] as const) expect(await codeOf(readOf(providers({ level, by: 'a provider' }).counts)), `Level ${String(level)}`).toBe('resolved')
  })

  it('reads the rating at each fetch: a reader that moves to Level 1 between two reads serves the first and not the second', async () => {
    const rated = providers({ level: 4, by: 'a provider' })
    expect(await codeOf(readOf(rated.counts))).toBe('resolved')
    rated.rating = { level: 1, by: 'a provider' }
    expect(await codeOf(readOf(rated.counts))).toBe('unavailable')
  })

  it('asks no one about content the host hashed itself, which names no reader', async () => {
    const rated = providers({ level: 1, by: 'a provider' })
    expect(await codeOf(readOf(rated.counts, served()))).toBe('resolved')
    expect(rated.asked).toEqual([])
  })
})

describe('the fetch group of DATA_GATHERING_0_1', () => {
  it('is answered by the browser and takes the type of the record as its key, with the four types a page may name and no web type', () => {
    const module = registry.lookup('DATA_GATHERING_0_1')
    expect(module?.keyedBy).toEqual({ arg: 'recordType', kind: 'record-type' })
    expect(registry.isCoreAnswered('DATA_GATHERING_0_1', 'fetch')).toBe(true)
    expect(registry.isCoreAnswered('DATA_GATHERING_0_1', 'gather')).toBe(false)
    for (const type of ['ipfs', 'bzz', 'arw', 'magnet']) expect(registry.checkCall('DATA_GATHERING_0_1', 'fetch', [type, 'x']).ok, type).toBe(true)
    for (const type of ['https', 'http', 'ddoc', 'ipns']) expect(registry.checkCall('DATA_GATHERING_0_1', 'fetch', [type, 'x']).ok, type).toBe(false)
  })

  it('has a result with no field that names the source', () => {
    const fields = Object.keys((registry.lookup('DATA_GATHERING_0_1')?.functions['fetch']?.result as { fields: object }).fields).sort()
    expect(fields).toEqual(['bytes', 'contentType', 'identity'])
  })
})
