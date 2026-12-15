import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { request } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:https'
import type { NameRecord } from '../../../resolution/records.js'
import type { MountedSite, NameResolver } from '../../../resolution/providers.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { NAVIGATION_HEADER } from '../../../../loader/fetch/content-root.js'
import { createRunCertificate } from '../certificate.js'
import { createVerifierServer } from '../server.js'
import type { ServedSites, SiteRecord } from '../sites.js'
import { routeDomains, routeNothing } from '../../../tests/name-router.test-helpers.js'
import { ipfsContent } from '../../../resolution/tests/content-pointers.test-helpers.js'

beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

const ROOT = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const PAGE = Buffer.from('<h1>home</h1>')
const site: MountedSite = {
  gatherer: 'stub',
  root: { identity: `cid:${ROOT}` },
  pointers: [],
  open: async (path) => ({ servedPath: path === '/' ? '/index.html' : path, size: PAGE.length, body: (async function * () { yield PAGE })() }),
  ddoc: () => ({ status: 'met', refusals: [] })
}
const mounted: SiteRecord = { site, resolver: 'stub', mountedAt: Date.now(), candidates: [], recordTypes: [] }

/** The lane each request was mounted under, in the order the requests came. */
const lanes: Array<string | undefined> = []
const sites: ServedSites = {
  get: async (_host, _partition, _route, _retry, _fresh, _choice, lane) => { lanes.push(lane); return mounted },
  latest: async () => mounted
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

async function get (host: string, headers: Record<string, string>): Promise<number> {
  return await new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: '/', method: 'GET', servername: host, rejectUnauthorized: false, headers: { host, ...headers } }, (res) => {
      res.resume()
      res.on('end', () => { resolve(res.statusCode ?? 0) })
    })
    req.on('error', reject)
    req.end()
  })
}

/** The lane the mount of one request was started under. */
async function laneOf (headers: Record<string, string>): Promise<string | undefined> {
  lanes.length = 0
  expect(await get('page.eth', headers)).toBe(200)
  expect(lanes).toHaveLength(1)
  return lanes[0]
}

describe('which requests the verifier mounts in the page lane', () => {
  it('names the lane for a tab\'s own document, typed or followed, and for the request an app\'s loader marks as its page', async () => {
    expect(await laneOf({ 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' })).toBe('page')
    expect(await laneOf({ 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' })).toBe('page')
    expect(await laneOf({ [NAVIGATION_HEADER]: '1' })).toBe('page')
  })

  it.each([
    ['a frame', { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' }],
    ['a subframe of the old kind', { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'frame' }],
    ['an image', { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image' }],
    ['a script', { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'script' }],
    ['a fetch', { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' }],
    ['a request with no fetch metadata', {}],
    ['a request that marks itself as no page', { [NAVIGATION_HEADER]: '0' }]
  ])('names no lane for %s', async (_what, headers) => {
    expect(await laneOf(headers)).toBeUndefined()
  })
})
