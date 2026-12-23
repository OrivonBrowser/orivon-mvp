// A node while the system has a proxy: each connection goes the way main names, against real proxies on loopback, and
// nothing goes another way when that one fails.

import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer as createTlsServer } from 'node:tls'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { TcpSocket } from '../../../contracts/index.js'
import type { ProxyEntry } from '../../../broker/route/proxy-upstream.js'
import { closeAll, closedPort, closeLater, listening, startConnectProxy, startEcho } from '../../../broker/route/tests/proxy-upstream-fixtures.test-helpers.js'
import type { ConnectProxy, ConnectProxyOptions } from '../../../broker/route/tests/proxy-upstream-fixtures.test-helpers.js'
import { startSocks5Fixture } from '../../../broker/route/tests/socks5-fixture.test-helpers.js'
import { createNodeNet } from '../node-net.js'
import { PORT_REST_MS, REFUSALS_BEFORE_REST, createProxiedNetDeps } from '../node-proxy.js'
import type { ProxiedNetOptions } from '../node-proxy.js'
import type { SystemWay } from '../protocol.js'

const API_PORT = 24_243
const PEER = '8.8.8.8'
const ENDPOINTS = ['https://doh.test/dns-query']
const HAS_OPENSSL = (() => { try { execFileSync('openssl', ['version'], { stdio: 'pipe' }); return true } catch { return false } })()
afterEach(closeAll)

const http = (port: number): ProxyEntry => ({ scheme: 'http', host: '127.0.0.1', port })
const via = (...proxies: ProxyEntry[]): SystemWay => ({ kind: 'proxies', proxies })

/** A node's network with `way` as the system's answer to everything, and what the system was asked. */
function node (way: SystemWay | ((host: string, port: number) => SystemWay | Promise<SystemWay>), options: ProxiedNetOptions = {}): { net: ReturnType<typeof createNodeNet>, asked: string[], reset: () => void } {
  const asked: string[] = []
  const { deps, reset } = createProxiedNetDeps(async (host, port) => { asked.push(`${host}:${String(port)}`); return typeof way === 'function' ? await way(host, port) : way }, ENDPOINTS, { prefixNow: async () => undefined, ...options })
  return { net: createNodeNet(API_PORT, deps), asked, reset }
}

async function failure (attempt: Promise<unknown>): Promise<{ code?: string, platformCode?: string }> {
  return await attempt.then(() => { throw new Error('it connected') }, (error: unknown) => error as { code?: string, platformCode?: string })
}

async function echoes (socket: TcpSocket, text = 'hello'): Promise<void> {
  await socket.writable.getWriter().write(new TextEncoder().encode(text))
  const { value } = await socket.readable.getReader().read()
  expect(new TextDecoder().decode(value)).toBe(text)
}

async function proxyTo (targets: Record<string, number>, options: ConnectProxyOptions = {}): Promise<ConnectProxy> {
  return await startConnectProxy({ targets, ...options })
}

