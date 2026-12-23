// Two roads of an ordinary host that are Chromium's own and that a name's connection never takes: a SOCKS4 proxy is handed an address Chromium's resolver
// gave (it has no name to be given), and a `DIRECT` the computer's answer ends with is taken once none of the proxies before it can be reached.

import { createServer } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { closeAll, listening, startSocks4Proxy } from '../../../../broker/route/tests/proxy-upstream-fixtures.test-helpers.js'
import { closeFronts, getThrough, rig, startPlainProxy } from './bridge-rig.test-helpers.js'

afterEach(async () => {
  vi.restoreAllMocks()
  await closeFronts()
  await closeAll()
})

async function startSite (): Promise<{ readonly port: number, readonly lines: string[] }> {
  const lines: string[] = []
  const server = createServer((request, response) => {
    lines.push(`${request.method ?? ''} ${request.url ?? ''}`)
    response.writeHead(200, { 'content-type': 'text/plain', connection: 'close' }).end(`site ${request.url ?? ''}`)
  })
  return { port: await listening(server), lines }
}

describe('a SOCKS4 proxy on the computer\'s road', () => {
  it('is handed the address Chromium\'s resolver gives for the name, as Chromium hands it, and the name is looked up on this computer', async () => {
    const site = await startSite()
    const socks = await startSocks4Proxy({ targets: { '93.184.216.34:80': site.port } })
    const { front, directAsked } = await rig({ answer: `SOCKS 127.0.0.1:${String(socks.port)}`, direct: ['93.184.216.34'] })
    const { status, text } = await getThrough(front, 'http://shop.example/page')
    expect(status).toBe('HTTP/1.1 200 OK')
    expect(text).toContain('site /page')
    expect(directAsked).toEqual(['shop.example'])
    expect(socks.seen.map((seen) => `${seen.address}:${String(seen.port)}`)).toEqual(['93.184.216.34:80'])
  })

  it('is refused when the name resolves to this computer\'s own loopback, an address no proxy is asked to connect to', async () => {
    const socks = await startSocks4Proxy({ targets: { '127.0.0.1:80': 1 } })
    const { front } = await rig({ answer: `SOCKS4 127.0.0.1:${String(socks.port)}`, direct: ['127.0.0.1'] })
    expect((await getThrough(front, 'http://shop.example/')).status).toBe('HTTP/1.1 502 Bad Gateway')
    expect(socks.seen).toEqual([])
  })

  it('is told the name is not found when the resolver has no address for it', async () => {
    const socks = await startSocks4Proxy()
    const { front } = await rig({ answer: `SOCKS4 127.0.0.1:${String(socks.port)}`, direct: [] })
    expect((await getThrough(front, 'http://nowhere.example/')).status).toBe('HTTP/1.1 502 Bad Gateway')
    expect(socks.seen).toEqual([])
  })
})

describe('a DIRECT that ends the computer\'s answer', () => {
  it('is taken when the proxy before it cannot be reached, as Chromium takes it', async () => {
    const site = await startSite()
    const { front, directAsked } = await rig({ answer: 'PROXY 127.0.0.1:1; DIRECT', direct: ['127.0.0.1'] })
    // A single label is the computer's own, so the loopback address its lookup gave is dialled.
    const { status, text } = await getThrough(front, `http://intranet:${String(site.port)}/page`)
    expect(status).toBe('HTTP/1.1 200 OK')
    expect(text).toContain('site /page')
    expect(directAsked).toEqual(['intranet'])
    expect(site.lines).toEqual(['GET /page'])
  })

  it('is not taken once the proxy has answered, whatever it said: a refusal is the proxy\'s', async () => {
    const proxy = await startPlainProxy({ status: 403, body: 'the proxy refuses this site' })
    const { front, directAsked } = await rig({ answer: `PROXY 127.0.0.1:${String(proxy.port)}; DIRECT`, direct: ['127.0.0.1'] })
    const { status, text } = await getThrough(front, 'http://blocked.example/')
    expect(status).toBe('HTTP/1.1 403 Forbidden')
    expect(text).toContain('the proxy refuses this site')
    expect(directAsked).toEqual([])
  })

  it('ends in a refusal when every proxy is down and the answer names none after them', async () => {
    const { front, directAsked } = await rig({ answer: 'PROXY 127.0.0.1:1', direct: ['127.0.0.1'] })
    expect((await getThrough(front, 'http://shop.example/')).status).toBe('HTTP/1.1 502 Bad Gateway')
    expect(directAsked).toEqual([])
  })
})
