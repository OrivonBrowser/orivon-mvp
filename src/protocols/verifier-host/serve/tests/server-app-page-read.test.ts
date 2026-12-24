import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { request } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:https'
import type { NameRecord } from '../../../resolution/records.js'
import type { DataGatherer, GatheredFile, MountedSite, NameResolver } from '../../../resolution/providers.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { CONTENT_ROOT_HEADER, NAVIGATION_HEADER, OWN_READ_HEADER, PARTITION_HEADER } from '../../../../loader/fetch/content-root.js'
import type { FromHost } from '../../protocol.js'
import { createRunCertificate } from '../certificate.js'
import { createVerifierServer } from '../server.js'
import { RoutedSites } from '../routed-sites.js'
import { ListenerRoutes } from '../route-of.js'
import { DIRECT_ROUTE } from '../../../route-pace.js'
import { ShellRelay } from '../shell-relay.js'
import { SITE_TTL_MS } from '../sites.js'
import { routeDomains, routeNothing } from '../../../tests/name-router.test-helpers.js'
import { rowOf, sitesOf } from './ipfs-row.test-helpers.js'
import { ipfsContent } from '../../../resolution/tests/content-pointers.test-helpers.js'

beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

// The files of an app served live, which the shell reads for a page of the app: main's stamp names the page's partition on them, the shell's secret is beside it, and each names the root
// of the version being served. They are read as the files of a website's page are: one mount, and one version of the site from the document to its last file.

const FIRST = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const SECOND = 'bafybeihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku'
const TOKEN = 'a-secret-chosen-at-random'
const HOST = 'app.eth'

const state = { root: FIRST, down: false, now: 0, mounts: [] as Array<string | undefined> }
const siteAt = (root: string): MountedSite => ({
  gatherer: 'stub',
  root: { identity: `cid:${root}` },
  pointers: [],
  open: async (path): Promise<GatheredFile> => { const bytes = Buffer.from(root); return { servedPath: path, size: bytes.length, body: (async function * () { yield bytes })() } },
  ddoc: () => ({ status: 'met', refusals: [] })
})
const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async (): Promise<NameRecord[]> => { if (state.down) throw new Error('down'); return [{ type: 'contenthash', pointer: ipfsContent(state.root), provenance: { via: 'fixture' } }] } }
const gatherer: DataGatherer = { id: 'stub', supports: () => true, mount: async (_name, _records, _signal, partition) => { state.mounts.push(partition); return siteAt(state.root) } }
const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(gatherer)] })])
const relay = new ShellRelay({ post: (_message: FromHost) => {}, ownReadToken: TOKEN })

let server: Server
let port: number
beforeAll(async () => {
  const listeners = new ListenerRoutes()
  const table = sitesOf(registry, () => state.now)
  server = createVerifierServer(registry, new RoutedSites(table, () => table), createRunCertificate(), undefined, { direct: DIRECT_ROUTE, tunnel: () => DIRECT_ROUTE, listeners }, undefined, undefined, relay)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
  listeners.bind(port, 'direct')
})
beforeEach(() => { Object.assign(state, { root: FIRST, down: false, now: state.now + 60 * 60_000, mounts: [] }) })
afterAll(() => {
  relay.dispose()
  server.closeAllConnections()
  server.close()
})

async function get (path: string, root: string, headers: Record<string, string> = {}): Promise<{ status: number, body: string }> {
  return await new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method: 'GET', servername: HOST, rejectUnauthorized: false, headers: { host: HOST, 'sec-fetch-site': 'none', [OWN_READ_HEADER]: TOKEN, [PARTITION_HEADER]: `https://${HOST}`, [CONTENT_ROOT_HEADER]: root, ...headers } }, (res) => {
      let body = ''
      res.on('data', (chunk: Buffer) => { body += String(chunk) })
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, body }) })
    })
    req.on('error', reject)
    req.end()
  })
}
const document = async (root: string): Promise<{ status: number, body: string }> => await get('/index.html', root, { [NAVIGATION_HEADER]: '1' })
const settled = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 20)) }

describe('a page load of an app served live, in the table of mounts', () => {
  it('is served the mount a yes for one load made, where a website\'s next page load asks again', async () => {
    const sites = sitesOf(registry, () => state.now, undefined, undefined, () => true)
    const kept = await sites.get(HOST, `https://${HOST}`)
    expect((await sites.get(HOST, `https://${HOST}`, true, 'app')).site).toBe(kept.site)
    expect(state.mounts).toHaveLength(1)
    await sites.get(HOST, `https://${HOST}`, true, true)
    expect(state.mounts).toHaveLength(2)
  })
})

describe('the files the shell reads for a page of an app served live', () => {
  it('come from the one mount the document made, in the site\'s own space', async () => {
    expect(await document(FIRST)).toEqual({ status: 200, body: FIRST })
    for (const path of ['/a.js', '/b.js', '/c.js']) expect(await get(path, FIRST)).toEqual({ status: 200, body: FIRST })
    expect(state.mounts).toEqual([`https://${HOST}`])
  })

  it('stay on the version their document came from when the name moves under them, and the next page load takes the newer one whole', async () => {
    await document(FIRST)
    state.now += SITE_TTL_MS + 1
    state.root = SECOND
    // The document is answered by the mount kept, and the name proved again behind it finds the newer version.
    expect(await document(FIRST)).toEqual({ status: 200, body: FIRST })
    await settled()
    expect(state.mounts).toHaveLength(2)
    expect(await get('/a.js', FIRST)).toEqual({ status: 200, body: FIRST })
    // The next page load is told that the name leads elsewhere, before any file of the older version is sent.
    expect((await document(FIRST)).status).toBe(409)
    expect(await document(SECOND)).toEqual({ status: 200, body: SECOND })
    expect(await get('/a.js', SECOND)).toEqual({ status: 200, body: SECOND })
  })

  it('do not replay a failure to the page load that follows it', async () => {
    state.down = true
    // The host's own page for a site that did not answer, never the bare 500 of a request that broke it.
    expect(await document(FIRST)).toMatchObject({ status: 502, body: expect.stringContaining(HOST) as string })
    state.down = false
    expect(await get('/a.js', FIRST)).toMatchObject({ status: 502 })
    expect((await document(FIRST)).status).toBe(200)
  })
})
