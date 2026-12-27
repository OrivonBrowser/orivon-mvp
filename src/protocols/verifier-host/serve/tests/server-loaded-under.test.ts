import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { taggedRootOf } from '../answer-headers.js'
import { request } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:https'
import { ResolutionError } from '../../../resolution/records.js'
import type { NameRecord } from '../../../resolution/records.js'
import type { MountedSite, NameResolver } from '../../../resolution/providers.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { CHECKED_BY_HEADER, CONTENT_ROOT_HEADER, FETCH_READ_HEADER, LOADED_UNDER_HEADER, SERVICE_WORKER_HEADER, VERIFIER_PAGE_HEADER, EXPECT_LEAF_HEADER } from '../../../../loader/fetch/content-root.js'
import { leafOf } from '../../../../loader/leaf-hash.js'
import { createRunCertificate } from '../certificate.js'
import { createVerifierServer } from '../server.js'
import type { ServedSites, SiteRecord } from '../sites.js'
import { routeDomains, routeNothing } from '../../../tests/name-router.test-helpers.js'
import { ipfsContent } from '../../../resolution/tests/content-pointers.test-helpers.js'

beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

const ROOT = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const PAGE = Buffer.from('<h1>home</h1>')

const mount = (over: Partial<MountedSite>): MountedSite => ({
  gatherer: 'stub',
  root: { identity: `cid:${ROOT}` },
  pointers: [],
  open: async (path, range) => ({ servedPath: path === '/' ? '/index.html' : path, size: PAGE.length, body: (async function * () { yield range === undefined ? PAGE : PAGE.subarray(range.start, range.end + 1) })() }),
  ddoc: () => ({ status: 'met', refusals: [] }),
  ...over
})
/** A mount whose content holds no file at any path: the verifier answers its not-found page, which says the root has no such path. */
const lacking = (over: Partial<MountedSite>): MountedSite => mount({ ...over, open: async () => { throw new ResolutionError('not-found', 'no such path in this content') } })
const record = (site: MountedSite): SiteRecord => ({ site, resolver: 'stub', mountedAt: Date.now(), candidates: [], recordTypes: [] })

/** By host: a site its node checked, a site a plain HTTP server served, and a site some other server served. */
const READER = 'https://reader.example#ipfs@ipfs'
const MIRROR = 'https://mirror.example#mirror'
const mounted: Record<string, SiteRecord> = {
  'checked.eth': record(mount({ servedFrom: { source: 'ipfs-node', checks: 'verified' } })),
  'reader.eth': record(mount({ servedFrom: { source: READER, checks: 'verified', checkedBy: { id: READER, name: 'Reader' } } })),
  'reader-lacking.eth': record(lacking({ servedFrom: { source: READER, checks: 'verified', checkedBy: { id: READER, name: 'Reader' } } })),
  'checked-lacking.eth': record(lacking({ servedFrom: { source: 'ipfs-node', checks: 'verified' } })),
  'secure-lacking.eth': record(lacking({ servedFrom: { source: 'https', checks: 'unchecked' } })),
  'unproven.eth': record(mount({ servedFrom: { source: 'ipfs-node', checks: 'verified' }, pointers: [{ step: 'contenthash', name: 'unproven.eth', pointer: ipfsContent(ROOT), provenance: { via: 'chain', block: 1, offchain: false, answeredBy: { id: 'n1', provider: 'Some node', proven: false } } }] })),
  'keyed.eth': record(mount({ servedFrom: { source: READER, checks: 'unchecked', keyedBy: { id: READER, name: 'Reader' } } })),
  'mirror.eth': record(mount({ servedFrom: { source: MIRROR, checks: 'verified', checkedBy: { id: MIRROR, name: 'Mirror' } } })),
  'plain.eth': record(mount({ root: undefined, servedFrom: { source: 'http', checks: 'unprotected' }, ddoc: () => ({ status: 'unchecked', refusals: [] }) })),
  'secure.eth': record(mount({ root: undefined, servedFrom: { source: 'https', checks: 'unchecked' }, ddoc: () => ({ status: 'unchecked', refusals: [] }) }))
}
const sites: ServedSites = {
  get: async (host) => mounted[host] as SiteRecord,
  latest: async (host) => mounted[host] as SiteRecord
}

