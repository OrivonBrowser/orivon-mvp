import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { neverAsked, postDnsMessage, whereToAsk } from '../dns-doh.js'

const QUAD9 = { kind: 'doh', url: 'https://dns.quad9.net/dns-query' }
const CLOUDFLARE = { kind: 'doh', url: 'https://cloudflare-dns.com/dns-query' }
const SYSTEM = { kind: 'system' }

describe('whereToAsk', () => {
  it('asks what this computer\'s lookups ask now, for an app with no route', () => {
    expect(whereToAsk(false, 'quad9Fallback', 'quad9')).toEqual(QUAD9)
    expect(whereToAsk(false, 'cloudflare', 'cloudflare')).toEqual(CLOUDFLARE)
    for (const answering of ['system', 'system-quad9-silent', 'system-translated-network', 'automatic', 'unknown']) {
      expect(whereToAsk(false, 'quad9Fallback', answering)).toEqual(SYSTEM)
    }
  })

  it('asks the setting\'s provider through a route, and the system\'s servers never', () => {
    expect(whereToAsk(true, 'quad9Fallback', 'system-quad9-silent')).toEqual(QUAD9)
    expect(whereToAsk(true, 'quad9', 'system')).toEqual(QUAD9)
    expect(whereToAsk(true, 'cloudflare', 'cloudflare')).toEqual(CLOUDFLARE)
    expect(whereToAsk(true, 'off', 'system')).toEqual(SYSTEM)
    expect(whereToAsk(true, 'automatic', 'automatic')).toEqual(SYSTEM)
  })
})

describe('neverAsked', () => {
  const reads = { served: (name: string) => name.endsWith('.eth') || name === 'app.example.org', found: (name: string) => name.endsWith('.found.example.net') }

  it('keeps back a name something else answers, and one under a domain the internet\'s DNS does not hold', () => {
    for (const name of ['vitalik.eth', 'app.example.org', 'a.found.example.net', 'site.tunnelled', '_ldap._tcp.dc.mycompany']) expect(neverAsked(name, reads), name).toBe(true)
  })

  it('asks every other name, a service name and a reverse name included', () => {
    for (const name of ['example.com', '_mongodb._tcp.db.example.com', '34.216.184.93.in-addr.arpa', 'xn--bcher-kva.example.org']) expect(neverAsked(name, reads), name).toBe(false)
  })
})

describe('postDnsMessage', () => {
  let origin = ''
  const seen: Array<{ method: string, type: string, body: number[] }> = []
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => { chunks.push(chunk) })
    request.on('end', () => {
      seen.push({ method: request.method ?? '', type: request.headers['content-type'] ?? '', body: [...Buffer.concat(chunks)] })
      if (request.url === '/redirect') { response.writeHead(302, { location: '/ok' }).end(); return }
      if (request.url === '/status') { response.writeHead(500, { 'content-type': 'application/dns-message' }).end(); return }
      response.writeHead(200, { 'content-type': request.url === '/html' ? 'text/html' : 'application/dns-message' })
      response.end(request.url === '/huge' ? Buffer.alloc(70_000) : Buffer.from([9, 8, 7]))
    })
  })
  beforeAll(async () => {
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
    origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`
  })
  afterAll(async () => { await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }) })

  const post = async (path: string): Promise<Uint8Array> => await postDnsMessage(fetch, `${origin}${path}`, new Uint8Array([1, 2]), new AbortController().signal)

  it('POSTs the message and answers the reply\'s bytes', async () => {
    await expect(post('/ok')).resolves.toEqual(new Uint8Array([9, 8, 7]))
    expect(seen.at(-1)).toEqual({ method: 'POST', type: 'application/dns-message', body: [1, 2] })
  })

  it.each(['/html', '/huge', '/status'])('refuses the answer at %s', async (path) => {
    await expect(post(path)).rejects.toMatchObject({ code: 'EBADRESP' })
  })

  it('follows no redirect', async () => {
    await expect(post('/redirect')).rejects.toThrow()
  })
})
