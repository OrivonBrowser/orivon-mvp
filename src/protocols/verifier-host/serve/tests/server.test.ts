import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { request } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:https'
import { ResolutionError, SiteFileError } from '../../../resolution/records.js'
import type { NameRecord } from '../../../resolution/records.js'
import type { DataGatherer, GatheredFile, MountedSite, NameResolver } from '../../../resolution/providers.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../ens/descriptor.js'
import { IPFS } from '../../../ipfs/descriptor.js'
import { createIpfsAddressResolvers } from '../../../ipfs/address-resolver.js'
import { CID } from 'multiformats/cid'
import { createRunCertificate } from '../certificate.js'
import { DDOC_MISMATCH, EXPECT_LEAF_HEADER, FAILURE_HEADER, OWN_READ_HEADER, PRIORITY_BACKGROUND, PRIORITY_HEADER, ROUTE_HEADER } from '../../../../loader/fetch/content-root.js'
import { ShellRelay } from '../shell-relay.js'
import { DIRECT_ROUTE } from '../../../route-pace.js'
import { leafOf } from '../../../../loader/leaf-hash.js'
import { MAX_BUFFERED_BYTES } from '../buffer-budget.js'
import { createVerifierServer } from '../server.js'
import type { EthPageLoad } from '../../protocol.js'
import { RoutedSites, Sites } from '../sites.js'
import { BlockSource } from '../../../ipfs/blockstore.js'
import { DEFAULT_LIMITS } from '../../../ipfs/limits.js'
import { openPath } from '../../../ipfs/unixfs.js'
import { GatewayPool } from '../../../gateways/gateways.js'
import { buildDag, fakeGateways } from '../../../ipfs/tests/dag.test-helpers.js'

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
  open: async (p, r, signal, behind) => {
    opened.push(p)
    openedBehind.push(behind === true)
    if (p === '/file-root') return fileRoot(r)
    if (p === '/old') return { ...open('/app.js'), size: 0, status: 302, location: '/new?a=rule&b=rule' }
    if (p === '/named') return { ...open('/app.js'), size: 0, status: 301, location: 'ipfs://somecid/x' }
    if (p === '/gone') return { ...open('/app.js'), status: 410, rewritten: true }
    if (p === '/swap') return { ...open('/docs/index.html'), rewritten: true }
    if (p === '/broken') throw new SiteFileError('_redirects: line 1: missing')
    if (p === '/slow.html') throw new ResolutionError('unavailable', 'no answer in time')
    if (p === '/off.html') throw Object.assign(new ResolutionError('unavailable', 'the node is off'), { lasting: true })
    if (p === '/sub' || p === '/sub/') return await openPath(folderSource, folder.root, p, r, signal ?? new AbortController().signal, () => {})
    return p === '/stream.bin' ? streamed(signal) : open(p, r)
  },
  ddoc: () => ({ status: 'met', refusals: [] })
}
const record: NameRecord = { type: 'contenthash', pointer: { kind: 'ipfs', cid: ROOT }, provenance: { via: 'fixture' } }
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
    if (name === 'site.eth' || name.endsWith('flaky.eth') || name === 'part.eth' || name === 'own.eth') return [record]
    throw new ResolutionError('not-found', 'no such name')
  }
}
const gatherer: DataGatherer = { id: 'stub', supports: () => true, mount: async (_name, _records, _signal, partition) => { partitions.push(partition ?? ''); return site } }

const registry = new ProtocolRegistry([
  defineProtocol(ENS, { resolvers: [resolver], gatherers: [gatherer] }),
  defineProtocol(IPFS, { resolvers: createIpfsAddressResolvers() })
])
const certificate = createRunCertificate()
const OWN_TOKEN = 'a-secret-chosen-for-this-run'
let server: Server
let port: number
const ethPages: EthPageLoad[] = []
let proxyAsks = false
let cutShort = false

beforeAll(async () => {
  server = createVerifierServer(registry, new RoutedSites(new Sites(registry), () => new Sites(registry)), certificate, undefined, { direct: DIRECT_ROUTE, tunnel: () => DIRECT_ROUTE, proxyAsks: () => proxyAsks, cutShort: () => cutShort }, undefined, new ShellRelay({ post: () => {}, ownReadToken: OWN_TOKEN }), (load) => { ethPages.push(load) })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})
