// What the code of a principal reads of content that changes: the file an IPNS key points at now (`ipns-get`, `ipns-resolve`) and the file under a
// Swarm feed manifest (`swarm-get`), each read through the host with the checks the address bar makes: a record's signature, validity and sequence,
// a feed update's signer and index, and every block or chunk against its address. A name or a feed that fails a check is refused, never read.

import { createIPNSRecord, createIPNSRecordWithExpiration, marshalIPNSRecord } from 'ipns'
import { generateKeyPair } from '@libp2p/crypto/keys'
import { CID } from 'multiformats/cid'
import { base36 } from 'multiformats/bases/base36'
import { afterEach, describe, expect, it } from 'vitest'
import { buildDag, fakeGateways } from '../../ipfs/tests/dag.test-helpers.js'
import { fakeSwarm } from '../../swarm/tests/swarm.test-helpers.js'
import { buildFeedManifest, buildSite, feedSocAddress, legacyUpdate, ownerOf, signFeedUpdate } from '../../../../test/apps/swarm-gateway/encode.mjs'
import type { CodeReply, FromHost, HostConfig } from '../protocol.js'
import { startHost } from '../service.js'
import type { HostDeps, RunningHost } from '../service.js'
import { ipnsHostOf } from '../ipns-reads.js'

const GATEWAY = 'https://a.gateway'
const ENDPOINT = 'https://swarm.endpoint'
const PARTITION = 'code:app.example'
const OWNER_KEY = `0x${'22'.repeat(32)}` as const
const OTHER_KEY = `0x${'33'.repeat(32)}` as const
const TOPIC = 'cd'.repeat(32)
const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)

type Key = Awaited<ReturnType<typeof generateKeyPair>>
const nameOf = (key: Key): string => CID.createV1(0x72, key.publicKey.toMultihash()).toString(base36)
const record = async (key: Key, root: string, sequence: bigint): Promise<Uint8Array> => marshalIPNSRecord(await createIPNSRecord(key, `/ipfs/${root}`, sequence, 60 * 60 * 1000))

const first = await buildDag({ 'a.txt': 'first', 'data/meta.json': '{"version":1}' })
const second = await buildDag({ 'a.txt': 'second', 'data/meta.json': '{"version":2}' })
const single = await buildDag({ note: 'a file that is the whole content' }, { wrapWithDirectory: false })
const blocks = new Map([...first.blocks, ...second.blocks, ...single.blocks])

const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

function config (overrides: Partial<HostConfig> = {}): HostConfig {
  return { port: 0, lightClient: undefined, gateways: [GATEWAY], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: [], ipnsSequences: {}, swarmEndpoints: [ENDPOINT], swarmFeedIndexes: {}, ...overrides }
}

/** A gateway that holds, for each IPNS key, the one record it serves now: a name is updated by replacing it. */
async function started (overrides: Partial<HostConfig> = {}) {
  const gw = fakeGateways(blocks)
  const records = new Map<string, Uint8Array>()
  const chunks = new Map<string, Uint8Array>()
  const swarm = fakeSwarm(chunks)
  const posted: FromHost[] = []
  const deps: HostDeps = {
    fetch: async (url, init) => {
      const rest = { headers: (init?.headers ?? {}) as Record<string, string>, signal: init?.signal ?? new AbortController().signal }
      if (url.startsWith(ENDPOINT)) return await swarm.fetch(url, rest)
      const asked = new URL(url)
      const named = /^\/ipns\/([^/]+)$/.exec(asked.pathname)
      if (named !== null && asked.searchParams.get('format') === 'ipns-record') {
        gw.requests.push(url)
        const served = records.get(named[1]!)
        return served === undefined ? new Response('not found', { status: 404 }) : new Response(served.slice(), { headers: { 'content-type': 'application/vnd.ipfs.ipns-record' } })
      }
      return await gw.fetch(url, rest)
    },
    resolveHost: async () => ['93.184.216.34'],
    post: (message) => { posted.push(message) },
    startLightClient: () => { throw new Error('no light client in this test') },
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') },
    routedFetch: () => async () => { throw new Error('no routed fetch in this test') }
  }
  const host = await startHost(config(overrides), deps)
  running.push(host)
  return { host, gw, records, chunks, swarm }
}

