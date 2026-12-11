import { createHash } from 'node:crypto'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { request } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:https'
import { ResolutionError } from '../../../resolution/records.js'
import type { NameRecord } from '../../../resolution/records.js'
import type { GatheredFile, MountedSite, NameResolver } from '../../../resolution/providers.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { CONTENT_ROOT_HEADER } from '../../../../loader/fetch/content-root.js'
import { createRunCertificate } from '../certificate.js'
import { CrossCheck } from '../cross-check.js'
import { MAX_BUFFERED_BYTES } from '../buffer-budget.js'
import { createVerifierServer } from '../server.js'
import type { ServedSites, SiteRecord } from '../sites.js'
import { routeDomains, routeNothing } from '../../../tests/name-router.test-helpers.js'
import { ipfsContent } from '../../../resolution/tests/content-pointers.test-helpers.js'

beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

const ROOT = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const FILES: Record<string, Buffer> = {
  '/app.js': Buffer.from('run()'),
  '/index.html': Buffer.from('<h1>home</h1>'),
  '/mid.bin': Buffer.alloc(3 * 1024 * 1024, 5),
  '/huge.bin': Buffer.alloc(MAX_BUFFERED_BYTES + 1024, 7)
}
const digestOf = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

function openFile (path: string, range?: { start: number, end: number }): GatheredFile {
  const served = path === '/' ? '/index.html' : path
  const bytes = FILES[served]
  if (bytes === undefined) {
    if (path === '/listing/') return { servedPath: '/listing/', size: 4, listing: true, body: (async function * () { yield Buffer.from('list') })() }
    throw new ResolutionError('not-found', `${path} is not in this site`)
  }
  const part = range === undefined ? bytes : bytes.subarray(range.start, range.end + 1)
  return { servedPath: served, size: bytes.length, body: (async function * () { for (let at = 0; at < part.length; at += 65536) yield part.subarray(at, at + 65536) })() }
}

/** The paths the first source was asked to open. */
const opens: string[] = []
const site: MountedSite = {
  gatherer: 'stub',
  root: { identity: `cid:${ROOT}` },
  pointers: [],
  open: async (path, range) => { opens.push(path); return openFile(path, range) },
  ddoc: () => ({ status: 'met', refusals: [] })
}

/** What the second source was asked for, and what it holds. */
const secondary = { asked: [] as string[], files: { ...FILES, '/app.js': Buffer.from('evil()') } as Record<string, Buffer>, hang: false }
const secondSite: MountedSite = {
  ...site,
  gatherer: 'second',
  open: async (path) => {
    secondary.asked.push(path)
    if (secondary.hang) return await new Promise<GatheredFile>(() => {})
    const bytes = secondary.files[path === '/' ? '/index.html' : path]
    if (bytes === undefined) throw new ResolutionError('not-found', `${path} is not in the second source`)
    return { servedPath: path, size: bytes.length, body: (async function * () { yield bytes })() }
  }
}

let check: CrossCheck | undefined
const record: SiteRecord = { site, resolver: 'stub', mountedAt: Date.now(), candidates: [], recordTypes: [] }
const sites: ServedSites = {
  get: async () => check === undefined ? record : { ...record, crossCheck: check },
  latest: async () => check === undefined ? record : { ...record, crossCheck: check }
}

const nameRecord: NameRecord = { type: 'contenthash', pointer: ipfsContent(ROOT), provenance: { via: 'fixture' } }
const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [nameRecord] }
const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [] })])
let server: Server
let port: number

beforeAll(async () => {
  server = createVerifierServer(registry, sites, createRunCertificate())
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})
afterAll(() => { server.close() })

interface Reply { status: number, body: Buffer }

async function get (path: string, options: { method?: string, headers?: Record<string, string> } = {}): Promise<Reply> {
  return await new Promise((resolve) => {
    const req = request({ host: '127.0.0.1', port, path, method: options.method ?? 'GET', servername: 'site.eth', rejectUnauthorized: false, headers: { host: 'site.eth', ...options.headers } }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks) }) })
    })
    req.on('error', () => { resolve({ status: 0, body: Buffer.alloc(0) }) })
    req.end()
  })
}

/** Lets the comparisons started after a response run to their end. */
const settled = async (): Promise<void> => { for (let i = 0; i < 30; i++) await new Promise((resolve) => setImmediate(resolve)) }

function fresh (): CrossCheck {
  secondary.asked.length = 0
  secondary.hang = false
  check = new CrossCheck({ row: 'swarm-node', mount: async () => secondSite }, () => 5_000)
  return check
}

