// The server holds what it buffers against the budget it is given, so the host can hold the bytes of a row's answers against the same one.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { request } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:https'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../ens/descriptor.js'
import { IPFS } from '../../../../packages/ipfs/reader/descriptor.js'
import { createIpfsAddressResolvers } from '../../../../packages/ipfs/reader/address-resolver.js'
import type { MountedSite } from '../../../resolution/providers.js'
import { createRunCertificate } from '../certificate.js'
import { BufferBudget } from '../buffer-budget.js'
import { createVerifierServer } from '../server.js'
import type { ServedSites, SiteRecord } from '../sites.js'

const BODY = new TextEncoder().encode('0123456789')
const site: MountedSite = {
  gatherer: 'p0123456789ab',
  servedFrom: { source: 'p0123456789ab', checks: 'unchecked' },
  root: { identity: 'fixproto:hello' },
  pointers: [],
  ddoc: () => ({ status: 'unchecked', refusals: [] }),
  open: async (path) => ({ servedPath: path, size: BODY.length, status: 200, body: (async function * () { yield BODY })() })
}
const sites: ServedSites = {
  get: async (): Promise<SiteRecord> => ({ site, resolver: 'p0123456789ab', mountedAt: Date.now(), candidates: [], recordTypes: [] }),
  latest: async (): Promise<SiteRecord> => await sites.get('', undefined)
}
const registry = new ProtocolRegistry([
  defineProtocol(ENS, { resolvers: [], sources: [] }),
  defineProtocol(IPFS, { resolvers: createIpfsAddressResolvers({ resolveTxt: async () => { throw new Error('this test resolves no DNS name') } }) })
])
const budget = new BufferBudget()
let server: Server

beforeAll(async () => {
  registry.addresses.claimSchemes([{ scheme: 'fixproto', followsNames: false, by: { row: 'p0123456789ab', name: 'Fixture Protocol' } }])
  server = createVerifierServer(registry, sites, createRunCertificate(), undefined, undefined, undefined, undefined, undefined, async (_scheme, written) => written, budget)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
})
afterAll(() => { server.close() })

describe('the loopback server given a budget', () => {
  it('reserves what it buffers for a page in that budget, and gives it back', async () => {
    const reserve = vi.spyOn(budget, 'reserve')
    const release = vi.spyOn(budget, 'release')
    const text = await new Promise<string>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: (server.address() as AddressInfo).port, path: '/', servername: 'hello.fixproto.orivon', rejectUnauthorized: false, headers: { host: 'hello.fixproto.orivon' } }, (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => { resolve(Buffer.concat(chunks).toString()) })
      })
      req.on('error', reject)
      req.end()
    })
    expect(text).toBe('0123456789')
    expect(reserve).toHaveBeenCalledWith(undefined, BODY.length)
    expect(release).toHaveBeenCalledWith(undefined, BODY.length)
  })
})
