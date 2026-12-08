// What the IPFS provider answers of the node's own reads (`IPFS_0_3`'s `block`, `providers` and `nameRecord`), through the router and against the shape the
// standard declares: each is a question to the host, whose reply the provider maps to the page's words, and each is counted by how it ended for the report.
import { describe, expect, it, vi } from 'vitest'
import { topLevel } from '../../../standards/call-context.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import type { BuiltinEnvironment, BuiltinVerifier } from '../builtin-providers/environment.js'
import { createIpfsProvider } from '../builtin-providers/ipfs.js'
import type { IpfsReadEnding, IpfsReadFunction } from '../builtin-providers/ipfs-read-counts.js'
import { createCallTracker } from '../call-tracker.js'
import { createStandardRouter } from '../standard-router.js'

const SITE = 'https://site.example'
const CID = 'bafybeiczsscdsbs7ffqz55asqdf3smv6klcw3gofszvwlyarci47bgf354'
const NAME = 'k51qzi5uqu5dh9ihj3pzdy9b88njuiyxo2gj0luujl4g1mv4rhtvqsr5hjpyl5'
const PEER = '12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'
const never = new AbortController().signal
const registry = createStandardRegistry(OFFICIAL_MODULES)

function build (replies: { block?: HostReplies['ipfs-block'], providers?: HostReplies['ipfs-providers'], record?: HostReplies['ipns-record'] | Error } = {}) {
  const block = vi.fn(async () => replies.block ?? { ok: true as const, bytes: new Uint8Array([1, 2, 3]) })
  const providers = vi.fn(async () => replies.providers ?? { ok: true as const, providers: { count: 3, complete: false, peers: [PEER] } })
  const record = vi.fn(async () => { if (replies.record instanceof Error) throw replies.record; return replies.record ?? { ok: true as const, answer: { state: 'none' as const } } })
  const verifier = { verifierIpfsBlock: block, verifierIpfsProviders: providers, verifierIpnsRecord: record } as unknown as BuiltinVerifier
  const noted: Array<[IpfsReadFunction, IpfsReadEnding]> = []
  const env: BuiltinEnvironment = { now: Date.now, partiesOf: () => ({ caller: SITE }), routedApp: () => false, noteIpfsRead: (fn, ending) => { noted.push([fn, ending]) } }
  const router = createStandardRouter({
    registry: registry.asView(),
    providers: { providersFor: () => [createIpfsProvider(verifier, env)], coreFor: () => [] },
    now: Date.now,
    tracker: createCallTracker({ now: Date.now })
  })
  const ask = async (fn: string, args: unknown[]): Promise<unknown> => await router.call({ ...topLevel(SITE, Date.now(), 10_000), code: 'IPFS_0_3', fn, args }, never)
  return { ask, block, providers, record, noted }
}

