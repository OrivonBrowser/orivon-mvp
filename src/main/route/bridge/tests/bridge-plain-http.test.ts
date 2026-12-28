// A plain http request through the bridge goes where Chromium would send it: to an HTTP proxy as `GET http://host/path` (never a `CONNECT host:80`,
// which a proxy that filters, caches or logs plain http refuses), to a SOCKS proxy through a tunnel, and straight to an address as an ordinary request.
// A proxy that answers a plain request with 407 is a sign-in, as one that answers a `CONNECT` with it is.

import { createServer } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { startSocks5Fixture } from '../../../../broker/route/tests/socks5-fixture.test-helpers.js'
import { closeAll, closeLater, listening } from '../../../../broker/route/tests/proxy-upstream-fixtures.test-helpers.js'
import { BRIDGE_SIGN_IN } from '../bridge-opener.js'
import { closeFronts, getThrough, rig, startPlainProxy } from './bridge-rig.test-helpers.js'

afterEach(async () => {
  vi.restoreAllMocks()
  await closeFronts()
  await closeAll()
})

/** A site that answers every request with its own request line, as it was sent. */
async function startSite (): Promise<{ readonly port: number, readonly lines: string[] }> {
  const lines: string[] = []
  const server = createServer((request, response) => {
    lines.push(`${request.method ?? ''} ${request.url ?? ''}`)
    response.writeHead(200, { 'content-type': 'text/plain', connection: 'close' }).end(`site ${request.url ?? ''}`)
  })
  return { port: await listening(server), lines }
}

