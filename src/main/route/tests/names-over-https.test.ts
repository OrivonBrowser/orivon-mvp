// Names over DNS-over-HTTPS behind the system's proxy, whole: an integration's broker, a real CONNECT proxy and a real TLS server that answers for the provider.

import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer as createTlsServer } from 'node:tls'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WebFetch } from '../../../protocols/gateways/allowlisted-fetch.js'
import { closeAll, listening, startConnectProxy, startEcho } from '../../../broker/route/tests/proxy-upstream-fixtures.test-helpers.js'
import type { ConnectProxy } from '../../../broker/route/tests/proxy-upstream-fixtures.test-helpers.js'
import { NODE, PEER, echoes, failure, http, via, world } from '../../../broker/system-proxy/tests/integration-ways.test-helpers.js'
import type { World } from '../../../broker/system-proxy/tests/integration-ways.test-helpers.js'
import type { NamesOverHttps, SystemWay } from '../../../broker/system-proxy/way.js'
import { createSystemRoots } from '../../../protocols/system-roots.js'
import { namesOverHttps, questionOverHttps } from '../names-over-https.js'

const HAS_OPENSSL = (() => { try { execFileSync('openssl', ['version'], { stdio: 'pipe' }); return true } catch { return false } })()
const ENDPOINTS = ['https://doh.test/dns-query']
const QUESTION = new Uint8Array([5, 6, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 97, 0, 0, 16, 0, 1])
afterEach(closeAll)

describe('one DNS question over HTTPS', () => {
  const PROVIDERS = ['https://one.test/dns-query', 'https://two.test/resolve']
  const ask = async (fetch: WebFetch, ended = new AbortController().signal): ReturnType<NamesOverHttps['ask']> => await questionOverHttps(PROVIDERS, fetch, 1_000)(QUESTION, ended)

  it('goes in the same bytes, as a DNS message', async () => {
    const seen: unknown[] = []
    const answer = await ask(async (url, init) => { seen.push([url, init?.method, new Headers(init?.headers).get('content-type'), init?.body]); return new Response(new Uint8Array(12)) })
    expect(answer).toEqual(new Uint8Array(12))
    expect(seen).toEqual([['https://one.test/dns-query', 'POST', 'application/dns-message', QUESTION]])
  })

  it('goes to the next provider, at its own wire address, when one fails or answers with no message', async () => {
    const asked: string[] = []
    const replies = [new Response('no', { status: 503 }), new Response(new Uint8Array(12))]
    expect(await ask(async (url) => { asked.push(url); return replies.shift() as Response })).toHaveLength(12)
    expect(asked).toEqual(['https://one.test/dns-query', 'https://two.test/dns-query'])
    expect(await ask(async () => new Response(new Uint8Array(3)))).toBeUndefined()
  })

  it('is asked of no other once its asker is gone', async () => {
    const ended = new AbortController()
    let asked = 0
    const answer = ask(async (_url, init) => await new Promise<Response>((_resolve, reject) => { asked += 1; init?.signal?.addEventListener('abort', () => { reject(new Error('aborted')) }) }), ended.signal)
    ended.abort()
    expect(await answer).toBeUndefined()
    expect(asked).toBe(1)
  })
})

