import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { generateKeyPair } from '@libp2p/crypto/keys'
import { createIPNSRecord, createIPNSRecordWithExpiration, marshalIPNSRecord } from 'ipns'
import { CID } from 'multiformats/cid'
import { base36 } from 'multiformats/bases/base36'
import { base58btc } from 'multiformats/bases/base58'
import * as Digest from 'multiformats/hashes/digest'
import type { Refusal } from '../../resolution/providers.js'
import { ddocTxtOf, dnslinkValues, MAX_DNSLINK_VALUES, resolveDnslink } from '../dnslink.js'
import type { ResolveTxt } from '../dnslink.js'
import { GatewayPool } from '../../gateways/gateways.js'
import type { Fetch } from '../../gateways/gateways.js'
import { IPNS_SETTLE_GRACE_MS, IpnsLookupFailed, memorySequenceStore, resolveIpnsKey } from '../ipns.js'
import { canonicalKey, parseContentPath } from '../names.js'
import { followPointer } from '../pointers.js'
import { buildDag, fakeGateways } from './dag.test-helpers.js'
import { arweaveContent, ipfsContent, ipnsKey as ipnsKeyPointer } from '../../resolution/tests/content-pointers.test-helpers.js'

const A = 'https://a.gateway'
const B = 'https://b.gateway'
const dag = await buildDag({ 'index.html': 'x' })
const signal = new AbortController().signal
// A hedge delay no test waits out: a source that fails must hand over at once, not after it.
const LIMITS = { blockTimeoutMs: 5000, hedgeDelayMs: 60_000 }

async function ipnsKey (): Promise<{ key: Awaited<ReturnType<typeof generateKeyPair>>, name: string }> {
  const key = await generateKeyPair('Ed25519')
  return { key, name: CID.createV1(0x72, key.publicKey.toMultihash()).toString(base36) }
}

async function signed (key: Awaited<ReturnType<typeof generateKeyPair>>, value: string, sequence: bigint): Promise<Uint8Array> {
  return marshalIPNSRecord(await createIPNSRecord(key, value, sequence, 60 * 60 * 1000))
}

describe('canonicalKey', () => {
  it('gives one form for a key however it was written', async () => {
    const { key, name } = await ipnsKey()
    const multihash = key.publicKey.toMultihash()
    expect(canonicalKey(name)).toBe(name)
    expect(canonicalKey(CID.createV1(0x72, multihash).toString())).toBe(name)
    expect(canonicalKey(base58btc.baseEncode(multihash.bytes))).toBe(name)
  })

  it('refuses what is not a key', () => {
    expect(canonicalKey('not a key')).toBeUndefined()
  })
})

describe('parseContentPath', () => {
  it('reads /ipfs/, /ipns/ keys and /ipns/ domains', async () => {
    const { name } = await ipnsKey()
    expect(parseContentPath(`/ipfs/${dag.root.toString()}`)).toMatchObject({ kind: 'ipfs' })
    expect(parseContentPath(`/ipns/${name}`)).toEqual(ipnsKeyPointer(name))
    expect(parseContentPath('/ipns/App.Uniswap.org')).toEqual({ kind: 'dnslink', domain: 'app.uniswap.org' })
  })

  it('gives a CIDv0 back as CIDv1', () => {
    const v0 = CID.createV0(dag.root.multihash as Parameters<typeof CID.createV0>[0]).toString()
    const target = parseContentPath(`/ipfs/${v0}`)
    expect(target?.kind === 'ipfs' && target.cid.version === 1 && target.cid.equals(dag.root)).toBe(true)
  })

  it('refuses a path inside the target, another namespace, or garbage', () => {
    for (const value of [`/ipfs/${dag.root.toString()}/sub`, '/ipld/x', '/ipfs/notacid', '/ipns/localhost', 'ipfs/x']) {
      expect(parseContentPath(value)).toBeUndefined()
    }
  })
})

// Distinct CIDs that parse, one per index: an identity multihash of one byte.
const cidAt = (i: number): string => CID.createV1(0x55, Digest.create(0x00, new Uint8Array([i]))).toString()
const ipfsAt = (i: number): string => `/ipfs/${cidAt(i)}`
const [V1, V2, V3] = [ipfsAt(1), ipfsAt(2), ipfsAt(3)].sort() as [string, string, string]

