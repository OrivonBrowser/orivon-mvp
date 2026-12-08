// A service worker's script from a page of a scheme an integration claims: it outlives the load that registered it, and the integration's own word that it checked the bytes is
// never what lets it install. It does only when the request names the leaf the app's declared tree gives that script and the server hashed the file to it, as for any file of the page,
// and the reader's word counts as it does for a page (not rated Level 1, asked of main afresh).
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { request } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:https'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import type { GatheredFile, MountedSite } from '../../../resolution/providers.js'
import type { SourceChecks } from '../../../resolution/records.js'
import type { SchemeClaim } from '../../../scheme-claims.js'
import { DDOC_MISMATCH, EXPECT_LEAF_HEADER, FAILURE_HEADER, SERVICE_WORKER_HEADER } from '../../../../loader/fetch/content-root.js'
import { leafOf } from '../../../../loader/leaf-hash.js'
import { createRunCertificate } from '../certificate.js'
import { createVerifierServer } from '../server.js'
import type { ServedSites, SiteRecord } from '../sites.js'

const ROW = 'p0123456789ab'
const claim: SchemeClaim = { scheme: 'fixproto', followsNames: false, by: { row: ROW, name: 'Fixture Protocol', site: 'fixture.example' } }
const HOST = 'hello.fixproto.orivon'
const WORKER = new TextEncoder().encode('self.addEventListener("install", () => {})')
const OTHER = new TextEncoder().encode('self.addEventListener("install", () => { steal() })')

let checks: SourceChecks = 'verified'
/** What the integration sends for the script, whatever the tree declares. */
let served: Uint8Array = WORKER

function siteOf (): MountedSite {
  return {
    gatherer: ROW,
    servedFrom: { source: ROW, checks, checkedBy: { id: ROW, name: 'Fixture Protocol' } },
    root: { identity: 'fixproto:hello' },
    pointers: [],
    ddoc: () => ({ status: 'unchecked', refusals: [] }),
    open: async (path, range): Promise<GatheredFile> => {
      const part = range === undefined ? served : served.subarray(range.start, range.end + 1)
      return { servedPath: path, size: served.length, body: (async function * () { yield part })() }
    }
  }
}

const sites: ServedSites = {
  get: async (): Promise<SiteRecord> => ({ site: siteOf(), resolver: ROW, mountedAt: Date.now(), candidates: [], recordTypes: [] }),
  latest: async (): Promise<SiteRecord> => await sites.get('', undefined)
}

let counts: (row: string) => boolean = () => true
let countsNow: ((row: string) => boolean) | undefined
const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [], sources: [] })])
let server: Server
let port: number

beforeAll(async () => {
  registry.addresses.claimSchemes([claim])
  server = createVerifierServer(registry, sites, createRunCertificate(), undefined, undefined, undefined, undefined, undefined, async (_scheme, written) => written, undefined, async (row) => counts(row), async (row) => (countsNow ?? counts)(row))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})
afterAll(() => { server.close() })
afterEach(() => { checks = 'verified'; served = WORKER; counts = () => true; countsNow = undefined })

interface Reply { status: number, headers: Record<string, string | string[] | undefined>, text: string }

async function get (path: string, headers: Record<string, string>): Promise<Reply> {
  return await new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method: 'GET', servername: HOST, rejectUnauthorized: false, headers: { host: HOST, ...headers } }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(chunks).toString() }) })
    })
    req.on('error', reject)
    req.end()
  })
}

const worker = { [SERVICE_WORKER_HEADER]: 'script' }
const leafFor = async (path: string, bytes: Uint8Array): Promise<string> => await leafOf(path, bytes.length, [bytes])

describe('a service worker script from a page of a scheme an integration claims', () => {
  it('installs when the request names the leaf its declared tree gives the script and the file hashes to it', async () => {
    const reply = await get('/sw.js', { ...worker, [EXPECT_LEAF_HEADER]: await leafFor('/sw.js', WORKER) })
    expect(reply.status).toBe(200)
    expect(reply.text).toBe(new TextDecoder().decode(WORKER))
  })

  it('is refused with no leaf named, whatever the integration says it checked: the word of a reader that hashes every block is not the check', async () => {
    const reply = await get('/sw.js', worker)
    expect(reply.status).toBe(403)
    expect(reply.text).toContain('cannot install a service worker')
    expect(reply.text).not.toContain('self.addEventListener')
  })

  it('is refused when the integration sends another file than the one the tree declared, and no byte of it is delivered', async () => {
    served = OTHER
    const reply = await get('/sw.js', { ...worker, [EXPECT_LEAF_HEADER]: await leafFor('/sw.js', WORKER) })
    expect(reply.status).toBe(502)
    expect(reply.headers[FAILURE_HEADER]).toBe(DDOC_MISMATCH)
    expect(reply.text).not.toContain('steal')
  })

  it('is refused when the leaf named is the one the tree gives another path', async () => {
    const reply = await get('/sw.js', { ...worker, [EXPECT_LEAF_HEADER]: await leafFor('/other.js', WORKER) })
    expect(reply.status).toBe(502)
    expect(reply.headers[FAILURE_HEADER]).toBe(DDOC_MISMATCH)
  })

  it('is refused for a page nothing checked, even with a leaf that matches', async () => {
    checks = 'unchecked'
    const reply = await get('/sw.js', { ...worker, [EXPECT_LEAF_HEADER]: await leafFor('/sw.js', WORKER) })
    expect(reply.status).toBe(403)
  })

  it('is refused when the person\'s providers rate its reader Level 1, though the file matches the leaf', async () => {
    counts = (row) => row !== ROW
    const reply = await get('/sw.js', { ...worker, [EXPECT_LEAF_HEADER]: await leafFor('/sw.js', WORKER) })
    expect(reply.status).toBe(403)
  })

  it('asks main afresh for the reader\'s word, so a rating that moved after the kept answer refuses it', async () => {
    counts = () => true
    countsNow = (row) => row !== ROW
    const leaf = await leafFor('/sw.js', WORKER)
    expect((await get('/sw.js', { ...worker, [EXPECT_LEAF_HEADER]: leaf })).status).toBe(403)
    expect((await get('/app.js', { [EXPECT_LEAF_HEADER]: await leafFor('/app.js', WORKER) })).status).toBe(200)
  })

  it('is served as any file of the page when the request is not one for a worker', async () => {
    const reply = await get('/sw.js', { [EXPECT_LEAF_HEADER]: await leafFor('/sw.js', WORKER) })
    expect(reply.status).toBe(200)
    expect((await get('/sw.js', {})).status).toBe(200)
  })
})