describe('a connection of a node behind a proxy', () => {
  it('goes through the proxy the system names, by the address the node dialled', async () => {
    const echo = await startEcho()
    const proxy = await proxyTo({ [`${PEER}:4001`]: echo.port })
    const n = node(via(http(proxy.port)))
    const socket = await n.net.connect({ host: PEER, port: 4001 })
    await echoes(socket)
    expect(n.asked).toEqual([`${PEER}:4001`])
    expect(proxy.seen.map((seen) => seen.requestLine)).toEqual([`CONNECT ${PEER}:4001 HTTP/1.1`])
    await socket.close()
  })

  it('goes to the next proxy of the list when the first cannot be reached, and to no other when one answered no', async () => {
    const echo = await startEcho()
    const second = await proxyTo({ [`${PEER}:4001`]: echo.port })
    const n = node(via(http(await closedPort()), http(second.port)))
    await echoes(await n.net.connect({ host: PEER, port: 4001 }))
    const refusing = await proxyTo({}, { status: 403 })
    const m = node(via(http(refusing.port), http(second.port)))
    await failure(m.net.connect({ host: PEER, port: 4001 }))
    expect(second.seen).toHaveLength(1)
  })

  it('is refused at once when the proxy refuses it, as a refused connection is', async () => {
    const proxy = await proxyTo({}, { status: 403 })
    const n = node(via(http(proxy.port)))
    const began = Date.now()
    expect(await failure(n.net.connect({ host: PEER, port: 4001 }))).toMatchObject({ code: 'unreachable', platformCode: 'ECONNREFUSED' })
    expect(Date.now() - began).toBeLessThan(2_000)
  })

  it('is not made when the system gives no way, or no answer', async () => {
    const proxy = await proxyTo({})
    expect((await failure(node({ kind: 'refused' }).net.connect({ host: PEER, port: 4001 }))).code).toBe('unreachable')
    expect((await failure(node(async () => await Promise.reject(new Error('silence'))).net.connect({ host: PEER, port: 4001 }))).code).toBe('unreachable')
    expect(proxy.seen).toEqual([])
  })

  it('never reaches a private address, whatever the system would answer for it', async () => {
    const n = node({ kind: 'direct' })
    for (const host of ['127.0.0.1', '10.0.0.1', '192.168.1.1', '::1']) expect((await failure(n.net.connect({ host, port: 443 }))).code).toBe('denied')
    expect(n.asked).toEqual([])
  })

  it('signs in to a proxy that keeps connections apart with one name of its own', async () => {
    const echo = await startEcho()
    const socks = await startSocks5Fixture({ preferAuth: true, names: { [`${PEER}:4001`]: { host: '127.0.0.1', port: echo.port }, [`${PEER}:4002`]: { host: '127.0.0.1', port: echo.port } } })
    closeLater(socks.close)
    const way = via({ scheme: 'socks5', host: socks.host, port: socks.port })
    const isolated = node({ ...way, isolate: true } as SystemWay)
    await echoes(await isolated.net.connect({ host: PEER, port: 4001 }))
    await echoes(await isolated.net.connect({ host: PEER, port: 4002 }))
    await echoes(await node(way).net.connect({ host: PEER, port: 4001 }))
    const [first, second, plain] = socks.requests
    expect(first?.userId).toMatch(/^[0-9a-f]{32}$/)
    expect(second?.userId).toBe(first?.userId)
    expect(plain?.userId).toBeUndefined()
  })
})

describe('a proxy that refuses a port', () => {
  it('is left alone about it for a while after a few refusals in a row, and asked again after that', async () => {
    let now = 1_000
    const lines: string[] = []
    const proxy = await proxyTo({}, { status: 403 })
    const n = node(via(http(proxy.port)), { now: () => now, log: (line) => { lines.push(line) } })
    for (let times = 0; times < REFUSALS_BEFORE_REST + 3; times += 1) await failure(n.net.connect({ host: PEER, port: 4001 }))
    expect(proxy.seen).toHaveLength(REFUSALS_BEFORE_REST)
    expect(lines).toEqual([expect.stringContaining('port 4001')])
    await failure(n.net.connect({ host: PEER, port: 4002 }))
    expect(proxy.seen).toHaveLength(REFUSALS_BEFORE_REST + 1)
    now += PORT_REST_MS + 1
    await failure(n.net.connect({ host: PEER, port: 4001 }))
    expect(proxy.seen).toHaveLength(REFUSALS_BEFORE_REST + 2)
  })

  it('says nothing about an address the system sends outside it', async () => {
    const proxy = await proxyTo({}, { status: 403 })
    const n = node((host) => host === PEER ? via(http(proxy.port)) : { kind: 'refused' })
    for (let times = 0; times < REFUSALS_BEFORE_REST; times += 1) await failure(n.net.connect({ host: PEER, port: 4001 }))
    await failure(n.net.connect({ host: '8.8.4.4', port: 4001 }))
    expect(n.asked.at(-1)).toBe('8.8.4.4:4001')
  })

  it('is asked every time about port 443, which it refuses for one address and not for another', async () => {
    const proxy = await proxyTo({}, { status: 403 })
    const n = node(via(http(proxy.port)))
    for (let times = 0; times < REFUSALS_BEFORE_REST + 2; times += 1) await failure(n.net.connect({ host: PEER, port: 443 }))
    expect(proxy.seen).toHaveLength(REFUSALS_BEFORE_REST + 2)
  })

  it('is not one that could not reach the address', async () => {
    const proxy = await proxyTo({}, { status: 502 })
    const n = node(via(http(proxy.port)))
    for (let times = 0; times < REFUSALS_BEFORE_REST + 2; times += 1) await failure(n.net.connect({ host: PEER, port: 4001 }))
    expect(proxy.seen).toHaveLength(REFUSALS_BEFORE_REST + 2)
  })
})

