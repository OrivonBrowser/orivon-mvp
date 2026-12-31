// A name written with a sign that is at the address of a server: an https request for it, which a tab is left with when an earlier answer sent it there, goes back to http.
import { request } from 'node:https'
import type { IncomingHttpHeaders } from 'node:http'
import type { Server } from 'node:https'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { NAME_FORMS } from '../../../name-forms.js'
import { defineProtocol } from '../../../protocol.js'
import { ProtocolRegistry } from '../../../registry.js'
import { AtServerAddress } from '../../../resolution/records.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { routeDomains, routeNothing } from '../../../tests/name-router.test-helpers.js'
import { createRunCertificate } from '../certificate.js'
import { RoutedSites } from '../routed-sites.js'
import { createVerifierServer } from '../server.js'
import { sitesOf } from './ipfs-row.test-helpers.js'

const HOST = 'alice--place.eth'
let server: Server

beforeAll(async () => {
  routeDomains('eth')
  const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [{ id: 'names', title: 'Names', namespaces: ['.eth'], resolve: async (name) => { throw new AtServerAddress(name) } }] })])
  server = createVerifierServer(registry, new RoutedSites(sitesOf(registry), () => sitesOf(registry)), createRunCertificate())
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
})
afterAll(() => { server.close(); routeNothing() })
beforeEach(() => { NAME_FORMS.set([{ namespace: '.eth', sign: '@', places: ['between'], row: 'r', by: 'Names' }]) })
afterEach(() => { NAME_FORMS.set([]) })

const get = async (host: string, path: string, method = 'GET'): Promise<{ status: number, headers: IncomingHttpHeaders, body: string }> => await new Promise((resolve, reject) => {
  const asked = request({ host: '127.0.0.1', port: (server.address() as AddressInfo).port, path, method, servername: host, rejectUnauthorized: false, headers: { host } }, (res) => {
    let body = ''
    res.setEncoding('utf8').on('data', (chunk: string) => { body += chunk }).on('end', () => { resolve({ status: res.statusCode ?? 0, headers: res.headers, body }) })
  })
  asked.on('error', reject).end()
})

it.each(['GET', 'HEAD'])('sends a %s back to http, with its path and query, and keeps nothing of the answer', async (method) => {
  const reply = await get(HOST, '/a/b?c=1', method)
  expect([reply.status, reply.headers.location, reply.headers['cache-control']]).toEqual([307, `http://${HOST}/a/b?c=1`, 'no-store'])
})

it('shows the page that says so for a name that is a host, which opens over https', async () => {
  const reply = await get('plain.eth', '/')
  expect(reply.headers.location).toBeUndefined()
  expect(reply.status).toBeGreaterThanOrEqual(400)
  expect(reply.body).toContain('plain.eth is at the address of a server')
})