describe('a domain the lookup refuses', () => {
  /** A lookup that is never asked about a name ending `.tunnelled`, as the verifier host's is while that domain is found for a proxy; `asked` is what reached it. */
  function refusing (answer: string[][] = [['dnslink=/ipfs/a']]): { readonly txt: ResolveTxt, readonly asked: string[] } {
    const asked: string[] = []
    const txt = Object.assign(async (name: string): Promise<string[][]> => { asked.push(name); return answer }, { refuses: (domain: string) => domain.toLowerCase().replace(/\.$/, '').endsWith('.tunnelled') })
    return { txt, asked }
  }

  it('is refused by resolveDnslink and dnslinkValues before any resolver is asked for its record', async () => {
    const { txt, asked } = refusing()
    await expect(resolveDnslink('shop.tunnelled', txt, new AbortController().signal)).rejects.toMatchObject({ failure: 'invalid-name' })
    await expect(dnslinkValues('SHOP.tunnelled.', txt, signal)).rejects.toMatchObject({ failure: 'invalid-name' })
    expect(asked).toEqual([])
  })

  it('has no DDOC record asked for either', async () => {
    const { txt, asked } = refusing([[`DDOC=0/${'a'.repeat(64)}`]])
    expect(await ddocTxtOf('shop.tunnelled', txt, signal)).toBeUndefined()
    expect(asked).toEqual([])
  })

  it('leaves every other domain to the lookup, and a lookup that names no refusal refuses none', async () => {
    const { txt, asked } = refusing([[`dnslink=${V1}`]])
    expect(await dnslinkValues('shop.example', txt, signal)).toEqual([V1])
    expect(asked).toEqual(['_dnslink.shop.example'])
    const plain: string[] = []
    expect(await dnslinkValues('shop.tunnelled', async (name) => { plain.push(name); return [[`dnslink=${V1}`]] }, signal)).toEqual([V1])
    expect(plain).toEqual(['_dnslink.shop.tunnelled'])
  })
})

describe('resolveDnslink', () => {
  it('joins split strings, ignores other TXT records, and takes the first value in order', async () => {
    const txt = async (): Promise<string[][]> => [['v=spf1'], ['dnslink=/ipns/', 'b.example'], [`dnslink=${V1}`]]
    expect(await resolveDnslink('app.example', txt, signal)).toBe(V1)
  })

  it('still picks the first /ipfs/ or /ipns/ value, past values of other namespaces that sort before it', async () => {
    const txt = async (): Promise<string[][]> => [[`dnslink=/arw/${'a'.repeat(43)}`], ['dnslink=/ipns/b.example'], [`dnslink=${V3}`], ['dnslink=/magnet/x']]
    expect(await resolveDnslink('app.example', txt, signal)).toBe(V3 < '/ipns/b.example' ? V3 : '/ipns/b.example')
  })

  it('is not found when no value is IPFS content', async () => {
    await expect(resolveDnslink('a.example', async () => [[`dnslink=/arw/${'a'.repeat(43)}`]], signal)).rejects.toMatchObject({ failure: 'not-found' })
  })

  it('asks for the _dnslink subdomain', async () => {
    const asked: string[] = []
    await resolveDnslink('app.example', async (name) => { asked.push(name); return [[`dnslink=${V1}`]] }, signal)
    expect(asked).toEqual(['_dnslink.app.example'])
  })

  it('is not found without a DNSLink, and unavailable when DNS fails', async () => {
    await expect(resolveDnslink('a.example', async () => [['other']], signal)).rejects.toMatchObject({ failure: 'not-found' })
    await expect(resolveDnslink('a.example', async () => { throw new Error('SERVFAIL') }, signal)).rejects.toMatchObject({ failure: 'unavailable' })
  })
})