type Bytes = CodeReply<{ readonly bytes: Uint8Array }>
type Resolved = CodeReply<{ readonly cid: string, readonly sequence?: number }>
const nameGet = async (host: RunningHost, name: string, fields: { path?: string, partition?: string, maxBytes?: number } = {}): Promise<Bytes> =>
  await host.answer({ kind: 'ipns-get', name, ...(fields.path !== undefined && { path: fields.path }), partition: fields.partition ?? PARTITION, maxBytes: fields.maxBytes ?? 1024 }) as Bytes
const resolve = async (host: RunningHost, name: string, partition = PARTITION): Promise<Resolved> => await host.answer({ kind: 'ipns-resolve', name, partition }) as Resolved

function failure (reply: { readonly ok: boolean }): { failure: string, reason: string } {
  const failed = reply as { ok: false, failure: string, reason: string }
  if (failed.ok) throw new Error('expected a failure')
  return failed
}

describe('an IPNS read for a principal\'s code', () => {
  it('reads a file of the content the name points at, and tells which content id and sequence that is', async () => {
    const { host, records } = await started()
    const key = await generateKeyPair('Ed25519')
    const name = nameOf(key)
    records.set(name, await record(key, first.root.toString(), 4n))
    const inFolder = await nameGet(host, name, { path: 'data/meta.json' })
    expect(inFolder.ok && text(inFolder.bytes)).toBe('{"version":1}')
    expect(await resolve(host, name)).toEqual({ ok: true, cid: first.root.toString(), sequence: 4 })
  })

  it('reads a name whose content is one file with no path', async () => {
    const { host, records } = await started()
    const key = await generateKeyPair('Ed25519')
    records.set(nameOf(key), await record(key, single.root.toString(), 1n))
    const alone = await nameGet(host, nameOf(key))
    expect(alone.ok && text(alone.bytes)).toBe('a file that is the whole content')
  })

  it('reads what the name points at now, not what it pointed at when it was last read', async () => {
    const { host, records } = await started()
    const key = await generateKeyPair('Ed25519')
    const name = nameOf(key)
    records.set(name, await record(key, first.root.toString(), 1n))
    expect(await resolve(host, name)).toMatchObject({ ok: true, cid: first.root.toString(), sequence: 1 })
    const before = await nameGet(host, name, { path: 'a.txt' })
    expect(before.ok && text(before.bytes)).toBe('first')
    records.set(name, await record(key, second.root.toString(), 2n))
    const after = await nameGet(host, name, { path: 'a.txt' })
    expect(after.ok && text(after.bytes)).toBe('second')
    expect(await resolve(host, name)).toMatchObject({ ok: true, cid: second.root.toString(), sequence: 2 })
  })

  it('never uses a record older than one it has seen, whichever call saw it', async () => {
    const { host, records } = await started()
    const key = await generateKeyPair('Ed25519')
    const name = nameOf(key)
    const old = await record(key, first.root.toString(), 3n)
    records.set(name, await record(key, second.root.toString(), 7n))
    expect(await resolve(host, name)).toMatchObject({ ok: true, sequence: 7 })
    records.set(name, old)
    expect(failure(await resolve(host, name))).toMatchObject({ failure: 'unverifiable' })
    expect(failure(await nameGet(host, name, { path: 'a.txt' }))).toMatchObject({ failure: expect.stringMatching(/unverifiable|unavailable/) })
  })

  it('refuses a record signed by another key than the name\'s, and says the source lied', async () => {
    const { host, records } = await started()
    const key = await generateKeyPair('Ed25519')
    const forger = await generateKeyPair('Ed25519')
    records.set(nameOf(key), await record(forger, first.root.toString(), 9n))
    expect(failure(await resolve(host, nameOf(key)))).toMatchObject({ failure: 'unverifiable' })
    expect(failure(await nameGet(host, nameOf(key), { path: 'a.txt' }))).toMatchObject({ failure: 'unverifiable' })
  })

  it('treats a record past its validity as unavailable, not as a lie', async () => {
    const { host, records } = await started()
    const key = await generateKeyPair('Ed25519')
    const expired = await createIPNSRecordWithExpiration(key, `/ipfs/${first.root.toString()}`, 1n, new Date(Date.now() - 60_000).toISOString())
    records.set(nameOf(key), marshalIPNSRecord(expired))
    expect(failure(await resolve(host, nameOf(key)))).toMatchObject({ failure: 'unavailable' })
    expect(failure(await nameGet(host, nameOf(key)))).toMatchObject({ failure: 'unavailable' })
  })

  it('says a name nobody has a record for is unavailable', async () => {
    const { host } = await started()
    const key = await generateKeyPair('Ed25519')
    expect(failure(await nameGet(host, nameOf(key)))).toMatchObject({ failure: 'unavailable' })
    expect(failure(await resolve(host, nameOf(key)))).toMatchObject({ failure: 'unavailable' })
  })

  it('says a path the content lacks is not found, and a folder is not a file', async () => {
    const { host, records } = await started()
    const key = await generateKeyPair('Ed25519')
    records.set(nameOf(key), await record(key, first.root.toString(), 1n))
    expect(failure(await nameGet(host, nameOf(key), { path: 'nothing.txt' }))).toMatchObject({ failure: 'not-found' })
    expect(failure(await nameGet(host, nameOf(key)))).toMatchObject({ failure: 'refused', reason: expect.stringContaining('folder') })
  })

  it('refuses a block of the content that fails its hash, as a read of the content id does', async () => {
    const { host, records, gw } = await started()
    const key = await generateKeyPair('Ed25519')
    records.set(nameOf(key), await record(key, first.root.toString(), 1n))
    gw.tamper(first.root.toString())
    expect(failure(await nameGet(host, nameOf(key), { path: 'a.txt' }))).toMatchObject({ failure: 'unverifiable' })
  })

  it('refuses a file past the limit', async () => {
    const { host, records } = await started()
    const key = await generateKeyPair('Ed25519')
    records.set(nameOf(key), await record(key, first.root.toString(), 1n))
    expect(failure(await nameGet(host, nameOf(key), { path: 'data/meta.json', maxBytes: 5 }))).toMatchObject({ failure: 'limit' })
  })

  it('reads in the principal\'s own partition, where no website\'s page finds the name warm', async () => {
    const { host, records } = await started()
    const key = await generateKeyPair('Ed25519')
    const name = nameOf(key)
    records.set(name, await record(key, first.root.toString(), 1n))
    expect((await nameGet(host, name, { path: 'a.txt', partition: 'code:nym:app.example' })).ok).toBe(true)
    const served = `${name}.ipns.orivon`
    expect(await host.answer({ kind: 'provenance', host: served, partition: `https://${served}` })).toBeNull()
  })

  it('asks nobody before it refuses what is no key in its canonical spelling, a partition that is not a principal\'s or a path that leaves the content', async () => {
    const { host, records, gw } = await started()
    const key = await generateKeyPair('Ed25519')
    const name = nameOf(key)
    records.set(name, await record(key, first.root.toString(), 1n))
    const multihash = key.publicKey.toMultihash()
    const refused = [
      ['a DNS name', 'example.com'],
      ['a content id', first.root.toString()],
      ['the key as a content id', CID.createV1(0x72, multihash).toString()],
      ['the key in upper case', name.toUpperCase()],
      ['text that is no name', 'not a key'],
      ['nothing', '']
    ] as const
    for (const [what, given] of refused) {
      expect(failure(await nameGet(host, given)), what).toMatchObject({ failure: 'refused' })
      expect(failure(await resolve(host, given)), what).toMatchObject({ failure: 'refused' })
    }
    expect(failure(await nameGet(host, name, { partition: 'https://app.example' }))).toMatchObject({ failure: 'refused' })
    expect(failure(await resolve(host, name, 'https://app.example'))).toMatchObject({ failure: 'refused' })
    expect(failure(await nameGet(host, name, { path: 'data/../a.txt' }))).toMatchObject({ failure: 'refused' })
    expect(failure(await nameGet(host, name, { maxBytes: 0 }))).toMatchObject({ failure: 'refused' })
    expect(gw.requests).toEqual([])
  })

  it('names the one spelling it takes', async () => {
    const key = await generateKeyPair('Ed25519')
    expect(ipnsHostOf(nameOf(key))).toEqual({ host: `${nameOf(key)}.ipns.orivon` })
    expect(ipnsHostOf('a.b')).toHaveProperty('refusal')
    expect(ipnsHostOf('k'.repeat(64))).toHaveProperty('refusal')
  })
})

