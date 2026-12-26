import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { generateKeyPair } from '@libp2p/crypto/keys'
import { createIPNSRecord, createIPNSRecordWithExpiration, marshalIPNSRecord } from 'ipns'
import { CID } from 'multiformats/cid'
import { base36 } from 'multiformats/bases/base36'
import { base58btc } from 'multiformats/bases/base58'
import type { Refusal } from '../../resolution/providers.js'
import { resolveDnslink } from '../dnslink.js'
import { GatewayPool } from '../../gateways/gateways.js'
import type { Fetch } from '../../gateways/gateways.js'
import { IPNS_SETTLE_GRACE_MS, memorySequenceStore, resolveIpnsKey } from '../ipns.js'
import { canonicalKey, parseContentPath } from '../names.js'
import { followPointer } from '../pointers.js'
import { buildDag, fakeGateways } from './dag.test-helpers.js'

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
    expect(parseContentPath(`/ipns/${name}`)).toEqual({ kind: 'ipns-key', key: name })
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

describe('resolveDnslink: an onion name', () => {
  it('is refused before any resolver is asked for its record', async () => {
    const asked: string[] = []
    const txt = async (name: string): Promise<string[][]> => { asked.push(name); return [['dnslink=/ipfs/a']] }
    await expect(resolveDnslink('abc.onion', txt, new AbortController().signal)).rejects.toMatchObject({ failure: 'invalid-name' })
    expect(asked).toEqual([])
  })
})

describe('resolveDnslink', () => {
  it('joins split strings, ignores other TXT records, and takes the first value in order', async () => {
    const txt = async (): Promise<string[][]> => [['v=spf1'], ['dnslink=/ipns/', 'b.example'], ['dnslink=/ipfs/a']]
    expect(await resolveDnslink('app.example', txt, signal)).toBe('/ipfs/a')
  })

  it('asks for the _dnslink subdomain', async () => {
    const asked: string[] = []
    await resolveDnslink('app.example', async (name) => { asked.push(name); return [['dnslink=/ipfs/a']] }, signal)
    expect(asked).toEqual(['_dnslink.app.example'])
  })

  it('is not found without a DNSLink, and unavailable when DNS fails', async () => {
    await expect(resolveDnslink('a.example', async () => [['other']], signal)).rejects.toMatchObject({ failure: 'not-found' })
    await expect(resolveDnslink('a.example', async () => { throw new Error('SERVFAIL') }, signal)).rejects.toMatchObject({ failure: 'unavailable' })
  })
})

describe('resolveIpnsKey', () => {
  it('returns a validly signed record and remembers its sequence', async () => {
    const { key, name } = await ipnsKey()
    const gw = fakeGateways(new Map())
    gw.ipns(name, await signed(key, `/ipfs/${dag.root.toString()}`, 5n))
    const sequences = memorySequenceStore()
    const record = await resolveIpnsKey(name, gw.fetch, { pool: new GatewayPool([A, B], 4), nameServices: [] }, sequences, LIMITS, signal, () => {})
    expect(record).toEqual({ key: name, sequence: 5n, value: `/ipfs/${dag.root.toString()}` })
    expect(sequences.highest(name)).toBe(5n)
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

  it('refuses a record signed by another key, uses the next gateway, and drops none over a record', async () => {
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
    expect(pool.usable()).toEqual([A, B])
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
    expect(run.outcome.value).toEqual({ key: name, sequence: 3n, value: `/ipfs/${dag.root.toString()}` })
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
    const result = await followPointer({ kind: 'ipfs', cid: dag.root.toString() }, resolvers(fakeGateways(new Map())), signal, () => {})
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

  it('stops a chain longer than the hop limit', async () => {
    const txt = { '_dnslink.a.example': '/ipns/b.example', '_dnslink.b.example': '/ipns/a.example' }
    await expect(followPointer({ kind: 'dnslink', domain: 'a.example' }, resolvers(fakeGateways(new Map()), txt, 3), signal, () => {})).rejects.toMatchObject({ failure: 'unverifiable' })
  })

  it('refuses an unsupported contenthash', async () => {
    await expect(followPointer({ kind: 'unsupported', protocol: 'arweave' }, resolvers(fakeGateways(new Map())), signal, () => {})).rejects.toMatchObject({ failure: 'unsupported' })
  })
})

describe('resolveIpnsKey: a record\'s end of life is judged by the time given', () => {
  const DAY = 86_400_000

  async function resolveAt (lifetimeMs: number, offsetMs: number, tamper = false): Promise<bigint> {
    const { key, name } = await ipnsKey()
    // Signed by another key than the name's, it is no record of this name at all.
    const signer = tamper ? (await ipnsKey()).key : key
    const record = marshalIPNSRecord(await createIPNSRecord(signer, `/ipfs/${dag.root.toString()}`, 1n, lifetimeMs))
    const fetch: Fetch = async () => new Response(record as Uint8Array<ArrayBuffer>)
    const pool = new GatewayPool([A], 4, Date.now)
    const found = await resolveIpnsKey(name, fetch, { pool, nameServices: [], now: () => Date.now() + offsetMs }, memorySequenceStore(), LIMITS, signal, () => {})
    return found.sequence
  }

  it('takes a record this computer\'s clock calls expired and the time given does not', async () => {
    await expect(resolveAt(-DAY, -2 * DAY)).resolves.toBe(1n)
  })

  it('refuses a record the time given is past, though this computer\'s clock allows it', async () => {
    await expect(resolveAt(DAY, 2 * DAY)).rejects.toThrow(/expired/)
  })

  it('refuses a record that is expired by both', async () => {
    await expect(resolveAt(-DAY, 0)).rejects.toThrow(/expired/)
  })

  it('refuses a broken record that is also expired', async () => {
    await expect(resolveAt(-DAY, -2 * DAY, true)).rejects.toMatchObject({ failure: 'unverifiable' })
  })
})
