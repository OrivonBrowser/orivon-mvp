import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { request } from 'node:https'
import type { ClientRequest } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:https'
import { LoadProgress } from '../../../resolution/progress.js'
import { ResolutionError } from '../../../resolution/records.js'
import type { NameRecord } from '../../../resolution/records.js'
import type { DataGatherer, MountedSite, NameResolver } from '../../../resolution/providers.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { createRunCertificate } from '../certificate.js'
import { MAX_BUFFERED_BYTES } from '../buffer-budget.js'
import { createVerifierServer } from '../server.js'
import { PARTITION_HEADER } from '../../../../loader/fetch/content-root.js'
import { RoutedSites } from '../routed-sites.js'
import type { ServedSites, SiteRecord } from '../sites.js'
import { routeDomains, routeNothing } from '../../../tests/name-router.test-helpers.js'
import { NODE_ROW_ID } from '../../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { rowOf, sitesOf } from './ipfs-row.test-helpers.js'
import { ipfsContent } from '../../../resolution/tests/content-pointers.test-helpers.js'

beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

const ROOT = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const FILE = Buffer.alloc(2048, 0x61)

/** What is read, and when: a path held in `gates` is not sent until its gate opens. */
const gates = new Map<string, Promise<void>>()
/** The signal each read was handed: it fires when the client of the request is gone. */
const signals = new Map<string, AbortSignal>()
/** A file too large for the socket to take unread, which only a client that reads can be sent whole. */
const LARGE = Buffer.alloc(MAX_BUFFERED_BYTES, 0x62)
const mount = (): MountedSite => ({
  gatherer: 'stub',
  root: { identity: `cid:${ROOT}` },
  pointers: [],
  servedFrom: { source: NODE_ROW_ID, checks: 'verified' },
  open: async (path, _range, signal) => {
    if (path === '/missing.js') throw new ResolutionError('not-found', 'no such file in this site')
    if (path === '/forged.js') throw new ResolutionError('unverifiable', 'a block of this file does not match its address')
    if (signal !== undefined) signals.set(path, signal)
    if (path === '/large.js') return { servedPath: path, size: LARGE.length, body: (async function * () { yield LARGE })() }
    const gate = gates.get(path)
    return { servedPath: path === '/' ? '/index.html' : path, size: FILE.length, body: (async function * () { if (gate !== undefined) await gate; yield FILE })() }
  },
  ddoc: () => ({ status: 'met', refusals: [] })
})

const nameRecord: NameRecord = { type: 'contenthash', pointer: ipfsContent(ROOT), provenance: { via: 'fixture' } }
const resolver: NameResolver = { id: 'stub', title: 'ENS', namespaces: ['.eth'], resolve: async () => [nameRecord] }
const gatherer: DataGatherer = { id: 'stub', supports: () => true, mount: async () => mount() }
const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(gatherer)] })])

/** A table that tells main of its page loads, so every document is served under a load that counts files. */
const real = new RoutedSites(sitesOf(registry, undefined, undefined, undefined, undefined, undefined, undefined, undefined, () => {}), () => sitesOf(registry))
/** The same server asked to answer from a load the test holds, for the requests whose answer is the point. */
const fixed = new LoadProgress()
const stub: ServedSites = {
  get: async () => ({ site: mount(), resolver: 'stub', mountedAt: Date.now(), candidates: [], recordTypes: [] }) satisfies SiteRecord,
  latest: async () => ({ site: mount(), resolver: 'stub', mountedAt: Date.now(), candidates: [], recordTypes: [] }) satisfies SiteRecord,
  documentLoad: () => fixed
}
let servers: Array<{ server: Server, port: number }> = []
/** How long a response may wait for a client that does not read it, in the server `deadlinePort` reaches. */
const DEADLINE_MS = 200

async function start (sites: ServedSites, deadlineMs?: number): Promise<number> {
  const server = createVerifierServer(registry, sites, createRunCertificate(), deadlineMs)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  servers.push({ server, port })
  return port
}
let realPort = 0
let stubPort = 0
let deadlinePort = 0
beforeAll(async () => {
  realPort = await start(real)
  stubPort = await start(stub)
  deadlinePort = await start(stub, DEADLINE_MS)
})
afterAll(() => { for (const { server } of servers) { server.closeAllConnections(); server.close() } servers = [] })

