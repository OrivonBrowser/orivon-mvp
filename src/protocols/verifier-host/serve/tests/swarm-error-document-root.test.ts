// The 404 a site's own error document is sent with still says which root has no such path: `fetchManifestAtRoot`
// takes that echo, and nothing else, as proof that the content has no manifest.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { request } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:https'
import { buildSite } from '../../../../../test/apps/swarm-gateway/encode.mjs'
import type { FetchResponse } from '../../../../loader/fetch/budget.js'
import { fetchManifestAtRoot } from '../../../../loader/fetch/manifest-at-root.js'
import { ENS } from '../../../ens/descriptor.js'
import { defineProtocol } from '../../../protocol.js'
import { ProtocolRegistry } from '../../../registry.js'
import { createSwarmGatherer } from '../../../swarm/gatherer.js'
import { referenceCid } from '../../../swarm/reference.js'
import { A, fakeSwarm } from '../../../swarm/tests/swarm.test-helpers.js'
import { createRunCertificate } from '../certificate.js'
import { createVerifierServer } from '../server.js'
import { RoutedSites, Sites } from '../sites.js'

const store = new Map<string, Uint8Array>()
const FILES = { 'index.html': 'home', 'oops.html': 'no such page' }
const roots: Record<string, string> = {
  'plain.eth': referenceCid(buildSite(FILES, store)),
  'styled.eth': referenceCid(buildSite(FILES, store, { errorDocument: 'oops.html' }))
}
const registry = new ProtocolRegistry([defineProtocol(ENS, {
  resolvers: [{ id: 'stub', namespaces: ['.eth'], resolve: async (name) => [{ type: 'contenthash', pointer: { kind: 'swarm', cid: roots[name]! }, provenance: { via: 'fixture' } }] }],
  gatherers: [createSwarmGatherer({ fetch: fakeSwarm(store).fetch, endpoints: [A], feedIndexes: { highest: () => undefined, record: () => {} } })]
})])

let server: Server
let port: number
beforeAll(async () => {
  server = createVerifierServer(registry, new RoutedSites(new Sites(registry), () => new Sites(registry)), createRunCertificate())
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})
afterAll(() => { server.close() })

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
