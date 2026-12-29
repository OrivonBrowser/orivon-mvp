// A refusal answers no sooner than a file would: a front's question about a name is answered from any page's walk, so one sent at once would tell a page which names the person opened.

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { request } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:https'
import { ResolutionError } from '../../../resolution/records.js'
import type { NameRecord } from '../../../resolution/records.js'
import type { DataGatherer, GatheredFile, MountedSite, NameResolver } from '../../../resolution/providers.js'
import type { LoadRow } from '../../../resolution/load-order.js'
import { CONSENT_PATH } from '../../gateway-consent.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { OWN_READ_HEADER, PARTITION_HEADER } from '../../../../loader/fetch/content-root.js'
import { GATEWAYS_ROW_ID, NODE_ROW_ID } from '../../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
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

// What a read that no page started does with a row of "Load sites from" the person set to Ask. The browser's own checks (a score provider's files at first start, an install's reads) are made with no page to ask the
// person on, so a row on Ask is never read for them: the walk stops at it as it does for a page the person has not said yes to, and what the person has On answers as it always did. A page the person opens still asks.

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


const ORDER: readonly LoadRow[] = [{ id: 'owner', mode: 'on' }, { id: NODE_ROW_ID, mode: 'off' }, { id: GATEWAYS_ROW_ID, mode: 'on' }]

/** A server over one gatherer that stands for the public gateways' row, in `order`, which says yes for a row when `yes` does. `mounted` lists the partition each mount of the gatherer was asked for. */
async function serve (order: readonly LoadRow[] = ORDER): Promise<{ readonly ask: (method: string, path: string, host: string, headers: Record<string, string>) => Promise<number>, readonly mounted: Array<string | undefined>, readonly stop: () => void }> {
  const mounted: Array<string | undefined> = []
  const gatherer: DataGatherer = { id: 'stub', supports: () => true, mount: async (_name, _records, _signal, partition) => { mounted.push(partition); return site } }
  const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(gatherer, GATEWAYS_ROW_ID)] })])
  const relay = new ShellRelay({ post: (_message: FromHost) => {}, ownReadToken: TOKEN })
  const listeners = new ListenerRoutes()
  const tables = (): ReturnType<typeof sitesOf> => sitesOf(registry, undefined, undefined, undefined, undefined, () => false, order)
  const server: Server = createVerifierServer(registry, new RoutedSites(tables(), tables), createRunCertificate(), undefined, { direct: DIRECT_ROUTE, tunnel: () => DIRECT_ROUTE, listeners }, undefined, undefined, relay)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  listeners.bind(port, 'direct')
  return {
    mounted,
    ask: async (method, path, host, headers) => await new Promise((resolve) => {
      const req = request({ host: '127.0.0.1', port, path, method, servername: host, rejectUnauthorized: false, headers: { host, ...headers } }, (res) => {
        res.on('data', () => {})
        res.on('end', () => { resolve(res.statusCode ?? 0) })
        res.on('error', () => { resolve(res.statusCode ?? 0) })
      })
      req.on('error', () => { resolve(0) })
      req.end()
    }),
    stop: () => {
      relay.dispose()
      server.closeAllConnections()
      server.close()
    }
  }
}

const OTHER = 'https://other.eth'
const crossSite = { [PARTITION_HEADER]: OTHER, 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors' }

describe('a request this server refuses before reading a file', () => {
  it.each([
    ['a method it does not serve', 'POST', '/provider.json', 405],
    ['a path it does not serve', 'GET', '//provider.json', 400],
    ['a choice of source that no person made', 'GET', `${CONSENT_PATH}?source=x&token=y`, 403]
  ])('%s is answered once the page asking has the name mounted in its own space', async (_name, method, path, status) => {
    const run = await serve()
    try {
      expect(await run.ask(method, path, 'shared.eth', crossSite)).toBe(status)
      expect(run.mounted).toEqual([OTHER])
    } finally {
      run.stop()
    }
  })

  it('is answered the same way when the name resolves to nothing', async () => {
    const run = await serve()
    try {
      expect(await run.ask('POST', '/', 'nothing.invalid.eth', crossSite)).toBe(405)
    } finally {
      run.stop()
    }
  })
})
