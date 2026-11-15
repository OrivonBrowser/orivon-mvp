import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { request } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:https'
import { LoadProgress } from '../../../resolution/progress.js'
import { ResolutionError } from '../../../resolution/records.js'
import type { NameRecord } from '../../../resolution/records.js'
import type { DataGatherer, MountedSite, NameResolver } from '../../../resolution/providers.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../ens/descriptor.js'
import { createRunCertificate } from '../certificate.js'
import { createVerifierServer } from '../server.js'
import { PARTITION_HEADER } from '../../../../loader/fetch/content-root.js'
import { RoutedSites } from '../routed-sites.js'
import { Sites } from '../sites.js'
import type { ServedSites, SiteRecord } from '../sites.js'
import { routeDomains, routeNothing } from '../../../tests/name-router.test-helpers.js'

beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

const ROOT = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const FILE = Buffer.alloc(2048, 0x61)

/** What is read, and when: a path held in `gates` is not sent until its gate opens. */
const gates = new Map<string, Promise<void>>()
const mount = (): MountedSite => ({
  gatherer: 'stub',
  root: { kind: 'ipfs', cid: ROOT },
  pointers: [],
  servedFrom: { source: 'ipfs-node', checks: 'verified' },
  open: async (path) => {
    if (path === '/missing.js') throw new ResolutionError('not-found', 'no such file in this site')
    const gate = gates.get(path)
    return { servedPath: path === '/' ? '/index.html' : path, size: FILE.length, body: (async function * () { if (gate !== undefined) await gate; yield FILE })() }
  },
  ddoc: () => ({ status: 'met', refusals: [] })
})

const nameRecord: NameRecord = { type: 'contenthash', pointer: { kind: 'ipfs', cid: ROOT }, provenance: { via: 'fixture' } }
const resolver: NameResolver = { id: 'stub', title: 'ENS', namespaces: ['.eth'], resolve: async () => [nameRecord] }
const gatherer: DataGatherer = { id: 'stub', supports: () => true, mount: async () => mount() }
const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [{ row: 'ipfs-node', gatherer }] })])

/** A table that tells main of its page loads, so every document is served under a load that counts files. */
const real = new RoutedSites(new Sites(registry, undefined, undefined, undefined, undefined, undefined, undefined, undefined, () => {}), () => new Sites(registry))
/** The same server asked to answer from a load the test holds, for the requests whose answer is the point. */
const fixed = new LoadProgress()
const stub: ServedSites = {
  get: async () => ({ site: mount(), resolver: 'stub', mountedAt: Date.now(), candidates: [], recordTypes: [] }) satisfies SiteRecord,
  latest: async () => ({ site: mount(), resolver: 'stub', mountedAt: Date.now(), candidates: [], recordTypes: [] }) satisfies SiteRecord,
  documentLoad: () => fixed
}
let servers: Array<{ server: Server, port: number }> = []

async function start (sites: ServedSites): Promise<number> {
  const server = createVerifierServer(registry, sites, createRunCertificate())
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  servers.push({ server, port })
  return port
}
let realPort = 0
let stubPort = 0
beforeAll(async () => {
  realPort = await start(real)
  stubPort = await start(stub)
})
afterAll(() => { for (const { server } of servers) server.close(); servers = [] })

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

const DOCUMENT = { 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }
const SCRIPT = { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'script' }
const filesOf = (load: LoadProgress): { asked: number, served: number, failed: number, bytes: number } | undefined => {
  const files = load.snapshot().files
  return files === undefined ? undefined : { asked: files.asked, served: files.served, failed: files.failed, bytes: files.bytes }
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
    await settled(fixed, (files) => files !== undefined && files.served + files.failed === files.asked)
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