async function failure (promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

describe('block', () => {
  it('answers the bytes the host checked, asking for the caller\'s own partition unless the network alone is wanted', async () => {
    const { ask, block, noted } = build()
    expect(await ask('block', [CID])).toEqual(new Uint8Array([1, 2, 3]))
    expect(block).toHaveBeenLastCalledWith(SITE, CID, false, expect.any(Number), SITE, expect.anything(), undefined)
    await ask('block', [CID, { network: true }])
    expect(block).toHaveBeenLastCalledWith(SITE, CID, true, expect.any(Number), SITE, expect.anything(), undefined)
    await ask('block', [CID, {}])
    expect(block).toHaveBeenLastCalledWith(SITE, CID, false, expect.any(Number), SITE, expect.anything(), undefined)
    expect(noted).toEqual([['block', 'answered'], ['block', 'answered'], ['block', 'answered']])
  })

  it('says each way the host could not answer in the page\'s words, and counts it', async () => {
    for (const [failure_, code, ending] of [['refused', 'invalid', 'refused'], ['limit', 'limit', 'limit'], ['unverifiable', 'unavailable', 'unverifiable'], ['not-found', 'unavailable', 'notFound'], ['unavailable', 'unavailable', 'unavailable']] as const) {
      const { ask, noted } = build({ block: { ok: false, failure: failure_, reason: 'because' } })
      expect(await failure(ask('block', [CID])), failure_).toBe(code)
      expect(noted, failure_).toEqual([['block', ending]])
    }
  })

  it('is invalid before the host is asked when the arguments do not fit the standard', async () => {
    const { ask, block, noted } = build()
    for (const args of [[], [7], [CID, { network: 'yes' }], [CID, { stray: true }], ['x'.repeat(201)]]) expect(await failure(ask('block', args)), JSON.stringify(args)).toBe('invalid')
    expect(block).not.toHaveBeenCalled()
    expect(noted).toEqual([])
  })
})

describe('providers', () => {
  it('asks for eight seconds and twenty peers unless the page says otherwise, and answers what the host listed', async () => {
    const { ask, providers, noted } = build()
    expect(await ask('providers', [CID])).toEqual({ count: 3, complete: false, peers: [PEER] })
    expect(providers).toHaveBeenLastCalledWith(SITE, CID, 8_000, 20, expect.any(Number), SITE, expect.anything(), undefined)
    await ask('providers', [CID, { timeoutMs: 2_500, max: 5 }])
    expect(providers).toHaveBeenLastCalledWith(SITE, CID, 2_500, 5, expect.any(Number), SITE, expect.anything(), undefined)
    expect(noted).toEqual([['providers', 'answered'], ['providers', 'answered']])
  })

  it('answers limit while a lookup of this site or two on the computer run, and counts it', async () => {
    const { ask, noted } = build({ providers: { ok: false, failure: 'limit', reason: 'running' } })
    expect(await failure(ask('providers', [CID]))).toBe('limit')
    expect(noted).toEqual([['providers', 'limit']])
  })

  it('is invalid before the host is asked for a time or a number of peers outside what the standard allows', async () => {
    const { ask, providers } = build()
    for (const options of [{ timeoutMs: 999 }, { timeoutMs: 30_001 }, { max: 0 }, { max: 65 }, { max: 1.5 }]) expect(await failure(ask('providers', [CID, options])), JSON.stringify(options)).toBe('invalid')
    expect(providers).not.toHaveBeenCalled()
  })
})

describe('nameRecord', () => {
  it('answers a record with its bytes, value, sequence and end, as the standard declares them', async () => {
    const record = new Uint8Array([9, 9])
    const { ask, noted } = build({ record: { ok: true, answer: { state: 'found', record, value: `/ipfs/${CID}`, sequence: 4, validUntil: 1_900_000_000_000 } } })
    const answer = await ask('nameRecord', [NAME])
    expect(answer).toEqual({ state: 'found', record, value: `/ipfs/${CID}`, sequence: 4, validUntil: 1_900_000_000_000 })
    expect(registry.checkResult('IPFS_0_3', 'nameRecord', answer).ok).toBe(true)
    expect(noted).toEqual([['nameRecord', 'answered']])
  })

  it('leaves the sequence out when the host had none a number can hold', async () => {
    const { ask } = build({ record: { ok: true, answer: { state: 'found', record: new Uint8Array([1]), value: '/ipfs/x', validUntil: 5 } } })
    expect(await ask('nameRecord', [NAME])).toEqual({ state: 'found', record: new Uint8Array([1]), value: '/ipfs/x', validUntil: 5 })
  })

  it('answers none for a name the node says has no record, and ended with the sequence and end of the record that ended', async () => {
    const none = build({ record: { ok: true, answer: { state: 'none' } } })
    expect(await none.ask('nameRecord', [NAME])).toEqual({ state: 'none' })
    const ended = build({ record: { ok: true, answer: { state: 'ended', sequence: 7, validUntil: 1_000 } } })
    const answer = await ended.ask('nameRecord', [NAME])
    expect(answer).toEqual({ state: 'ended', sequence: 7, validUntil: 1_000 })
    expect(registry.checkResult('IPFS_0_3', 'nameRecord', answer).ok).toBe(true)
    expect([...none.noted, ...ended.noted]).toEqual([['nameRecord', 'none'], ['nameRecord', 'ended']])
  })

  it('says each way the host could not answer in the page\'s words, and counts a host that did not answer at all as unavailable', async () => {
    const refused = build({ record: { ok: false, failure: 'refused', reason: 'not a key' } })
    expect(await failure(refused.ask('nameRecord', [NAME]))).toBe('invalid')
    expect(refused.noted).toEqual([['nameRecord', 'refused']])
    const lied = build({ record: { ok: false, failure: 'unverifiable', reason: 'forged' } })
    expect(await failure(lied.ask('nameRecord', [NAME]))).toBe('unavailable')
    expect(lied.noted).toEqual([['nameRecord', 'unverifiable']])
    const silent = build({ record: new Error('the host did not answer') })
    expect(await failure(silent.ask('nameRecord', [NAME]))).not.toBe('resolved')
    expect(silent.noted).toEqual([['nameRecord', 'unavailable']])
  })
})