describe('a Swarm read of a feed for a principal\'s code', () => {
  const owner = ownerOf(OWNER_KEY)

  async function publish (chunks: Map<string, Uint8Array>, index: number, files: Record<string, string>, key: `0x${string}` = OWNER_KEY): Promise<string> {
    const root = buildSite(files, chunks)
    const update = await signFeedUpdate({ privateKey: key, topic: TOPIC, index, wrapped: legacyUpdate(root, BigInt(index)) })
    // An update signed by another key is put where the owner's update would be: the address holds a chunk the owner did not sign.
    chunks.set(key === OWNER_KEY ? update.address : feedSocAddress(owner, TOPIC, index), update.chunk)
    return root
  }

  const read = async (host: RunningHost, reference: string, path = 'a.txt', kind: 'swarm-get' | 'swarm-feed-get' = 'swarm-feed-get'): Promise<Bytes> =>
    await host.answer({ kind, reference, path, partition: PARTITION, maxBytes: 1024 }) as Bytes

  it('returns the file of the content the newest update of the feed names', async () => {
    const { host, chunks } = await started()
    const manifest = buildFeedManifest({ owner, topic: TOPIC }, chunks)
    await publish(chunks, 0, { 'a.txt': 'update zero' })
    await publish(chunks, 1, { 'a.txt': 'update one' })
    const reply = await read(host, manifest)
    expect(reply.ok && text(reply.bytes)).toBe('update one')
  })

  it('reads an update that landed after the feed was last read, which a read of the manifest by get may not show yet', async () => {
    const { host, chunks } = await started()
    const manifest = buildFeedManifest({ owner, topic: TOPIC }, chunks)
    await publish(chunks, 0, { 'a.txt': 'update zero' })
    expect((await read(host, manifest, 'a.txt', 'swarm-get'))).toMatchObject({ ok: true })
    await publish(chunks, 1, { 'a.txt': 'update one' })
    const newest = await read(host, manifest)
    expect(newest.ok && text(newest.bytes)).toBe('update one')
    // The browser keeps what a read of the manifest found for a short while: get answers the update it read before.
    const kept = await read(host, manifest, 'a.txt', 'swarm-get')
    expect(kept.ok && text(kept.bytes)).toBe('update zero')
  })

  it('never reads an update older than one it has read, so a node that lost the newest answers unavailable and not the one before', async () => {
    const { host, chunks } = await started()
    const manifest = buildFeedManifest({ owner, topic: TOPIC }, chunks)
    await publish(chunks, 0, { 'a.txt': 'update zero' })
    await publish(chunks, 1, { 'a.txt': 'update one' })
    expect((await read(host, manifest)).ok).toBe(true)
    chunks.delete(feedSocAddress(owner, TOPIC, 1))
    expect(failure(await read(host, manifest))).toMatchObject({ failure: 'unavailable' })
  })

  it('refuses an update that someone else signed, and never reads the one before it as the newest', async () => {
    const { host, chunks } = await started()
    const manifest = buildFeedManifest({ owner, topic: TOPIC }, chunks)
    await publish(chunks, 0, { 'a.txt': 'update zero' })
    await publish(chunks, 1, { 'a.txt': 'forged update' }, OTHER_KEY)
    expect(failure(await read(host, manifest))).toMatchObject({ failure: 'unverifiable' })
  })

  it('refuses a feed with no update, and says so as unavailable', async () => {
    const { host, chunks } = await started()
    expect(failure(await read(host, buildFeedManifest({ owner, topic: TOPIC }, chunks)))).toMatchObject({ failure: 'unavailable' })
  })

  it('refuses a reference that is the manifest of a site and not of a feed, and a feed that is not a sequence feed', async () => {
    const { host, chunks } = await started()
    expect(failure(await read(host, buildSite({ 'a.txt': 'a site' }, chunks)))).toMatchObject({ failure: 'refused', reason: expect.stringContaining('feed') })
    await publish(chunks, 0, { 'a.txt': 'update zero' })
    expect(failure(await read(host, buildFeedManifest({ owner, topic: TOPIC, type: 'Epoch' }, chunks)))).toMatchObject({ failure: 'refused' })
  })

  it('refuses what is no reference, a partition that is not a principal\'s and a path that leaves the content, before any node is asked', async () => {
    const { host, chunks, swarm } = await started()
    const manifest = buildFeedManifest({ owner, topic: TOPIC }, chunks)
    expect(failure(await read(host, 'not a reference'))).toMatchObject({ failure: 'refused' })
    expect(failure(await host.answer({ kind: 'swarm-feed-get', reference: manifest, partition: 'https://app.example', maxBytes: 10 }) as Bytes)).toMatchObject({ failure: 'refused' })
    expect(failure(await read(host, manifest, 'a/../b.txt'))).toMatchObject({ failure: 'refused' })
    expect(swarm.requests).toEqual([])
  })
})
