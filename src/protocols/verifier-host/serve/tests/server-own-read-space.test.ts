import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { request } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:https'
import { ResolutionError } from '../../../resolution/records.js'
import type { NameRecord } from '../../../resolution/records.js'
import type { DataGatherer, GatheredFile, MountedSite, NameResolver } from '../../../resolution/providers.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { CONTENT_ROOT_HEADER, OWN_READ_HEADER, PARTITION_HEADER } from '../../../../loader/fetch/content-root.js'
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

// Which space a mount is asked for when the request that starts it is the shell's own read and no page started it, and when a page did: the read of a score provider's file at an install has no page, and main stamps
// a space only for a page it has a load in flight for, so a mount that named the site's own space for it would be denied there.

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
const resolver: NameResolver = {
  id: 'stub',
  namespaces: ['.eth'],
  resolve: async (name) => {
    if (name.endsWith('.eth')) return [record]
    throw new ResolutionError('not-found', 'no such name')
  }
}

/** The partition each mount of the gatherer was asked for, in order: `undefined` is a load with no space. */
const mounted: Array<string | undefined> = []
const gatherer: DataGatherer = { id: 'stub', supports: () => true, mount: async (_name, _records, _signal, partition) => { mounted.push(partition); return site } }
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

const own = { [OWN_READ_HEADER]: TOKEN, 'sec-fetch-site': 'none' }

describe('the space a read is mounted in', () => {
  it('mounts a read the shell made for itself, with no page named and no mount to join, in no space, and keeps nothing of it', async () => {
    mounted.length = 0
    expect(await get('own-a.eth', own)).toBe(200)
    expect(await get('own-a.eth', own)).toBe(200)
    expect(mounted).toEqual([undefined, undefined])
  })

  it('mounts a read the shell made for itself that names the root it reads in no space too, as a score lookup reads the manifest of content no tab has open', async () => {
    mounted.length = 0
    expect(await get('own-root.eth', { ...own, [CONTENT_ROOT_HEADER]: ROOT })).toBe(200)
    expect(mounted).toEqual([undefined])
  })

  it('keeps a read that names a page and a root in that page\'s space', async () => {
    mounted.length = 0
    expect(await get('named-root.eth', { ...own, [PARTITION_HEADER]: 'https://named-root.eth', [CONTENT_ROOT_HEADER]: ROOT })).toBe(200)
    expect(mounted).toEqual(['https://named-root.eth'])
  })

  it('joins the mount a page of the site has, so the read is served from it and mounts nothing', async () => {
    mounted.length = 0
    expect(await get('joined.eth', { [PARTITION_HEADER]: 'https://joined.eth', 'sec-fetch-site': 'same-origin' })).toBe(200)
    expect(await get('joined.eth', own)).toBe(200)
    expect(mounted).toEqual(['https://joined.eth'])
  })

  it('never marks a page\'s read, whether or not it carries the shell\'s mark', async () => {
    mounted.length = 0
    expect(await get('page-a.eth', { [PARTITION_HEADER]: 'https://page-a.eth', 'sec-fetch-site': 'same-origin' })).toBe(200)
    expect(await get('page-b.eth', { [PARTITION_HEADER]: 'https://page-b.eth', 'sec-fetch-site': 'same-origin', [OWN_READ_HEADER]: TOKEN })).toBe(200)
    expect(mounted).toEqual(['https://page-a.eth', 'https://page-b.eth'])
  })

  it('does not take a read for the shell\'s own unless it carries the secret', async () => {
    mounted.length = 0
    expect(await get('forged.eth', { [OWN_READ_HEADER]: 'a-guess', 'sec-fetch-site': 'none' })).toBe(200)
    expect(await get('plain.eth', { 'sec-fetch-site': 'none' })).toBe(200)
    expect(mounted).toEqual(['https://forged.eth', 'https://plain.eth'])
  })
})
