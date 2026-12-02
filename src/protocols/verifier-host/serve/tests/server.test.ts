import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { request } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:https'
import { ResolutionError, SourceHeld } from '../../../resolution/records.js'
import type { NameRecord } from '../../../resolution/records.js'
import type { DataGatherer, GatheredFile, MountedSite, NameResolver } from '../../../resolution/providers.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../ens/descriptor.js'
import { IPFS } from '../../../ipfs/descriptor.js'
import { createIpfsAddressResolvers } from '../../../ipfs/address-resolver.js'
import { CID } from 'multiformats/cid'
import { createRunCertificate } from '../certificate.js'
import { DDOC_MISMATCH, EXPECT_LEAF_HEADER, FAILURE_HEADER, OWN_READ_HEADER, PRIORITY_BACKGROUND, PRIORITY_HEADER } from '../../../../loader/fetch/content-root.js'
import { ShellRelay } from '../shell-relay.js'
import { leafOf } from '../../../../loader/leaf-hash.js'
import { MAX_BUFFERED_BYTES } from '../buffer-budget.js'
import { createVerifierServer } from '../server.js'
import { SITE_TTL_MS, Sites } from '../sites.js'
import { RoutedSites } from '../routed-sites.js'
import type { ServedSites, SiteRecord } from '../sites.js'
import type { SourceHeldNotice } from '../../protocol.js'
import { BlockSource } from '../../../ipfs/blockstore.js'
import { DEFAULT_LIMITS } from '../../../ipfs/limits.js'
import { openPath } from '../../../ipfs/unixfs.js'
import { GatewayPool } from '../../../gateways/gateways.js'
import { buildDag, fakeGateways } from '../../../ipfs/tests/dag.test-helpers.js'
import { routeDomains, routeNothing } from '../../../tests/name-router.test-helpers.js'

const ROOT = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const BIG = MAX_BUFFERED_BYTES + 1024
const CUT = 200 * 1024

interface StubFile { bytes: Buffer, failAfter?: number, failure?: ResolutionError }
const FILES: Record<string, StubFile> = {
  '/index.html': { bytes: Buffer.from('<h1>home</h1>') },
  '/docs/index.html': { bytes: Buffer.from('<h1>docs</h1>') },
  '/app.js': { bytes: Buffer.from('run()') },
  '/bad.js': { bytes: Buffer.from('x'.repeat(100)), failAfter: 10, failure: new ResolutionError('unverifiable', 'block does not hash to its CID') },
  '/lied.js': { bytes: Buffer.from('x'.repeat(100)), failAfter: 10, failure: new ResolutionError('unverifiable', 'every gateway sent bytes that failed their hash', true) },
  '/mid.bin': { bytes: Buffer.alloc(5 * 1024 * 1024, 3) },
  '/big.bin': { bytes: Buffer.alloc(BIG, 7), failAfter: 1024 * 1024, failure: new ResolutionError('unverifiable', 'tampered') },
  '/cut.js': { bytes: Buffer.alloc(CUT, 7), failAfter: 64 * 1024, failure: new ResolutionError('unverifiable', 'tampered') }
}

function open (path: string, range?: { start: number, end: number }): GatheredFile {
  const served = path.endsWith('/') ? `${path}index.html` : FILES[path] === undefined && FILES[`${path}/index.html`] !== undefined ? `${path}/index.html` : path
  const file = FILES[served]
  if (file === undefined) throw new ResolutionError('not-found', `${path} is not in this site`)
  const bytes = range === undefined ? file.bytes : file.bytes.subarray(range.start, range.end + 1)
  return {
    servedPath: served,
    size: file.bytes.length,
    body: (async function * () {
      const chunk = 64 * 1024
      for (let at = 0; at < bytes.length; at += chunk) {
        if (file.failAfter !== undefined && at >= file.failAfter) throw file.failure
        yield bytes.subarray(at, at + chunk)
      }
      if (file.failAfter !== undefined && file.failAfter < bytes.length) throw file.failure
    })()
  }
}

/** A large file whose body notes when its generator is released, and the signal its open was given. */
const STREAM_BYTES = 64 * 1024 * 1024
const stream = { released: false, signal: undefined as AbortSignal | undefined }
function streamed (signal: AbortSignal | undefined): GatheredFile {
  stream.signal = signal
  return {
    servedPath: '/stream.bin',
    size: STREAM_BYTES,
    body: (async function * () {
      try {
        for (let at = 0; at < STREAM_BYTES; at += 64 * 1024) yield Buffer.alloc(64 * 1024, 1)
      } finally {
        stream.released = true
      }
    })()
  }
}

/** A site whose root is one file: served at `/`, with the type its bytes gave. */
const FILE_ROOT = Buffer.from('<!doctype html><title>x</title>')
function fileRoot (range: { start: number, end: number } | undefined): GatheredFile {
  const bytes = range === undefined ? FILE_ROOT : FILE_ROOT.subarray(range.start, range.end + 1)
  return { servedPath: '/', size: FILE_ROOT.length, contentType: 'text/html; charset=utf-8', body: (async function * () { yield bytes })() }
}

/** A folder with no index.html, opened through the real UnixFS reader over an in-memory gateway. */
const folder = await buildDag({ 'a.txt': 'first', 'sub/b.txt': 'second' })
const folderSource = new BlockSource(fakeGateways(folder.blocks).fetch, new GatewayPool(['https://a.gateway'], 4), DEFAULT_LIMITS)