describe.skipIf(!HAS_OPENSSL)('the names of an integration behind a proxy', () => {
  /** A DNS-over-HTTPS server that answers every question with `address`, in both forms, and its certificate. */
  async function provider (address: string): Promise<{ port: number, cert: string, questions: string[] }> {
    const dir = mkdtempSync(join(tmpdir(), 'names-over-https-'))
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=doh.test', '-addext', 'subjectAltName=DNS:doh.test', '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem'), '-days', '1'], { stdio: 'pipe' })
    const [key, cert] = [readFileSync(join(dir, 'key.pem'), 'utf8'), readFileSync(join(dir, 'cert.pem'), 'utf8')]
    rmSync(dir, { recursive: true, force: true })
    const questions: string[] = []
    const server = createTlsServer({ key, cert }, (socket) => {
      socket.on('error', () => {})
      socket.on('data', (chunk) => {
        const line = chunk.toString('latin1').split('\r\n')[0] ?? ''
        if (!/^(GET|POST) /.test(line)) return
        questions.push(line)
        const type = /type=(\w+)/.exec(line)?.[1]
        const body = line.startsWith('POST') ? Buffer.from([0, 0, 0x81, 0x80, 0, 1, 0, 0, 0, 0, 0, 0]) : Buffer.from(JSON.stringify({ Status: 0, Answer: type === 'A' ? [{ type: 1, data: address, TTL: 60 }] : [] }))
        socket.write(`HTTP/1.1 200 OK\r\ncontent-type: ${line.startsWith('POST') ? 'application/dns-message' : 'application/dns-json'}\r\ncontent-length: ${String(body.length)}\r\n\r\n`)
        socket.write(body)
      })
    })
    return { port: await listening(server), cert, questions }
  }

  /** `way` as the system's, with names over the provider at `doh.test` whose certificate is `cert`. */
  async function behind (way: SystemWay | ((host: string) => SystemWay), cert: string): Promise<World> {
    return await world(way, { deps: {}, namesOver: namesOverHttps(ENDPOINTS, { ca: cert }) })
  }
  const targets = (proxy: ConnectProxy): Set<string | undefined> => new Set(proxy.seen.map((seen) => seen.requestLine.split(' ')[1]))

  it('are looked up through the proxy, which hears the provider\'s name and the address, and never the name', async () => {
    const echo = await startEcho()
    const doh = await provider(PEER)
    const proxy = await startConnectProxy({ byName: true, targets: { 'doh.test:443': doh.port, [`${PEER}:443`]: echo.port } })
    const w = await behind(via(http(proxy.port)), doh.cert)
    await echoes(await w.broker.net.connect(NODE, { host: 'provider.test', port: 443 }))
    expect(targets(proxy)).toEqual(new Set(['doh.test:443', `${PEER}:443`]))
    expect(doh.questions.length).toBeGreaterThan(0)
    expect(doh.questions.every((line) => line.includes('name=provider.test'))).toBe(true)
  })

  it('stay unresolved when no provider answers', async () => {
    const proxy = await startConnectProxy({ byName: true, status: 403 })
    const w = await behind(via(http(proxy.port)), '')
    expect((await failure(w.broker.net.connect(NODE, { host: 'provider.test', port: 443 }))).code).toBe('unreachable')
    expect((await failure(w.broker.net.lookup(NODE, { hostname: 'provider.test' }))).code).toBe('unreachable')
    expect(targets(proxy)).toEqual(new Set(['doh.test:443']))
  })

  it('are looked up at a provider whose certificate only the system trusts, and at no other', async () => {
    const echo = await startEcho()
    const doh = await provider(PEER)
    const proxy = await startConnectProxy({ byName: true, targets: { 'doh.test:443': doh.port, [`${PEER}:443`]: echo.port } })
    const system = createSystemRoots(async () => [doh.cert])
    const w = await world(via(http(proxy.port)), { deps: {}, namesOver: namesOverHttps(ENDPOINTS, undefined, system) })
    await echoes(await w.broker.net.connect(NODE, { host: 'provider.test', port: 443 }))
    const said = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const none = createSystemRoots(async () => [])
    const unknown = await world(via(http(proxy.port)), { deps: {}, namesOver: namesOverHttps(ENDPOINTS, undefined, none) })
    expect((await failure(unknown.broker.net.lookup(NODE, { hostname: 'provider.test' }))).code).toBe('unreachable')
    expect(said.mock.calls.flat().join(' ')).toContain('certificate of doh.test was refused')
    expect(said.mock.calls.flat().join(' ')).not.toContain('provider.test')
    said.mockRestore()
  })

  it('asked in a datagram go the same way', async () => {
    const doh = await provider(PEER)
    const proxy = await startConnectProxy({ byName: true, targets: { 'doh.test:443': doh.port } })
    const w = await behind(via(http(proxy.port)), doh.cert)
    const socket = await w.broker.net.udpBind(NODE, { port: 0, scope: 'network' })
    expect(await socket.send({ data: QUESTION, address: '1.1.1.1', port: 53, family: 'IPv4' })).toEqual({ sent: true })
    const { value } = await socket.readable.getReader().read()
    expect(value).toMatchObject({ address: '1.1.1.1', port: 53 })
    expect([...value?.data.subarray(0, 2) ?? []]).toEqual([5, 6])
    expect(doh.questions).toEqual(['POST /dns-query HTTP/1.1'])
  })

  it('are asked over a new connection once the proxy moved: the one kept open went the old way', async () => {
    const doh = await provider(PEER)
    const proxy = await startConnectProxy({ byName: true, targets: { 'doh.test:443': doh.port } })
    const w = await behind(via(http(proxy.port)), doh.cert)
    await w.broker.net.lookup(NODE, { hostname: 'one.test' })
    const before = proxy.seen.length
    await w.broker.net.lookup(NODE, { hostname: 'two.test' })
    expect(proxy.seen, 'the connection is kept for the next name').toHaveLength(before)
    w.moved()
    await w.broker.net.lookup(NODE, { hostname: 'three.test' })
    expect(proxy.seen.length).toBeGreaterThan(before)
  })
})
