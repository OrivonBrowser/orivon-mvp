// What the code of a principal reads of IPFS and Swarm through the host: one file, every block or chunk checked, in a partition
// of its own that no website's page shares.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildDag, fakeGateways } from '../../ipfs/tests/dag.test-helpers.js'
import { GATEWAYS_ROW_ID, ipfsOrder, ipfsWorld } from '../../../packages/ipfs/integration/tests/host-world.test-helpers.js'
import type { Fetch } from '../../gateways/gateways.js'
import { fakeSwarm } from '../../swarm/tests/swarm.test-helpers.js'
import { referenceCid } from '../../swarm/reference.js'
import { buildSite } from '../../../../test/apps/swarm-gateway/encode.mjs'
import type { EntryStat, FolderEntries } from '../../resolution/folder.js'
import type { SiteSource } from '../serve/sites.js'
import { MAX_CODE_READ_BYTES } from '../protocol.js'
import type { CodeReply, FromHost, HostConfig } from '../protocol.js'
import { startHost } from '../service.js'
import { partitionStoreKey } from '../partition-key.js'
import type { HostDeps, RunningHost } from '../service.js'
import { canonicalCid, ipfsFolder, ipfsGet, ipfsStat, pathRefusal } from '../code-reads.js'
import { moveRow, withIpfsSource } from '../../resolution/load-order.js'
import { ResolutionError } from '../../resolution/records.js'

const GATEWAY = 'https://a.gateway'
const NODE = 'http://127.0.0.1:20123'
const SALT = 'ab'.repeat(32)
/** The waits the reader's gatherers give up after: a node that cannot serve is found out at once, and one that hangs is left to the caller's own signal. */
const FAST = { blockRetry: { waitMs: 1, maxRetries: 0, startByMs: 1 }, blockTimeoutMs: 20_000 }
const ENDPOINT = 'https://swarm.endpoint'
const PARTITION = 'code:app.example'
const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)

const file = await buildDag({ 'a.txt': 'hello' }, { wrapWithDirectory: false })
const folder = await buildDag({ 'a.txt': 'hello', 'docs/b.txt': 'bee', 'big.bin': new Uint8Array(2000).fill(7) })
const site = await buildDag({ 'index.html': '<h1>site</h1>', 'docs/b.txt': 'bee' })
const blocks = new Map([...file.blocks, ...folder.blocks, ...site.blocks])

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

/** A host that reads a CID through the IPFS package's reader, which asks the node at `NODE` over the world's own fetch, with the person's `order` (the package's two rows in it) and the rows marked as main marks them: the node's reaches a node, the gateways' reads the network alone. */
async function started (overrides: Partial<HostConfig> = {}, extra: Partial<HostDeps> = {}, order = ipfsOrder()) {
  const made = world(extra)
  const reader = ipfsWorld({ fetch: made.deps.fetch as Fetch, node: NODE, gateways: [GATEWAY], nameServices: [], limits: FAST }, order, true)
  const host = await startHost(config({ ...reader.config, protocolPartitionSalt: SALT, ...overrides }), { ...made.deps, post: reader.post((message) => { made.posted.push(message) }) })
  reader.attach(host)
  running.push(host)
  return { host, reader, ...made }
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

  it('mounts a read only in the partition of the principal that asks: the reader is told that partition\'s key, never a website\'s page\'s or another principal\'s', async () => {
    const { host, reader } = await started()
    const own = 'code:app.example'
    const other = 'code:other.example'
    expect((await get(host, { path: 'docs/b.txt', partition: own })).ok).toBe(true)
    expect((await get(host, { path: 'docs/b.txt', partition: other })).ok).toBe(true)
    expect(reader.mounts).toEqual([partitionStoreKey(SALT, own), partitionStoreKey(SALT, other)])
    // A partition a website could be in is refused before any mount, so no read can be made to mount in one.
    expect(failure(await get(host, { path: 'docs/b.txt', partition: 'https://app.example' }))).toMatchObject({ failure: 'refused' })
    expect(reader.mounts).toHaveLength(2)
    // The same content opened by a website's page is mounted in that page's own partition, under a key no principal's read was given.
    const name = `${folder.root.toString()}.ipfs.orivon`
    await host.answer({ kind: 'mount', host: name, partition: `https://${name}` })
    expect(reader.mounts).toHaveLength(3)
    expect(reader.mounts[2]).toBe(partitionStoreKey(SALT, `https://${name}`))
    expect(reader.mounts.slice(0, 2)).not.toContain(reader.mounts[2])
  })

  it('reads in the partition of a profile, for a principal of any length it allows', async () => {
    const { host } = await started()
    for (const partition of ['code:nym:app.example', 'code:direct:app.example', `code:socks5:${'x'.repeat(200)}`]) {
      const read = await get(host, { path: 'docs/b.txt', partition })
      expect(read.ok && text(read.bytes)).toBe('bee')
    }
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
    ['a partition longer than a principal of 200 characters behind the longest profile name', { partition: `code:${'x'.repeat(208)}` }],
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
    const { host, gw } = await started()
    gw.missing.add(NODE)
    expect(failure(await get(host, { path: 'docs/b.txt' }))).toMatchObject({ failure: 'unavailable' })
    expectOnlyTheNode(gw)
  })
})

