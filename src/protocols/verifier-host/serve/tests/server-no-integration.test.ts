import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { request } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:https'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../ens/descriptor.js'
import { IPFS } from '../../../ipfs/descriptor.js'
import { createIpfsAddressResolvers } from '../../../ipfs/address-resolver.js'
import type { SchemeClaim } from '../../../scheme-claims.js'
import { createRunCertificate } from '../certificate.js'
import { createVerifierServer } from '../server.js'
import type { ServedSites } from '../sites.js'

const claim = (scheme: string, name: string): SchemeClaim => ({ scheme, followsNames: false, by: { row: `p${scheme}`, name } })
const never = async (): Promise<never> => { throw new Error('a host under a scheme nothing serves is never mounted') }
const sites: ServedSites = { get: never, latest: never }
const registry = new ProtocolRegistry([
  defineProtocol(ENS, { resolvers: [], sources: [] }),
  defineProtocol(IPFS, { resolvers: createIpfsAddressResolvers({ resolveTxt: async () => { throw new Error('this test resolves no DNS name') } }) })
])
let server: Server
let port: number

beforeAll(async () => {
  registry.addresses.claimSchemes([claim('mynet', 'Net <b>Reader</b>')])
  server = createVerifierServer(registry, sites, createRunCertificate())
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})
afterAll(() => { server.close() })

interface Reply { status: number, headers: Record<string, string | string[] | undefined>, text: string }

async function get (host: string, path = '/', method = 'GET'): Promise<Reply> {
  return await new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method, servername: host, rejectUnauthorized: false, headers: { host } }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(chunks).toString() }) })
    })
    req.on('error', reject)
    req.end()
  })
}

describe('a host under the address suffix that no descriptor serves', () => {
  it('answers a scheme nobody claims with the no-integration page that names the address, runs no script and is kept by nothing', async () => {
    const reply = await get('hello.nope.orivon')
    expect(reply.status).toBe(404)
    expect(reply.text).toContain('No integration serves this address')
    expect(reply.text).toContain('nope://hello')
    expect(reply.text).toContain('No integration serves nope:// addresses.')
    expect(reply.text).not.toContain('<script')
    expect(reply.headers['content-security-policy']).toBe("default-src 'none'; style-src 'unsafe-inline'; treat-as-public-address; frame-ancestors 'self'")
    expect(reply.headers['cache-control']).toBe('no-store')
    expect(reply.headers['content-type']).toBe('text/html; charset=utf-8')
  })

  it('names the address as written at the scheme endpoint, cut where an address ends', async () => {
    expect((await get('nope.orivon', '/Some.Name/page')).text).toContain('nope://Some.Name')
    const long = (await get('nope.orivon', `/${'a'.repeat(400)}/`)).text
    expect(long).toContain(`nope://${'a'.repeat(253)}`)
    expect(long).not.toContain('a'.repeat(254))
  })

  it('answers a claimed scheme the same page, with the integration named as plain text, until something answers its loads', async () => {
    for (const host of ['hello.mynet.orivon', 'mynet.orivon']) {
      const reply = await get(host, host === 'mynet.orivon' ? '/hello' : '/')
      expect(reply.status, host).toBe(404)
      expect(reply.text).toContain('Net &#60;b&#62;Reader&#60;/b&#62; claims mynet:// addresses, and nothing has answered this one.')
      expect(reply.text).not.toContain('<b>')
    }
  })

  it('serves nothing else under it: a post is refused as it is anywhere, and a host with a doubled dot is no address', async () => {
    expect((await get('hello.nope.orivon', '/', 'POST')).status).toBe(405)
    expect((await get('hello..nope.orivon')).status).toBe(421)
    expect((await get('a.b.nope.orivon')).status).toBe(421)
  })

  it('leaves a host that is no address refused, and a descriptor scheme to its own resolvers', async () => {
    expect((await get('example.com')).status).toBe(421)
    const ipfs = await get('ipfs.orivon', '/not-a-cid/')
    expect(ipfs.text).not.toContain('No integration')
  })
})
