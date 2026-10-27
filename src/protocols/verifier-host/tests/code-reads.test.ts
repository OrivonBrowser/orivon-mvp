// What the code of a principal reads of IPFS and Swarm through the host: one file, every block or chunk checked, in a partition
// of its own that no website's page shares.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildDag, fakeGateways } from '../../ipfs/tests/dag.test-helpers.js'
import { fakeSwarm } from '../../swarm/tests/swarm.test-helpers.js'
import { referenceCid } from '../../swarm/reference.js'
import { buildSite } from '../../../../test/apps/swarm-gateway/encode.mjs'
import { MAX_CODE_READ_BYTES } from '../protocol.js'
import type { CodeReply, FromHost, HostConfig } from '../protocol.js'
import { startHost } from '../service.js'
import type { HostDeps, RunningHost } from '../service.js'
import { canonicalCid, pathRefusal } from '../code-reads.js'

const GATEWAY = 'https://a.gateway'
const ENDPOINT = 'https://swarm.endpoint'
const PARTITION = 'code:app.example'
const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)

const file = await buildDag({ 'a.txt': 'hello' }, { wrapWithDirectory: false })
const folder = await buildDag({ 'a.txt': 'hello', 'docs/b.txt': 'bee', 'big.bin': new Uint8Array(2000).fill(7) })
const blocks = new Map([...file.blocks, ...folder.blocks])

const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

function config (overrides: Partial<HostConfig> = {}): HostConfig {
  return { port: 0, lightClient: undefined, gateways: [GATEWAY], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: [], ipnsSequences: {}, swarmEndpoints: [ENDPOINT], swarmFeedIndexes: {}, ...overrides }
}

function world (extra: Partial<HostDeps> = {}) {
  const gw = fakeGateways(blocks)
  const chunks = new Map<string, Uint8Array>()
  const swarm = fakeSwarm(chunks)
  const posted: FromHost[] = []
  const signals: AbortSignal[] = []
  const hanging = new Set<string>()
  const deps: HostDeps = {
    fetch: async (url, init) => {
      const rest = { headers: (init?.headers ?? {}) as Record<string, string>, signal: init?.signal ?? new AbortController().signal }
      signals.push(rest.signal)
      // A server that never answers: the fetch ends only when its caller gives up.
      if (hanging.has(new URL(url).origin)) return await new Promise<Response>((_resolve, reject) => { rest.signal.addEventListener('abort', () => { reject(new Error('aborted')) }, { once: true }) })
      return url.startsWith(ENDPOINT) ? await swarm.fetch(url, rest) : await gw.fetch(url, rest)
    },
    resolveHost: async () => ['93.184.216.34'],
    post: (message) => { posted.push(message) },
    startLightClient: () => { throw new Error('no light client in this test') },
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') },
    routedFetch: () => async () => { throw new Error('no routed fetch in this test') },
    ...extra
  }
  return { gw, chunks, swarm, posted, signals, hanging, deps }
}

async function started (overrides: Partial<HostConfig> = {}, extra: Partial<HostDeps> = {}) {
  const made = world(extra)
  const host = await startHost(config(overrides), made.deps)
  running.push(host)
  return { host, ...made }
}

type Bytes = CodeReply<{ readonly bytes: Uint8Array }>
const get = async (host: RunningHost, fields: { cid?: string, path?: string, partition?: string, maxBytes?: number }): Promise<Bytes> =>
  await host.answer({ kind: 'ipfs-get', cid: fields.cid ?? folder.root.toString(), ...(fields.path !== undefined && { path: fields.path }), partition: fields.partition ?? PARTITION, maxBytes: fields.maxBytes ?? 1024 }) as Bytes

function failure (reply: Bytes): { failure: string, reason: string } {
  if (reply.ok) throw new Error('expected a failure')
  return reply
}