describe('a proxy that asks for a sign-in', () => {
  it('is said, so that the node can stop and tell the person', async () => {
    let asked = 0
    const proxy = await proxyTo({}, { status: 407 })
    const n = node(via(http(proxy.port)), { onSignIn: () => { asked += 1 } })
    await failure(n.net.connect({ host: PEER, port: 443 }))
    expect(asked).toBe(1)
  })
})

describe('a proxy that moved', () => {
  it('ends every connection opened under the old answer, and the next is asked about again', async () => {
    const echo = await startEcho()
    const proxy = await proxyTo({ [`${PEER}:4001`]: echo.port })
    const n = node(via(http(proxy.port)))
    const reader = (await n.net.connect({ host: PEER, port: 4001 })).readable.getReader()
    n.reset()
    expect(await reader.read().then(({ done }) => done ? 'ended' : 'bytes', () => 'ended')).toBe('ended')
    await echoes(await n.net.connect({ host: PEER, port: 4001 }))
    expect(proxy.seen).toHaveLength(2)
  })

  it('ends a connection that was being opened when it moved', async () => {
    const echo = await startEcho()
    const proxy = await proxyTo({ [`${PEER}:4001`]: echo.port })
    let answer: (way: SystemWay) => void = () => {}
    const n = node(async () => await new Promise<SystemWay>((resolve) => { answer = resolve }))
    const opening = failure(n.net.connect({ host: PEER, port: 4001 }))
    await new Promise((resolve) => setImmediate(resolve))
    n.reset()
    answer(via(http(proxy.port)))
    expect((await opening).code).toBe('unreachable')
  })
})

describe.skipIf(!HAS_OPENSSL)('the names of a node behind a proxy', () => {
  /** A DNS-over-HTTPS server that answers every question with `address`, in both forms, and its certificate. */
  async function doh (address: string): Promise<{ port: number, cert: string, questions: string[] }> {
    const dir = mkdtempSync(join(tmpdir(), 'node-proxy-'))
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

  it('are looked up over DNS-over-HTTPS through the proxy, and only the address is dialled', async () => {
    const echo = await startEcho()
    const resolver = await doh(PEER)
    const proxy = await proxyTo({ 'doh.test:443': resolver.port, [`${PEER}:443`]: echo.port })
    const n = node(via(http(proxy.port)), { tls: { ca: resolver.cert } })
    await echoes(await n.net.connect({ host: 'provider.test', port: 443 }))
    expect(new Set(proxy.seen.map((seen) => seen.requestLine.split(' ')[1]))).toEqual(new Set(['doh.test:443', `${PEER}:443`]))
    expect(resolver.questions.every((line) => line.includes('name=provider.test'))).toBe(true)
    proxy.namesSeen.length = 0
  })

  it('stay unresolved when DNS-over-HTTPS does not answer, unless the system sends the name outside any proxy', async () => {
    const proxy = await proxyTo({}, { status: 403 })
    const behind = node(via(http(proxy.port)))
    await failure(behind.net.lookup({ hostname: 'localhost' }))
    const outside = node((host) => host === 'localhost' ? { kind: 'direct' } : via(http(proxy.port)))
    expect((await outside.net.lookup({ hostname: 'localhost' })).map((answer) => answer.address)).toContain('127.0.0.1')
    proxy.namesSeen.length = 0
  })

  it('asked in a datagram are asked over DNS-over-HTTPS, and no other datagram goes anywhere', async () => {
    const resolver = await doh(PEER)
    const proxy = await proxyTo({ 'doh.test:443': resolver.port })
    const n = node(via(http(proxy.port)), { tls: { ca: resolver.cert } })
    const socket = await n.net.udpBind({ port: 0, scope: 'network' })
    const writer = socket.writable.getWriter()
    await writer.write({ data: new Uint8Array(20), address: PEER, port: 4001, family: 'IPv4' })
    await writer.write({ data: new Uint8Array([5, 6, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 97, 0, 0, 16, 0, 1]), address: '1.1.1.1', port: 53, family: 'IPv4' })
    const { value } = await socket.readable.getReader().read()
    expect(value).toMatchObject({ address: '1.1.1.1', port: 53 })
    expect([...value?.data.subarray(0, 2) ?? []]).toEqual([5, 6])
    expect(resolver.questions).toEqual(['POST /dns-query HTTP/1.1'])
    expect(socket.droppedOutbound).toBe(1)
    await socket.close()
    proxy.namesSeen.length = 0
  })
})
