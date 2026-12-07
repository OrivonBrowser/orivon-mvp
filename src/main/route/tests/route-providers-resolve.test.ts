// A route whose provider has no name resolution of its own (a SOCKS5 proxy has none) looks a name up through DNS-over-HTTPS over the route's own connections: the endpoint's name goes to the route
// unresolved, and nothing is asked of this computer's resolver or of a direct connection. A route that cannot connect refuses the lookup.

import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import type { AddressInfo, Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer as createTlsServer } from 'node:tls'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { APP } from '../../../broker/tests/index.test-helpers.js'
import { registerAndGrant, routedBroker } from '../../../broker/tests/net-route.test-helpers.js'
import type { RouteProvider } from '../../../broker/route/provider.js'
import { createSocks5Provider } from '../../../broker/route/socks5.js'
import { startSocks5Fixture } from '../../../broker/route/tests/socks5-fixture.test-helpers.js'
import { resolvingByRoute } from '../route-providers.js'

const ENDPOINTS = ['https://doh.test/dns-query']
const HAS_OPENSSL = (() => { try { execFileSync('openssl', ['version'], { stdio: 'pipe' }); return true } catch { return false } })()
const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => { while (cleanups.length > 0) await cleanups.pop()?.() })

const never = (): Promise<never> => new Promise<never>(() => {})

/** A provider with no `resolve`, whose every connection fails, and the connections it was asked for. */
function refusing (): { provider: RouteProvider, connects: string[] } {
  const connects: string[] = []
  return { connects, provider: { connect: async (host, port) => { connects.push(`${host}:${String(port)}`); throw new Error('the route carries nothing') } } }
}