const nameRecord: NameRecord = { type: 'contenthash', pointer: ipfsContent(ROOT), provenance: { via: 'fixture' } }
const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [nameRecord] }
/** A reader that hashes every block of what it reads, and a source that only says which content it sent. */
const stub = { id: 'stub', supports: () => true, mount: async (): Promise<MountedSite> => mount({}) }
const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [
  { row: READER, gatherer: stub, installed: { type: 'ipfs', name: 'Reader', checksIdentity: true } },
  { row: MIRROR, gatherer: stub, installed: { type: 'arw', name: 'Mirror' } }
] })])
let server: Server
let port: number
/** Main's answer to "does this reader's word count": every reader's does, as a reader nobody has rated lends Level 2, until a test says another reader is rated Level 1. */
let rated: (row: string) => boolean = () => true
/** Main's answer asked afresh, for what outlives the answer; while a test sets none, it is the answer `rated` gives. */
let ratedNow: ((row: string) => boolean) | undefined
afterEach(() => { rated = () => true; ratedNow = undefined })

beforeAll(async () => {
  server = createVerifierServer(registry, sites, createRunCertificate(), undefined, undefined, undefined, undefined, undefined, undefined, undefined, async (row) => rated(row), async (row) => (ratedNow ?? rated)(row))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})
afterAll(() => { server.close() })

async function get (host: string, headers: Record<string, string> = {}, path = '/', method = 'GET'): Promise<{ status: number, headers: Record<string, string | string[] | undefined> }> {
  return await new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method, servername: host, rejectUnauthorized: false, headers: { host, ...headers } }, (res) => {
      res.resume()
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, headers: res.headers }) })
    })
    req.on('error', reject)
    req.end()
  })
}

const DOCUMENT = { 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }

const readerTag = `"${taggedRootOf(ROOT, undefined, { servedFrom: { source: READER, checks: 'unchecked', failed: [] } }, { [READER]: true })}"`