describe('dnslinkValues', () => {
  const answer = (...records: string[][]) => async (): Promise<string[][]> => records

  it('keeps every usable value, trimmed, deduplicated and sorted, whatever its namespace, and none that names nothing', async () => {
    const arweave = `/arw/${'A'.repeat(43)}`
    const magnet = `/magnet/${'ab'.repeat(20)}`
    const txt = answer([`dnslink=${V2}`], ['v=spf1'], [`dnslink= ${arweave} `], [`dnslink=${V1}`], [`dnslink=${V2}`], ['dnslink=/ipns/', 'c.example'], ['dnslink=/arw/x'], [`dnslink=${magnet}`], ['dnslink=/bzz/q'], [`other=${V3}`])
    expect(await dnslinkValues('app.example', txt, signal)).toEqual([arweave, V1, V2, '/ipns/c.example', magnet].sort())
  })

  it('asks for the _dnslink subdomain only', async () => {
    const asked: string[] = []
    await dnslinkValues('app.example', async (name) => { asked.push(name); return [[`dnslink=${V1}`]] }, signal)
    expect(asked).toEqual(['_dnslink.app.example'])
  })

  it('keeps at most 8 values, the first 8 in sort order', async () => {
    const all = Array.from({ length: 12 }, (_, i) => ipfsAt(i + 10))
    const values = await dnslinkValues('app.example', answer(...all.map((v) => [`dnslink=${v}`]).reverse()), signal)
    expect(MAX_DNSLINK_VALUES).toBe(8)
    expect(values).toEqual([...all].sort().slice(0, 8))
  })

  it('counts only usable values toward the cap: eight ignored values sorting first hide nothing', async () => {
    const ignored = Array.from({ length: 8 }, (_, i) => [`dnslink=/arw/x${i}`])
    const txt = answer(...ignored, ['dnslink=/bzz/q'], [`dnslink=${V1}`])
    expect(await dnslinkValues('app.example', txt, signal)).toEqual([V1])
    expect(await resolveDnslink('app.example', txt, signal)).toBe(V1)
  })

  it('does not count an IPFS value this build cannot follow: eight subpaths sorting first hide the bare value', async () => {
    const subpaths = Array.from({ length: 8 }, (_, i) => [`dnslink=${ipfsAt(i + 20)}/sub`])
    const txt = answer(...subpaths, ['dnslink=/ipfs/notacid'], ['dnslink=/ipns/localhost'], [`dnslink=${V1}`])
    expect(await dnslinkValues('app.example', txt, signal)).toEqual([V1])
    expect(await resolveDnslink('app.example', txt, signal)).toBe(V1)
  })

  it('drops a value past 2048 characters, an empty one, and one with whitespace or non-ASCII inside', async () => {
    const long = `/ipfs/${'a'.repeat(2043)}`
    const txt = answer([`dnslink=${long}`], [`dnslink=${V3}a`], ['dnslink='], ['dnslink=/ipfs/a b'], ['dnslink=/ipfs/\u202eab'], ['dnslink=noslash'], [`dnslink=${V3}`])
    expect(await dnslinkValues('app.example', txt, signal)).toEqual([V3])
  })

  it('is not found without a value and unavailable when DNS fails, in the old words', async () => {
    await expect(dnslinkValues('a.example', answer(['other'], ['dnslink=']), signal)).rejects.toMatchObject({ failure: 'not-found', message: 'a.example publishes no DNSLink' })
    await expect(dnslinkValues('a.example', async () => { throw new Error('SERVFAIL') }, signal)).rejects.toMatchObject({ failure: 'unavailable', message: 'DNSLink for a.example: SERVFAIL' })
  })
})

describe('ddocTxtOf', () => {
  const HASH_A = 'aa'.repeat(32)
  const HASH_B = 'bb'.repeat(32)
  const apex = (...records: string[][]) => async (): Promise<string[][]> => records

  it('asks the domain itself, not _dnslink', async () => {
    const asked: string[] = []
    await ddocTxtOf('app.example', async (name) => { asked.push(name); return [] }, signal)
    expect(asked).toEqual(['app.example'])
  })

  it('reads the DDOC= record among the others', async () => {
    expect(await ddocTxtOf('app.example', apex(['v=spf1 -all'], [`DDOC=0/${HASH_A}`], ['dnslink=/ipfs/a']), signal)).toEqual({ version: 0, bundleHash: `sha256:${HASH_A}` })
  })

  it('joins a record split into strings', async () => {
    expect(await ddocTxtOf('app.example', apex(['DDOC=4/', HASH_A.slice(0, 30), HASH_A.slice(30)]), signal)).toEqual({ version: 4, bundleHash: `sha256:${HASH_A}` })
  })

  it('keeps the highest version, and the first in sort order on a tie', async () => {
    expect(await ddocTxtOf('app.example', apex([`DDOC=0/${HASH_A}`], [`DDOC=3/${HASH_B}`], ['DDOC=x/zz']), signal)).toEqual({ version: 3, bundleHash: `sha256:${HASH_B}` })
    expect(await ddocTxtOf('app.example', apex([`DDOC=2/${HASH_B}`], [`DDOC=2/${HASH_A}`]), signal)).toEqual({ version: 2, bundleHash: `sha256:${HASH_A}` })
  })

  it('considers at most 8 records', async () => {
    const lower = Array.from({ length: 8 }, (_, i) => [`DDOC=1/${String(i).repeat(64)}`])
    expect(await ddocTxtOf('app.example', apex(...lower, [`DDOC=9/${HASH_A}`]), signal)).toMatchObject({ version: 1 })
  })

  it('gives undefined, never an error, for a failed lookup, an empty answer or no valid value', async () => {
    expect(await ddocTxtOf('app.example', async () => { throw new Error('SERVFAIL') }, signal)).toBeUndefined()
    expect(await ddocTxtOf('app.example', apex(), signal)).toBeUndefined()
    expect(await ddocTxtOf('app.example', apex(['DDOC=x/zz'], ['ddoc=0/' + HASH_A], [`DDOC=0/${HASH_A}${'a'.repeat(2048)}`]), signal)).toBeUndefined()
  })
})