/** A TLS DNS-over-HTTPS server for `doh.test` that answers an A query with 93.184.216.34, the queries it was asked, and a SOCKS5 fixture that maps `doh.test:443` to it. */
async function dohBehindProxy () {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-route-resolve-'))
  cleanups.push(() => { rmSync(dir, { recursive: true, force: true }) })
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=doh.test', '-addext', 'subjectAltName=DNS:doh.test', '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem'), '-days', '1'], { stdio: 'pipe' })
  const pem = { cert: readFileSync(join(dir, 'cert.pem'), 'utf8'), key: readFileSync(join(dir, 'key.pem'), 'utf8') }
  const questions: string[] = []
  const open = new Set<Socket>()
  const doh = createTlsServer({ key: pem.key, cert: pem.cert }, (socket) => {
    open.add(socket)
    socket.on('close', () => open.delete(socket))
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
  cleanups.push(async () => { for (const socket of open) socket.destroy(); await new Promise<void>((resolve) => { doh.close(() => { resolve() }) }) })
  const proxy = await startSocks5Fixture({ preferAuth: true, names: { 'doh.test:443': { host: '127.0.0.1', port: (doh.address() as AddressInfo).port } } })
  cleanups.push(proxy.close)
  const provider = createSocks5Provider({ host: proxy.host, port: proxy.port, credentials: { userId: 'integration-user', password: 'secret' } })
  return { pem, questions, proxy, provider }
}

describe('a route with no name resolution of its own', () => {
  it('gains one that asks the endpoint through the route, the endpoint\'s name unresolved, and nothing else', async () => {
    const { provider, connects } = refusing()
    const resolving = resolvingByRoute(provider, ENDPOINTS)
    expect(provider.resolve, 'the provider it was given is left as it was').toBeUndefined()
    expect(resolving.resolve).toBeDefined()
    await expect(resolving.resolve?.('peer.test', new AbortController().signal)).rejects.toBeDefined()
    expect(connects.length).toBeGreaterThan(0)
    expect(new Set(connects), 'only the endpoint was reached, and by its name').toEqual(new Set(['doh.test:443']))
  })

  it('refuses the lookup, with no answer from anywhere else, when the route cannot connect: a second asking for the same name is refused as well', async () => {
    const { provider, connects } = refusing()
    const resolving = resolvingByRoute(provider, ENDPOINTS)
    await expect(resolving.resolve?.('peer.test', new AbortController().signal)).rejects.toBeDefined()
    const after = connects.length
    await expect(resolving.resolve?.('peer.test', new AbortController().signal)).rejects.toBeDefined()
    expect(connects.length, 'a failed lookup is not remembered as an answer').toBeGreaterThan(after)
    expect(new Set(connects)).toEqual(new Set(['doh.test:443']))
  })

  it('leaves a provider that resolves for itself as it is, and one with no endpoint to ask', () => {
    const own: RouteProvider = { connect: async () => await never(), resolve: async () => [] }
    expect(resolvingByRoute(own, ENDPOINTS)).toBe(own)
    const { provider } = refusing()
    expect(resolvingByRoute(provider, [])).toBe(provider)
  })

  it('answers an address literal as itself, without asking the route', async () => {
    const { provider, connects } = refusing()
    const resolving = resolvingByRoute(provider, ENDPOINTS)
    expect(await resolving.resolve?.('93.184.216.34', new AbortController().signal)).toEqual([{ address: '93.184.216.34', family: 'IPv4' }])
    expect(await resolving.resolve?.('2606:2800:220:1::1', new AbortController().signal)).toEqual([{ address: '2606:2800:220:1::1', family: 'IPv6' }])
    expect(connects).toEqual([])
  })

  it('ends when the grant that asked is withdrawn, while the route is still connecting', async () => {
    const provider: RouteProvider = { connect: async () => await never() }
    const gone = new AbortController()
    const waiting = resolvingByRoute(provider, ENDPOINTS).resolve?.('peer.test', gone.signal)
    gone.abort()
    await expect(waiting).rejects.toBeDefined()
    const already = new AbortController()
    already.abort()
    await expect(resolvingByRoute(provider, ENDPOINTS).resolve?.('peer.test', already.signal)).rejects.toBeDefined()
  })

  it.skipIf(!HAS_OPENSSL)('answers with what the endpoint says, over a SOCKS5 proxy, both record types asked and the endpoint\'s name sent to the proxy unresolved', async () => {
    const { pem, questions, proxy, provider } = await dohBehindProxy()
    expect(provider.resolve, 'a SOCKS5 provider has no name resolution of its own').toBeUndefined()

    const answers = await resolvingByRoute(provider, ENDPOINTS, { ca: pem.cert }).resolve?.('peer.test', new AbortController().signal)

    expect(answers).toEqual([{ address: '93.184.216.34', family: 'IPv4' }])
    expect(questions.some((line) => line.includes('name=peer.test') && line.includes('type=A'))).toBe(true)
    expect(questions.some((line) => line.includes('name=peer.test') && line.includes('type=AAAA'))).toBe(true)
    expect(proxy.requests.map((request) => `${request.addressType}:${request.destination}:${String(request.port)}`)).toEqual(expect.arrayContaining(['domain:doh.test:443']))
    expect(proxy.requests.every((request) => request.userId === 'integration-user'), 'signed in as the route\'s own caller').toBe(true)
    expect(proxy.requests.some((request) => request.destination === 'peer.test'), 'the name looked up never went to the proxy').toBe(false)
  })

  it.skipIf(!HAS_OPENSSL)('is what a routed app\'s net.lookup is answered with: the broker is denied without it, and never asks this computer\'s resolver with it', async () => {
    const { pem, proxy, provider } = await dohBehindProxy()
    const deps = { resolveLookup: vi.fn(async () => { throw new Error('this computer\'s resolver was asked') }), proxyConfigured: vi.fn(async () => false) }
    const grants = [['tcp.connect', ['*:*']]] as const
    const bare = routedBroker({ provider }, deps)
    await registerAndGrant(bare, { net: { tcp: { connect: ['*:*'] } } }, grants)
    await expect(bare.net.lookup(APP, { hostname: 'peer.test' }), 'a SOCKS5 route has no resolve: denied').rejects.toMatchObject({ code: 'denied' })

    const broker = routedBroker({ provider: resolvingByRoute(provider, ENDPOINTS, { ca: pem.cert }) }, deps)
    await registerAndGrant(broker, { net: { tcp: { connect: ['*:*'] } } }, grants)
    expect(await broker.net.lookup(APP, { hostname: 'peer.test' })).toEqual([{ address: '93.184.216.34', family: 'IPv4' }])
    expect(proxy.requests.some((request) => request.addressType === 'domain' && request.destination === 'doh.test')).toBe(true)
    expect(deps.resolveLookup).not.toHaveBeenCalled()
    expect(deps.proxyConfigured).not.toHaveBeenCalled()
  })
})