describe('how the files of a tab\'s page were served, said on the answers the verifier gives', () => {
  it('names the document\'s load by what checked it: its node, a plain HTTP server, another server', async () => {
    expect((await get('checked.eth', DOCUMENT)).headers[LOADED_UNDER_HEADER]).toBe('checked')
    expect((await get('plain.eth', DOCUMENT)).headers[LOADED_UNDER_HEADER]).toBe('unchecked-http')
    expect((await get('secure.eth', DOCUMENT)).headers[LOADED_UNDER_HEADER]).toBe('unchecked-https')
  })

  it('holds a name\'s page its reader checked for a site that holds grants, once that reader\'s word does not count', async () => {
    const hold = { ...DOCUMENT, 'x-orivon-hold-unchecked': 'https' }
    expect((await get('reader.eth', hold)).status).toBe(200)
    rated = () => false
    expect((await get('reader.eth', hold)).status).toBe(503)
    expect((await get('reader.eth', { ...DOCUMENT, 'x-orivon-hold-unchecked': 'node' })).status).toBe(200)
    expect((await get('reader.eth', DOCUMENT)).status).toBe(200)
    expect((await get('checked.eth', hold)).status).toBe(200)
  })

  it('holds the page of a key its reader read in the same way, asking afresh at each document, and a document of it still says nothing of the host\'s own checked it', async () => {
    const hold = { ...DOCUMENT, 'x-orivon-hold-unchecked': 'https' }
    const shown = await get('keyed.eth', hold)
    expect([shown.status, shown.headers[LOADED_UNDER_HEADER]]).toEqual([200, 'unchecked-https'])
    ratedNow = () => false
    expect((await get('keyed.eth', hold)).status).toBe(503)
    expect((await get('keyed.eth', DOCUMENT)).status).toBe(200)
    expect((await get('keyed.eth', { ...hold, 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'script' }, '/app.js')).status).toBe(200)
  })

  it('says it on the answer that tells the browser its copy is current, which is the page the tab then shows', async () => {
    const reply = await get('checked.eth', { ...DOCUMENT, 'if-none-match': `"${ROOT}"` })
    expect(reply.status).toBe(304)
    expect(reply.headers[LOADED_UNDER_HEADER]).toBe('checked')
  })

  it('says it on the answer to a file, a frame or a page load made ahead of time, since a document that runs files an unprotected mount served is not a checked one', async () => {
    const asked: Array<Record<string, string>> = [
      {},
      { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'script' },
      { ...DOCUMENT, 'sec-fetch-dest': 'iframe' },
      { ...DOCUMENT, 'sec-purpose': 'prefetch' }
    ]
    for (const headers of asked) expect((await get('plain.eth', headers, '/app.js')).headers[LOADED_UNDER_HEADER], JSON.stringify(headers)).toBe('unchecked-http')
    for (const headers of asked) expect((await get('checked.eth', headers)).headers[LOADED_UNDER_HEADER], JSON.stringify(headers)).toBe('checked')
  })

  it('says it on a ranged answer, an unsatisfiable range, a revalidated file and a HEAD', async () => {
    const file = { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'script' }
    const ranged = await get('plain.eth', { ...file, range: 'bytes=0-3' }, '/app.js')
    expect(ranged.status).toBe(206)
    expect(ranged.headers[LOADED_UNDER_HEADER]).toBe('unchecked-http')
    const beyond = await get('plain.eth', { ...file, range: 'bytes=9999-' }, '/app.js')
    expect(beyond.status).toBe(416)
    expect(beyond.headers[LOADED_UNDER_HEADER]).toBe('unchecked-http')
    const current = await get('checked.eth', { ...file, 'if-none-match': `"${ROOT}"` }, '/app.js')
    expect(current.status).toBe(304)
    expect(current.headers[LOADED_UNDER_HEADER]).toBe('checked')
    expect((await get('plain.eth', file, '/app.js', 'HEAD')).headers[LOADED_UNDER_HEADER]).toBe('unchecked-http')
  })

  it('names the reader whose word is the only check of the bytes to a read made for a page, on every answer that says they were checked, and no reader when Orivon hashed them itself', async () => {
    const file = { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'script', [FETCH_READ_HEADER]: '1' }
    const read = { ...DOCUMENT, [FETCH_READ_HEADER]: '1' }
    const whole = await get('reader.eth', read)
    expect(whole.headers[LOADED_UNDER_HEADER]).toBe('checked')
    expect(whole.headers[CHECKED_BY_HEADER]).toBe(encodeURIComponent(READER))
    expect((await get('reader.eth', { ...file, range: 'bytes=0-3' }, '/app.js')).headers[CHECKED_BY_HEADER]).toBe(encodeURIComponent(READER))
    const current = await get('reader.eth', { ...file, 'if-none-match': readerTag }, '/app.js')
    expect(current.status).toBe(304)
    expect(current.headers[CHECKED_BY_HEADER]).toBe(encodeURIComponent(READER))
    expect((await get('reader.eth', file, '/app.js', 'HEAD')).headers[CHECKED_BY_HEADER]).toBe(encodeURIComponent(READER))
    expect((await get('checked.eth', read)).headers[CHECKED_BY_HEADER]).toBeUndefined()
    expect((await get('plain.eth', read)).headers[CHECKED_BY_HEADER]).toBeUndefined()
  })

  it('never names the reader to a page\'s own request, which a same-origin fetch can make: the document, a file, a revalidation and a HEAD say how the bytes were loaded and not which reader the person installed', async () => {
    const file = { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' }
    const whole = await get('reader.eth', DOCUMENT)
    expect(whole.headers[LOADED_UNDER_HEADER]).toBe('checked')
    expect(whole.headers[CHECKED_BY_HEADER]).toBeUndefined()
    expect((await get('reader.eth', file, '/app.js')).headers[CHECKED_BY_HEADER]).toBeUndefined()
    const current = await get('reader.eth', { ...file, 'if-none-match': readerTag }, '/app.js')
    expect(current.status).toBe(304)
    expect(current.headers[CHECKED_BY_HEADER]).toBeUndefined()
    expect((await get('reader.eth', file, '/app.js', 'HEAD')).headers[CHECKED_BY_HEADER]).toBeUndefined()
  })

  it('says a page loaded from a reader the providers rate Level 1 was not checked, and names no reader even to a read made for a page', async () => {
    rated = (row) => row !== READER
    const whole = await get('reader.eth', { ...DOCUMENT, [FETCH_READ_HEADER]: '1' })
    expect(whole.headers[LOADED_UNDER_HEADER]).toBe('unchecked-https')
    expect(whole.headers[CHECKED_BY_HEADER]).toBeUndefined()
    const file = { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'script', [FETCH_READ_HEADER]: '1' }
    const current = await get('reader.eth', { ...file, 'if-none-match': readerTag }, '/app.js')
    expect(current.status).toBe(304)
    expect(current.headers[LOADED_UNDER_HEADER]).toBe('unchecked-https')
    expect(current.headers[CHECKED_BY_HEADER]).toBeUndefined()
  })

  it('says on the not-found page of a read made for a page how the root was checked, so a path a Level-1 reader\'s root lacks, or one an unchecked mount lacks, is not told as checked', async () => {
    const read = { ...DOCUMENT, [FETCH_READ_HEADER]: '1' }
    const counted = await get('reader-lacking.eth', read, '/missing')
    expect(counted).toMatchObject({ status: 404 })
    expect(counted.headers[VERIFIER_PAGE_HEADER]).toBe('not-found')
    expect(counted.headers[CONTENT_ROOT_HEADER]).toBe(ROOT)
    expect(counted.headers[LOADED_UNDER_HEADER]).toBe('checked')
    expect(counted.headers[CHECKED_BY_HEADER]).toBe(encodeURIComponent(READER))
    expect((await get('checked-lacking.eth', read, '/missing')).headers[LOADED_UNDER_HEADER]).toBe('checked')
    rated = (row) => row !== READER
    const level1 = await get('reader-lacking.eth', read, '/missing')
    expect(level1.headers[CONTENT_ROOT_HEADER]).toBe(ROOT)
    expect(level1.headers[LOADED_UNDER_HEADER]).toBe('unchecked-https')
    expect(level1.headers[CHECKED_BY_HEADER]).toBeUndefined()
    const unchecked = await get('secure-lacking.eth', read, '/missing')
    expect(unchecked.headers[CONTENT_ROOT_HEADER]).toBe(ROOT)
    expect(unchecked.headers[LOADED_UNDER_HEADER]).toBe('unchecked-https')
  })

  it('says nothing of how the root was checked on the not-found page of a request a page made itself, which the shell does not record a grant from', async () => {
    const own = { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' }
    const reply = await get('reader-lacking.eth', own, '/missing')
    expect(reply.headers[VERIFIER_PAGE_HEADER]).toBe('not-found')
    expect(reply.headers[LOADED_UNDER_HEADER]).toBeUndefined()
    expect(reply.headers[CHECKED_BY_HEADER]).toBeUndefined()
  })

  it('asks main afresh for the word of what outlives the answer, a document, a frame and a service worker\'s script, and takes the kept answer for the files of a page: a reader rated Level 1 a moment ago is not checked for a tab', async () => {
    // What the host kept for the files of a page says the word counts; the rating moved after it.
    rated = () => true
    ratedNow = (row) => row !== READER
    const read = { [FETCH_READ_HEADER]: '1' }
    for (const dest of ['document', 'iframe']) {
      const whole = await get('reader.eth', { ...DOCUMENT, 'sec-fetch-dest': dest, ...read })
      expect(whole.headers[LOADED_UNDER_HEADER], dest).toBe('unchecked-https')
      expect(whole.headers[CHECKED_BY_HEADER], dest).toBeUndefined()
    }
    const worker = await get('reader.eth', { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'same-origin', 'sec-fetch-dest': 'serviceworker', [SERVICE_WORKER_HEADER]: 'script' }, '/sw.js')
    expect(worker.status).toBe(403)
    const file = await get('reader.eth', { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'script', ...read }, '/app.js')
    expect(file.headers[LOADED_UNDER_HEADER]).toBe('checked')
  })

  it('installs a service worker only for a load that was checked: not one a node that proves nothing pointed at', async () => {
    const worker = { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'same-origin', 'sec-fetch-dest': 'serviceworker', [SERVICE_WORKER_HEADER]: 'script' }
    expect((await get('unproven.eth', worker, '/sw.js')).status).toBe(403)
    expect((await get('checked.eth', worker, '/sw.js')).status).toBe(200)
  })

  it('names in a page\'s tag the installed source that served it, so another source\'s page is never answered from a copy of this one', async () => {
    const [reader, mirror, plain] = await Promise.all(['reader.eth', 'mirror.eth', 'checked.eth'].map(async (host) => (await get(host, DOCUMENT)).headers.etag))
    expect(plain).toBe(`"${ROOT}"`)
    expect(reader).not.toBe(plain)
    expect(reader).toMatch(new RegExp(`^"[0-9a-f]{12}/${ROOT}"$`))
    // The page reads its own tag, which does not say which integration the person has.
    expect(reader).not.toContain(READER)
    expect(mirror).not.toBe(reader)
    expect((await get('mirror.eth', { ...DOCUMENT, 'if-none-match': reader as string })).status).toBe(200)
    expect((await get('reader.eth', { ...DOCUMENT, 'if-none-match': reader as string })).status).toBe(304)
  })

  it('lets the word of a source that hashes nothing install no service worker, unless a declared leaf names the script', async () => {
    const worker = { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'same-origin', 'sec-fetch-dest': 'serviceworker', [SERVICE_WORKER_HEADER]: 'script' }
    expect((await get('mirror.eth', worker, '/sw.js')).status).toBe(403)
    expect((await get('reader.eth', worker, '/sw.js')).status).toBe(200)
    const leaf = await leafOf('/sw.js', PAGE.length, [PAGE])
    expect((await get('mirror.eth', { ...worker, [EXPECT_LEAF_HEADER]: leaf }, '/sw.js')).status).toBe(200)
  })

  it('takes the reader from the load and never from the request', async () => {
    expect((await get('checked.eth', { ...DOCUMENT, [CHECKED_BY_HEADER]: 'someone-else' })).headers[CHECKED_BY_HEADER]).toBeUndefined()
  })

  it('takes the value from the load and never from the request', async () => {
    expect((await get('plain.eth', { ...DOCUMENT, [LOADED_UNDER_HEADER]: 'checked' })).headers[LOADED_UNDER_HEADER]).toBe('unchecked-http')
  })
})