describe('a plain http request whose road is an HTTP proxy', () => {
  it('is written to the proxy in absolute form, with the bridge\'s own credentials left out, and never as a CONNECT', async () => {
    const proxy = await startPlainProxy()
    const { front, systemAsked, counts } = await rig({ answer: `PROXY 127.0.0.1:${String(proxy.port)}` })
    const { status, text } = await getThrough(front, 'http://shop.example/page?q=1')
    expect(status).toBe('HTTP/1.1 200 OK')
    expect(text).toContain('from the proxy')
    expect(proxy.requests.map((request) => request.line)).toEqual(['GET http://shop.example/page?q=1 HTTP/1.1'])
    expect(proxy.requests[0]?.headers.host).toBe('shop.example')
    expect(proxy.requests[0]?.headers['proxy-authorization']).toBeUndefined()
    expect(proxy.connects).toEqual([])
    expect(systemAsked).toEqual(['http://shop.example/page?q=1'])
    expect(counts.reading().ordinary).toEqual({ carried: 1, direct: 0 })
  })

  it('keeps a port other than 80 in the request line and the Host header, still with no CONNECT', async () => {
    const proxy = await startPlainProxy()
    const { front } = await rig({ answer: `PROXY 127.0.0.1:${String(proxy.port)}` })
    expect((await getThrough(front, 'http://shop.example:8080/')).status).toBe('HTTP/1.1 200 OK')
    expect(proxy.requests.map((request) => request.line)).toEqual(['GET http://shop.example:8080/ HTTP/1.1'])
    expect(proxy.requests[0]?.headers.host).toBe('shop.example:8080')
    expect(proxy.connects).toEqual([])
  })

  it('passes the proxy\'s own answer to the page as it is: a refusal of the proxy is the proxy\'s page', async () => {
    const proxy = await startPlainProxy({ status: 403, body: 'the proxy refuses this site' })
    const { front, signedIn } = await rig({ answer: `PROXY 127.0.0.1:${String(proxy.port)}` })
    const { status, text } = await getThrough(front, 'http://blocked.example/')
    expect(status).toBe('HTTP/1.1 403 Forbidden')
    expect(text).toContain('the proxy refuses this site')
    expect(signedIn).toEqual([])
  })

  it('takes a 407 as the sign-in Orivon cannot pass on: counted, told once, and the page is the bridge\'s own words and never the proxy\'s challenge', async () => {
    const proxy = await startPlainProxy({ status: 407, body: 'the proxy wants a sign-in' })
    const { front, signedIn, counts } = await rig({ answer: `PROXY 127.0.0.1:${String(proxy.port)}` })
    const { status, text } = await getThrough(front, 'http://shop.example/')
    expect(status).toBe('HTTP/1.1 502 Bad Gateway')
    expect(text).toContain(BRIDGE_SIGN_IN.replace(/'/g, '&#39;'))
    expect(text).not.toContain('the proxy wants a sign-in')
    expect(text.toLowerCase()).not.toContain('proxy-authenticate')
    expect(signedIn).toHaveLength(1)
    expect(counts.reading().signIns).toBe(1)
    expect(counts.reading().refused['sign-in']).toBe(1)
  })

  it('tells the mirror whether the 407 names a scheme only a connection can answer, from the Proxy-Authenticate lines the proxy sent', async () => {
    const told: boolean[] = []
    for (const [challenges, connectionBased] of [[['Basic realm="corp"', 'NTLM'], true], [['Negotiate'], true], [['Basic realm="corp"'], false]] as const) {
      const proxy = await startPlainProxy({ status: 407, body: 'the proxy wants a sign-in', challenges })
      const { front, signedIn } = await rig({ answer: `PROXY 127.0.0.1:${String(proxy.port)}` })
      expect((await getThrough(front, 'http://shop.example/')).status).toBe('HTTP/1.1 502 Bad Gateway')
      told.push(...signedIn)
      expect(signedIn).toEqual([connectionBased])
    }
    expect(told).toEqual([true, true, false])
  })

  it('passes a 407 on as the site\'s own when the proxy asks no sign-in of its own CONNECT: nothing is told and the bridge stays', async () => {
    const proxy = await startPlainProxy({ status: 407, body: 'the site answers 407', challenges: ['NTLM'], connectAsks: false })
    const { front, signedIn, counts } = await rig({ answer: `PROXY 127.0.0.1:${String(proxy.port)}` })
    const { status, text } = await getThrough(front, 'http://shop.example/')
    expect(status).toBe('HTTP/1.1 407 Proxy Authentication Required')
    expect(text).toContain('the site answers 407')
    expect(text.toLowerCase()).not.toContain('proxy-authenticate')
    expect(proxy.connects).toEqual(['shop.example:443'])
    expect(signedIn).toEqual([])
    expect(counts.reading().signIns).toBe(0)
  })

  it('is tried on the next proxy of the answer when the first cannot be reached', async () => {
    const proxy = await startPlainProxy()
    const { front } = await rig({ answer: `PROXY 127.0.0.1:1; PROXY 127.0.0.1:${String(proxy.port)}` })
    expect((await getThrough(front, 'http://shop.example/')).status).toBe('HTTP/1.1 200 OK')
    expect(proxy.requests.map((request) => request.line)).toEqual(['GET http://shop.example/ HTTP/1.1'])
  })
})

describe('a plain http request whose road is not an HTTP proxy', () => {
  it('goes through a SOCKS5 proxy as a tunnel to the name, the request in the form a site takes', async () => {
    const site = await startSite()
    const socks = await startSocks5Fixture({ names: { 'shop.example:80': { host: '127.0.0.1', port: site.port } } })
    closeLater(socks.close)
    const { front } = await rig({ answer: `SOCKS5 127.0.0.1:${String(socks.port)}` })
    const { status, text } = await getThrough(front, 'http://shop.example/page')
    expect(status).toBe('HTTP/1.1 200 OK')
    expect(text).toContain('site /page')
    expect(socks.requests.map((request) => `${request.destination}:${String(request.port)}`)).toEqual(['shop.example:80'])
    expect(site.lines).toEqual(['GET /page'])
  })

  it('goes straight to an address Chromium\'s resolver gave when the computer says DIRECT, the request in the form a site takes', async () => {
    const site = await startSite()
    const { front, directAsked } = await rig({ answer: 'DIRECT', direct: ['127.0.0.1'] })
    // A single label is the computer's own, so its loopback address is dialled.
    const { status, text } = await getThrough(front, `http://intranet:${String(site.port)}/page`)
    expect(status).toBe('HTTP/1.1 200 OK')
    expect(text).toContain('site /page')
    expect(directAsked).toEqual(['intranet'])
    expect(site.lines).toEqual(['GET /page'])
  })
})
