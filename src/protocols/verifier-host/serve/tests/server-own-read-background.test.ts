import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { request } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:https'
import { ResolutionError } from '../../../resolution/records.js'
import type { NameRecord } from '../../../resolution/records.js'
import type { DataGatherer, GatheredFile, MountedSite, NameResolver, ResolveOptions } from '../../../resolution/providers.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { BACKGROUND_READ_HEADER, NAVIGATION_HEADER, OWN_READ_HEADER, PARTITION_HEADER } from '../../../../loader/fetch/content-root.js'
import type { FromHost } from '../../protocol.js'
import { createRunCertificate } from '../certificate.js'
import { createVerifierServer } from '../server.js'
import { RoutedSites } from '../routed-sites.js'
import { ListenerRoutes } from '../route-of.js'
import { DIRECT_ROUTE } from '../../../route-pace.js'
import { ShellRelay } from '../shell-relay.js'
import { routeDomains, routeNothing } from '../../../tests/name-router.test-helpers.js'
import { rowOf, sitesOf } from './ipfs-row.test-helpers.js'
import { ipfsContent } from '../../../resolution/tests/content-pointers.test-helpers.js'

beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

// The lane the name of a read is resolved in when the request says it is for no tab: only a request that is the shell's own, by the run's secret, and names no page's partition is believed. A page can put the mark on its
// own request as it can put a guess at the secret there, and is answered as any page is: in no lane the shell's reads take.

const ROOT = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const TOKEN = 'a-secret-chosen-at-random'
const bytes = Buffer.from('provider')

const site: MountedSite = {
  gatherer: 'stub',
  root: { identity: `cid:${ROOT}` },
  pointers: [],
  open: async (path): Promise<GatheredFile> => ({ servedPath: path, size: bytes.length, body: (async function * () { yield bytes })() }),
  ddoc: () => ({ status: 'met', refusals: [] })
}
const record: NameRecord = { type: 'contenthash', pointer: ipfsContent(ROOT), provenance: { via: 'fixture' } }

/** The options each resolution of the name resolver was asked with, in order. */
const asked: Array<ResolveOptions | undefined> = []
const resolver: NameResolver = {
  id: 'stub',
  namespaces: ['.eth'],
  resolve: async (name, _signal, _report, options) => {
    if (!name.endsWith('.eth')) throw new ResolutionError('not-found', 'no such name')
    asked.push(options)
    return [record]
  }
}
const gatherer: DataGatherer = { id: 'stub', supports: () => true, mount: async () => site }
const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(gatherer)] })])
const relay = new ShellRelay({ post: (_message: FromHost) => {}, ownReadToken: TOKEN })

let server: Server
let port: number
beforeAll(async () => {
  const listeners = new ListenerRoutes()
  server = createVerifierServer(registry, new RoutedSites(sitesOf(registry), () => sitesOf(registry)), createRunCertificate(), undefined, { direct: DIRECT_ROUTE, tunnel: () => DIRECT_ROUTE, listeners }, undefined, undefined, relay)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
  listeners.bind(port, 'direct')
})
afterAll(() => {
  relay.dispose()
  server.closeAllConnections()
  server.close()
})

async function get (host: string, headers: Record<string, string>): Promise<number> {
  return await new Promise((resolve) => {
    const req = request({ host: '127.0.0.1', port, path: '/provider.json', method: 'GET', servername: host, rejectUnauthorized: false, headers: { host, ...headers } }, (res) => {
      res.on('data', () => {})
      res.on('end', () => { resolve(res.statusCode ?? 0) })
      res.on('error', () => { resolve(res.statusCode ?? 0) })
    })
    req.on('error', () => { resolve(0) })
    req.end()
  })
}

/** The lane the one resolution that `headers` caused was asked in, or `undefined` when it was asked in none. */
async function laneOf (host: string, headers: Record<string, string>): Promise<ResolveOptions['lane']> {
  asked.length = 0
  expect(await get(host, headers)).toBe(200)
  expect(asked).toHaveLength(1)
  return asked[0]?.lane
}

const own = { [OWN_READ_HEADER]: TOKEN, 'sec-fetch-site': 'none' }
const marked = { ...own, [BACKGROUND_READ_HEADER]: '1' }

describe('the lane of a read that says it was made for no tab', () => {
  it('resolves the name of the shell\'s own read that carries the mark in the background lane, and the same read without it in none', async () => {
    expect(await laneOf('mark-a.eth', marked)).toBe('background')
    expect(await laneOf('mark-b.eth', own)).toBeUndefined()
  })

  it('believes the mark only as the exact value `1`', async () => {
    expect(await laneOf('mark-c.eth', { ...own, [BACKGROUND_READ_HEADER]: 'true' })).toBeUndefined()
    expect(await laneOf('mark-d.eth', { ...own, [BACKGROUND_READ_HEADER]: '' })).toBeUndefined()
  })

  it('resolves the name of a page\'s request that carries the mark in none, with no secret, with a guess at it and with a near miss', async () => {
    const page = { 'sec-fetch-site': 'same-origin', [BACKGROUND_READ_HEADER]: '1' }
    expect(await laneOf('page-a.eth', page)).toBeUndefined()
    expect(await laneOf('page-b.eth', { ...page, [OWN_READ_HEADER]: 'a guess' })).toBeUndefined()
    expect(await laneOf('page-c.eth', { ...page, [OWN_READ_HEADER]: `${TOKEN}x` })).toBeUndefined()
    expect(await laneOf('page-d.eth', { ...page, [PARTITION_HEADER]: 'https://page-d.eth' })).toBeUndefined()
    expect(await laneOf('page-e.eth', { [BACKGROUND_READ_HEADER]: '1' })).toBeUndefined()
  })

  it('resolves the name of a read that is the shell\'s own and names the partition of a page in none: it is a read for that page', async () => {
    expect(await laneOf('named-a.eth', { ...marked, [PARTITION_HEADER]: 'https://named-a.eth' })).toBeUndefined()
  })

  it('keeps the page lane for a request the shell asks for a page with, whatever else it says', async () => {
    expect(await laneOf('navigation-a.eth', { ...marked, [NAVIGATION_HEADER]: '1' })).toBe('page')
  })
})
