import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { request } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:https'
import { ResolutionError } from '../../../resolution/records.js'
import type { NameRecord } from '../../../resolution/records.js'
import type { DataGatherer, GatheredFile, MountedSite, NameResolver } from '../../../resolution/providers.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { createRunCertificate } from '../certificate.js'
import { OWN_READ_HEADER, PRIORITY_BACKGROUND, PRIORITY_HEADER } from '../../../../loader/fetch/content-root.js'
import { ShellRelay } from '../shell-relay.js'
import { createVerifierServer } from '../server.js'
import { RoutedSites } from '../routed-sites.js'
import { routeDomains, routeNothing } from '../../../tests/name-router.test-helpers.js'
import { rowOf, sitesOf } from './ipfs-row.test-helpers.js'
import { ipfsContent } from '../../../resolution/tests/content-pointers.test-helpers.js'

// Which reads of a file the server opens from behind: only a read of the shell's own that says it is being kept for later.

const ROOT = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const OWN_TOKEN = 'a-secret-chosen-for-this-run'
const BYTES = Buffer.from('run()')

/** Whether each open was asked for from behind, in the order the server opened them. */
const openedBehind: boolean[] = []
const site: MountedSite = {
  gatherer: 'stub',
  root: { identity: `cid:${ROOT}` },
  pointers: [],
  open: async (_path, range, _signal, _report, _query, behind): Promise<GatheredFile> => {
    openedBehind.push(behind === true)
    const bytes = range === undefined ? BYTES : BYTES.subarray(range.start, range.end + 1)
    return { servedPath: '/app.js', size: BYTES.length, body: (async function * () { yield bytes })() }
  },
  ddoc: () => ({ status: 'met', refusals: [] })
}
const record: NameRecord = { type: 'contenthash', pointer: ipfsContent(ROOT), provenance: { via: 'fixture' } }
const resolver: NameResolver = {
  id: 'stub',
  namespaces: ['.eth'],
  resolve: async (name) => {
    if (name === 'site.eth') return [record]
    throw new ResolutionError('not-found', 'no such name')
  }
}
const gatherer: DataGatherer = { id: 'stub', supports: () => true, mount: async () => site }
const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(gatherer)] })])
let server: Server
let port: number

beforeAll(async () => {
  routeDomains('eth')
  server = createVerifierServer(registry, new RoutedSites(sitesOf(registry), () => sitesOf(registry)), createRunCertificate(), undefined, undefined, undefined, undefined, new ShellRelay({ post: () => {}, ownReadToken: OWN_TOKEN }))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})
afterAll(() => { server.close(); routeNothing() })

async function get (headers: Record<string, string>): Promise<void> {
  await new Promise<void>((resolve) => {
    const req = request({ host: '127.0.0.1', port, path: '/app.js', servername: 'site.eth', rejectUnauthorized: false, headers: { host: 'site.eth', ...headers } }, (res) => {
      res.resume()
      res.on('end', resolve)
      res.on('error', resolve)
    })
    req.on('error', resolve)
    req.end()
  })
}

describe('the .eth loopback server, reads from behind', () => {
  it('opens a file from behind only for a read of the shell\'s own that says it is being kept for later', async () => {
    const own = { [OWN_READ_HEADER]: OWN_TOKEN }
    openedBehind.length = 0
    await get(own)
    await get({ ...own, [PRIORITY_HEADER]: PRIORITY_BACKGROUND })
    await get({ ...own, [PRIORITY_HEADER]: 'something else' })
    await get({ ...own, [PRIORITY_HEADER]: PRIORITY_BACKGROUND, range: 'bytes=1-3' })
    expect(openedBehind).toEqual([false, true, false, true, true])
  })

  it('opens a page\'s own read in front whatever it claims about itself', async () => {
    openedBehind.length = 0
    await get({ [PRIORITY_HEADER]: PRIORITY_BACKGROUND })
    await get({ [PRIORITY_HEADER]: PRIORITY_BACKGROUND, [OWN_READ_HEADER]: 'a guess' })
    expect(openedBehind).toEqual([false, false])
  })
})
