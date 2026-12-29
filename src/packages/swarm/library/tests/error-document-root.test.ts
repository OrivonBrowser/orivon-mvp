// The 404 a site's own error document is sent with still says which root has no such path: `fetchManifestAtRoot`
// takes that echo, and nothing else, as proof that the content has no manifest.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { request } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:https'
import { buildSite } from '../../../../../test/apps/swarm-gateway/encode.mjs'
import type { FetchResponse } from '../../../../loader/fetch/budget.js'
import { fetchManifestAtRoot } from '../../../../loader/fetch/manifest-at-root.js'
import { defineProtocol } from '../../../../protocols/protocol.js'
import { ProtocolRegistry } from '../../../../protocols/registry.js'
import { swarmContent } from '../../../../protocols/resolution/tests/content-pointers.test-helpers.js'
import { ENS } from '../../../../protocols/tests/ens-descriptor.js'
import type { DataGatherer } from '../../../../protocols/resolution/providers.js'
import { routeDomains, routeNothing } from '../../../../protocols/tests/name-router.test-helpers.js'
import { createRunCertificate } from '../../../../protocols/verifier-host/serve/certificate.js'
import { RoutedSites } from '../../../../protocols/verifier-host/serve/routed-sites.js'
import { createVerifierServer } from '../../../../protocols/verifier-host/serve/server.js'
import { WITH_SWARM, sitesOf, swarmRowOf } from '../../../../protocols/verifier-host/serve/tests/ipfs-row.test-helpers.js'
import { createSwarmGatherer } from '../gatherer.js'
import { referenceCid } from '../reference.js'
import { A, fakeSwarm } from './swarm.test-helpers.js'

const store = new Map<string, Uint8Array>()
const FILES = { 'index.html': 'home', 'oops.html': 'no such page' }
const roots: Record<string, string> = {
  'plain.eth': referenceCid(buildSite(FILES, store)),
  'styled.eth': referenceCid(buildSite(FILES, store, { errorDocument: 'oops.html' }))
}
const reader = createSwarmGatherer({ fetch: fakeSwarm(store).fetch, endpoints: [A], feedIndexes: { highest: () => undefined, record: () => {} } })
/** The reader as the package tells the host of its mounts: the content it read is an identity, `cid:<cid>`. */
const reported: DataGatherer = {
  ...reader,
  mount: async (...call) => {
    const site = await reader.mount(...call)
    return { ...site, root: { identity: `cid:${site.root.cid}` } }
  }
}
const registry = new ProtocolRegistry([defineProtocol(ENS, {
  resolvers: [{ id: 'stub', namespaces: ['.eth'], resolve: async (name) => [{ type: 'contenthash', pointer: swarmContent(roots[name]!), provenance: { via: 'fixture' } }] }],
  sources: [swarmRowOf(reported)]
})])

const sites = (): ReturnType<typeof sitesOf> => sitesOf(registry, undefined, undefined, undefined, undefined, undefined, WITH_SWARM)

let server: Server
let port: number
beforeAll(async () => {
  routeDomains('eth')
  server = createVerifierServer(registry, new RoutedSites(sites(), sites), createRunCertificate())
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})
afterAll(() => { server.close(); routeNothing() })

/** The loader's fetch, with the name reached where the browser's own resolver rule sends it. */
async function fromServer (url: string, _addresses: readonly string[], _signal: AbortSignal, headers: Record<string, string> = {}): Promise<FetchResponse> {
  const { hostname, pathname } = new URL(url)
  return await new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port, path: pathname, servername: hostname, rejectUnauthorized: false, headers: { ...headers, host: hostname } }, (res) => {
      const parts: Buffer[] = []
      res.on('data', (part: Buffer) => parts.push(part))
      res.on('end', () => {
        const answer = new Response(Buffer.concat(parts), { status: res.statusCode ?? 0, headers: Object.fromEntries(Object.entries(res.headers).map(([name, value]) => [name, String(value)])) })
        Object.defineProperty(answer, 'url', { value: url })
        resolve(answer as unknown as FetchResponse)
      })
    }).on('error', reject).end()
  })
}

describe('a Swarm website with no manifest', () => {
  it.each(['plain.eth', 'styled.eth'])('is proven to be a website at %s', async (name) => {
    const read = await fetchManifestAtRoot(fromServer as Parameters<typeof fetchManifestAtRoot>[0], async () => ['93.184.216.34'], `https://${name}`, roots[name])
    expect(read).toEqual({ kind: 'website' })
  })
})