async function get (port: number, host: string, headers: Record<string, string>, path = '/', method = 'GET'): Promise<number> {
  return await new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method, servername: host, rejectUnauthorized: false, headers: { host, ...headers } }, (res) => {
      res.resume()
      res.on('end', () => { resolve(res.statusCode ?? 0) })
      res.on('error', () => {})
      res.on('close', () => { resolve(res.statusCode ?? 0) })
    })
    req.on('error', reject)
    req.end()
  })
}

/** A request the test can cut short, as a tab's reload cuts what it still asked for: `req` closes it, `read` says whether the response is read (a client that is slow to read never takes it). */
function ask (port: number, host: string, headers: Record<string, string>, path: string, read = true): ClientRequest {
  const req = request({ host: '127.0.0.1', port, path, servername: host, rejectUnauthorized: false, headers: { host, ...headers } }, (res) => {
    if (read) res.resume()
    else res.pause()
    res.on('error', () => {})
  })
  req.on('error', () => {})
  req.end()
  return req
}

/** Resolves once the server has seen the client of the read of `path` go: the read's signal is the one the request's close fires. */
async function clientGone (path: string): Promise<void> {
  const signal = signals.get(path)
  if (signal === undefined) throw new Error(`${path} was never read`)
  if (signal.aborted) return
  await new Promise<void>((resolve) => { signal.addEventListener('abort', () => { resolve() }, { once: true }) })
}

const DOCUMENT = { 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }
const SCRIPT = { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'script' }
const filesOf = (load: LoadProgress): { asked: number, served: number, failed: number, cancelled: number, bytes: number } | undefined => {
  const files = load.snapshot().files
  return files === undefined ? undefined : { asked: files.asked, served: files.served, failed: files.failed, cancelled: files.cancelled ?? 0, bytes: files.bytes }
}
/** Resolves once the server has finished with the request: it settles the file just after the answer is sent. */
async function settled (load: LoadProgress, until: (files: ReturnType<typeof filesOf>) => boolean): Promise<void> {
  await new Promise<void>((resolve) => {
    if (until(filesOf(load))) { resolve(); return }
    const off = load.onChange(() => { if (until(filesOf(load))) { off(); resolve() } })
  })
}