/** The node was asked and nothing else was: no public gateway saw the read. */
function expectOnlyTheNode (gw: ReturnType<typeof fakeGateways>): void {
  expect(gw.requests.length).toBeGreaterThan(0)
  expect(gw.requests.every((url) => url.startsWith(`${NODE}/`))).toBe(true)
}

type Listing = CodeReply<FolderEntries>
const list = async (host: RunningHost, fields: { cid?: string, path?: string, partition?: string }): Promise<Listing> =>
  await host.answer({ kind: 'ipfs-folder', cid: fields.cid ?? folder.root.toString(), ...(fields.path !== undefined && { path: fields.path }), partition: fields.partition ?? PARTITION }) as Listing

describe('an IPFS folder listing for a principal\'s code', () => {
  it('lists the entries of the content\'s root and of a folder below it, each typed, and answers a file with no entries', async () => {
    const { host } = await started()
    const root = await list(host, {})
    expect(root.ok && root.kind).toBe('folder')
    expect(root.ok && root.entries.map((entry) => [entry.name, entry.kind]).sort()).toEqual([['a.txt', 'file'], ['big.bin', 'file'], ['docs', 'folder']])
    expect(root.ok && root.entries.find((entry) => entry.name === 'big.bin')?.size).toBe(2000)
    const docs = await list(host, { path: '/docs' })
    expect(docs.ok && docs.entries).toEqual([{ name: 'b.txt', kind: 'file', size: 3 }])
    expect(await list(host, { path: 'docs/b.txt' })).toEqual({ ok: true, kind: 'file', entries: [], more: false })
    expect(await list(host, { cid: file.root.toString() })).toEqual({ ok: true, kind: 'file', entries: [], more: false })
  })

  it('says a missing path is not found, and a block that fails its hash is the source lying', async () => {
    const { host } = await started()
    expect(await list(host, { path: 'nothing' })).toMatchObject({ ok: false, failure: 'not-found' })
    const lied = await started()
    lied.gw.tamper(folder.root.toString())
    expect(await list(lied.host, {})).toMatchObject({ ok: false, failure: 'unverifiable' })
  })

  it('lists in the principal\'s own partition, and refuses a partition a website could be in, a CID that is not base32 CIDv1 and a path with a dot segment, before any source is asked', async () => {
    const { host, gw } = await started()
    expect((await list(host, { partition: 'code:nym:app.example' })).ok).toBe(true)
    const name = `${folder.root.toString()}.ipfs.orivon`
    expect(await host.answer({ kind: 'provenance', host: name, partition: `https://${name}` })).toBeNull()
    gw.requests.length = 0
    for (const fields of [{ partition: 'https://app.example' }, { cid: 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG' }, { path: 'docs/../a.txt' }, { path: 'docs//b.txt' }]) {
      expect(await list(host, fields)).toMatchObject({ ok: false, failure: 'refused' })
    }
    expect(gw.requests).toEqual([])
  })
})

type Stat = CodeReply<EntryStat>
const statted = async (host: RunningHost, fields: { cid?: string, path?: string, partition?: string }): Promise<Stat> =>
  await host.answer({ kind: 'ipfs-stat', cid: fields.cid ?? folder.root.toString(), ...(fields.path !== undefined && { path: fields.path }), partition: fields.partition ?? PARTITION }) as Stat
const sizeOfDag = (blocksOf: Map<string, Uint8Array>): number => [...blocksOf.values()].reduce((sum, block) => sum + block.length, 0)

describe('an IPFS stat for a principal\'s code', () => {
  it('says a folder is a folder with its cumulative size, whether it holds an index.html or not, and a file is a file with its size', async () => {
    const { host } = await started()
    expect(await statted(host, {})).toEqual({ ok: true, kind: 'directory', size: sizeOfDag(folder.blocks) })
    expect(await statted(host, { cid: site.root.toString() })).toEqual({ ok: true, kind: 'directory', size: sizeOfDag(site.blocks) })
    expect(await statted(host, { cid: site.root.toString(), path: '/index.html' })).toEqual({ ok: true, kind: 'file', size: 13 })
    expect(await statted(host, { path: 'big.bin' })).toEqual({ ok: true, kind: 'file', size: 2000 })
    expect(await statted(host, { cid: file.root.toString() })).toEqual({ ok: true, kind: 'file', size: 5 })
    const docs = await statted(host, { path: '/docs' })
    expect(docs.ok && docs.kind).toBe('directory')
  })

  it('says a missing path is not found, and a block that fails its hash is the source lying', async () => {
    const { host } = await started()
    expect(await statted(host, { path: 'nothing' })).toMatchObject({ ok: false, failure: 'not-found' })
    const lied = await started()
    lied.gw.tamper(folder.root.toString())
    expect(await statted(lied.host, {})).toMatchObject({ ok: false, failure: 'unverifiable' })
  })

  it('asks in the principal\'s own partition, and refuses a partition a website could be in, a CID that is not base32 CIDv1 and a path with a dot segment, before any source is asked', async () => {
    const { host, gw } = await started()
    expect((await statted(host, { partition: 'code:nym:app.example' })).ok).toBe(true)
    const name = `${folder.root.toString()}.ipfs.orivon`
    expect(await host.answer({ kind: 'provenance', host: name, partition: `https://${name}` })).toBeNull()
    gw.requests.length = 0
    for (const fields of [{ partition: 'https://app.example' }, { cid: 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG' }, { path: 'docs/../a.txt' }, { path: 'docs//b.txt' }]) {
      expect(await statted(host, fields)).toMatchObject({ ok: false, failure: 'refused' })
    }
    expect(gw.requests).toEqual([])
  })

  it('measures a file by reading it where the mount cannot say, and refuses a folder it can only list', async () => {
    const body = new TextEncoder().encode('seven b')
    const open = async (path: string) => path === '/' ? { servedPath: '/', size: 0, listing: true as const, body: (async function * () { yield new Uint8Array(0) })() } : { servedPath: path, size: body.length, body: (async function * () { yield body })() }
    const sites = { get: async () => ({ site: { open } }) } as unknown as SiteSource
    const request = (path?: string) => ({ kind: 'ipfs-stat' as const, cid: folder.root.toString(), ...(path !== undefined && { path }), partition: PARTITION })
    expect(await ipfsStat(request('docs/b.txt'), sites)).toEqual({ ok: true, kind: 'file', size: 7 })
    expect(await ipfsStat(request(), sites)).toMatchObject({ ok: false, failure: 'refused', reason: expect.stringContaining('folder') })
  })
})

describe('a file a protocol\'s page answers with a status of its own', () => {
  const answering = (status: number): SiteSource => {
    const open = async (path: string) => ({ servedPath: path, size: 12, status, body: (async function * () { yield new TextEncoder().encode('Not found: x') })() })
    return { get: async () => ({ site: { open } }) } as unknown as SiteSource
  }
  const request = { kind: 'ipfs-get' as const, cid: file.root.toString(), partition: PARTITION, maxBytes: 1024 }

  it('is not found for a 404 or a 410, and no page\'s words are handed back as the file\'s bytes', async () => {
    for (const status of [404, 410]) expect(await ipfsGet(request, answering(status))).toMatchObject({ ok: false, failure: 'not-found' })
  })

  it('is unavailable for any other status but 200, a redirect and a failure alike', async () => {
    for (const status of [301, 403, 500, 503]) expect(await ipfsGet(request, answering(status))).toMatchObject({ ok: false, failure: 'unavailable', reason: expect.stringContaining(String(status)) })
    expect((await ipfsGet(request, answering(200))).ok).toBe(true)
  })
})

describe('a source that says it cannot list a folder or say what a path is', () => {
  const body = new TextEncoder().encode('seven b')
  const open = async (path: string) => ({ servedPath: path, size: body.length, body: (async function * () { yield body })() })
  const cannot = async (): Promise<never> => { throw new ResolutionError('unsupported', 'this source cannot say what a path is, or list a folder') }
  const sites = { get: async () => ({ site: { open, folder: cannot, stat: cannot } }) } as unknown as SiteSource

  it('is told as the content that cannot be listed as a folder, and no source fault', async () => {
    expect(await ipfsFolder({ kind: 'ipfs-folder', cid: folder.root.toString(), partition: PARTITION }, sites)).toEqual({ ok: false, failure: 'unavailable', reason: 'this content cannot be listed as a folder' })
  })

  it('measures a file by reading it, as a mount with no stat is, and refuses nothing it can read', async () => {
    expect(await ipfsStat({ kind: 'ipfs-stat', cid: folder.root.toString(), path: 'docs/b.txt', partition: PARTITION }, sites)).toEqual({ ok: true, kind: 'file', size: 7 })
  })

  it('says a stat that finds a lie is the source lying, not that it cannot say', async () => {
    const lying = async (): Promise<never> => { throw new ResolutionError('unverifiable', 'a block does not hash', true) }
    const lied = { get: async () => ({ site: { open, stat: lying, folder: lying } }) } as unknown as SiteSource
    expect(await ipfsStat({ kind: 'ipfs-stat', cid: folder.root.toString(), partition: PARTITION }, lied)).toMatchObject({ ok: false, failure: 'unverifiable' })
    expect(await ipfsFolder({ kind: 'ipfs-folder', cid: folder.root.toString(), partition: PARTITION }, lied)).toMatchObject({ ok: false, failure: 'unverifiable' })
  })
})

describe('an IPFS read for a principal\'s code, with the person\'s node chosen', () => {
  const gatewaysOn = ipfsOrder('on', 'on')
  const gatewaysFirst = [...moveRow(gatewaysOn, GATEWAYS_ROW_ID, 1)]

  /** Reads with the node unable to serve, as a node that stopped would. */
  async function readWithNodeOff (host: RunningHost, gw: ReturnType<typeof fakeGateways>, fields: Parameters<typeof get>[1] = { path: 'docs/b.txt' }): Promise<Bytes> {
    gw.missing.add(NODE)
    return await get(host, fields)
  }

  it('never reads a public gateway when the person also set the gateways On, whatever the node does', async () => {
    const { host, gw } = await started({}, {}, gatewaysOn)
    expect(failure(await readWithNodeOff(host, gw))).toMatchObject({ failure: 'unavailable' })
    expectOnlyTheNode(gw)
  })

  it('never reads one when the person moved the gateways above the node', async () => {
    const { host, gw } = await started({}, {}, gatewaysFirst)
    expect(failure(await readWithNodeOff(host, gw))).toMatchObject({ failure: 'unavailable' })
    expectOnlyTheNode(gw)
  })

  it('keeps that when the person changes the load order while the host runs', async () => {
    const { host, gw } = await started()
    host.loadOrder(gatewaysFirst)
    expect(failure(await readWithNodeOff(host, gw))).toMatchObject({ failure: 'unavailable' })
    expectOnlyTheNode(gw)
  })

  it('never reads one through a tunnel either, for a website in a tunnel\'s profile the node may not serve', async () => {
    const asked: string[] = []
    const { host, gw } = await started({}, { routedFetch: () => async (url, init) => { asked.push(url); return await gw.fetch(url, { headers: {}, signal: init?.signal ?? new AbortController().signal }) } }, gatewaysOn)
    const reply = await host.answer({ kind: 'ipfs-get', cid: folder.root.toString(), path: 'docs/b.txt', partition: PARTITION, maxBytes: 1024, route: 'nym' }) as Bytes
    expect(failure(reply)).toMatchObject({ failure: 'unavailable', reason: expect.stringContaining('outside the tunnel') })
    expect(asked).toEqual([])
    expect(gw.requests).toEqual([])
  })

  it('reads the gateways as the person chose when the node row is Off', async () => {
    const { host, gw } = await started({}, {}, withIpfsSource(ipfsOrder('off', 'on'), 'gateways'))
    const read = await get(host, { path: 'docs/b.txt' })
    expect(read.ok && text(read.bytes)).toBe('bee')
    expect(gw.requests.length).toBeGreaterThan(0)
    expect(gw.requests.every((url) => url.startsWith(`${GATEWAY}/`))).toBe(true)
  })

  it('reads from no source the person has not turned on: with the node Off and the gateways on Ask, neither is asked, since a code has no yes to give and a typed address names no row to hold it to', async () => {
    const { host, gw, reader } = await started({}, {}, ipfsOrder('off', 'ask'))
    expect(failure(await get(host, { path: 'docs/b.txt' }))).toMatchObject({ failure: 'unavailable' })
    expect(gw.requests).toEqual([])
    expect(reader.calls).toEqual([])
  })

  it('asks the reader as the row it reads through, so what it reads is that row\'s alone', async () => {
    const chosen = await started({}, {}, withIpfsSource(ipfsOrder('off', 'on'), 'gateways'))
    expect((await get(chosen.host, { path: 'docs/b.txt' })).ok).toBe(true)
    expect(new Set(chosen.reader.calls.map((call) => call.split(':')[0]))).toEqual(new Set(['gateways']))
    const node = await started()
    expect((await get(node.host, { path: 'docs/b.txt' })).ok).toBe(true)
    expect(new Set(node.reader.calls.map((call) => call.split(':')[0]))).toEqual(new Set(['node']))
  })
})

describe('a read the shell cancels', () => {
  it('stops its gateway fetches at once, and ends with a failure the shell reads as the work having stopped', async () => {
    const { host, hanging, signals } = await started()
    hanging.add(NODE)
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