const opened: string[] = []
/** Whether each open was asked for from behind, in the order of `opened`. */
const openedBehind: boolean[] = []
const partitions: string[] = []
const site: MountedSite = {
  gatherer: 'stub',
  root: { kind: 'ipfs', cid: ROOT },
  pointers: [],
  open: async (p, r, signal, _report, _query, behind) => {
    opened.push(p)
    openedBehind.push(behind === true)
    if (p === '/file-root') return fileRoot(r)
    if (p === '/sub' || p === '/sub/') return await openPath(folderSource, folder.root, p, r, signal ?? new AbortController().signal, () => {})
    return p === '/stream.bin' ? streamed(signal) : open(p, r)
  },
  ddoc: () => ({ status: 'met', refusals: [] })
}
/** A source that vouches for no identity of its content: a web server's answer. */
const { root: _unvouched, ...rootlessBase } = site
const rootless: MountedSite = { ...rootlessBase, root: undefined, ddoc: () => ({ status: 'unchecked', refusals: [] }) }
/** A site anchored by a DDOC tree: its root is the tree's hash. */
const BUNDLE = `sha256:${'ab'.repeat(32)}`
const anchored: MountedSite = { ...site, root: { kind: 'ddoc', bundleHash: BUNDLE } }
/** A site whose every opened file says when it is let go of unread, as a web server's response is. */
const released: string[] = []
const held: MountedSite = {
  ...rootless,
  open: async (path, range) => {
    const file = open(path, range)
    const iterator = file.body[Symbol.asyncIterator]()
    return { ...file, body: { [Symbol.asyncIterator]: () => ({ next: async () => await iterator.next(), return: async () => { released.push(`${path} ${range === undefined ? 'whole' : `${String(range.start)}-${String(range.end)}`}`); return await iterator.return?.() ?? { done: true as const, value: undefined } } }) } }
  }
}
const record: NameRecord = { type: 'contenthash', pointer: { kind: 'ipfs', cid: ROOT }, provenance: { via: 'fixture' } }
/** A site anchored by a DDOC tree is a web server's: only its row is handed the tree's record and may report the tree as the root. */
const serverRecord: NameRecord = { type: 'https', key: 'content.https', pointer: { kind: 'url', scheme: 'https', url: 'https://ddoc.example/' }, provenance: { via: 'fixture' } }
const treeRecord: NameRecord = { type: 'ddoc', key: 'ddoc-txt', pointer: { kind: 'ddoc-root', bundleHash: BUNDLE }, provenance: { via: 'dns', domain: 'ddoc.example' } }
const flakyResolves = new Map<string, number>()
const resolver: NameResolver = {
  id: 'stub',
  namespaces: ['.eth'],
  resolve: async (name) => {
    if (name.endsWith('flaky.eth')) {
      const seen = (flakyResolves.get(name) ?? 0) + 1
      flakyResolves.set(name, seen)
      if (seen === 1) throw new ResolutionError('unavailable', 'no gateway answered')
    }
    if (name === 'syncing.eth') throw new ResolutionError('not-synced', 'light client syncing')
    if (name === 'site.eth' || name.endsWith('flaky.eth') || name === 'part.eth' || name === 'own.eth' || name === 'rootless.eth' || name === 'held.eth') return [record]
    if (name === 'ddoc.eth') return [serverRecord, treeRecord]
    throw new ResolutionError('not-found', 'no such name')
  }
}
const gatherer: DataGatherer = { id: 'stub', supports: () => true, mount: async (_name, _records, _signal, partition) => { partitions.push(partition ?? ''); return _name === 'rootless.eth' ? rootless : _name === 'ddoc.eth' ? anchored : _name === 'held.eth' ? held : site } }

const registry = new ProtocolRegistry([
  defineProtocol(ENS, { resolvers: [resolver], sources: [{ row: 'ipfs-node', gatherer }, { row: 'https', gatherer }] }),
  defineProtocol(IPFS, { resolvers: createIpfsAddressResolvers({ resolveTxt: async () => { throw new Error('this test resolves no DNS name') } }) })
])
const certificate = createRunCertificate()
const OWN_TOKEN = 'a-secret-chosen-for-this-run'
let server: Server
let port: number

beforeAll(async () => {
  routeDomains('eth')
  server = createVerifierServer(registry, new RoutedSites(new Sites(registry), () => new Sites(registry)), certificate, undefined, undefined, undefined, undefined, new ShellRelay({ post: () => {}, ownReadToken: OWN_TOKEN }))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})
afterAll(() => { server.close(); routeNothing() })

interface Reply { status: number, headers: Record<string, string | string[] | undefined>, body: Buffer, error?: string }

async function get (path: string, options: { host?: string, servername?: string, method?: string, headers?: Record<string, string>, port?: number } = {}): Promise<Reply> {
  const host = options.host ?? 'site.eth'
  return await new Promise((resolve) => {
    const req = request({ host: '127.0.0.1', port: options.port ?? port, path, method: options.method ?? 'GET', servername: options.servername ?? host, rejectUnauthorized: false, headers: { host, ...options.headers } }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }) })
      res.on('error', (e) => { resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks), error: e.message }) })
      res.on('aborted', () => { resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks), error: 'aborted' }) })
    })
    req.on('error', (e) => { resolve({ status: 0, headers: {}, body: Buffer.alloc(0), error: e.message }) })
    req.end()
  })
}