afterAll(() => { server.close() })

interface Reply { status: number, headers: Record<string, string | string[] | undefined>, body: Buffer, error?: string }

async function get (path: string, options: { host?: string, servername?: string, method?: string, headers?: Record<string, string> } = {}): Promise<Reply> {
  const host = options.host ?? 'site.eth'
  return await new Promise((resolve) => {
    const req = request({ host: '127.0.0.1', port, path, method: options.method ?? 'GET', servername: options.servername ?? host, rejectUnauthorized: false, headers: { host, ...options.headers } }, (res) => {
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

  it('serves a request pinned to the current root, and refuses one pinned to another', async () => {
    expect((await get('/app.js', { headers: { 'x-orivon-content-root': ROOT } })).status).toBe(200)
    const moved = await get('/app.js', { headers: { 'x-orivon-content-root': 'bafkqaaa' } })
    expect(moved.status).toBe(409)
    expect(moved.body.toString()).toContain(`now points to ${ROOT}`)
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

  it('serves a range made for the version it has, and the whole file for one made for another', async () => {
    const whole = await get('/app.js')
    const etag = String(whole.headers.etag)
    expect((await get('/app.js', { headers: { range: 'bytes=1-3', 'if-range': etag } })).status).toBe(206)
    for (const other of ['"an-earlier-version"', `W/${etag}`, 'Tue, 15 Nov 1994 12:45:26 GMT']) {
      const reply = await get('/app.js', { headers: { range: 'bytes=1-3', 'if-range': other } })
      expect(reply.status).toBe(200)
      expect(reply.headers['content-range']).toBeUndefined()
      expect(reply.body.equals(whole.body)).toBe(true)
    }
    // Nothing to resume into: an earlier version's offset past this one's end is not an error.
    expect((await get('/app.js', { headers: { range: 'bytes=10-20', 'if-range': '"an-earlier-version"' } })).status).toBe(200)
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

  it('ends a WebSocket before it looks at the name, whose mount would be the direct route\'s, and keeps serving', async () => {
    partitions.length = 0
    opened.length = 0
    const socket = { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'AAAAAAAAAAAAAAAAAAAAAA==', origin: 'https://news.example' }
    expect(await get('/', { host: 'part.eth', headers: socket })).toMatchObject({ status: 0, error: 'socket hang up' })
    expect({ partitions, opened }).toEqual({ partitions: [], opened: [] })
    expect((await get('/app.js', { host: 'part.eth' })).status).toBe(200)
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

  it('loads a page again by itself when its content did not arrive, a few times further apart, and never a failure that will not pass', async () => {
    const DOCUMENT = { 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }
    const refresh = async (path: string, headers: Record<string, string> = DOCUMENT): Promise<string | undefined> => /http-equiv="refresh" content="(\d+)"/.exec((await get(path, { headers })).body.toString())?.[1]
    expect([await refresh('/slow.html'), await refresh('/slow.html'), await refresh('/slow.html'), await refresh('/slow.html')]).toEqual(['5', '20', '60', undefined])
    expect(await refresh('/off.html')).toBeUndefined()
    expect(await refresh('/missing.html')).toBeUndefined()
    expect(await refresh('/slow.html?frame', { ...DOCUMENT, 'sec-fetch-dest': 'iframe' })).toBeUndefined()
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

  it('says that the network cuts connections short while it does, and not for a tunnel\'s website or a name that points nowhere', async () => {
    const page = async (host: string, headers: Record<string, string> = {}): Promise<string> => (await get('/', { host, headers })).body.toString()
    cutShort = true
    try {
      expect(await page('syncing.eth')).toContain('cuts connections short')
      expect(await page('syncing.eth', { [ROUTE_HEADER]: 'nym' })).not.toContain('cuts connections short')
      expect(await page('nowhere.eth')).toContain('Nothing here')
    } finally {
      cutShort = false
    }
  })

  it('says that the proxy asks for a sign-in while it does, only for a failure that is its doing, and never for a tunnel\'s website', async () => {
    const page = async (host: string, headers: Record<string, string> = {}): Promise<{ status: number, text: string }> => await get('/', { host, headers }).then(({ status, body }) => ({ status, text: body.toString() }))
    proxyAsks = true
    try {
      const asks = await page('syncing.eth')
      expect(asks.status).toBe(503)
      expect(asks.text).toContain('id="sign-in-to-proxy"')
      expect(asks.text).not.toContain('refresh')
      expect((await page('syncing.eth', { [ROUTE_HEADER]: 'nym' })).text).not.toContain('sign-in-to-proxy')
      expect((await page('nowhere.eth')).text).toContain('Nothing here')
      expect((await page('site.eth')).status).toBe(200)
    } finally {
      proxyAsks = false
    }
    expect((await page('syncing.eth')).text).not.toContain('sign-in-to-proxy')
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

  it('refuses a host under the address suffix that no protocol serves', async () => {
    expect((await get('/', { host: `${ROOT}.nope.orivon` })).status).toBe(421)
    expect((await get('/', { host: 'example.com' })).status).toBe(421)
  })

  it('sends a top-level-domain name written under an address scheme straight to its own origin', async () => {
    const reply = await get('/vitalik.eth/p?q=1', { host: 'ipns.orivon' })
    expect(reply.status).toBe(301)
    expect(reply.headers.location).toBe('https://vitalik.eth/p?q=1')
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
    expect(reply.status).toBe(301)
    expect(reply.headers.location).toBe('https://vitalik.eth/p')
  })

  it('still sends a longer top-level-domain name to its own origin', async () => {
    const reply = await get('/sub.vitalik.eth/', { host: 'ipfs.orivon' })
    expect(reply.status).toBe(301)
    expect(reply.headers.location).toBe('https://sub.vitalik.eth/')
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

describe('what the server says of a .eth page load', () => {
  const navigation = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }
  async function load (host: string, path = '/', headers: Record<string, string> = navigation): Promise<EthPageLoad[]> {
    ethPages.length = 0
    await get(path, { host, headers })
    return [...ethPages]
  }

  it('says it opened, with no name and no address', async () => {
    expect(await load('site.eth')).toEqual([{ type: 'eth-page', result: 'opened', ms: expect.any(Number) }])
  })

  it('says the name failed, with the failure code', async () => {
    expect(await load('gone.eth')).toEqual([{ type: 'eth-page', result: 'name', failure: 'not-found', ms: expect.any(Number) }])
    expect(await load('syncing.eth')).toEqual([{ type: 'eth-page', result: 'name', failure: 'not-synced', ms: expect.any(Number) }])
  })

  it('says the content failed once the name was proven', async () => {
    expect(await load('site.eth', '/no-such-page')).toEqual([{ type: 'eth-page', result: 'content', failure: 'not-found', ms: expect.any(Number) }])
  })

  it('says nothing of a request that is not a page load', async () => {
    expect(await load('site.eth', '/app.js', {})).toEqual([])
    expect(await load('gone.eth', '/', { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' })).toEqual([])
  })
})

describe('what a site\u2019s own rules answer', () => {
  it('redirects, with the person\u2019s query over the rule\u2019s', async () => {
    const reply = await get('/old?a=mine&c=3')
    expect(reply.status).toBe(302)
    expect(reply.headers.location).toBe('/new?b=rule&a=mine&c=3')
  })

  it('sends an ipfs destination through the address this server redirects from', async () => {
    expect((await get('/named')).headers.location).toBe('https://ipfs.orivon/somecid/x')
  })

  it('sends the page a rule names with its status, whole whatever range is asked', async () => {
    const reply = await get('/gone', { headers: { range: 'bytes=0-1' } })
    expect(reply.status).toBe(410)
    expect(reply.body.toString()).toBe('run()')
    expect(reply.headers['content-type']).toContain('javascript')
  })

  it('serves a rewrite at the address asked, with no redirect to a folder form', async () => {
    const reply = await get('/swap')
    expect(reply.status).toBe(200)
    expect(reply.body.toString()).toBe('<h1>docs</h1>')
  })

  it('answers 500 with the reason when the site\u2019s file does not read', async () => {
    const reply = await get('/broken')
    expect(reply.status).toBe(500)
    expect(reply.body.toString()).toContain('line 1: missing')
  })
})