describe('resolveIpnsKey', () => {
  it('returns a validly signed record and remembers its sequence', async () => {
    const { key, name } = await ipnsKey()
    const gw = fakeGateways(new Map())
    gw.ipns(name, await signed(key, `/ipfs/${dag.root.toString()}`, 5n))
    const sequences = memorySequenceStore()
    const record = await resolveIpnsKey(name, gw.fetch, { pool: new GatewayPool([A, B], 4), nameServices: [] }, sequences, LIMITS, signal, () => {})
    expect(record).toEqual({ key: name, sequence: 5n, value: `/ipfs/${dag.root.toString()}`, bytes: expect.any(Uint8Array), validUntil: expect.any(Number) })
    expect(sequences.highest(name)).toBe(5n)
  })

  it('names, in the error of a lookup that found nothing that checks, the newest record that ended and the gateways that answered 404', async () => {
    const { key, name } = await ipnsKey()
    const gw = fakeGateways(new Map())
    gw.ipns(name, marshalIPNSRecord(await createIPNSRecord(key, `/ipfs/${dag.root.toString()}`, 4n, -60_000)), [A])
    const sequences = memorySequenceStore()
    const failed = await resolveIpnsKey(name, gw.fetch, { pool: new GatewayPool([A, B], 4), nameServices: [] }, sequences, LIMITS, signal, () => {}).catch((error: unknown) => error)
    expect(failed).toBeInstanceOf(IpnsLookupFailed)
    expect(failed).toMatchObject({ failure: 'unavailable', ended: { sequence: 4n, validUntil: expect.any(Number) }, notFoundBy: [B] })
    expect(sequences.highest(name)).toBeUndefined()
    const nothing = await resolveIpnsKey((await ipnsKey()).name, gw.fetch, { pool: new GatewayPool([A, B], 4), nameServices: [] }, memorySequenceStore(), LIMITS, signal, () => {}).catch((error: unknown) => error)
    expect(nothing).toMatchObject({ ended: undefined })
    expect([...(nothing as IpnsLookupFailed).notFoundBy].sort()).toEqual([A, B])
  })

  it('asks the next source once the first has been silent for the hedge delay, and cancels the one still running', async () => {
    const { key, name } = await ipnsKey()
    const gw = fakeGateways(new Map())
    gw.ipns(name, await signed(key, `/ipfs/${dag.root.toString()}`, 5n), [B])
    let hung: AbortSignal | undefined
    const fetch: typeof gw.fetch = async (url, init) => {
      if (!url.startsWith(A)) return await gw.fetch(url, init)
      hung = init.signal
      return await new Promise((_resolve, reject) => { init.signal.addEventListener('abort', () => { reject(init.signal.reason) }) })
    }
    const pool = new GatewayPool([A, B], 4)
    const record = await resolveIpnsKey(name, fetch, { pool, nameServices: [] }, memorySequenceStore(), { blockTimeoutMs: 30_000, hedgeDelayMs: 20 }, signal, () => {})
    expect(record.sequence).toBe(5n)
    expect(hung?.aborted).toBe(true)
    // Outrun once while silent is one strike, not yet a cooldown.
    expect(pool.candidates()).toContain(A)
  })

  it('stops when the caller stops waiting, starting no source after that', async () => {
    const { name } = await ipnsKey()
    const asked: string[] = []
    const fetch = async (url: string, init: { readonly signal: AbortSignal }): Promise<Response> => {
      asked.push(url)
      return await new Promise((_resolve, reject) => { init.signal.addEventListener('abort', () => { reject(init.signal.reason) }) })
    }
    const caller = new AbortController()
    setTimeout(() => { caller.abort() }, 20)
    await expect(resolveIpnsKey(name, fetch, { pool: new GatewayPool([A, B], 4), nameServices: ['https://names.example'] }, memorySequenceStore(), LIMITS, caller.signal, () => {})).rejects.toMatchObject({ failure: 'unavailable' })
    expect(asked).toEqual([`${A}/ipns/${name}?format=ipns-record`])
  })

  it('is unavailable at once when no source is left to ask', async () => {
    const { name } = await ipnsKey()
    const pool = new GatewayPool([A], 4)
    pool.drop(A)
    const caller = new AbortController()
    const timer = setTimeout(() => { caller.abort(new Error('still waiting')) }, 1000)
    await expect(resolveIpnsKey(name, fakeGateways(new Map()).fetch, { pool, nameServices: [] }, memorySequenceStore(), LIMITS, caller.signal, () => {})).rejects.toMatchObject({ failure: 'unavailable', message: expect.stringContaining('no source left to ask') })
    clearTimeout(timer)
  })

  it('waits out a short cooldown when every gateway is cooling, instead of failing untried', async () => {
    const { key, name } = await ipnsKey()
    const gw = fakeGateways(new Map())
    gw.ipns(name, await signed(key, `/ipfs/${dag.root.toString()}`, 5n))
    const pool = new GatewayPool([A], 4)
    pool.note(A, { kind: 'rate-limited', retryAfterMs: 50 })
    expect(pool.candidates()).toEqual([])
    const record = await resolveIpnsKey(name, gw.fetch, { pool, nameServices: [] }, memorySequenceStore(), LIMITS, signal, () => {})
    expect(record.sequence).toBe(5n)
  })

  it('asks a cooling gateway anyway once its cooldown outlasts the wait', async () => {
    const { key, name } = await ipnsKey()
    const gw = fakeGateways(new Map())
    gw.ipns(name, await signed(key, `/ipfs/${dag.root.toString()}`, 5n))
    const pool = new GatewayPool([A], 4)
    pool.note(A, { kind: 'rate-limited', retryAfterMs: 15_000 })
    const record = await resolveIpnsKey(name, gw.fetch, { pool, nameServices: [] }, memorySequenceStore(), { ...LIMITS, blockTimeoutMs: 50 }, signal, () => {})
    expect(record.sequence).toBe(5n)
  })

  it('refuses a record signed by another key, drops that gateway, and uses the next', async () => {
    const { key, name } = await ipnsKey()
    const { key: forger } = await ipnsKey()
    const gw = fakeGateways(new Map())
    gw.ipns(name, await signed(forger, '/ipfs/bafkqaaa', 9n), [A])
    gw.ipns(name, await signed(key, `/ipfs/${dag.root.toString()}`, 5n), [B])
    const pool = new GatewayPool([A, B], 4)
    const refused: Refusal[] = []
    const record = await resolveIpnsKey(name, gw.fetch, { pool, nameServices: [] }, memorySequenceStore(), LIMITS, signal, (r) => { refused.push(r) })
    expect(record.sequence).toBe(5n)
    expect(refused).toEqual([{ source: A, resource: `/ipns/${name}` }])
    expect(pool.usable()).toEqual([B])
  })

  it('refuses a rollback to a lower sequence than seen before', async () => {
    const { key, name } = await ipnsKey()
    const gw = fakeGateways(new Map())
    gw.ipns(name, await signed(key, '/ipfs/bafkqaaa', 3n))
    const sequences = memorySequenceStore()
    sequences.record(name, 4n)
    await expect(resolveIpnsKey(name, gw.fetch, { pool: new GatewayPool([A], 4), nameServices: [] }, sequences, LIMITS, signal, () => {})).rejects.toMatchObject({ failure: 'unverifiable' })
  })

  it('asks a name service after the gateways, when no gateway has the record', async () => {
    const { key, name } = await ipnsKey()
    const record = await signed(key, `/ipfs/${dag.root.toString()}`, 100_001n)
    const gw = fakeGateways(new Map())
    const asked: string[] = []
    const fetch: typeof gw.fetch = async (url, init) => {
      asked.push(url)
      if (url.startsWith('https://names.example/name/')) return new Response(JSON.stringify({ value: `/ipfs/${dag.root.toString()}`, record: Buffer.from(record).toString('base64') }), { headers: { 'content-type': 'application/json' } })
      return await gw.fetch(url, init)
    }
    const found = await resolveIpnsKey(name, fetch, { pool: new GatewayPool([A], 4), nameServices: ['https://names.example'] }, memorySequenceStore(), LIMITS, signal, () => {})
    expect(found.sequence).toBe(100_001n)
    expect(asked).toEqual([`${A}/ipns/${name}?format=ipns-record`, `https://names.example/name/${name}`])
  })

  it('refuses a forged record from a name service too', async () => {
    const { name } = await ipnsKey()
    const { key: forger } = await ipnsKey()
    const record = await signed(forger, '/ipfs/bafkqaaa', 1n)
    const fetch = async (): Promise<Response> => new Response(JSON.stringify({ record: Buffer.from(record).toString('base64') }))
    const refused: Refusal[] = []
    await expect(resolveIpnsKey(name, fetch, { pool: new GatewayPool([A], 4), nameServices: ['https://names.example'] }, memorySequenceStore(), LIMITS, signal, (r) => { refused.push(r) })).rejects.toMatchObject({ failure: 'unverifiable' })
    expect(refused.map((r) => r.source)).toContain('https://names.example')
  })

  it('treats an expired record as unavailable, not as a lie', async () => {
    const { key, name } = await ipnsKey()
    const gw = fakeGateways(new Map())
    const expired = await createIPNSRecordWithExpiration(key, '/ipfs/bafkqaaa', 1n, new Date(Date.now() - 60_000).toISOString())
    gw.ipns(name, marshalIPNSRecord(expired))
    const pool = new GatewayPool([A], 4)
    await expect(resolveIpnsKey(name, gw.fetch, { pool, nameServices: [] }, memorySequenceStore(), LIMITS, signal, () => {})).rejects.toMatchObject({ failure: 'unavailable' })
    expect(pool.usable()).toEqual([A])
  })
})