describe('the page\'s own files, counted by the server on the load of its document', () => {
  it('counts a file the page asks for in its own origin as served, with the bytes sent', async () => {
    const before = filesOf(fixed)?.served ?? 0
    expect(await get(stubPort, 'files.eth', SCRIPT, '/app.js')).toBe(200)
    await settled(fixed, (files) => (files?.served ?? 0) > before)
    expect(filesOf(fixed)).toMatchObject({ asked: before + 1, served: before + 1, failed: 0 })
    expect(filesOf(fixed)?.bytes).toBeGreaterThanOrEqual(FILE.length)
  })

  it('counts a file the site does not have as failed, and one answered not modified as served', async () => {
    const failedBefore = filesOf(fixed)?.failed ?? 0
    expect(await get(stubPort, 'files.eth', SCRIPT, '/missing.js')).toBe(404)
    await settled(fixed, (files) => (files?.failed ?? 0) > failedBefore)
    expect(filesOf(fixed)?.failed).toBe(failedBefore + 1)
    const servedBefore = filesOf(fixed)?.served ?? 0
    expect(await get(stubPort, 'files.eth', { ...SCRIPT, 'if-none-match': `"${ROOT}"` }, '/app.js')).toBe(304)
    await settled(fixed, (files) => (files?.served ?? 0) > servedBefore)
    expect(filesOf(fixed)?.served).toBe(servedBefore + 1)
  })

  it('counts a file as cancelled, never failed, when its client closed the request before the body was sent whole', async () => {
    let open!: () => void
    gates.set('/reloaded.js', new Promise<void>((resolve) => { open = resolve }))
    const before = filesOf(fixed)
    const asked = before?.asked ?? 0
    const client = ask(stubPort, 'files.eth', SCRIPT, '/reloaded.js')
    await settled(fixed, (files) => (files?.asked ?? 0) > asked)
    client.destroy()
    await clientGone('/reloaded.js')
    open()
    await settled(fixed, (files) => files !== undefined && files.served + files.failed + files.cancelled === files.asked)
    expect(filesOf(fixed)).toMatchObject({ asked: asked + 1, served: before?.served ?? 0, failed: before?.failed ?? 0, cancelled: (before?.cancelled ?? 0) + 1 })
    expect(fixed.snapshot().files).not.toHaveProperty('waiting')
  })

  it('still counts as failed a path the site does not hold, a block that does not match its address, and a response its client never read', async () => {
    const before = filesOf(fixed)?.failed ?? 0
    expect(await get(stubPort, 'files.eth', SCRIPT, '/missing.js')).toBe(404)
    await settled(fixed, (files) => (files?.failed ?? 0) > before)
    expect(await get(stubPort, 'files.eth', SCRIPT, '/forged.js')).toBe(502)
    await settled(fixed, (files) => (files?.failed ?? 0) > before + 1)
    // The server ends a response its client leaves unread past the deadline: the client is still there, so it is the file that failed.
    const unread = ask(deadlinePort, 'files.eth', SCRIPT, '/large.js', false)
    await settled(fixed, (files) => (files?.failed ?? 0) > before + 2)
    unread.destroy()
    expect(filesOf(fixed)).toMatchObject({ failed: before + 3 })
  })

  it('does not count the shell\'s own read, a prefetch, a document load, or another page\'s request', async () => {
    const before = JSON.stringify(filesOf(fixed))
    const others: Array<[string, Record<string, string>]> = [
      ['the shell\'s own read, with no fetch metadata', {}],
      ['a read the browser makes on its own', { 'sec-fetch-site': 'none', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'empty' }],
      ['a document load', { ...DOCUMENT, 'sec-fetch-site': 'same-origin' }],
      ['a prefetch', { ...SCRIPT, 'sec-purpose': 'prefetch' }],
      ['a page of another origin', { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'script', [PARTITION_HEADER]: 'https://other.example' }],
      ['a page of the same site, in the partition of another', { ...SCRIPT, [PARTITION_HEADER]: 'https://other.example' }]
    ]
    for (const [, headers] of others) await get(stubPort, 'files.eth', headers, '/other.js')
    expect(JSON.stringify(filesOf(fixed))).toBe(before)
  })

  it('counts a file of the page\'s own partition when the shell names it', async () => {
    const before = filesOf(fixed)?.served ?? 0
    await get(stubPort, 'files.eth', { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'script', [PARTITION_HEADER]: 'https://files.eth' }, '/named.js')
    await settled(fixed, (files) => (files?.served ?? 0) > before)
    expect(filesOf(fixed)?.served).toBe(before + 1)
  })

  it('names the file being sent as the one the load waits for, and counts it served once it is sent', async () => {
    let open!: () => void
    gates.set('/slow.js', new Promise<void>((resolve) => { open = resolve }))
    const before = filesOf(fixed)?.asked ?? 0
    const answer = get(stubPort, 'files.eth', SCRIPT, '/slow.js')
    await settled(fixed, (files) => (files?.asked ?? 0) > before)
    expect(fixed.snapshot().files?.waiting).toBe('/slow.js')
    open()
    expect(await answer).toBe(200)
    await settled(fixed, (files) => files !== undefined && files.served + files.failed + files.cancelled === files.asked)
    expect(fixed.snapshot().files).not.toHaveProperty('waiting')
  })

  it('counts a file asked while the document is still being read on the load of that document, and the files after the load ended', async () => {
    let open!: () => void
    gates.set('/', new Promise<void>((resolve) => { open = resolve }))
    const document = get(realPort, 'live.eth', DOCUMENT)
    let load: LoadProgress | undefined
    for (let tries = 0; tries < 200 && load === undefined; tries++) {
      load = real.documentLoad('live.eth', 'https://live.eth')
      if (load === undefined) await new Promise((resolve) => setTimeout(resolve, 5))
    }
    if (load === undefined) throw new Error('the document was never served a load')
    expect(await get(realPort, 'live.eth', SCRIPT, '/preloaded.js')).toBe(200)
    await settled(load, (files) => (files?.served ?? 0) === 1)
    expect(load.snapshot().ended).toBeUndefined()
    open()
    expect(await document).toBe(200)
    await new Promise<void>((resolve) => { if (load?.snapshot().ended !== undefined) resolve(); else load?.onChange(() => { if (load?.snapshot().ended !== undefined) resolve() }) })
    expect(load.snapshot().ended).toBe('loaded')
    expect(await get(realPort, 'live.eth', SCRIPT, '/later.js')).toBe(200)
    await settled(load, (files) => (files?.served ?? 0) === 2)
    expect(filesOf(load)).toMatchObject({ asked: 2, served: 2, failed: 0 })
    gates.delete('/')
  })
})