describe('the .eth loopback server', () => {
  it('serves a verified file with its type, a CID validator and no caching without revalidation', async () => {
    const reply = await get('/')
    expect(reply.status).toBe(200)
    expect(reply.body.toString()).toBe('<h1>home</h1>')
    expect(reply.headers['content-type']).toBe('text/html; charset=utf-8')
    expect(reply.headers.etag).toBe(`"${ROOT}"`)
    expect(reply.headers['cache-control']).toBe('no-cache')
    expect(reply.headers['x-content-type-options']).toBe('nosniff')
    expect(reply.headers['content-security-policy']).toBe("treat-as-public-address; frame-ancestors 'self'")
  })

  it('serves a file-valued root with the type it was given, keeping nosniff, whole and by range', async () => {
    const whole = await get('/file-root')
    expect(whole.status).toBe(200)
    expect(whole.headers['content-type']).toBe('text/html; charset=utf-8')
    expect(whole.headers['x-content-type-options']).toBe('nosniff')
    expect(whole.body.toString()).toBe(FILE_ROOT.toString())
    const part = await get('/file-root', { headers: { range: 'bytes=0-4' } })
    expect(part.status).toBe(206)
    expect(part.headers['content-type']).toBe('text/html; charset=utf-8')
    expect(part.body.toString()).toBe('<!doc')
  })

  it('answers a matching validator with 304 before opening anything, carrying the same CSP a full reply would', async () => {
    opened.length = 0
    const reply = await get('/app.js', { headers: { 'if-none-match': `"${ROOT}"` } })
    expect(reply.status).toBe(304)
    expect(opened).toEqual([])
    // A copy cached from before this CSP existed must not keep revalidating under its old headers.
    expect(reply.headers['content-security-policy']).toBe("treat-as-public-address; frame-ancestors 'self'")
  })

  it('serves a site with no root without a validator, never cached, and ignores a validator', async () => {
    const reply = await get('/app.js', { host: 'rootless.eth', headers: { 'if-none-match': `"${ROOT}"` } })
    expect(reply.status).toBe(200)
    expect(reply.headers.etag).toBeUndefined()
    expect(reply.headers['cache-control']).toBe('no-store')
  })

  it('refuses a service worker script from a mount nothing checked, and serves one from a mount a check covered', async () => {
    const worker = { 'service-worker': 'script' }
    const refused = await get('/app.js', { host: 'rootless.eth', headers: worker })
    expect(refused.status).toBe(403)
    expect(refused.headers['cache-control']).toBe('no-store')
    expect(refused.body.toString()).toContain('cannot install a service worker')
    expect((await get('/app.js', { headers: worker })).status).toBe(200)
    expect((await get('/app.js', { host: 'ddoc.eth', headers: worker })).status).toBe(200)
    // The same file asked for as a page's own subresource is served: only a worker's script is held back.
    expect((await get('/app.js', { host: 'rootless.eth' })).status).toBe(200)
  })

  it('validates a site anchored by a DDOC tree by the tree\'s hash', async () => {
    const reply = await get('/app.js', { host: 'ddoc.eth' })
    expect(reply.headers.etag).toBe(`"${BUNDLE}"`)
    expect(reply.headers['cache-control']).toBe('no-cache')
    expect((await get('/app.js', { host: 'ddoc.eth', headers: { 'if-none-match': `"${BUNDLE}"` } })).status).toBe(304)
  })

  it('refuses a request pinned to a root once the name loads from a source with no root', async () => {
    const reply = await get('/app.js', { host: 'rootless.eth', headers: { 'x-orivon-content-root': ROOT } })
    expect(reply.status).toBe(409)
    expect(reply.body.toString()).toContain('names no content root')
  })

  it('serves a request pinned to the current root, and refuses one pinned to another', async () => {
    expect((await get('/app.js', { headers: { 'x-orivon-content-root': ROOT } })).status).toBe(200)
    const moved = await get('/app.js', { headers: { 'x-orivon-content-root': 'bafkqaaa' } })
    expect(moved.status).toBe(409)
    expect(moved.body.toString()).toContain(`now points to ${ROOT}`)
  })

  it("serves a page's own requests from the root its document came from after the name moved, and an install's read from where the name points now", async () => {
    const NEXT = 'bafybeiczsscdsbs7ffqz55asqdf3smv6klcw3gofszvwlyarci47bgf354'
    const clock = { now: 0 }
    let points = ROOT
    const moving: DataGatherer = { id: 'stub', supports: () => true, mount: async () => ({ ...site, root: { kind: 'ipfs', cid: points } }) }
    const resolves: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [{ type: 'contenthash', pointer: { kind: 'ipfs', cid: points }, provenance: { via: 'fixture' } }] }
    const movingRegistry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolves], sources: [{ row: 'ipfs-node', gatherer: moving }] }), defineProtocol(IPFS, { resolvers: createIpfsAddressResolvers({ resolveTxt: async () => { throw new Error('this test resolves no DNS name') } }) })])
    const movingServer = createVerifierServer(movingRegistry, new RoutedSites(new Sites(movingRegistry, () => clock.now), () => new Sites(movingRegistry)), certificate)
    await new Promise<void>((resolve) => movingServer.listen(0, '127.0.0.1', resolve))
    try {
      const at = (movingServer.address() as AddressInfo).port
      const page = { 'sec-fetch-site': 'same-origin' }
      expect((await get('/app.js', { port: at, headers: page })).headers.etag).toBe(`"${ROOT}"`)
      points = NEXT
      clock.now = SITE_TTL_MS + 1
      await get('/app.js', { port: at, headers: page })
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect((await get('/app.js', { port: at, headers: page })).headers.etag).toBe(`"${ROOT}"`)
      const install = await get('/app.js', { port: at, headers: { 'x-orivon-content-root': NEXT } })
      expect(install.status).toBe(200)
      expect(install.headers.etag).toBe(`"${NEXT}"`)
      const fromPage = await get('/app.js', { port: at, headers: { ...page, 'x-orivon-content-root': NEXT } })
      expect(fromPage.status).toBe(409)
      expect(fromPage.body.toString()).toContain(`now points to ${ROOT}`)
    } finally {
      movingServer.close()
    }
  })

  it('serves a request pinned to a root from the mount held to the record that root came from', async () => {
    const other = 'bafybeiczsscdsbs7ffqz55asqdf3smv6klcw3gofszvwlyarci47bgf354'
    const textRecord: NameRecord = { type: 'ipfs', key: 'content.ipfs', pointer: { kind: 'ipfs', cid: other }, provenance: { via: 'fixture' } }
    const twoRecords: NameResolver = { id: 'two', namespaces: ['.eth'], resolve: async (name) => name === 'held.eth' ? [record, textRecord] : [] }
    const node: DataGatherer = { id: 'node', supports: () => true, mount: async (_name, records) => ({ ...site, root: records[0]?.pointer } as MountedSite) }
    const own = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [twoRecords], sources: [{ row: 'ipfs-node', gatherer: node }] })])
    const sites = new Sites(own)
    const heldServer = createVerifierServer(own, new RoutedSites(sites, () => new Sites(own)), certificate)
    await new Promise<void>((resolve) => heldServer.listen(0, '127.0.0.1', resolve))
    const heldPort = (heldServer.address() as AddressInfo).port
    const ask = async (headers: Record<string, string>): Promise<number> => await new Promise((resolve) => {
      const req = request({ host: '127.0.0.1', port: heldPort, path: '/app.js', servername: 'held.eth', rejectUnauthorized: false, headers: { host: 'held.eth', ...headers } }, (res) => { res.resume(); res.on('end', () => { resolve(res.statusCode ?? 0) }) })
      req.on('error', () => { resolve(0) })
      req.end()
    })
    try {
      const partition = { 'x-orivon-partition': 'https://held.eth' }
      await sites.get('held.eth', 'https://held.eth', false, false, { crossCheck: false, only: 'ipfs' })
      expect(await ask({ ...partition, 'x-orivon-content-root': ROOT })).toBe(200)
      expect(await ask({ ...partition, 'x-orivon-content-root': other })).toBe(200)
      expect(await ask({ 'x-orivon-partition': 'https://elsewhere.example', 'x-orivon-content-root': other })).toBe(409)
    } finally {
      heldServer.close()
    }
  })

  it('opens a file from behind only for a read of the shell\'s own that says it is being kept for later', async () => {
    const own = { [OWN_READ_HEADER]: OWN_TOKEN }
    openedBehind.length = 0
    await get('/app.js', { headers: own })
    await get('/app.js', { headers: { ...own, [PRIORITY_HEADER]: PRIORITY_BACKGROUND } })
    await get('/app.js', { headers: { ...own, [PRIORITY_HEADER]: 'something else' } })
    await get('/app.js', { headers: { ...own, [PRIORITY_HEADER]: PRIORITY_BACKGROUND, range: 'bytes=1-3' } })
    expect(openedBehind).toEqual([false, true, false, true, true])
  })

  it('opens a page\'s own read in front whatever it claims about itself', async () => {
    openedBehind.length = 0
    await get('/app.js', { headers: { [PRIORITY_HEADER]: PRIORITY_BACKGROUND } })
    await get('/app.js', { headers: { [PRIORITY_HEADER]: PRIORITY_BACKGROUND, [OWN_READ_HEADER]: 'a guess' } })
    expect(openedBehind).toEqual([false, false])
  })

  it('redirects a directory without its slash, as a gateway does', async () => {
    const reply = await get('/docs?x=1')
    expect(reply.status).toBe(301)
    expect(reply.headers.location).toBe('/docs/?x=1')
    expect((await get('/docs/')).body.toString()).toBe('<h1>docs</h1>')
  })

  it('redirects a folder shown as a listing to its slash form, and serves the listing there as verified HTML', async () => {
    const reply = await get('/sub?x=1')
    expect(reply.status).toBe(301)
    expect(reply.headers.location).toBe('/sub/?x=1')
    const page = await get('/sub/')
    expect(page.status).toBe(200)
    expect(page.body.toString()).toContain('Index of /sub/')
    expect(page.headers['content-type']).toBe('text/html; charset=utf-8')
    expect(page.headers['x-content-type-options']).toBe('nosniff')
    expect(page.headers['content-security-policy']).toBe("default-src 'none'; style-src 'unsafe-inline'; treat-as-public-address; frame-ancestors 'self'")
    expect(page.headers.etag).toBe(`"${ROOT}"`)
  })

  it('answers a listing whole and without ranges, whatever range or method asks', async () => {
    const whole = await get('/sub/')
    expect(whole.headers['accept-ranges']).toBeUndefined()
    const ranged = await get('/sub/', { headers: { range: 'bytes=2-9' } })
    expect(ranged.status).toBe(200)
    expect(ranged.headers['content-range']).toBeUndefined()
    expect(ranged.body.equals(whole.body)).toBe(true)
    expect((await get('/sub/', { headers: { range: 'bytes=999999-9999999' } })).status).toBe(200)
    const head = await get('/sub/', { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(head.body.length).toBe(0)
    expect(Number(head.headers['content-length'])).toBe(whole.body.length)
    expect(Number(whole.headers['content-length'])).toBe(whole.body.length)
  })

  it('serves a byte range, and refuses an unsatisfiable one', async () => {
    const reply = await get('/app.js', { headers: { range: 'bytes=1-3' } })
    expect(reply.status).toBe(206)
    expect(reply.body.toString()).toBe('un(')
    expect(reply.headers['content-range']).toBe('bytes 1-3/5')
    expect((await get('/app.js', { headers: { range: 'bytes=10-20' } })).status).toBe(416)
  })

  it('answers HEAD with headers only', async () => {
    const reply = await get('/app.js', { method: 'HEAD' })
    expect(reply.status).toBe(200)
    expect(reply.headers['content-length']).toBe('5')
    expect(reply.body.length).toBe(0)
  })

  it('refuses a host that is not .eth, and a Host that differs from the TLS name', async () => {
    expect((await get('/', { host: 'example.com' })).status).toBe(421)
    expect((await get('/', { host: 'site.eth', servername: 'other.eth' })).status).toBe(421)
  })

  it('serves a name on its default port only, since each other port would be another origin', async () => {
    expect((await get('/', { host: 'site.eth:443', servername: 'site.eth' })).status).toBe(200)
    expect((await get('/', { host: 'site.eth:8443', servername: 'site.eth' })).status).toBe(421)
  })

  it('mounts per top-level page origin, and mounts a request with none afresh every time, keeping nothing', async () => {
    partitions.length = 0
    await get('/app.js', { host: 'part.eth', headers: { 'x-orivon-partition': 'https://news.example' } })
    await get('/app.js', { host: 'part.eth', headers: { 'x-orivon-partition': 'https://news.example' } })
    await get('/app.js', { host: 'part.eth', headers: { 'x-orivon-partition': 'https://tracker.example' } })
    await get('/app.js', { host: 'part.eth', headers: { 'sec-fetch-site': 'cross-site' } })
    await get('/app.js', { host: 'part.eth', headers: { 'sec-fetch-site': 'cross-site' } })
    await get('/app.js', { host: 'part.eth', headers: { 'x-orivon-partition': 'not an origin' } })
    expect(partitions).toEqual(['https://news.example', 'https://tracker.example', '', '', ''])
  })

  it("gives a request no page started, or the name's own worker made, the name's own partition", async () => {
    partitions.length = 0
    await get('/favicon.ico', { host: 'own.eth', headers: { 'sec-fetch-site': 'none' } })
    await get('/sw.js', { host: 'own.eth', headers: { 'sec-fetch-site': 'same-origin' } })
    expect(partitions).toEqual(['https://own.eth'])
  })

  it('refuses a request target that would read as an authority, and keeps serving', async () => {
    expect((await get('//a%20b/')).status).toBe(400)
    expect((await get('//site.eth/app.js')).status).toBe(400)
    expect((await get('/app.js')).status).toBe(200)
  })

  it('stops a large response when its client leaves, releasing the body and aborting its open', async () => {
    await new Promise<void>((resolve) => {
      const req = request({ host: '127.0.0.1', port, path: '/stream.bin', servername: 'site.eth', rejectUnauthorized: false, headers: { host: 'site.eth' } }, (res) => {
        res.once('data', () => { req.destroy(); resolve() })
      })
      req.on('error', () => {})
      req.end()
    })
    const deadline = Date.now() + 3_000
    while (!stream.released && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20))
    expect(stream.released).toBe(true)
    expect(stream.signal?.aborted).toBe(true)
  })

  it('refuses any method but GET and HEAD', async () => {
    expect((await get('/', { method: 'POST' })).status).toBe(405)
  })

  it('never takes a protocol switch, and opens nothing for a request that asks for one', async () => {
    opened.length = 0
    const reply = await get('/app.js', { headers: { upgrade: 'websocket', connection: 'Upgrade', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' } })
    expect(reply.status).toBe(400)
    expect(reply.headers.upgrade).toBeUndefined()
    expect(opened).toEqual([])
  })

  it('lets go of a file it opened only for its size: when a range is asked for, on HEAD, on a refused range and on the redirect to a folder', async () => {
    released.length = 0
    expect((await get('/app.js', { host: 'held.eth', headers: { range: 'bytes=1-3' } })).body.toString()).toBe('un(')
    expect((await get('/app.js', { host: 'held.eth', method: 'HEAD' })).status).toBe(200)
    expect((await get('/app.js', { host: 'held.eth', headers: { range: 'bytes=10-20' } })).status).toBe(416)
    expect((await get('/docs', { host: 'held.eth' })).status).toBe(301)
    expect(released).toEqual(['/app.js whole', '/app.js whole', '/app.js whole', '/docs whole'])
  })

  it('shows the not-found page, which can run and load nothing, for a missing path or name', async () => {
    for (const reply of [await get('/missing.js'), await get('/', { host: 'nobody.eth' })]) {
      expect(reply.status).toBe(404)
      expect(reply.headers['content-security-policy']).toBe("default-src 'none'; style-src 'unsafe-inline'; treat-as-public-address; frame-ancestors 'self'")
      expect(reply.body.toString()).toContain('Nothing here')
    }
  })

  it('names the root it looked in on a missing path, and none on a name that has no content', async () => {
    const missingPath = await get('/missing.js')
    expect(missingPath.status).toBe(404)
    expect(missingPath.headers['x-orivon-content-root']).toBeDefined()
    const missingName = await get('/', { host: 'nobody.eth' })
    expect(missingName.status).toBe(404)
    expect(missingName.headers['x-orivon-content-root']).toBeUndefined()
  })

  it('asks to retry while the light client is syncing', async () => {
    const reply = await get('/', { host: 'syncing.eth' })
    expect(reply.status).toBe(503)
    expect(reply.headers['retry-after']).toBe('10')
  })

  it('offers Try again on a page about a failure that may pass, and on no other', async () => {
    const TRY_AGAIN = '<a class="retry" href="">Try again</a>'
    expect((await get('/', { host: 'syncing.eth' })).body.toString()).toContain(TRY_AGAIN)
    expect((await get('/', { host: 'nobody.eth' })).body.toString()).not.toContain('Try again')
    expect((await get('/bad.js')).body.toString()).not.toContain('Try again')
  })

  const NAV = { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'navigate' }
  const SUBRESOURCE = { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'script' }

  it('answers Try again with a new attempt, though the failed one is remembered for a subresource', async () => {
    const failed = await get('/', { host: 'flaky.eth', headers: { 'sec-fetch-site': 'none' } })
    expect(failed.status).toBe(502)
    expect(failed.body.toString()).toContain('Try again')
    expect((await get('/app.js', { host: 'flaky.eth', headers: SUBRESOURCE })).status).toBe(502)
    expect(flakyResolves.get('flaky.eth')).toBe(1)
    const retried = await get('/', { host: 'flaky.eth', headers: { ...NAV, 'sec-fetch-dest': 'document' } })
    expect(retried.status).toBe(200)
    expect(retried.body.toString()).toBe('<h1>home</h1>')
    expect(flakyResolves.get('flaky.eth')).toBe(2)
  })

  it('answers Try again inside a frame with a new attempt too', async () => {
    const host = 'frame.flaky.eth'
    expect((await get('/', { host, headers: { 'sec-fetch-site': 'none' } })).status).toBe(502)
    expect((await get('/app.js', { host, headers: SUBRESOURCE })).status).toBe(502)
    expect((await get('/', { host, headers: { ...NAV, 'sec-fetch-dest': 'iframe' } })).status).toBe(200)
    expect(flakyResolves.get(host)).toBe(2)
  })

  it('sends none of a small file that fails verification part-way: the error page instead', async () => {
    const reply = await get('/bad.js')
    expect(reply.status).toBe(502)
    expect(reply.body.toString()).not.toContain('xxxx')
    expect(reply.body.toString()).toContain('Cannot verify this site')
  })

  it('says a failed verification in a header of its own, and never for a name that merely does not resolve or a light client still syncing', async () => {
    expect((await get('/bad.js')).headers['x-orivon-failure']).toBe('unverifiable')
    expect((await get('/', { host: 'syncing.eth' })).headers['x-orivon-failure']).toBeUndefined()
    expect((await get('/missing.js')).headers['x-orivon-failure']).toBeUndefined()
  })

  it('keeps its error page for a source that lied, and does not say the content failed: no gateway delivered the real bytes', async () => {
    const reply = await get('/lied.js')
    expect(reply.status).toBe(502)
    expect(reply.body.toString()).toContain('Cannot verify this site')
    expect(reply.headers['x-orivon-failure']).toBeUndefined()
  })

  it('streams even a small file to an install, which names its root and checks every byte itself, so a slow gateway still reads as progress', async () => {
    expect((await get('/cut.js')).status).toBe(502)
    const install = await get('/cut.js', { headers: { 'x-orivon-content-root': ROOT } })
    expect(install.status).toBe(200)
    expect(Number(install.headers['content-length'])).toBe(CUT)
    expect(install.body.length).toBeLessThan(CUT)
  })

  it('cuts a large file that fails verification mid-stream, so it arrives short of its length', async () => {
    const reply = await get('/big.bin')
    expect(reply.status).toBe(200)
    expect(Number(reply.headers['content-length'])).toBe(BIG)
    expect(reply.body.length).toBeLessThan(BIG)
  })
})

describe('the loopback server, for an address scheme', () => {
  it('redirects a written address to the origin of its canonical spelling, keeping path and query', async () => {
    const v0 = CID.parse(ROOT).toV0().toString()
    const reply = await get(`/${v0}/docs/a.html?x=1`, { host: 'ipfs.orivon' })
    expect(reply.status).toBe(301)
    expect(reply.headers.location).toBe(`https://${ROOT}.ipfs.orivon/docs/a.html?x=1`)
    expect(reply.headers['cache-control']).toBe('no-store')
    expect(reply.headers['content-security-policy']).toBe("default-src 'none'; style-src 'unsafe-inline'; treat-as-public-address")
    expect((await get(`/${ROOT}`, { host: 'ipfs.orivon' })).headers.location).toBe(`https://${ROOT}.ipfs.orivon/`)
  })

  it('inlines a DNSLink name into one label on the way', async () => {
    const reply = await get('/en.Wikipedia-on-IPFS.org/wiki/', { host: 'ipns.orivon' })
    expect(reply.headers.location).toBe('https://en-wikipedia--on--ipfs-org.ipns.orivon/wiki/')
  })

  it('shows the invalid-name page, naming the address as written, for one that does not parse', async () => {
    const reply = await get('/not-a-cid/', { host: 'ipfs.orivon' })
    expect(reply.status).toBe(400)
    expect(reply.headers['content-security-policy']).toBe("default-src 'none'; style-src 'unsafe-inline'; treat-as-public-address; frame-ancestors 'self'")
    expect(reply.body.toString()).toContain('ipfs://not-a-cid')
  })

  it('serves a canonical address through the gatherers, and refuses a second spelling of it', async () => {
    const served = await get('/', { host: `${ROOT}.ipfs.orivon` })
    expect(served.status).toBe(200)
    expect(served.body.toString()).toBe('<h1>home</h1>')
    const base36 = CID.parse(ROOT).toString((await import('multiformats/bases/base36')).base36)
    const second = await get('/', { host: `${base36}.ipfs.orivon` })
    expect(second.status).toBe(400)
    expect(second.body.toString()).toContain(`ipfs://${base36}`)
  })

  it('refuses a name too long to be a host before any parser sees it, and says so without echoing it whole', async () => {
    const started = Date.now()
    const reply = await get(`/Q${'z'.repeat(16_000)}/`, { host: 'ipns.orivon' })
    expect(reply.status).toBe(400)
    expect(reply.body.length).toBeLessThan(4_000)
    expect(Date.now() - started).toBeLessThan(1_000)
  })

  it('shows the unsupported page, not a redirect to a host Chromium refuses, for a punycode DNSLink name', async () => {
    const reply = await get('/xn--mnchen-3ya.de/', { host: 'ipns.orivon' })
    expect(reply.status).toBe(501)
    expect(reply.headers.location).toBeUndefined()
  })

  it('refuses a host that is no address and answers a scheme nothing serves with its own page (server-no-integration)', async () => {
    expect((await get('/', { host: 'example.com' })).status).toBe(421)
    expect((await get('/', { host: `${ROOT}.nope.orivon` })).status).toBe(404)
  })

  it('sends a top-level-domain name written under an address scheme straight to its own origin', async () => {
    const reply = await get('/vitalik.eth/p?q=1', { host: 'ipns.orivon' })
    expect([reply.status, reply.headers.location]).toEqual([301, 'https://vitalik.eth/p?q=1'])
  })

  it.each([
    ['an encoded slash', 'evil.example%2F.eth'],
    ['an encoded hash', 'evil.example%23.eth'],
    ['an encoded colon', 'evil.example%3A80.eth'],
    ['an encoded at sign', 'user%40evil.example.eth'],
    ['an encoded backslash', 'evil.example%5C.eth'],
    ['an encoded question mark', 'evil.example%3F.eth'],
    ['an empty label', 'a..eth'],
    ['a leading dot', '%2Eeth.eth']
  ])('never redirects a top-level-domain name that holds %s', async (_what, written) => {
    const reply = await get(`/${written}/p`, { host: 'ipns.orivon' })
    expect(reply.headers.location ?? 'none').toMatch(/^(none|https:\/\/[a-z0-9-]+\.ipns\.orivon\/)/)
  })

  it('sends a name written in capitals to its lowercase origin', async () => {
    const reply = await get('/Vitalik.ETH/p', { host: 'ipfs.orivon' })
    expect([reply.status, reply.headers.location]).toEqual([301, 'https://vitalik.eth/p'])
  })

  it('still sends a longer top-level-domain name to its own origin', async () => {
    const reply = await get('/sub.vitalik.eth/', { host: 'ipfs.orivon' })
    expect([reply.status, reply.headers.location]).toEqual([301, 'https://sub.vitalik.eth/'])
  })
})

describe('the loopback server, for a file whose leaf the caller expects', () => {
  const leafOfFile = async (path: string): Promise<string> => {
    const bytes = FILES[path]!.bytes
    return await leafOf(path, bytes.length, [bytes])
  }

  it('sends the file once its leaf matches, whole and by range', async () => {
    const leaf = await leafOfFile('/app.js')
    const whole = await get('/app.js', { headers: { [EXPECT_LEAF_HEADER]: leaf } })
    expect(whole.status).toBe(200)
    expect(whole.body.toString()).toBe('run()')
    const part = await get('/app.js', { headers: { [EXPECT_LEAF_HEADER]: leaf, range: 'bytes=1-3' } })
    expect(part.status).toBe(206)
    expect(part.body.toString()).toBe('un(')
    expect(part.headers['content-range']).toBe('bytes 1-3/5')
  })

  it('sends none of a file whose leaf differs, and says it was the declared tree that it failed', async () => {
    const wrong = await leafOfFile('/index.html')
    const reply = await get('/app.js', { headers: { [EXPECT_LEAF_HEADER]: wrong } })
    expect(reply.status).toBe(502)
    expect(reply.headers[FAILURE_HEADER]).toBe(DDOC_MISMATCH)
    expect(reply.body.toString()).not.toContain('run()')
    const ranged = await get('/app.js', { headers: { [EXPECT_LEAF_HEADER]: wrong, range: 'bytes=0-1' } })
    expect(ranged.status).toBe(502)
    expect(ranged.body.toString()).not.toContain('ru')
  })

  it('hashes the file under the canonical path of the request, so the same bytes at another path do not match', async () => {
    const bytes = FILES['/app.js']!.bytes
    const elsewhere = await leafOf('/other.js', bytes.length, [bytes])
    expect((await get('/app.js', { headers: { [EXPECT_LEAF_HEADER]: elsewhere } })).status).toBe(502)
  })

  it('checks a file an install fetches too, however large the install would have let it stream', async () => {
    const leaf = await leafOfFile('/app.js')
    expect((await get('/app.js', { headers: { [EXPECT_LEAF_HEADER]: leaf, 'x-orivon-content-root': ROOT } })).status).toBe(200)
    expect((await get('/app.js', { headers: { [EXPECT_LEAF_HEADER]: await leafOfFile('/docs/index.html'), 'x-orivon-content-root': ROOT } })).status).toBe(502)
  })

  it('answers HEAD only after the file was checked', async () => {
    const leaf = await leafOfFile('/app.js')
    expect((await get('/app.js', { method: 'HEAD', headers: { [EXPECT_LEAF_HEADER]: leaf } })).status).toBe(200)
    expect((await get('/app.js', { method: 'HEAD', headers: { [EXPECT_LEAF_HEADER]: await leafOfFile('/docs/index.html') } })).status).toBe(502)
  })

  it('refuses a leaf that is no leaf, rather than serving the file unchecked', async () => {
    const reply = await get('/app.js', { headers: { [EXPECT_LEAF_HEADER]: 'not-a-leaf' } })
    expect(reply.status).toBe(400)
    expect(reply.body.toString()).not.toContain('run()')
  })

  it('gives every byte it held back, so many large files one after another never fill the budget', async () => {
    const leaf = await leafOfFile('/mid.bin')
    for (let each = 0; each < 20; each++) {
      expect((await get('/mid.bin', { headers: { [EXPECT_LEAF_HEADER]: leaf, range: 'bytes=0-9' } })).status).toBe(206)
    }
    const failing = await leafOfFile('/app.js')
    for (let each = 0; each < 20; each++) expect((await get('/mid.bin', { headers: { [EXPECT_LEAF_HEADER]: failing } })).status).toBe(502)
    expect((await get('/mid.bin', { headers: { [EXPECT_LEAF_HEADER]: leaf } })).status).toBe(200)
  })

  it('still gives a file that fails verification part-way the error page, not the declared-tree failure', async () => {
    const reply = await get('/bad.js', { headers: { [EXPECT_LEAF_HEADER]: await leafOfFile('/app.js') } })
    expect(reply.headers[FAILURE_HEADER]).toBe('unverifiable')
  })

  it('does not hold a file against the leaf of a path that does not exist', async () => {
    expect((await get('/missing.js', { headers: { [EXPECT_LEAF_HEADER]: await leafOfFile('/app.js') } })).status).toBe(404)
  })
})

describe('the loopback server, for a site held back from a source nothing can check', () => {
  const notices: Array<Omit<SourceHeldNotice, 'type'>> = []
  const mounted: Array<{ host: string, hold: readonly string[] | undefined }> = []
  const getHeldSite = async (host: string, choice?: { readonly holdUnchecked?: readonly string[] }): Promise<SiteRecord> => {
    mounted.push({ host, hold: choice?.holdUnchecked })
    if (choice?.holdUnchecked?.includes('node') === true) {
      if (host === 'resolved.eth') throw new SourceHeld('ipfs-node', 'Fixture names does not prove its answer', undefined, 'Fixture names', true)
      throw new SourceHeld('ipfs-node', 'dRPC does not prove its answer', undefined, 'dRPC')
    }
    if (choice?.holdUnchecked !== undefined) throw new SourceHeld('https', 'the https row is a source Orivon cannot check', 'pick.example.org')
    return { site, resolver: 'stub', mountedAt: Date.now(), candidates: [], recordTypes: [] }
  }
  const sites: ServedSites = {
    get: async (host, _partition, _route, _retry, _fresh, choice) => await getHeldSite(host, choice),
    latest: async (host, _partition, _route, _retry, choice) => await getHeldSite(host, choice)
  }
  let heldServer: Server
  let heldPort: number

  beforeAll(async () => {
    heldServer = createVerifierServer(registry, sites, certificate, undefined, undefined, undefined, (notice) => { notices.push(notice) })
    await new Promise<void>((resolve) => heldServer.listen(0, '127.0.0.1', resolve))
    heldPort = (heldServer.address() as AddressInfo).port
  })
  afterAll(() => { heldServer.close() })

  async function getHeld (headers: Record<string, string>, name = 'site.eth'): Promise<{ status: number, headers: Record<string, string | string[] | undefined>, text: string }> {
    return await new Promise((resolve) => {
      const req = request({ host: '127.0.0.1', port: heldPort, path: '/', servername: name, rejectUnauthorized: false, headers: { host: name, ...headers } }, (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => { resolve({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(chunks).toString() }) })
      })
      req.end()
    })
  }

  const HOLD = { 'x-orivon-hold-unchecked': 'https,http' }
  const NAVIGATE = { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }
  /** What the shell's own loader fetch (`net.fetch` in main) carries: Chromium marks a request no page started `none`, and calls it no navigation. */
  const LOADER = { 'sec-fetch-site': 'none', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'empty' }

  it('serves the holding page, never cached, with Try again, and tells the shell which site, row and server it held', async () => {
    notices.length = 0
    const reply = await getHeld({ ...HOLD, ...NAVIGATE })
    expect(reply.status).toBe(503)
    expect(reply.headers['cache-control']).toBe('no-store')
    expect(reply.text).toContain('Orivon is asking before this site loads from its server')
    expect(reply.text).toContain('<a class="retry" href="">Try again</a>')
    expect(notices).toEqual([{ host: 'site.eth', row: 'https', server: 'pick.example.org', navigation: true }])
  })

  it('serves its own holding page when an Ethereum node that does not prove its answers pointed at the site, and tells the shell which node', async () => {
    notices.length = 0
    const reply = await getHeld({ 'x-orivon-hold-unchecked': 'node', ...NAVIGATE })
    expect(reply.status).toBe(503)
    expect(reply.headers['x-orivon-failure']).toBe('held')
    expect(reply.text).toContain('An Ethereum node you use said where this name points')
    expect(reply.text).toContain('<a class="retry" href="">Try again</a>')
    expect(notices).toEqual([{ host: 'site.eth', row: 'ipfs-node', node: 'dRPC', navigation: true }])
  })

  it('serves its own holding page when an installed name resolver that does not prove its answers pointed at the site, and tells the shell it is a resolver', async () => {
    notices.length = 0
    const reply = await getHeld({ 'x-orivon-hold-unchecked': 'node', ...NAVIGATE }, 'resolved.eth')
    expect(reply.status).toBe(503)
    expect(reply.headers['x-orivon-failure']).toBe('held')
    expect(reply.text).toContain('A name resolver you installed said where this name points')
    expect(reply.text).not.toContain('Ethereum node')
    expect(reply.text).not.toContain('Helios')
    expect(notices).toEqual([{ host: 'resolved.eth', row: 'ipfs-node', node: 'Fixture names', resolver: true, navigation: true }])
  })

  it('mounts the site under the transports the shell stamped, so a hold over http alone is not a hold over https', async () => {
    mounted.length = 0
    await getHeld({ 'x-orivon-hold-unchecked': 'http', ...NAVIGATE })
    await getHeld({ 'x-orivon-hold-unchecked': 'https', ...NAVIGATE })
    await getHeld({ ...HOLD, ...NAVIGATE })
    expect(mounted.map((each) => each.hold)).toEqual([['http'], ['https'], ['https', 'http']])
  })

  it('marks the holding page so an app\'s loader shows it as it came, and no other error page', async () => {
    const reply = await getHeld({ ...HOLD, ...NAVIGATE })
    expect(reply.headers['x-orivon-failure']).toBe('held')
    expect(reply.headers['content-security-policy']).toContain("default-src 'none'")
  })

  it('reads the page load an app\'s loader marks for itself, since the browser does not call that request a navigation', async () => {
    notices.length = 0
    await getHeld({ ...HOLD, ...LOADER, 'x-orivon-navigation': '1' })
    await getHeld({ ...HOLD, ...LOADER, 'x-orivon-navigation': 'true' })
    await getHeld({ ...HOLD, ...LOADER })
    expect(notices.map((notice) => notice.navigation)).toEqual([true, false, false])
  })

  it('holds the site in its own partition alone: for its loader and its own worker, never for another site\'s frame or worker, or a request nothing marks', async () => {
    mounted.length = 0
    const own: Array<Record<string, string>> = [LOADER, { 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'worker' }, { 'x-orivon-partition': 'https://site.eth' }]
    const foreign: Array<Record<string, string>> = [{ 'x-orivon-partition': 'https://elsewhere.example' }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, {}]
    for (const headers of own) expect((await getHeld({ ...HOLD, ...headers })).status, JSON.stringify(headers)).toBe(503)
    expect(mounted.map((each) => each.hold)).toEqual(own.map(() => ['https', 'http']))
    mounted.length = 0
    for (const headers of foreign) expect((await getHeld({ ...HOLD, ...headers })).status, JSON.stringify(headers)).toBe(200)
    expect(mounted.map((each) => each.hold)).toEqual(foreign.map(() => undefined))
  })

  it('offers no source on the holding page', async () => {
    const reply = await getHeld({ ...HOLD, ...NAVIGATE })
    expect(reply.text).not.toContain('load-through')
  })

  it('says a frame inside a page is not a page load, though the page is held all the same', async () => {
    notices.length = 0
    for (const dest of ['iframe', 'frame']) expect((await getHeld({ ...HOLD, 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': dest })).status, dest).toBe(503)
    expect(notices.map((notice) => notice.navigation)).toEqual([false, false])
  })

  it('says a file asked for is not a page load', async () => {
    notices.length = 0
    await getHeld({ ...HOLD, 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'script' })
    expect(notices.map((notice) => notice.navigation)).toEqual([false])
  })

  it('holds only a request that carries the stamp exactly, and tells the shell nothing otherwise', async () => {
    notices.length = 0
    mounted.length = 0
    for (const forged of ['true', '0', '', '1']) expect((await getHeld({ 'x-orivon-hold-unchecked': forged })).status, forged).toBe(200)
    expect((await getHeld({})).status).toBe(200)
    expect(mounted.every((each) => each.hold === undefined)).toBe(true)
    expect(notices).toEqual([])
  })
})