describe('an IPFS read for a principal\'s code', () => {
  it('returns the bytes of a file of the content, from a path or from a root that is itself a file', async () => {
    const { host } = await started()
    const inFolder = await get(host, { path: 'docs/b.txt' })
    expect(inFolder.ok && text(inFolder.bytes)).toBe('bee')
    const alone = await get(host, { cid: file.root.toString() })
    expect(alone.ok && text(alone.bytes)).toBe('hello')
  })

  it('refuses a block that fails its hash, and says the source lied', async () => {
    const { host, gw } = await started()
    gw.tamper(file.root.toString())
    expect(failure(await get(host, { cid: file.root.toString() }))).toMatchObject({ failure: 'unverifiable' })
  })

  it('refuses a file past the limit, whether its size is declared or not', async () => {
    const { host } = await started()
    expect(failure(await get(host, { path: 'big.bin', maxBytes: 1000 }))).toMatchObject({ failure: 'limit' })
    expect((await get(host, { path: 'big.bin', maxBytes: 2000 })).ok).toBe(true)
  })

  it('says a missing path is not found, and a folder is not a file', async () => {
    const { host } = await started()
    expect(failure(await get(host, { path: 'nothing.txt' }))).toMatchObject({ failure: 'not-found' })
    expect(failure(await get(host, {}))).toMatchObject({ failure: 'refused', reason: expect.stringContaining('folder') })
  })

  it('reads in the principal\'s own partition and a table of its own, so no website\'s page finds the name warm and no read takes a website\'s mount slot', async () => {
    const { host } = await started()
    expect((await get(host, { path: 'docs/b.txt' })).ok).toBe(true)
    const name = `${folder.root.toString()}.ipfs.orivon`
    expect(await host.answer({ kind: 'provenance', host: name, partition: `https://${name}` })).toBeNull()
    expect(await host.answer({ kind: 'provenance', host: name, partition: PARTITION })).toBeNull()
  })

  it('takes a path spelled from the root, and refuses one with an empty segment', async () => {
    const { host } = await started()
    expect(await get(host, { path: '/docs/b.txt' })).toEqual(await get(host, { path: 'docs/b.txt' }))
    expect((await get(host, { path: '/docs/b.txt' })).ok).toBe(true)
    expect(failure(await get(host, { path: 'docs//b.txt' }))).toMatchObject({ failure: 'refused', reason: expect.stringContaining('empty segment') })
    expect(failure(await get(host, { path: '//docs/b.txt' }))).toMatchObject({ failure: 'refused' })
  })

  it.each([
    ['a partition a website could be in', { partition: 'https://app.example' }],
    ['a partition that is not a principal\'s', { partition: 'code:' }],
    ['a CID that is not base32 CIDv1', { cid: 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG' }],
    ['a CID in upper case', { cid: folder.root.toString().toUpperCase() }],
    ['a dot segment', { path: 'docs/../a.txt' }],
    ['a query', { path: 'a.txt?x=1' }],
    ['a backslash', { path: 'docs\\b.txt' }],
    ['no room for a byte', { maxBytes: 0 }],
    ['a limit past what the host holds', { maxBytes: MAX_CODE_READ_BYTES + 1 }]
  ])('refuses %s', async (_what, fields) => {
    const { host, gw } = await started()
    expect(failure(await get(host, fields))).toMatchObject({ failure: 'refused' })
    expect(gw.requests).toEqual([])
  })

  it('never reads a public gateway for the code when the person\'s node cannot serve', async () => {
    const { host, gw, posted } = await started({ ipfsNode: { endpoint: 'http://127.0.0.1:20123', partitionSalt: 'ab'.repeat(32), lookupService: true } })
    const read = get(host, { path: 'docs/b.txt' })
    await vi.waitFor(() => { expect(posted).toContainEqual({ type: 'node-wanted', node: 'ipfs-node' }) })
    host.node({ type: 'node', node: 'ipfs-node', state: 'off', reason: 'a proxy is configured' })
    expect(failure(await read)).toMatchObject({ failure: 'unavailable', reason: expect.stringContaining('a proxy is configured') })
    expect(gw.requests).toEqual([])
  })
})

describe('a read the shell cancels', () => {
  it('stops its gateway fetches at once, and ends with a failure the shell reads as the work having stopped', async () => {
    const { host, hanging, signals } = await started()
    hanging.add(GATEWAY)
    const shell = new AbortController()
    const read = host.answer({ kind: 'ipfs-get', cid: folder.root.toString(), path: 'docs/b.txt', partition: PARTITION, maxBytes: 1024 }, shell.signal)
    await vi.waitFor(() => { expect(signals.length).toBeGreaterThan(0) })
    expect(signals.some((signal) => signal.aborted)).toBe(false)
    shell.abort()
    await vi.waitFor(() => { expect(signals.every((signal) => signal.aborted)).toBe(true) })
    expect(failure(await read as Bytes)).toMatchObject({ failure: 'unavailable' })
  })

  it('does nothing for a read cancelled before it began', async () => {
    const { host, gw } = await started()
    const shell = new AbortController()
    shell.abort()
    await expect(host.answer({ kind: 'ipfs-get', cid: folder.root.toString(), partition: PARTITION, maxBytes: 1024 }, shell.signal)).rejects.toThrow()
    expect(gw.requests).toEqual([])
  })

  it('answers a read that finishes before the cancel, and ignores a cancel that comes after', async () => {
    const { host } = await started()
    const shell = new AbortController()
    const read = await host.answer({ kind: 'ipfs-get', cid: folder.root.toString(), path: 'docs/b.txt', partition: PARTITION, maxBytes: 1024 }, shell.signal) as Bytes
    shell.abort()
    expect(read.ok && text(read.bytes)).toBe('bee')
  })

  it('stops a Swarm read\'s chunk fetches the same way, once its name is mounted', async () => {
    const { host, chunks, hanging, signals } = await started()
    const reference = buildSite({ 'a.txt': 'swarm', 'b.txt': 'other' }, chunks)
    const swarm = (path: string) => ({ kind: 'swarm-get' as const, reference, path, partition: PARTITION, maxBytes: 1024 })
    expect((await host.answer(swarm('a.txt')) as Bytes).ok).toBe(true)
    hanging.add(ENDPOINT)
    signals.length = 0
    const shell = new AbortController()
    const read = host.answer(swarm('b.txt'), shell.signal)
    await vi.waitFor(() => { expect(signals.length).toBeGreaterThan(0) })
    expect(signals.some((signal) => signal.aborted)).toBe(false)
    shell.abort()
    await vi.waitFor(() => { expect(signals.every((signal) => signal.aborted)).toBe(true) })
    expect(failure(await read as Bytes)).toMatchObject({ failure: 'unavailable' })
  })
})

describe('a Swarm read for a principal\'s code', () => {
  it('returns the bytes of a file under a reference given as hex or as a CID, every chunk checked', async () => {
    const { host, chunks } = await started()
    const reference = buildSite({ 'index.html': '<h1>on swarm</h1>', 'docs/b.txt': 'bee' }, chunks)
    for (const form of [reference, referenceCid(reference)]) {
      const reply = await host.answer({ kind: 'swarm-get', reference: form, path: 'docs/b.txt', partition: PARTITION, maxBytes: 1024 }) as Bytes
      expect(reply.ok && text(reply.bytes)).toBe('bee')
    }
  })

  it('refuses a reference that is not one, a partition that is not a principal\'s and a file past the limit', async () => {
    const { host, chunks } = await started()
    const reference = buildSite({ 'big.bin': new Uint8Array(5000).fill(1) }, chunks)
    expect(failure(await host.answer({ kind: 'swarm-get', reference: 'nope', partition: PARTITION, maxBytes: 10 }) as Bytes)).toMatchObject({ failure: 'refused' })
    expect(failure(await host.answer({ kind: 'swarm-get', reference, partition: 'https://x.example', maxBytes: 10 }) as Bytes)).toMatchObject({ failure: 'refused' })
    expect(failure(await host.answer({ kind: 'swarm-get', reference, path: 'big.bin', partition: PARTITION, maxBytes: 1000 }) as Bytes)).toMatchObject({ failure: 'limit' })
  })
})

describe('the checks a read makes before it asks anyone', () => {
  it('accepts only the canonical spelling of a CID', () => {
    expect(canonicalCid(folder.root.toString())).toBe(folder.root.toString())
    expect(canonicalCid('nonsense')).toBeUndefined()
  })

  it('accepts a path without dot segments, controls or a query', () => {
    expect(pathRefusal(undefined)).toBeUndefined()
    expect(pathRefusal('a/b.txt')).toBeUndefined()
    expect(pathRefusal('a/./b')).toMatch(/dot/)
    expect(pathRefusal('a\u0000b')).toMatch(/character/)
    expect(pathRefusal('a#b')).toMatch(/character/)
    expect(pathRefusal('x'.repeat(1025))).toMatch(/longer/)
  })
})