describe('resolveIpnsKey: the highest sequence within a grace, not the first record', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  const C = 'https://c.gateway'

  /** `fetch` with each gateway's answer held back by `delays[gateway]` ms, a held answer abandoned with its request. */
  const delayed = (fetch: Fetch, delays: Readonly<Record<string, number>>): Fetch => async (url, init) => {
    const ms = delays[new URL(url).origin] ?? 0
    if (ms > 0) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, ms)
        init.signal.addEventListener('abort', () => { clearTimeout(timer); reject(init.signal.reason) }, { once: true })
      })
    }
    return await fetch(url, init)
  }

  /** What `resolveIpnsKey` ended with, and when (ms after it started), once the test has let `ms` pass. */
  function lookup (name: string, fetch: Fetch, gateways: readonly string[], sequences = memorySequenceStore(), limits: Parameters<typeof resolveIpnsKey>[4] = LIMITS) {
    const outcome: { value?: Awaited<ReturnType<typeof resolveIpnsKey>>, error?: unknown, at?: number } = {}
    const started = Date.now()
    const promise = resolveIpnsKey(name, fetch, { pool: new GatewayPool(gateways, 4), nameServices: [] }, sequences, limits, signal, () => {}).then(
      (value) => { outcome.value = value; outcome.at = Date.now() - started },
      (error: unknown) => { outcome.error = error; outcome.at = Date.now() - started }
    )
    return { outcome, promise, sequences }
  }

  it('returns the newer record when it arrives within the grace of an older one', async () => {
    const { key, name } = await ipnsKey()
    const gw = fakeGateways(new Map())
    gw.ipns(name, await signed(key, '/ipfs/bafkqaaa', 1n), [A])
    gw.ipns(name, await signed(key, `/ipfs/${dag.root.toString()}`, 3n), [B])
    gw.hanging.add(C)
    const run = lookup(name, delayed(gw.fetch, { [B]: 400 }), [A, B, C])
    await vi.advanceTimersByTimeAsync(IPNS_SETTLE_GRACE_MS - 1)
    expect(run.outcome.at).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    await run.promise
    expect(run.outcome.value).toEqual({ key: name, sequence: 3n, value: `/ipfs/${dag.root.toString()}`, bytes: expect.any(Uint8Array), validUntil: expect.any(Number) })
    expect(run.outcome.at).toBe(IPNS_SETTLE_GRACE_MS)
    expect(run.sequences.highest(name)).toBe(3n)
  })

  it('returns a single answer once the grace has passed, with another source still silent', async () => {
    const { key, name } = await ipnsKey()
    const gw = fakeGateways(new Map())
    gw.ipns(name, await signed(key, `/ipfs/${dag.root.toString()}`, 5n), [A])
    gw.hanging.add(B)
    const run = lookup(name, gw.fetch, [A, B])
    await vi.advanceTimersByTimeAsync(IPNS_SETTLE_GRACE_MS - 1)
    expect(run.outcome.at).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    await run.promise
    expect(run.outcome.value?.sequence).toBe(5n)
    expect(run.outcome.at).toBe(IPNS_SETTLE_GRACE_MS)
    expect(run.sequences.highest(name)).toBe(5n)
  })

  it('is not delayed by a newer record that arrives after the grace', async () => {
    const { key, name } = await ipnsKey()
    const gw = fakeGateways(new Map())
    gw.ipns(name, await signed(key, '/ipfs/bafkqaaa', 1n), [A])
    gw.ipns(name, await signed(key, `/ipfs/${dag.root.toString()}`, 3n), [B])
    const run = lookup(name, delayed(gw.fetch, { [B]: 3 * IPNS_SETTLE_GRACE_MS }), [A, B])
    await vi.advanceTimersByTimeAsync(IPNS_SETTLE_GRACE_MS)
    await run.promise
    expect(run.outcome.value?.sequence).toBe(1n)
    expect(run.outcome.at).toBe(IPNS_SETTLE_GRACE_MS)
    await vi.advanceTimersByTimeAsync(3 * IPNS_SETTLE_GRACE_MS)
    expect(run.sequences.highest(name)).toBe(1n)
  })

  it('answers at once when every source has answered, since nothing newer can still come', async () => {
    const { key, name } = await ipnsKey()
    const gw = fakeGateways(new Map())
    gw.ipns(name, await signed(key, '/ipfs/bafkqaaa', 2n), [A])
    gw.ipns(name, await signed(key, `/ipfs/${dag.root.toString()}`, 4n), [B])
    const run = lookup(name, delayed(gw.fetch, { [B]: 300 }), [A, B])
    await vi.advanceTimersByTimeAsync(300)
    await run.promise
    expect(run.outcome.value?.sequence).toBe(4n)
    expect(run.outcome.at).toBe(300)
  })

  it('never waits for a newer record longer than the record timeout', async () => {
    const { key, name } = await ipnsKey()
    const gw = fakeGateways(new Map())
    gw.ipns(name, await signed(key, `/ipfs/${dag.root.toString()}`, 5n), [A])
    gw.hanging.add(B)
    const run = lookup(name, gw.fetch, [A, B], memorySequenceStore(), { ...LIMITS, recordTimeoutMs: 200 })
    await vi.advanceTimersByTimeAsync(200)
    await run.promise
    expect(run.outcome.value?.sequence).toBe(5n)
    expect(run.outcome.at).toBe(200)
  })

  it('still refuses a record older than one seen before, whichever source offers it first', async () => {
    const { key, name } = await ipnsKey()
    const gw = fakeGateways(new Map())
    gw.ipns(name, await signed(key, '/ipfs/bafkqaaa', 3n), [A])
    gw.ipns(name, await signed(key, `/ipfs/${dag.root.toString()}`, 5n), [B])
    const sequences = memorySequenceStore()
    sequences.record(name, 4n)
    const onlyOld = lookup(name, gw.fetch, [A], sequences)
    await vi.advanceTimersByTimeAsync(0)
    await onlyOld.promise
    expect(onlyOld.outcome.error).toMatchObject({ failure: 'unverifiable' })
    const withNewer = lookup(name, delayed(gw.fetch, { [B]: 400 }), [A, B], sequences)
    await vi.advanceTimersByTimeAsync(400)
    await withNewer.promise
    expect(withNewer.outcome.value?.sequence).toBe(5n)
    expect(sequences.highest(name)).toBe(5n)
  })
})