describe('the loopback server, for a site the person has the cross-check on for', () => {
  it('sends the page its bytes, then compares what it sent with the second source by SHA-256', async () => {
    const crossCheck = fresh()
    const same = await get('/index.html')
    const differs = await get('/app.js')
    expect(same.body.toString()).toBe('<h1>home</h1>')
    expect(differs.body.toString()).toBe('run()')
    await settled()
    expect(crossCheck.report()).toEqual({ with: 'swarm-node', compared: 2, differed: [{ path: '/app.js' }] })
  })

  it('names the path as the page asked for it, a folder by its slash', async () => {
    const crossCheck = fresh()
    await get('/')
    await settled()
    expect(secondary.asked).toEqual(['/'])
    expect(crossCheck.report().compared).toBe(1)
  })

  it('compares a file read whole of any size up to the one it buffers', async () => {
    const crossCheck = fresh()
    expect((await get('/mid.bin')).body.length).toBe(FILES['/mid.bin']?.length)
    await settled()
    expect(crossCheck.report().compared).toBe(1)
    expect(crossCheck.report().differed).toEqual([])
  })

  it('compares nothing a range, a HEAD, a listing, a file too large to buffer, an install or a missing file asked for', async () => {
    const crossCheck = fresh()
    expect((await get('/app.js', { headers: { range: 'bytes=0-2' } })).status).toBe(206)
    expect((await get('/app.js', { method: 'HEAD' })).status).toBe(200)
    expect((await get('/listing/')).status).toBe(200)
    expect((await get('/huge.bin')).body.length).toBe(FILES['/huge.bin']?.length)
    expect((await get('/app.js', { headers: { [CONTENT_ROOT_HEADER]: ROOT } })).status).toBe(200)
    expect((await get('/missing.js')).status).toBe(404)
    await settled()
    expect(secondary.asked).toEqual([])
    expect(crossCheck.report().compared).toBe(0)
  })

  it('answers the page whether or not the second source ever answers', async () => {
    const crossCheck = fresh()
    secondary.hang = true
    const reply = await get('/app.js')
    expect(reply.status).toBe(200)
    expect(reply.body.toString()).toBe('run()')
    await settled()
    expect(secondary.asked).toEqual(['/app.js'])
    expect(crossCheck.report().compared).toBe(0)
    // The next page file is not held up by the comparison still waiting.
    expect((await get('/index.html')).status).toBe(200)
  })

  it('sends a file whole once to a browser that already has it, so that it is compared, and answers 304 after', async () => {
    const crossCheck = fresh()
    const had = { 'if-none-match': `"${ROOT}"` }
    const first = await get('/app.js', { headers: had })
    expect(first.status).toBe(200)
    expect(first.body.toString()).toBe('run()')
    await settled()
    expect(crossCheck.report()).toEqual({ with: 'swarm-node', compared: 1, differed: [{ path: '/app.js' }] })
    expect((await get('/app.js', { headers: had })).status).toBe(304)
    expect(secondary.asked).toEqual(['/app.js'])
  })

  it('answers 304 to a file that cannot be compared, and stops opening it once it is passed over', async () => {
    const crossCheck = fresh()
    const had = { 'if-none-match': `"${ROOT}"` }
    for (const path of ['/huge.bin', '/listing/']) {
      opens.length = 0
      expect((await get(path, { headers: had })).status).toBe(304)
      expect(opens).toEqual([path])
      opens.length = 0
      expect((await get(path, { headers: had })).status).toBe(304)
      expect(opens).toEqual([])
    }
    await settled()
    expect(secondary.asked).toEqual([])
    expect(crossCheck.report().compared).toBe(0)
  })

  it('answers 304 to a HEAD, a range or an install without sending the file for a comparison', async () => {
    const crossCheck = fresh()
    const had = { 'if-none-match': `"${ROOT}"` }
    opens.length = 0
    expect((await get('/app.js', { method: 'HEAD', headers: had })).status).toBe(304)
    expect((await get('/app.js', { headers: { ...had, range: 'bytes=0-1' } })).status).toBe(304)
    expect((await get('/app.js', { headers: { ...had, [CONTENT_ROOT_HEADER]: ROOT } })).status).toBe(304)
    expect(opens).toEqual([])
    expect(crossCheck.report().compared).toBe(0)
  })

  it('serves a site with no cross-check as it always did', async () => {
    check = undefined
    secondary.asked.length = 0
    expect((await get('/app.js')).body.toString()).toBe('run()')
    opens.length = 0
    expect((await get('/app.js', { headers: { 'if-none-match': `"${ROOT}"` } })).status).toBe(304)
    expect(opens).toEqual([])
    await settled()
    expect(secondary.asked).toEqual([])
  })
})
