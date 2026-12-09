// A name looked up through a route: the DNS-over-HTTPS query is a TLS connection the route carries to the endpoint's name, and a route that cannot carry it leaves the name unresolved
// instead of asking this computer's resolver.

import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer as createTcpServer } from 'node:net'
import type { AddressInfo, Server, Socket } from 'node:net'
import { createServer as createTlsServer } from 'node:tls'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createSocks5Provider } from '../../../broker/route/socks5.js'
import { startSocks5Fixture } from '../../../broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture, Socks5FixtureOptions } from '../../../broker/route/tests/socks5-fixture.test-helpers.js'
import { createNodeLookup } from '../node-dns.js'
import { routedFetch } from '../node-route.js'
import type { RouteSource } from '../node-route.js'

/** A certificate for one host name, which `tls` is told to trust for the test (the fixture needs `openssl`, as the end-to-end suite does). */
function selfSigned (dir: string, name: string): { cert: string, key: string } {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-subj', `/CN=${name}`, '-addext', `subjectAltName=DNS:${name}`, '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem'), '-days', '1'], { stdio: 'pipe' })
  return { cert: readFileSync(join(dir, 'cert.pem'), 'utf8'), key: readFileSync(join(dir, 'key.pem'), 'utf8') }
}

const HAS_OPENSSL = (() => { try { execFileSync('openssl', ['version'], { stdio: 'pipe' }); return true } catch { return false } })()
const ENDPOINTS = ['https://doh.test/dns-query']
const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.()
})

async function fixture (options: Socks5FixtureOptions = {}): Promise<Socks5Fixture> {
  const started = await startSocks5Fixture(options)
  cleanups.push(started.close)
  return started
}

function sourceOf (proxy: Socks5Fixture): RouteSource {
  const provider = createSocks5Provider({ host: proxy.host, port: proxy.port, credentials: { userId: 'orivon-node-test', password: 'secret' } })
  return async () => provider
}

async function echoServer (): Promise<number> {
  const open = new Set<Socket>()
  const server: Server = createTcpServer((socket) => {
    open.add(socket)
    socket.on('close', () => open.delete(socket))
    socket.on('error', () => {})
    socket.on('data', (chunk) => socket.write(chunk))
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  cleanups.push(async () => {
    for (const socket of open) socket.destroy()
    await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  })
  return (server.address() as AddressInfo).port
}

describe('a name looked up through a route', () => {
  it('gives up on a tunnel that stalls in the middle of the TLS handshake, instead of waiting for ever', async () => {
    const silent = await echoServer()
    const proxy = await fixture({ names: { 'doh.test:443': { host: '127.0.0.1', port: silent } } })
    // The server it reaches accepts and echoes bytes that are not a TLS answer; either way the fetch must end.
    const fetchOver = routedFetch(sourceOf(proxy), {}, 150)
    await expect(fetchOver('https://doh.test/dns-query')).rejects.toBeDefined()
  })

  it.skipIf(!HAS_OPENSSL)('is asked of a DNS-over-HTTPS endpoint over a TLS connection the tunnel carries, by the endpoint\'s name, and the name looked up is never given to the tunnel', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-node-route-'))
    cleanups.push(() => { rmSync(dir, { recursive: true, force: true }) })
    const pem = selfSigned(dir, 'doh.test')
    const questions: string[] = []
    const doh = createTlsServer({ key: pem.key, cert: pem.cert }, (socket) => {
      let request = ''
      socket.on('data', (chunk) => {
        request += chunk.toString()
        if (!request.includes('\r\n\r\n')) return
        const line = request.split('\r\n')[0] ?? ''
        questions.push(line)
        const type = /type=(\w+)/.exec(line)?.[1]
        const body = JSON.stringify({ Status: 0, Answer: type === 'A' ? [{ name: 'peer.test', type: 1, TTL: 60, data: '93.184.216.34' }] : [] })
        socket.write(`HTTP/1.1 200 OK\r\nContent-Type: application/dns-json\r\nContent-Length: ${String(Buffer.byteLength(body))}\r\nConnection: keep-alive\r\n\r\n${body}`)
        request = ''
      })
      socket.on('error', () => {})
    })
    await new Promise<void>((resolve) => { doh.listen(0, '127.0.0.1', resolve) })
    cleanups.push(async () => { await new Promise<void>((resolve) => { doh.close(() => { resolve() }) }) })
    const proxy = await fixture({ names: { 'doh.test:443': { host: '127.0.0.1', port: (doh.address() as AddressInfo).port } } })
    const lookup = createNodeLookup({ endpoints: ENDPOINTS, fetch: routedFetch(sourceOf(proxy), { ca: pem.cert }) })

    expect((await lookup('peer.test')).map((answer) => answer.address)).toEqual(['93.184.216.34'])

    expect(questions.some((line) => line.includes('name=peer.test') && line.includes('type=A'))).toBe(true)
    expect(proxy.requests.map((request) => `${request.destination}:${String(request.port)}`)).toEqual(expect.arrayContaining(['doh.test:443']))
    expect(proxy.requests.some((request) => request.destination === 'peer.test')).toBe(false)
  })

  it('is refused, never asked of the system resolver, when no DNS-over-HTTPS endpoint answers', async () => {
    const proxy = await fixture()
    const lookup = createNodeLookup({ endpoints: ENDPOINTS, fetch: routedFetch(sourceOf(proxy)) })
    await expect(lookup('example.com')).rejects.toThrow(/no DNS-over-HTTPS resolver answered/)
  })
})