describe('followPointer', () => {
  const resolvers = (gw: ReturnType<typeof fakeGateways>, txt: Record<string, string> = {}, maxHops = 4): Parameters<typeof followPointer>[1] => ({
    ipns: async (key, s, onRefusal) => await resolveIpnsKey(key, gw.fetch, { pool: new GatewayPool([A], 4), nameServices: [] }, memorySequenceStore(), LIMITS, s, onRefusal),
    resolveTxt: async (name) => txt[name] === undefined ? [] : [[`dnslink=${txt[name]!}`]],
    maxHops
  })

  it('takes an IPFS contenthash to its root in no hops', async () => {
    const result = await followPointer(ipfsContent(dag.root.toString()), resolvers(fakeGateways(new Map())), signal, () => {})
    expect(result.root.equals(dag.root)).toBe(true)
    expect(result.steps).toEqual([])
  })

  it('ends at a CIDv1 root when a DNSLink names a CIDv0', async () => {
    const v0 = CID.createV0(dag.root.multihash as Parameters<typeof CID.createV0>[0]).toString()
    const result = await followPointer({ kind: 'dnslink', domain: 'app.example' }, resolvers(fakeGateways(new Map()), { '_dnslink.app.example': `/ipfs/${v0}` }), signal, () => {})
    expect(result.root.toString()).toBe(dag.root.toString())
  })

  it('follows a DNSLink to an IPNS key to a CID, recording each hop', async () => {
    const { key, name } = await ipnsKey()
    const gw = fakeGateways(new Map())
    gw.ipns(name, await signed(key, `/ipfs/${dag.root.toString()}`, 1n))
    const result = await followPointer({ kind: 'dnslink', domain: 'app.example' }, resolvers(gw, { '_dnslink.app.example': `/ipns/${name}` }), signal, () => {})
    expect(result.root.equals(dag.root)).toBe(true)
    expect(result.steps).toEqual([
      { step: 'dnslink', domain: 'app.example', target: `/ipns/${name}` },
      { step: 'ipns-record', key: name, sequence: 1n, target: `/ipfs/${dag.root.toString()}` }
    ])
  })

  it('follows a DNSLink pointer that carries its target with no lookup, recording the same step', async () => {
    const txt: string[] = []
    const base = resolvers(fakeGateways(new Map()))
    const result = await followPointer({ kind: 'dnslink', domain: 'app.example', target: `/ipfs/${dag.root.toString()}` }, { ...base, resolveTxt: async (name) => { txt.push(name); return [] } }, signal, () => {})
    expect(result.root.equals(dag.root)).toBe(true)
    expect(result.steps).toEqual([{ step: 'dnslink', domain: 'app.example', target: `/ipfs/${dag.root.toString()}` }])
    expect(txt).toEqual([])
  })

  it('follows a target that names an IPNS key like any DNSLink value would', async () => {
    const { key, name } = await ipnsKey()
    const gw = fakeGateways(new Map())
    gw.ipns(name, await signed(key, `/ipfs/${dag.root.toString()}`, 1n))
    const result = await followPointer({ kind: 'dnslink', domain: 'app.example', target: `/ipns/${name}` }, resolvers(gw), signal, () => {})
    expect(result.steps.map((step) => step.step)).toEqual(['dnslink', 'ipns-record'])
  })

  it('reads a hop through /ipns/<other domain> from that domain first IPFS value, and no DDOC record', async () => {
    const asked: string[] = []
    const resolveTxt = async (name: string): Promise<string[][]> => {
      asked.push(name)
      return name === '_dnslink.other.example' ? [['dnslink=/arw/' + 'a'.repeat(43)], ['dnslink=/ipfs/' + dag.root.toString()], ['dnslink=/ipfs/zzz']] : []
    }
    const result = await followPointer({ kind: 'dnslink', domain: 'app.example', target: '/ipns/other.example' }, { ...resolvers(fakeGateways(new Map())), resolveTxt }, signal, () => {})
    expect(result.steps).toEqual([
      { step: 'dnslink', domain: 'app.example', target: '/ipns/other.example' },
      { step: 'dnslink', domain: 'other.example', target: `/ipfs/${dag.root.toString()}` }
    ])
    expect(asked).toEqual(['_dnslink.other.example'])
  })

  it('counts a pre-read target as one hop of the budget', async () => {
    const target = `/ipfs/${dag.root.toString()}`
    await expect(followPointer({ kind: 'dnslink', domain: 'a.example', target }, resolvers(fakeGateways(new Map()), {}, 0), signal, () => {})).rejects.toMatchObject({ failure: 'unverifiable' })
    expect((await followPointer({ kind: 'dnslink', domain: 'a.example', target }, resolvers(fakeGateways(new Map()), {}, 1), signal, () => {})).steps).toHaveLength(1)
    const chain = { '_dnslink.b.example': `/ipfs/${dag.root.toString()}` }
    await expect(followPointer({ kind: 'dnslink', domain: 'a.example', target: '/ipns/b.example' }, resolvers(fakeGateways(new Map()), chain, 1), signal, () => {})).rejects.toMatchObject({ failure: 'unverifiable' })
    expect((await followPointer({ kind: 'dnslink', domain: 'a.example', target: '/ipns/b.example' }, resolvers(fakeGateways(new Map()), chain, 2), signal, () => {})).steps).toHaveLength(2)
  })

  it('refuses a target this build cannot load as unsupported', async () => {
    await expect(followPointer({ kind: 'dnslink', domain: 'a.example', target: `/arw/${'a'.repeat(43)}` }, resolvers(fakeGateways(new Map())), signal, () => {})).rejects.toMatchObject({ failure: 'unsupported' })
  })

  it('stops a chain longer than the hop limit', async () => {
    const txt = { '_dnslink.a.example': '/ipns/b.example', '_dnslink.b.example': '/ipns/a.example' }
    await expect(followPointer({ kind: 'dnslink', domain: 'a.example' }, resolvers(fakeGateways(new Map()), txt, 3), signal, () => {})).rejects.toMatchObject({ failure: 'unverifiable' })
  })

  it('refuses an unsupported contenthash', async () => {
    await expect(followPointer({ kind: 'unsupported', protocol: 'arweave' }, resolvers(fakeGateways(new Map())), signal, () => {})).rejects.toMatchObject({ failure: 'unsupported' })
  })

  it('refuses a malformed contenthash in the old words', async () => {
    await expect(followPointer(ipfsContent('not-a-cid'), resolvers(fakeGateways(new Map())), signal, () => {})).rejects.toMatchObject({ failure: 'unsupported', message: 'malformed contenthash' })
  })

  it('refuses a record that is not IPFS content, saying its kind', async () => {
    await expect(followPointer(arweaveContent('a'.repeat(43)), resolvers(fakeGateways(new Map())), signal, () => {})).rejects.toMatchObject({ failure: 'unsupported', message: 'a record of kind arweave is not IPFS content' })
  })
})
